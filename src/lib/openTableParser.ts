import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  sanitizeAllergyText,
  sanitizeCelebrationText,
} from "@/lib/allergyResolver";
import { DEFAULT_TIMEZONE, getTodayInTimeZone } from "@/lib/timezone";
import {
  cleanRoomValue,
  cleanWaiterValue,
} from "@/lib/closureNormalizer";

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

const pad2 = (n: number): string => String(n).padStart(2, "0");

export interface OpenTableHeaderInfo {
  isOpenTableReport: boolean;
  serviceDate: string; // YYYY-MM-DD extracted ONLY from Page 1 header
  headerTotalPax: number | null;
  headerTotalGroups: number | null;
  turnoLabel: string;
}

export interface DeterministicOpenTableReservation {
  reservation_time: string;
  hora_24: string;
  turno: "comida" | "cena";
  pax: number;
  guest_name: string;
  table_number: string;
  status: "SENTADA" | "CANCELADA" | "NO_SHOW";
  raw_status: string;
  category: string;
  discount_percent: number;
  vip_tags: string[];
  room_number: string;
  waiter: string;
  allergies: string;
  celebrations: string;
  bebida: string;
  barra: string;
  prepayment: string;
  notes: string;
  explicit_beverage_amount: number;
}

export interface ExtractedOpenTablePdf {
  page1Text: string;
  fullText: string;
  cleanedTextForAI: string;
  header: OpenTableHeaderInfo;
  deterministicReservations: DeterministicOpenTableReservation[];
}

export function matchesOpenTableHeaderTotals(
  header: OpenTableHeaderInfo,
  reservations: Array<Pick<DeterministicOpenTableReservation, "guest_name" | "pax">>
): boolean {
  if (
    header.headerTotalGroups === null ||
    header.headerTotalPax === null ||
    reservations.length !== header.headerTotalGroups ||
    reservations.some((reservation) => !reservation.guest_name.trim() || reservation.pax <= 0)
  ) {
    return false;
  }
  return reservations.reduce((total, reservation) => total + reservation.pax, 0) ===
    header.headerTotalPax;
}

export async function extractPdfPagesText(
  pdfBytes: Uint8Array
): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    path.join(
      process.cwd(),
      "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"
    )
  ).href;

  const loadingTask = pdfjs.getDocument({
    data: pdfBytes,
    useSystemFonts: true,
  });
  const pdfDoc = await loadingTask.promise;

  const pages: string[] = [];
  for (let p = 1; p <= pdfDoc.numPages; p += 1) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();

    type PositionedItem = { str: string; x: number; y: number };
    const items: PositionedItem[] = [];

    for (const raw of content.items) {
      if (!("str" in raw)) continue;
      const text = raw.str.trim();
      if (!text) continue;
      const transform = Array.isArray(raw.transform) ? raw.transform : [1, 0, 0, 1, 0, 0];
      items.push({
        str: text,
        x: Number(transform[4]) || 0,
        y: Number(transform[5]) || 0,
      });
    }

    // Ordenar de arriba hacia abajo (Y descendente) y agrupar renglones visuales (±3pt)
    items.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 3) return b.y - a.y;
      return a.x - b.x;
    });

    const lines: Array<{ y: number; parts: PositionedItem[] }> = [];
    for (const it of items) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) <= 3) {
        last.parts.push(it);
      } else {
        lines.push({ y: it.y, parts: [it] });
      }
    }

    const pageLines = lines.map((ln) => {
      ln.parts.sort((a, b) => a.x - b.x);
      return ln.parts.map((pt) => pt.str).join(" ");
    });

    pages.push(pageLines.join("\n"));
  }

  return pages;
}

function inferYearFromStatusDates(fullText: string, fallbackYear: number): number {
  const counts = new Map<number, number>();
  const statusRegex =
    /\b(?:Reservado|Confirmad[oa]|Pagad[oa]|Finalizada|Sentad[oa]|Cancelad[oa])\s+\d{1,2}\/\d{1,2}\/(\d{2,4})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = statusRegex.exec(fullText)) !== null) {
    const rawY = Number(m[1]);
    const y = rawY < 100 ? 2000 + rawY : rawY;
    if (y >= 2024 && y <= 2035) {
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
  }

  if (counts.size === 0) return fallbackYear;
  let bestYear = fallbackYear;
  let bestCount = -1;
  for (const [yr, cnt] of counts.entries()) {
    if (cnt > bestCount || (cnt === bestCount && yr > bestYear)) {
      bestYear = yr;
      bestCount = cnt;
    }
  }
  return bestYear;
}

