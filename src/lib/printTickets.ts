import type { MenuItem, ShiftComanda } from "@/types/ops";
import {
  sanitizeAllergyList,
  sanitizeAllergyText,
  sanitizeCelebrationText,
} from "@/lib/allergyResolver";

const CELEBRATION_KEYWORD_RULES: Array<[RegExp, string]> = [
  [/\b(luna\s+de\s+miel|honeymoon|honey\s*moon)\b/i, "Luna de miel"],
  [/\b(cumpleanos|cumplea\u00f1os|cumple|birthday|b-?day|hbd)\b/i, "Cumplea\u00f1os"],
  [/\b(aniversario|anniversary)\b/i, "Aniversario"],
  [/\b(compromiso|pedida(?:\s+de\s+mano)?|engagement|proposal)\b/i, "Compromiso"],
  [/\b(graduacion|graduaci\u00f3n|graduation)\b/i, "Graduaci\u00f3n"],
  [/\b(babymoon|baby\s*moon|baby\s*shower)\b/i, "Babymoon"],
  [/\b(boda|bodas|wedding|matrimonio)\b/i, "Boda"],
  [/\b(jubilacion|jubilaci\u00f3n|retiro|retirement)\b/i, "Jubilaci\u00f3n"],
  [/\b(despedida)\b/i, "Despedida"],
];

export function extractTicketCelebrationKeywords(raw?: string | null): string {
  const clean = sanitizeCelebrationText(raw);
  if (!clean) return "";

  const normalized = clean
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\baniversario\s+de\s+bodas?\b/g, "aniversario")
    .replace(/\bwedding\s+anniversary\b/g, "anniversary");

  const matched: string[] = [];
  for (const [regex, label] of CELEBRATION_KEYWORD_RULES) {
    if (regex.test(normalized) && !matched.includes(label)) {
      matched.push(label);
    }
  }
  if (matched.length > 0) return matched.join(" / ");

  const fallbackTokens = clean
    .split(/\s*(?:\/|,|;|\||\n)\s*/)
    .map((s) => s.replace(/^[*+\-\u2022\u2013\u2014:.,\s]+|[*+\-\u2022\u2013\u2014:.,\s]+$/g, "").trim())
    .filter(Boolean)
    .filter(
      (s) =>
        !/\b(alerg\w*|consum\w*|cerdo|marisc\w*|camar[o\u00f3]n|gluten|lacte\w*|lactosa|nueces|pescado|res|alcohol|vegan\w*|vegetarian\w*|pax)\b/i.test(
          s
        )
    );

  const uniqueFallback: string[] = [];
  for (const tok of fallbackTokens) {
    const key = tok.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (
      key &&
      !uniqueFallback.some(
        (u) => u.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") === key
      )
    ) {
      uniqueFallback.push(tok);
    }
  }
  return uniqueFallback.slice(0, 2).join(" / ");
}

const ALLERGY_STOPWORDS = new Set([
  "un", "una", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho",
  "pax", "persona", "personas", "comensal", "comensales", "huesped", "huespedes", "mesa",
  "no", "sin", "nada", "cero", "consume", "consumen", "consumir", "come", "comen", "comer",
  "puede", "pueden", "toma", "toman", "tomar", "tiene", "tienen",
  "alergia", "alergias", "alergico", "alergica", "alergicos", "alergicas",
  "intolerante", "intolerancia", "restriccion", "restricciones", "dieta",
  "a", "al", "de", "del", "la", "el", "los", "las", "con", "por", "para", "que", "y", "e", "ni", "o",
]);

function stemAllergyWord(word: string): string {
  let w = word
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
  if (!w) return "";
  if (w === "crustaseos" || w === "crustaseo") w = "crustaceo";
  if (w === "nueces") return "nuez";
  if (w.endsWith("ones") && w.length > 5) return w.slice(0, -2);
  if (w.endsWith("s") && w.length > 3 && !w.endsWith("is")) return w.slice(0, -1);
  return w;
}

function getAllergyCoreWords(phrase: string): string[] {
  const words = phrase
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  const cores: string[] = [];
  for (const rawW of words) {
    if (/^\d+$/.test(rawW)) continue;
    if (ALLERGY_STOPWORDS.has(rawW)) continue;
    const stemmed = stemAllergyWord(rawW);
    if (!stemmed || ALLERGY_STOPWORDS.has(stemmed)) continue;
    if (!cores.includes(stemmed)) cores.push(stemmed);
  }
  if (cores.every((c) => c === "si")) return [];
  return cores;
}

export function extractTicketCleanAllergies(comanda: ShiftComanda): string[] {
  const rawList: string[] = [
    ...sanitizeAllergyList(comanda.alergias_limpias),
    ...(comanda.guest_profiles ?? [])
      .map((gp) => sanitizeAllergyText(gp.allergy))
      .filter(Boolean),
  ];

  const pieces: string[] = [];
  for (const entry of rawList) {
    const parts = entry.split(
      /\s*(?:\/\/|\/|;|\n|,(?!\s*(?:si|s\u00ed|pero|excepto|salvo)\b))\s*/i
    );
    for (const part of parts) {
      const sanitized = sanitizeAllergyText(part)
        .replace(/^[*+\-\u2022\u2013\u2014:.,\s]+|[*+\-\u2022\u2013\u2014:.,\s]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (sanitized) pieces.push(sanitized);
    }
  }

  const kept: Array<{ text: string; cores: string[]; hasQty: boolean }> = [];
  const isSubset = (sub: string[], sup: string[]) => sub.every((w) => sup.includes(w));

  for (const text of pieces) {
    const cores = getAllergyCoreWords(text);
    if (cores.length === 0) continue;

    const norm = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const hasQty =
      /^(?:\d+|un|una|dos|tres|cuatro|cinco|seis)\b/.test(norm) ||
      /\b(?:\d+|dos|tres|cuatro|cinco)\s*(?:pax|personas?|comensal(?:es)?)\b/.test(norm);

    let handled = false;
    for (let i = 0; i < kept.length; i += 1) {
      const ex = kept[i];
      const sameCores = cores.length === ex.cores.length && isSubset(cores, ex.cores);
      if (sameCores) {
        if (hasQty && !ex.hasQty) {
          kept[i] = { text, cores, hasQty };
        } else if (hasQty === ex.hasQty && text.length < ex.text.length) {
          kept[i] = { text, cores, hasQty };
        }
        handled = true;
        break;
      }
      if (isSubset(cores, ex.cores) && (!hasQty || ex.hasQty)) {
        handled = true;
        break;
      }
      if (isSubset(ex.cores, cores) && (!ex.hasQty || hasQty)) {
        kept[i] = { text, cores, hasQty };
        handled = true;
        break;
      }
    }
    if (!handled) kept.push({ text, cores, hasQty });
  }

  return kept.map((k) => k.text);
}
const TICKET_INFO_NOISE_REGEX =
  /\b(pms\b|lp\.?\s*aut\b|waiver\b|pendiente\s+waiver|waiver\s+ok|ok\s+waiver|ligas?\s+de\s+pago|excepci[o\u00f3]n\s+de\s+pago|confirmad[oa]\b|reservad[oa]\b|finalizada\b|sentad[oa]\b|sin\s+alergias|sin\s+restricciones|no\s+menciona[n]?|n\/?a\b|ningun[ao]?\b)\b/i;

export function extractTicketCleanInfo(comanda: ShiftComanda): string {
  const parts: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (raw?: string | null) => {
    const clean = String(raw ?? "").replace(/\s+/g, " ").trim();
    if (!clean) return;
    const norm = clean
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[:.\s-]+/g, " ")
      .trim();
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    parts.push(clean);
  };

  const cat = (comanda.categoria ?? "").trim();
  const catNorm = cat
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (cat && catNorm !== "HUESPED XCARET") {
    pushUnique(cat);
  }

  for (const tag of comanda.vip_tags ?? []) {
    if (tag && !TICKET_INFO_NOISE_REGEX.test(tag)) {
      pushUnique(tag);
    }
  }

  const hab = (comanda.habitacion ?? "").trim();
  if (hab && !/^extern/i.test(hab)) {
    pushUnique(/^hab\b/i.test(hab) ? hab : `Hab ${hab}`);
  }

  const bev = [comanda.bebida, comanda.barra]
    .map((v) => (v ?? "").trim())
    .filter(Boolean)
    .join(" + ");
  if (bev) pushUnique(bev);

  if (comanda.notas?.trim()) {
    const segs = comanda.notas.split(/[\u00b7|;\n]+|(?:\s+-\s+)/);
    for (const rawSeg of segs) {
      const s = rawSeg.trim();
      if (!s) continue;
      if (/^(celebraci[o\u00f3]n(?:es)?|celebran|celeb|alergias?|preferencias|restricciones|hab(?:itaci[o\u00f3]n)?|obs)\s*[:.]/i.test(s)) {
        continue;
      }
      if (TICKET_INFO_NOISE_REGEX.test(s)) continue;
      pushUnique(s);
    }
  }

  return parts.join(" \u00b7 ");
}

