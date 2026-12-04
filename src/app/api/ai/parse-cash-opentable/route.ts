import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";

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
    | "CORTESÍA"
    | "EVENTO";
  guest_name: string;
  room_number: string;
  table_number: string;
  pax: number;
  waiter: string;
  food_amount: number;
  beverage_items: ParsedCashBeverageItem[];
  beverage_total: number;
  beverage_concept: string;
  needs_review: boolean;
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
): "HUÉSPED XCARET" | "PREFERENTE" | "EXTERNO" | "CORTESÍA" | "EVENTO" {
  const v = (raw ?? "")
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  if (v.includes("CORTESIA")) return "CORTESÍA";
  if (v.includes("EVENTO")) return "EVENTO";
  if (v.includes("EXTERNO")) return "EXTERNO";
  if (v.includes("PREFERENTE") || v.includes("MDC")) return "PREFERENTE";
  return "HUÉSPED XCARET";
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    const { pdfBase64, categoryRates } = (await req.json()) as {
      pdfBase64?: string;
      categoryRates?: Record<string, number>;
    };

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

    const currentYear = new Date().getFullYear();
    const prompt = `
Eres el sistema de auditoría y cierre de caja de Le Chique (Guía Michelin, Riviera Maya).
Analiza este reporte PDF de cierre de OpenTable al final del servicio y extrae la fecha exacta del servicio y TODAS las reservaciones con FIDELIDAD PUNTUAL AL PDF (CERO DATOS INVENTADOS).

REGLAS ESTRICTAS:
0. "service_date": OBLIGATORIO en formato ISO "YYYY-MM-DD" (ej. "2026-12-04"). Lee la fecha exacta del encabezado o portada del reporte de OpenTable. Si el PDF no especifica el año, asume ${currentYear}.
1. FIDELIDAD ABSOLUTA: Si un monto, mesero, habitación o precio de bebida NO aparece en el PDF, NO lo inventes ni lo estimes. Déjalo en 0 o "" y marca "needs_review": true.
2. "estado": clasifica cada reservación del reporte como:
   - "SENTADA" (sentada, finalizada, pagada, confirmada o activa en el servicio)
   - "CANCELADA" (cancelada / cancelled)
   - "NO_SHOW" (no show / no-show / ausente)
3. "categoria": clasifica exactamente en una de:
   - "HUÉSPED XCARET" (si tiene habitación, PMS o huésped hotel)
   - "PREFERENTE" (MDC / preferente)
   - "EXTERNO" (cliente externo sin hotel ni MDC)
   - "CORTESÍA" (cortesía / house / VIP sin cargo)
   - "EVENTO" (evento privado / buyout / cena especial)
4. "guest_name": nombre completo del titular.
5. "room_number": número de habitación si aparece (ej. "4460"), si no "".
6. "table_number": número de mesa exacto si aparece (ej. "50", "14"), si no "".
7. "pax": entero exacto de comensales.
8. "waiter": nombre del mesero/servidor si aparece en el PDF, si no "".
9. "food_amount": monto numérico de alimentos SOLO si viene explícito en el PDF (o calculable por tarifa de categoría configurada). Si no aparece, pon 0 y marca "needs_review": true.
10. "beverage_items": extrae puntualmente del texto o notas de cada mesa cualquier venta o consumo capturado durante el servicio:
   - category: "MARIDAJE" (ej. Saasil, Maridaje Mexicano, Maridaje Clásico, Sin alcohol), "BOTELLA" (botellas de vino con nombre/precio), "BAR_PREMIUM" (consumo de bar premium / coctelería / destilados), "CORTESIA" (cortesías de bebida/vino), "PRIVADO" (cargo privado), "MESA_CHEF" (Mesa Chef), u "OTRO".
   - description: texto limpio puntual (ej. "Maridaje Saasil", "Vino Tinto X", "Bar Premium").
   - quantity: cantidad entera (default 1).
   - amount: monto total en MXN de ese ítem si aparece en el PDF; si no aparece precio, pon 0.
11. "beverage_total": suma numérica de los montos de "beverage_items" detectados en esa mesa (0 si ninguno especifica precio).
12. "beverage_concept": resumen limpio y puntual del consumo de bebida detectado en el PDF (ej. "2x Maridaje Saasil + 1 Botella"), o "" si no hay consumo registrado.
13. "needs_review": true si falta el monto de alimentos, o si se detectaron conceptos de bebida sin precio, o si falta un dato clave para cierre.
14. "cancelaciones_count": conteo entero exacto de reservas con estado CANCELADA en el PDF.
15. "no_show_count": conteo entero exacto de reservas con estado NO_SHOW en el PDF.${ratesText}
`;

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

    const parsed = JSON.parse(
      response.text ||
        '{"service_date":"","cancelaciones_count":0,"no_show_count":0,"reservations":[]}'
    ) as {
      service_date?: string;
      cancelaciones_count?: number;
      no_show_count?: number;
      reservations?: ParsedCashReservation[];
    };

    const rawServiceDate = (parsed.service_date ?? "").trim();
    const serviceDate = /^\d{4}-\d{2}-\d{2}$/.test(rawServiceDate)
      ? rawServiceDate
      : "";

    const reservations: ParsedCashReservation[] = (
      parsed.reservations ?? []
    ).map((r) => {
      const estado = normalizeEstado(r.estado);
      const categoria = normalizeCategoria(r.categoria);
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

      const itemsSum = items.reduce((s, i) => s + i.amount, 0);
      const beverageTotal = Math.max(0, Number(r.beverage_total) || itemsSum);
      const foodAmount = Math.max(0, Number(r.food_amount) || 0);
      const beverageConcept = (r.beverage_concept ?? "").trim();
      const hasUnpricedBeverage = items.some((i) => i.amount === 0) ||
        (Boolean(beverageConcept) && beverageTotal === 0);

      return {
        estado,
        categoria,
        guest_name: (r.guest_name ?? "").trim(),
        room_number: (r.room_number ?? "").trim(),
        table_number: (r.table_number ?? "").trim(),
        pax: Math.max(0, Math.round(Number(r.pax) || 0)),
        waiter: (r.waiter ?? "").trim(),
        food_amount: foodAmount,
        beverage_items: items,
        beverage_total: beverageTotal,
        beverage_concept: beverageConcept,
        needs_review:
          Boolean(r.needs_review) ||
          (estado === "SENTADA" && (foodAmount === 0 || hasUnpricedBeverage)),
      };
    });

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
      cancelaciones_count: cancelacionesCount,
      no_show_count: noShowCount,
      reservations,
    });
  } catch (err) {
    console.error("Error en POST /api/ai/parse-cash-opentable:", err);
    const status = err instanceof GeminiClientError ? err.status : 500;
    return NextResponse.json(
      {
        error: formatGeminiErrorMessage(
          err,
          "El servicio de IA está saturado temporalmente. Intenta de nuevo en unos segundos."
        ),
      },
      { status }
    );
  }
}
