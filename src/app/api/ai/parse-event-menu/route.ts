import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    const {
      rawText,
      pdfBase64,
      eventName = "",
      guestChef = "",
    } = (await req.json()) as {
      rawText?: string;
      pdfBase64?: string;
      eventName?: string;
      guestChef?: string;
    };

    if (!rawText?.trim() && !pdfBase64) {
      return NextResponse.json(
        { error: "Proporciona texto o un PDF del menú del evento." },
        { status: 400 }
      );
    }

    const prompt = `
Eres el sistema operativo de alta gastronomía de Le Chique (Guía Michelin).
Extrae TODOS los tiempos de este Menú Evento (${eventName || "Cena Especial"} · Chef Invitado: ${guestChef || "Por definir"}).

Para cada platillo devuelve:
- orden: número secuencial (1.0, 2.0, 3.0...)
- seccion: ej. "Snack", "Entrada", "Mar", "Tierra", "Postre", "Petit Fours"
- platillo: nombre limpio del tiempo
- firma: "Le Chique" o "${guestChef || "Chef Invitado"}" según corresponda
- alergenos: lista separada por comas de ingredientes/alérgenos probables (ej. "mariscos, camaron, cerdo, lacteos, gluten, nueces, alcohol"), o "" si no aplica.
${rawText ? `\nTEXTO DEL MENÚ:\n${rawText}` : ""}
`;

    const contents = pdfBase64
      ? [
          {
            inlineData: {
              mimeType: "application/pdf",
              data: pdfBase64,
            },
          },
          prompt,
        ]
      : prompt;

    const response = await generateWithFallback({
      contents,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  orden: { type: Type.NUMBER },
                  seccion: { type: Type.STRING },
                  platillo: { type: Type.STRING },
                  firma: { type: Type.STRING },
                  alergenos: { type: Type.STRING },
                },
                required: ["orden", "seccion", "platillo", "firma"],
              },
            },
          },
          required: ["items"],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{"items":[]}');
    return NextResponse.json(parsed);
  } catch (error) {
    console.error("Error en parse-event-menu:", error);
    const status = error instanceof GeminiClientError ? error.status : 500;
    return NextResponse.json(
      {
        error: formatGeminiErrorMessage(
          error,
          "El servicio de IA está saturado temporalmente. Intenta de nuevo en unos segundos."
        ),
      },
      { status }
    );
  }
}
