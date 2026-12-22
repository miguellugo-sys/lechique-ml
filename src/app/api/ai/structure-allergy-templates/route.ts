import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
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
import { generateWithFallback } from "@/lib/geminiClient";
import type { AllergyTemplate, MenuItem } from "@/types/ops";

export const maxDuration = 60;

interface CanonicalBlueprint {
  canonicalId: string;
  familyOrder: number;
  label: string;
  triggers: string[];
  generalRule: string;
  allergenTokens: string[];
  defaultSub: string;
  matchTest: (norm: string) => boolean;
}

const CANONICAL_BLUEPRINTS: CanonicalBlueprint[] = [
  {
    canonicalId: "camaron",
    familyOrder: 10,
    label: "Sin Camar\u00f3n",
    triggers: [
      "camaron",
      "camarones",
      "shrimp",
      "shrimps",
      "prawn",
      "prawns",
      "acocil",
      "gambas",
    ],
    generalRule: "Retirar acocil/camar\u00f3n o sustituir prote\u00edna por pescado blanco",
    allergenTokens: ["camaron", "acocil"],
    defaultSub: "* sin camar\u00f3n",
    matchTest: (n) => /\b(camaron(?:es)?|shrimps?|prawns?|acocil)\b/.test(n),
  },
  {
    canonicalId: "crustaceos_si_pescado",
    familyOrder: 11,
    label: "Sin Crust\u00e1ceos (s\u00ed pescado)",
    triggers: [
      "no crustaceos si pescado",
      "crustaceos si pescado",
      "sin mariscos si pescado",
      "no shellfish fish ok",
    ],
    generalRule: "Retirar crust\u00e1ceos/acocil/centolla y sustituir por pescado",
    allergenTokens: ["crustaceos", "acocil", "centolla", "camaron"],
    defaultSub: "* pescado",
    matchTest: (n) =>
      /\b(si\s+pescado|fish\s+ok)\b/.test(n) &&
      /\b(crustaceo|crustaceos|crustaseos|shellfish|mariscos?)\b/.test(n),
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
      !/\b(si\s+pescado|fish\s+ok)\b/.test(n) &&
      /\b(crustaceos?|crustaseos?|crustaceans?|langosta|lobster|cangrejo|crab|jaiba|centolla)\b/.test(
        n
      ),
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
      /\b(ostras?|conchas?|ostion(?:es)?|almejas?|mejillon(?:es)?|moluscos?|bivalvos?|oysters?|clams?|mussels?|scallops?)\b/.test(
        n
      ),
  },
  {
    canonicalId: "pulpo",
    familyOrder: 14,
    label: "Sin Pulpo",
    triggers: ["no pulpo", "pulpo", "calamar", "octopus", "squid", "calamari"],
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
    generalRule: "Sustituir pescado y fondos de pescado por opci\u00f3n vegetal",
    allergenTokens: ["pescado", "anchoa", "dashi"],
    defaultSub: "* vegetal",
    matchTest: (n) =>
      !/\b(si\s+pescado|fish\s+ok)\b/.test(n) && /\b(pescado|fish)\b/.test(n),
  },
  {
    canonicalId: "nada_de_mar",
    familyOrder: 16,
    label: "Nada de Mar",
    triggers: [
      "nada de mar",
      "nada del mar",
      "mariscos",
      "marisco",
      "seafood",
      "no seafood",
      "shellfish",
    ],
    generalRule: "Cero pescados, crust\u00e1ceos ni moluscos; cambiar a versi\u00f3n vegetal o tierra",
    allergenTokens: [
      "mar",
      "mariscos",
      "camaron",
      "acocil",
      "centolla",
      "crustaceos",
      "pescado",
      "pulpo",
      "ostion",
      "almeja",
    ],
    defaultSub: "* vegetal",
    matchTest: (n) =>
      !/\b(si\s+pescado|fish\s+ok)\b/.test(n) &&
      /\b(nada de mar|nada del mar|mariscos?|seafood|shellfish)\b/.test(n),
  },
  {
    canonicalId: "cerdo",
    familyOrder: 20,
    label: "Sin Cerdo",
    triggers: [
      "no cerdo",
      "sin cerdo",
      "cerdo",
      "puerco",
      "cochino",
      "tocino",
      "jamon",
      "castacan",
      "pork",
      "no pork",
      "pork free",
      "bacon",
    ],
    generalRule: "Retirar cerdo, castac\u00e1n, tocino y manteca de cerdo",
    allergenTokens: ["cerdo", "castacan", "tocino"],
    defaultSub: "* sin cerdo",
    matchTest: (n) =>
      /\b(cerdo|puerco|cochino|tocino|jamon|castacan|pork|bacon)\b/.test(n),
  },
  {
    canonicalId: "res",
    familyOrder: 21,
    label: "Sin Res",
    triggers: [
      "no res",
      "sin res",
      "res",
      "carne roja",
      "wagyu",
      "tuetano",
      "ternera",
      "beef",
      "no beef",
      "red meat",
    ],
    generalRule: "Sustituir res, wagyu y tu\u00e9tano por pescado o ave",
    allergenTokens: ["res", "wagyu", "tuetano", "carne roja"],
    defaultSub: "* pescado",
    matchTest: (n) =>
      /\b(res|carne roja|wagyu|tuetano|ternera|beef|red meat)\b/.test(n),
  },
  {
    canonicalId: "lacteos",
    familyOrder: 30,
    label: "Sin L\u00e1cteos / Queso",
    triggers: [
      "no queso",
      "sin lacteos",
      "lacteos",
      "lacteo",
      "lactosa",
      "queso",
      "leche",
      "crema",
      "mantequilla",
      "dairy",
      "dairy free",
      "lactose",
      "lactose free",
      "no cheese",
      "cheese",
      "milk",
    ],
    generalRule: "Omitir o sustituir queso, leche, crema y mantequilla",
    allergenTokens: ["lacteos", "queso", "leche", "crema", "mantequilla"],
    defaultSub: "* sin l\u00e1cteos",
    matchTest: (n) =>
      /\b(queso|lacteos?|lactosa|leche|crema|mantequilla|dairy|lactose|cheese|milk|butter)\b/.test(
        n
      ),
  },
  {
    canonicalId: "gluten",
    familyOrder: 31,
    label: "Sin Gluten / Cel\u00edaco",
    triggers: [
      "no gluten",
      "sin gluten",
      "gluten",
      "gluten free",
      "celiaco",
      "celiaca",
      "celiac",
      "trigo",
      "harina",
      "wheat",
    ],
    generalRule: "Omitir pan, croutones, harina de trigo y masas con gluten",
    allergenTokens: ["gluten", "trigo", "pan"],
    defaultSub: "* sin gluten",
    matchTest: (n) =>
      /\b(gluten|celiac[oa]?|trigo|harina|wheat)\b/.test(n),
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
    triggers: [
      "frutos secos",
      "nueces",
      "nuez",
      "almendra",
      "almendras",
      "avellana",
      "pistache",
      "pinon",
      "tree nuts",
      "nuts",
      "nut free",
      "nut allergy",
      "walnut",
      "pecan",
      "almond",
      "hazelnut",
      "pistachio",
    ],
    generalRule: "Retirar nuez, almendra, pistache, avellana y pralin\u00e9s",
    allergenTokens: ["frutos secos", "nueces", "nuez", "almendra", "pistache"],
    defaultSub: "* sin frutos secos",
    matchTest: (n) =>
      /\b(frutos? secos?|nueces?|nuez|almendras?|avellanas?|pistaches?|tree nuts?|nuts?|walnuts?|pecans?|almonds?|hazelnuts?|pistachios?)\b/.test(
        n
      ),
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
    triggers: [
      "no cebolla cruda",
      "sin cebolla",
      "cebolla cruda",
      "cebolla",
      "cebollin",
      "chalota",
      "onion",
      "onions",
      "no onion",
      "raw onion",
    ],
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
    triggers: [
      "champinones",
      "champinon",
      "hongos",
      "hongo",
      "setas",
      "trufa",
      "trufa negra",
      "mushrooms",
      "mushroom",
      "truffle",
      "fungi",
    ],
    generalRule: "Omitir hongos, champi\u00f1ones, setas y aceite/l\u00e1minas de trufa",
    allergenTokens: ["hongos", "champinones", "trufa"],
    defaultSub: "* sin hongos / sin trufa",
    matchTest: (n) =>
      /\b(champinon(?:es)?|hongos?|setas?|trufas?|mushrooms?|truffles?|fungi)\b/.test(
        n
      ),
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
    triggers: [
      "sin citricos",
      "citricos",
      "citrico",
      "naranja",
      "limon",
      "mandarina",
      "toronja",
      "citrus",
      "orange",
      "lemon",
      "lime",
      "grapefruit",
    ],
    generalRule: "Omitir jugos, ralladuras y segmentos c\u00edtricos",
    allergenTokens: ["citricos", "limon", "naranja", "mandarina", "oxkutzcab"],
    defaultSub: "* sin c\u00edtricos",
    matchTest: (n) =>
      /\b(citricos?|naranja|limon|mandarina|toronja|citrus|orange|lemon|lime|grapefruit)\b/.test(
        n
      ),
  },
  {
    canonicalId: "alcohol",
    familyOrder: 70,
    label: "Sin Alcohol",
    triggers: [
      "no alcohol",
      "sin alcohol",
      "alcohol",
      "alcohol free",
      "embarazada",
      "pregnant",
      "cero alcohol",
      "sin licor",
    ],
    generalRule: "Servir versi\u00f3n 0% alcohol en bebidas de bienvenida y postres envinados",
    allergenTokens: ["alcohol", "mezcal", "borracho", "vino", "licor"],
    defaultSub: "* sin alcohol",
    matchTest: (n) =>
      /\b(alcohol|embarazada|pregnant|mezcal|licor)\b/.test(n),
  },
  {
    canonicalId: "vegetariano",
    familyOrder: 71,
    label: "Vegetariano",
    triggers: ["vegetariano", "vegetariana", "vegetarian"],
    generalRule: "Sustituir toda prote\u00edna animal y marina por versi\u00f3n vegetal",
    allergenTokens: [
      "cerdo",
      "castacan",
      "res",
      "wagyu",
      "tuetano",
      "pato",
      "aves",
      "foie",
      "camaron",
      "acocil",
      "centolla",
      "pescado",
      "pulpo",
      "ostion",
      "almeja",
      "dashi",
    ],
    defaultSub: "* vegetal",
    matchTest: (n) => /\b(vegetarian[oa]?)\b/.test(n),
  },
  {
    canonicalId: "vegano",
    familyOrder: 72,
    label: "Vegano",
    triggers: ["vegano", "vegana", "vegan", "plant based"],
    generalRule: "100% vegetal: sin prote\u00edna animal, mariscos, l\u00e1cteos, huevo ni miel",
    allergenTokens: [
      "cerdo",
      "castacan",
      "res",
      "wagyu",
      "tuetano",
      "pato",
      "aves",
      "foie",
      "camaron",
      "acocil",
      "centolla",
      "pescado",
      "pulpo",
      "ostion",
      "almeja",
      "lacteos",
      "queso",
      "huevo",
      "miel",
    ],
    defaultSub: "* vegano",
    matchTest: (n) => /\b(vegan[oa]?|plant\s+based)\b/.test(n),
  },
];

