import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    const {
      question,
      role,
      currentDate,
      comandasToday = [],
      futurePax = [],
      menuItems = [],
    } = (await req.json()) as {
      question?: string;
      role?: string;
      currentDate?: string;
      comandasToday?: unknown[];
      futurePax?: unknown[];
      menuItems?: unknown[];
    };

    if (!question?.trim()) {
      return NextResponse.json(
        { error: "Escribe una pregunta para el asistente." },
        { status: 400 }
      );
    }

    const isRestrictedRole = role === "cocinero" || role === "mesero";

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

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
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
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Error al consultar el asistente IA.",
      },
      { status: 500 }
    );
  }
}
