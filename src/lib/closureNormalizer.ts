import { sanitizeAllergyList, sanitizeCelebrationText } from "@/lib/allergyResolver";
import { sanitizeOfficialDessertBoard } from "@/lib/dessertBoard";
import type {
  ComandaEstado,
  DessertBoardState,
  GuestProfile,
  ShiftComanda,
  Turno,
} from "@/types/ops";

export function firstAssignedTable(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value !== "string" && typeof value !== "number") continue;
    const table = String(value).trim().replace(/^mesa\s+/i, "").trim();
    if (table && !/^(?:s\s*[/.-]?\s*[mn]|sin\s+mesa|ninguna?)$/i.test(table)) {
      return table;
    }
  }
  return "S/N";
}

export function cleanRoomValue(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "";
  const room = String(value).trim()
    .replace(/^(?:hab(?:itaci[oó]n)?\.?)\s*:\s*/i, "")
    .replace(/\s*\b(?:reserv[oó]|mesero|bebidas?|barra|notas)\s*:.*$/i, "")
    .trim();
  return /^(?:hab(?:itaci[oó]n)?\.?|reserv[oó]|s\s*[/.-]?\s*[mn]|n\s*[/.-]?\s*a|ninguna?|no)$/i.test(room) ? "" : room;
}

export function cleanWaiterValue(value: unknown): string {
  if (typeof value !== "string") return "";
  let w = value
    .split(/\r?\n/, 1)[0]
    .trim()
    .replace(/^mesero\s*:\s*/i, "")
    .trim();
  if (!w) return "";
  const nextLabelIdx = w.search(
    /\s*(?=(?:Bebidas?|Barra|Lugar|Pago|AUT|LP\.?|PMS|Waiver|MDC|Reserv[oó]|Hab(?:itaci[oó]n)?\.?|Comentarios?|Notas?|Alergias?|Celebraci[oó]n|Celebran)\s*(?::|$))/i
  );
  if (nextLabelIdx >= 0) {
    w = w.slice(0, nextLabelIdx).trim();
  }
  w = w.replace(/^[,;:|.-]+|[,;:|.-]+$/g, "").trim();
  if (!w) return "";
  if (
    /^(?:bebidas?|barra|lugar|pago|aut|lp|pms|waiver|mdc|hab(?:itaci[oó]n)?|reserv[oó]|notas(?:\s+generales)?|comentarios?|alergias?|celebraci[oó]n|celebran|n\/?a|ningun[oa]|sin\s+mesero|s\/m|s\/n|-+|_+|\d+)$/i.test(
      w
    )
  ) {
    return "";
  }
  return w;
}

export function sanitizeOpenTablePax(
  rawPax: unknown,
  tableVal?: string | null,
  roomVal?: string | null,
  fallbackPax = 2
): number {
  let candidate = 0;
  if (typeof rawPax === "number" && Number.isFinite(rawPax)) {
    candidate = Math.round(rawPax);
  } else if (typeof rawPax === "string") {
    const firstInt = rawPax.trim().match(/\d+/);
    if (firstInt) candidate = Number(firstInt[0]) || 0;
  }
  const cleanRoom = cleanRoomValue(roomVal);
  const cleanTable = String(tableVal ?? "")
    .trim()
    .replace(/^mesa\s+/i, "")
    .trim();
  if (
    candidate < 1 ||
    candidate > 30 ||
    (cleanRoom && String(candidate) === cleanRoom && candidate > 12) ||
    (cleanTable &&
      /^\d{2}$/.test(cleanTable) &&
      String(candidate) === cleanTable &&
      fallbackPax >= 1 &&
      fallbackPax <= 12 &&
      fallbackPax !== candidate)
  ) {
    return Math.min(30, Math.max(1, Math.round(fallbackPax) || 2));
  }
  return candidate;
}

export function firstRoomValue(...values: unknown[]): string {
  for (const value of values) {
    const room = cleanRoomValue(value);
    if (room) return room;
  }
  return "";
}

export interface NormalizedClosure {
  id?: string;
  date: string;
  alimentos: number;
  bebidas: number;
  privado: number;
  total: number;
  pax: number;
  cancelaciones: number;
  ocupacion: number;
  cocineros_a: number;
  cocineros_b: number;
  cocineros_c: number;
  chef: string;
  gerente: string;
  bitacora: string;
  photos: string[];
  updated_at: string;
  raw: Record<string, unknown>;
}

