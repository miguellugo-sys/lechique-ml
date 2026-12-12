import type { MenuItem, ShiftComanda } from "@/types/ops";
import { waitForPrintImages } from "@/lib/waitForPrintImages";
import { DEFAULT_TICKET_LAYOUT, type TicketLayoutConfig } from "@/lib/ticketLayoutConfig";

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
  // Anglo middle names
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
  // Common Spanish second given names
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
  if (norm.length === 1) return true; // Inicial (ej. "J", "F")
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
    } else {
      if (particleBuffer.length > 0) {
        units.push({
          text: [...particleBuffer, word].join(" "),
          hasParticle: true,
        });
        particleBuffer = [];
      } else {
        units.push({ text: word, hasParticle: false });
      }
    }
  }

  // Si quedaron partículas colgando al final sin sustantivo, unirlas a la unidad previa o conservarlas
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

/**
 * Extrae únicamente el apellido limpio para lectura rápida en el pase de cocina.
 * Ejemplos:
 * - "María De La Cruz" -> "De La Cruz"
 * - "Ashley Lynn Liburdi" -> "Liburdi"
 * - "Cesar Omar Perez Morales" -> "Perez"
 * - "Javier Nieto Avila" -> "Nieto"
 * - "Madonna" -> "Madonna"
 */
export function extractTicketSurname(fullName: string): string {
  const rawInput = String(fullName ?? "").trim();
  if (!rawInput) return "";

  let cleaned = rawInput
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 1. Cortar texto a partir de etiquetas de sección de OpenTable, Habitación o estatus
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

  // 2. Eliminar teléfonos, códigos administrativos (MDC, LP, AUT, PMS) y números de mesa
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

  // 3. Eliminar prefijos repetidos al inicio (Sr., Sra., Dr., Chef, VIP, etc.)
  let prev = "";
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(LEADING_PREFIX_REGEX, "").trim();
  }

  // 4. Tokenizar y limpiar números sueltos (11..60, etc.), áreas (Priv, Terraza, Salón) y puntuación residual
  let tokens = cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^[,;:|/-]+|[,;:|/-]+$/g, "").trim())
    .filter(Boolean)
    .filter((t) => !/^\d+$/.test(t))
    .filter((t) => !TABLE_OR_AREA_TOKEN_REGEX.test(t));

  // 5. Eliminar sufijos generacionales al final (Jr, Jr., Sr, II, III, IV) si queda nombre previo
  while (
    tokens.length >= 2 &&
    TRAILING_GENERATIONAL_REGEX.test(normalizeToken(tokens[tokens.length - 1]))
  ) {
    tokens.pop();
  }

  // Fallback seguro para entradas de 1 sola palabra (ej. "Reserva", "Madonna" o palabra única)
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

  // 3 unidades: distinguir Anglo con middle name vs. Hispano con 2 apellidos
  if (units.length === 3) {
    const [, u1, u2] = units;
    if (isMiddleOrSecondGivenUnit(u1.text)) {
      return u2.text;
    }
    if (u1.hasParticle) {
      return u1.text;
    }
    if (isLikelyHispanicSurname(u1.text) || isLikelyHispanicSurname(u2.text)) {
      return u1.text;
    }
    return u2.text;
  }

  // 4+ unidades: ej. "Cesar Omar Perez Morales" -> "Perez", "Cesar Omar De La Cruz Morales" -> "De La Cruz"
  // Si la penúltima unidad es claramente una inicial o middle name anglosajón (ej. "George H. W. Bush"), usar la última.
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