import { waitForPrintImages } from "@/lib/waitForPrintImages";
import {
  computeNormalizedColumnWidths,
  DEFAULT_BLOCK_ORDER,
  DEFAULT_META_FIELDS,
  DEFAULT_TICKET_LAYOUT,
  getPaperDimensionsMm,
  resolveFontStack,
  resolveGuestRightSlot,
  type TicketCustomBlock,
  type TicketLayoutConfig,
  type TicketMetaFieldConfig,
} from "@/lib/ticketLayoutConfig";

const SURNAME_PARTICLES = new Set([
  "de",
  "del",
  "la",
  "las",
  "los",
  "van",
  "von",
  "da",
  "di",
  "dos",
  "das",
  "mc",
  "mac",
  "san",
  "santa",
]);

const COMPOUND_GIVEN_PARTICLES = new Set([
  "del carmen",
  "de la luz",
  "del rosario",
  "del pilar",
  "del mar",
  "del socorro",
  "del refugio",
  "del consuelo",
  "del rocio",
  "de los angeles",
  "de jesus",
  "de guadalupe",
  "de lourdes",
  "de fatima",
]);

const MIDDLE_OR_SECOND_GIVEN_NAMES = new Set([
  "lynn",
  "ann",
  "anne",
  "marie",
  "lee",
  "leigh",
  "mae",
  "rose",
  "grace",
  "jane",
  "jean",
  "jo",
  "kay",
  "rae",
  "sue",
  "beth",
  "lou",
  "ellen",
  "elizabeth",
  "louise",
  "nicole",
  "michelle",
  "renee",
  "claire",
  "dawn",
  "faith",
  "hope",
  "joy",
  "james",
  "john",
  "michael",
  "robert",
  "william",
  "richard",
  "joseph",
  "thomas",
  "charles",
  "paul",
  "mark",
  "scott",
  "ray",
  "alan",
  "allen",
  "wayne",
  "dean",
  "dale",
  "roy",
  "earl",
  "gene",
  "glenn",
  "jay",
  "ross",
  "todd",
  "troy",
  "wade",
  "maria",
  "jose",
  "juan",
  "carlos",
  "luis",
  "miguel",
  "angel",
  "antonio",
  "francisco",
  "manuel",
  "pedro",
  "jesus",
  "guadalupe",
  "fernando",
  "eduardo",
  "alberto",
  "alejandro",
  "ricardo",
  "roberto",
  "daniel",
  "david",
  "jorge",
  "arturo",
  "sergio",
  "andres",
  "javier",
  "omar",
  "cesar",
  "oscar",
  "victor",
  "hugo",
  "ivan",
  "enrique",
  "gabriel",
  "rafael",
  "emilio",
  "pablo",
  "diego",
  "mateo",
  "sofia",
  "valentina",
  "camila",
  "lucia",
  "elena",
  "isabel",
  "carmen",
  "rosa",
  "laura",
  "ana",
  "paola",
  "andrea",
  "fernanda",
  "gabriela",
  "daniela",
  "alejandra",
  "mariana",
  "loreto",
]);

const KNOWN_HISPANIC_SURNAMES = new Set([
  "nieto",
  "avila",
  "andrade",
  "leal",
  "santiago",
  "dalma",
  "villatoro",
  "schultz",
  "lopez",
  "perez",
  "morales",
  "garcia",
  "sanchez",
  "cruz",
  "ramirez",
  "gonzalez",
  "rodriguez",
  "martinez",
  "hernandez",
  "gomez",
  "fernandez",
  "jimenez",
  "diaz",
  "alvarez",
  "gutierrez",
  "vazquez",
  "velazquez",
  "dominguez",
  "juarez",
  "suarez",
  "chavez",
  "nunez",
  "ibanez",
  "benitez",
  "cortez",
  "ortiz",
  "ruiz",
  "munoz",
  "docampo",
  "palacios",
  "mercado",
  "calderon",
  "castillo",
  "mendoza",
  "romero",
  "herrera",
  "medina",
  "castro",
  "vargas",
  "guzman",
  "velasco",
  "rojas",
  "contreras",
  "flores",
  "rivera",
  "reyes",
  "torres",
  "ramos",
  "ostos",
  "navarro",
  "campos",
  "vega",
  "fuentes",
  "silva",
  "delgado",
  "ortega",
  "rubio",
  "mora",
  "molina",
  "cabrera",
  "leon",
  "marquez",
  "pena",
  "lara",
  "cervantes",
  "acosta",
  "miranda",
  "montes",
  "cardenas",
  "valdez",
  "espinosa",
  "espinoza",
  "padilla",
  "zamora",
  "ochoa",
  "bautista",
  "salazar",
  "pacheco",
  "escamilla",
  "maldonado",
  "quintero",
  "gallegos",
  "valencia",
  "camacho",
  "ibarra",
  "beltran",
  "rosales",
  "villanueva",
  "aguilar",
  "trevino",
  "villarreal",
  "garza",
  "cantu",
  "salinas",
  "lugo",
  "chable",
  "pech",
  "canul",
  "chan",
]);

function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\./g, "")
    .trim();
}

function isLikelyHispanicSurname(unitText: string): boolean {
  const norm = normalizeToken(unitText);
  if (!norm) return false;
  if (KNOWN_HISPANIC_SURNAMES.has(norm)) return true;
  if (norm.length >= 5 && /(?:ez|iz|oz)$/.test(norm)) return true;
  return false;
}

function isMiddleOrSecondGivenUnit(unitText: string): boolean {
  const norm = normalizeToken(unitText);
  if (!norm) return false;
  if (norm.length === 1) return true;
  if (COMPOUND_GIVEN_PARTICLES.has(norm)) return true;
  return MIDDLE_OR_SECOND_GIVEN_NAMES.has(norm);
}

const LEADING_PREFIX_REGEX =
  /^(?:sr\.?|sra\.?|srta\.?|mr\.?|mrs\.?|ms\.?|miss\.?|dr\.?|dra\.?|chef|vip)(?=\s|$)\.?\s*/i;

const TRAILING_GENERATIONAL_REGEX = /^(?:jr|sr|ii|iii|iv)$/i;

const TABLE_OR_AREA_TOKEN_REGEX =
  /^(?:priv(?:ado)?|terraza|sal[oó]n|mesa|s\/m|s\/n)$/i;

interface NameUnit {
  text: string;
  hasParticle: boolean;
}

function groupIntoNameUnits(words: string[]): NameUnit[] {
  const units: NameUnit[] = [];
  let particleBuffer: string[] = [];

  for (const word of words) {
    const norm = normalizeToken(word);
    if (SURNAME_PARTICLES.has(norm)) {
      particleBuffer.push(word);
    } else if (particleBuffer.length > 0) {
      units.push({
        text: [...particleBuffer, word].join(" "),
        hasParticle: true,
      });
      particleBuffer = [];
    } else {
      units.push({ text: word, hasParticle: false });
    }
  }

  if (particleBuffer.length > 0) {
    if (units.length > 0) {
      const last = units[units.length - 1];
      units[units.length - 1] = {
        text: `${last.text} ${particleBuffer.join(" ")}`,
        hasParticle: true,
      };
    } else {
      units.push({ text: particleBuffer.join(" "), hasParticle: true });
    }
  }

  return units;
}