export function parsePhotosField(
  ...candidates: Array<unknown>
): string[] {
  const result: string[] = [];
  const pushUnique = (val: string) => {
    const clean = val.trim();
    if (clean && !result.includes(clean)) {
      result.push(clean);
    }
  };

  for (const cand of candidates) {
    if (!cand) continue;
    if (Array.isArray(cand)) {
      for (const item of cand) {
        if (typeof item === "string") pushUnique(item);
      }
    } else if (typeof cand === "string") {
      const trimmed = cand.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("[")) {
        try {
          const parsed = JSON.parse(trimmed);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (typeof item === "string") pushUnique(item);
            }
            continue;
          }
        } catch {
          // fallback below
        }
      }
      pushUnique(trimmed);
    }
  }
  return result;
}

function numOrZero(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function firstPositiveOrZero(...vals: Array<unknown>): number {
  for (const v of vals) {
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  for (const v of vals) {
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

function firstIsoDate(...vals: Array<unknown>): string {
  for (const v of vals) {
    if (typeof v !== "string") continue;
    const clean = v.trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  }
  return "";
}

export function normalizeClosureRow(
  row: Record<string, unknown>
): NormalizedClosure {
  const reportData =
    row.report_data && typeof row.report_data === "object"
      ? (row.report_data as Record<string, unknown>)
      : null;
  const kpis =
    reportData?.kpis && typeof reportData.kpis === "object"
      ? (reportData.kpis as Record<string, unknown>)
      : null;
  const staff =
    reportData?.staff && typeof reportData.staff === "object"
      ? (reportData.staff as Record<string, unknown>)
      : null;

  const date = firstIsoDate(
    row.service_date,
    row.fecha,
    row.closure_date,
    row.shift_date,
    row.fecha_cierre,
    row.fecha_servicio,
    row.date,
    reportData?.service_date,
    reportData?.fecha
  );

  const alimentos = firstPositiveOrZero(
    row.alimentos,
    row.venta_alimentos,
    row.ventas_alimentos,
    row.alimentos_neto,
    row.total_alimentos,
    reportData?.alimentos,
    kpis?.alimentosNeto
  );

  const bebidas = firstPositiveOrZero(
    row.bebidas,
    row.venta_bebidas,
    row.ventas_bebidas,
    row.bebidas_neto,
    row.total_bebidas,
    reportData?.bebidas,
    kpis?.bebidasNeto
  );

  const privado = firstPositiveOrZero(
    row.privado,
    reportData?.privadoExtra,
    reportData?.privado
  );

  const explicitTotal = firstPositiveOrZero(
    row.total_general,
    row.venta_total,
    row.total_venta,
    reportData?.totalGeneralOverride,
    reportData?.total_general,
    kpis?.ventaTotal
  );
  const total = explicitTotal > 0 ? explicitTotal : alimentos + bebidas + privado;

  const pax = firstPositiveOrZero(
    row.pax_totales,
    row.comensales_pax,
    row.pax,
    row.total_pax,
    reportData?.pax_totales
  );

  const cancelaciones = firstPositiveOrZero(
    row.cancelaciones,
    row.no_shows,
    row.cancelaciones_no_shows,
    reportData?.cancelaciones
  );

  const ocupacion = firstPositiveOrZero(
    row.ocupacion_pct,
    row.ocupacion,
    reportData?.ocupacion
  );

  const cocineros_a = Math.round(
    firstPositiveOrZero(row.cocineros_a, staff?.cocineros_a)
  );
  const cocineros_b = Math.round(
    firstPositiveOrZero(row.cocineros_b, staff?.cocineros_b)
  );
  const cocineros_c = Math.round(
    firstPositiveOrZero(row.cocineros_c, staff?.cocineros_c)
  );

  const chef = String(
    row.chef_turno ?? row.chef ?? staff?.chef_turno ?? ""
  ).trim();
  const gerente = String(
    row.gerente_turno ?? row.gerente ?? staff?.gerente_turno ?? ""
  ).trim();
  const bitacora = String(
    row.bitacora ?? row.notas_bitacora ?? reportData?.bitacora ?? ""
  );

  const photos = parsePhotosField(
    row.evidence_photos,
    row.fotos_evidencia,
    reportData?.evidence_photos,
    row.evidencia_url
  );

  const updated_at = String(row.updated_at ?? row.created_at ?? "");

  return {
    id: typeof row.id === "string" ? row.id : undefined,
    date,
    alimentos: numOrZero(alimentos),
    bebidas: numOrZero(bebidas),
    privado: numOrZero(privado),
    total: numOrZero(total),
    pax: Math.round(numOrZero(pax)),
    cancelaciones: Math.round(numOrZero(cancelaciones)),
    ocupacion: numOrZero(ocupacion),
    cocineros_a,
    cocineros_b,
    cocineros_c,
    chef,
    gerente,
    bitacora,
    photos,
    updated_at,
    raw: row,
  };
}

export function pickBestClosureForDate(
  rows: Array<Record<string, unknown>>,
  targetDate: string
): NormalizedClosure | null {
  const matches = rows
    .map(normalizeClosureRow)
    .filter((n) => n.date === targetDate);
  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    const aHasTotal = a.total > 0 ? 1 : 0;
    const bHasTotal = b.total > 0 ? 1 : 0;
    if (aHasTotal !== bHasTotal) return bHasTotal - aHasTotal;
    return b.updated_at.localeCompare(a.updated_at);
  });

  return matches[0];
}

export interface NormalizedCashReport {
  id?: string;
  date: string;
  turno: string;
  pax_total: number;
  total_alimentos: number;
  total_bebidas: number;
  total_general: number;
  raw: Record<string, unknown>;
}

export function normalizeCashReportRow(
  row: Record<string, unknown>
): NormalizedCashReport {
  const date = firstIsoDate(
    row.fecha,
    row.service_date,
    row.shift_date,
    row.fecha_cierre,
    row.fecha_servicio,
    row.date
  );
  const total_alimentos = numOrZero(
    firstPositiveOrZero(row.total_alimentos, row.alimentos)
  );
  const total_bebidas = numOrZero(
    firstPositiveOrZero(row.total_bebidas, row.bebidas)
  );
  const total_general = numOrZero(
    firstPositiveOrZero(row.total_general, total_alimentos + total_bebidas)
  );

  return {
    id: typeof row.id === "string" ? row.id : undefined,
    date,
    turno: String(row.turno ?? "cena"),
    pax_total: Math.round(numOrZero(firstPositiveOrZero(row.pax_total, row.pax))),
    total_alimentos,
    total_bebidas,
    total_general,
    raw: row,
  };
}

export interface NormalizedComanda {
  id?: string;
  date: string;
  turno: string;
  mesa: string;
  hora: string;
  huesped: string;
  pax: number;
  mesero: string;
  raw: Record<string, unknown>;
}

export function normalizeComandaRow(
  row: Record<string, unknown>
): NormalizedComanda {
  const full = normalizeShiftComanda(row);
  return {
    id: full.id,
    date: full.fecha,
    turno: full.turno,
    mesa: full.mesa,
    hora: full.hora ?? "20:00",
    huesped: full.huesped,
    pax: full.pax,
    mesero: full.mesero ?? "",
    raw: row,
  };
}

function cleanGuestPrefix(name: string): string {
  const statusAndNoise =
    /\b(?:Con\s*fi\s*r?\s*ma\s*do|Con\s*fi|Confir\w*|Confirmad[oa]|Re\s*ser\s*va\s*do|Reser\w*|Fi\s*na\s*li\s*za\s*da|Finali\w*|Pa\s*ga\s*do|Sen\s*ta\s*do|rmado|rvado|Notas\s+generales|Notas\s+de\s+la\s+visita|Solicitudes\s+del\s+cliente)\b.*$/gi;
  return name
    .replace(/^(?:sr\.?|sra\.?|mr\.?|mrs\.?|ms\.?)\s+/i, "")
    .replace(statusAndNoise, "")
    .replace(/\b(?:CON|FI|RMADO|RVADO|HAB|RESERVO)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function slugReservationName(value: string): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "") || "mesa";
}

function extractReservationSurnameSlug(fullName: string): string {
  const cleaned = cleanGuestPrefix((fullName ?? "").replace(/\([^)]*\)/g, " ").trim());
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    return slugReservationName(words[0] ?? "huesped");
  }
  if (words.length === 2) {
    return slugReservationName(`${words[1]}_${words[0]}`);
  }
  const surnamePart = words.slice(1).join("_");
  return slugReservationName(`${surnamePart}_${words[0]}`);
}