/**
 * Convierte horas 24h o con sufijos am/pm/a.m./p.m. a formato 12h limpio ("6:00 PM").
 * Fallback si viene vacío: "8:00 PM".
 */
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
  // Estimar el alto físico real (en mm) de la comanda más cargada del turno en Horizontal:
  // Cabecera con badge PAX (~15mm) + secciones (~3.2mm c/u) + tiempos (~3.8mm c/u)
  // + líneas extra por wrap en CAMBIO (~2.8mm c/u) + espacio de observaciones.
  const obsLinesEst = maxObsChars > 0 ? Math.ceil(maxObsChars / 25) : 0;
  const estimatedTallestMm =
    18.4 +
    Math.max(1, sectionCount) * 3.2 +
    Math.max(1, totalCourses) * 3.8 +
    maxWrappedChangeLines * 2.8 +
    (obsLinesEst > 0 ? 5.2 + obsLinesEst * 3.2 : 4.8) +
    34;

  // Área imprimible horizontal carta (215.9mm - 12mm margen = 203.9mm).
  // Si alguna comanda se acerca al borde o tiene muchos cambios/observaciones extensas,
  // Auto cambia TODAS las hojas a Vertical cuando la comanda es extensa.
  const heavyChanges =
    estimatedTallestMm > 196 ||
    maxDishChanges >= 5 ||
    maxWrappedChangeLines >= 4 ||
    (maxDishChanges >= 3 && maxObsChars > 45) ||
    maxObsChars > 80 ||
    totalCourses > 29;

  const resolvedOrientation: "landscape" | "portrait" =
    mode === "auto" ? (heavyChanges ? "portrait" : "landscape") : mode;

  if (resolvedOrientation === "landscape") {
    const columnsCount = layout?.columnsPerPage ?? 4;
    const ticketWidthMm = layout?.ticketWidthMm ?? 60;
    const gapMm = layout?.columnGapMm ?? 4.5;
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
      lineHeight: 1.15,
      rowPadPx: layout?.rowPaddingPx ?? 1.8,
      obsBoxHeightMm: layout?.obsMinHeightMm ?? 34,
      heavyChanges,
      layout,
    };
  }

  const columnsCount = Math.min(layout?.columnsPerPage ?? 3, 3);
  const ticketWidthMm = layout?.ticketWidthMm ?? 60;
  const gapMm = layout?.columnGapMm ?? 4.5;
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
    lineHeight: 1.17,
    rowPadPx: layout?.rowPaddingPx ?? 2.1,
    obsBoxHeightMm: layout?.obsMinHeightMm ?? 34,
    heavyChanges,
    layout,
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

