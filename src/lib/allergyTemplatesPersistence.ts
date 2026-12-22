import type { SupabaseClient } from "@supabase/supabase-js";
import {
  extractAllergyTriggers,
  resolveDishChangesForReservation,
  sanitizeAllergyText,
} from "@/lib/allergyResolver";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import type { AllergyTemplate, MenuItem } from "@/types/ops";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RawAllergyTemplateRow = Partial<AllergyTemplate> & {
  etiqueta?: string | null;
  regla_general?: string | null;
  changes_map?: Record<string, string> | null;
  cambios?: Record<string, string> | null;
};

export function generateTemplateUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    const v = ch === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function ensureValidUuid(candidate?: string | null): string {
  const trimmed = String(candidate ?? "").trim();
  return UUID_REGEX.test(trimmed) ? trimmed : generateTemplateUuid();
}

export function normalizeAllergyCompareKey(raw?: string | null): string {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeDishCompareKey(raw?: string | null): string {
  return String(raw ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’`´]/g, "'")
    .replace(/\s*\+\s*/g, " + ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Quita prefijos numéricos de cantidad de comensales:
 * "1 sin aguacate" -> "sin aguacate"
 * "2x alergia a kiwi" -> "alergia a kiwi"
 * "2 pax no nuez" -> "no nuez"
 */
export function stripGuestCountFromAllergy(raw?: string | null): string {
  const clean = sanitizeAllergyText(raw ?? "");
  if (!clean) return "";
  return clean
    .replace(
      /^\d+\s*(?:pax|pers(?:onas?)?|comensal(?:es)?|p|x)?\s+(?=[a-záéíóúüñ])/i,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();
}

function formatCleanAllergyLabel(keyword: string): string {
  const trimmed = keyword.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Limpia un cambio de platillo para guardarlo como plantilla reutilizable:
 * "* 1 sin aguacate" -> "* sin aguacate"
 * "2 s/ castacan" -> "* s/ castacan"
 */
export function cleanTemplateSubstitutionPart(raw?: string | null): string {
  const body = String(raw ?? "")
    .trim()
    .replace(/^\*\s*/, "")
    .replace(
      /^\d+\s*(?:pax|pers(?:onas?)?|comensal(?:es)?|p|x)?\s+(?=[a-záéíóúüñ*])/i,
      ""
    )
    .replace(/^\*\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!body) return "";
  return `* ${body}`;
}

export function cleanTemplateSubstitutionValue(raw?: string | null): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  const parts = trimmed
    .replace(/^\*\s*/, "")
    .split(/\s*\/\s*/)
    .map((p) => cleanTemplateSubstitutionPart(p))
    .map((p) => p.replace(/^\*\s*/, "").trim())
    .filter(Boolean);
  if (parts.length === 0) return "";
  return `* ${parts.join(" / ")}`;
}

/**
 * Hidrata plantillas de Supabase resolviendo `changes_map` / `cambios` (por nombre de platillo)
 * hacia `sustituciones_por_tiempo` (`{ [dishId]: cambio }`) cuando `sustituciones_por_tiempo`
 * viene vacío o con llaves antiguas por nombre, para que `> TIEMPOS (N)` muestre siempre el conteo real.
 */
export function hydrateAllergyTemplates(
  rawRows: RawAllergyTemplateRow[] | null | undefined,
  menuItems: MenuItem[]
): AllergyTemplate[] {
  if (!Array.isArray(rawRows)) return [];

  const dishById = new Map<string, MenuItem>();
  const dishByNormName = new Map<string, MenuItem>();
  for (const item of menuItems) {
    dishById.set(item.id, item);
    const normName = normalizeDishCompareKey(item.platillo);
    if (normName && !dishByNormName.has(normName)) {
      dishByNormName.set(normName, item);
    }
  }

  return rawRows.map((row) => {
    const keyword = String(row.keyword ?? row.alergia_limpia ?? row.etiqueta ?? "").trim();
    const label = String(row.alergia_limpia ?? row.etiqueta ?? keyword).trim();
    const generalRule = String(
      row.sustitucion_sugerida ?? row.regla_general ?? ""
    ).trim();

    const resolvedPerCourse: Record<string, string> = {};
    const rawPerCourse =
      row.sustituciones_por_tiempo &&
      typeof row.sustituciones_por_tiempo === "object" &&
      !Array.isArray(row.sustituciones_por_tiempo)
        ? row.sustituciones_por_tiempo
        : {};

    for (const [keyOrId, val] of Object.entries(rawPerCourse)) {
      const cleanVal = typeof val === "string" ? val.trim() : "";
      if (!cleanVal) continue;
      if (dishById.has(keyOrId)) {
        resolvedPerCourse[keyOrId] = cleanVal;
      } else {
        const byName = dishByNormName.get(normalizeDishCompareKey(keyOrId));
        if (byName) {
          resolvedPerCourse[byName.id] = cleanVal;
        } else if (menuItems.length === 0) {
          // Si aún no cargan los tiempos del menú, conservar llaves originales sin pérdida
          resolvedPerCourse[keyOrId] = cleanVal;
        }
      }
    }

    const fallbackNameMap =
      (row.changes_map &&
      typeof row.changes_map === "object" &&
      !Array.isArray(row.changes_map)
        ? row.changes_map
        : null) ??
      (row.cambios &&
      typeof row.cambios === "object" &&
      !Array.isArray(row.cambios)
        ? row.cambios
        : null);

    if (fallbackNameMap) {
      for (const [dishName, val] of Object.entries(fallbackNameMap)) {
        const cleanVal = typeof val === "string" ? val.trim() : "";
        if (!cleanVal) continue;
        const matched = dishByNormName.get(normalizeDishCompareKey(dishName));
        if (matched && !resolvedPerCourse[matched.id]) {
          resolvedPerCourse[matched.id] = cleanVal;
        }
      }
    }

    return {
      id: ensureValidUuid(row.id),
      keyword,
      alergia_limpia: label,
      sustitucion_sugerida: generalRule,
      sustituciones_por_tiempo: resolvedPerCourse,
      activo: row.activo !== false,
    };
  });
}

export function isBlankAllergyTemplateRow(tpl: AllergyTemplate): boolean {
  if (tpl.keyword.trim() !== "") return false;
  if (tpl.alergia_limpia.trim() !== "") return false;
  if (tpl.sustitucion_sugerida.trim() !== "") return false;
  const perCourse = tpl.sustituciones_por_tiempo ?? {};
  return Object.values(perCourse).every(
    (v) => typeof v !== "string" || v.trim() === ""
  );
}

export interface ValidateTemplatesResult {
  validTemplates: AllergyTemplate[];
  invalidMessage: string | null;
  invalidTemplateId: string | null;
}

/**
 * Descarta filas completamente en blanco y detecta si alguna fila quedó a medias sin `keyword`.
 */
export function validateAllergyTemplatesBeforeSave(
  draftAllergies: AllergyTemplate[]
): ValidateTemplatesResult {
  const validTemplates: AllergyTemplate[] = [];

  for (let idx = 0; idx < draftAllergies.length; idx += 1) {
    const row = draftAllergies[idx];
    if (isBlankAllergyTemplateRow(row)) {
      continue;
    }

    const kw = row.keyword.trim();
    if (!kw) {
      const hint =
        row.alergia_limpia.trim() ||
        row.sustitucion_sugerida.trim() ||
        "con tiempos modificados";
      return {
        validTemplates: [],
        invalidTemplateId: row.id,
        invalidMessage: `La plantilla #${idx + 1} (${hint}) no tiene PALABRA CLAVE. Escribe su palabra clave o elimina esa fila antes de guardar.`,
      };
    }

    const cleanedPerCourse: Record<string, string> = {};
    for (const [dishId, val] of Object.entries(
      row.sustituciones_por_tiempo ?? {}
    )) {
      const cleanVal = typeof val === "string" ? val.trim() : "";
      if (cleanVal) {
        cleanedPerCourse[dishId] = cleanVal;
      }
    }

    validTemplates.push({
      id: ensureValidUuid(row.id),
      keyword: kw,
      alergia_limpia: row.alergia_limpia.trim() || formatCleanAllergyLabel(kw),
      sustitucion_sugerida: row.sustitucion_sugerida.trim(),
      sustituciones_por_tiempo: cleanedPerCourse,
      activo: row.activo !== false,
    });
  }

  return {
    validTemplates,
    invalidMessage: null,
    invalidTemplateId: null,
  };
}