function normalizeReservationHour(value: string): string {
  const match = (value ?? "").match(/^(\d{1,2}):(\d{2})/);
  if (!match) return "1800";
  return `${String(Number(match[1])).padStart(2, "0")}${match[2]}`;
}

export function buildDeterministicReservationId(
  date: string,
  hour: string,
  mesa: string,
  name: string,
  disambiguator?: number
): string {
  const datePart = (date || "turno").trim().slice(0, 10) || "turno";
  const hourPart = normalizeReservationHour(hour);
  const tableClean = String(mesa ?? "").trim().replace(/^mesa\s+/i, "").trim();
  const tablePart =
    !tableClean || /^(?:s\s*[/.-]?\s*[mn]|sin\s+mesa|ninguna?)$/i.test(tableClean)
      ? "sm"
      : slugReservationName(tableClean);
  const surnamePart = extractReservationSurnameSlug(name);
  const suffix =
    typeof disambiguator === "number" && disambiguator > 0
      ? `_${Math.round(disambiguator)}`
      : "";
  return `res_${datePart}_${hourPart}_${tablePart}_${surnamePart}${suffix}`.slice(0, 240);
}

function parsePaxNumber(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw));
  }
  if (typeof raw === "string") {
    const match = raw.match(/\d+/);
    if (match) return Math.max(0, Number(match[0]) || 0);
  }
  return 0;
}