export function extractTicketSurname(fullName: string): string {
  const rawInput = String(fullName ?? "").trim();
  if (!rawInput) return "";

  let cleaned = rawInput
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  cleaned = cleaned
    .replace(
      /\b(?:Notas\s+generales|Notas\s+de\s+la\s+visita|Solicitudes\s+del\s+cliente|Eventos\s+especiales|Preferencias\s+de\s+comida(?:\s+y\s+bebida)?|Relaci[oó]n\s+especial)\b.*$/gi,
      ""
    )
    .replace(
      /\bHab(?:itaci[oó]n)?(?=\s*[:.#-]|\s+\d|\s+extern|\s*$).*$/gi,
      ""
    )
    .replace(/\bHAB\b.*$/g, "")
    .replace(
      /\b(?:Con\s*fi\s*r?\s*ma\s*do|Con\s*fi|Confir\w*|Confirmad[oa]|Re\s*ser\s*va\s*do|Reser\w*|Fi\s*na\s*li\s*za\s*da|Finali\w*|Pa\s*ga\s*do|Sen\s*ta\s*do|Cancelad[oa]|No[\s-]Show|rmado|rvado)\b.*$/gi,
      ""
    )
    .replace(/\bRESERV[OÓ]\b.*$/gi, "")
    .trim();

  cleaned = cleaned
    .replace(/\+?\d[\d\s().-]{6,}\d/g, " ")
    .replace(/\bMDC(?:\s*\d+\s*%?)?\b/gi, " ")
    .replace(/\bLP\.?(?=\s|$)/gi, " ")
    .replace(/\bAUT(?:\s+[A-Z0-9-]+)?\b/gi, " ")
    .replace(/\bPMS\b.*$/gi, " ")
    .replace(/\bMesa\s+(?:\d+|Chef|Priv(?:ado)?)\b/gi, " ")
    .replace(/\b(?:CON|FI|RMADO|RVADO)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let prev = "";
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(LEADING_PREFIX_REGEX, "").trim();
  }

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^[,;:|/-]+|[,;:|/-]+$/g, "").trim())
    .filter(Boolean)
    .filter((t) => !/^\d+$/.test(t))
    .filter((t) => !TABLE_OR_AREA_TOKEN_REGEX.test(t));

  while (
    tokens.length >= 2 &&
    TRAILING_GENERATIONAL_REGEX.test(normalizeToken(tokens[tokens.length - 1]))
  ) {
    tokens.pop();
  }

  if (tokens.length === 0) {
    const fallbackWord = rawInput
      .replace(/\([^)]*\)/g, " ")
      .split(/\s+/)
      .map((t) => t.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ'-]/g, ""))
      .find((t) => t.length > 0);
    return fallbackWord ?? "";
  }

  const units = groupIntoNameUnits(tokens);
  if (units.length === 0) return tokens[0] ?? "";
  if (units.length === 1) return units[0].text;
  if (units.length === 2) return units[1].text;

  if (units.length === 3) {
    const [, u1, u2] = units;
    if (isMiddleOrSecondGivenUnit(u1.text)) return u2.text;
    if (u1.hasParticle) return u1.text;
    if (isLikelyHispanicSurname(u1.text) || isLikelyHispanicSurname(u2.text)) {
      return u1.text;
    }
    return u2.text;
  }

  const penultimate = units[units.length - 2];
  const last = units[units.length - 1];
  if (
    isMiddleOrSecondGivenUnit(penultimate.text) &&
    !isLikelyHispanicSurname(penultimate.text)
  ) {
    return last.text;
  }
  return penultimate.text;
}

export function getSingleSurname(fullName: string): string {
  return extractTicketSurname(fullName).toUpperCase();
}

export function resolveCleanTicketSurname(rawGuestName: string): string {
  const withoutNumbers = (rawGuestName || "")
    .replace(/\b(?:mesa|hab|habitacion|habitación)\s*\d+\b/gi, " ")
    .replace(/\b\d+\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const candidate = getSingleSurname(withoutNumbers || rawGuestName).trim();
  if (candidate && !/^\d+$/.test(candidate)) {
    return candidate.toUpperCase();
  }
  const tokens = withoutNumbers
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !/^\d+$/.test(t));
  return (tokens[tokens.length - 1] || "RESERVA").toUpperCase();
}

export type PrintOrientationMode = "auto" | "landscape" | "portrait";

export function formatTime12h(raw?: string | null): string {
  const cleaned = String(raw ?? "").trim();
  if (!cleaned) return "8:00 PM";

  const hasPm = /[p]\.?\s*m\.?/i.test(cleaned);
  const hasAm = /[a]\.?\s*m\.?/i.test(cleaned);

  const timeMatch = cleaned.match(/(\d{1,2})(?::(\d{2}))?(?::\d{2})?/);
  if (!timeMatch) return "8:00 PM";

  const hoursRaw = parseInt(timeMatch[1], 10);
  const minsRaw = timeMatch[2] !== undefined ? parseInt(timeMatch[2], 10) : 0;
  if (
    !Number.isFinite(hoursRaw) ||
    !Number.isFinite(minsRaw) ||
    hoursRaw < 0 ||
    hoursRaw > 24 ||
    minsRaw < 0 ||
    minsRaw > 59
  ) {
    return "8:00 PM";
  }

  const mins = String(minsRaw).padStart(2, "0");
  let period: "AM" | "PM";
  let h12: number;

  if (hoursRaw === 0 || hoursRaw === 24) {
    period = "AM";
    h12 = 12;
  } else if (hoursRaw >= 13) {
    period = "PM";
    h12 = hoursRaw - 12;
  } else if (hasPm) {
    period = "PM";
    h12 = hoursRaw === 12 ? 12 : hoursRaw;
  } else if (hasAm) {
    period = "AM";
    h12 = hoursRaw === 12 ? 12 : hoursRaw;
  } else if (hoursRaw === 12) {
    period = "PM";
    h12 = 12;
  } else {
    period = "AM";
    h12 = hoursRaw;
  }

  return `${h12}:${mins} ${period}`;
}

export function formatTicketTime(raw: string | null | undefined, format: "12h" | "24h"): string {
  const formatted = formatTime12h(raw);
  if (format === "12h") return formatted;
  const match = formatted.match(/^(\d+):(\d{2}) (AM|PM)$/);
  if (!match) return formatted;
  const hours = (Number(match[1]) % 12) + (match[3] === "PM" ? 12 : 0);
  return `${String(hours).padStart(2, "0")}:${match[2]}`;
}

export function formatTicketSurname(name: string, showHonorific: boolean): string {
  const honorific = name.match(/^\s*(sr(?:a)?\.?|señor(?:a)?)\s+/i)?.[1];
  return `${showHonorific && honorific ? `${honorific.toLocaleUpperCase()} ` : ""}${resolveCleanTicketSurname(name)}`;
}

export function formatTicketDisplayName(
  rawGuestName: string,
  layout?: TicketLayoutConfig
): string {
  const mode = layout?.guestNameMode ?? "surname";
  if (mode === "blank_line") return "";
  const baseName =
    mode === "full_name"
      ? String(rawGuestName || "RESERVA").replace(/\s+/g, " ").trim().toUpperCase()
      : formatTicketSurname(rawGuestName, Boolean(layout?.showHonorific));

  if (layout?.alwaysShowHonorificLabel && layout.honorificLabel?.trim()) {
    const prefix = layout.honorificLabel.trim();
    return baseName.startsWith(prefix.toUpperCase())
      ? baseName
      : `${prefix} ${baseName}`;
  }
  return baseName;
}