export function extractOpenTableHeaderInfo(
  page1Text: string,
  fullText: string,
  fallbackYear: number
): OpenTableHeaderInfo {
  const headerSlice = page1Text.slice(0, 1400);
  const normHeader = headerSlice
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const isOpenTableReport =
    normHeader.includes("opentable") ||
    /\b\d+\s+come[n]?sales\b/i.test(normHeader) ||
    /\b\d+\s+grupos\b/i.test(normHeader);

  const year = inferYearFromStatusDates(fullText, fallbackYear);
  let serviceDate = "";

  // Patrón 1: "<día_semana>, <día> de <mes> [de YYYY]" (ej. "viernes, 4 de diciembre")
  const p1 = normHeader.match(
    /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)\s*,?\s*(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+(?:de\s+)?(20\d{2}))?\b/
  );
  if (p1) {
    const d = Number(p1[1]);
    const m = SPANISH_MONTHS[p1[2]];
    const y = p1[3] ? Number(p1[3]) : year;
    if (m && d >= 1 && d <= 31) {
      serviceDate = `${y}-${pad2(m)}-${pad2(d)}`;
    }
  }

  // Patrón 2: "Le Chique <día> <d> de <mes_corto>" (ej. "Le Chique vie 4 de dic")
  if (!serviceDate) {
    const p2 = normHeader.match(
      /le\s+chique\s+[a-z.]+\s+(\d{1,2})\s+de\s+(enero|ene|febrero|feb|marzo|mar|abril|abr|mayo|may|junio|jun|julio|jul|agosto|ago|septiembre|setiembre|sep|sept|octubre|oct|noviembre|nov|diciembre|dic)\b/
    );
    if (p2) {
      const d = Number(p2[1]);
      const m = SPANISH_MONTHS[p2[2]];
      if (m && d >= 1 && d <= 31) {
        serviceDate = `${year}-${pad2(m)}-${pad2(d)}`;
      }
    }
  }

  const paxMatch = headerSlice.match(/(\d+)\s+Come[n]?sales/i);
  const groupsMatch = headerSlice.match(/(\d+)\s+grupos/i);
  const turnoMatch = headerSlice.match(/Turno\s+\d+/i);

  return {
    isOpenTableReport,
    serviceDate,
    headerTotalPax: paxMatch ? Number(paxMatch[1]) : null,
    headerTotalGroups: groupsMatch ? Number(groupsMatch[1]) : null,
    turnoLabel: turnoMatch ? turnoMatch[0] : "",
  };
}

/**
 * Corta bitácoras históricas de visitas pasadas dentro de "Notas generales"
 * (ej. "04 mayo 26", "07 febrero 2026", "20/05/25", "18 Mayo 24", "2da visita 26-12-16").
 */
export function trimHistoricalGuestNotes(blockText: string): string {
  const lines = blockText.split(/\r?\n/);
  const out: string[] = [];
  let inGeneralNotes = false;
  let sawFirstFechaInNotes = false;
  let inHistoricalNotes = false;

  const historicalLineRegex =
    /^\s*(?:[-*•]\s*)?(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\d{1,2}\s+(?:de\s+)?(?:ene|enero|feb|febrero|mar|marzo|abr|abril|may|mayo|jun|junio|jul|julio|ago|agosto|sep|sept|septiembre|oct|octubre|nov|noviembre|dic|diciembre)\s+\d{2,4}\b|\d+\s*(?:ra|da|ta|va|a|o)?\s*visita\b|visitas?\s+anteriores?\b)/i;

  const sectionHeaderRegex =
    /^\s*(?:Notas de la visita|Preferencias de comida y bebida|Eventos especiales|Solicitudes del cliente|Relaci[oó]n especial)\b/i;

  for (const line of lines) {
    if (/^\s*Notas generales\b/i.test(line)) {
      inGeneralNotes = true;
      sawFirstFechaInNotes = false;
      inHistoricalNotes = false;
      out.push(line);
      continue;
    }

    if (inGeneralNotes && sectionHeaderRegex.test(line)) {
      inGeneralNotes = false;
      inHistoricalNotes = false;
      out.push(line);
      continue;
    }

    if (inGeneralNotes) {
      if (/^\s*Fecha\s*:/i.test(line)) {
        if (sawFirstFechaInNotes) {
          inHistoricalNotes = true;
          continue;
        }
        sawFirstFechaInNotes = true;
      } else if (historicalLineRegex.test(line)) {
        inHistoricalNotes = true;
        continue;
      }
      if (inHistoricalNotes) continue;
    }

    out.push(line);
  }

  return out.join("\n");
}

