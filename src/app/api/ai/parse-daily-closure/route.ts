import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";
import { extractOpenTablePdfData } from "@/lib/openTableParser";
import {
  DEFAULT_TIMEZONE,
  getTodayInTimeZone,
} from "@/lib/timezone";

export const maxDuration = 60;

interface ParsedDailyClosure {
  service_date?: string;
  alimentos?: unknown;
  bebidas?: unknown;
  total_general?: unknown;
  pax_totales?: unknown;
  cancelaciones?: unknown;
  privado?: unknown;
  notas?: string;
  waiter_assignments?: Array<{
    table_number?: string;
    guest_name?: string;
    waiter?: string;
  }>;
}

function normalizeMoneyAmount(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 100) / 100);
  }
  const str = String(raw ?? "").replace(/[^0-9.,-]/g, "").trim();
  if (!str) return 0;

  // Formato europeo/local "167.985,00" -> "167985.00"
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(str)) {
    const cleaned = str.replaceAll(".", "").replace(",", ".");
    return Math.max(0, Number(cleaned) || 0);
  }
  // Formato US/MX "167,985.00" -> "167985.00"
  const cleaned = str.replaceAll(",", "");
  return Math.max(0, Number(cleaned) || 0);
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const fallbackLocalDate = getTodayInTimeZone(DEFAULT_TIMEZONE);

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "No se recibió el archivo PDF en el formulario." },
        { status: 400 }
      );
    }

    const arrayBuf = await file.arrayBuffer();
    const base64 = Buffer.from(arrayBuf).toString("base64");
    const currentYear = Number(fallbackLocalDate.slice(0, 4)) || 2026;
    let extractedOt: Awaited<ReturnType<typeof extractOpenTablePdfData>> | null =
      null;
    try {
      extractedOt = await extractOpenTablePdfData(
        new Uint8Array(arrayBuf),
        currentYear
      );
    } catch (pdfError) {
      console.warn("[parse-daily-closure] Falló extracción OpenTable:", pdfError);
    }

    if (!process.env.GEMINI_API_KEY) {
      if (!extractedOt?.header.isOpenTableReport) {
        return NextResponse.json(
          { error: "Falta configurar GEMINI_API_KEY en el servidor." },
          { status: 500 }
        );
      }
      return NextResponse.json({
        service_date: extractedOt.header.serviceDate || fallbackLocalDate,
        alimentos: 0,
        bebidas: 0,
        total_general: 0,
        pax_totales: extractedOt.header.headerTotalPax ?? 0,
        cancelaciones: 0,
        privado: 0,
        notas: "",
        waiter_assignments: extractedOt.deterministicReservations
          .filter((reservation) => reservation.waiter)
          .map((reservation) => ({
            table_number: reservation.table_number,
            guest_name: reservation.guest_name,
            waiter: reservation.waiter,
          })),
        is_opentable: true,
      });
    }

    const prompt = `
Eres el sistema de auditoría y cierre de caja de LE CHIQUE (Guía Michelin, Riviera Maya).
Analiza VISUALMENTE este PDF (hoja de cierre exportada por las hostess) y extrae los totales exactos.

REGLAS ESTRICTAS DE LECTURA VISUAL:
1. "service_date": formato ISO "YYYY-MM-DD". Si es un reporte OpenTable, lee ÚNICAMENTE el encabezado superior de la Página 1 e IGNORA fechas dentro de comentarios de huéspedes. Si no aparece el año, asume ${currentYear}.
2. "alimentos": monto numérico total de ALIMENTO / ALIMENTOS.
3. "bebidas": monto numérico total de BEBIDAS.
4. "total_general": monto numérico de TOTAL GENERAL / TOTAL.
   - ATENCIÓN VISUAL: Si el símbolo "$" está pegado al número en la celda (ej. "$167,985.00"), NO lo confundas con un "8" ni con ningún dígito. "$167,985.00" es 167985.
5. "pax_totales": entero exacto de PAX TOTALES.
   - REGLA CRÍTICA DE PIE DE PÁGINA: En el reporte de Excel de Le Chique aparecen muy juntas las etiquetas "PAX TOTALES" y "Cancelaciones" (ej. "PAX TOTALES | 25 | Cancelaciones | 2").
   - El número debajo o junto a "PAX TOTALES" (ej. 25) es SIEMPRE "pax_totales", NUNCA "cancelaciones" ni "no_shows".
6. "cancelaciones": entero exacto que corresponde ÚNICAMENTE a la celda específica de "Cancelaciones" o "No Shows". Si no hay un número explícito escrito junto a "Cancelaciones" / "No Shows", devuelve SIEMPRE 0. NUNCA pongas el valor de PAX TOTALES (ej. 25) en "cancelaciones".
7. "privado": monto o conteo de PRIVADO ($500 c/u si aplica). Si no aparece, 0.
8. "notas": cualquier observación, desglose adicional de maridajes/botellas/cortesías o mesero visible en la hoja. Si no hay, "".
9. "waiter_assignments": arreglo opcional con cada mesa del reporte donde aparezca mesero: { table_number, guest_name, waiter }.${extractedOt?.cleanedTextForAI ? `\nTEXTO OPENTABLE PREPROCESADO SIN HISTORIALES:\n${extractedOt.cleanedTextForAI.slice(0, 26000)}` : ""}
`;

    let parsed: ParsedDailyClosure = {};
    try {
      const response = await generateWithFallback({
      contents: [
        {
          inlineData: {
            mimeType: "application/pdf",
            data: base64,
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
            alimentos: { type: Type.NUMBER },
            bebidas: { type: Type.NUMBER },
            total_general: { type: Type.NUMBER },
            pax_totales: { type: Type.INTEGER },
            cancelaciones: { type: Type.INTEGER },
            privado: { type: Type.NUMBER },
            notas: { type: Type.STRING },
            waiter_assignments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  table_number: { type: Type.STRING },
                  guest_name: { type: Type.STRING },
                  waiter: { type: Type.STRING },
                },
                required: ["table_number", "guest_name", "waiter"],
              },
            },
          },
          required: [
            "service_date",
            "alimentos",
            "bebidas",
            "total_general",
            "pax_totales",
            "cancelaciones",
            "privado",
            "notas",
          ],
        },
      },
      });

      parsed = JSON.parse(response.text || "{}") as ParsedDailyClosure;
    } catch (aiError) {
      if (!extractedOt?.header.isOpenTableReport) throw aiError;
      console.warn(
        "[parse-daily-closure] Gemini falló; usando encabezado OpenTable:",
        aiError
      );
    }

    const rawDate = (parsed.service_date ?? "").trim();
    const serviceDate = extractedOt?.header.isOpenTableReport
      ? extractedOt.header.serviceDate || fallbackLocalDate
      : /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
        ? rawDate
        : fallbackLocalDate;

    const alimentos = normalizeMoneyAmount(parsed.alimentos);
    const bebidas = normalizeMoneyAmount(parsed.bebidas);
    const parsedTotal = normalizeMoneyAmount(parsed.total_general);
    const totalGeneral = parsedTotal > 0 ? parsedTotal : alimentos + bebidas;
    const paxTotales =
      extractedOt?.header.isOpenTableReport &&
      extractedOt.header.headerTotalPax !== null
        ? extractedOt.header.headerTotalPax
        : Math.max(0, Math.round(Number(parsed.pax_totales) || 0));
    let cancelaciones = Math.max(
      0,
      Math.round(Number(parsed.cancelaciones) || 0)
    );
    // Protección adicional: si Gemini copió por error PAX TOTALES (ej. 25) en cancelaciones
    if (paxTotales >= 10 && cancelaciones === paxTotales) {
      cancelaciones = 0;
    }
    const privado = normalizeMoneyAmount(parsed.privado);
    const notas = (parsed.notas ?? "").trim();

    return NextResponse.json({
      service_date: serviceDate,
      alimentos,
      bebidas,
      total_general: totalGeneral,
      pax_totales: paxTotales,
      cancelaciones,
      privado,
      notas,
      waiter_assignments:
        parsed.waiter_assignments?.length
          ? parsed.waiter_assignments
          : extractedOt?.deterministicReservations
              .filter((reservation) => reservation.waiter)
              .map((reservation) => ({
                table_number: reservation.table_number,
                guest_name: reservation.guest_name,
                waiter: reservation.waiter,
              })) ?? [],
      is_opentable: Boolean(extractedOt?.header.isOpenTableReport),
    });
  } catch (err) {
    console.error("Error en POST /api/ai/parse-daily-closure:", err);
    const status = err instanceof GeminiClientError ? err.status : 500;
    return NextResponse.json(
      {
        error: formatGeminiErrorMessage(err),
      },
      { status }
    );
  }
}
