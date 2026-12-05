import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";
import {
  extractOpenTablePdfData,
  matchesOpenTableHeaderTotals,
} from "@/lib/openTableParser";
import {
  DEFAULT_TIMEZONE,
  getTodayInTimeZone,
} from "@/lib/timezone";

export const maxDuration = 60;

export interface ParsedCashBeverageItem {
  category:
    | "MARIDAJE"
    | "BOTELLA"
    | "BAR_PREMIUM"
    | "CORTESIA"
    | "PRIVADO"
    | "MESA_CHEF"
    | "OTRO";
  description: string;
  quantity: number;
  amount: number;
}

export interface ParsedCashReservation {
  estado: "SENTADA" | "CANCELADA" | "NO_SHOW";
  categoria:
    | "HUÉSPED XCARET"
    | "PREFERENTE"
    | "EXTERNO"
    | "CASA DE LA PLAYA"
    | "CORTESÍA"
    | "EVENTO";
  guest_name: string;
  room_number: string;
  table_number: string;
  pax: number;
  waiter: string;
  discount_percent: number;
  food_amount: number;
  beverage_items: ParsedCashBeverageItem[];
  beverage_total: number;
  beverage_concept: string;
  needs_review: boolean;
}

interface ParsedCashResponse {
  service_date?: string;
  cancelaciones_count?: number;
  no_show_count?: number;
  pdf_alimentos_total?: number;
  pdf_bebidas_total?: number;
  pdf_total_general?: number;
  reservations?: ParsedCashReservation[];
}

const DEFAULT_CATEGORY_RATES: Record<string, number> = {
  "HUÉSPED XCARET": 3900,
  "HUESPED XCARET": 3900,
  EXTERNO: 3900,
  "CASA DE LA PLAYA": 3900,
  PREFERENTE: 3900,
  EVENTO: 3900,
  "CORTESÍA": 0,
  CORTESIA: 0,
};

function getRateForCategoria(
  categoria: ParsedCashReservation["categoria"],
  customRates?: Record<string, number>
): number {
  if (categoria === "CORTESÍA") return 0;
  const norm = categoria
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  if (customRates) {
    for (const [k, v] of Object.entries(customRates)) {
      const kNorm = k
        .toUpperCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .trim();
      if (kNorm === norm && Number.isFinite(Number(v))) {
        return Math.max(0, Number(v));
      }
    }
  }
  return DEFAULT_CATEGORY_RATES[categoria] ?? 3900;
}

function normalizeEstado(raw?: string): "SENTADA" | "CANCELADA" | "NO_SHOW" {
  const v = (raw ?? "").toUpperCase().trim();
  if (v.includes("CANCEL")) return "CANCELADA";
  if (v.includes("NO_SHOW") || v.includes("NO SHOW") || v.includes("NOSHOW")) {
    return "NO_SHOW";
  }
  return "SENTADA";
}

function normalizeCategoria(
  raw?: string
): "HUÉSPED XCARET" | "PREFERENTE" | "EXTERNO" | "CASA DE LA PLAYA" | "CORTESÍA" | "EVENTO" {
  const v = (raw ?? "")
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  if (v.includes("CORTESIA")) return "CORTESÍA";
  if (v.includes("EVENTO")) return "EVENTO";
  if (v.includes("CASA DE LA PLAYA") || v.includes("CDLP")) return "CASA DE LA PLAYA";
  if (v.includes("EXTERNO")) return "EXTERNO";
  if (v.includes("PREFERENTE") || v.includes("MDC")) return "PREFERENTE";
  return "HUÉSPED XCARET";
}