function to24Hour(rawTime: string): string {
  const s = rawTime.trim();
  const ampm = s.match(/(\d{1,2}):(\d{2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = ampm[2];
    const isPm = /p/i.test(ampm[3]);
    if (isPm && h < 12) h += 12;
    if (!isPm && h === 12) h = 0;
    return `${pad2(h)}:${m}`;
  }
  const hhmm = s.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) return `${pad2(Number(hhmm[1]))}:${hhmm[2]}`;
  return "18:00";
}

function cleanGuestName(raw: string): string {
  let clean = raw
    .replace(/^(?:sr\.?|sra\.?|srta\.?|mr\.?|mrs\.?|ms\.?|dr\.?|dra\.?)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();

  clean = clean
    .replace(/\b(?:Con\s*fi\s*r?\s*ma\s*do|Con\s*fi|Confir\w*|Confirmad[oa]|Re\s*ser\s*va\s*do|Reser\w*|Fi\s*na\s*li\s*za\s*da|Finali\w*|Pa\s*ga\s*do|Sen\s*ta\s*do|rmado|rvado|Notas\s+generales|Notas\s+de\s+la\s+visita|Solicitudes\s+del\s+cliente)\b.*$/gi, "")
    .replace(/\b(?:CON|FI|RMADO|RVADO|HAB|RESERVO)\b/gi, "")
    .trim();

  const cutMarkers = [
    /\s+(?:Notas\s+generales)\b/i,
    /\s+(?:Notas\s+de\s+la\s+visita)\b/i,
    /\s+(?:Solicitudes\s+del\s+cliente)\b/i,
    /\s+(?:Eventos\s+especiales)\b/i,
    /\s+(?:Preferencias\s+de\s+comida(?:\s+y\s+bebida)?)\b/i,
    /\s+(?:Relaci[oó]n\s+especial)\b/i,
    /\s+\+?[1-9]\d{7,14}\b/,
    /\s+(?:(?:sr|sra|mr|mrs)\.?)[\s.]/i,
  ];
  for (const marker of cutMarkers) {
    clean = clean.replace(marker, " ");
  }

  for (const table of [
    "11", "14", "20", "21", "30", "40", "41", "50", "51", "52", "53",
    "privado", "priv", "chef", "mesa chef",
  ]) {
    const re = new RegExp(`\\s+${table.replace(/\s+/g, "\\s+")}(?=\\s|$)`, "i");
    clean = clean.replace(re, " ");
  }

  return clean.replace(/\s+/g, " ").trim();
}

function isIgnoredEmptyValue(val: string): boolean {
  const norm = val
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[.:-]/g, "")
    .trim();
  return (
    !norm ||
    norm === "ninguna" ||
    norm === "ninguno" ||
    norm === "no mencionan" ||
    norm === "no menciona" ||
    norm === "sin alergias" ||
    norm === "sin restricciones" ||
    norm === "na" ||
    norm === "n/a" ||
    norm === "no"
  );
}

function sumExplicitMoneyAmounts(text: string): number {
  let sum = 0;
  const regex = /\$\s*([\d,]+(?:\.\d{1,2})?)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const val = Number(m[1].replaceAll(",", ""));
    if (Number.isFinite(val) && val > 0) {
      sum += val;
    }
  }
  return sum;
}

const KNOWN_TABLES = new Set([
  "10",
  "11",
  "12",
  "14",
  "20",
  "21",
  "30",
  "40",
  "41",
  "50",
  "51",
  "52",
  "53",
  "PRIV",
  "PRIVADO",
  "CHEF",
  "MESA CHEF",
]);

function normalizeTableLabel(raw: string): string {
  const up = raw.trim().toUpperCase();
  if (up === "PRIV" || up === "PRIVADO") return "Priv";
  if (up === "CHEF" || up === "MESA CHEF") return "Chef";
  return raw.trim();
}

