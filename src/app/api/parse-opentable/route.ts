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
Eres el sistema operativo de alta gastronomía de Le Chique (Guía Michelin, Riviera Maya).
Analiza este reporte PDF real de OpenTable de Le Chique y extrae TODAS las reservaciones con máxima precisión.

ESTRUCTURA REAL DEL REPORTE OPENTABLE DE LE CHIQUE:
- Cada bloque inicia con Hora + PAX (ej. "6:00 p.m. 2", "7:30 p.m. 4", "8:00 p.m. 2"), seguido del nombre del huésped y el número de mesa (ej. "50", "51", "20", "40", "11", "14", "12", "30", "41", "21").
- Puede incluir número de habitación ("Hab 4460", "Hab 3611"), relación especial ("MDC 25%"), y estatus administrativo/pago/waiver ("LP. AUT", "Waiver ok", "Pendiente waiver").
  REGLA CRÍTICA: Pon habitación, "MDC 25%", "LP. AUT", "Waiver ok", "Pendiente waiver" en "notes" (notas administrativas), NUNCA los confundas ni los pongas como alergias.
- En "Preferencias de comida y bebida" vienen las alergias/dietas reales por comensal (ej. "1 no come cerdo", "1 alergia a camaron crudo").
- En "Eventos especiales" vienen las celebraciones (ej. "Aniversario", "Luna de miel", "Cumpleaños").

Catálogo actual del menú degustación (menu_items con orden, sección, platillo y alérgenos):
${JSON.stringify(menuItems)}

Plantillas de alergias registradas (allergy_templates con keyword, sustitucion_sugerida y sustituciones_por_tiempo):
${JSON.stringify(allergyTemplates)}

Instrucciones de salida:
1. Extrae todas las reservas con: folio, reservation_time, guest_name, pax (entero), table_number, category ("HUÉSPED XCARET" o "PREFERENTE"), room_number (ej. "4460"), celebrations, notes (incluyendo habitación, MDC, LP. AUT / Waiver y observaciones generales), allergies (resumen limpio o "" si no hay alergias).
2. Para cada comensal con alergia o dieta distinta, llena "guest_profiles" con:
   - guest_label: ej. "Comensal 1", "Comensal 2"
   - allergy: ej. "Alergia a camarón crudo", "No come cerdo"
   - changes: arreglo de sustituciones exactas de cocina (ej. "* sin castacan", "* solo pulpo", "* sin acocil", "* solo espuma", "* pescado") cruzando allergy_templates y menu_items.
3. Si una mesa no tiene alergias, deja "allergies": "" y "guest_profiles": [].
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
          "No se pudo analizar el PDF con Gemini IA; usando lectura local de respaldo.",
      },
      { status: 500 }
    );
  }
}
