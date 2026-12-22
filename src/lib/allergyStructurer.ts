import {
  DEFAULT_ALLERGY_TEMPLATES,
  extractAllergyTriggers,
  normalizeDishKey,
  normalizeText,
  withAsteriskPrefix,
} from "@/lib/allergyResolver";
import {
  cleanTemplateSubstitutionValue,
  ensureValidUuid,
} from "@/lib/allergyTemplatesPersistence";
import type { AllergyTemplate, MenuItem } from "@/types/ops";

export interface CanonicalBlueprint {
  canonicalId: string;
  familyOrder: number;
  label: string;
  triggers: string[];
  generalRule: string;
  allergenTokens: string[];
  defaultSub: string;
  matchTest: (norm: string) => boolean;
}

export const CANONICAL_BLUEPRINTS: CanonicalBlueprint[] = [
  {
    canonicalId: "camaron",
    familyOrder: 10,
    label: "Sin Camar\u00f3n",
    triggers: ["camaron", "camarones", "shrimp", "shrimps", "prawn", "prawns", "acocil", "gambas"],
    generalRule: "Retirar acocil/camar\u00f3n o sustituir prote\u00edna por pescado blanco",
    allergenTokens: ["camaron", "acocil"],
    defaultSub: "* sin camar\u00f3n",
    matchTest: (n) => /\b(camaron(?:es)?|shrimps?|prawns?|acocil|gambas?)\b/.test(n),
  },
  {
    canonicalId: "crustaceos_si_pescado",
    familyOrder: 11,
    label: "Sin Crust\u00e1ceos (s\u00ed pescado)",
    triggers: [
      "no crustaceos si pescado",
      "crustaceos si pescado",
      "sin crustaceos si pescado",
      "sin mariscos si pescado",
      "no shellfish fish ok",
    ],
    generalRule: "Sin crust\u00e1ceos ni moluscos; s\u00ed consume pescado",
    allergenTokens: ["crustaceos", "acocil", "centolla", "camaron"],
    defaultSub: "* pescado",
    matchTest: (n) =>
      /\b(si\s+(?:come[n]?\s+)?pescado|fish\s+ok)\b/.test(n) &&
      /\b(crustaceos?|crustaseos?|shellfish|mariscos?)\b/.test(n),
  },
  {
    canonicalId: "crustaceos",
    familyOrder: 12,
    label: "Sin Crust\u00e1ceos",
    triggers: [
      "crustaceos",
      "crustaceo",
      "crustaseos",
      "crustaceans",
      "crustacean",
      "langosta",
      "lobster",
      "cangrejo",
      "crab",
      "jaiba",
      "centolla",
    ],
    generalRule: "Retirar todo crust\u00e1ceo (acocil, camar\u00f3n, centolla, langosta, jaiba)",
    allergenTokens: ["crustaceos", "acocil", "centolla", "camaron", "langosta", "jaiba"],
    defaultSub: "* sin crust\u00e1ceos",
    matchTest: (n) =>
      !/\b(si\s+(?:come[n]?\s+)?pescado|fish\s+ok)\b/.test(n) &&
      /\b(crustaceos?|crustaseos?|crustaceans?|langosta|lobster|cangrejo|crab|jaiba|centolla)\b/.test(n),
  },
  {
    canonicalId: "moluscos_conchas",
    familyOrder: 13,
    label: "Sin Ostras ni Conchas",
    triggers: [
      "no ostras ni conchas",
      "ostras",
      "conchas",
      "ostion",
      "ostiones",
      "almeja",
      "almejas",
      "mejillon",
      "mejillones",
      "moluscos",
      "bivalvos",
      "oysters",
      "clams",
      "mussels",
      "scallops",
    ],
    generalRule: "Omitir osti\u00f3n, almeja, mejill\u00f3n y bivalvos de concha",
    allergenTokens: ["ostion", "almeja", "conchas", "moluscos", "mejillon"],
    defaultSub: "* sin conchas",
    matchTest: (n) =>
      /\b(ostras?|conchas?|ostion(?:es)?|almejas?|mejillon(?:es)?|moluscos?|bivalvos?|oysters?|clams?|mussels?|scallops?)\b/.test(n),
  },
  {
    canonicalId: "pulpo",
    familyOrder: 14,
    label: "Sin Pulpo",
    triggers: ["no pulpo", "sin pulpo", "pulpo", "calamar", "octopus", "squid", "calamari"],
    generalRule: "Retirar pulpo/calamar dejando prote\u00edna alterna del plato",
    allergenTokens: ["pulpo", "calamar"],
    defaultSub: "* sin pulpo",
    matchTest: (n) => /\b(pulpo|calamar|octopus|squid|calamari)\b/.test(n),
  },
  {
    canonicalId: "pescado",
    familyOrder: 15,
    label: "Sin Pescado",
    triggers: ["no pescado", "sin pescado", "pescado", "fish", "no fish", "fish allergy"],
    generalRule: "Sustituir pescado y fondos marinos por opci\u00f3n vegetal",
    allergenTokens: ["pescado", "anchoa", "dashi"],
    defaultSub: "* vegetal",
    matchTest: (n) =>
      !/\b(si\s+(?:come[n]?\s+)?pescado|fish\s+ok)\b/.test(n) && /\b(pescado|fish)\b/.test(n),
  },
  {
    canonicalId: "nada_de_mar",
    familyOrder: 16,
    label: "Nada de Mar",
    triggers: ["nada de mar", "nada del mar", "mariscos", "marisco", "seafood", "no seafood", "shellfish"],
    generalRule: "Sustituci\u00f3n completa sin mariscos ni pescado",
    allergenTokens: ["mar", "mariscos", "camaron", "acocil", "centolla", "crustaceos", "pescado", "pulpo", "ostion", "almeja"],
    defaultSub: "* vegetal",
    matchTest: (n) =>
      !/\b(si\s+(?:come[n]?\s+)?pescado|fish\s+ok)\b/.test(n) &&
      /\b(nada de mar|nada del mar|mariscos?|seafood|shellfish)\b/.test(n),
  },
  {
    canonicalId: "cerdo",
    familyOrder: 20,
    label: "Sin Cerdo",
    triggers: ["no cerdo", "sin cerdo", "cerdo", "puerco", "cochino", "tocino", "jamon", "castacan", "pork", "no pork", "pork free", "bacon"],
    generalRule: "Retirar cerdo, castac\u00e1n, tocino y manteca de cerdo",
    allergenTokens: ["cerdo", "castacan", "tocino"],
    defaultSub: "* sin cerdo",
    matchTest: (n) => /\b(cerdo|puerco|cochino|tocino|jamon|castacan|pork|bacon)\b/.test(n),
  },
  {
    canonicalId: "res",
    familyOrder: 21,
    label: "Sin Res",
    triggers: ["no res", "sin res", "res", "carne roja", "wagyu", "tuetano", "ternera", "beef", "no beef", "red meat"],
    generalRule: "Sustituir res, wagyu y tu\u00e9tano por pescado o ave",
    allergenTokens: ["res", "wagyu", "tuetano", "carne roja"],
    defaultSub: "* pescado",
    matchTest: (n) => /\b(res|carne roja|wagyu|tuetano|ternera|beef|red meat)\b/.test(n),
  },
  {
    canonicalId: "lacteos",
    familyOrder: 30,
    label: "Sin L\u00e1cteos / Queso",
    triggers: ["no queso", "sin lacteos", "lacteos", "lacteo", "lactosa", "queso", "leche", "crema", "mantequilla", "dairy", "dairy free", "lactose", "lactose free", "no cheese", "cheese", "milk"],
    generalRule: "Omitir o sustituir queso, leche, crema y mantequilla",
    allergenTokens: ["lacteos", "queso", "leche", "crema", "mantequilla"],
    defaultSub: "* sin l\u00e1cteos",
    matchTest: (n) => /\b(queso|lacteos?|lactosa|leche|crema|mantequilla|dairy|lactose|cheese|milk|butter)\b/.test(n),
  },
  {
    canonicalId: "gluten",
    familyOrder: 31,
    label: "Sin Gluten / Cel\u00edaco",
    triggers: ["no gluten", "sin gluten", "gluten", "gluten free", "celiaco", "celiaca", "celiac", "trigo", "harina", "wheat"],
    generalRule: "Omitir pan, croutones, harina de trigo y masas con gluten",
    allergenTokens: ["gluten", "trigo", "pan"],
    defaultSub: "* sin gluten",
    matchTest: (n) => /\b(gluten|celiac[oa]?|trigo|harina|wheat)\b/.test(n),
  },
  {
    canonicalId: "huevo",
    familyOrder: 32,
    label: "Sin Huevo",
    triggers: ["sin huevo", "no huevo", "huevo", "huevos", "egg", "eggs", "egg free", "no egg"],
    generalRule: "Evitar huevo, yema, merengue y emulsiones con huevo",
    allergenTokens: ["huevo"],
    defaultSub: "* sin huevo",
    matchTest: (n) => /\b(huevos?|eggs?)\b/.test(n),
  },
  {
    canonicalId: "frutos_secos",
    familyOrder: 40,
    label: "Sin Frutos Secos / Nueces",
    triggers: ["frutos secos", "nueces", "nuez", "almendra", "almendras", "avellana", "pistache", "pinon", "tree nuts", "nuts", "nut free", "nut allergy", "walnut", "pecan", "almond", "hazelnut", "pistachio"],
    generalRule: "Retirar nuez, almendra, pistache, avellana y pralin\u00e9s",
    allergenTokens: ["frutos secos", "nueces", "nuez", "almendra", "pistache"],
    defaultSub: "* sin frutos secos",
    matchTest: (n) => /\b(frutos? secos?|nueces?|nuez|almendras?|avellanas?|pistaches?|tree nuts?|nuts?|walnuts?|pecans?|almonds?|hazelnuts?|pistachios?)\b/.test(n),
  },
  {
    canonicalId: "cacahuate",
    familyOrder: 41,
    label: "Sin Cacahuate",
    triggers: ["cacahuate", "cacahuates", "mani", "peanut", "peanuts", "peanut free", "peanut allergy"],
    generalRule: "Evitar cacahuate/man\u00ed y trazas en moles o salsas",
    allergenTokens: ["cacahuate", "mani"],
    defaultSub: "* sin cacahuate",
    matchTest: (n) => /\b(cacahuates?|mani|peanuts?)\b/.test(n),
  },
  {
    canonicalId: "soya",
    familyOrder: 42,
    label: "Sin Soya",
    triggers: ["sin soya", "soya", "soja", "salsa de soya", "ponzu", "soy", "soy free"],
    generalRule: "Omitir salsa de soya, ponzu con soya y lecitina de soya",
    allergenTokens: ["soya", "ponzu"],
    defaultSub: "* sin soya",
    matchTest: (n) => /\b(soya|soja|soy)\b/.test(n),
  },
  {
    canonicalId: "cebolla",
    familyOrder: 50,
    label: "Sin Cebolla Cruda",
    triggers: ["no cebolla cruda", "sin cebolla", "cebolla cruda", "cebolla", "cebollin", "chalota", "onion", "onions", "no onion", "raw onion"],
    generalRule: "Retirar cebolla cruda, encurtida y ceboll\u00edn fresco",
    allergenTokens: ["cebolla"],
    defaultSub: "* sin cebolla",
    matchTest: (n) => /\b(cebollas?|cebollin|chalota|onions?)\b/.test(n),
  },
  {
    canonicalId: "ajo",
    familyOrder: 51,
    label: "Sin Ajo",
    triggers: ["sin ajo", "no ajo", "ajo", "garlic", "no garlic", "garlic free"],
    generalRule: "Omitir ajo crudo, confitado o en emulsiones",
    allergenTokens: ["ajo"],
    defaultSub: "* sin ajo",
    matchTest: (n) => /\b(ajos?|garlic)\b/.test(n),
  },
  {
    canonicalId: "hongos",
    familyOrder: 52,
    label: "Sin Hongos / Trufa",
    triggers: ["champinones", "champinon", "hongos", "hongo", "setas", "trufa", "trufa negra", "mushrooms", "mushroom", "truffle", "fungi"],
    generalRule: "Omitir hongos, champi\u00f1ones, setas y trufa",
    allergenTokens: ["hongos", "champinones", "trufa"],
    defaultSub: "* sin hongos / sin trufa",
    matchTest: (n) => /\b(champinon(?:es)?|hongos?|setas?|trufas?|mushrooms?|truffles?|fungi)\b/.test(n),
  },
  {
    canonicalId: "aguacate",
    familyOrder: 53,
    label: "Sin Aguacate",
    triggers: ["sin aguacate", "no aguacate", "aguacate", "avocado", "no avocado"],
    generalRule: "Retirar aguacate, mousse o cremoso de aguacate",
    allergenTokens: ["aguacate"],
    defaultSub: "* sin aguacate",
    matchTest: (n) => /\b(aguacates?|avocados?)\b/.test(n),
  },
  {
    canonicalId: "picante",
    familyOrder: 54,
    label: "Sin Picante / Chile",
    triggers: ["sin picante", "no picante", "picante", "sin chile", "chile", "spicy", "no spicy", "chili"],
    generalRule: "Moderar o retirar chiles, aguachiles picantes y salsas bravas",
    allergenTokens: ["chile", "picante", "aguachile"],
    defaultSub: "* sin picante",
    matchTest: (n) => /\b(picantes?|chiles?|spicy|chili)\b/.test(n),
  },
  {
    canonicalId: "miel",
    familyOrder: 60,
    label: "Sin Miel",
    triggers: ["miel de abeja", "sin miel", "no miel", "miel", "polen", "honey", "no honey"],
    generalRule: "Retirar miel de abeja y polen",
    allergenTokens: ["miel", "polen"],
    defaultSub: "* sin miel",
    matchTest: (n) => /\b(miel|honey)\b/.test(n),
  },
  {
    canonicalId: "citricos",
    familyOrder: 61,
    label: "Sin C\u00edtricos",
    triggers: ["sin citricos", "citricos", "citrico", "naranja", "limon", "mandarina", "toronja", "citrus", "orange", "lemon", "lime", "grapefruit"],
    generalRule: "Omitir jugos, ralladuras y segmentos c\u00edtricos",
    allergenTokens: ["citricos", "limon", "naranja", "mandarina", "oxkutzcab"],
    defaultSub: "* sin c\u00edtricos",
    matchTest: (n) => /\b(citricos?|naranja|limon|mandarina|toronja|citrus|orange|lemon|lime|grapefruit)\b/.test(n),
  },
  {
    canonicalId: "alcohol",
    familyOrder: 70,
    label: "Sin Alcohol",
    triggers: ["no alcohol", "sin alcohol", "alcohol", "alcohol free", "embarazada", "pregnant", "cero alcohol", "sin licor"],
    generalRule: "Servir versi\u00f3n 0% alcohol en bienvenida y postres envinados",
    allergenTokens: ["alcohol", "mezcal", "borracho", "vino", "licor"],
    defaultSub: "* sin alcohol",
    matchTest: (n) => /\b(alcohol|embarazada|pregnant|mezcal|licor)\b/.test(n),
  },
  {
    canonicalId: "vegetariano",
    familyOrder: 71,
    label: "Vegetariano",
    triggers: ["vegetariano", "vegetariana", "vegetarian"],
    generalRule: "Sustituir toda prote\u00edna animal y marina por versi\u00f3n vegetal",
    allergenTokens: ["cerdo", "castacan", "res", "wagyu", "tuetano", "pato", "aves", "foie", "camaron", "acocil", "centolla", "pescado", "pulpo", "ostion", "almeja", "dashi"],
    defaultSub: "* vegetal",
    matchTest: (n) => /\b(vegetarian[oa]?)\b/.test(n),
  },
  {
    canonicalId: "vegano",
    familyOrder: 72,
    label: "Vegano",
    triggers: ["vegano", "vegana", "vegan", "plant based"],
    generalRule: "100% vegetal: sin prote\u00edna animal, mariscos, l\u00e1cteos, huevo ni miel",
    allergenTokens: ["cerdo", "castacan", "res", "wagyu", "tuetano", "pato", "aves", "foie", "camaron", "acocil", "centolla", "pescado", "pulpo", "ostion", "almeja", "lacteos", "queso", "huevo", "miel"],
    defaultSub: "* vegano",
    matchTest: (n) => /\b(vegan[oa]?|plant\s+based)\b/.test(n),
  },
];

