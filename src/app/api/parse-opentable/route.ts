import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    const { pdfBase64 } = (await req.json()) as {
      pdfBase64?: string;
    };

    if (!pdfBase64) {
      return NextResponse.json(
        { error: "No se recibió el archivo PDF." },
        { status: 400 }
      );
    }

    const prompt = `
Eres el sistema operativo de alta gastronomía de Le Chique (Guía Michelin, Riviera Maya).
Analiza este reporte PDF real de OpenTable de Le Chique y extrae TODAS las reservaciones con precisión absoluta.

REGLAS ESTRICTAS PARA EL REPORTE OPENTABLE DE LE CHIQUE:
1. Cada reserva real empieza con Hora + PAX (ej. "6:00 p.m. 2", "7:00 p.m. 2", "7:30 p.m. 4", "8:00 p.m. 2"), seguido del nombre completo del huésped y el número de mesa que aparece justo debajo/al lado (ej. "50", "51", "20", "40", "11", "14", "12", "30", "41", "21").
   - NUNCA crees una reserva a partir de textos dentro de las notas como "*Hora:* 6:00 hrs.", fechas de creación o códigos PMS, y NUNCA dupliques reservas.
2. Extrae "table_number" (el número de mesa como "50", "51", "20", etc.). Si no aparece, déjalo "".
3. Extrae "allergies" ÚNICAMENTE de la sección "Preferencias de comida y bebida" o menciones explícitas de alergias/dietas (ej. "1 no come cerdo", "1 alergia a camaron crudo").
   - Si dice "N/A", "NO MENCIONA", "SIN ALERGIAS" o no hay restricción real, deja "allergies" vacío ("").
   - NUNCA inventes textos como "24 comensales" o "38 comensales".
4. Extrae "celebrations" ÚNICAMENTE de "Eventos especiales" o "CELEBRACIONES:" (ej. "Aniversario", "Luna de miel", "Cumpleaños"). Si no hay evento especial, deja "celebrations" vacío ("").
5. Pon habitación ("Hab 4460"), "MDC 25%", "LP. AUT", "Waiver ok", "Pendiente waiver" en "notes" (y "room_number" si aplica), NUNCA en "allergies".
6. NO apliques cambios de platillos automáticamente: devuelve siempre "menu_changes": [] y "guest_profiles": [].
`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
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
            service_summary: { type: Type.STRING },
            reservations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  folio: { type: Type.STRING },
                  reservation_time: { type: Type.STRING },
                  guest_name: { type: Type.STRING },
                  pax: { type: Type.INTEGER },
                  table_number: { type: Type.STRING },
                  category: { type: Type.STRING },
                  room_number: { type: Type.STRING },
                  allergies: { type: Type.STRING },
                  celebrations: { type: Type.STRING },
                  notes: { type: Type.STRING },
                },
                required: ["reservation_time", "guest_name", "pax"],
              },
            },
          },
          required: ["reservations"],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{"reservations":[]}');
    return NextResponse.json(parsed);
  } catch (error) {
    console.error("Error en parse-opentable con Gemini:", error);
    return NextResponse.json(
      {
        error:
          "No se pudo analizar el PDF con Gemini IA. Verifica GEMINI_API_KEY e inténtalo de nuevo.",
      },
      { status: 500 }
    );
  }
}