export interface AdaptivePrintSpec {
  mode: PrintOrientationMode;
  resolvedOrientation: "landscape" | "portrait";
  isLandscape: boolean;
  orientationLabel: string;
  columnsCount: number;
  ticketWidthMm: number;
  gapMm: number;
  fontSizePt: number;
  secFontSizePt: number;
  lineHeight: number;
  rowPadPx: number;
  obsBoxHeightMm: number;
  heavyChanges: boolean;
  layout?: TicketLayoutConfig;
}

export interface ComputeAdaptiveSpecParams {
  mode: PrintOrientationMode;
  totalCourses: number;
  sectionCount: number;
  ticketCount: number;
  maxDishChanges?: number;
  maxWrappedChangeLines?: number;
  maxObsChars?: number;
  layout?: TicketLayoutConfig;
}

export function computeAdaptivePrintSpec({
  mode,
  totalCourses,
  sectionCount,
  maxDishChanges = 0,
  maxWrappedChangeLines = 0,
  maxObsChars = 0,
  layout,
}: ComputeAdaptiveSpecParams): AdaptivePrintSpec {
  const obsLinesEst = maxObsChars > 0 ? Math.ceil(maxObsChars / 25) : 0;
  const rawObs = (layout?.obsMinHeightMm ?? 26) <= 12 ? 26 : (layout?.obsMinHeightMm ?? 26);
  const obsHeight = Math.max(20, Math.min(rawObs, 28));
  const estimatedTallestMm =
    18.4 +
    Math.max(1, sectionCount) * 3.2 +
    Math.max(1, totalCourses) * 3.8 +
    maxWrappedChangeLines * 2.8 +
    (obsLinesEst > 0 ? 5.2 + obsLinesEst * 3.2 : 4.8) +
    obsHeight;

  const heavyChanges =
    estimatedTallestMm > 196 ||
    maxDishChanges >= 5 ||
    maxWrappedChangeLines >= 4 ||
    (maxDishChanges >= 3 && maxObsChars > 45) ||
    maxObsChars > 80 ||
    totalCourses > 29;

  const resolvedOrientation: "landscape" | "portrait" =
    mode === "auto" ? (heavyChanges ? "portrait" : "landscape") : mode;

  const effectiveLayout: TicketLayoutConfig = {
    ...DEFAULT_TICKET_LAYOUT,
    ...(layout ?? {}),
    orientation: resolvedOrientation,
  };

  if (resolvedOrientation === "landscape") {
    const columnsCount = layout?.columnsPerPage ?? 4;
    const ticketWidthMm = layout?.ticketWidthMm ?? 60;
    const gapMm = 0;
    const fontSizePt = layout?.dishFontPt ?? (totalCourses > 26 ? 6.5 : 6.7);

    return {
      mode,
      resolvedOrientation,
      isLandscape: true,
      orientationLabel:
        mode === "auto"
          ? `Auto · Horizontal (${columnsCount} comandas/hoja)`
          : `Horizontal (${columnsCount} comandas/hoja)`,
      columnsCount,
      ticketWidthMm,
      gapMm,
      fontSizePt,
      secFontSizePt: layout?.sectionFontPt ?? 6.1,
      lineHeight: layout?.lineHeight ?? 1.15,
      rowPadPx: layout?.rowPaddingPx ?? 1.8,
      obsBoxHeightMm: Math.max(18, Math.min(rawObs, 22)),
      heavyChanges,
      layout: effectiveLayout,
    };
  }

  const maxPortraitCols =
    (layout?.paperPreset ?? "letter") === "custom" ? (layout?.columnsPerPage ?? 3) : 3;
  const columnsCount = Math.min(layout?.columnsPerPage ?? 3, maxPortraitCols);
  const ticketWidthMm = layout?.ticketWidthMm ?? 60;
  const gapMm = 0;
  const fontSizePt = layout?.dishFontPt ?? (totalCourses > 26 ? 6.7 : 6.9);

  return {
    mode,
    resolvedOrientation,
    isLandscape: false,
    orientationLabel:
      mode === "auto"
        ? `Auto · Vertical (${columnsCount} comandas/hoja por extensión)`
        : `Vertical (${columnsCount} comandas/hoja)`,
    columnsCount,
    ticketWidthMm,
    gapMm,
    fontSizePt,
    secFontSizePt: layout?.sectionFontPt ?? 6.3,
    lineHeight: layout?.lineHeight ?? 1.17,
    rowPadPx: layout?.rowPaddingPx ?? 2.1,
    obsBoxHeightMm: Math.max(25, Math.min(rawObs, 30)),
    heavyChanges,
    layout: effectiveLayout,
  };
}

export function chunkTicketsByColumns<T>(items: T[], columnsCount: number): T[][] {
  const step = Math.max(1, Math.round(columnsCount) || 3);
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += step) {
    chunks.push(items.slice(i, i + step));
  }
  return chunks;
}

export function chunkTicketsBy3<T>(items: T[]): T[][] {
  return chunkTicketsByColumns(items, 3);
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveBrandTitleText(
  headerTitle: string,
  layout?: TicketLayoutConfig,
  isBlank?: boolean
): string {
  const custom = layout?.brandText?.trim();
  if (!custom) return headerTitle;
  const dateMatch = headerTitle.match(/\(([^)]+)\)/)?.[1] ?? "";
  return custom
    .replace(/\{\{\s*fecha\s*\}\}/gi, isBlank ? "___/___/___" : dateMatch || headerTitle)
    .replace(/\{\{\s*fecha_blanco\s*\}\}/gi, "___/___/___")
    .replace(/\{\{\s*titulo\s*\}\}/gi, headerTitle);
}

