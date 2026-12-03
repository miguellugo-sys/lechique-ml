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
Analiza este reporte PDF de OpenTable del turno y extrae TODAS las reservaciones con máxima precisión, incluyendo el desglose INDIVIDUAL POR COMENSAL dentro de cada mesa.

Catálogo actual del menú degustación (menu_items con orden, platillo y alergenos):
${JSON.stringify(menuItems)}

Plantillas de alergias registradas (allergy_templates con keyword, sustitucion_sugerida y sustituciones_por_tiempo):
${JSON.stringify(allergyTemplates)}

Instrucciones críticas:
1. Extrae cada mesa/reserva: hora (ej. "7:00 p.m."), nombre/apellido del huésped, PAX (número entero), número de mesa (si aparece), habitación (si aparece) y categoría ("HUÉSPED XCARET" si menciona huésped/hotel/Xcaret/in-house, o "PREFERENTE" si indica externo/preferente/local).
2. Separa claramente:
   - "celebrations": texto limpio con ocasiones especiales (ej. "Luna de miel", "Aniversario", "Cumpleaños", "Mesa VIP"), o "" si no hay.
   - "guest_profiles": arreglo con CADA comensal que tiene restricción o alergia distinta dentro de la mesa. Ej:
     [
       {
         "guest_label": "Comensal 1",
         "allergy": "Alergia a camarón crudo",
         "changes": [{ "sort_order": 3.0, "original_dish": "Guacamaya + Acocil", "replacement_dish": "Versión sin mariscos" }]
       },
       {
         "guest_label": "Comensal 2",
         "allergy": "No come cerdo",
         "changes": [{ "sort_order": 2.0, "original_dish": "Carne Apache", "replacement_dish": "Sustitución sin cerdo" }]
       }
     ]
   Si la mesa tiene varios comensales sin alergias y ninguno con restricción, devuelve "guest_profiles": [].
3. Para generar "changes" dentro de cada "guest_profile", cruza automáticamente:
   - Los "alergenos" declarados en cada platillo de menu_items.
   - Las reglas y "sustituciones_por_tiempo" definidas en allergy_templates.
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
                  guest_profiles: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        guest_label: { type: Type.STRING },
                        allergy: { type: Type.STRING },
                        changes: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              sort_order: { type: Type.NUMBER },
                              original_dish: { type: Type.STRING },
                              replacement_dish: { type: Type.STRING },
                            },
                            required: [
                              "sort_order",
                              "original_dish",
                              "replacement_dish",
                            ],
                          },
                        },
                      },
                      required: ["guest_label", "allergy", "changes"],
                    },
                  },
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
