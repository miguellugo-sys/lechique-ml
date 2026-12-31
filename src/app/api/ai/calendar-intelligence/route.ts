import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import { generateWithFallback } from "@/lib/geminiClient";

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    const body = (await req.json()) as {
      mode?: "parse" | "audit";
      text?: string;
      referenceYear?: number;
      monthLabel?: string;
      staffNames?: string[];
      eventsSummary?: unknown[];
      pulseSummary?: unknown[];
      conflictsSummary?: unknown[];
    };

    if (body.mode === "parse") {
      const rawText = (body.text ?? "").trim();
      if (!rawText) {
        return NextResponse.json({ events: [] });
      }
      const year = body.referenceYear || new Date().getFullYear();
      const staffHint = Array.isArray(body.staffNames) && body.staffNames.length > 0
        ? `Personal registrado en el restaurante: ${body.staffNames.join(", ")}.`
        : "";

      const prompt = `Eres el asistente ejecutivo de administraci\u00f3n de un restaurante de alta cocina (a\u00f1o base: ${year}).
Extrae uno o varios eventos del siguiente texto en espa\u00f1ol y devu\u00e9lvelos estructurados.
${staffHint}

REGLAS:
- category solo puede ser: "vacaciones", "cumpleanos", "restaurante", "operacion".
- area sugerida: "Cocina Caliente", "Cuarto Fr\u00edo", "Pasteler\u00eda", "Sala / Servicio", "Hostess", "Sommelier / Barra", "Gerencia" o "General".
- impact_level solo puede ser: "normal", "alta_demanda", "critico".
- Si es un cumplea\u00f1os o aniversario anual, marca recurring_yearly = true y end_date = start_date.
- Fechas siempre en formato YYYY-MM-DD.

TEXTO DEL ADMIN:
${rawText}`;

      const response = await generateWithFallback({
        contents: [{ text: prompt }],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              events: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING },
                    title: { type: Type.STRING },
                    person_name: { type: Type.STRING },
                    area: { type: Type.STRING },
                    start_date: { type: Type.STRING },
                    end_date: { type: Type.STRING },
                    recurring_yearly: { type: Type.BOOLEAN },
                    impact_level: { type: Type.STRING },
                    notes: { type: Type.STRING },
                  },
                  required: [
                    "category",
                    "title",
                    "start_date",
                    "end_date",
                    "recurring_yearly",
                    "impact_level",
                  ],
                },
              },
            },
            required: ["events"],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{"events":[]}') as {
        events?: unknown[];
      };
      return NextResponse.json({ events: parsed.events ?? [] });
    }

    // Modo "audit": Auditoria inteligente de cobertura, vacaciones y ventanas ideales del mes
    const auditPrompt = `Eres el Director de Operaciones Culinarias (Consola Maestra ML).
Analiza el calendario operativo de ${body.monthLabel || "este mes"} y entrega un diagn\u00f3stico ejecutivo corto y accionable.

EVENTOS, VACACIONES Y CUMPLEA\u00d1OS DEL MES:
${JSON.stringify(body.eventsSummary ?? [])}

CARGA OPERATIVA (PAX, MEN\u00daS DE EVENTO Y ENTREGAS SAP):
${JSON.stringify(body.pulseSummary ?? [])}

ALERTAS DE CHOQUE DETECTADAS:
${JSON.stringify(body.conflictsSummary ?? [])}

Devuelve JSON estricto con:
- executive_summary: resumen directo en 2 frases del pulso del mes.
- coverage_risks: lista corta (m\u00e1x 4 puntos) de riesgos reales de brigada o fechas cr\u00edticas.
- best_vacation_windows: lista corta (2 a 3 rangos sugeridos del mes con menor presi\u00f3n para dar descansos, vacaciones o mantenimiento).
- key_reminders: recordatorios puntuales (cumplea\u00f1os a celebrar o preparaci\u00f3n previa de eventos).`;

    const auditRes = await generateWithFallback({
      contents: [{ text: auditPrompt }],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executive_summary: { type: Type.STRING },
            coverage_risks: { type: Type.ARRAY, items: { type: Type.STRING } },
            best_vacation_windows: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            key_reminders: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: [
            "executive_summary",
            "coverage_risks",
            "best_vacation_windows",
            "key_reminders",
          ],
        },
      },
    });

    return NextResponse.json(JSON.parse(auditRes.text || "{}"));
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "No se pudo procesar la inteligencia del calendario.",
      },
      { status: 500 }
    );
  }
}