export function buildAdaptivePrintCss(spec: AdaptivePrintSpec): string {
  const cfg: TicketLayoutConfig = { ...DEFAULT_TICKET_LAYOUT, ...(spec.layout ?? {}) };
  const preset = cfg.paperPreset ?? "letter";
  const dims = getPaperDimensionsMm({ ...cfg, orientation: spec.resolvedOrientation });
  const pageSize =
    preset === "custom"
      ? `${dims.widthMm}mm ${dims.heightMm}mm`
      : `${preset} ${spec.isLandscape ? "landscape" : "portrait"}`;

  const pageMargin = `${cfg.pageMarginMm ?? 6}mm`;
  const surnamePt =
    cfg.headerFontPt ?? Math.min(11.4, Number((spec.fontSizePt + 3.5).toFixed(1)));
  const widths = computeNormalizedColumnWidths(cfg);
  const baseFont = resolveFontStack(cfg.fontFamily ?? "mono");
  const tableFont = resolveFontStack(cfg.tableFontFamily ?? "sans");
  const outerBorder =
    cfg.outerBorderStyle === "none" || (cfg.outerBorderPt ?? 0.9) <= 0
      ? "0"
      : `${cfg.outerBorderPt ?? 0.9}pt ${cfg.outerBorderStyle ?? "solid"} #18181b`;
  const innerRule = cfg.innerBoxes === false ? "0" : "0.8pt solid #18181b";
  const markerSize = cfg.boxMarkerSizeMm ?? 2.8;
  const markerRadius = cfg.boxMarkerShape === "circle" ? "999px" : "0";
  const offsetX = cfg.offsetXMm ?? 0;
  const offsetY = cfg.offsetYMm ?? 0;

  return `
    @page {
      size: ${pageSize};
      margin: ${pageMargin};
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: ${baseFont};
    }
    .print-sheet {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(${spec.columnsCount}, ${spec.ticketWidthMm}mm);
      grid-template-rows: auto auto;
      justify-content: center;
      align-items: stretch;
      gap: 0;
      transform: translate(${offsetX}mm, ${offsetY}mm);
      break-inside: avoid;
      page-break-inside: avoid;
      page-break-after: always;
      break-after: page;
    }
    .print-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .ticket-cell {
      position: relative;
      width: ${spec.ticketWidthMm}mm;
      display: flex;
      flex-direction: column;
      grid-row: span 2;
      display: grid;
      grid-template-rows: subgrid;
      border-right: 0;
      padding-right: 0;
    }
    .ticket {
      width: ${spec.ticketWidthMm}mm;
      height: 100%;
      border: ${outerBorder};
      border-radius: 0;
      padding: ${cfg.ticketPaddingMm ?? 1.6}mm;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ticket-cell:not(:last-child) .ticket {
      border-right: ${Math.max(0.75, cfg.outerBorderPt ?? 0.9)}pt dashed #18181b;
    }
    .ticket-cell:not(:first-child) .ticket {
      border-left: 0;
    }
    .ticket-brand-block {
      border-bottom: ${innerRule};
      padding: ${cfg.brandInverted ? "1mm 1.2mm" : "0 0 1mm 0"};
      margin-bottom: 0.8mm;
      background: ${cfg.brandInverted ? "#18181b" : "transparent"};
      color: ${cfg.brandInverted ? "#ffffff" : "#18181b"};
      text-align: ${cfg.brandAlign ?? "left"};
    }
    .ticket-logo {
      display: block;
      width: ${cfg.logoWidthMm ?? 18}mm;
      max-width: 100%;
      height: auto;
      margin: ${cfg.brandAlign === "center"
      ? "0 auto 0.8mm auto"
      : cfg.brandAlign === "right"
        ? "0 0 0.8mm auto"
        : "0 0 0.8mm 0"
    };
    }
    .ticket-brand {
      display: flex;
      justify-content: ${cfg.brandAlign === "center"
      ? "center"
      : cfg.brandAlign === "right"
        ? "flex-end"
        : "space-between"
    };
      align-items: center;
      gap: 1.5mm;
      font-size: ${cfg.brandFontPt ?? 7.2}pt;
      font-weight: 700;
      line-height: 1.18;
    }
    .ticket-guest-row {
      display: flex;
      justify-content: ${cfg.guestAlign ?? "space-between"};
      align-items: baseline;
      gap: 1.5mm;
      padding-bottom: 0.8mm;
      margin-bottom: 0.7mm;
      border-bottom: ${innerRule};
    }
    .ticket-surname {
      font-size: ${surnamePt}pt;
      font-weight: 800;
      line-height: 1.08;
      text-transform: uppercase;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex: ${cfg.guestNameMode === "blank_line" ? "1 1 auto" : "0 1 auto"};
    }
    .ticket-blank-line {
      display: inline-block;
      min-width: 24mm;
      width: 75%;
      border-bottom: 0.7pt solid #18181b;
    }
    .ticket-hour {
      font-size: ${cfg.hourFontPt ?? 7.9}pt;
      font-weight: 700;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ticket-meta-wrap {
      display: flex;
      flex-direction: column;
      gap: 0.9mm;
      padding-bottom: 1mm;
      margin-bottom: 0.8mm;
      border-bottom: ${innerRule};
    }
    .ticket-meta-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: ${cfg.metaFontPt ?? 6.8}pt;
      gap: 1.1mm;
      color: #18181b;
      white-space: nowrap;
    }
    .meta-item {
      display: inline-flex;
      align-items: center;
      gap: 0.6mm;
      min-width: 0;
    }
    .meta-item.mode-flex {
      flex: 1 1 auto;
    }
    .meta-item.mode-auto {
      flex: 0 0 auto;
    }
    .meta-label {
      font-weight: 700;
      flex-shrink: 0;
    }
    .meta-val-box {
      display: inline-block;
      border: 1pt solid #000000;
      padding: 0.35mm 1.5mm;
      border-radius: 0.8mm;
      font-weight: 900;
      line-height: 1;
      color: #000000;
      background: #ffffff;
    }
    .meta-val-inverted {
      display: inline-block;
      background: #000000;
      color: #ffffff;
      padding: 0.4mm 1.5mm;
      border-radius: 0.8mm;
      font-weight: 900;
      line-height: 1;
    }
    .meta-val-underline {
      display: inline-block;
      flex: 1 1 auto;
      min-width: 6mm;
      border-bottom: 0.6pt solid #52525b;
      padding: 0 0.4mm;
      font-weight: 700;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .meta-val-plain {
      font-weight: 700;
    }
    table.courses {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-family: ${tableFont};
      font-size: ${spec.fontSizePt}pt;
      line-height: ${spec.lineHeight};
    }
    table.courses tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table.courses th {
      border-bottom: 0.8pt solid #18181b;
      font-family: ${baseFont};
      font-size: ${cfg.tableHeaderFontPt ?? 5.8}pt;
      font-weight: 700;
      text-transform: uppercase;
      padding: ${spec.rowPadPx}px 1.5px;
    }
    table.courses td {
      padding: ${spec.rowPadPx}px 1.6px;
      vertical-align: middle;
      break-inside: avoid;
      page-break-inside: avoid;
      border-bottom: ${cfg.rowBorderPt ?? 0.45}pt solid #d4d4d8;
    }
    tr.sec-row td.sec-cell {
      background: ${cfg.sectionBgColor ?? "#18181b"};
      color: ${cfg.sectionTextColor ?? "#ffffff"};
      font-family: ${baseFont};
      font-size: ${spec.secFontSizePt}pt;
      font-weight: 700;
      text-align: ${cfg.sectionAlign ?? "center"};
      letter-spacing: 0.04em;
      text-transform: uppercase;
      padding: ${Math.max(1.5, Number((spec.rowPadPx - 0.1).toFixed(1)))}px 1.8px;
      border-bottom: 0.6pt solid #18181b;
    }
    ${cfg.highlightChangedRows !== false
      ? `tr.has-change td.col-dish, tr.has-change td.col-change, tr.has-change td.col-dish-merged { background: #f4f4f5; }`
      : ""
    }
    td.col-dish-merged {
      width: ${Number((widths.dish + widths.change).toFixed(2))}%;
      vertical-align: top;
    }
    .dish-line-top {
      text-align: left;
      overflow-wrap: ${cfg.wrapDishNames === false ? "normal" : "anywhere"};
      white-space: ${cfg.wrapDishNames === false ? "nowrap" : "normal"};
      ${cfg.wrapDishNames === false ? "overflow: hidden; text-overflow: ellipsis;" : ""}
    }
    .dish-change-bottom {
      margin-top: 0.45mm;
      text-align: right;
      font-size: ${cfg.changeFontPt ?? spec.fontSizePt}pt;
      font-weight: 800;
      line-height: 1.12;
      word-break: break-word;
    }
    td.col-dish, th.col-dish {
      width: ${widths.dish}%;
      overflow-wrap: ${cfg.wrapDishNames === false ? "normal" : "anywhere"};
      white-space: ${cfg.wrapDishNames === false ? "nowrap" : "normal"};
      ${cfg.wrapDishNames === false ? "overflow: hidden; text-overflow: ellipsis;" : ""}
    }
    td.col-change, th.col-change {
      width: ${widths.change}%;
      font-size: ${cfg.changeFontPt ?? spec.fontSizePt}pt;
      font-weight: 700;
      word-break: break-word;
    }
    td.col-trab, th.col-trab {
      width: ${widths.trab}%;
      border-left: ${cfg.laneBorderPt ?? 0.6}pt solid #18181b;
      text-align: center;
      white-space: nowrap;
    }
    td.col-sale, th.col-sale {
      width: ${widths.sale}%;
      border-left: ${cfg.laneBorderPt ?? 0.6}pt solid #18181b;
      text-align: center;
      white-space: nowrap;
    }
    td.col-extra, th.col-extra {
      width: ${widths.extra}%;
      border-left: ${cfg.laneBorderPt ?? 0.6}pt solid #18181b;
      text-align: center;
      white-space: nowrap;
    }
    th.lane-heading {
      font-size: ${Math.max(4.8, (cfg.tableHeaderFontPt ?? 5.8) - 0.5)}pt;
    }
    .chk-sq {
      display: inline-block;
      width: ${markerSize}mm;
      height: ${markerSize}mm;
      border: 0.55pt solid #18181b;
      border-radius: ${markerRadius};
    }
    .ticket-obs {
      min-height: ${spec.obsBoxHeightMm}mm;
      flex: 1 1 auto;
      border-top: ${innerRule};
      ${cfg.obsInnerFrame ? "border: 0.7pt solid #18181b; padding: 1mm;" : "padding-top: 1mm;"}
      margin-top: 0.8mm;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ticket-outside-allergies {
      width: ${spec.ticketWidthMm}mm;
      padding: 2.2mm 1.8mm 0 1.8mm;
      font-size: ${cfg.obsTextFontPt ?? 7.6}pt;
      font-weight: 800;
      line-height: 1.2;
      color: #000000;
      text-transform: uppercase;
      word-break: break-word;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ticket-cell:not(:last-child) .ticket-outside-allergies:not(:empty) {
      border-right: 0;
    }
    .ticket-obs-title {
      font-weight: 700;
      font-size: ${cfg.obsTitleFontPt ?? 6.8}pt;
      margin: 0 0 0.7mm 0;
    }
    .ticket-obs-text {
      font-weight: 700;
      font-size: ${cfg.obsTextFontPt ?? 7.7}pt;
      line-height: 1.18;
      margin: 0 0 0.9mm 0;
      word-break: break-word;
    }
    .obs-guide-line {
      height: 4.5mm;
      border-bottom: 0.45pt solid #a1a1aa;
    }
    .custom-block {
      padding: 0.8mm 0;
      word-break: break-word;
    }
    .custom-pen-line {
      display: flex;
      align-items: baseline;
      gap: 1mm;
    }
    .custom-pen-line span.line {
      flex: 1 1 auto;
      border-bottom: 0.6pt solid #18181b;
      min-height: 3.5mm;
    }
  `;
}

function resolveTicketFieldValue(
  type: TicketMetaFieldConfig["type"],
  valueSource: "system" | "blank",
  comanda: ShiftComanda | null,
  cfg: TicketLayoutConfig
): string {
  if (!comanda || valueSource === "blank") return "";
  switch (type) {
    case "pax":
      return String(Math.max(1, Math.round(Number(comanda.pax) || 1)));
    case "waiter": {
      const raw = comanda.mesero?.trim() || comanda.dessert_board?.server_name?.trim() || "";
      return /^_+$/.test(raw) ? "" : raw;
    }
    case "table": {
      const raw = comanda.mesa?.trim() || "";
      return /^(?:s\/m|s\/n|sn|-+|_+)$/i.test(raw) ? "" : raw;
    }
    case "room":
      return comanda.habitacion?.trim() || "";
    case "hour":
      return formatTicketTime(comanda.hora, cfg.timeFormat ?? "12h");
    case "category":
      return comanda.categoria?.trim() || "";
    case "custom":
    default:
      return "";
  }
}

function resolveMetaValue(
  field: TicketMetaFieldConfig,
  comanda: ShiftComanda | null,
  cfg: TicketLayoutConfig
): string {
  return resolveTicketFieldValue(field.type, field.valueSource, comanda, cfg);
}

function renderCustomBlocksHtml(
  blocks: TicketCustomBlock[],
  position: TicketCustomBlock["position"]
): string {
  return blocks
    .filter((b) => b.position === position)
    .map((b) => {
      if (b.type === "divider") {
        return `<div class="custom-block" style="border-bottom:0.8pt dashed #18181b;margin:0.8mm 0;"></div>`;
      }
      if (b.type === "pen_field") {
        return `<div class="custom-block custom-pen-line" style="font-size:${b.fontSizePt}pt;font-weight:${b.bold ? 700 : 400
          };min-height:${b.heightMm}mm;"><span>${escapeHtml(b.label)}</span><span class="line">&nbsp;</span></div>`;
      }
      return `<div class="custom-block" style="font-size:${b.fontSizePt}pt;text-align:${b.align
        };font-weight:${b.bold ? 700 : 400};min-height:${b.heightMm}mm;">${escapeHtml(b.label)}</div>`;
    })
    .join("");
}