/**
 * Guarda un lote de plantillas válidas en `public.allergy_templates` intentando primero RPC
 * `upsert_allergy_template` si existe y con respaldo directo `select + update/insert` vía `safeSupabaseWrite`
 * para tolerar diferencias de columnas sin perder jamás `sustituciones_por_tiempo`.
 */
export async function saveAllergyTemplatesToSupabase(
  supabase: SupabaseClient,
  templates: AllergyTemplate[],
  menuItems: MenuItem[] = [],
  options?: { pruneRemoved?: boolean }
): Promise<{ savedCount: number; error: string | null }> {
  if (templates.length === 0) {
    return { savedCount: 0, error: null };
  }

  const dishNameById = new Map<string, string>();
  for (const m of menuItems) {
    dishNameById.set(m.id, m.platillo);
  }

  // Consultar existentes para evitar duplicar keyword si ya existía con otro UUID
  const existingRes = await supabase.from("allergy_templates").select("*");
  const existingRows = ((existingRes.data ?? []) as RawAllergyTemplateRow[]) || [];

  const existingById = new Map<string, string>();
  const existingByNormKw = new Map<string, string>();
  for (const row of existingRows) {
    const id = typeof row.id === "string" ? row.id.trim() : "";
    if (!UUID_REGEX.test(id)) continue;
    existingById.set(id, id);
    const normKw = normalizeAllergyCompareKey(
      row.keyword ?? row.alergia_limpia ?? row.etiqueta
    );
    if (normKw && !existingByNormKw.has(normKw)) {
      existingByNormKw.set(normKw, id);
    }
  }

  let savedCount = 0;
  const keptIds = new Set<string>();

  for (const tpl of templates) {
    const kw = tpl.keyword.trim();
    if (!kw) continue;

    const normKw = normalizeAllergyCompareKey(kw);
    const candidateUuid = ensureValidUuid(tpl.id);
    const resolvedId =
      existingById.get(candidateUuid) ??
      existingByNormKw.get(normKw) ??
      candidateUuid;

    const cleanPerCourse: Record<string, string> = {};
    const changesMapByDishName: Record<string, string> = {};

    for (const [dishId, val] of Object.entries(
      tpl.sustituciones_por_tiempo ?? {}
    )) {
      const cleanVal = typeof val === "string" ? val.trim() : "";
      if (!cleanVal) continue;
      cleanPerCourse[dishId] = cleanVal;
      const dishName = dishNameById.get(dishId);
      if (dishName) {
        changesMapByDishName[dishName] = cleanVal;
      }
    }

    const cleanLabel = tpl.alergia_limpia.trim() || formatCleanAllergyLabel(kw);
    const cleanRule = tpl.sustitucion_sugerida.trim();
    const isActive = tpl.activo !== false;

    // 1. Intentar RPC `upsert_allergy_template` si está disponible en la BD
    const rpcRes = await supabase.rpc("upsert_allergy_template", {
      p_id: resolvedId,
      p_keyword: kw,
      p_alergia_limpia: cleanLabel,
      p_sustitucion_sugerida: cleanRule,
      p_sustituciones_por_tiempo: cleanPerCourse,
      p_activo: isActive,
    });

    if (!rpcRes.error) {
      existingById.set(resolvedId, resolvedId);
      existingByNormKw.set(normKw, resolvedId);
      keptIds.add(resolvedId);
      savedCount += 1;
      continue;
    }

    const isMissingRpc =
      rpcRes.error.code === "PGRST202" ||
      rpcRes.error.code === "42883" ||
      /upsert_allergy_template/i.test(rpcRes.error.message);

    if (!isMissingRpc && rpcRes.error.code === "42501") {
      // Si falló por permisos en RPC, intentar escritura directa por tabla antes de reportar error
    }

    // 2. Escritura directa tolerante a columnas vía safeSupabaseWrite (update si existe ID, insert si es nuevo)
    const existsInDb = existingById.has(resolvedId);
    const payload: Record<string, unknown> = {
      id: resolvedId,
      keyword: kw,
      alergia_limpia: cleanLabel,
      etiqueta: cleanLabel,
      sustitucion_sugerida: cleanRule,
      regla_general: cleanRule,
      sustituciones_por_tiempo: cleanPerCourse,
      changes_map: changesMapByDishName,
      affected_dishes: Object.keys(changesMapByDishName),
      activo: isActive,
    };

    const writeRes = await safeSupabaseWrite(supabase, {
      table: "allergy_templates",
      operation: existsInDb ? "update" : "insert",
      matchColumn: "id",
      matchValue: resolvedId,
      payload,
    });

    if (writeRes.error) {
      return { savedCount, error: writeRes.error };
    }

    existingById.set(resolvedId, resolvedId);
    existingByNormKw.set(normKw, resolvedId);
    keptIds.add(resolvedId);
    savedCount += 1;
  }

  if (options?.pruneRemoved && keptIds.size > 0) {
    const idsToDelete = [...existingById.keys()].filter((id) => !keptIds.has(id));
    if (idsToDelete.length > 0) {
      await supabase.from("allergy_templates").delete().in("id", idsToDelete);
    }
  }

  return { savedCount, error: null };
}

