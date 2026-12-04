import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";

export const maxDuration = 60;

const SPANISH_MONTHS: Record<string, string> = {
  enero: "01",
  febrero: "02",
  marzo: "03",
  abril: "04",
  mayo: "05",
  junio: "06",
  julio: "07",
  agosto: "08",
  septiembre: "09",
  setiembre: "09",
  octubre: "10",
  noviembre: "11",
  diciembre: "12",
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
  dic: "12",
  ene: "01",
  abr: "04",
  ago: "08",
};

function inferDateFromFileName(fileName: string): string {
  const norm = fileName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  const isoMatch = norm.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  const currentYear = new Date().getFullYear();
  const dayMonthMatch = norm.match(
    /(\d{1,2})\s*[_\-\sde]*([a-z]+)(?:\s*[_\-\sdel]*(\d{4}))?/
  );
  if (dayMonthMatch) {
    const day = dayMonthMatch[1].padStart(2, "0");
    const monthWord = dayMonthMatch[2];
    const month = SPANISH_MONTHS[monthWord];
    const year = dayMonthMatch[3] || String(currentYear);
    if (month) {
      return `${year}-${month}-${day}`;
    }
  }

  return "";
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
    const rawFileName = formData.get("fileName");
    const fileName =
      typeof rawFileName === "string" && rawFileName.trim()
        ? rawFileName.trim()
        : file instanceof File
          ? file.name
          : "cierre.pdf";

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "No se recibió el archivo PDF en el formulario." },
        { status: 400 }
      );
    }

    const arrayBuf = await file.arrayBuffer();
    const base64 = Buffer.from(arrayBuf).toString("base64");
    const currentYear = new Date().getFullYear();

    const prompt = `
Eres el sistema de auditoría y cierre de caja de LE CHIQUE (Guía Michelin, Riviera Maya).
Analiza VISUALMENTE este PDF (hoja de cierre exportada desde Excel por las hostess, archivo: "${fileName}") y extrae los totales exactos.

REGLAS ESTRICTAS DE LECTURA VISUAL:
1. "service_date": formato ISO "YYYY-MM-DD". Léela del campo FECHA del documento. Si no aparece el año, asume ${currentYear}. Si no es legible en la hoja, infiérela del nombre del archivo "${fileName}" (ej. "03 DICIEMBRE.pdf" -> "${currentYear}-12-03").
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
`;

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

    const parsed = JSON.parse(response.text || "{}") as {
      service_date?: string;
      alimentos?: unknown;
      bebidas?: unknown;
      total_general?: unknown;
      pax_totales?: unknown;
      cancelaciones?: unknown;
      privado?: unknown;
      notas?: string;
    };

    const rawDate = (parsed.service_date ?? "").trim();
    const fileNameDate = inferDateFromFileName(fileName);
    let serviceDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
      ? rawDate
      : fileNameDate;

    // Si el nombre del archivo trae fecha clara (ej. "03 DICIEMBRE.pdf") y difiere por 1 día o es ambigua, priorizar la del archivo
    if (fileNameDate) {
      if (!serviceDate) {
        serviceDate = fileNameDate;
      } else if (serviceDate !== fileNameDate) {
        const [ay, am, ad] = serviceDate.split("-").map(Number);
        const [by, bm, bd] = fileNameDate.split("-").map(Number);
        const diffDays = Math.abs(
          Math.round(
            (Date.UTC(ay, am - 1, ad) - Date.UTC(by, bm - 1, bd)) / 86400000
          )
        );
        if (diffDays <= 1) {
          serviceDate = fileNameDate;
        }
      }
    }

    const alimentos = normalizeMoneyAmount(parsed.alimentos);
    const bebidas = normalizeMoneyAmount(parsed.bebidas);
    const parsedTotal = normalizeMoneyAmount(parsed.total_general);
    const totalGeneral = parsedTotal > 0 ? parsedTotal : alimentos + bebidas;
    const paxTotales = Math.max(0, Math.round(Number(parsed.pax_totales) || 0));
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