export function renderSingleTicketHtml(params: {
  comanda: ShiftComanda | null;
  slotNumber?: number;
  groupedSections: Array<[string, MenuItem[]]>;
  headerTitle: string;
  spec: AdaptivePrintSpec;
  getDishChangeLabel?: (comanda: ShiftComanda, dish: MenuItem) => string | null;
  getObservationsText?: (comanda: ShiftComanda) => string[];
}): string {
  const {
    comanda,
    slotNumber,
    groupedSections,
    headerTitle,
    spec,
    getDishChangeLabel,
    getObservationsText,
  } = params;
  const cfg: TicketLayoutConfig = { ...DEFAULT_TICKET_LAYOUT, ...(spec.layout ?? {}) };
  const isBlank = !comanda;
  const hidden = new Set(cfg.hiddenBlocks ?? []);
  const order = cfg.blockOrder && cfg.blockOrder.length > 0 ? cfg.blockOrder : DEFAULT_BLOCK_ORDER;
  const customBlocks = cfg.customBlocks ?? [];
  const widths = computeNormalizedColumnWidths(cfg);

  const brandResolved = resolveBrandTitleText(headerTitle, cfg, isBlank);
  const brandHtml = hidden.has("brand")
    ? ""
    : `<div class="ticket-brand-block">
        ${cfg.logoDataUrl
      ? `<img class="ticket-logo" src="${escapeHtml(cfg.logoDataUrl)}" alt="Logo" />`
      : ""
    }
        <div class="ticket-brand">
          <span>${escapeHtml(brandResolved)}</span>
          ${isBlank && cfg.showSlotNumberOnBlank !== false && slotNumber
      ? `<span>#${slotNumber}</span>`
      : ""
    }
        </div>
      </div>`;

  const displayName = isBlank
    ? cfg.alwaysShowHonorificLabel && cfg.honorificLabel
      ? `${cfg.honorificLabel} __________`
      : "__________"
    : formatTicketDisplayName(comanda.huesped, cfg);

  const guestRight = resolveGuestRightSlot(cfg);
  let hourHtml = "";
  if (guestRight.type !== "hidden") {
    const rightVal = resolveTicketFieldValue(
      guestRight.type,
      isBlank ? "blank" : guestRight.valueSource,
      comanda,
      cfg
    );
    const pt = guestRight.fontPt;
    const wMm = guestRight.widthMm;
    let rightValSpan = "";
    if (guestRight.displayStyle === "box") {
      rightValSpan = `<span class="meta-val-box" style="font-size:${pt}pt;">${
        rightVal ? escapeHtml(rightVal) : "&nbsp;&nbsp;"
      }</span>`;
    } else if (guestRight.displayStyle === "inverted") {
      rightValSpan = `<span class="meta-val-inverted" style="font-size:${pt}pt;">${
        rightVal ? escapeHtml(rightVal) : "&nbsp;&nbsp;"
      }</span>`;
    } else if (guestRight.displayStyle === "plain") {
      rightValSpan = `<span class="meta-val-plain" style="font-size:${pt}pt;">${
        rightVal ? escapeHtml(rightVal) : "______"
      }</span>`;
    } else {
      rightValSpan = `<span class="meta-val-underline" style="font-size:${pt}pt;width:${
        rightVal ? "auto" : `${wMm}mm`
      };min-width:${wMm}mm;flex:0 0 auto;text-align:center;">${
        rightVal ? escapeHtml(rightVal) : "&nbsp;"
      }</span>`;
    }
    const rightLabelHtml = guestRight.label.trim()
      ? `<span class="meta-label">${escapeHtml(guestRight.label.trim())}</span>`
      : "";
    hourHtml = `<span class="ticket-hour" style="font-size:${pt}pt;display:inline-flex;align-items:baseline;gap:0.7mm;">${rightLabelHtml}${rightValSpan}</span>`;
  }

  const guestHtml = hidden.has("guest")
    ? ""
    : `<div class="ticket-guest-row">
        <span class="ticket-surname">${
          cfg.guestNameMode === "blank_line" && !isBlank
            ? `${
                cfg.alwaysShowHonorificLabel && cfg.honorificLabel
                  ? `${escapeHtml(cfg.honorificLabel)} `
                  : ""
              }<span class="ticket-blank-line">&nbsp;</span>`
            : escapeHtml(displayName)
        }</span>
        ${hourHtml}
      </div>`;

  const fields = (cfg.metaFields ?? DEFAULT_META_FIELDS).filter((f) => f.visible);
  const renderMetaRow = (rowNum: 1 | 2 | 3) => {
    const rowFields = fields.filter((f) => (f.row ?? 1) === rowNum);
    if (rowFields.length === 0) return "";
    const items = rowFields
      .map((f) => {
        const val = resolveMetaValue(f, comanda, cfg);
        const modeClass = f.widthMode === "flex" ? "mode-flex" : "mode-auto";
        const pt =
          f.valueFontPt ||
          (f.type === "pax" ? cfg.paxBadgeFontPt ?? 12.5 : cfg.metaFontPt ?? 7.2);

        let valueSpan = "";
        if (f.displayStyle === "box") {
          valueSpan = `<span class="meta-val-box" style="font-size:${pt}pt;">${
            val ? escapeHtml(val) : "&nbsp;&nbsp;"
          }</span>`;
        } else if (f.displayStyle === "inverted") {
          valueSpan = `<span class="meta-val-inverted" style="font-size:${pt}pt;">${
            val ? escapeHtml(val) : "&nbsp;&nbsp;"
          }</span>`;
        } else if (f.displayStyle === "plain") {
          valueSpan = `<span class="meta-val-plain" style="font-size:${pt}pt;">${
            val ? escapeHtml(val) : "______"
          }</span>`;
        } else {
          const wMm = Math.max(4, Number(f.fixedWidthMm) || 9);
          const wStyle =
            f.widthMode === "fixed"
              ? `width:${val ? "auto" : `${wMm}mm`};min-width:${wMm}mm;flex:0 0 auto;text-align:center;`
              : "";
          valueSpan = `<span class="meta-val-underline" style="font-size:${pt}pt;${wStyle}">${
            val ? escapeHtml(val) : "&nbsp;"
          }</span>`;
        }

        return `<span class="meta-item ${modeClass}"><span class="meta-label">${escapeHtml(
          f.label
        )}</span>${valueSpan}</span>`;
      })
      .join("");
    return `<div class="ticket-meta-row">${items}</div>`;
  };

  const metaRow1 = renderMetaRow(1);
  const metaRow2 = renderMetaRow(2);
  const metaRow3 = renderMetaRow(3);
  const metaHtml =
    hidden.has("meta") || (!metaRow1 && !metaRow2 && !metaRow3)
      ? ""
      : `<div class="ticket-meta-wrap">${metaRow1}${metaRow2}${metaRow3}</div>`;

  const showChange = cfg.showChangeColumn !== false;
  const showTrab = cfg.showTrabColumn !== false;
  const showSale = cfg.showSaleColumn !== false;
  const showExtra = Boolean(cfg.showExtraLaneColumn);
  const markerHtml = cfg.checkColumnStyle === "boxes" ? '<span class="chk-sq"></span>' : "";
  const prefix = cfg.changePrefix ?? "* ";

  const rowsHtml = groupedSections
    .map(([secName, dishes]) => {
      let secRow = "";
      if (cfg.showSectionHeaders !== false) {
        if (cfg.sectionFullWidth !== false) {
          secRow = `<tr class="sec-row"><td class="sec-cell" colspan="${widths.visibleCount}">${escapeHtml(
            secName
          )}</td></tr>`;
        } else {
          const textCols = 1 + (showChange ? 1 : 0);
          secRow = `<tr class="sec-row"><td class="sec-cell" colspan="${textCols}">${escapeHtml(
            secName
          )}</td>${showTrab ? '<td class="col-trab"></td>' : ""}${showSale ? '<td class="col-sale"></td>' : ""
            }${showExtra ? '<td class="col-extra"></td>' : ""}</tr>`;
        }
      }

      const dishRows = dishes
        .map((d) => {
          const rawChange =
            comanda && getDishChangeLabel ? getDishChangeLabel(comanda, d) : "";
          const cleanBody = rawChange ? rawChange.replace(/^\*\s*/, "").trim() : "";
          const formattedChange = cleanBody ? `${prefix}${cleanBody}` : "";
          return `<tr class="${formattedChange ? "has-change" : ""}">
            ${
              showChange
                ? `<td class="col-dish-merged" colspan="2"><div class="dish-line-top">${escapeHtml(
                    d.platillo
                  )}</div>${
                    formattedChange
                      ? `<div class="dish-change-bottom">${escapeHtml(
                          formattedChange
                        )}</div>`
                      : ""
                  }</td>`
                : `<td class="col-dish">${escapeHtml(d.platillo)}</td>`
            }
            ${showTrab ? `<td class="col-trab">${markerHtml}</td>` : ""}
            ${showSale ? `<td class="col-sale">${markerHtml}</td>` : ""}
            ${showExtra ? `<td class="col-extra">${markerHtml}</td>` : ""}
          </tr>`;
        })
        .join("");

      return secRow + dishRows;
    })
    .join("");

  const coursesHtml = hidden.has("courses")
    ? ""
    : `<table class="courses">
        <thead>
          <tr>
            <th class="col-dish" style="text-align:left;">${escapeHtml(
      cfg.courseHeaderLabel ?? "CURSO"
    )}</th>
            ${showChange
      ? `<th class="col-change" style="text-align:right;">${escapeHtml(
        cfg.changeHeaderLabel ?? "CAMBIO"
      )}</th>`
      : ""
    }
            ${showTrab
      ? `<th class="col-trab lane-heading" style="text-align:center;">${escapeHtml(
        cfg.trabHeaderLabel ?? "TRAB"
      )}</th>`
      : ""
    }
            ${showSale
      ? `<th class="col-sale lane-heading" style="text-align:center;">${escapeHtml(
        cfg.saleHeaderLabel ?? "SALE"
      )}</th>`
      : ""
    }
            ${showExtra
      ? `<th class="col-extra lane-heading" style="text-align:center;">${escapeHtml(
        cfg.extraLaneHeaderLabel ?? "FIRMA"
      )}</th>`
      : ""
    }
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;

  const obsEnabled = cfg.obsEnabled !== false;
  const allergyPlacement = cfg.obsAllergiesPlacement ?? "inside";

  const celebrationKeywords =
    comanda && obsEnabled && cfg.obsIncludeCelebrations !== false
      ? extractTicketCelebrationKeywords(comanda.celebraciones)
      : "";
  const rawCleanAllergies =
    comanda && obsEnabled && cfg.obsIncludeAllergies !== false
      ? extractTicketCleanAllergies(comanda)
      : [];
  const formattedAllergies = rawCleanAllergies
    .map((a) => (a.startsWith("*") ? a : `* ${a}`))
    .join(" / ");
  const insideAllergiesText =
    allergyPlacement === "inside" ? formattedAllergies : "";
  const outsideAllergies =
    allergyPlacement === "outside" ? rawCleanAllergies : [];
  const extraInfoText =
    comanda && obsEnabled && cfg.obsIncludeNotes === true
      ? extractTicketCleanInfo(comanda)
      : "";
  void getObservationsText;

  const guideCount = Math.max(0, Math.min(10, Math.round(cfg.obsGuideLines ?? 0)));
  const guidesHtml = Array.from({ length: guideCount })
    .map(() => '<div class="obs-guide-line"></div>')
    .join("");

  const obsTitleText = obsEnabled && cfg.obsTitle?.trim() ? cfg.obsTitle.trim() : "";

  const obsHtml = hidden.has("observations")
    ? ""
    : `<div class="ticket-obs">
        ${obsTitleText ? `<p class="ticket-obs-title">${escapeHtml(obsTitleText)}</p>` : ""}
        ${celebrationKeywords
          ? `<p class="ticket-obs-text">${escapeHtml(celebrationKeywords)}</p>`
          : ""
        }
        ${insideAllergiesText
          ? `<p class="ticket-obs-text" style="text-transform:uppercase;font-weight:800;">${escapeHtml(insideAllergiesText)}</p>`
          : ""
        }
        ${extraInfoText
          ? `<p class="ticket-obs-text" style="font-weight:600;">${escapeHtml(extraInfoText)}</p>`
          : ""
        }
        ${guidesHtml}
      </div>`;

  const outsideAllergiesHtml = `<div class="ticket-outside-allergies">${
    outsideAllergies.length > 0
      ? escapeHtml(
          outsideAllergies
            .map((a) => (a.startsWith("*") ? a : `* ${a}`))
            .join(" / ")
        )
      : ""
  }</div>`;

  const blockMap: Record<string, string> = {
    brand: brandHtml,
    guest: guestHtml,
    meta: metaHtml,
    courses: coursesHtml,
    observations: obsHtml,
  };

  const orderedBody = order
    .map((blockId) => {
      const chunk = blockMap[blockId] ?? "";
      if (blockId === "meta") {
        return chunk + renderCustomBlocksHtml(customBlocks, "after_header");
      }
      if (blockId === "observations") {
        return renderCustomBlocksHtml(customBlocks, "before_obs") + chunk;
      }
      return chunk;
    })
    .join("");

  return `<div class="ticket-cell"><div class="ticket">${renderCustomBlocksHtml(
    customBlocks,
    "top"
  )}${orderedBody}${renderCustomBlocksHtml(customBlocks, "bottom")}</div>${outsideAllergiesHtml}</div>`;
}

