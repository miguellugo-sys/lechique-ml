import type {
  AllergyTemplate,
  GuestProfile,
  MenuItem,
  ShiftComanda,
} from "@/types/ops";

export interface BuiltinAllergyTemplate {
  keyword: string;
  label?: string;
  triggers?: string[];
  cambios: Record<string, string>;
}

const ADMIN_NOISE_REGEX =
  /\b(pms\b|celebraci[o\u00f3]n\s*:|celebran\s*:|celebrations?\s*:|eventos?\s+especiales|notas\s+generales|notas\s+de\s+la\s+visita|solicitudes\s+del\s+cliente|hab(?:itaci[o\u00f3]n)?(?:\s*[:.#-]|\s+\d+|\s+extern|$)|reserv[o\u00f3]\s*:|mdc(?:\s*\d+\s*%?)?\b|bebidas?\s*:|barra\s*:|lugar\s*:|pago\b|aut\b|waiver\b|pendiente\s+waiver|waiver\s+ok|ok\s+waiver|ligas?\s+de\s+pago|excepci[o\u00f3]n\s+de\s+que\s+pague|excepcion\s+de\s+pago|lp\.?\s*aut|huesped\s+xcaret|confirmad[oa]\b|reservad[oa]\b|finalizada\b|sentad[oa]\b|sin\s+alergias|sin\s+restricciones|sin\s+cambios|no\s+menciona[n]?|ninguna\s+alergia|no\s+allergies)\b/i;

function repairPdfLigatures(value: string): string {
  return value
    .replace(/\uFB01/g, "fi")
    .replace(/\uFB02/g, "fl")
    .replace(
      /\bcon\s*fi\s*rm([a-z\u00e1\u00e9\u00ed\u00f3\u00fa]*)/gi,
      "confirm$1"
    )
    .replace(
      /\b([a-z\u00e1\u00e9\u00ed\u00f3\u00fa]+)\s+(fi|fl)\s+([a-z\u00e1\u00e9\u00ed\u00f3\u00fa]+)\b/gi,
      "$1$2$3"
    );
}

const NO_ALLERGY_PHRASE_REGEX =
  /\b(confirma\w*\s+(?:que\s+)?(?:no\s+(?:tiene[n]?|tener|hay|presenta[n]?|reporta[n]?|cuenta[n]?\s+con)|sin)\s*(?:ningun[ao]?\s+)?(?:alerg\w*|restric\w*)?|no\s+(?:tiene[n]?|tener|hay|presenta[n]?|reporta[n]?|refiere[n]?|cuenta[n]?\s+con|padece[n]?)\s+(?:ningun[ao]?\s+)?(?:alerg\w*|restric\w*)|no\s+(?:food\s+|known\s+)?allerg\w*|no\s+dietary\s+restrict\w*|sin\s+(?:ningun[ao]?\s+)?(?:alerg\w*|restric\w*)|ningun[ao]?\s+(?:alerg\w*|restric\w*)|cero\s+alerg\w*|0\s+alerg\w*)\b/i;

export function sanitizeAllergyText(text?: string | null): string {
  if (!text || typeof text !== "string") return "";

  // Unir excepciones compuestas ("no crustaceos, si pescado" -> "no crustaceos si pescado") antes de partir por comas
  const preCleaned = repairPdfLigatures(text)
    .replace(
      /,\s*((?:pero\s+)?(?:s[i\u00ed]\s+(?:come[n]?\s+)?[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1]+|[a-z]+\s+ok\b))/gi,
      " $1"
    )
    .replace(/\bluna\s+de\s+miel\b/gi, " ")
    .replace(/\bhoneymoon\b/gi, " ")
    .replace(/\bcelebran\s*:\s*(?:n\/?a|ninguna?|no)\b/gi, " ")
    .replace(/\bn\s*\/\s*a\b/gi, " ")
    .trim();

  if (!preCleaned) return "";

  const rawSegments = preCleaned
    .split(/[\u00b7|;\n]+|\/\/|,/)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept: string[] = [];
  for (const seg of rawSegments) {
    const strippedSeg = seg
      .replace(
        /^(?:alergias?|preferencias(?:\s+de\s+comida(?:\s+y\s+bebida)?)?|restricciones?)\s*:\s*/i,
        ""
      )
      .trim();
    const normSeg = strippedSeg
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .trim();

    if (!normSeg) continue;
    if (
      ADMIN_NOISE_REGEX.test(normSeg) ||
      NO_ALLERGY_PHRASE_REGEX.test(normSeg)
    ) {
      continue;
    }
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
  /\b(pms\b|notas\s+generales|notas\s+de\s+la\s+visita|hab(?:itaci[o\u00f3]n)?(?:\s*[:.#-]|\s+\d+|\s+extern|$)|reserv[o\u00f3]\s*:|mdc(?:\s*\d+\s*%?)?\b|bebidas?\s*:|barra\s*:|lugar\s*:|pago\b|aut\b|waiver\b|pendiente\s+waiver|waiver\s+ok|ok\s+waiver|ligas?\s+de\s+pago|lp\.?\s*aut|huesped\s+xcaret|confirmad[oa]\b|reservad[oa]\b|finalizada\b|sentad[oa]\b|sin\s+alergias|sin\s+celebraci[o\u00f3]n(?:es)?|no\s+menciona[n]?|no\s+celebran)\b/i;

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
    if (
      !POSITIVE_CELEBRATION_REGEX.test(seg) &&
      !POSITIVE_CELEBRATION_REGEX.test(norm)
    ) {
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

export function analyzeDessertAllergies(
  raw?: string | string[] | null
): DessertAllergyAnalysis {
  const source = Array.isArray(raw) ? raw.join(" // ") : (raw ?? "");
  const clean = sanitizeAllergyText(source);
  if (!clean) return { keywords: [], sweetAffected: false, savoryOnly: false };

  const norm = normalizeText(clean);
  const sweetRules: Array<[RegExp, string]> = [
    [/\b(gluten|celiac[oa]?|trigo|harina|wheat)\b|sin gluten/i, "SIN GLUTEN"],
    [
      /\b(lacte[oa]s?|lactosa|leche|crema|mantequilla|queso|dairy|lactose|milk|cheese|butter|cream)\b/i,
      "SIN L\u00c1CTEOS",
    ],
    [/\b(huevos?|eggs?)\b|sin huevo/i, "SIN HUEVO"],
    [
      /\b(frutos? secos?|nueces?|nuez|almendras?|avellanas?|pistaches?|cacahuates?|mani|nuts?|tree nuts?|almonds?|hazelnuts?|pistachios?|walnuts?|pecans?|peanuts?|cashews?)\b/i,
      "FRUTOS SECOS",
    ],
    [/\b(chocolate|cacao|cocoa)\b/i, "CHOCOLATE"],
    [/\b(canela|cinnamon)\b/i, "CANELA"],
    [
      /\b(citricos?|naranja|limon|mandarina|toronja|citrus|orange|lemon|lime|tangerine|grapefruit)\b/i,
      "C\u00cdTRICOS",
    ],
    [/\b(platanos?|bananas?|plantains?)\b/i, "PL\u00c1TANO"],
    [/\b(trufas?|truffles?)\b/i, "TRUFA"],
    [/\btonka\b/i, "TONKA"],
    [/\b(miel|honey)\b/i, "MIEL"],
    [/\b(azucar|diabetic[oa]?|sugar)\b/i, "SIN AZ\u00daCAR"],
    [/\b(vegan[oa]?)\b/i, "VEGANO"],
    [
      /\b(fresas?|frutos?\s+rojos|strawberr\w*|berr(?:y|ies)|red\s+fruits?)\b/i,
      "FRESA",
    ],
    [/\b(soya|soja|soy)\b/i, "SOYA"],
    [/\b(alcohol|embarazada|pregnant|mezcal|licor|vino)\b/i, "SIN ALCOHOL"],
  ];
  const savoryRules: Array<[RegExp, string]> = [
    [
      /\b(mariscos?|crustaceos?|camaron(?:es)?|langosta|ostion(?:es)?|ostras?|almejas?|mejillon(?:es)?|seafood|shellfish|crustaceans?|shrimps?|prawns?|lobster|crab|oysters?|clams?|mussels?|pulpo|octopus)\b/i,
      "Mariscos",
    ],
    [/\b(pescado|fish)\b/i, "Pescado"],
    [/\b(cerdo|puerco|pork|tocino|bacon)\b/i, "Cerdo"],
    [/\b(res|beef|wagyu|carne\s+roja)\b/i, "Res"],
    [/\b(cilantro|coriander)\b/i, "Cilantro"],
    [/\b(cebolla|onions?)\b/i, "Cebolla"],
    [/\b(ajo|garlic)\b/i, "Ajo"],
    [/\b(aguacate|avocado)\b/i, "Aguacate"],
    [/\b(hongos?|champi[n\u00f1]on(?:es)?|setas?|mushrooms?)\b/i, "Hongos"],
    [/\b(chile|picante|spicy|chili)\b/i, "Picante"],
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
    if (rule.test(norm) && !keywords.includes(label)) {
      savoryOnlyParts.push(label);
    }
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
    label: "Sin Camar\u00f3n",
    triggers: ["camaron", "camarones", "shrimp", "shrimps", "prawn", "prawns", "acocil"],
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* solo espuma",
      "Camar\u00f3n + Ceviche + Kakigori": "* pescado",
    },
  },
  {
    keyword: "Crustaseos",
    label: "Sin Crust\u00e1ceos",
    triggers: ["crustaceos", "crustaceo", "crustaseos", "crustaceans", "crustacean", "langosta", "lobster", "cangrejo", "crab", "jaiba", "centolla"],
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* solo espuma",
      "Camar\u00f3n + Ceviche + Kakigori": "* pescado",
    },
  },
  {
    keyword: "no crustaceos , si pescado",
    label: "Sin Crust\u00e1ceos (s\u00ed pescado)",
    triggers: ["no crustaceos si pescado", "crustaceos si pescado", "sin mariscos si pescado", "no shellfish fish ok"],
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* pescado",
      "Camar\u00f3n + Ceviche + Kakigori": "* pescado",
    },
  },
  {
    keyword: "no ostras ni conchas",
    label: "Sin Ostras ni Conchas",
    triggers: ["ostras", "ostra", "conchas", "concha", "ostion", "ostiones", "almejas", "almeja", "mejillones", "mejillon", "moluscos", "bivalvos", "oysters", "oyster", "clams", "mussels", "mollusks"],
    cambios: {
      "Osti\u00f3n + Aguachile": "* sin ostion",
      "Almeja + Ponzu": "* sin conchas",
    },
  },
  {
    keyword: "no pulpo",
    label: "Sin Pulpo",
    triggers: ["pulpo", "calamar", "cefalopodos", "octopus", "squid", "calamari"],
    cambios: {
      "Cerdo + Pulpo + Chirmol": "* solo cerdo",
    },
  },
  {
    keyword: "no pescado",
    label: "Sin Pescado",
    triggers: ["no pescado", "sin pescado", "pescado", "alergia pescado", "no fish", "fish allergy", "fish"],
    cambios: {
      "Camar\u00f3n + Ceviche + Kakigori": "* sin pescado",
      "Pescado + Sikil Pak": "* vegetal",
    },
  },
  {
    keyword: "nada de mar",
    label: "Nada de Mar",
    triggers: ["nada de mar", "nada del mar", "mariscos", "marisco", "seafood", "no seafood", "shellfish"],
    cambios: {
      "Guacamaya + Acocil": "* sin acocil",
      "Pinza + Centolla + Minilla": "* vegetal",
      "Camar\u00f3n + Ceviche + Kakigori": "* vegetal",
      "Cerdo + Pulpo + Chirmol": "* solo cerdo",
      "Pescado + Sikil Pak": "* vegetal",
    },
  },
  {
    keyword: "no cerdo",
    label: "Sin Cerdo",
    triggers: ["no cerdo", "sin cerdo", "cerdo", "puerco", "cochino", "tocino", "jamon", "castacan", "pork", "no pork", "bacon"],
    cambios: {
      "Guacamaya + Acocil": "* sin castacan",
      "Cerdo + Pulpo + Chirmol": "* solo pulpo",
    },
  },
  {
    keyword: "no res",
    label: "Sin Res",
    triggers: ["no res", "sin res", "res", "carne roja", "wagyu", "ternera", "beef", "no beef", "red meat"],
    cambios: {
      "Wagyu + Tu\u00e9tano + Salsa Negra": "* pescado",
      "Taco + Pato + Mole": "* solo pato",
    },
  },
  {
    keyword: "no queso",
    label: "Sin L\u00e1cteos / Queso",
    triggers: ["no queso", "sin queso", "queso", "lacteos", "lacteo", "lactosa", "sin lacteos", "leche", "crema", "mantequilla", "dairy", "dairy free", "lactose", "no cheese", "cheese", "milk"],
    cambios: {
      "Nuez Amecameca": "* sin queso",
      "Ensalada Caesar's": "* sin queso",
      "Chayote + Quelites + Queso": "* sin queso",
    },
  },
  {
    keyword: "no gluten",
    label: "Sin Gluten / Cel\u00edaco",
    triggers: ["no gluten", "sin gluten", "gluten", "gluten free", "celiaco", "celiaca", "celiac", "trigo", "harina", "wheat"],
    cambios: {
      "Ensalada Caesar's": "* sin croutones",
      "Borracho + Pan + Pasita": "* sin pan",
    },
  },
  {
    keyword: "No cebolla cruda",
    label: "Sin Cebolla Cruda",
    triggers: ["no cebolla cruda", "cebolla cruda", "sin cebolla", "cebolla", "raw onion", "no onion", "onion", "onions"],
    cambios: {
      "Guacamaya + Acocil": "* sin cebolla",
      "Camar\u00f3n + Ceviche + Kakigori": "* sin cebolla",
    },
  },
  {
    keyword: "champi\u00f1ones / hongos",
    label: "Sin Hongos / Champi\u00f1ones",
    triggers: ["champinones", "champinon", "hongos", "hongo", "setas", "seta", "trufa", "mushrooms", "mushroom", "fungi", "truffle"],
    cambios: {
      "Hongo + Trufa + Dashi": "* sin hongos",
    },
  },
  {
    keyword: "miel de abeja",
    label: "Sin Miel",
    triggers: ["miel de abeja", "sin miel", "no miel", "miel", "honey", "no honey"],
    cambios: {
      "Miel + Polen + C\u00edtricos": "* sin miel",
    },
  },
  {
    keyword: "no alcohol",
    label: "Sin Alcohol",
    triggers: ["no alcohol", "sin alcohol", "alcohol", "alcohol free", "embarazada", "pregnant", "cero alcohol", "no licor"],
    cambios: {
      "Mezcal Express": "* sin alcohol",
      "Borracho + Pan + Pasita": "* sin alcohol",
    },
  },
  {
    keyword: "vegetariano",
    label: "Vegetariano",
    triggers: ["vegetariano", "vegetariana", "vegetarian", "vegano", "vegana", "vegan"],
    cambios: {
      "Guacamaya + Acocil": "* sin castacan / sin acocil",
      "Pinza + Centolla + Minilla": "* vegetal",
      "Camar\u00f3n + Ceviche + Kakigori": "* vegetal",
      "Cerdo + Pulpo + Chirmol": "* vegetal",
      "Wagyu + Tu\u00e9tano + Salsa Negra": "* vegetal",
    },
  },
];

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/["'\u2019`\u201c\u201d]/g, "")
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

export function getAllergyTemplateDisplayName(
  tpl: Pick<AllergyTemplate, "keyword" | "alergia_limpia">
): string {
  const cleanLabel = (tpl.alergia_limpia ?? "").trim();
  if (cleanLabel) return cleanLabel;
  const firstKw = (tpl.keyword ?? "").split(/[,;|]+/)[0]?.trim() ?? "";
  return firstKw;
}

/**
 * Extrae todas las frases disparadoras normalizadas desde `keyword` y `alergia_limpia`,
 * respetando frases compuestas con excepciones ("no crustaceos, si pescado") y descartando
 * clausulas afirmativas sueltas ("si pescado") para nunca provocar falsos positivos.
 */
export function extractAllergyTriggers(
  rawKeyword?: string | null,
  rawLabel?: string | null
): string[] {
  const out: string[] = [];
  const pushClean = (candidate: string) => {
    const norm = normalizeText(candidate.replace(/[()[\]]/g, " "))
      .replace(/^[.*:-]+|[.*:-]+$/g, "")
      .trim();
    if (!norm || norm.length < 2) return;
    if (/^(si\s+|pero\s+si\s+|ok\b|excepto?\s+)/.test(norm)) return;
    if (!out.includes(norm)) out.push(norm);

    const stripped = norm
      .replace(
        /^(?:no\s+come[n]?\s+|no\s+|sin\s+|alergia\s+a(?:l|\s+la|\s+los|\s+las)?\s+|alergic[oa]s?\s+a(?:l|\s+la)?\s+|allergic\s+to\s+|allergy\s+to\s+)/,
        ""
      )
      .replace(/\s+(?:free|allergy|intolerance)$/, "")
      .trim();
    if (
      stripped &&
      stripped.length >= 3 &&
      !/\b(si\s+pescado|fish\s+ok)\b/.test(norm) &&
      !/^(mar|nada|todo|comida|alimento)$/.test(stripped) &&
      !out.includes(stripped)
    ) {
      out.push(stripped);
    }
  };

  for (const src of [rawKeyword ?? "", rawLabel ?? ""]) {
    if (!src.trim()) continue;
    const joinedExceptions = src.replace(
      /\s*,\s*((?:pero\s+)?(?:s[i\u00ed]\s+[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1]+|[a-z]+\s+ok\b))/gi,
      " $1"
    );
    const parts = joinedExceptions.split(/[,;|/]+/);
    for (const part of parts) {
      pushClean(part);
    }
  }

  return out;
}

function escapeRegex(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholeTrigger(haystackNorm: string, triggerNorm: string): boolean {
  if (!haystackNorm || !triggerNorm) return false;
  if (haystackNorm === triggerNorm) return true;
  const re = new RegExp(`(?:^|\\s)${escapeRegex(triggerNorm)}(?:\\s|$)`);
  return re.test(haystackNorm);
}

export interface MergedTemplate {
  keyword: string;
  triggers: string[];
  isCompoundException: boolean;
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
  interface InternalMerged extends MergedTemplate {
    builtinOnly: boolean;
    primaryBuiltinNorm: string;
  }

  const list: InternalMerged[] = DEFAULT_ALLERGY_TEMPLATES.map((def) => {
    const map = new Map<string, string>();
    for (const [dish, rep] of Object.entries(def.cambios)) {
      if (rep.trim()) {
        map.set(normalizeDishKey(dish), withAsteriskPrefix(rep));
      }
    }
    const triggers = extractAllergyTriggers(
      [def.keyword, ...(def.triggers ?? [])].join(", "),
      def.label
    );
    const normKw = normalizeText(def.keyword);
    return {
      keyword: def.label || def.keyword,
      triggers,
      isCompoundException: /\b(si pescado|fish ok)\b/.test(triggers.join(" ")),
      changesByNormDish: map,
      builtinOnly: true,
      primaryBuiltinNorm: normKw,
    };
  });

  for (const dbTpl of dbTemplates) {
    if (dbTpl.activo === false) continue;
    const display = getAllergyTemplateDisplayName(dbTpl);
    const triggers = extractAllergyTriggers(dbTpl.keyword, dbTpl.alergia_limpia);
    if (!display && triggers.length === 0) continue;

    const isCompound = /\b(si pescado|fish ok)\b/.test(triggers.join(" "));
    const dbChanges = new Map<string, string>();

    const rawMap = dbTpl.changes_map ?? dbTpl.cambios ?? {};
    for (const [dish, rep] of Object.entries(rawMap)) {
      if (typeof rep === "string" && rep.trim()) {
        dbChanges.set(normalizeDishKey(dish), withAsteriskPrefix(rep));
      }
    }

    for (const [dishId, rep] of Object.entries(
      dbTpl.sustituciones_por_tiempo ?? {}
    )) {
      if (typeof rep !== "string" || !rep.trim()) continue;
      const dish = menuItems.find((m) => m.id === dishId);
      if (dish) {
        dbChanges.set(normalizeDishKey(dish.platillo), withAsteriskPrefix(rep));
      } else {
        dbChanges.set(normalizeDishKey(dishId), withAsteriskPrefix(rep));
      }
    }

    // Si esta plantilla de BD cubre una o mas plantillas base integradas, las reemplaza limpiamente
    const inheritedFallback = new Map<string, string>();
    const inheritedTriggers: string[] = [];

    for (let i = list.length - 1; i >= 0; i -= 1) {
      const candidate = list[i];
      if (!candidate.builtinOnly) continue;
      if (candidate.isCompoundException !== isCompound) continue;

      const overlaps =
        triggers.includes(candidate.primaryBuiltinNorm) ||
        candidate.triggers.some(
          (ct) =>
            ct === normalizeText(dbTpl.alergia_limpia ?? "") ||
            ct === normalizeText((dbTpl.keyword ?? "").split(",")[0] ?? "")
        );

      if (overlaps) {
        for (const [k, v] of candidate.changesByNormDish.entries()) {
          if (!inheritedFallback.has(k)) inheritedFallback.set(k, v);
        }
        for (const t of candidate.triggers) {
          if (!inheritedTriggers.includes(t)) inheritedTriggers.push(t);
        }
        list.splice(i, 1);
      }
    }

    const finalChanges = dbChanges.size > 0 ? dbChanges : inheritedFallback;
    const mergedTriggers = [...triggers];
    for (const t of inheritedTriggers) {
      if (!mergedTriggers.includes(t)) mergedTriggers.push(t);
    }

    // Si ya habia otra fila de BD con el mismo nombre canonico, combinar sus cambios
    const existingDb = list.find(
      (item) =>
        !item.builtinOnly &&
        normalizeText(item.keyword) === normalizeText(display)
    );
    if (existingDb) {
      for (const t of mergedTriggers) {
        if (!existingDb.triggers.includes(t)) existingDb.triggers.push(t);
      }
      for (const [k, v] of finalChanges.entries()) {
        existingDb.changesByNormDish.set(k, v);
      }
    } else {
      list.push({
        keyword: display || triggers[0],
        triggers: mergedTriggers,
        isCompoundException: isCompound,
        changesByNormDish: finalChanges,
        builtinOnly: false,
        primaryBuiltinNorm: triggers[0] ?? normalizeText(display),
      });
    }
  }

  return list.map(
    ({ keyword, triggers, isCompoundException, changesByNormDish }) => ({
      keyword,
      triggers,
      isCompoundException,
      changesByNormDish,
    })
  );
}

function matchSegmentToTemplate(
  segment: string,
  templates: MergedTemplate[]
): MergedTemplate | null {
  const sanitized = sanitizeAllergyText(segment);
  if (!sanitized) return null;

  const norm = normalizeText(sanitized)
    .replace(/\b(luna de miel|honeymoon)\b/g, " ")
    .replace(/^\d+\s*(?:pax|pers(?:onas?)?|comensal(?:es)?|x)?\s+/, "")
    .trim();
  if (!norm) return null;
  if (/\b(sin cambios|sin alergias|no menciona|ninguna)\b/.test(norm)) {
    return null;
  }
  // Nunca tratar una aclaracion afirmativa ("si pescado", "fish ok") como si fuera restriccion
  if (/^(?:pero\s+)?(?:si\s+(?:come[n]?\s+)?|ok\s+)[a-z]+$/.test(norm) || /^[a-z]+\s+ok$/.test(norm)) {
    return null;
  }

  const findByTrigger = (target: string): MergedTemplate | null => {
    const tNorm = normalizeText(target);
    return (
      templates.find(
        (tpl) =>
          normalizeText(tpl.keyword) === tNorm || tpl.triggers.includes(tNorm)
      ) ?? null
    );
  };

  // 1. Prioridad maxima: reglas compuestas con excepcion ("no crustaceos, si pescado" / "no shellfish, fish ok")
  if (
    (/\b(si\s+(?:come[n]?\s+)?pescado|fish\s+ok)\b/.test(norm)) &&
    /\b(crustaceo|crustaceos|crustaceans?|shellfish|mariscos?|camaron)\b/.test(
      norm
    )
  ) {
    const compound =
      templates.find((t) => t.isCompoundException) ??
      findByTrigger("no crustaceos si pescado");
    if (compound) return compound;
  }

  // 2. Coincidencia exacta contra cualquier trigger de las plantillas
  const strippedNorm = norm
    .replace(
      /^(?:no\s+come[n]?\s+|no\s+|sin\s+|alergia\s+a(?:l|\s+la|\s+los|\s+las)?\s+|alergic[oa]s?\s+a(?:l|\s+la)?\s+|allergic\s+to\s+|allergy\s+to\s+)/,
      ""
    )
    .replace(/\s+(?:free|allergy|intolerance)$/, "")
    .trim();

  for (const tpl of templates) {
    if (tpl.isCompoundException) continue;
    if (
      tpl.triggers.some(
        (trig) => trig === norm || (strippedNorm.length >= 3 && trig === strippedNorm)
      )
    ) {
      return tpl;
    }
  }

  // 3. Coincidencia por frase completa con limites de palabra, priorizando frases mas especificas (mas largas primero)
  const candidates: Array<{ trigLen: number; tpl: MergedTemplate }> = [];
  for (const tpl of templates) {
    if (tpl.isCompoundException) continue;
    for (const trig of tpl.triggers) {
      if (trig.length < 3) continue;
      if (containsWholeTrigger(norm, trig)) {
        candidates.push({ trigLen: trig.length, tpl });
      }
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.trigLen - a.trigLen);
    return candidates[0].tpl;
  }

  // 4. Respaldo semantico bilingue por familia culinaria
  if (/\b(vegano|vegana|vegan)\b/.test(norm)) {
    return findByTrigger("vegano") ?? findByTrigger("vegetariano");
  }
  if (/\b(vegetarian|vegetariano|vegetariana)\b/.test(norm)) {
    return findByTrigger("vegetariano");
  }
  if (/\b(cerdo|puerco|pork|cochino|marrano|bacon|tocino|jamon|castacan)\b/.test(norm)) {
    return findByTrigger("no cerdo") ?? findByTrigger("cerdo");
  }
  if (/\b(camaron|camarones|shrimp|shrimps|prawn|prawns|acocil)\b/.test(norm)) {
    return findByTrigger("camaron");
  }
  if (/\b(gluten|celiaco|celiaca|celiac|trigo|harina|wheat)\b/.test(norm)) {
    return findByTrigger("no gluten") ?? findByTrigger("gluten");
  }
  if (/\b(res|carne roja|wagyu|beef|ternera|red meat)\b/.test(norm)) {
    return findByTrigger("no res") ?? findByTrigger("res");
  }
  if (/\b(queso|lacteo|lacteos|lactosa|leche|crema|mantequilla|dairy|lactose|milk|cheese|butter)\b/.test(norm)) {
    return findByTrigger("no queso") ?? findByTrigger("lacteos");
  }
  if (/\b(alcohol|embarazada|pregnant|vino|licor|mezcal)\b/.test(norm)) {
    return findByTrigger("no alcohol") ?? findByTrigger("alcohol");
  }
  if (/\b(crustaceo|crustaceos|crustaseos|crustaceans?|langosta|lobster|cangrejo|crab|jaiba|centolla)\b/.test(norm)) {
    return findByTrigger("crustaceos") ?? findByTrigger("Crustaseos");
  }
  if (/\b(ostras?|oysters?|conchas?|clams?|almejas?|mejillon(?:es)?|mussels?|ostion(?:es)?|moluscos?|mollusks?)\b/.test(norm)) {
    return findByTrigger("no ostras ni conchas") ?? findByTrigger("moluscos");
  }
  if (/\b(pulpo|calamar|octopus|squid|calamari)\b/.test(norm)) {
    return findByTrigger("no pulpo") ?? findByTrigger("pulpo");
  }
  if (/\b(pescado|fish)\b/.test(norm)) {
    return findByTrigger("no pescado") ?? findByTrigger("pescado");
  }
  if (/\b(mariscos?|nada de mar|nada del mar|seafood|shellfish)\b/.test(norm)) {
    return findByTrigger("nada de mar") ?? findByTrigger("mariscos");
  }
  if (/\b(cacahuates?|mani|peanuts?)\b/.test(norm)) {
    return findByTrigger("cacahuate") ?? findByTrigger("frutos secos");
  }
  if (/\b(nueces?|nuez|frutos? secos?|almendras?|avellanas?|pistaches?|tree nuts?|nuts?|almonds?|walnuts?|pecans?|hazelnuts?|pistachios?)\b/.test(norm)) {
    return findByTrigger("frutos secos") ?? findByTrigger("nueces");
  }
  if (/\b(huevos?|eggs?)\b/.test(norm)) {
    return findByTrigger("huevo") ?? findByTrigger("sin huevo");
  }
  if (/\b(soya|soja|soy)\b/.test(norm)) {
    return findByTrigger("soya");
  }
  if (/\b(cebolla|onion|onions)\b/.test(norm)) {
    return findByTrigger("No cebolla cruda") ?? findByTrigger("cebolla");
  }
  if (/\b(ajo|garlic)\b/.test(norm)) {
    return findByTrigger("ajo");
  }
  if (/\b(aguacates?|avocados?)\b/.test(norm)) {
    return findByTrigger("aguacate");
  }
  if (/\b(citricos?|naranja|limon|toronja|citrus|orange|lemon|lime|grapefruit)\b/.test(norm)) {
    return findByTrigger("citricos");
  }
  if (/\b(chile|picante|spicy|chili)\b/.test(norm)) {
    return findByTrigger("picante") ?? findByTrigger("chile");
  }
  if (/\b(hongos?|champinon(?:es)?|setas?|trufas?|mushrooms?|truffles?)\b/.test(norm)) {
    return findByTrigger("champinones") ?? findByTrigger("hongos");
  }
  if (/\b(miel|honey)\b/.test(norm)) {
    return findByTrigger("miel de abeja") ?? findByTrigger("miel");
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

  const rawAllergyText = allergySources
    .join(", ")
    .replace(
      /,\s*((?:pero\s+)?(?:s[i\u00ed]\s+(?:come[n]?\s+)?[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1]+|[a-z]+\s+ok\b))/gi,
      " $1"
    );

  const segments = rawAllergyText
    .split(/[\/,;\n]+|\s+y\s+|\s+and\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const matchedList: Array<{ segment: string; tpl: MergedTemplate }> = [];
  const seenSegNorm = new Set<string>();
  for (const seg of segments) {
    const segNorm = normalizeText(seg);
    if (!segNorm || seenSegNorm.has(segNorm)) continue;
    seenSegNorm.add(segNorm);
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
    const qtyMatch = segment.trim().match(/^(\d+)\s*(?:x|pax|p)?\s+/i);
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

  if (
    reservation.sustituciones &&
    typeof reservation.sustituciones === "object"
  ) {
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
    { sustituciones: reservation.sustituciones },
    [],
    menuItems
  ).byDishId;
  const guestChanges: Record<string, string[]> = {};
  for (const guest of reservation.guest_profiles ?? []) {
    const changes = resolveDishChangesForReservation(
      { guest_profiles: [{ ...guest, allergy: "" }] },
      [],
      menuItems
    ).byDishId;
    for (const [id, change] of Object.entries(changes)) {
      const label = guest.guest_label ? `${guest.guest_label}: ${change}` : change;
      const entries = guestChanges[id] ?? [];
      if (!entries.includes(label)) entries.push(label);
      guestChanges[id] = entries;
    }
  }
  return {
    ...Object.fromEntries(
      Object.entries(guestChanges).map(([id, changes]) => [
        id,
        changes.join(" \u00b7 "),
      ])
    ),
    ...direct,
  };
}