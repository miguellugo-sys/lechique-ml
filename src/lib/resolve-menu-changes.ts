import { GoogleGenAI, Type } from "@google/genai";
import { createClient } from "@/lib/supabase/server";
import {
  resolveDishChangesForReservation,
  sanitizeAllergyText,
  withAsteriskPrefix,
} from "@/lib/allergyResolver";

export interface ResolverMenuItem {
  id?: string;
  orden: number;
  seccion: string;
  platillo: string;
  alergenos?: string | null;
  activo?: boolean;
}

export interface ResolverAllergyTemplate {
  id?: string;
  keyword: string;
  alergia_limpia?: string;
  sustitucion_sugerida?: string;
  sustituciones_por_tiempo?: Record<string, string> | null;
  changes_map?: Record<string, string> | null;
  activo?: boolean;
}

export interface ResolverReservationInput {
  id?: string;
  guest_name: string;
  pax: number;
  allergies: string;
  table_number?: string;
  guest_profiles?: Array<{
    guest_label: string;
    allergy: string;
    changes?: Array<{
      sort_order: number;
      original_dish: string;
      replacement_dish: string;
    }>;
  }>;
}

export interface ResolvedGuestChange {
  sort_order: number;
  original_dish: string;
  replacement_dish: string;
}

export interface ResolvedGuestProfile {
  guest_label: string;
  allergy: string;
  changes: ResolvedGuestChange[];
}