function inferMenuAllergensDeterministic(dish: MenuItem): string[] {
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

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      templates?: AllergyTemplate[];
      menuItems?: MenuItem[];
    };

    const incomingTemplates = Array.isArray(body.templates) ? body.templates : [];
    const incomingMenu = Array.isArray(body.menuItems) ? body.menuItems : [];
    const activeMenu = [...incomingMenu]
      .filter((m) => m.activo !== false && m.platillo?.trim())
      .sort((a, b) => Number(a.orden) - Number(b.orden));

    // 1. Enriquecer alergenos de cada platillo del menu
    const enrichedMenuMap = new Map<string, string[]>();
    for (const dish of activeMenu) {
      enrichedMenuMap.set(dish.id, inferMenuAllergensDeterministic(dish));
    }

    // 2. Consolidar y deduplicar plantillas entrantes por familia canonica
    interface WorkingTemplate {
      id: string;
      canonicalKey: string;
      familyOrder: number;
      label: string;
      triggers: string[];
      generalRule: string;
      perCourse: Record<string, string>;
      activo: boolean;
      blueprint: CanonicalBlueprint | null;
    }

    const grouped = new Map<string, WorkingTemplate>();
    let mergedDuplicatesCount = 0;

    for (const rawTpl of incomingTemplates) {
      const rawText = `${rawTpl.alergia_limpia ?? ""} ${rawTpl.keyword ?? ""}`.trim();
      if (!rawText) continue;
      const norm = normalizeText(rawText);

      const bp = CANONICAL_BLUEPRINTS.find((b) => b.matchTest(norm)) ?? null;
      const groupKey = bp ? bp.canonicalId : `custom_${norm.split(",")[0].trim()}`;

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
        if (!existing.generalRule && rawTpl.sustitucion_sugerida?.trim()) {
          existing.generalRule = rawTpl.sustitucion_sugerida.trim();
        }
      } else {
        const baseTriggers = [...(bp?.triggers ?? [])];
        for (const tr of incomingTriggers) {
          if (!baseTriggers.includes(tr)) baseTriggers.push(tr);
        }
        const rawCleanTitle = (rawTpl.alergia_limpia || rawTpl.keyword.split(",")[0] || "")
          .trim();
        const prettyCustomTitle = rawCleanTitle
          ? rawCleanTitle.charAt(0).toUpperCase() + rawCleanTitle.slice(1)
          : "Alergia";

        grouped.set(groupKey, {
          id: ensureValidUuid(rawTpl.id),
          canonicalKey: groupKey,
          familyOrder: bp?.familyOrder ?? 65,
          label: bp?.label ?? prettyCustomTitle,
          triggers: baseTriggers,
          generalRule:
            bp?.generalRule ||
            rawTpl.sustitucion_sugerida?.trim() ||
            `Omitir o sustituir ${prettyCustomTitle.toLowerCase()} en tiempos afectados`,
          perCourse: cleanedCourseMap,
          activo: rawTpl.activo !== false,
          blueprint: bp,
        });
      }
    }

    // 3. Rellenar sustituciones base deterministas (17 plantillas oficiales + cruce de alergenos del menu)
    for (const wt of grouped.values()) {
      // 3a. Cruzar contra DEFAULT_ALLERGY_TEMPLATES si coincide
      const matchingBuiltin = DEFAULT_ALLERGY_TEMPLATES.find((def) => {
        const defNorm = normalizeText(def.keyword);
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

      // 3b. Cruzar contra alergenos inferidos del menu activo para tiempos que falten
      const tokensToCheck = wt.blueprint?.allergenTokens ?? wt.triggers;
      const defaultReplacement =
        wt.blueprint?.defaultSub ??
        `* sin ${wt.label.replace(/^sin\s+/i, "").toLowerCase()}`;

      for (const dish of activeMenu) {
        if (wt.perCourse[dish.id]) continue;
        const dishAllergens = enrichedMenuMap.get(dish.id) ?? [];
        const dishNorm = normalizeText(
          `${dish.platillo} ${dishAllergens.join(" ")}`
        );
        const hitsDish = tokensToCheck.some((tok) => {
          const tNorm = normalizeText(tok);
          return (
            tNorm.length >= 3 &&
            new RegExp(`(?:^|\\s)${tNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s|$)`).test(
              dishNorm
            )
          );
        });
        if (hitsDish) {
          wt.perCourse[dish.id] = defaultReplacement;
        }
      }
    }

    // 4. Refinamiento inteligente con Gemini IA (especialmente util para alergias nuevas/personalizadas o platillos nuevos del menu)
    let usedAi = false;
    if (process.env.GEMINI_API_KEY && grouped.size > 0) {
      try {
        const menuContext = activeMenu
          .map(
            (m) =>
              `- ID="${m.id}" | #${m.orden} [${m.seccion}] ${m.platillo} (alergenos: ${(
                enrichedMenuMap.get(m.id) ?? []
              ).join(", ")})`
          )
          .join("\n");

        const templatesContext = [...grouped.values()]
          .map((wt) => {
            const currentChanges = Object.entries(wt.perCourse)
              .map(([dId, rep]) => {
                const dName =
                  activeMenu.find((m) => m.id === dId)?.platillo ?? dId;
                return `${dName}: ${rep}`;
              })
              .join("; ");
            return `- KEY="${wt.canonicalKey}" | ETIQUETA="${wt.label}" | TRIGGERS="${wt.triggers.join(
              ", "
            )}" | CAMBIOS_ACTUALES="${currentChanges}"`;
          })
          .join("\n");

        const prompt = `Eres el Chef Ejecutivo y Jefe de Pase de Le Chique (Gu\u00eda Michelin, Riviera Maya).
Analiza y estructura este cat\u00e1logo de plantillas de alergias contra el men\u00fa degustaci\u00f3n activo.

MEN\u00da ACTIVO (${activeMenu.length} TIEMPOS):
${menuContext}

PLANTILLAS A ESTRUCTURAR:
${templatesContext}

REGLAS OBLIGATORIAS:
1. Para cada KEY de PLANTILLAS A ESTRUCTURAR devuelve un objeto en "structured_templates" conservando su "canonical_key" exacto.
2. "label": nombre corto, limpio y elegante en espa\u00f1ol (ej. "Sin Camar\u00f3n", "Sin Aguacate", "Sin Ajo", "Sin L\u00e1cteos / Queso").
3. "triggers": arreglo de 6 a 12 palabras clave detectoras en min\u00fasculas sin acentos (incluyendo espa\u00f1ol, ingl\u00e9s, singular y plural como escribe OpenTable: ej. ["aguacate", "aguacates", "avocado", "avocados", "guacamole"]). PROHIBIDO incluir palabras de celebraciones o frases afirmativas sueltas como "si pescado".
4. "general_rule": regla culinaria breve (m\u00e1ximo 85 caracteres).
5. "family_order": entero para ordenar por familia (10-19 Mariscos/Mar, 20-29 Carnes, 30-39 L\u00e1cteos/Gluten/Huevo, 40-49 Nueces/Semillas/Soya, 50-59 Vegetales/Hongos/Arom\u00e1ticos, 60-69 Frutas/Miel/Otros, 70-79 Alcohol/Dietas).
6. "course_changes": arreglo de { "dish_id", "replacement" } para los tiempos del MEN\u00da ACTIVO afectados por esa alergia.
   - RESPETA los CAMBIOS_ACTUALES ya definidos por el chef, solo dales formato limpio de pase iniciando con "* " en min\u00fasculas concisas (ej. "* sin acocil", "* solo pulpo", "* pescado", "* vegetal", "* sin alcohol", "* sin queso").
   - Si alg\u00fan platillo del men\u00fa contiene claramente ese al\u00e9rgeno y faltaba en CAMBIOS_ACTUALES, agr\u00e9galo con la sustituci\u00f3n adecuada al estilo Le Chique.`;

        const aiRes = await generateWithFallback({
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
                      triggers: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      general_rule: { type: Type.STRING },
                      family_order: { type: Type.INTEGER },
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
                    required: [
                      "canonical_key",
                      "label",
                      "triggers",
                      "general_rule",
                      "family_order",
                      "course_changes",
                    ],
                  },
                },
              },
              required: ["structured_templates"],
            },
          },
        });

        const parsedAi = JSON.parse(aiRes.text || "{}") as {
          structured_templates?: Array<{
            canonical_key: string;
            label: string;
            triggers: string[];
            general_rule: string;
            family_order: number;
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
          if (item.general_rule?.trim()) {
            wt.generalRule = item.general_rule.trim();
          }
          if (
            !wt.blueprint &&
            Number.isFinite(item.family_order) &&
            item.family_order > 0
          ) {
            wt.familyOrder = item.family_order;
          }
          for (const tr of item.triggers ?? []) {
            for (const cleanTr of extractAllergyTriggers(tr)) {
              if (!wt.triggers.includes(cleanTr)) {
                wt.triggers.push(cleanTr);
              }
            }
          }
          for (const ch of item.course_changes ?? []) {
            if (!validDishIds.has(ch.dish_id)) continue;
            // Conservar prioridad a lo que ya tenia el chef; rellenar faltantes
            if (!wt.perCourse[ch.dish_id]) {
              const formatted = cleanTemplateSubstitutionValue(ch.replacement);
              if (formatted) wt.perCourse[ch.dish_id] = formatted;
            }
          }
        }
      } catch (aiErr) {
        console.warn(
          "[structure-allergy-templates] Usando motor determinista de respaldo:",
          aiErr
        );
      }
    }

    const orderedList = [...grouped.values()].sort(
      (a, b) =>
        a.familyOrder - b.familyOrder || a.label.localeCompare(b.label, "es")
    );

    let totalTriggers = 0;
    let totalCourseRules = 0;

    const finalTemplates: AllergyTemplate[] = orderedList.map((wt) => {
      const uniqueTriggers = [...new Set(wt.triggers)].slice(0, 14);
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

    const menuAllergensById: Record<string, string> = {};
    for (const [dishId, list] of enrichedMenuMap.entries()) {
      if (list.length > 0) {
        menuAllergensById[dishId] = list.join(", ");
      }
    }

    return NextResponse.json({
      templates: finalTemplates,
      menu_allergens_by_id: menuAllergensById,
      stats: {
        templates_count: finalTemplates.length,
        merged_duplicates: mergedDuplicatesCount,
        total_triggers: totalTriggers,
        total_course_rules: totalCourseRules,
        used_ai: usedAi,
      },
    });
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