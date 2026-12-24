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

    const {
      activeMenu,
      enrichedMenuMap,
      grouped,
      mergedDuplicatesCount,
      subrecipeRulesAdded: baseSubRules,
    } = prepareWorkingAllergyCatalog(incomingTemplates, incomingMenu);

    let subrecipeRulesAdded = baseSubRules;

    const dishesWithSubrecipes = activeMenu.filter(
      (m) => Boolean(m.descripcion && m.descripcion.trim().length > 0)
    );
    const customOrEmptyTemplates = [...grouped.values()].filter(
      (wt) => !wt.blueprint || Object.keys(wt.perCourse).length === 0
    );

    let usedAi = false;
    if (
      process.env.GEMINI_API_KEY &&
      activeMenu.length > 0 &&
      (dishesWithSubrecipes.length > 0 || customOrEmptyTemplates.length > 0)
    ) {
      try {
        const menuToInspect =
          customOrEmptyTemplates.length > 0 ? activeMenu : dishesWithSubrecipes;

        const menuContext = menuToInspect
          .map(
            (m) =>
              `- DISH_ID="${m.id}" | #${m.orden} ${m.platillo} | SUBRECETAS_BASE="${
                (m.descripcion ?? "").trim() || "sin detalle extra"
              }" | ALERGENOS_DETECTADOS="${(enrichedMenuMap.get(m.id) ?? []).join(", ")}"`
          )
          .join("\n");

        const templatesForAi =
          dishesWithSubrecipes.length > 0
            ? [...grouped.values()]
            : customOrEmptyTemplates;

        const templatesContext = templatesForAi
          .map(
            (wt) =>
              `- KEY="${wt.canonicalKey}" | ALERGIA="${wt.label}" | TRIGGERS="${wt.triggers
                .slice(0, 6)
                .join(", ")}"`
          )
          .join("\n");

        const prompt = `Eres el Chef Ejecutivo de Le Chique (Gu\u00eda Michelin).
Analiza las sub-recetas y bases ocultas de estos platillos contra el cat\u00e1logo de alergias:

PLATILLOS A ANALIZAR:
${menuContext}

PLANTILLAS DE ALERGIAS:
${templatesContext}

REGLAS CULINARIAS ESTRICTAS:
1. En "dish_allergens": para cada platillo con SUBRECETAS_BASE, devuelve todos sus al\u00e9rgenos reales (incluyendo impl\u00edcitos en bases cl\u00e1sicas como mole, pipi\u00e1n, dashi, ponzu, bisque, financier, brioche, beurre blanc, pralin\u00e9, alioli).
2. En "subrecipe_rules": cruza esos al\u00e9rgenos ocultos contra las PLANTILLAS DE ALERGIAS y sugiere "replacement" SOLO para platillos afectados:
   - Si el al\u00e9rgeno est\u00e1 INTEGRADO en una base/salsa/mole/fondo (no se puede separar al emplatar), sugiere retirar o cambiar la base (ej. "* sin mole", "* caldo vegetal", "* sin aderezo", "* salsa sin l\u00e1cteos", "* vegetal").
   - Si es guarnici\u00f3n o terminado AL PASE (crout\u00f3n, polvo, queso, aceite, crujiente), sugiere omitir ese elemento (ej. "* sin croutones", "* sin polvo de nuez", "* sin aceite de trufa").
3. En "custom_templates": solo para plantillas nuevas/personalizadas que requieran sin\u00f3nimos ES/EN adicionales.`;

        const aiPromise = generateWithFallback({
          contents: [{ text: prompt }],
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                dish_allergens: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      dish_id: { type: Type.STRING },
                      allergens: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ["dish_id", "allergens"],
                  },
                },
                subrecipe_rules: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      canonical_key: { type: Type.STRING },
                      dish_id: { type: Type.STRING },
                      replacement: { type: Type.STRING },
                    },
                    required: ["canonical_key", "dish_id", "replacement"],
                  },
                },
                custom_templates: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      canonical_key: { type: Type.STRING },
                      label: { type: Type.STRING },
                      triggers: { type: Type.ARRAY, items: { type: Type.STRING } },
                      general_rule: { type: Type.STRING },
                    },
                    required: ["canonical_key", "label", "triggers", "general_rule"],
                  },
                },
              },
              required: ["dish_allergens", "subrecipe_rules", "custom_templates"],
            },
          },
        });

        const timeoutPromise = new Promise<null>((resolve) =>
          setTimeout(() => resolve(null), 8500)
        );

        const aiRes = await Promise.race([aiPromise, timeoutPromise]);
        if (aiRes && typeof aiRes === "object" && "text" in aiRes) {
          const parsed = JSON.parse(aiRes.text || "{}") as {
            dish_allergens?: Array<{ dish_id: string; allergens: string[] }>;
            subrecipe_rules?: Array<{
              canonical_key: string;
              dish_id: string;
              replacement: string;
            }>;
            custom_templates?: Array<{
              canonical_key: string;
              label: string;
              triggers: string[];
              general_rule: string;
            }>;
          };
          usedAi = true;

          const validDishIds = new Set(activeMenu.map((m) => m.id));
          const subrecipeDishIds = new Set(dishesWithSubrecipes.map((m) => m.id));

          for (const da of parsed.dish_allergens ?? []) {
            if (!validDishIds.has(da.dish_id)) continue;
            const cur = new Set(enrichedMenuMap.get(da.dish_id) ?? []);
            for (const tag of da.allergens ?? []) {
              const cleanTag = tag.trim().toLowerCase();
              if (cleanTag) cur.add(cleanTag);
            }
            enrichedMenuMap.set(da.dish_id, [...cur]);
          }

          for (const ct of parsed.custom_templates ?? []) {
            const wt = grouped.get(ct.canonical_key);
            if (!wt) continue;
            if (!wt.blueprint && ct.label?.trim()) wt.label = ct.label.trim();
            if (!wt.blueprint && ct.general_rule?.trim()) {
              wt.generalRule = ct.general_rule.trim();
            }
            for (const tr of ct.triggers ?? []) {
              for (const cleanTr of extractAllergyTriggers(tr)) {
                if (!wt.triggers.includes(cleanTr)) wt.triggers.push(cleanTr);
              }
            }
          }

          for (const rule of parsed.subrecipe_rules ?? []) {
            const wt = grouped.get(rule.canonical_key);
            if (!wt || !validDishIds.has(rule.dish_id)) continue;
            // Nunca sobrescribir cambios ya existentes; agregar solo en tiempos sin regla (o con sub-receta descrita)
            if (wt.perCourse[rule.dish_id]) continue;
            if (!wt.hadUserCourses || subrecipeDishIds.has(rule.dish_id)) {
              const formatted = cleanTemplateSubstitutionValue(rule.replacement);
              if (formatted) {
                wt.perCourse[rule.dish_id] = formatted;
                subrecipeRulesAdded += 1;
              }
            }
          }
        }
      } catch (aiErr) {
        console.warn("[structure-allergy-templates] Fallback determinista de sub-recetas activo:", aiErr);
      }
    }

    return NextResponse.json(
      finalizeWorkingAllergyCatalog(
        grouped,
        enrichedMenuMap,
        mergedDuplicatesCount,
        usedAi,
        subrecipeRulesAdded
      )
    );
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Error al analizar sub-recetas y plantillas de alergias.",
      },
      { status: 500 }
    );
  }
}