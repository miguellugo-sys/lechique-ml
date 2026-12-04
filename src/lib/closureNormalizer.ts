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
  return {
    id: typeof row.id === "string" ? row.id : undefined,
    date: firstIsoDate(row.fecha, row.service_date, row.shift_date),
    turno: String(row.turno ?? "cena"),
    mesa: String(row.mesa ?? "").trim(),
    hora: String(row.hora ?? "").trim(),
    huesped: String(row.huesped ?? row.guest_name ?? "").trim(),
    pax: Math.round(numOrZero(row.pax)),
    mesero: String(row.mesero ?? row.waiter ?? "").trim(),
    raw: row,
  };
}
