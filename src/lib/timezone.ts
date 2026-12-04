export const DEFAULT_TIMEZONE = "America/Cancun";

const SPANISH_MONTHS: Record<string, number> = {
  enero: 1,
  ene: 1,
  febrero: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  mayo: 5,
  may: 5,
  junio: 6,
  jun: 6,
  julio: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  septiembre: 9,
  setiembre: 9,
  sep: 9,
  sept: 9,
  octubre: 10,
  oct: 10,
  noviembre: 11,
  nov: 11,
  diciembre: 12,
  dic: 12,
};

const SHORT_MONTH_LABELS = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
];

const pad2 = (n: number): string => String(n).padStart(2, "0");

const normalizeYear = (rawYear: number): number => {
  if (rawYear < 100) return 2000 + rawYear;
  return rawYear;
};

const isValidYMD = (year: number, month: number, day: number): boolean => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day, 12, 0, 0);
  return (
    d.getFullYear() === year &&
    d.getMonth() === month - 1 &&
    d.getDate() === day
  );
};

/**
 * Detecta la zona horaria del navegador o devuelve America/Cancun en servidor (nunca UTC).
 */
export function getClientTimeZone(explicitTz?: string | null): string {
  const candidate = (explicitTz ?? "").trim();
  if (candidate) return candidate;
  if (typeof window !== "undefined" && typeof Intl !== "undefined") {
    try {
      const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (resolved && resolved !== "UTC" && resolved !== "Etc/UTC") {
        return resolved;
      }
    } catch {
      // Fallback a America/Cancun
    }
  }
  return DEFAULT_TIMEZONE;
}

/**
 * Devuelve la fecha exacta YYYY-MM-DD en la zona horaria indicada.
 */
export function getTodayInTimeZone(tz: string = getClientTimeZone()): string {
  const safeTz = tz || DEFAULT_TIMEZONE;
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: DEFAULT_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  }
}

/**
 * Obtiene la hora local (0-23) en la zona horaria indicada.
 */
export function getHourInTimeZone(tz: string = getClientTimeZone()): number {
  const safeTz = tz || DEFAULT_TIMEZONE;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      hour: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const hourPart = parts.find((p) => p.type === "hour")?.value ?? "12";
    const parsed = Number(hourPart);
    return Number.isFinite(parsed) ? parsed % 24 : 12;
  } catch {
    return 12;
  }
}

/**
 * Regla de turno nocturno en restaurante:
 * entre 00:00 y 04:59 hora local, el servicio que se está cerrando corresponde al día anterior.
 */
export function getOperationalDateInTimeZone(
  tz: string = getClientTimeZone()
): string {
  const today = getTodayInTimeZone(tz);
  const hour = getHourInTimeZone(tz);
  if (hour >= 0 && hour < 5) {
    return shiftISODate(today, -1);
  }
  return today;
}

/**
 * Parsea YYYY-MM-DD a mediodía local (12:00:00) para evitar desfases UTC-5/UTC-6.
 */
export function parseISODateLocal(dateStr: string): Date {
  const clean = (dateStr ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return new Date();
  }
  const [y, m, d] = clean.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0);
}

/**
 * Suma o resta días a una fecha YYYY-MM-DD sin usar UTC ni .toISOString().
 */
export function shiftISODate(dateStr: string, deltaDays: number): string {
  const clean = (dateStr ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return dateStr;
  const dateObj = parseISODateLocal(clean);
  dateObj.setDate(dateObj.getDate() + deltaDays);
  return `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}-${pad2(
    dateObj.getDate()
  )}`;
}

/**
 * Extrae una fecha ISO (YYYY-MM-DD) desde el nombre de un archivo usando el año vigente en `tz`.
 */
export function extractDateFromFilename(
  fileName: string,
  tz: string = DEFAULT_TIMEZONE
): string | null {
  if (!fileName) return null;

  const fallbackYear =
    Number(getTodayInTimeZone(tz).slice(0, 4)) || 2026;
  const baseName = fileName.replace(/\.[a-z0-9]+$/i, "");
  const clean = baseName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

  // 1. YYYY-MM-DD / YYYY_MM_DD / YYYY.MM.DD
  const isoMatch = clean.match(
    /\b(20\d{2})[-_/.\s](\d{1,2})[-_/.\s](\d{1,2})\b/
  );
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidYMD(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // 2. DD-MM-YYYY / DD_MM_YYYY / DD-MM-YY / DD_MM_YY
  const dmyMatch = clean.match(/\b(\d{1,2})[-_/.](\d{1,2})[-_/.](\d{2,4})\b/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = normalizeYear(Number(dmyMatch[3]));
    if (isValidYMD(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // 3. "03 diciembre", "3 dic 2026", "03_diciembre_26"
  const monthNamesPattern = Object.keys(SPANISH_MONTHS)
    .sort((a, b) => b.length - a.length)
    .join("|");
  const spanishRegex = new RegExp(
    `\\b(\\d{1,2})(?:\\s*de|\\s+|[-_.]+)(${monthNamesPattern})(?:(?:\\s*de|\\s+|[-_.]+)(\\d{2,4}))?\\b`,
    "i"
  );
  const spanishMatch = clean.match(spanishRegex);
  if (spanishMatch) {
    const day = Number(spanishMatch[1]);
    const month = SPANISH_MONTHS[spanishMatch[2].toLowerCase()];
    const year = spanishMatch[3]
      ? normalizeYear(Number(spanishMatch[3]))
      : fallbackYear;
    if (month && isValidYMD(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  return null;
}

/**
 * Formatea YYYY-MM-DD en español (ej. "Jueves, 3 de diciembre") sin desfase UTC.
 */
export function formatSafeDateEs(dateStr: string): string {
  const clean = (dateStr ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return dateStr || "";
  }
  const safeDate = parseISODateLocal(clean);
  const formatted = safeDate.toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

/**
 * Formatea YYYY-MM-DD para eje X / tabla compacta (ej. "03 Dic") mediante split directo sin Date.
 */
export function formatShortDateEs(dateStr: string): string {
  const clean = (dateStr ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return dateStr || "";
  const [, m, d] = clean.split("-");
  const monthIdx = Number(m) - 1;
  const monthLabel = SHORT_MONTH_LABELS[monthIdx] ?? m;
  return `${d} ${monthLabel}`;
}

/**
 * Etiqueta legible para mostrar la zona horaria activa en la barra/pie.
 */
export function formatTimeZoneLabel(tz: string = getClientTimeZone()): string {
  const safeTz = tz || DEFAULT_TIMEZONE;
  if (safeTz === "America/Cancun") {
    return "Cancún (GMT-5)";
  }
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: safeTz,
      timeZoneName: "shortOffset",
    }).formatToParts(new Date());
    const offset = parts.find((p) => p.type === "timeZoneName")?.value ?? "";
    const city = safeTz.split("/").pop()?.replace(/_/g, " ") ?? safeTz;
    return offset ? `${city} (${offset})` : city;
  } catch {
    return "Cancún (GMT-5)";
  }
}
