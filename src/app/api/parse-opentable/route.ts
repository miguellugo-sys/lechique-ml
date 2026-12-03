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

    const {
      pdfBase64,
      menuItems = [],
      allergyTemplates = [],
    } = (await req.json()) as {
      pdfBase64?: string;
      menuItems?: unknown[];
      allergyTemplates?: unknown[];
    };

    if (!pdfBase64) {
      return NextResponse.json(
        { error: "No se recibió el archivo PDF." },
        { status: 400 }
      );
    }

    const prompt = `
Eres el sistema operativo de alta gastronomía de Le Chique (Guía Michelin).
Analiza este reporte PDF de OpenTable del turno y extrae TODAS las reservaciones con máxima precisión.

Catálogo actual del menú degustación (menu_items):
${JSON.stringify(menuItems)}

Plantillas de alergias registradas (allergy_templates):
${JSON.stringify(allergyTemplates)}

Instrucciones críticas:
1. Extrae cada mesa/reserva: hora (ej. "7:00 p.m."), nombre/apellido del huésped, PAX (número entero), número de mesa (si aparece), habitación (si aparece) y categoría ("HUÉSPED XCARET" si menciona huésped/hotel/Xcaret/in-house, o "PREFERENTE" si indica externo/preferente/local).
2. Separa claramente las ALERGIAS / RESTRICCIONES DIETÉTICAS (ej. "1 alergia a camarón crudo", "1 no come cerdo", "2 veganos", "celiaco") de las OBSERVACIONES / CELEBRACIONES (ej. "Luna de miel", "Aniversario", "Cumpleaños", "Mesa VIP").
3. Cruza las alergias detectadas con el catálogo del menú degustación y llena "menu_changes" indicando qué tiempo/platillo debe sustituirse y cuál es la sustitución sugerida.
4. Si una mesa explícitamente dice que no tiene alergias, deja "allergies" vacío ("") y pon "SIN ALERGIAS" en "notes" junto con su celebración si aplica.
`;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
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
                  menu_changes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        sort_order: { type: Type.NUMBER },
                        section: { type: Type.STRING },
                        original_dish: { type: Type.STRING },
                        replacement_dish: { type: Type.STRING },
                        reason: { type: Type.STRING },
                      },
                    },
                  },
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
          error instanceof Error
            ? error.message
            : "Error procesando el PDF con Gemini.",
      },
      { status: 500 }
    );
  }
}
