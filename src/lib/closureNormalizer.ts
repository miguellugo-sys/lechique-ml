import type {
  ComandaEstado,
  DessertBoardState,
  GuestProfile,
  ShiftComanda,
  Turno,
} from "@/types/ops";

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

export function normalizeShiftComanda(
  row: Record<string, unknown>,
  fallbackDate = ""
): ShiftComanda {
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

  const huesped = str(
    row.huesped,
    row.guest_name,
    row.nombre,
    row.nombre_huesped,
    p?.huesped,
    p?.guest_name
  );

  const paxRaw = firstPositiveOrZero(
    row.pax,
    row.party_size,
    row.comensales,
    p?.pax,
    p?.party_size
  );

  const mesa =
    str(
      row.mesa,
      row.table_number,
      row.numero_mesa,
      p?.mesa,
      p?.table_number
    ) || "S/M";

  const hora =
    str(
      row.hora,
      row.reservation_time,
      row.time,
      row.horario,
      p?.hora,
      p?.reservation_time
    ) || "20:00";

  const turnoRaw = str(row.turno, p?.turno);
  const turno: Turno =
    turnoRaw === "comida" || turnoRaw === "evento_privado" ? turnoRaw : "cena";

  const catRaw = str(row.categoria, row.category, p?.categoria).toUpperCase();
  const categoria: ShiftComanda["categoria"] =
    catRaw === "PREFERENTE" ? "PREFERENTE" : "HUÉSPED XCARET";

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

  const rawAlergiasStr = str(row.alergias, row.allergies, p?.alergias);
  const alergiasLimpias = Array.isArray(row.alergias_limpias)
    ? (row.alergias_limpias as string[])
    : Array.isArray(p?.alergias_limpias)
      ? (p.alergias_limpias as string[])
      : rawAlergiasStr
        ? rawAlergiasStr
            .split(/\/\/|,/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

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

  const dessertBoard =
    row.dessert_board && typeof row.dessert_board === "object"
      ? (row.dessert_board as DessertBoardState)
      : p?.dessert_board && typeof p.dessert_board === "object"
        ? (p.dessert_board as DessertBoardState)
        : null;

  return {
    id: String(row.id ?? ""),
    fecha: dateVal,
    service_date: dateVal,
    turno,
    folio: str(row.folio, p?.folio),
    mesa,
    hora,
    categoria,
    habitacion: str(row.habitacion, row.room_number, p?.habitacion) || null,
    celebraciones: str(row.celebraciones, row.celebrations, p?.celebraciones) || null,
    guest_profiles: guestProfiles,
    alergias_limpias: alergiasLimpias,
    cambios_aplicados: Math.round(
      firstPositiveOrZero(row.cambios_aplicados, p?.cambios_aplicados)
    ),
    sustituciones: { ...menuChanges, ...sustituciones },
    huesped,
    pax: Math.round(paxRaw),
    mesero: str(row.mesero, row.waiter, p?.mesero) || null,
    estado,
    origen,
    pdf_url: str(row.pdf_url, p?.pdf_url) || null,
    pdf_nombre: str(row.pdf_nombre, p?.pdf_nombre) || null,
    notas: str(row.notas, row.notes, p?.notas) || null,
    dessert_board: dessertBoard,
    created_by: str(row.created_by) || null,
    updated_by: str(row.updated_by) || null,
    created_at: String(row.created_at ?? ""),
    updated_at: String(row.updated_at ?? ""),
  };
}