export function buildAdaptivePrintCss(spec: AdaptivePrintSpec): string {
  const pageSize = spec.isLandscape ? "letter landscape" : "letter portrait";
  const pageMargin = `${spec.layout?.pageMarginMm ?? 6}mm`;
  const surnamePt = spec.layout?.headerFontPt ?? Math.min(11.4, Number((spec.fontSizePt + 3.5).toFixed(1)));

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
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
    }
    .print-sheet {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(${spec.columnsCount}, ${spec.ticketWidthMm}mm);
      justify-content: center;
      align-items: start;
      gap: ${spec.gapMm}mm;
      break-inside: avoid;
      page-break-inside: avoid;
      page-break-after: always;
      break-after: page;
    }
    .print-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .ticket {
      width: ${spec.ticketWidthMm}mm;
      height: auto;
      border: 0.8pt solid #18181b;
      border-radius: 1mm;
      padding: 1.6mm;
      display: flex;
      flex-direction: column;
      justify-content: flex-start;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ticket-header {
      border-bottom: ${spec.layout?.innerBoxes === false ? "0" : "0.8pt solid #18181b"};
      padding-bottom: 1.1mm;
      margin-bottom: 0.9mm;
    }
    .ticket-brand {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 6.9pt;
      font-weight: 700;
      line-height: 1.18;
      color: #18181b;
    }
    .ticket-guest-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 1.5mm;
      margin-top: 0.5mm;
    }
    .ticket-surname {
      font-size: ${surnamePt}pt;
      font-weight: 800;
      line-height: 1.08;
      text-transform: uppercase;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ticket-hour {
      font-size: 7.9pt;
      font-weight: 700;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .ticket-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: ${spec.ticketWidthMm < 52 ? "6.5pt" : "6.8pt"};
      margin-top: 0.7mm;
      gap: 1.1mm;
      color: #18181b;
      white-space: nowrap;
    }
    .ticket-pax {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 0.7mm;
    }
    .ticket-pax-label {
      font-size: ${spec.ticketWidthMm < 52 ? "6.5pt" : "6.9pt"};
      font-weight: 700;
    }
    .ticket-pax-badge {
      display: inline-block;
      border: 1pt solid #000000;
      padding: 0.4mm 1.6mm;
      border-radius: 0.8mm;
      font-size: 12.5pt;
      font-weight: 900;
      line-height: 1;
      color: #000000;
      background: #ffffff;
    }
    .ticket-waiter {
      flex: 1 1 auto;
      min-width: 0;
      display: inline-flex;
      align-items: baseline;
      gap: 0.7mm;
    }
    .ticket-waiter-val {
      display: inline-block;
      flex: 1 1 auto;
      min-width: 0;
      border-bottom: 0.6pt solid #52525b;
      padding: 0 0.4mm;
      font-weight: 600;
      overflow-wrap: anywhere;
      white-space: normal;
    }
    .ticket-mesa {
      flex-shrink: 0;
      display: inline-flex;
      align-items: baseline;
      gap: 0.5mm;
    }
    .ticket-mesa-val {
      display: inline-block;
      width: ${spec.ticketWidthMm < 52 ? "6mm" : "7mm"};
      border-bottom: 0.6pt solid #52525b;
    }
    table.courses {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      font-size: ${spec.fontSizePt}pt;
      line-height: ${spec.lineHeight};
    }
    table.courses tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table.courses th {
      border-bottom: 0.8pt solid #18181b;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 6.1pt;
      font-weight: 700;
      text-transform: uppercase;
      padding: ${spec.rowPadPx}px 1.5px;
    }
    table.courses td {
      padding: ${spec.rowPadPx}px 1.6px;
      vertical-align: middle;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    table.courses td.col-dish, table.courses td.col-change {
      border-bottom: 0.45pt solid #d4d4d8;
    }
    tr.sec-row td:not(.col-box) {
      background: #18181b;
      color: #ffffff;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: ${spec.secFontSizePt}pt;
      font-weight: 700;
      text-align: center;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      padding: ${Math.max(1.6, Number((spec.rowPadPx - 0.1).toFixed(1)))}px 1.8px;
      border-bottom: 0.6pt solid #18181b;
    }
    tr.has-change td.col-dish,
    tr.has-change td.col-change {
      background: #f4f4f5;
    }
    td.col-dish {
      width: 44%;
      overflow-wrap: ${spec.layout?.wrapDishNames === false ? "normal" : "anywhere"};
      white-space: ${spec.layout?.wrapDishNames === false ? "nowrap" : "normal"};
      ${spec.layout?.wrapDishNames === false ? "overflow: hidden; text-overflow: ellipsis;" : ""}
    }
    td.col-change {
      width: 28%;
      font-weight: 700;
      word-break: break-word;
    }
    td.col-box {
      width: 14%;
      border-left: 0.6pt solid #18181b;
      text-align: center;
      white-space: nowrap;
    }
    th.lane-heading {
      border-left: 0.6pt solid #18181b;
      font-size: 5.2pt;
    }
    ${spec.layout?.checkColumnStyle === "boxes" ? `.chk-sq {
      display: inline-block;
      width: 2.8mm;
      height: 2.8mm;
      border: 0.5pt solid #18181b;
    }` : ""}
    .ticket-obs {
      min-height: ${spec.obsBoxHeightMm}mm;
      border-top: ${spec.layout?.innerBoxes === false ? "0" : "0.8pt solid #18181b"};
      padding-top: 1.1mm;
      margin-top: 0.9mm;
      font-size: 7pt;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ticket-obs-title {
      font-weight: 700;
      font-size: 6.8pt;
      margin: 0 0 0.7mm 0;
    }
    .ticket-obs-text {
      font-weight: 700;
      font-size: 7.7pt;
      line-height: 1.18;
      margin: 0 0 0.9mm 0;
      word-break: break-word;
    }
  `;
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
      window.alert(error instanceof Error ? error.message : "No se pudo preparar la impresión.");
      cleanup();
      return;
    }
    window.setTimeout(() => {
      try {
        if (Array.from(doc.querySelectorAll(".ticket")).some((ticket) => ticket.getBoundingClientRect().height > maxHeightPx + 1)) {
          window.alert("Una comanda excede la altura imprimible. Cambia la orientación o reduce el tamaño de letra antes de imprimir.");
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
  const maxHeightPx = ((spec.isLandscape ? 215.9 : 279.4) - 2 * (spec.layout?.pageMarginMm ?? 6)) * 96 / 25.4;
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
    // Fallback seguro en iframe aislado si el navegador bloquea ventanas emergentes
    triggerIframePrint(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)}</title>
  <style>${css}</style>
</head>
<body>${bodyHtml}</body>
</html>`, maxHeightPx);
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
        .map((c) => {
          const surname = formatTicketSurname(c.huesped, effectiveSpec.layout?.showHonorific ?? false);
          const rawWaiter =
            c.mesero?.trim() ||
            c.dessert_board?.server_name?.trim() ||
            "";
          const waiterName = /^_+$/.test(rawWaiter) ? "" : rawWaiter;
          const paxClean = Math.max(1, Math.round(Number(c.pax) || 1));
          const obsLines = getObservationsText(c).filter(Boolean);

          const rowsHtml = groupedSections
            .map(([secName, dishes]) => {
              const secRow = `<tr class="sec-row"><td colspan="2">${escapeHtml(secName)}</td><td class="col-box"></td><td class="col-box"></td></tr>`;
              const dishRows = dishes
                .map((d) => {
                  const rawChange = getDishChangeLabel(c, d);
                  const formattedChange = rawChange
                    ? rawChange.startsWith("*")
                      ? rawChange
                      : `* ${rawChange}`
                    : "";
                  return `<tr class="${formattedChange ? "has-change" : ""}">
                    <td class="col-dish">${escapeHtml(d.platillo)}</td>
                    <td class="col-change">${escapeHtml(formattedChange)}</td>
                    <td class="col-box">${effectiveSpec.layout?.checkColumnStyle === "boxes" ? '<span class="chk-sq"></span>' : ""}</td>
                    <td class="col-box">${effectiveSpec.layout?.checkColumnStyle === "boxes" ? '<span class="chk-sq"></span>' : ""}</td>
                  </tr>`;
                })
                .join("");
              return secRow + dishRows;
            })
            .join("");

          return `<div class="ticket">
            <div class="ticket-header">
              <div class="ticket-brand">
                <span>${escapeHtml(headerTitle)}</span>
              </div>
              <div class="ticket-guest-row">
                <span class="ticket-surname">${escapeHtml(surname)}</span>
                <span class="ticket-hour">${escapeHtml(formatTicketTime(c.hora, effectiveSpec.layout?.timeFormat ?? "12h"))}</span>
              </div>
              <div class="ticket-meta">
                <span class="ticket-pax"><span class="ticket-pax-label">PAX:</span><span class="ticket-pax-badge">${escapeHtml(String(paxClean))}</span></span>
                <span class="ticket-waiter"><span>MESERO:</span><span class="ticket-waiter-val">${waiterName ? escapeHtml(waiterName) : "&nbsp;"}</span></span>
                <span class="ticket-mesa"><span>MESA:</span><span class="ticket-mesa-val">&nbsp;</span></span>
              </div>
            </div>
            <table class="courses">
              <thead>
                <tr>
                  <th style="width:44%;text-align:left;">CURSO</th>
                  <th style="width:28%;text-align:left;">CAMBIO</th>
                  <th class="lane-heading" style="width:14%;text-align:center;">TRAB</th>
                  <th class="lane-heading" style="width:14%;text-align:center;">SALE</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
            <div class="ticket-obs">
              <p class="ticket-obs-title">OBSERVACIONES:</p>
              ${
                obsLines.length > 0
                  ? `<p class="ticket-obs-text">${escapeHtml(obsLines.join(" / "))}</p>`
                  : ""
              }
            </div>
          </div>`;
        })
        .join("");

      return `<div class="print-sheet">${cards}</div>`;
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

  const rowsHtml = groupedSections
    .map(([secName, dishes]) => {
      const secRow = `<tr class="sec-row"><td colspan="2">${escapeHtml(secName)}</td><td class="col-box"></td><td class="col-box"></td></tr>`;
      const dishRows = dishes
        .map(
          (d) => `<tr>
            <td class="col-dish">${escapeHtml(d.platillo)}</td>
            <td class="col-change"></td>
            <td class="col-box">${effectiveSpec.layout?.checkColumnStyle === "boxes" ? '<span class="chk-sq"></span>' : ""}</td>
            <td class="col-box">${effectiveSpec.layout?.checkColumnStyle === "boxes" ? '<span class="chk-sq"></span>' : ""}</td>
          </tr>`
        )
        .join("");
      return secRow + dishRows;
    })
    .join("");

  const slots = Array.from(
    { length: effectiveSpec.columnsCount },
    (_, idx) => idx + 1
  );
  const ticketsHtml = slots
    .map(
      (slot) => `<div class="ticket">
        <div class="ticket-header">
          <div class="ticket-brand">
            <span>${escapeHtml(headerTitle)}</span>
            <span>#${slot}</span>
          </div>
          <div class="ticket-guest-row">
            <span class="ticket-surname">__________</span>
            <span class="ticket-hour">____</span>
          </div>
          <div class="ticket-meta">
            <span class="ticket-pax"><span class="ticket-pax-label">PAX:</span><span class="ticket-pax-badge">&nbsp;&nbsp;</span></span>
            <span class="ticket-waiter"><span>MESERO:</span><span class="ticket-waiter-val">&nbsp;</span></span>
            <span class="ticket-mesa"><span>MESA:</span><span class="ticket-mesa-val">&nbsp;</span></span>
          </div>
        </div>
        <table class="courses">
          <thead>
            <tr>
              <th style="width:44%;text-align:left;">CURSO</th>
              <th style="width:28%;text-align:left;">CAMBIO</th>
              <th class="lane-heading" style="width:14%;text-align:center;">TRAB</th>
              <th class="lane-heading" style="width:14%;text-align:center;">SALE</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="ticket-obs">
          <p class="ticket-obs-title">OBSERVACIONES:</p>
        </div>
      </div>`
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