function triggerIframePrint(htmlDocument: string, maxHeightPx: number) {
  if (typeof document === "undefined") return;
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = win?.document;
  if (!doc || !win) {
    document.body.removeChild(iframe);
    throw new Error("No se pudo abrir la ventana de impresión.");
  }

  doc.open();
  doc.write(htmlDocument);
  doc.close();

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 800);
  };

  win.onafterprint = cleanup;
  const fallbackCleanupTimer = window.setTimeout(cleanup, 60000);

  void (async () => {
    try {
      await Promise.all([
        doc.fonts?.ready ?? Promise.resolve(),
        waitForPrintImages(doc, 5000),
      ]);
    } catch (error) {
      window.alert(
        error instanceof Error ? error.message : "No se pudo preparar la impresión."
      );
      cleanup();
      return;
    }
    window.setTimeout(() => {
      try {
        if (
          Array.from(doc.querySelectorAll(".ticket")).some(
            (ticket) => ticket.getBoundingClientRect().height > maxHeightPx + 1
          )
        ) {
          window.alert(
            "Una comanda excede la altura imprimible. Cambia la orientación o reduce el tamaño de letra antes de imprimir."
          );
          cleanup();
          return;
        }
        win.focus();
        win.print();
      } finally {
        void fallbackCleanupTimer;
      }
    }, 60);
  })();
}

