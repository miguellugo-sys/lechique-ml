import {
  normalizeCashReportRow,
  unpackShiftComandasRows,
  type NormalizedCashReport,
} from "@/lib/closureNormalizer";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CashCategoria, CashMesaRow, ShiftComanda } from "@/types/ops";

export interface DailyCashSummary {
  fecha: string;
  hasData: boolean;
  origin: "caja" | "comandas" | "vacio";
  reportsCount: number;
  pax: number;
  alimentos: number;
  bebidas: number;
  privado: number;
  cancelaciones: number;
  noShows: number;
  totalGeneral: number;
  updatedAt: string;
}

const DEFAULT_SYNC_RATES: Record<CashCategoria, number> = {
  "HUESPED XCARET": 3900,
  PREFERENTE: 3900,
  EXTERNO: 3900,
  "CASA DE LA PLAYA": 3900,
  EVENTO: 3900,
  CORTESIA: 0,
};

function getNormalizedReportUpdatedAt(rep: NormalizedCashReport): string {
  return typeof rep.raw?.updated_at === "string" ? rep.raw.updated_at : "";
}

export function mapComandaCategoriaToCash(raw?: string | null): CashCategoria {
  const norm = (raw ?? "")
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  if (norm.includes("CORTESIA")) return "CORTESIA";
  if (norm.includes("EVENTO")) return "EVENTO";
  if (norm.includes("CASA DE LA PLAYA") || norm.includes("CDLP")) {
    return "CASA DE LA PLAYA";
  }
  if (norm.includes("EXTERNO")) return "EXTERNO";
  if (norm.includes("PREFERENTE")) return "PREFERENTE";
  return "HUESPED XCARET";
}

export function buildCashRowsFromComandas(
  comandas: ShiftComanda[],
  rates: Record<CashCategoria, number> = DEFAULT_SYNC_RATES
): { mesas: CashMesaRow[]; privadoCount: number; mesaChefCount: number } {
  let privadoCount = 0;
  let mesaChefCount = 0;

  const mesas: CashMesaRow[] = comandas.map((c) => {
    const cat = mapComandaCategoriaToCash(c.categoria);
    const tableUp = (c.mesa ?? "").trim().toUpperCase();
    if (tableUp === "PRIV" || tableUp === "PRIVADO") privadoCount += 1;
    if (tableUp === "CHEF" || tableUp === "MESA CHEF") mesaChefCount += 1;

    const discount = Math.max(0, Math.min(100, Number(c.descuento) || 0));
    const rate = cat === "CORTESIA" ? 0 : Math.max(0, Number(rates[cat] ?? 3900));
    const foodAmount =
      cat === "CORTESIA"
        ? 0
        : Math.round(Math.max(0, Number(c.pax) || 0) * rate * (1 - discount / 100));
    const bevAmount = Number(c.bebida_monto) || 0;
    const bevConcept = [c.bebida, c.barra].filter(Boolean).join(" + ");

    return {
      id: c.id,
      categoria: cat,
      nombre_huesped: c.huesped,
      hab: c.habitacion ?? "",
      mesa: c.mesa,
      pax: Number(c.pax) || 0,
      discount_percent: discount,
      precio_manual: foodAmount,
      total_vino: bevAmount,
      concepto_bebida: bevConcept,
      mesero: c.mesero ?? "",
      needs_review: Boolean(bevConcept.trim()) && bevAmount === 0,
    };
  });

  return { mesas, privadoCount, mesaChefCount };
}