/**
 * Detecta alergias nuevas capturadas en una comanda de `Pase & Comandas` que aún no existen
 * en `allergyTemplates`, y construye las nuevas plantillas limpias sin contaminar cambios
 * provenientes de otras alergias ya existentes en la misma mesa.
 */
export function extractNewAllergyTemplatesFromComanda(params: {
  alergiasLimpias: string[] | null | undefined;
  sustituciones: Record<string, string> | null | undefined;
  existingTemplates: AllergyTemplate[];
  menuItems: MenuItem[];
}): AllergyTemplate[] {
  const { alergiasLimpias, sustituciones, existingTemplates, menuItems } =
    params;
  if (!Array.isArray(alergiasLimpias) || alergiasLimpias.length === 0) {
    return [];
  }

  // Separar entradas individuales por coma o punto y coma y limpiar prefijos numéricos ("1 sin aguacate" -> "sin aguacate")
  const distinctAllergies: Array<{ raw: string; clean: string; norm: string }> =
    [];
  for (const entry of alergiasLimpias) {
    const pieces = String(entry ?? "")
      .split(/[,;]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const piece of pieces) {
      const stripped = stripGuestCountFromAllergy(piece);
      if (!stripped) continue;
      const norm = normalizeAllergyCompareKey(stripped);
      if (!norm) continue;
      if (!distinctAllergies.some((d) => d.norm === norm)) {
        distinctAllergies.push({ raw: piece, clean: stripped, norm });
      }
    }
  }

  if (distinctAllergies.length === 0) return [];

  // Índice de plantillas existentes en minúsculas sin acentos
  const existingKeys = new Set<string>();
  for (const tpl of existingTemplates) {
    for (const trig of extractAllergyTriggers(tpl.keyword, tpl.alergia_limpia)) {
      existingKeys.add(trig);
      existingKeys.add(`sin ${trig}`);
      existingKeys.add(`no ${trig}`);
    }
  }

  const newEntries = distinctAllergies.filter(
    (item) => !existingKeys.has(item.norm)
  );
  if (newEntries.length === 0) return [];

  const validDishIds = new Set(menuItems.map((m) => m.id));
  const rawSubs = sustituciones ?? {};

  // Caso 1: La mesa tiene UNA sola alergia -> todos los cambios capturados en `draft.sustituciones` pertenecen a esta nueva alergia
  if (distinctAllergies.length === 1) {
    const target = newEntries[0];
    const perCourse: Record<string, string> = {};
    for (const [dishId, val] of Object.entries(rawSubs)) {
      if (validDishIds.size > 0 && !validDishIds.has(dishId)) continue;
      const cleanedVal = cleanTemplateSubstitutionValue(val);
      if (cleanedVal) {
        perCourse[dishId] = cleanedVal;
      }
    }
    const firstHint = Object.values(perCourse)[0] ?? "";
    return [
      {
        id: generateTemplateUuid(),
        keyword: target.clean,
        alergia_limpia: formatCleanAllergyLabel(target.clean),
        sustitucion_sugerida: firstHint.replace(/^\*\s*/, "").trim(),
        sustituciones_por_tiempo: perCourse,
        activo: true,
      },
    ];
  }

  // Caso 2: La mesa tiene 2 o más alergias distintas.
  // Para cada nueva alergia, excluir cualquier cambio que provenga de las OTRAS alergias de esa mesa
  // (tanto plantillas guardadas en BD como plantillas base integradas en el resolver).
  const isRecognizedByResolver = (rawAllergy: string): boolean => {
    const res = resolveDishChangesForReservation(
      { alergias_limpias: [rawAllergy] },
      existingTemplates,
      menuItems
    );
    return Object.keys(res.byDishId).length > 0;
  };

  return newEntries.map((entry) => {
    const otherEntries = distinctAllergies.filter((d) => d.norm !== entry.norm);
    const otherUnrecognizedCount = otherEntries.filter(
      (o) => !existingKeys.has(o.norm) && !isRecognizedByResolver(o.raw)
    ).length;

    const perCourse: Record<string, string> = {};

    // Si esta nueva alergia ya coincide con una regla base integrada, podemos rescatar sus propios cambios base
    const selfBuiltin = resolveDishChangesForReservation(
      { alergias_limpias: [entry.clean] },
      existingTemplates,
      menuItems
    ).byDishId;

    if (Object.keys(selfBuiltin).length > 0) {
      for (const [dishId, val] of Object.entries(selfBuiltin)) {
        const cleaned = cleanTemplateSubstitutionValue(val);
        if (cleaned) perCourse[dishId] = cleaned;
      }
    } else if (otherUnrecognizedCount === 0) {
      // Todas las demás alergias de la mesa son conocidas: todo cambio en draft.sustituciones
      // que NO provenga de esas otras alergias pertenece limpiamente a esta nueva alergia.
      const resolvedFromOthers =
        otherEntries.length > 0
          ? resolveDishChangesForReservation(
              { alergias_limpias: otherEntries.map((o) => o.raw) },
              existingTemplates,
              menuItems
            ).byDishId
          : {};

      const knownPartsByDishId = new Map<string, Set<string>>();
      const registerKnownChange = (dishId: string, val: string) => {
        const cleaned = cleanTemplateSubstitutionValue(val);
        if (!cleaned) return;
        const parts = cleaned
          .replace(/^\*\s*/, "")
          .split(/\s*\/\s*/)
          .map((p) => normalizeAllergyCompareKey(p))
          .filter(Boolean);
        const set = knownPartsByDishId.get(dishId) ?? new Set<string>();
        for (const p of parts) set.add(p);
        knownPartsByDishId.set(dishId, set);
      };

      for (const [dishId, val] of Object.entries(resolvedFromOthers)) {
        registerKnownChange(dishId, val);
      }
      for (const other of otherEntries) {
        const matchedTpl = existingTemplates.find(
          (t) =>
            normalizeAllergyCompareKey(t.keyword) === other.norm ||
            normalizeAllergyCompareKey(t.alergia_limpia) === other.norm
        );
        if (matchedTpl?.sustituciones_por_tiempo) {
          for (const [dishId, val] of Object.entries(
            matchedTpl.sustituciones_por_tiempo
          )) {
            if (typeof val === "string" && val.trim()) {
              registerKnownChange(dishId, val);
            }
          }
        }
      }

      for (const [dishId, rawVal] of Object.entries(rawSubs)) {
        if (validDishIds.size > 0 && !validDishIds.has(dishId)) continue;
        const cleaned = cleanTemplateSubstitutionValue(rawVal);
        if (!cleaned) continue;

        const knownParts = knownPartsByDishId.get(dishId);
        if (!knownParts || knownParts.size === 0) {
          perCourse[dishId] = cleaned;
          continue;
        }

        const remainingParts = cleaned
          .replace(/^\*\s*/, "")
          .split(/\s*\/\s*/)
          .map((p) => p.trim())
          .filter(
            (p) => p && !knownParts.has(normalizeAllergyCompareKey(p))
          );

        if (remainingParts.length > 0) {
          perCourse[dishId] = `* ${remainingParts.join(" / ")}`;
        }
      }
    }

    const firstHint = Object.values(perCourse)[0] ?? "";
    return {
      id: generateTemplateUuid(),
      keyword: entry.clean,
      alergia_limpia: formatCleanAllergyLabel(entry.clean),
      sustitucion_sugerida: firstHint.replace(/^\*\s*/, "").trim(),
      sustituciones_por_tiempo: perCourse,
      activo: true,
    };
  });
}