export function parseOpenTableReservationsDeterministic(
  pagesText: string[]
): {
  cleanedTextForAI: string;
  reservations: DeterministicOpenTableReservation[];
} {
  const rawFull = pagesText.join("\n");
  const lines = rawFull.split(/\r?\n/);

  // Detectar inicio de cada reserva: ej. "6:00 p.m. 2 Nombre Apellido 50 Reservado"
  // o "18:00 2 Nombre Apellido Priv Finalizada"
  const rowStartRegex =
    /^(\d{1,2}:\d{2}\s*(?:a\.?\s*m\.?|p\.?\s*m\.?)?)\s+(\d{1,2})\s+(.+)$/i;

  interface RawBlock {
    timeStr: string;
    pax: number;
    restHeader: string;
    bodyLines: string[];
  }

  const blocks: RawBlock[] = [];
  let current: RawBlock | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Ignorar encabezados de página repetidos
    if (
      /^OpenTable\b/i.test(trimmed) ||
      /^Le Chique\s+\w+\s+\d{1,2}\s+de\b/i.test(trimmed) ||
      /^\d+\s+Come[n]?sales\s+\d+\s+grupos/i.test(trimmed) ||
      /^HORA\s+TAM\.?\s+NOMBRE/i.test(trimmed)
    ) {
      continue;
    }

    const startMatch = trimmed.match(rowStartRegex);
    // Evitar confundir "*Hora:* 6:00 p.m." porque esta regex exige que la línea empiece con la hora seguida de entero PAX y nombre
    if (startMatch && !trimmed.toLowerCase().startsWith("hora")) {
      const candidatePax = Number(startMatch[2]);
      const candidateRest = startMatch[3].trim();
      if (candidatePax >= 1 && candidatePax <= 30 && /[a-zA-ZáéíóúÁÉÍÓÚñÑ]/.test(candidateRest)) {
        if (current) blocks.push(current);
        current = {
          timeStr: startMatch[1].trim(),
          pax: candidatePax,
          restHeader: candidateRest,
          bodyLines: [],
        };
        continue;
      }
    }

    if (current) {
      current.bodyLines.push(trimmed);
    }
  }
  if (current) blocks.push(current);

  const cleanedBlocksForAI: string[] = [];
  const reservations: DeterministicOpenTableReservation[] = [];

  for (const b of blocks) {
    // Parsear restHeader: "<Guest Name> [Table] [Status ...]"
    let headerWork = b.restHeader;
    let rawStatus = "Reservado";

    const statusMatch = headerWork.match(
      /\b(Con\s*fi\s*r?\s*ma\s*do|Con\s*fi|Confir\w*|Reservad[oa]|rvado|Confirmad[oa]|rmado|Pagad[oa]|Finalizada|lizada|Sentad[oa]|tado|Cancelad[oa]|Cancelled|No[\s-]?Show|Ausente)\b.*$/i
    );
    if (statusMatch && statusMatch.index !== undefined) {
      rawStatus = statusMatch[1];
      headerWork = headerWork.slice(0, statusMatch.index).trim();
    }

    let tableNumber = "";
    // Revisar si el último token antes del estatus es una mesa conocida
    const tableTailMatch = headerWork.match(
      /\s+(10|11|12|14|20|21|30|40|41|50|51|52|53|Priv(?:ado)?|Mesa\s+Chef|Chef)$/i
    );
    if (tableTailMatch && tableTailMatch.index !== undefined) {
      tableNumber = normalizeTableLabel(tableTailMatch[1]);
      headerWork = headerWork.slice(0, tableTailMatch.index).trim();
    }

    // Si la mesa quedó en la primera línea del body
    if (!tableNumber && b.bodyLines.length > 0) {
      const firstBody = b.bodyLines[0].trim();
      const bodyTable = firstBody.match(/^(10|11|12|14|20|21|30|40|41|50|51|52|53|Priv(?:ado)?|Mesa\s+Chef|Chef)(?:\s+(?:Reservad[oa]|Confirmad[oa]|Con\s*fi(?:\s*r?\s*ma\s*do)?|Finalizada|Sentad[oa]|Pagad[oa]))?$/i);
      if (bodyTable && KNOWN_TABLES.has(bodyTable[1].toUpperCase())) {
        tableNumber = normalizeTableLabel(bodyTable[1]);
        b.bodyLines.shift();
      }
    }

    const guestName = cleanGuestName(headerWork) || "Mesa Reservada";
    const trimmedBody = trimHistoricalGuestNotes(b.bodyLines.join("\n"));
    cleanedBlocksForAI.push(
      `RESERVA: ${b.timeStr} | PAX: ${b.pax} | HUÉSPED: ${guestName} | MESA: ${tableNumber || "S/M"} | ESTATUS: ${rawStatus}\n${trimmedBody}`
    );

    const statusUpper = rawStatus.toUpperCase();
    const status: DeterministicOpenTableReservation["status"] =
      statusUpper.includes("CANCEL")
        ? "CANCELADA"
        : statusUpper.includes("NO") && statusUpper.includes("SHOW")
          ? "NO_SHOW"
          : "SENTADA";

    // Extraer secciones etiquetadas
    const extractSectionValue = (label: RegExp): string => {
      const match = trimmedBody.match(label);
      if (!match || match.index === undefined) return "";
      const afterLabel = trimmedBody
        .slice(match.index + match[0].length)
        .replace(/^[\s:·-]*/, "");
      const nextLabel = afterLabel.search(
        /\s+(?=(?:Alergias?|Celebraci[oó]n|Habitaci[oó]n|Hab\.?|Reserv[oó]|Mesero|Bebidas?|Barra|Comentarios?)\s*:)/i
      );
      return (nextLabel >= 0 ? afterLabel.slice(0, nextLabel) : afterLabel)
        .split(/\r?\n/, 1)[0]
        .trim();
    };
    const prefValue = extractSectionValue(/Preferencias de comida y bebida/i);
    const allergyValue = extractSectionValue(/Alergias?\s*:/i);
    const allergyParts: string[] = [];
    if (prefValue && !isIgnoredEmptyValue(prefValue)) {
      allergyParts.push(sanitizeAllergyText(prefValue));
    }
    if (allergyValue && !isIgnoredEmptyValue(allergyValue)) {
      const cleanedField = sanitizeAllergyText(allergyValue);
      if (
        cleanedField &&
        !allergyParts.some((p) => p.toLowerCase().includes(cleanedField.toLowerCase()))
      ) {
        allergyParts.push(cleanedField);
      }
    }

    const celebParts: string[] = [];
    const evValue = extractSectionValue(/Eventos especiales/i);
    const requestValue = extractSectionValue(/Solicitudes del cliente/i);
    const celebrationValue = extractSectionValue(/Celebraci[oó]n\s*:/i);
    for (const cand of [evValue, celebrationValue]) {
      if (cand && !isIgnoredEmptyValue(cand)) {
        const cClean = sanitizeCelebrationText(cand);
        if (
          cClean &&
          !celebParts.some((x) => x.toLowerCase() === cClean.toLowerCase())
        ) {
          celebParts.push(cClean);
        }
      }
    }
    if (
      requestValue &&
      /anniversary|aniversario|birthday|cumple|honeymoon|luna de miel|celebrat/i.test(
        requestValue
      )
    ) {
      const cClean = sanitizeCelebrationText(requestValue);
      if (
        cClean &&
        !celebParts.some((x) => x.toLowerCase() === cClean.toLowerCase())
      ) {
        celebParts.push(cClean);
      }
    }

    // Habitación, Mesero, Bebida, Barra, Prepagos (solo espacio horizontal tras ':' para no saltar de renglón)
    const habMatch = trimmedBody.match(
      /(?:Habitaci[oó]n|Hab\.?)[ \t]*:[ \t]*([^\r\n·|]*)/i
    );
    const roomNumber = cleanRoomValue(habMatch?.[1] ?? "");

    const waiterMatch = trimmedBody.match(
      /(?:^|[\r\n]|\s)Mesero[ \t]*:[ \t]*([^\r\n·|]*)/i
    );
    const waiter = cleanWaiterValue(waiterMatch?.[1] ?? "");

    const bebidaMatch = trimmedBody.match(
      /(?:^|[\r\n]|\s)Bebidas?[ \t]*:[ \t]*([^\r\n|]*)/i
    );
    let bebida =
      bebidaMatch?.[1] && !isIgnoredEmptyValue(bebidaMatch[1])
        ? bebidaMatch[1].trim()
        : "";
    if (/^(?:barra|lugar|pago|aut|comentarios?|notas?)\s*:/i.test(bebida)) {
      bebida = "";
    }

    const barraMatch = trimmedBody.match(
      /(?:^|[\r\n]|\s)Barra[ \t]*:[ \t]*([^\r\n|]*)/i
    );
    let barra =
      barraMatch?.[1] && !isIgnoredEmptyValue(barraMatch[1])
        ? barraMatch[1].trim()
        : "";
    if (/^(?:bebidas?|lugar|pago|aut|comentarios?|notas?)\s*:/i.test(barra)) {
      barra = "";
    }

    const autMatch = trimmedBody.match(/\b(AUT[^\n]*\$[\d,]+(?:\.\d{1,2})?)/i);
    const prepayment = autMatch?.[1]?.trim() ?? "";

    // Categoría, VIP y Descuento
    const vipTags: string[] = [];
    let discountPercent = 0;

    if (/MDC\s*25\s*%/i.test(trimmedBody)) {
      discountPercent = 25;
      vipTags.push("MDC 25%");
    } else {
      const discMatch = trimmedBody.match(/\b(\d{1,2})\s*%\s*(?:desc|mdc)/i);
      if (discMatch) discountPercent = Number(discMatch[1]) || 0;
    }

    for (const tag of [
      "BLUE DIAMOND",
      "DIAMANTE AZUL",
      "APAPAXOA",
      "SOCIOS PLATA",
      "Alert the Manager",
    ]) {
      if (new RegExp(tag.replace(/\s+/g, "\\s+"), "i").test(trimmedBody)) {
        vipTags.push(tag);
      }
    }

    let category = "HUÉSPED XCARET";
    if (/\b(?:CDLP|Casa de la Playa)\b/i.test(trimmedBody)) {
      category = "CASA DE LA PLAYA";
    } else if (/^externos?$/i.test(roomNumber) || /\bcliente externo\b/i.test(trimmedBody)) {
      category = "EXTERNO";
    } else if (discountPercent > 0 || vipTags.includes("MDC 25%")) {
      category = "PREFERENTE";
    }

    const hora24 = to24Hour(b.timeStr);
    const [hh, mm] = hora24.split(":").map(Number);
    const turno: "comida" | "cena" =
      (hh || 18) * 60 + (mm || 0) < 17 * 60 + 30 ? "comida" : "cena";

    const notesSummary = [
      ...vipTags,
      prepayment,
      bebida ? `Bebida: ${bebida}` : "",
      barra ? `Barra: ${barra}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    const explicitBevAmount =
      sumExplicitMoneyAmounts(bebida) + sumExplicitMoneyAmounts(barra);

    reservations.push({
      reservation_time: b.timeStr,
      hora_24: hora24,
      turno,
      pax: Math.min(30, Math.max(1, Math.round(b.pax))),
      guest_name: guestName,
      table_number: tableNumber,
      status,
      raw_status: rawStatus,
      category,
      discount_percent: discountPercent,
      vip_tags: vipTags,
      room_number: roomNumber,
      waiter,
      allergies: allergyParts.filter(Boolean).join(" // "),
      celebrations: celebParts.join(" / "),
      bebida,
      barra,
      prepayment,
      notes: notesSummary,
      explicit_beverage_amount: explicitBevAmount,
    });
  }

  return {
    cleanedTextForAI: cleanedBlocksForAI.join("\n\n---\n\n"),
    reservations,
  };
}

export async function extractOpenTablePdfData(
  pdfBytes: Uint8Array,
  fallbackYear =
    Number(getTodayInTimeZone(DEFAULT_TIMEZONE).slice(0, 4)) || 2026
): Promise<ExtractedOpenTablePdf> {
  const pagesText = await extractPdfPagesText(pdfBytes);
  const page1Text = pagesText[0] ?? "";
  const fullText = pagesText.join("\n");
  const header = extractOpenTableHeaderInfo(page1Text, fullText, fallbackYear);
  const { cleanedTextForAI, reservations } =
    parseOpenTableReservationsDeterministic(pagesText);

  return {
    page1Text,
    fullText,
    cleanedTextForAI,
    header,
    deterministicReservations: reservations,
  };
}