export interface ResolvedReservationResult {
  id?: string;
  guest_name: string;
  allergies: string;
  guest_profiles: ResolvedGuestProfile[];
  menu_changes: ResolvedGuestChange[];
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function withAsterisk(text: string): string {
  const clean = text.trim();
  if (!clean) return "";
  return clean.startsWith("*") ? clean : `* ${clean}`;
}

export async function loadCatalogFromSupabase(): Promise<{
  menuItems: ResolverMenuItem[];
  allergyTemplates: ResolverAllergyTemplate[];
}> {
  const supabase = await createClient();
  if (!supabase) return { menuItems: [], allergyTemplates: [] };

  const [menuRes, tplRes] = await Promise.all([
    supabase
      .from("menu_items")
      .select("*")
      .eq("activo", true)
      .order("orden", { ascending: true }),
    supabase.from("allergy_templates").select("*").eq("activo", true),
  ]);

  return {
    menuItems: (menuRes.data as ResolverMenuItem[]) ?? [],
    allergyTemplates: (tplRes.data as ResolverAllergyTemplate[]) ?? [],
  };
}

function buildChangesMap(
  tpl: ResolverAllergyTemplate,
  menuItems: ResolverMenuItem[]
): Record<string, string> {
  if (tpl.changes_map && Object.keys(tpl.changes_map).length > 0) {
    return tpl.changes_map;
  }
  const map: Record<string, string> = {};
  for (const [dishId, rep] of Object.entries(
    tpl.sustituciones_por_tiempo ?? {}
  )) {
    if (typeof rep !== "string" || !rep.trim()) continue;
    const dish = menuItems.find((m) => m.id === dishId);
    if (dish) map[dish.platillo] = rep.trim();
  }
  return map;
}

function deterministicResolveOne(
  res: ResolverReservationInput,
  templates: ResolverAllergyTemplate[],
  menuItems: ResolverMenuItem[]
): ResolvedReservationResult {
  const cleanAllergies = (res.allergies ?? "").trim();
  if (!cleanAllergies || templates.length === 0) {
    return {
      id: res.id,
      guest_name: res.guest_name,
      allergies: cleanAllergies,
      guest_profiles: [],
      menu_changes: [],
    };
  }

  const segments = cleanAllergies
    .split(/[\/,;\n]+|\s+y\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const matched: Array<{
    segment: string;
    tpl: ResolverAllergyTemplate;
    changesMap: Record<string, string>;
  }> = [];

  for (const seg of segments) {
    const normSeg = normalizeText(seg);
    const found = templates.find((t) => {
      const kw = normalizeText(t.keyword || t.alergia_limpia || "");
      if (!kw) return false;
      if (normSeg.includes(kw)) return true;
      if (
        kw === "no cerdo" &&
        (normSeg.includes("cerdo") ||
          normSeg.includes("puerco") ||
          normSeg.includes("pork"))
      ) {
        return true;
      }
      if (
        kw === "camaron" &&
        (normSeg.includes("camaron") || normSeg.includes("shrimp"))
      ) {
        return true;
      }
      if (
        kw === "no gluten" &&
        (normSeg.includes("gluten") || normSeg.includes("celiac"))
      ) {
        return true;
      }
      if (
        kw === "vegetariano" &&
        (normSeg.includes("vegetarian") || normSeg.includes("vegan"))
      ) {
        return true;
      }
      if (
        kw === "nada de mar" &&
        (normSeg.includes("marisco") ||
          normSeg.includes("seafood") ||
          normSeg.includes("shellfish"))
      ) {
        return true;
      }
      if (kw === "no pescado" && normSeg.includes("pescado")) return true;
      if (kw === "no pulpo" && normSeg.includes("pulpo")) return true;
      if (kw === "no res" && (normSeg.includes("res") || normSeg.includes("beef")))
        return true;
      if (
        kw === "no queso" &&
        (normSeg.includes("queso") || normSeg.includes("lacte"))
      )
        return true;
      if (kw === "no alcohol" && normSeg.includes("alcohol")) return true;
      if (kw === "no cebolla cruda" && normSeg.includes("cebolla")) return true;
      if (
        kw.includes("champinon") &&
        (normSeg.includes("hongo") || normSeg.includes("champinon"))
      )
        return true;
      if (kw.includes("miel") && normSeg.includes("miel")) return true;
      return false;
    });

    if (found) {
      matched.push({
        segment: seg,
        tpl: found,
        changesMap: buildChangesMap(found, menuItems),
      });
    }
  }

  if (matched.length === 0) {
    return {
      id: res.id,
      guest_name: res.guest_name,
      allergies: cleanAllergies,
      guest_profiles: [],
      menu_changes: [],
    };
  }

  const dishAgg = new Map<
    string,
    { sort_order: number; parts: string[] }
  >();
  const guestProfiles: ResolvedGuestProfile[] = [];

  matched.forEach(({ segment, changesMap }, idx) => {
    const gpChanges: ResolvedGuestChange[] = [];
    for (const [dishName, rep] of Object.entries(changesMap)) {
      const cleanRep = withAsterisk(rep);
      if (!cleanRep) continue;
      const dish = menuItems.find(
        (m) => m.platillo.trim().toLowerCase() === dishName.trim().toLowerCase()
      );
      const sortOrder = dish ? Number(dish.orden) : gpChanges.length + 1;
      gpChanges.push({
        sort_order: sortOrder,
        original_dish: dish?.platillo ?? dishName,
        replacement_dish: cleanRep,
      });

      const key = dish?.platillo ?? dishName;
      const entry = dishAgg.get(key) ?? { sort_order: sortOrder, parts: [] };
      const body = cleanRep.replace(/^\*\s*/, "");
      entry.parts.push(
        matched.length > 1 ? `1 ${body.replace(/^sin\s+/i, "s/ ")}` : body
      );
      dishAgg.set(key, entry);
    }

    guestProfiles.push({
      guest_label: `COMENSAL ${idx + 1}`,
      allergy: segment,
      changes: gpChanges,
    });
  });

  const menuChanges: ResolvedGuestChange[] = Array.from(dishAgg.entries())
    .sort((a, b) => a[1].sort_order - b[1].sort_order)
    .map(([dishName, info]) => ({
      sort_order: info.sort_order,
      original_dish: dishName,
      replacement_dish: `* ${info.parts.join(" / ")}`,
    }));

  return {
    id: res.id,
    guest_name: res.guest_name,
    allergies: cleanAllergies,
    guest_profiles: guestProfiles,
    menu_changes: menuChanges,
  };
}

export async function resolveMenuChangesWithAI(params: {
  reservations: ResolverReservationInput[];
  allergyTemplates?: ResolverAllergyTemplate[];
  menuItems?: ResolverMenuItem[];
}): Promise<ResolvedReservationResult[]> {
  let menuItems = params.menuItems ?? [];
  let templates = params.allergyTemplates ?? [];

  if (menuItems.length === 0 || templates.length === 0) {
    const db = await loadCatalogFromSupabase();
    if (menuItems.length === 0) menuItems = db.menuItems;
    if (templates.length === 0) templates = db.allergyTemplates;
  }

  const withAllergies = params.reservations.filter(
    (r) => (r.allergies ?? "").trim().length > 0
  );

  if (withAllergies.length === 0) {
    return params.reservations.map((r) => ({
      id: r.id,
      guest_name: r.guest_name,
      allergies: r.allergies ?? "",
      guest_profiles: [],
      menu_changes: [],
    }));
  }

  const templateCatalog = templates.map((t) => ({
    keyword: t.keyword,
    cambios: buildChangesMap(t, menuItems),
  }));

  const menuCatalog = menuItems.map((m) => ({
    orden: m.orden,
    seccion: m.seccion,
    platillo: m.platillo,
    alergenos: m.alergenos ?? "",
  }));

  let aiResults: ResolvedReservationResult[] | null = null;

  if (process.env.GEMINI_API_KEY) {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      const prompt = `
Eres el Chef Ejecutivo y motor culinario de Le Chique (Guía Michelin).
Resuelve las sustituciones exactas del menú para las siguientes mesas con alergias o preferencias.

CATÁLOGO OFICIAL DE 17 PLANTILLAS DE ALERGIAS (changes_map):
${JSON.stringify(templateCatalog, null, 2)}

MENÚ OFICIAL DE LE CHIQUE (${menuCatalog.length} tiempos):
${JSON.stringify(menuCatalog, null, 2)}

MESAS A RESOLVER:
${JSON.stringify(withAllergies, null, 2)}

REGLAS ESTRICTAS:
1. Prioridad 1 — Plantillas Oficiales: Mapea semánticamente frases naturales (ej. "1 no come cerdo", "sin puerco", "no pork" -> plantilla "no cerdo"; "1 alergia a camaron crudo", "alergia camaron" -> plantilla "camaron"; y así con todas las plantillas). Usa EXACTAMENTE los textos de "cambios" de la plantilla con prefijo "* ".
2. Prioridad 2 — Múltiples comensales:
   - Si 1 comensal en una mesa tiene restricción, genera su perfil en "guest_profiles" ("COMENSAL 1") con sus cambios exactos, y en "menu_changes" pon los cambios consolidados (ej. "* sin castacan" o "* 1 sin castacan").
   - Si 2 o más comensales en la misma mesa tienen alergias distintas (ej. 1 no cerdo y 1 camaron), genera perfiles separados ("COMENSAL 1", "COMENSAL 2") en "guest_profiles" y consolida "menu_changes" combinando ambos en platillos compartidos (ej. "Guacamaya + Acocil": "* 1 s/ castacan / 1 s/ acocil").
3. Prioridad 3 — Alergia no listada en plantillas: Si una alergia no coincide con ninguna plantilla (ej. "alergia a frutos rojos", "sin aguacate"), revisa los tiempos del menú y sugiere "* s/ [ingrediente]" ÚNICAMENTE en los platillos con riesgo culinario real.
4. Conserva el "id" y "guest_name" exactos de cada mesa.
`;

      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              resolved: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    guest_name: { type: Type.STRING },
                    allergies: { type: Type.STRING },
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
                  required: [
                    "guest_name",
                    "guest_profiles",
                    "menu_changes",
                  ],
                },
              },
            },
            required: ["resolved"],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{"resolved":[]}') as {
        resolved?: ResolvedReservationResult[];
      };
      if (Array.isArray(parsed.resolved) && parsed.resolved.length > 0) {
        aiResults = parsed.resolved;
      }
    } catch (err) {
      console.error("Error en resolveMenuChangesWithAI:", err);
    }
  }

  return params.reservations.map((res) => {
    const rawAllergies = sanitizeAllergyText(res.allergies ?? "");
    const cleanGps = (res.guest_profiles ?? []).filter(
      (gp) => sanitizeAllergyText(gp.allergy).length > 0
    );
    if (!rawAllergies && cleanGps.length === 0) {
      return {
        id: res.id,
        guest_name: res.guest_name,
        allergies: "",
        guest_profiles: [],
        menu_changes: [],
      };
    }

    const mappedMenuItems = menuItems.map((m, idx) => ({
      id: m.id ?? m.platillo,
      orden: Number(m.orden ?? idx + 1),
      seccion: m.seccion,
      platillo: m.platillo,
      descripcion: null,
      alergenos: m.alergenos ?? null,
      activo: m.activo ?? true,
    }));

    const det = resolveDishChangesForReservation(
      {
        alergias: rawAllergies || null,
        guest_profiles: (res.guest_profiles ?? []).map((gp) => ({
          ...gp,
          changes: gp.changes ?? [],
        })),
      },
      templates.map((t) => ({
        id: t.id ?? t.keyword,
        keyword: t.keyword,
        alergia_limpia: t.alergia_limpia ?? t.keyword,
        sustitucion_sugerida: t.sustitucion_sugerida ?? "",
        sustituciones_por_tiempo: t.sustituciones_por_tiempo ?? {},
        changes_map: t.changes_map ?? {},
        activo: t.activo ?? true,
      })),
      mappedMenuItems
    );

    const detMenuChanges: Array<{
      sort_order: number;
      original_dish: string;
      replacement_dish: string;
    }> = [];
    for (const m of mappedMenuItems) {
      const val = det.byDishName[m.platillo] ?? det.byDishId[m.id];
      if (val) {
        detMenuChanges.push({
          sort_order: m.orden,
          original_dish: m.platillo,
          replacement_dish: withAsteriskPrefix(val),
        });
      }
    }

    const aiMatch = aiResults?.find(
      (a) =>
        (res.id && a.id === res.id) ||
        a.guest_name.trim().toLowerCase() === res.guest_name.trim().toLowerCase()
    );

    // Prioridad 1: Plantillas oficiales de Le Chique resueltas determinísticamente.
    // Prioridad 2: Complementar con Gemini IA si hay platillos adicionales o alergias no listadas.
    if (detMenuChanges.length > 0) {
      const mergedChanges = [...detMenuChanges];
      const existingDishKeys = new Set(
        detMenuChanges.map((c) => c.original_dish.trim().toLowerCase())
      );
      if (aiMatch?.menu_changes?.length) {
        for (const ch of aiMatch.menu_changes) {
          const key = ch.original_dish.trim().toLowerCase();
          if (!existingDishKeys.has(key) && ch.replacement_dish.trim()) {
            existingDishKeys.add(key);
            mergedChanges.push({
              ...ch,
              replacement_dish: withAsteriskPrefix(ch.replacement_dish),
            });
          }
        }
      }

      const guestProfiles =
        aiMatch && aiMatch.guest_profiles.length > 0
          ? aiMatch.guest_profiles.map((gp) => ({
              ...gp,
              changes: gp.changes.map((ch) => ({
                ...ch,
                replacement_dish: withAsteriskPrefix(ch.replacement_dish),
              })),
            }))
          : (det.matchedTemplates.length > 0
              ? det.matchedTemplates
              : [rawAllergies]
            )
              .filter(Boolean)
              .map((label, idx) => ({
                guest_label: `Comensal ${idx + 1}`,
                allergy: label,
                changes: mergedChanges,
              }));

      return {
        id: res.id,
        guest_name: res.guest_name,
        allergies: rawAllergies,
        guest_profiles: guestProfiles,
        menu_changes: mergedChanges,
      };
    }

    if (
      aiMatch &&
      (aiMatch.menu_changes.length > 0 || aiMatch.guest_profiles.length > 0)
    ) {
      return {
        id: res.id,
        guest_name: res.guest_name,
        allergies: rawAllergies,
        guest_profiles: aiMatch.guest_profiles.map((gp) => ({
          ...gp,
          changes: gp.changes.map((ch) => ({
            ...ch,
            replacement_dish: withAsteriskPrefix(ch.replacement_dish),
          })),
        })),
        menu_changes: aiMatch.menu_changes.map((ch) => ({
          ...ch,
          replacement_dish: withAsteriskPrefix(ch.replacement_dish),
        })),
      };
    }

    return deterministicResolveOne(res, templates, menuItems);
  });
}
