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

const pad2 = (n: number): string => String(n).padStart(2, '0');

const normalizeYear = (rawYear: number): number => {
  if (rawYear < 100) return 2000 + rawYear;
  return rawYear;
};

const isValidYMD = (year: number, month: number, day: number): boolean => {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day, 12, 0, 0);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
};

/**
 * Extrae una fecha ISO (YYYY-MM-DD) desde el nombre de un archivo PDF/Excel,
 * sin usar `new Date(dateStr)` para evitar desfases UTC-5/UTC-6.
 */
export function extractDateFromFilename(
  fileName: string,
  fallbackYear = 2026
): string | null {
  if (!fileName) return null;

  const baseName = fileName.replace(/\.[a-z0-9]+$/i, '');
  const clean = baseName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  // 1. YYYY-MM-DD or YYYY_MM_DD or YYYY/MM/DD
  const isoMatch = clean.match(/\b(20\d{2})[-_/.\s](\d{1,2})[-_/.\s](\d{1,2})\b/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (isValidYMD(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // 2. DD-MM-YYYY or DD_MM_YYYY or DD-MM-YY or DD_MM_YY
  const dmyMatch = clean.match(/\b(\d{1,2})[-_/.](\d{1,2})[-_/.](\d{2,4})\b/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = normalizeYear(Number(dmyMatch[3]));
    if (isValidYMD(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  // 3. "03 diciembre", "3 dic 2026", "03_diciembre_26", "03 de diciembre"
  const monthNamesPattern = Object.keys(SPANISH_MONTHS)
    .sort((a, b) => b.length - a.length)
    .join('|');
  const spanishRegex = new RegExp(
    `\\b(\\d{1,2})(?:\\s*de|\\s+|[-_.]+)(${monthNamesPattern})(?:(?:\\s*de|\\s+|[-_.]+)(\\d{2,4}))?\\b`,
    'i'
  );
  const spanishMatch = clean.match(spanishRegex);
  if (spanishMatch) {
    const day = Number(spanishMatch[1]);
    const month = SPANISH_MONTHS[spanishMatch[2].toLowerCase()];
    const year = spanishMatch[3] ? normalizeYear(Number(spanishMatch[3])) : fallbackYear;
    if (month && isValidYMD(year, month, day)) {
      return `${year}-${pad2(month)}-${pad2(day)}`;
    }
  }

  return null;
}

/**
 * Formatea una fecha YYYY-MM-DD en español (ej. "Jueves, 3 de diciembre")
 * usando mediodía local (12:00:00) para evitar retroceder 1 día en UTC-5/UTC-6.
 */
export function formatSafeDateEs(dateStr: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) {
    return dateStr || '';
  }
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const safeDate = new Date(y, m - 1, d, 12, 0, 0);
  const formatted = safeDate.toLocaleDateString('es-MX', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}