function normalizeReservationTime(raw: unknown, fallback = "18:00"): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return fallback;
  const ampm = s.match(/(\d{1,2}):(\d{2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = ampm[2];
    const isPm = /p/i.test(ampm[3]);
    if (isPm && h < 12) h += 12;
    if (!isPm && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${m}`;
  }
  const hhmm = s.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) {
    return `${String(Number(hhmm[1])).padStart(2, "0")}:${hhmm[2]}`;
  }
  return s;
}

function inferTurnoFromTime(hora: string, explicit?: string): Turno {
  if (
    explicit === "comida" ||
    explicit === "cena" ||
    explicit === "evento_privado"
  ) {
    return explicit;
  }
  const up = (explicit ?? "").toUpperCase();
  if (up === "COMIDA") return "comida";
  if (up === "CENA") return "cena";
  const m = hora.match(/^(\d{1,2}):(\d{2})/);
  if (m) {
    const mins = Number(m[1]) * 60 + Number(m[2]);
    return mins < 17 * 60 + 30 ? "comida" : "cena";
  }
  return "cena";
}

export function normalizeComandaItem(
  row: Record<string, unknown>,
  fallbackDate = ""
): ShiftComanda | null {
  const p =
    row.payload && typeof row.payload === "object"
      ? (row.payload as Record<string, unknown>)
      : null;

  const dateVal =
    firstIsoDate(
      row.fecha,
      row.service_date,
      row.shift_date,
      p?.fecha,
      p?.service_date
    ) || fallbackDate;

  const str = (...vals: Array<unknown>): string => {
    for (const v of vals) {
      if (typeof v === "string" && v.trim()) return v.trim();
    }
    return "";
  };

  const rawGuest = str(
    row.guest_name,
    row.guestName,
    row.nombre,
    row.nombre_huesped,
    row.huesped,
    row.name,
    p?.guest_name,
    p?.nombre,
    p?.huesped
  );
  const cleanedGuest = cleanGuestPrefix(rawGuest);
  const huesped =
    cleanedGuest.toUpperCase() === "HUÉSPED XCARET" ? "" : cleanedGuest;

  const pax =
    parsePaxNumber(row.pax) ||
    parsePaxNumber(row.party_size) ||
    parsePaxNumber(row.partySize) ||
    parsePaxNumber(row.guests) ||
    parsePaxNumber(row.comensales) ||
    parsePaxNumber(p?.pax) ||
    parsePaxNumber(p?.party_size);

  // Descartar filas fantasma completamente vacías
  if (!huesped && pax === 0) {
    return null;
  }
  const finalHuesped = huesped || "Mesa Reservada";

  const hora = normalizeReservationTime(
    str(
      row.time,
      row.hora,
      row.reservation_time,
      row.horario,
      p?.time,
      p?.hora,
      p?.reservation_time
    ),
    "18:00"
  );

  const mesa = firstAssignedTable(
    row.mesa,
    row.table_number,
    row.table,
    row.numero_mesa,
    p?.mesa,
    p?.table_number,
    p?.table
  );

  const habitacion =
    firstRoomValue(
      row.room,
      row.habitacion,
      row.hab,
      row.room_number,
      p?.room,
      p?.habitacion,
      p?.room_number
    ) || null;

  const turno = inferTurnoFromTime(hora, str(row.turno, p?.turno));
  const discountRaw =
    row.descuento ?? row.discount_percent ?? p?.descuento ?? p?.discount_percent;
  const descuento =
    discountRaw === null || discountRaw === undefined || discountRaw === ""
      ? null
      : Math.max(0, Math.min(100, Math.round(Number(discountRaw) || 0)));
  const vipTagsRaw = row.vip_tags ?? p?.vip_tags;
  const vip_tags = Array.isArray(vipTagsRaw)
    ? vipTagsRaw.filter((tag): tag is string => typeof tag === "string")
    : [];

  const catRaw = str(row.categoria, row.category, p?.categoria).toUpperCase();
  const categoria: ShiftComanda["categoria"] =
    catRaw || "HUÉSPED XCARET";

  const estadoRaw = str(row.estado, p?.estado);
  const estado: ComandaEstado =
    estadoRaw === "en_preparacion" ||
    estadoRaw === "servida" ||
    estadoRaw === "cerrada"
      ? estadoRaw
      : "pendiente";

  const origenRaw = str(row.origen, p?.origen);
  const origen: ShiftComanda["origen"] =
    origenRaw === "pdf_import" ? "pdf_import" : "manual";

  const rawAlergiasStr = str(
    row.allergies,
    row.alergias,
    row.dietary,
    row.restricciones,
    p?.allergies,
    p?.alergias
  );
  const rawAlergiasList = Array.isArray(row.alergias_limpias)
    ? (row.alergias_limpias as string[])
    : Array.isArray(p?.alergias_limpias)
      ? (p.alergias_limpias as string[])
      : rawAlergiasStr
        ? rawAlergiasStr
            .split(/\/\/|,/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
  const alergiasLimpias = sanitizeAllergyList(rawAlergiasList);

  const guestProfiles = Array.isArray(row.guest_profiles)
    ? (row.guest_profiles as GuestProfile[])
    : Array.isArray(p?.guest_profiles)
      ? (p.guest_profiles as GuestProfile[])
      : [];

  const sustituciones =
    row.sustituciones && typeof row.sustituciones === "object"
      ? (row.sustituciones as Record<string, string>)
      : p?.sustituciones && typeof p.sustituciones === "object"
        ? (p.sustituciones as Record<string, string>)
        : {};

  const menuChanges =
    row.menu_changes && typeof row.menu_changes === "object"
      ? (row.menu_changes as Record<string, string>)
      : row.cambios_menu && typeof row.cambios_menu === "object"
        ? (row.cambios_menu as Record<string, string>)
        : p?.menu_changes && typeof p.menu_changes === "object"
          ? (p.menu_changes as Record<string, string>)
          : {};

  const rawDessertBoard =
    row.dessert_board && typeof row.dessert_board === "object"
      ? (row.dessert_board as DessertBoardState)
      : p?.dessert_board && typeof p.dessert_board === "object"
        ? (p.dessert_board as DessertBoardState)
        : null;

  const explicitId = str(row.reservation_id, row.rowKey, row.res_id, row.id, p?.reservation_id, p?.rowKey);
  const reservationIndex =
    typeof row.rowIndex === "number"
      ? Math.max(0, Math.round(row.rowIndex))
      : typeof row.reservation_index === "number"
        ? Math.max(0, Math.round(row.reservation_index))
        : 0;
  const deterministicId =
    explicitId ||
    buildDeterministicReservationId(
      dateVal,
      hora,
      mesa,
      finalHuesped,
      reservationIndex > 0 ? reservationIndex : undefined
    );

  const meseroVal =
    cleanWaiterValue(str(row.mesero, row.waiter, p?.mesero, p?.waiter)) || null;
  const rawCelebracionesVal = str(
    row.celebration,
    row.celebracion,
    row.celebraciones,
    row.celebrations,
    row.occasion,
    p?.celebraciones,
    p?.celebrations
  );
  const celebracionesVal = sanitizeCelebrationText(rawCelebracionesVal) || null;
  const detectedCeleb = Boolean(celebracionesVal && celebracionesVal.trim().length > 0);
  const effectiveHasCeleb =
    typeof rawDessertBoard?.has_celebration === "boolean"
      ? rawDessertBoard.has_celebration
      : detectedCeleb;
  const dessertBoard = rawDessertBoard
    ? sanitizeOfficialDessertBoard(rawDessertBoard, effectiveHasCeleb, {
        comandaId: deterministicId,
        defaultServerName: meseroVal,
      })
    : null;

  return {
    id: deterministicId,
    fecha: dateVal,
    service_date: dateVal,
    turno,
    folio: str(row.folio, p?.folio),
    mesa,
    hora,
    categoria,
    habitacion,
    mesero: meseroVal,
    descuento,
    bebida: str(row.bebida, p?.bebida) || null,
    bebida_monto: Math.max(
      0,
      Number(row.bebida_monto ?? p?.bebida_monto ?? p?.explicit_beverage_amount) || 0
    ),
    barra: str(row.barra, p?.barra) || null,
    vip_tags,
    celebraciones: celebracionesVal,
    guest_profiles: guestProfiles,
    alergias_limpias: alergiasLimpias,
    cambios_aplicados: Math.round(
      firstPositiveOrZero(row.cambios_aplicados, p?.cambios_aplicados)
    ),
    sustituciones: { ...menuChanges, ...sustituciones },
    huesped: finalHuesped,
    pax:
      origen === "pdf_import"
        ? sanitizeOpenTablePax(pax, mesa, habitacion, 2)
        : pax > 0
          ? Math.min(30, pax)
          : 2,
    estado,
    origen,
    pdf_url: str(row.pdf_url, p?.pdf_url) || null,
    pdf_nombre: str(row.pdf_nombre, p?.pdf_nombre) || null,
    notas:
      str(row.notes, row.notas, row.observaciones, p?.notas, p?.notes) || null,
    dessert_board: dessertBoard,
    created_by: str(row.created_by) || null,
    updated_by: str(row.updated_by) || null,
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
    isManual:
      row.isManual === true ||
      row.is_manual === true ||
      (origen === "manual" && (row.isManual === true || row.is_manual === true)),
  };
}

export function normalizeShiftComanda(
  row: Record<string, unknown>,
  fallbackDate = ""
): ShiftComanda {
  return (
    normalizeComandaItem(row, fallbackDate) ?? {
      id: String(row.id ?? ""),
      fecha: fallbackDate,
      service_date: fallbackDate,
      turno: "cena",
      folio: "",
      mesa: "S/M",
      hora: "18:00",
      categoria: "HUÉSPED XCARET",
      habitacion: null,
      celebraciones: null,
      guest_profiles: [],
      alergias_limpias: [],
      cambios_aplicados: 0,
      sustituciones: {},
      huesped: "",
      pax: 0,
      mesero: null,
      estado: "pendiente",
      origen: "manual",
      pdf_url: null,
      pdf_nombre: null,
      notas: null,
      dessert_board: null,
      created_by: null,
      updated_by: null,
      created_at: String(row.created_at ?? ""),
      updated_at: String(row.updated_at ?? ""),
    }
  );
}

export function unpackShiftComandasRows(
  rows: Array<Record<string, unknown>>,
  fallbackDate = ""
): ShiftComanda[] {
  const out: ShiftComanda[] = [];
  const seen = new Set<string>();

  for (const [idx, row] of rows.entries()) {
    const rowDate =
      firstIsoDate(row.fecha, row.service_date, row.shift_date) ||
      fallbackDate;
    const nestedArray =
      (Array.isArray(row.comandas) && row.comandas) ||
      (Array.isArray(row.comandas_data) && row.comandas_data) ||
      (Array.isArray(row.reservas) && row.reservas) ||
      (Array.isArray(row.items) && row.items) ||
      (Array.isArray(row.reservations) && row.reservations) ||
      (Array.isArray(row.data) && row.data) ||
      null;

    if (nestedArray) {
      const dessertBoards =
        row.dessert_board && typeof row.dessert_board === "object" && !Array.isArray(row.dessert_board)
          ? row.dessert_board as Record<string, unknown>
          : {};
      const usedIds = new Set<string>();
      nestedArray.forEach((entry, entryIdx) => {
        if (!entry || typeof entry !== "object") return;
        const entryObj = entry as Record<string, unknown>;
        const existingEntryId = [
          entryObj.id,
          entryObj.reservation_id,
          entryObj.rowKey,
          entryObj.res_id,
        ]
          .map((v) => (typeof v === "string" ? v.trim() : ""))
          .find((v) => v.length > 0) ?? "";
        const entryHora = String(
          entryObj.hora ?? entryObj.reservation_time ?? entryObj.time ?? "18:00"
        );
        const entryMesa = String(
          entryObj.mesa ?? entryObj.table_number ?? entryObj.table ?? ""
        );
        const entryName = String(
          entryObj.huesped ?? entryObj.guest_name ?? entryObj.nombre ?? "Mesa"
        );
        let candidateId =
          existingEntryId ||
          buildDeterministicReservationId(rowDate, entryHora, entryMesa, entryName);
        if (usedIds.has(candidateId)) {
          let counter = 2;
          while (
            usedIds.has(
              buildDeterministicReservationId(
                rowDate,
                entryHora,
                entryMesa,
                entryName,
                counter
              )
            )
          ) {
            counter += 1;
          }
          candidateId = buildDeterministicReservationId(
            rowDate,
            entryHora,
            entryMesa,
            entryName,
            counter
          );
        }
        usedIds.add(candidateId);

        const item = normalizeComandaItem(
          {
            ...entryObj,
            fecha: entryObj.fecha || rowDate,
            service_date: entryObj.service_date || rowDate,
            id: candidateId,
            rowIndex: entryIdx,
          },
          rowDate
        );
        if (!item) return;
        const aggregateBoard = dessertBoards[item.id];
        if (aggregateBoard && typeof aggregateBoard === "object" && !Array.isArray(aggregateBoard)) {
          const rawAgg = aggregateBoard as DessertBoardState;
          const detectedCeleb = Boolean(
            item.celebraciones && item.celebraciones.trim().length > 0
          );
          const hasCeleb =
            typeof rawAgg.has_celebration === "boolean"
              ? rawAgg.has_celebration
              : detectedCeleb;
          item.dessert_board = sanitizeOfficialDessertBoard(rawAgg, hasCeleb, {
            comandaId: item.id,
            defaultServerName: item.mesero,
          });
        }
        const dedupeKey = `${item.fecha}|${item.huesped.toLowerCase()}|${item.hora}|${item.mesa}`;
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey);
          out.push(item);
        }
      });
      continue;
    }

    const single = normalizeComandaItem({ ...row, rowIndex: idx }, fallbackDate);
    if (!single) continue;
    const dedupeKey = `${single.fecha}|${single.huesped.toLowerCase()}|${single.hora}|${single.mesa}`;
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      out.push(single);
    }
  }

  return out;
}

const LOCAL_COMANDAS_PREFIX = "lechique_comandas_v2_";

export function selectComandasSnapshot(
  remoteRows: ShiftComanda[],
  remoteFailed: boolean,
  readBackup: () => ShiftComanda[]
): ShiftComanda[] {
  return remoteFailed ? readBackup() : remoteRows;
}

export function saveLocalComandasForDate(
  date: string,
  rows: ShiftComanda[]
): void {
  if (typeof window === "undefined" || !date) return;
  try {
    localStorage.setItem(`${LOCAL_COMANDAS_PREFIX}${date}`, JSON.stringify(rows));
  } catch {
    // Ignorar errores de almacenamiento
  }
}

export function readLocalComandasForDate(date: string): ShiftComanda[] {
  if (typeof window === "undefined" || !date) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_COMANDAS_PREFIX}${date}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return unpackShiftComandasRows(
      parsed as Array<Record<string, unknown>>,
      date
    );
  } catch {
    return [];
  }
}

export function clearLocalComandasForDate(date: string): void {
  if (typeof window === "undefined" || !date) return;
  try {
    localStorage.removeItem(`${LOCAL_COMANDAS_PREFIX}${date}`);
  } catch {
    // Ignorar errores de almacenamiento
  }
}
