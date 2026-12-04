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
      mode,
      question,
      role,
      currentDate,
      comandasToday = [],
      futurePax = [],
      menuItems = [],
    } = (await req.json()) as {
      mode?: string;
      question?: string;
      role?: string;
      currentDate?: string;
      comandasToday?: Array<{ pax?: number }>;
      futurePax?: unknown[];
      menuItems?: unknown[];
    };

    const isRestrictedRole = role === "cocinero" || role === "mesero";

    if (mode === "lucky_day") {
      const totalPaxToday = comandasToday.reduce(
        (sum, c) => sum + (Number(c?.pax) || 0),
        0
      );
      const totalMesasToday = comandasToday.length;

      const luckyPrompt = `
Eres el mentor de excelencia gastronómica de Le Chique (Guía Michelin, Riviera Maya).
Genera un impulso motivacional único ("Lucky Day") para este integrante del equipo antes o durante su turno.

Datos del turno:
- Puesto del integrante: ${role || "equipo"}
- Fecha: ${currentDate}
- Volumen del día: ${totalMesasToday} mesas, ${totalPaxToday} PAX.
${
  isRestrictedRole
    ? "REGLA: No menciones precios, ventas ni datos financieros."
    : ""
}

Devuelve un JSON con:
- lucky_number: entero aleatorio entre 1 y 99.
- number_meaning: significado corto y positivo ligado al servicio de hoy (máx. 12 palabras).
- motivational_quote: frase motivacional potente de excelencia, trabajo en equipo y orgullo por el oficio (máx. 22 palabras).
- daily_mission: misión concreta, positiva y accionable para mejorar el turno hoy (ej. apoyar a otra estación, anticipar un detalle en el pase o salón).
- power_word: palabra clave del día en MAYÚSCULAS (ej. PRECISIÓN, SINERGIA, TEMPLE, EXCELENCIA).
`;

      const luckyRes = await generateWithFallback({
        contents: luckyPrompt,
        config: {
          temperature: 0.95,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              lucky_number: { type: Type.INTEGER },
              number_meaning: { type: Type.STRING },
              motivational_quote: { type: Type.STRING },
              daily_mission: { type: Type.STRING },
              power_word: { type: Type.STRING },
            },
            required: [
              "lucky_number",
              "number_meaning",
              "motivational_quote",
              "daily_mission",
              "power_word",
            ],
          },
        },
      });

      const parsed = JSON.parse(luckyRes.text || "{}");
      return NextResponse.json(parsed);
    }

    if (!question?.trim()) {
      return NextResponse.json(
        { error: "Escribe una pregunta para el asistente." },
        { status: 400 }
      );
    }

    const systemInstruction = `
Eres el Asistente Operativo IA de Le Chique (Guía Michelin, Riviera Maya).
Responde en español de forma directa, ejecutiva y precisa, usando viñetas cortas y negritas para números clave.
Fecha actual de operación: ${currentDate}.
Rol del usuario que consulta: ${role}.
${
  isRestrictedRole
    ? "REGLA DE SEGURIDAD: Este usuario es cocinero o mesero. Responde ÚNICAMENTE sobre PAX del día, PAX futuros, alergias y tiempos del menú. Nunca menciones precios, ventas, caja ni datos financieros."
    : "Puedes responder sobre PAX, mesas, horarios, alergias, cambios de menú, celebraciones y métricas operativas del turno."
}
Basa todas tus respuestas exclusivamente en los datos reales proporcionados del sistema. Si un dato no está registrado, indícalo claramente sin inventar.
`;

    const contextPayload = `
COMANDAS DEL DÍA (${currentDate}):
${JSON.stringify(comandasToday)}

PROYECCIÓN DE PAX FUTUROS:
${JSON.stringify(futurePax)}

MENÚ DEGUSTACIÓN ACTIVO:
${JSON.stringify(menuItems)}

PREGUNTA DEL EQUIPO:
${question}
`;

    const response = await generateWithFallback({
      contents: contextPayload,
      config: {
        systemInstruction,
        temperature: 0.2,
      },
    });

    return NextResponse.json({
      answer: response.text || "Sin respuesta disponible.",
    });
  } catch (error) {
    console.error("Error en assistant con Gemini:", error);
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