export function summarizeCashReportsForDate(
  rawRows: Array<Record<string, unknown>>,
  targetDate: string
): DailyCashSummary {
  const matched: NormalizedCashReport[] = rawRows
    .map(normalizeCashReportRow)
    .filter((r) => r.date === targetDate);

  const byTurno = new Map<string, NormalizedCashReport>();
  for (const r of matched) {
    const prev = byTurno.get(r.turno);
    if (
      !prev ||
      getNormalizedReportUpdatedAt(r) >= getNormalizedReportUpdatedAt(prev)
    ) {
      byTurno.set(r.turno, r);
    }
  }

  const list = [...byTurno.values()];
  if (list.length === 0) {
    return {
      fecha: targetDate,
      hasData: false,
      origin: "vacio",
      reportsCount: 0,
      pax: 0,
      alimentos: 0,
      bebidas: 0,
      privado: 0,
      cancelaciones: 0,
      noShows: 0,
      totalGeneral: 0,
      updatedAt: "",
    };
  }

  let pax = 0;
  let alimentos = 0;
  let bebidas = 0;
  let privado = 0;
  let cancelaciones = 0;
  let noShows = 0;
  let totalGeneral = 0;
  let latestUpdated = "";

  for (const rep of list) {
    const rd = (rep.raw.report_data ?? {}) as Record<string, unknown>;
    const ce = (rep.raw.cargos_extra ?? {}) as Record<string, unknown>;

    const repPax = Number(rep.pax_total) || 0;
    const repAlim = Number(rep.total_alimentos) || 0;
    const repBeb = Number(rep.total_bebidas) || 0;
    const repTot = Number(rep.total_general) || repAlim + repBeb;
    const repPrivCount = Number(ce.privado ?? rd.privado ?? 0) || 0;
    const repCancel = Number(ce.cancelaciones ?? rd.cancelaciones ?? 0) || 0;
    const repNoShow = Number(ce.no_show ?? rd.noShow ?? 0) || 0;
    const repUpd = getNormalizedReportUpdatedAt(rep);

    pax += repPax;
    alimentos += repAlim;
    bebidas += repBeb;
    privado += repPrivCount * 500;
    cancelaciones += repCancel;
    noShows += repNoShow;
    totalGeneral += repTot;

    if (repUpd > latestUpdated) {
      latestUpdated = repUpd;
    }
  }

  return {
    fecha: targetDate,
    hasData: pax > 0 || totalGeneral > 0 || alimentos > 0 || bebidas > 0,
    origin: "caja",
    reportsCount: list.length,
    pax,
    alimentos: Math.round(alimentos * 100) / 100,
    bebidas: Math.round(bebidas * 100) / 100,
    privado: Math.round(privado * 100) / 100,
    cancelaciones,
    noShows,
    totalGeneral: Math.round(totalGeneral * 100) / 100,
    updatedAt: latestUpdated,
  };
}

export async function fetchDailyCashSummary(
  supabase: SupabaseClient,
  targetDate: string
): Promise<DailyCashSummary> {
  const { data, error } = await supabase
    .from("daily_cash_reports")
    .select("*")
    .eq("fecha", targetDate)
    .limit(10);

  if (error) {
    throw new Error(error.message);
  }

  const fromCash = summarizeCashReportsForDate(
    (data ?? []) as Array<Record<string, unknown>>,
    targetDate
  );
  if (fromCash.hasData) return fromCash;

  // Respaldo automatico: si aun no se ha guardado Caja, proyectar desde las comandas ya guardadas del dia
  const { data: shiftRows } = await supabase
    .from("shift_comandas")
    .select("*")
    .or(`fecha.eq.${targetDate},service_date.eq.${targetDate}`)
    .limit(10);

  const comandas = unpackShiftComandasRows(
    (shiftRows ?? []) as Array<Record<string, unknown>>,
    targetDate
  ).filter((c) => (c.fecha || c.service_date) === targetDate);

  if (comandas.length === 0) return fromCash;

  const built = buildCashRowsFromComandas(comandas, DEFAULT_SYNC_RATES);
  const pax = built.mesas.reduce((s, r) => s + (Number(r.pax) || 0), 0);
  const alimentos = built.mesas.reduce(
    (s, r) => s + (Number(r.precio_manual) || 0),
    0
  );
  const bebidas = built.mesas.reduce(
    (s, r) => s + (Number(r.total_vino) || 0),
    0
  );
  const privado = built.privadoCount * 500;
  const mesaChef = built.mesaChefCount * 600;
  const totalAlimWithExtras = alimentos + privado + mesaChef;

  return {
    fecha: targetDate,
    hasData: pax > 0 || totalAlimWithExtras > 0,
    origin: "comandas",
    reportsCount: 1,
    pax,
    alimentos: totalAlimWithExtras,
    bebidas,
    privado,
    cancelaciones: 0,
    noShows: 0,
    totalGeneral: totalAlimWithExtras + bebidas,
    updatedAt: "",
  };
}

export function broadcastCashClosureSync(
  supabase: SupabaseClient,
  fecha: string,
  source: "caja" | "cierre"
): void {
  const channel = supabase.channel("lechique-cash-closure-sync");
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      void channel
        .send({
          type: "broadcast",
          event: "sync_updated",
          payload: { fecha, source, ts: Date.now() },
        })
        .finally(() => {
          void supabase.removeChannel(channel);
        });
    }
  });
}