export function findCanonicalBlueprint(rawText: string): CanonicalBlueprint | null {
  const norm = normalizeText(
    rawText
      .replace(/[()[\]]/g, " ")
      .replace(
        /\s*,\s*((?:pero\s+)?(?:s[i\u00ed]\s+[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1]+|[a-z]+\s+ok\b))/gi,
        " $1"
      )
  );
  if (!norm) return null;
  return CANONICAL_BLUEPRINTS.find((b) => b.matchTest(norm)) ?? null;
}

export function splitSafeTriggerPills(rawKeyword: string): string[] {
  if (!rawKeyword.trim()) return [];
  const joined = rawKeyword.replace(
    /\s*,\s*((?:pero\s+)?(?:s[i\u00ed]\s+[a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1]+|[a-z]+\s+ok\b))/gi,
    " $1"
  );
  return joined
    .split(/[,;|]+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0 && !/^(si\s+|pero\s+si\s+)/i.test(s));
}

export function inferMenuAllergensDeterministic(dish: MenuItem): string[] {
  const existing = (dish.alergenos ?? "")
    .split(/[,;/]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const tags = new Set<string>(existing);
  const text = normalizeText(`${dish.platillo} ${dish.descripcion ?? ""}`);

  const rules: Array<[RegExp, string[]]> = [
    [/\b(acocil|centolla|langosta|jaiba|cangrejo)\b/, ["crustaceos", "mariscos"]],
    [/\b(camaron)\b/, ["camaron", "crustaceos", "mariscos"]],
    [/\b(guacamaya)\b/, ["cerdo", "castacan", "crustaceos", "cebolla"]],
    [/\b(ostion|almeja|mejillon|concha)\b/, ["moluscos", "conchas", "mariscos"]],
    [/\b(pulpo|calamar)\b/, ["pulpo", "moluscos", "mariscos"]],
    [/\b(pescado|minilla|ceviche|sikil)\b/, ["pescado"]],
    [/\b(dashi)\b/, ["pescado"]],
    [/\b(ponzu)\b/, ["soya", "citricos"]],
    [/\b(aguachile|ceviche)\b/, ["citricos", "cebolla", "picante"]],
    [/\b(cerdo|castacan|chicharron|cochinita)\b/, ["cerdo"]],
    [/\b(wagyu|tuetano|res)\b/, ["res"]],
    [/\b(pato|foie|pollo)\b/, ["aves"]],
    [/\b(mole)\b/, ["frutos secos", "chile", "ajonjoli"]],
    [/\b(queso|caesar|cesar)\b/, ["lacteos", "queso"]],
    [/\b(caesar|cesar)\b/, ["gluten", "pescado", "huevo"]],
    [/\b(nuez|almendra|pistache|avellana|praline)\b/, ["frutos secos", "nueces"]],
    [/\b(cacahuate|mani)\b/, ["cacahuate"]],
    [/\b(pan|borracho|bunuelo|marquesita|taco|crouton)\b/, ["gluten"]],
    [/\b(borracho|mezcal)\b/, ["alcohol"]],
    [/\b(marquesita|bunuelo)\b/, ["lacteos", "huevo"]],
    [/\b(hongo|champinon|seta|trufa)\b/, ["hongos", "trufa"]],
    [/\b(miel|polen)\b/, ["miel"]],
    [/\b(citricos?|oxkutzcab|mandarina|limon|naranja)\b/, ["citricos"]],
    [/\b(platano)\b/, ["platano"]],
    [/\b(cacao|chocolate|bombones)\b/, ["chocolate", "lacteos"]],
    [/\b(tonka)\b/, ["tonka"]],
    [/\b(aguacate)\b/, ["aguacate"]],
  ];

  for (const [rx, list] of rules) {
    if (rx.test(text)) {
      for (const item of list) tags.add(item);
    }
  }
  return [...tags];
}

export interface WorkingStructuredTemplate {
  id: string;
  canonicalKey: string;
  familyOrder: number;
  label: string;
  triggers: string[];
  generalRule: string;
  perCourse: Record<string, string>;
  hadUserCourses: boolean;
  activo: boolean;
  blueprint: CanonicalBlueprint | null;
}

export function prepareWorkingAllergyCatalog(
  incomingTemplates: AllergyTemplate[],
  incomingMenu: MenuItem[]
): {
  activeMenu: MenuItem[];
  enrichedMenuMap: Map<string, string[]>;
  grouped: Map<string, WorkingStructuredTemplate>;
  mergedDuplicatesCount: number;
} {
  const activeMenu = [...incomingMenu]
    .filter((m) => m.activo !== false && m.platillo?.trim())
    .sort((a, b) => Number(a.orden) - Number(b.orden));

  const enrichedMenuMap = new Map<string, string[]>();
  for (const dish of activeMenu) {
    enrichedMenuMap.set(dish.id, inferMenuAllergensDeterministic(dish));
  }

  const grouped = new Map<string, WorkingStructuredTemplate>();
  let mergedDuplicatesCount = 0;

  for (const rawTpl of incomingTemplates) {
    const firstPart = splitSafeTriggerPills(rawTpl.keyword)[0] ?? "";
    const primaryProbe = (rawTpl.alergia_limpia || firstPart || rawTpl.keyword || "").trim();
    if (!primaryProbe) continue;

    const bp =
      findCanonicalBlueprint(primaryProbe) ??
      findCanonicalBlueprint(`${rawTpl.alergia_limpia ?? ""} ${firstPart}`);
    const normProbe = normalizeText(primaryProbe.replace(/[()[\]]/g, " "));
    const groupKey = bp ? bp.canonicalId : `custom_${normProbe}`;

    const cleanedCourseMap: Record<string, string> = {};
    for (const [dishId, val] of Object.entries(
      rawTpl.sustituciones_por_tiempo ?? {}
    )) {
      const cleanVal = cleanTemplateSubstitutionValue(val);
      if (cleanVal) cleanedCourseMap[dishId] = cleanVal;
    }

    const incomingTriggers = extractAllergyTriggers(
      rawTpl.keyword,
      rawTpl.alergia_limpia
    );

    const existing = grouped.get(groupKey);
    if (existing) {
      mergedDuplicatesCount += 1;
      for (const tr of incomingTriggers) {
        if (!existing.triggers.includes(tr)) existing.triggers.push(tr);
      }
      for (const [dId, rep] of Object.entries(cleanedCourseMap)) {
        if (!existing.perCourse[dId]) {
          existing.perCourse[dId] = rep;
        }
      }
      if (Object.keys(cleanedCourseMap).length > 0) {
        existing.hadUserCourses = true;
      }
      if (!existing.generalRule && rawTpl.sustitucion_sugerida?.trim()) {
        existing.generalRule = rawTpl.sustitucion_sugerida.trim();
      }
    } else {
      const baseTriggers = [...(bp?.triggers ?? [])];
      for (const tr of incomingTriggers) {
        if (!baseTriggers.includes(tr)) baseTriggers.push(tr);
      }
      const prettyCustomTitle = primaryProbe
        ? primaryProbe.charAt(0).toUpperCase() + primaryProbe.slice(1)
        : "Alergia";

      grouped.set(groupKey, {
        id: ensureValidUuid(rawTpl.id),
        canonicalKey: groupKey,
        familyOrder: bp?.familyOrder ?? 65,
        label: bp?.label ?? prettyCustomTitle,
        triggers: baseTriggers,
        generalRule:
          rawTpl.sustitucion_sugerida?.trim() ||
          bp?.generalRule ||
          `Omitir o sustituir ${prettyCustomTitle.toLowerCase()} en tiempos afectados`,
        perCourse: cleanedCourseMap,
        hadUserCourses: Object.keys(cleanedCourseMap).length > 0,
        activo: rawTpl.activo !== false,
        blueprint: bp,
      });
    }
  }

  // Rellenar tiempos solo en plantillas nuevas/vacias (respetando al 100% los platillos ya editados por el chef)
  for (const wt of grouped.values()) {
    if (wt.hadUserCourses) continue;

    const matchingBuiltin = DEFAULT_ALLERGY_TEMPLATES.find((def) => {
      const defNorm = normalizeText(def.keyword.replace(/\s*,\s*/g, " "));
      return wt.triggers.includes(defNorm);
    });
    if (matchingBuiltin) {
      for (const [dishName, rep] of Object.entries(matchingBuiltin.cambios)) {
        const matchedDish = activeMenu.find(
          (m) => normalizeDishKey(m.platillo) === normalizeDishKey(dishName)
        );
        if (matchedDish && !wt.perCourse[matchedDish.id]) {
          wt.perCourse[matchedDish.id] = withAsteriskPrefix(rep);
        }
      }
    }

    const tokensToCheck = wt.blueprint?.allergenTokens ?? wt.triggers;
    const defaultReplacement =
      wt.blueprint?.defaultSub ??
      `* sin ${wt.label.replace(/^sin\s+|^no\s+/i, "").toLowerCase()}`;

    for (const dish of activeMenu) {
      if (wt.perCourse[dish.id]) continue;
      const dishAllergens = enrichedMenuMap.get(dish.id) ?? [];
      const dishNorm = normalizeText(`${dish.platillo} ${dishAllergens.join(" ")}`);
      const hitsDish = tokensToCheck.some((tok) => {
        const tNorm = normalizeText(tok);
        return (
          tNorm.length >= 3 &&
          new RegExp(
            `(?:^|\\s)${tNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`
          ).test(dishNorm)
        );
      });
      if (hitsDish) {
        wt.perCourse[dish.id] = defaultReplacement;
      }
    }
  }

  return { activeMenu, enrichedMenuMap, grouped, mergedDuplicatesCount };
}

export function finalizeWorkingAllergyCatalog(
  grouped: Map<string, WorkingStructuredTemplate>,
  enrichedMenuMap: Map<string, string[]>,
  mergedDuplicatesCount: number,
  usedAi: boolean
) {
  const orderedList = [...grouped.values()].sort(
    (a, b) => a.familyOrder - b.familyOrder || a.label.localeCompare(b.label, "es")
  );

  let totalTriggers = 0;
  let totalCourseRules = 0;

  const templates: AllergyTemplate[] = orderedList.map((wt) => {
    const uniqueTriggers = [...new Set(wt.triggers)]
      .filter((tr) => !/^(si\s+|pero\s+si\s+)/i.test(tr))
      .slice(0, 14);
    totalTriggers += uniqueTriggers.length;
    totalCourseRules += Object.keys(wt.perCourse).length;

    return {
      id: wt.id,
      keyword: uniqueTriggers.join(", ") || normalizeText(wt.label),
      alergia_limpia: wt.label,
      sustitucion_sugerida: wt.generalRule,
      sustituciones_por_tiempo: wt.perCourse,
      activo: wt.activo,
    };
  });

  const menu_allergens_by_id: Record<string, string> = {};
  for (const [dishId, list] of enrichedMenuMap.entries()) {
    if (list.length > 0) {
      menu_allergens_by_id[dishId] = list.join(", ");
    }
  }

  return {
    templates,
    menu_allergens_by_id,
    stats: {
      templates_count: templates.length,
      merged_duplicates: mergedDuplicatesCount,
      total_triggers: totalTriggers,
      total_course_rules: totalCourseRules,
      used_ai: usedAi,
    },
  };
}