export async function POST(req: NextRequest) {
  try {
    let pdfBase64 = "";
    let categoryRates: Record<string, number> | undefined;

    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      const rawRates = formData.get("categoryRates");
      if (typeof rawRates === "string" && rawRates.trim()) {
        try {
          categoryRates = JSON.parse(rawRates) as Record<string, number>;
        } catch {
          categoryRates = undefined;
        }
      }
      if (file instanceof File) {
        const arrayBuf = await file.arrayBuffer();
        pdfBase64 = Buffer.from(arrayBuf).toString("base64");
      }
    } else {
      const body = (await req.json()) as {
        pdfBase64?: string;
        categoryRates?: Record<string, number>;
      };
      pdfBase64 = body.pdfBase64 ?? "";
      categoryRates = body.categoryRates;
    }
    const fallbackLocalDate = getTodayInTimeZone(DEFAULT_TIMEZONE);

    if (!pdfBase64) {
      return NextResponse.json(
        { error: "No se recibió el archivo PDF de cierre." },
        { status: 400 }
      );
    }

    const ratesText =
      categoryRates && Object.keys(categoryRates).length > 0
        ? `\nTARIFAS CONFIGURADAS POR CATEGORÍA (solo usar si el PDF no trae monto explícito y aplica a la categoría):\n${Object.entries(
            categoryRates
          )
            .map(([k, v]) => `- ${k}: $${v}`)
            .join("\n")}`
        : "";

    const cancunDate = getTodayInTimeZone(DEFAULT_TIMEZONE);
    const currentYear = Number(cancunDate.slice(0, 4)) || 2026;
    const pdfBytes = new Uint8Array(Buffer.from(pdfBase64, "base64"));
    let extractedOt: Awaited<ReturnType<typeof extractOpenTablePdfData>> | null =
      null;
    try {
      extractedOt = await extractOpenTablePdfData(pdfBytes, currentYear);
    } catch (pdfError) {
      console.warn("[parse-cash-opentable] Falló extracción determinista:", pdfError);
      extractedOt = null;
    }

    const cleanedTextHint =
      extractedOt?.header.isOpenTableReport && extractedOt.cleanedTextForAI
        ? `\nTEXTO PRE-PROCESADO DEL PDF OPENTABLE (SIN HISTORIALES DE VISITAS PASADAS):\n${extractedOt.cleanedTextForAI.slice(0, 26000)}\n`
        : "";

    const prompt = `
Eres el sistema de auditoría y cierre de caja de Le Chique (Guía Michelin, Riviera Maya).
Analiza este reporte PDF de cierre de OpenTable al final del servicio y extrae la fecha exacta del servicio y TODAS las reservaciones con FIDELIDAD PUNTUAL AL PDF (CERO DATOS INVENTADOS).

REGLAS ESTRICTAS:
0. "service_date": OBLIGATORIO en formato ISO "YYYY-MM-DD" (ej. "2026-12-04"). Lee ÚNICAMENTE la fecha exacta del encabezado superior de Página 1 (ej. "viernes, 4 de diciembre") o celda FECHA: del reporte e IGNORA fechas dentro de comentarios históricos de huéspedes. Si el PDF no especifica el año, asume ${currentYear}.
1. FIDELIDAD ABSOLUTA: Si un monto, mesero, habitación o precio de bebida NO aparece en el PDF, NO lo inventes ni lo estimes. Déjalo en 0 o "" y marca "needs_review": true.
2. "estado": clasifica cada reservación del reporte como:
   - "SENTADA" (sentada, finalizada, pagada, confirmada o activa en el servicio)
   - "CANCELADA" (cancelada / cancelled)
   - "NO_SHOW" (no show / no-show / ausente)
3. "categoria": clasifica exactamente en una de:
   - "HUÉSPED XCARET" (si tiene habitación, PMS o huésped hotel)
   - "PREFERENTE" (MDC / preferente)
   - "EXTERNO" (cliente externo sin hotel ni MDC)
   - "CORTESÍA" (si el PDF o notas dicen explícitamente "cortesía", "cortesia", "comp", "courtesy", "sin costo", "invitado")
   - "EVENTO" (evento privado / buyout / cena especial)
4. "guest_name": nombre completo del titular.
5. "room_number": número de habitación si aparece (ej. "4460"), si no "".
6. "table_number": número de mesa exacto si aparece (ej. "50", "14"), si no "".
7. "pax": entero exacto de comensales.
8. "waiter": nombre del mesero/servidor si aparece en el PDF, si no "".
9. "discount_percent": entero de 0 a 100. Si la mesa es CORTESÍA pon 100. Si el PDF/notas indican un descuento (ej. "10%", "15%", "20%", "MDC 25%", "50%", "desc"), extrae el porcentaje entero (ej. 25). Si no hay descuento, pon 0.
10. "food_amount": monto numérico de alimentos SOLO si viene explícito en el PDF; si no aparece precio explícito (lo normal en OpenTable), pon 0 (el servidor lo calculará automáticamente por PAX y tarifa).
11. "beverage_items": extrae puntualmente del texto o notas de cada mesa cualquier venta o consumo capturado durante el servicio:
   - category: "MARIDAJE" (ej. Saasil, Maridaje Mexicano, Maridaje Clásico, Sin alcohol), "BOTELLA" (botellas de vino con nombre/precio), "BAR_PREMIUM" (consumo de bar premium / coctelería / destilados), "CORTESIA" (cortesías de bebida/vino), "PRIVADO" (cargo privado), "MESA_CHEF" (Mesa Chef), u "OTRO".
   - description: texto limpio puntual (ej. "Maridaje Saasil", "Vino Tinto X", "Bar Premium").
   - quantity: cantidad entera (default 1).
   - amount: monto total en MXN de ese ítem si aparece en el PDF; si no aparece precio, pon 0.
12. "beverage_total": suma numérica de los montos de "beverage_items" detectados en esa mesa (0 si ninguno especifica precio).
13. "beverage_concept": resumen limpio y puntual del consumo de bebida detectado en el PDF (ej. "2x Maridaje Saasil + 1 Botella"), o "" si no hay consumo registrado.
14. "needs_review": true ÚNICAMENTE si se detectaron conceptos de bebida sin precio (ej. bebida mencionada con precio 0). NO marques true por falta de precio de alimentos.
15. "cancelaciones_count": conteo entero exacto de reservas con estado CANCELADA en el PDF.
16. "no_show_count": conteo entero exacto de reservas con estado NO_SHOW en el PDF.
17. Si el PDF es una hoja de cierre de hostess (ej. "03 DICIEMBRE.pdf") que ya trae columna de BEBIDAS por mesa y/o totales explícitos al pie, extrae también:
   - Para CADA fila de la tabla, si la columna "BEBIDAS" (o "MARIDAJE" / "BOTELLA" / "BAR") tiene un monto numérico mayor a 0, pon ese monto EXACTO en "beverage_total" y agrega el ítem correspondiente en "beverage_items" (con su "amount" exacto). NO dejes "beverage_total" en 0 si la celda de BEBIDAS de esa fila tiene un monto visible.
   - "pdf_alimentos_total": monto total de ALIMENTO / ALIMENTOS al pie (0 si no aparece).
   - "pdf_bebidas_total": monto total de BEBIDAS al pie (0 si no aparece).
   - "pdf_total_general": monto de TOTAL GENERAL al pie (0 si no aparece).
   - Respeta los montos exactos de cada fila sin inventar descuentos ni duplicar botellas/maridajes.${ratesText}${cleanedTextHint}
`;

    let parsed: ParsedCashResponse = { reservations: [] };
    if (process.env.GEMINI_API_KEY) {
      try {
        const response = await generateWithFallback({
      contents: [
        {
          inlineData: {
            mimeType: "application/pdf",
            data: pdfBase64,
          },
        },
        prompt,
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            service_date: { type: Type.STRING },
            cancelaciones_count: { type: Type.INTEGER },
            no_show_count: { type: Type.INTEGER },
            pdf_alimentos_total: { type: Type.NUMBER },
            pdf_bebidas_total: { type: Type.NUMBER },
            pdf_total_general: { type: Type.NUMBER },
            reservations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  estado: { type: Type.STRING },
                  categoria: { type: Type.STRING },
                  guest_name: { type: Type.STRING },
                  room_number: { type: Type.STRING },
                  table_number: { type: Type.STRING },
                  pax: { type: Type.INTEGER },
                  waiter: { type: Type.STRING },
                  discount_percent: { type: Type.INTEGER },
                  food_amount: { type: Type.NUMBER },
                  beverage_total: { type: Type.NUMBER },
                  beverage_concept: { type: Type.STRING },
                  needs_review: { type: Type.BOOLEAN },
                  beverage_items: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        category: { type: Type.STRING },
                        description: { type: Type.STRING },
                        quantity: { type: Type.INTEGER },
                        amount: { type: Type.NUMBER },
                      },
                      required: ["category", "description", "quantity", "amount"],
                    },
                  },
                },
                required: [
                  "estado",
                  "categoria",
                  "guest_name",
                  "room_number",
                  "table_number",
                  "pax",
                  "waiter",
                  "discount_percent",
                  "food_amount",
                  "beverage_items",
                  "beverage_total",
                  "beverage_concept",
                  "needs_review",
                ],
              },
            },
          },
          required: [
            "service_date",
            "cancelaciones_count",
            "no_show_count",
            "reservations",
          ],
        },
      },
        });

        parsed = JSON.parse(
          response.text ||
            '{"service_date":"","cancelaciones_count":0,"no_show_count":0,"reservations":[]}'
        ) as ParsedCashResponse;
      } catch (aiError) {
        if (!extractedOt?.header.isOpenTableReport) throw aiError;
        console.warn(
          "[parse-cash-opentable] Gemini falló; usando parser determinista:",
          aiError
        );
      }
    } else if (!extractedOt?.header.isOpenTableReport) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    const rawServiceDate = (parsed.service_date ?? "").trim();
    const isOtReport = Boolean(extractedOt?.header.isOpenTableReport);
    const serviceDate = isOtReport
      ? extractedOt?.header.serviceDate || fallbackLocalDate
      : (/^\d{4}-\d{2}-\d{2}$/.test(rawServiceDate)
          ? rawServiceDate
          : fallbackLocalDate);

    const detList = extractedOt?.deterministicReservations ?? [];
    const deterministicReservations: ParsedCashReservation[] = detList.map(
      (d) => {
        const bevParts = [d.bebida, d.barra].filter(Boolean);
        const items: ParsedCashBeverageItem[] = [];
        if (d.table_number.toUpperCase() === "PRIV") {
          items.push({
            category: "PRIVADO",
            description: "Privado",
            quantity: 1,
            amount: 500,
          });
        } else if (d.table_number.toUpperCase() === "CHEF") {
          items.push({
            category: "MESA_CHEF",
            description: "Mesa Chef",
            quantity: 1,
            amount: 0,
          });
        }
        if (bevParts.length > 0) {
          items.push({
            category: "OTRO",
            description: bevParts.join(" + "),
            quantity: 1,
            amount: d.explicit_beverage_amount,
          });
        }
        return {
          estado: d.status,
          categoria: normalizeCategoria(d.category),
          guest_name: d.guest_name,
          room_number: d.room_number,
          table_number: d.table_number,
          pax: d.pax,
          waiter: d.waiter,
          discount_percent: d.discount_percent,
          food_amount: 0,
          beverage_items: items,
          beverage_total: d.explicit_beverage_amount,
          beverage_concept: bevParts.join(" + "),
          needs_review: bevParts.length > 0 && d.explicit_beverage_amount === 0,
        };
      }
    );
    const deterministicMatchesHeader =
      extractedOt !== null &&
      matchesOpenTableHeaderTotals(extractedOt.header, detList);
    const parsedReservationCount = (parsed.reservations ?? []).filter(
      (reservation) =>
        Boolean(reservation.guest_name?.trim()) &&
        Number(reservation.pax) > 0
    ).length;
    const sourceReservations: ParsedCashReservation[] =
      deterministicMatchesHeader ||
      parsedReservationCount === 0 ||
      detList.length >= parsedReservationCount
        ? deterministicReservations
        : (parsed.reservations ?? []);

    const reservations: ParsedCashReservation[] = sourceReservations
      .map((r) => {
      const detMatch = detList.find(
        (d) =>
          d.guest_name.toLowerCase() === (r.guest_name ?? "").trim().toLowerCase() ||
          (d.table_number &&
            d.table_number.toLowerCase() === (r.table_number ?? "").trim().toLowerCase())
      );
      const estado = normalizeEstado(r.estado);
      const categoria = normalizeCategoria(r.categoria || detMatch?.category);
      const tableNum = (r.table_number || detMatch?.table_number || "").trim();
      const items = (r.beverage_items ?? []).map((bi) => ({
        category: (
          [
            "MARIDAJE",
            "BOTELLA",
            "BAR_PREMIUM",
            "CORTESIA",
            "PRIVADO",
            "MESA_CHEF",
            "OTRO",
          ].includes((bi.category ?? "").toUpperCase())
            ? (bi.category ?? "OTRO").toUpperCase()
            : "OTRO"
        ) as ParsedCashBeverageItem["category"],
        description: (bi.description ?? "").trim(),
        quantity: Math.max(1, Math.round(Number(bi.quantity) || 1)),
        amount: Math.max(0, Number(bi.amount) || 0),
      }));

      if (
        tableNum.toUpperCase() === "PRIV" &&
        !items.some((i) => i.category === "PRIVADO")
      ) {
        items.push({
          category: "PRIVADO",
          description: "Privado",
          quantity: 1,
          amount: 500,
        });
      }
      if (
        tableNum.toUpperCase() === "CHEF" &&
        !items.some((i) => i.category === "MESA_CHEF")
      ) {
        items.push({
          category: "MESA_CHEF",
          description: "Mesa Chef",
          quantity: 1,
          amount: 0,
        });
      }

      const itemsSum = items.reduce((s, i) => s + i.amount, 0);
      const beverageTotal = Math.max(
        0,
        Number(r.beverage_total) || itemsSum || detMatch?.explicit_beverage_amount || 0
      );
      const paxNum = Math.max(0, Math.round(Number(r.pax || detMatch?.pax) || 0));
      const discountPercent =
        categoria === "CORTESÍA"
          ? 100
          : Math.max(
              0,
              Math.min(
                100,
                Math.round(
                  Number(r.discount_percent || detMatch?.discount_percent) || 0
                )
              )
            );
      const explicitFood = Math.max(0, Number(r.food_amount) || 0);
      const rate = getRateForCategoria(categoria, categoryRates);
      const foodAmount =
        categoria === "CORTESÍA"
          ? 0
          : explicitFood > 0
            ? explicitFood
            : Math.round(paxNum * rate * (1 - discountPercent / 100));

      const detBevConcept = [detMatch?.bebida, detMatch?.barra]
        .filter(Boolean)
        .join(" + ");
      const beverageConcept = (r.beverage_concept || detBevConcept || "").trim();
      const hasUnpricedBeverage =
        items.some((i) => i.amount === 0 && i.category !== "MESA_CHEF") ||
        (Boolean(beverageConcept) && beverageTotal === 0);

      return {
        estado,
        categoria,
        guest_name: (r.guest_name || detMatch?.guest_name || "").trim(),
        room_number: (r.room_number || detMatch?.room_number || "").trim(),
        table_number: tableNum,
        pax: paxNum,
        waiter: (r.waiter || detMatch?.waiter || "").trim(),
        discount_percent: discountPercent,
        food_amount: foodAmount,
        beverage_items: items,
        beverage_total: beverageTotal,
        beverage_concept: beverageConcept,
        needs_review: estado === "SENTADA" && hasUnpricedBeverage,
      };
      })
      .filter(
        (reservation) =>
          reservation.guest_name.length > 0 && reservation.pax > 0
      );

    const totalPax = reservations.reduce(
      (sum, reservation) => sum + reservation.pax,
      0
    );
    const expectedGroups = extractedOt?.header.headerTotalGroups ?? null;
    const expectedPax = extractedOt?.header.headerTotalPax ?? null;
    const totalsMatch =
      expectedGroups !== null &&
      expectedPax !== null &&
      reservations.length === expectedGroups &&
      totalPax === expectedPax;
    const paxMismatchWarning =
      extractedOt?.header.isOpenTableReport &&
      expectedGroups !== null &&
      expectedPax !== null &&
      !totalsMatch
        ? `Revisa grupos/PAX: OpenTable reporta ${expectedGroups} grupos y ${expectedPax} PAX; se procesaron ${reservations.length} mesas y ${totalPax} PAX.`
        : null;

    const detectedCancelled = reservations.filter(
      (r) => r.estado === "CANCELADA"
    ).length;
    const detectedNoShow = reservations.filter(
      (r) => r.estado === "NO_SHOW"
    ).length;

    const cancelacionesCount = Math.max(
      Number(parsed.cancelaciones_count) || 0,
      detectedCancelled
    );
    const noShowCount = Math.max(
      Number(parsed.no_show_count) || 0,
      detectedNoShow
    );

    return NextResponse.json({
      service_date: serviceDate,
      header_total_groups: expectedGroups,
      pdf_reported_total_pax: expectedPax,
      calculated_total_pax: totalPax,
      pax_mismatch_warning: paxMismatchWarning,
      cancelaciones_count: cancelacionesCount,
      no_show_count: noShowCount,
      pdf_alimentos_total: Math.max(0, Number(parsed.pdf_alimentos_total) || 0),
      pdf_bebidas_total: Math.max(0, Number(parsed.pdf_bebidas_total) || 0),
      pdf_total_general: Math.max(0, Number(parsed.pdf_total_general) || 0),
      reservations,
    });
  } catch (err) {
    console.error("Error en POST /api/ai/parse-cash-opentable:", err);
    const status = err instanceof GeminiClientError ? err.status : 500;
    return NextResponse.json(
      {
        error: formatGeminiErrorMessage(err),
      },
      { status }
    );
  }
}
