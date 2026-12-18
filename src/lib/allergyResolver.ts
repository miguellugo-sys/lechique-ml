import type {
  AllergyTemplate,
  GuestProfile,
  MenuItem,
  ShiftComanda,
} from "@/types/ops";

export interface BuiltinAllergyTemplate {
  keyword: string;
  cambios: Record<string, string>;
}

const ADMIN_NOISE_REGEX =
  /\b(pms\b|celebraci[oó]n\s*:|celebran\s*:|celebrations?\s*:|eventos?\s+especiales|notas\s+generales|notas\s+de\s+la\s+visita|solicitudes\s+del\s+cliente|hab(?:itaci[oó]n)?(?:\s*[:.#-]|\s+\d+|\s+extern|$)|reserv[oó]\s*:|mdc(?:\s*\d+\s*%?)?\b|bebidas?\s*:|barra\s*:|lugar\s*:|pago\b|aut\b|waiver\b|pendiente\s+waiver|waiver\s+ok|ok\s+waiver|ligas?\s+de\s+pago|excepci[oó]n\s+de\s+que\s+pague|excepcion\s+de\s+pago|lp\.?\s*aut|huesped\s+xcaret|confirmad[oa]\b|reservad[oa]\b|finalizada\b|sentad[oa]\b|sin\s+alergias|sin\s+restricciones|sin\s+cambios|no\s+menciona[n]?|ninguna\s+alergia|no\s+allergies)\b/i;

/**
 * Limpia frases de celebración ("luna de miel" / "honeymoon") y bloques administrativos
 * (PMS, Waiver, ligas de pago, N/A, SIN ALERGIAS, etc.) antes de mostrar o resolver alergias.
 * Si no queda ninguna restricción alimentaria real, devuelve "".
 */
function repairPdfLigatures(value: string): string {
  return value
    .replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl")
    .replace(/\bcon\s*fi\s*rm([a-z\u00e1\u00e9\u00ed\u00f3\u00fa]*)/gi, "confirm$1")
    .replace(/\b([a-z\u00e1\u00e9\u00ed\u00f3\u00fa]+)\s+(fi|fl)\s+([a-z\u00e1\u00e9\u00ed\u00f3\u00fa]+)\b/gi, "$1$2$3");
}

const NO_ALLERGY_PHRASE_REGEX =
  /\b(confirma\w*\s+(?:que\s+)?(?:no\s+(?:tiene[n]?|tener|hay|presenta[n]?|reporta[n]?|cuenta[n]?\s+con)|sin)\s*(?:ningun[ao]?\s+)?(?:alerg\w*|restric\w*)?|no\s+(?:tiene[n]?|tener|hay|presenta[n]?|reporta[n]?|refiere[n]?|cuenta[n]?\s+con|padece[n]?)\s+(?:ningun[ao]?\s+)?(?:alerg\w*|restric\w*)|no\s+(?:food\s+|known\s+)?allerg\w*|no\s+dietary\s+restrict\w*|sin\s+(?:ningun[ao]?\s+)?(?:alerg\w*|restric\w*)|ningun[ao]?\s+(?:alerg\w*|restric\w*)|cero\s+alerg\w*|0\s+alerg\w*)\b/i;

export function sanitizeAllergyText(text?: string | null): string {
  if (!text || typeof text !== "string") return "";

  const preCleaned = repairPdfLigatures(text)
    .replace(/\bluna\s+de\s+miel\b/gi, " ")
    .replace(/\bhoneymoon\b/gi, " ")
    .replace(/\bcelebran\s*:\s*(?:n\/?a|ninguna?|no)\b/gi, " ")
    .replace(/\bn\s*\/\s*a\b/gi, " ")
    .trim();

  if (!preCleaned) return "";

  const rawSegments = preCleaned
    .split(/[·|;\n]+|\/\/|,/)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept: string[] = [];
  for (const seg of rawSegments) {
    const strippedSeg = seg
      .replace(/^(?:alergias?|preferencias(?:\s+de\s+comida(?:\s+y\s+bebida)?)?|restricciones?)\s*:\s*/i, "")
      .trim();
    const normSeg = strippedSeg
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();

    if (!normSeg) continue;
    if (ADMIN_NOISE_REGEX.test(normSeg) || NO_ALLERGY_PHRASE_REGEX.test(normSeg)) continue;
    if (
      /^(na|n\/a|no|ok|ninguna|ninguno|none|nil|sin\s+restricciones|sin\s+alergias|no\s+menciona[n]?)$/i.test(
        normSeg
      )
    ) {
      continue;
    }

    const cleanSeg = strippedSeg
      .replace(/\bluna\s+de\s+miel\b/gi, "")
      .replace(/\bhoneymoon\b/gi, "")
      .trim();

    if (
      cleanSeg &&
      !kept.some((prev) => prev.toLowerCase() === cleanSeg.toLowerCase())
    ) {
      kept.push(cleanSeg);
    }
  }

  return kept.join(", ");
}

const CELEBRATION_ADMIN_NOISE_REGEX =
  /\b(pms\b|notas\s+generales|notas\s+de\s+la\s+visita|hab(?:itaci[oó]n)?(?:\s*[:.#-]|\s+\d+|\s+extern|$)|reserv[oó]\s*:|mdc(?:\s*\d+\s*%?)?\b|bebidas?\s*:|barra\s*:|lugar\s*:|pago\b|aut\b|waiver\b|pendiente\s+waiver|waiver\s+ok|ok\s+waiver|ligas?\s+de\s+pago|lp\.?\s*aut|huesped\s+xcaret|confirmad[oa]\b|reservad[oa]\b|finalizada\b|sentad[oa]\b|sin\s+alergias|sin\s+celebraci[oó]n(?:es)?|no\s+menciona[n]?|no\s+celebran)\b/i;

/**
 * Filtra basura administrativa y marcadores vacíos ("Celebran: NA", "Ninguna", "LP. AUT",
 * "Waiver ok", "MDC 25%", "Hab ...", "Huésped Xcaret", "Confirmado") del campo de celebraciones.
 */
const NEGATIVE_CELEBRATION_REGEX =
  /\b(no\s+celebr\w*|sin\s+celebr\w*|ningun[ao]?\s+(?:celebr\w*|festej\w*|evento\w*)|nada\s+en\s+especial|no\s+festej\w*|sin\s+festej\w*|sin\s+pastel|no\s+cake|nothing\s+special|not\s+celebrating|no\s+special\s+occasion|none|n\/?a)\b/i;

const POSITIVE_CELEBRATION_REGEX =
  /\b(luna\s+de\s+miel|honeymoon|honey\s*moon|cumplea[n\u00f1]os|cumple\b|birthday|b-?day|\bhbd\b|aniversario|anniversary|compromiso|pedida(?:\s+de\s+mano)?|engagement|proposal|graduaci[o\u00f3]n|graduation|babymoon|baby\s*moon|baby\s*shower|boda|bodas|wedding|matrimonio|reci[e\u00e9]n\s+casados|just\s+married|jubilaci[o\u00f3]n|retirement|despedida|quincea[n\u00f1]os|xv\s+a[n\u00f1]os|festej[oa]\w*)\b/i;

export function sanitizeCelebrationText(text?: string | null): string {
  if (!text || typeof text !== "string") return "";

  const segments = repairPdfLigatures(text)
    .split(/[\u00b7|;\n]+|\/\/|\/|,/)
    .map((s) =>
      s
        .replace(
          /^(?:celebraci[o\u00f3]n(?:es)?|celebran|eventos?\s+especiales|solicitudes\s+del\s+cliente|relaci[o\u00f3]n\s+especial|occasion)\s*[:.-]?\s*/i,
          ""
        )
        .trim()
    )
    .filter(Boolean);

  const kept: string[] = [];
  for (const seg of segments) {
    const norm = seg
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/^[.:*-]+|[.:*-]+$/g, "")
      .trim();

    if (!norm) continue;
    if (
      /^(na|n\/a|no|si|ok|ninguna|ninguno|none|nil|sin\s+celebracion(?:es)?|no\s+menciona[n]?|no\s+aplica|primera\s+visita|first\s+time|first\s+visit|vip|repetidor(?:es)?|cliente\s+frecuente)$/i.test(
        norm
      )
    ) {
      continue;
    }
    if (NEGATIVE_CELEBRATION_REGEX.test(norm)) continue;
    if (CELEBRATION_ADMIN_NOISE_REGEX.test(norm)) continue;
    if (!POSITIVE_CELEBRATION_REGEX.test(seg) && !POSITIVE_CELEBRATION_REGEX.test(norm)) {
      continue;
    }

    if (!kept.some((prev) => prev.toLowerCase() === seg.toLowerCase())) {
      kept.push(seg);
    }
  }

  return kept.join(" / ");
}

export function sanitizeAllergyList(items?: string[] | null): string[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const out: string[] = [];
  for (const item of items) {
    const cleaned = sanitizeAllergyText(item);
    if (cleaned && !out.includes(cleaned)) {
      out.push(cleaned);
    }
  }
  return out;
}

export interface DessertAllergyAnalysis {
  keywords: string[];
  sweetAffected: boolean;
  savoryOnly: boolean;
}

/**
 * Clasificación exclusiva para el tablero de Postres. Filtra basura administrativa
 * y devuelve solo restricciones que deben verse en la lista compacta.
 */
export function analyzeDessertAllergies(raw?: string | string[] | null): DessertAllergyAnalysis {
  const source = Array.isArray(raw) ? raw.join(" // ") : (raw ?? "");
  const clean = sanitizeAllergyText(source);
  if (!clean) return { keywords: [], sweetAffected: false, savoryOnly: false };

  const norm = normalizeText(clean);
  const sweetRules: Array<[RegExp, string]> = [
    [/\b(gluten|celiac[oa]|trigo|harina)\b|sin gluten/i, "SIN GLUTEN"],
    [/\b(lacte[oa]s?|lactosa|leche|crema|mantequilla|queso)\b/i, "SIN LÁCTEOS"],
    [/\bhuevo\b|sin huevo/i, "SIN HUEVO"],
    [/\b(frutos? secos?|nueces?|almendra|avellana|pistache|cacahuate)\b/i, "FRUTOS SECOS"],
    [/\b(chocolate|cacao)\b/i, "CHOCOLATE"],
    [/\b(canela)\b/i, "CANELA"],
    [/\b(citricos?|naranja|limon|mandarina)\b/i, "CÍTRICOS"],
    [/\bplatano\b/i, "PLÁTANO"],
    [/\btrufa\b/i, "TRUFA"],
    [/\btonka\b/i, "TONKA"],
    [/\bmiel\b/i, "MIEL"],
    [/\b(azucar|diabetico|diabetica)\b/i, "SIN AZÚCAR"],
    [/\bvegano\b|vegan[oa]/i, "VEGANO"],
    [/\b(fresa|frutos?\s+rojos)\b/i, "FRESA"],
    [/\bsoya\b|soja/i, "SOYA"],
    [/\balcohol\b/i, "SIN ALCOHOL"],
  ];
  const savoryRules: Array<[RegExp, string]> = [
    [/\b(mariscos?|crustaceos?|camarones?|langosta|ostion|ostiones|almejas?|mejillones?)\b/i, "Mariscos"],
    [/\bpescado\b/i, "Pescado"],
    [/\b(cerdo|puerco)\b/i, "Cerdo"],
    [/\bres\b/i, "Res"],
    [/\bcilantro\b/i, "Cilantro"],
    [/\bcebolla\b/i, "Cebolla"],
    [/\bajo\b/i, "Ajo"],
    [/\bcatsup\b/i, "Catsup"],
    [/\bmayonesa\b/i, "Mayonesa"],
    [/\baceite\s+de\s+semillas\b/i, "Aceite de semillas"],
  ];

  const keywords: string[] = [];
  let sweetAffected = false;
  for (const [rule, label] of sweetRules) {
    if (rule.test(norm)) {
      keywords.push(label);
      sweetAffected = true;
    }
  }
  const savoryOnlyParts: string[] = [];
  for (const [rule, label] of savoryRules) {
    if (rule.test(norm) && !keywords.includes(label)) savoryOnlyParts.push(label);
  }
  if (savoryOnlyParts.length > 0) {
    for (const label of savoryOnlyParts) keywords.push(label);
  }

  return {
    keywords: [...new Set(keywords)],
    sweetAffected,
    savoryOnly: keywords.length > 0 && !sweetAffected,
  };
}

export const DEFAULT_ALLERGY_TEMPLATES: BuiltinAllergyTemplate[] = [
  {
    keyword: "camaron",
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* solo espuma",
      "Camarón + Ceviche + Kakigori": "* pescado",
    },
  },
  {
    keyword: "no cerdo",
    cambios: {
      "Guacamaya + Acocil": "* sin castacan",
      "Cerdo + Pulpo + Chirmol": "* solo pulpo",
    },
  },
  {
    keyword: "no alcohol",
    cambios: {
      "Mezcal Express": "* sin alcohol",
      "Borracho + Pan + Pasita": "* sin alcohol",
    },
  },
  {
    keyword: "no res",
    cambios: {
      "Wagyu + Tuétano + Salsa Negra": "* pescado",
      "Taco + Pato + Mole": "* solo pato",
    },
  },
  {
    keyword: "no queso",
    cambios: {
      "Nuez Amecameca": "* sin queso",
      "Ensalada Caesar's": "* sin queso",
      "Chayote + Quelites + Queso": "* sin queso",
    },
  },
  {
    keyword: "Crustaseos",
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* solo espuma",
      "Camarón + Ceviche + Kakigori": "* pescado",
    },
  },
  {
    keyword: "no pescado",
    cambios: {
      "Camarón + Ceviche + Kakigori": "* sin pescado",
      "Pescado + Sikil Pak": "* vegetal",
    },
  },
  {
    keyword: "no ostras ni conchas",
    cambios: {
      "Ostión + Aguachile": "* sin ostion",
      "Almeja + Ponzu": "* sin conchas",
    },
  },
  {
    keyword: "no pulpo",
    cambios: {
      "Cerdo + Pulpo + Chirmol": "* solo cerdo",
    },
  },
  {
    keyword: "nada de mar",
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* vegetal",
      "Camarón + Ceviche + Kakigori": "* vegetal",
      "Cerdo + Pulpo + Chirmol": "* solo cerdo",
      "Pescado + Sikil Pak": "* vegetal",
    },
  },
  {
    keyword: "no crustaceos , si pescado",
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* pescado",
      "Camarón + Ceviche + Kakigori": "* pescado",
    },
  },
  {
    keyword: "no gluten",
    cambios: {
      "Ensalada Caesar's": "* sin croutones",
      "Borracho + Pan + Pasita": "* sin pan",
    },
  },
  {
    keyword: "No cebolla cruda",
    cambios: {
      "Guacamaya + Acocil": "* sin cebolla",
      "Camarón + Ceviche + Kakigori": "* sin cebolla",
    },
  },
  {
    keyword: "champiñones / hongos",
    cambios: {
      "Hongo + Trufa + Dashi": "* sin hongos",
    },
  },
  {
    keyword: "vegetariano",
    cambios: {
      "Guacamaya + Acocil": "* sin castacan / sin acocil",
      "Pinza + Centolla + Minilla": "* vegetal",
      "Camarón + Ceviche + Kakigori": "* vegetal",
      "Cerdo + Pulpo + Chirmol": "* vegetal",
      "Wagyu + Tuétano + Salsa Negra": "* vegetal",
    },
  },
  {
    keyword: "champiñones",
    cambios: {
      "Hongo + Trufa + Dashi": "* sin champinones",
    },
  },
  {
    keyword: "miel de abeja",
    cambios: {
      "Miel + Polen + Cítricos": "* sin miel",
    },
  },
];

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/["'’`“”]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeDishKey(name: string): string {
  return normalizeText(name);
}

export function withAsteriskPrefix(text: string): string {
  const clean = text.trim();
  if (!clean) return "";
  return clean.startsWith("*") ? clean : `* ${clean}`;
}

export interface MergedTemplate {
  keyword: string;
  changesByNormDish: Map<string, string>;
}

export function mergeTemplates(
  dbTemplates: Array<
    AllergyTemplate & {
      changes_map?: Record<string, string> | null;
      cambios?: Record<string, string> | null;
    }
  >,
  menuItems: MenuItem[]
): MergedTemplate[] {
  const merged = new Map<string, MergedTemplate>();

  const ensureEntry = (rawKeyword: string): MergedTemplate => {
    const norm = normalizeText(rawKeyword);
    const existing = merged.get(norm);
    if (existing) return existing;
    const entry: MergedTemplate = {
      keyword: rawKeyword.trim(),
      changesByNormDish: new Map(),
    };
    merged.set(norm, entry);
    return entry;
  };

  for (const def of DEFAULT_ALLERGY_TEMPLATES) {
    const entry = ensureEntry(def.keyword);
    for (const [dish, rep] of Object.entries(def.cambios)) {
      if (rep.trim()) {
        entry.changesByNormDish.set(
          normalizeDishKey(dish),
          withAsteriskPrefix(rep)
        );
      }
    }
  }

  for (const dbTpl of dbTemplates) {
    if (dbTpl.activo === false) continue;
    const kw = (dbTpl.keyword || dbTpl.alergia_limpia || "").trim();
    if (!kw) continue;
    const entry = ensureEntry(kw);

    const rawMap = dbTpl.changes_map ?? dbTpl.cambios ?? {};
    for (const [dish, rep] of Object.entries(rawMap)) {
      if (typeof rep === "string" && rep.trim()) {
        entry.changesByNormDish.set(
          normalizeDishKey(dish),
          withAsteriskPrefix(rep)
        );
      }
    }

    for (const [dishId, rep] of Object.entries(
      dbTpl.sustituciones_por_tiempo ?? {}
    )) {
      if (typeof rep !== "string" || !rep.trim()) continue;
      const dish = menuItems.find((m) => m.id === dishId);
      if (dish) {
        entry.changesByNormDish.set(
          normalizeDishKey(dish.platillo),
          withAsteriskPrefix(rep)
        );
      }
    }
  }

  return Array.from(merged.values());
}

function matchSegmentToTemplate(
  segment: string,
  templates: MergedTemplate[]
): MergedTemplate | null {
  const sanitized = sanitizeAllergyText(segment);
  if (!sanitized) return null;

  const norm = normalizeText(sanitized)
    .replace(/\b(luna de miel|honeymoon)\b/g, " ")
    .replace(/^\d+\s+/, "")
    .trim();
  if (!norm) return null;
  if (/\b(sin cambios|sin alergias|no menciona|ninguna)\b/.test(norm)) {
    return null;
  }

  const exact = templates.find((t) => {
    const kw = normalizeText(t.keyword);
    if (!kw) return false;
    if (kw === "miel de abeja") {
      return (
        norm === kw ||
        /\b(miel de abeja|sin miel|no miel|no come miel|alergia a la miel|alergia miel)\b/.test(
          norm
        ) ||
        /\bmiel\b/.test(norm)
      );
    }
    return norm === kw || norm.includes(kw);
  });
  if (exact) return exact;

  const findByKw = (kwTarget: string) =>
    templates.find((t) => normalizeText(t.keyword) === normalizeText(kwTarget)) ??
    null;

  if (/\b(cerdo|puerco|pork|cochino|marrano|bacon|tocino|jamon)\b/.test(norm)) {
    return findByKw("no cerdo");
  }
  if (/\b(camaron|camarones|shrimp|shrimps|prawn|prawns)\b/.test(norm)) {
    return findByKw("camaron");
  }
  if (/\b(gluten|celiaco|celiaca|celiac|trigo|harina|wheat)\b/.test(norm)) {
    return findByKw("no gluten");
  }
  if (/\b(res|carne roja|wagyu|beef|ternera|red meat)\b/.test(norm)) {
    return findByKw("no res");
  }
  if (/\b(queso|lacteo|lacteos|lactosa|leche|dairy|lactose|milk|cheese)\b/.test(norm)) {
    return findByKw("no queso");
  }
  if (/\b(alcohol|embarazada|pregnant|vino|licor)\b/.test(norm)) {
    return findByKw("no alcohol");
  }
  if (
    (norm.includes("si pescado") || norm.includes("fish ok")) &&
    /\b(crustaceo|crustaceos|crustaceans?|shellfish)\b/.test(norm)
  ) {
    return findByKw("no crustaceos , si pescado");
  }
  if (/\b(crustaceo|crustaceos|crustaceans?|langosta|lobster|cangrejo|crab|jaiba)\b/.test(norm)) {
    return findByKw("Crustaseos");
  }
  if (/\b(ostras|ostra|oysters?|conchas|concha|clams?|almejas?|mejillon|mejillones|mussels?|ostion|ostiones|moluscos|mollusks?)\b/.test(norm)) {
    return findByKw("no ostras ni conchas");
  }
  if (/\b(pulpo|calamar|octopus|squid|calamari)\b/.test(norm)) {
    return findByKw("no pulpo");
  }
  if (/\b(pescado|fish)\b/.test(norm)) {
    return findByKw("no pescado");
  }
  if (/\b(marisco|mariscos|nada de mar|nada del mar|seafood|shellfish)\b/.test(norm)) {
    return findByKw("nada de mar");
  }
  if (/\b(cebolla|onion|onions)\b/.test(norm)) {
    return findByKw("No cebolla cruda");
  }
  if (/\b(hongo|hongos|champinon|champinones|seta|setas|trufa|mushrooms?|truffle)\b/.test(norm)) {
    return findByKw("champiñones / hongos") ?? findByKw("champiñones");
  }
  if (/\b(vegetarian|vegetariano|vegetariana|vegano|vegana|vegan)\b/.test(norm)) {
    return findByKw("vegetariano");
  }
  if (
    /\b(miel de abeja|sin miel|no miel|no come miel|alergia a la miel|alergia miel|no honey|honey)\b/.test(
      norm
    ) ||
    /\bmiel\b/.test(norm)
  ) {
    return findByKw("miel de abeja");
  }

  return null;
}

export type ReservationLike = Partial<ShiftComanda> & {
  allergies?: string | null;
  alergias?: string | null;
  perfiles_comensales?: GuestProfile[] | null;
  menu_changes?:
    | Record<string, string>
    | Array<{
        dish_name?: string;
        platillo?: string;
        original_dish?: string;
        change?: string;
        cambio?: string;
        replacement_dish?: string;
        sort_order?: number;
      }>
    | null;
  cambios_menu?:
    | Record<string, string>
    | Array<{
        dish_name?: string;
        platillo?: string;
        original_dish?: string;
        change?: string;
        cambio?: string;
        replacement_dish?: string;
        sort_order?: number;
      }>
    | null;
};

export interface ResolvedChangesOutput {
  byDishId: Record<string, string>;
  byDishName: Record<string, string>;
  matchedTemplates: string[];
}

export function resolveDishChangesForReservation(
  reservation: ReservationLike,
  templatesInput: Array<
    AllergyTemplate & {
      changes_map?: Record<string, string> | null;
      cambios?: Record<string, string> | null;
    }
  >,
  menuItems: MenuItem[]
): ResolvedChangesOutput {
  const templates = mergeTemplates(templatesInput, menuItems);

  // 1. Extraer texto de alergias ÚNICAMENTE de campos de alergia sanitizados
  // PROHIBIDO leer notas, notes, celebraciones o celebrations para detectar alergias.
  const allergySources: string[] = [];
  if (Array.isArray(reservation.alergias_limpias)) {
    for (const item of sanitizeAllergyList(reservation.alergias_limpias)) {
      allergySources.push(item);
    }
  }
  if (typeof reservation.allergies === "string") {
    const clean = sanitizeAllergyText(reservation.allergies);
    if (clean) allergySources.push(clean);
  }
  if (typeof reservation.alergias === "string") {
    const clean = sanitizeAllergyText(reservation.alergias);
    if (clean) allergySources.push(clean);
  }

  const gps =
    reservation.guest_profiles ?? reservation.perfiles_comensales ?? [];
  for (const gp of gps) {
    const clean = sanitizeAllergyText(gp?.allergy);
    if (clean) allergySources.push(clean);
  }

  const rawAllergyText = allergySources.join(", ");
  const segments = rawAllergyText
    .split(/[\/,;\n]+|\s+y\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  // 2. Resolver cambios automáticos desde las 17 plantillas
  const matchedList: Array<{ segment: string; tpl: MergedTemplate }> = [];
  for (const seg of segments) {
    const tpl = matchSegmentToTemplate(seg, templates);
    if (tpl) {
      matchedList.push({ segment: seg, tpl });
    }
  }

  const autoByNormDish = new Map<string, string[]>();
  const matchedTemplates: string[] = [];

  for (const { segment, tpl } of matchedList) {
    if (!matchedTemplates.includes(tpl.keyword)) {
      matchedTemplates.push(tpl.keyword);
    }
    const qtyMatch = segment.trim().match(/^(\d+)\s+/);
    const qty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
    for (const [normDish, rep] of tpl.changesByNormDish.entries()) {
      const body = rep.replace(/^\*\s*/, "").trim();
      if (!body) continue;
      const list = autoByNormDish.get(normDish) ?? [];
      const formattedPart =
        matchedList.length > 1 || qty > 1
          ? `${qty} ${body.replace(/^sin\s+/i, "s/ ")}`
          : body;
      if (!list.includes(formattedPart)) {
        list.push(formattedPart);
      }
      autoByNormDish.set(normDish, list);
    }
  }

  const byDishId: Record<string, string> = {};
  const byDishName: Record<string, string> = {};

  for (const dish of menuItems) {
    const normDish = normalizeDishKey(dish.platillo);
    const parts = autoByNormDish.get(normDish);
    if (parts && parts.length > 0) {
      const finalVal = withAsteriskPrefix(parts.join(" / "));
      byDishId[dish.id] = finalVal;
      byDishName[dish.platillo] = finalVal;
    }
  }

  // 3. Aplicar cambios de guest_profiles si existen
  for (const gp of gps) {
    for (const ch of gp.changes ?? []) {
      const rep = ch.replacement_dish?.trim();
      if (!rep) continue;
      const matchedDish = menuItems.find(
        (m) =>
          normalizeDishKey(m.platillo) ===
            normalizeDishKey(ch.original_dish ?? "") ||
          Number(m.orden) === Number(ch.sort_order)
      );
      if (matchedDish && !byDishId[matchedDish.id]) {
        const val = withAsteriskPrefix(rep);
        byDishId[matchedDish.id] = val;
        byDishName[matchedDish.platillo] = val;
      }
    }
  }

  // 4. Prioridad máxima: cambios manuales guardados en sustituciones / menu_changes / cambios_menu
  const applyManualPair = (dishKeyOrName: string, rawChange: string) => {
    const clean = rawChange.trim();
    if (!clean) return;
    const val = withAsteriskPrefix(clean);
    const matchedDish = menuItems.find(
      (m) =>
        m.id === dishKeyOrName ||
        normalizeDishKey(m.platillo) === normalizeDishKey(dishKeyOrName)
    );
    if (matchedDish) {
      byDishId[matchedDish.id] = val;
      byDishName[matchedDish.platillo] = val;
    }
  };

  for (const source of [reservation.menu_changes, reservation.cambios_menu]) {
    if (!source) continue;
    if (Array.isArray(source)) {
      for (const item of source) {
        const dName =
          item.dish_name ?? item.platillo ?? item.original_dish ?? "";
        const cVal =
          item.change ?? item.cambio ?? item.replacement_dish ?? "";
        if (dName && cVal) applyManualPair(dName, cVal);
      }
    } else if (typeof source === "object") {
      for (const [k, v] of Object.entries(source)) {
        if (typeof v === "string" && v.trim()) applyManualPair(k, v);
      }
    }
  }

  if (reservation.sustituciones && typeof reservation.sustituciones === "object") {
    for (const [k, v] of Object.entries(reservation.sustituciones)) {
      if (typeof v === "string" && v.trim()) applyManualPair(k, v);
    }
  }

  return { byDishId, byDishName, matchedTemplates };
}

export function getRecordedDessertChanges(
  reservation: ShiftComanda,
  menuItems: MenuItem[]
): Record<string, string> {
  const direct = resolveDishChangesForReservation(
    { sustituciones: reservation.sustituciones }, [], menuItems
  ).byDishId;
  const guestChanges: Record<string, string[]> = {};
  for (const guest of reservation.guest_profiles ?? []) {
    const changes = resolveDishChangesForReservation(
      { guest_profiles: [{ ...guest, allergy: "" }] }, [], menuItems
    ).byDishId;
    for (const [id, change] of Object.entries(changes)) {
      const label = guest.guest_label ? `${guest.guest_label}: ${change}` : change;
      const entries = guestChanges[id] ?? [];
      if (!entries.includes(label)) entries.push(label);
      guestChanges[id] = entries;
    }
  }
  return {
    ...Object.fromEntries(Object.entries(guestChanges).map(([id, changes]) => [id, changes.join(" · ")])),
    ...direct,
  };
}