export function openAdaptivePrintDocument(
  title: string,
  bodyHtml: string,
  spec: AdaptivePrintSpec
): void {
  if (typeof window === "undefined") return;
  const css = buildAdaptivePrintCss(spec);
  const cfg: TicketLayoutConfig = { ...DEFAULT_TICKET_LAYOUT, ...(spec.layout ?? {}) };
  const dims = getPaperDimensionsMm({ ...cfg, orientation: spec.resolvedOrientation });
  const maxHeightPx =
    ((dims.heightMm - 2 * (cfg.pageMarginMm ?? 6)) * 96) / 25.4;

  const fullHtml = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${css}</style>
</head>
<body>
  ${bodyHtml}
  <script>
    (function () {
      function runPrint() {
        var ready = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
        Promise.resolve(ready).then(function () {
          setTimeout(function () {
            var tickets = document.querySelectorAll(".ticket");
            for (var i = 0; i < tickets.length; i++) {
              if (tickets[i].getBoundingClientRect().height > ${maxHeightPx} + 1) {
                window.alert("Una comanda excede la altura imprimible. Cambia la orientación o reduce el tamaño de letra antes de imprimir.");
                return;
              }
            }
            window.focus();
            window.print();
          }, 120);
        }, function () { window.alert("No se pudieron cargar las fuentes para imprimir."); });
      }
      if (document.readyState === "complete") {
        runPrint();
      } else {
        window.addEventListener("load", runPrint);
      }
    })();
  </script>
</body>
</html>`;

  const win = window.open("", "_blank", "width=1080,height=920");
  if (!win) {
    triggerIframePrint(
      `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${css}</style>
</head>
<body>${bodyHtml}</body>
</html>`,
      maxHeightPx
    );
    return;
  }

  win.document.open();
  win.document.write(fullHtml);
  win.document.close();
}

export interface PrintComandasParams {
  comandas: ShiftComanda[];
  groupedSections: Array<[string, MenuItem[]]>;
  headerTitle: string;
  documentTitle?: string;
  spec?: AdaptivePrintSpec;
  getDishChangeLabel: (comanda: ShiftComanda, dish: MenuItem) => string | null;
  getObservationsText: (comanda: ShiftComanda) => string[];
}

export function printAdaptiveTurnoTickets({
  comandas,
  groupedSections,
  headerTitle,
  documentTitle,
  spec,
  getDishChangeLabel,
  getObservationsText,
}: PrintComandasParams): void {
  const totalCourses = groupedSections.reduce(
    (sum, [, dishes]) => sum + dishes.length,
    0
  );
  const effectiveSpec =
    spec ??
    computeAdaptivePrintSpec({
      mode: DEFAULT_TICKET_LAYOUT.orientation,
      totalCourses,
      sectionCount: groupedSections.length,
      ticketCount: comandas.length,
      layout: DEFAULT_TICKET_LAYOUT,
    });

  const sheets = chunkTicketsByColumns(comandas, effectiveSpec.columnsCount);
  const sheetsHtml = sheets
    .map((group) => {
      const cards = group
        .map((c) =>
          renderSingleTicketHtml({
            comanda: c,
            groupedSections,
            headerTitle,
            spec: effectiveSpec,
            getDishChangeLabel,
            getObservationsText,
          })
        )
        .join("");
      return `<div class="print-sheet" style="grid-template-columns:repeat(${group.length},${effectiveSpec.ticketWidthMm}mm);">${cards}</div>`;
    })
    .join("");

  openAdaptivePrintDocument(
    documentTitle || headerTitle,
    sheetsHtml,
    effectiveSpec
  );
}

export function printAdaptiveBlankTickets({
  groupedSections,
  headerTitle,
  documentTitle,
  spec,
}: {
  groupedSections: Array<[string, MenuItem[]]>;
  headerTitle: string;
  documentTitle?: string;
  spec?: AdaptivePrintSpec;
}): void {
  const totalCourses = groupedSections.reduce(
    (sum, [, dishes]) => sum + dishes.length,
    0
  );
  const effectiveSpec =
    spec ??
    computeAdaptivePrintSpec({
      mode: DEFAULT_TICKET_LAYOUT.orientation,
      totalCourses,
      sectionCount: groupedSections.length,
      ticketCount: 0,
      layout: DEFAULT_TICKET_LAYOUT,
    });

  const slots = Array.from(
    { length: effectiveSpec.columnsCount },
    (_, idx) => idx + 1
  );
  const ticketsHtml = slots
    .map((slot) =>
      renderSingleTicketHtml({
        comanda: null,
        slotNumber: slot,
        groupedSections,
        headerTitle,
        spec: effectiveSpec,
      })
    )
    .join("");

  openAdaptivePrintDocument(
    documentTitle || headerTitle,
    `<div class="print-sheet">${ticketsHtml}</div>`,
    effectiveSpec
  );
}

export function printComandas3PerPage(params: PrintComandasParams): void {
  printAdaptiveTurnoTickets(params);
}

export function printBlank3PerPage(params: {
  groupedSections: Array<[string, MenuItem[]]>;
  headerTitle: string;
}): void {
  printAdaptiveBlankTickets(params);
}