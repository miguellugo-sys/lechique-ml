import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import { extractAllergyTriggers } from "@/lib/allergyResolver";
import {
  finalizeWorkingAllergyCatalog,
  prepareWorkingAllergyCatalog,
} from "@/lib/allergyStructurer";
import { cleanTemplateSubstitutionValue } from "@/lib/allergyTemplatesPersistence";
import { generateWithFallback } from "@/lib/geminiClient";
import type { AllergyTemplate, MenuItem } from "@/types/ops";

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      templates?: AllergyTemplate[];
      menuItems?: MenuItem[];
    };

    const incomingTemplates = Array.isArray(body.templates) ? body.templates : [];
    const incomingMenu = Array.isArray(body.menuItems) ? body.menuItems : [];

    const { activeMenu, enrichedMenuMap, grouped, mergedDuplicatesCount } =
      prepareWorkingAllergyCatalog(incomingTemplates, incomingMenu);

    // Invocar Gemini IA unicamente para alergias nuevas/personalizadas que no tengan blueprint o aun no tengan tiempos
    const needsAiList = [...grouped.values()].filter(
      (wt) => !wt.blueprint || Object.keys(wt.perCourse).length === 0
    );

    let usedAi = false;
    if (process.env.GEMINI_API_KEY && needsAiList.length > 0 && activeMenu.length > 0) {
      try {
        const menuContext = activeMenu
          .map(
            (m) =>
              `- ID="${m.id}" | #${m.orden} [${m.seccion}] ${m.platillo} (alergenos: ${(
                enrichedMenuMap.get(m.id) ?? []
              ).join(", ")})`
          )
          .join("\n");

        const targetContext = needsAiList
          .map(
            (wt) =>
              `- KEY="${wt.canonicalKey}" | ETIQUETA="${wt.label}" | TRIGGERS="${wt.triggers.join(", ")}"`
          )
          .join("\n");

        const prompt = `Eres el Chef Ejecutivo de Le Chique (Gu\u00eda Michelin).
Analiza estas alergias nuevas contra el men\u00fa activo:

MEN\u00da (${activeMenu.length} TIEMPOS):
${menuContext}

ALERGIAS NUEVAS A COMPLETAR:
${targetContext}

Devuelve "structured_templates" con:
- "canonical_key": exacto al KEY recibido.
- "label": nombre limpio (ej. "Sin Kiwi", "Sin Apio").
- "triggers": 5 a 10 sin\u00f3nimos en espa\u00f1ol e ingl\u00e9s en min\u00fasculas sin acentos.
- "general_rule": regla breve de cocina.
- "course_changes": [{ "dish_id", "replacement" }] solo para tiempos afectados (formato "* sin ingrediente" o "* vegetal").`;

        const aiPromise = generateWithFallback({
          contents: [{ text: prompt }],
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                structured_templates: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      canonical_key: { type: Type.STRING },
                      label: { type: Type.STRING },
                      triggers: { type: Type.ARRAY, items: { type: Type.STRING } },
                      general_rule: { type: Type.STRING },
                      course_changes: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            dish_id: { type: Type.STRING },
                            replacement: { type: Type.STRING },
                          },
                          required: ["dish_id", "replacement"],
                        },
                      },
                    },
                    required: ["canonical_key", "label", "triggers", "general_rule", "course_changes"],
                  },
                },
              },
              required: ["structured_templates"],
            },
          },
        });

        const timeoutPromise = new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), 8500)
        );

        const aiRes = await Promise.race([aiPromise, timeoutPromise]);
        if (aiRes && typeof aiRes === "object" && "text" in aiRes) {
          const parsedAi = JSON.parse(aiRes.text || "{}") as {
            structured_templates?: Array<{
              canonical_key: string;
              label: string;
              triggers: string[];
              general_rule: string;
              course_changes: Array<{ dish_id: string; replacement: string }>;
            }>;
          };

          const validDishIds = new Set(activeMenu.map((m) => m.id));
          for (const item of parsedAi.structured_templates ?? []) {
            const wt = grouped.get(item.canonical_key);
            if (!wt) continue;
            usedAi = true;
            if (!wt.blueprint && item.label?.trim()) {
              wt.label = item.label.trim();
            }
            if (!wt.blueprint && item.general_rule?.trim()) {
              wt.generalRule = item.general_rule.trim();
            }
            for (const tr of item.triggers ?? []) {
              for (const cleanTr of extractAllergyTriggers(tr)) {
                if (!wt.triggers.includes(cleanTr)) wt.triggers.push(cleanTr);
              }
            }
            if (!wt.hadUserCourses) {
              for (const ch of item.course_changes ?? []) {
                if (!validDishIds.has(ch.dish_id) || wt.perCourse[ch.dish_id]) continue;
                const formatted = cleanTemplateSubstitutionValue(ch.replacement);
                if (formatted) wt.perCourse[ch.dish_id] = formatted;
              }
            }
          }
        }
      } catch (aiErr) {
        console.warn("[structure-allergy-templates] Fallback determinista activo:", aiErr);
      }
    }

    return NextResponse.json(
      finalizeWorkingAllergyCatalog(
        grouped,
        enrichedMenuMap,
        mergedDuplicatesCount,
        usedAi
      )
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Error al estructurar las plantillas de alergias.",
      },
      { status: 500 }
    );
  }
}