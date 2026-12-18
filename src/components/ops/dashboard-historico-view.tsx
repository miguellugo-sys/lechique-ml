"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  ExternalLink,
  FileDown,
  Pencil,
  Printer,
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import {
  normalizeCashReportRow,
  normalizeClosureRow,
} from "@/lib/closureNormalizer";
import { getSupabaseClient } from "@/lib/supabase";
import { waitForPrintImages } from "@/lib/waitForPrintImages";
import { collectHistoryPages } from "@/lib/historyPagination";
import { averageTimingSegments, formatTableDuration, readTableTimingsSummary } from "@/lib/tableTimings";
import { formatElapsed } from "@/lib/elapsedIndicators";
import { TableTimingsSummaryView } from "@/components/ops/table-timings-summary";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import { TURNO_LABELS } from "@/lib/roles";
import {
  formatShortDateEs,
  getTodayInTimeZone,
  shiftISODate,
} from "@/lib/timezone";
import { TURNOS, type DailyCashReport, type DailyClosure, type Turno } from "@/types/ops";

type PeriodPreset = "hoy" | "ayer" | "7d" | "30d" | "custom";
type HistoryTab = "cierre" | "caja";

interface DashboardHistoricoViewProps {
  initialDate: string;
  isAdmin?: boolean;
  executive?: boolean;
  onNotify?: (type: "info" | "error", message: string) => void;
  onOpenInModule?: (section: "cierre" | "caja", targetDate: string) => void;
}

type ClosureRecord = DailyClosure & {
  report_data?: {
    privadoExtra?: number;
    totalGeneralOverride?: number | null;
    evidence_photos?: string[];
    kpis?: Record<string, unknown>;
    staff?: Record<string, unknown>;
    bitacora?: string;
  } | null;
};

interface ClosureEditForm {
  id?: string;
  originalFecha: string;
  fecha: string;
  comensales_pax: number;
  venta_alimentos: number;
  venta_bebidas: number;
  privado: number;
  total_manual: number;
  no_shows: number;
  ocupacion_pct: number;
  cocineros_a: number;
  cocineros_b: number;
  cocineros_c: number;
  chef_turno: string;
  gerente_turno: string;
  bitacora: string;
  report_data?: ClosureRecord["report_data"];
}

interface CashEditForm {
  id?: string;
  originalFecha: string;
  originalTurno: Turno;
  fecha: string;
  turno: Turno;
  pax_total: number;
  total_alimentos: number;
  total_bebidas: number;
  total_general: number;
}

export function DashboardHistoricoView({
  initialDate,
  isAdmin = false,
  executive = false,
  onNotify,
  onOpenInModule,
}: DashboardHistoricoViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const anchorToday = useMemo(
    () => getTodayInTimeZone(executive ? "America/Cancun" : undefined) || initialDate,
    [executive, initialDate]
  );
  const [preset, setPreset] = useState<PeriodPreset>("7d");
  const [fromDate, setFromDate] = useState(() => shiftISODate(anchorToday, -6));
  const [toDate, setToDate] = useState(anchorToday);
  const [tab, setTab] = useState<HistoryTab>("cierre");
  const [allClosures, setAllClosures] = useState<ClosureRecord[]>([]);
  const [allCashReports, setAllCashReports] = useState<DailyCashReport[]>([]);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [showAllDates, setShowAllDates] = useState(false);
  const [loading, setLoading] = useState(false);
  const [mutatingRowKey, setMutatingRowKey] = useState<string | null>(null);
  const [editingClosure, setEditingClosure] = useState<ClosureEditForm | null>(null);
  const [editingCash, setEditingCash] = useState<CashEditForm | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [includePhotosInPdf, setIncludePhotosInPdf] = useState(true);
  const [downloadingPdfKey, setDownloadingPdfKey] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const historyRequestId = useRef(0);
  const printRef = useRef<HTMLDivElement | null>(null);

  function applyPreset(next: PeriodPreset) {
    setPreset(next);
    setShowAllDates(false);
    const todayTz = getTodayInTimeZone(executive ? "America/Cancun" : undefined) || initialDate;
    if (next === "hoy") {
      setFromDate(todayTz);
      setToDate(todayTz);
    } else if (next === "ayer") {
      const y = shiftISODate(todayTz, -1);
      setFromDate(y);
      setToDate(y);
    } else if (next === "7d") {
      setFromDate(shiftISODate(todayTz, -6));
      setToDate(todayTz);
    } else if (next === "30d") {
      setFromDate(shiftISODate(todayTz, -29));
      setToDate(todayTz);
    }
  }

  const fetchHistory = useCallback(async () => {
    const requestId = ++historyRequestId.current;
    setLoading(true);
    setFetchError(null);
    try {
      async function loadAll<T>(table: "daily_closures" | "daily_cash_reports") {
        return collectHistoryPages<T>(async (offset, pageSize) => {
          const result = await supabase.from(table).select("*")
            .order("fecha").order("id").range(offset, offset + pageSize - 1);
          if (result.error) throw new Error(`${table}: ${result.error.message}`);
          return result.data as T[];
        });
      }
      const [closureRows, cashRows] = await Promise.all([
        loadAll<ClosureRecord>("daily_closures"),
        loadAll<DailyCashReport>("daily_cash_reports"),
      ]);
      if (requestId !== historyRequestId.current) return;
      setAllClosures(closureRows);
      setAllCashReports(cashRows);
    } catch (error) {
      if (requestId === historyRequestId.current) {
        setFetchError(error instanceof Error ? error.message : "Error al consultar el historial.");
      }
    } finally {
      if (requestId === historyRequestId.current) setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel("lechique-ops:history")
      .on("postgres_changes", { event: "*", schema: "public", table: "daily_closures" }, () => { if (active) void fetchHistory(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "daily_cash_reports" }, () => { if (active) void fetchHistory(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") void fetchHistory();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setFetchError("No se pudo conectar a las actualizaciones en vivo.");
        }
      });
    void Promise.resolve().then(() => { if (active) return fetchHistory(); });
    return () => {
      active = false;
      historyRequestId.current += 1;
      void supabase.removeChannel(channel);
    };
  }, [fetchHistory, supabase]);

  const closures = useMemo(() => {
    const withNorm = allClosures.map((c) => ({
      raw: c,
      norm: normalizeClosureRow(c as unknown as Record<string, unknown>),
    }));
    const filtered = showAllDates
      ? withNorm
      : withNorm.filter(
          ({ norm }) =>
            norm.date.length === 10 &&
            norm.date >= fromDate &&
            norm.date <= toDate
        );
    filtered.sort((a, b) => a.norm.date.localeCompare(b.norm.date));
    return filtered.map((f) => f.raw);
  }, [allClosures, fromDate, showAllDates, toDate]);

  const cashReports = useMemo(() => {
    const withNorm = allCashReports.map((r) => ({
      raw: r,
      norm: normalizeCashReportRow(r as unknown as Record<string, unknown>),
    }));
    const filtered = showAllDates
      ? withNorm
      : withNorm.filter(
          ({ norm }) =>
            norm.date.length === 10 &&
            norm.date >= fromDate &&
            norm.date <= toDate
        );
    filtered.sort((a, b) => a.norm.date.localeCompare(b.norm.date));
    return filtered.map((f) => ({ ...f.raw, fecha: f.norm.date || f.raw.fecha }));
  }, [allCashReports, fromDate, showAllDates, toDate]);

  const normalizedClosures = useMemo(
    () =>
      closures.map((c) =>
        normalizeClosureRow(c as unknown as Record<string, unknown>)
      ),
    [closures]
  );
  const timingHistory = useMemo(() => closures.flatMap((closure) => {
    const summary = readTableTimingsSummary(closure.table_timings_summary);
    return summary ? [{ fecha: closure.fecha, summary }] : [];
  }), [closures]);
  const averageTableMinutes = useMemo(() => {
    const values = timingHistory.flatMap(({ summary }) => summary.rows)
      .flatMap((row) => row.total_minutes === null ? [] : [row.total_minutes]);
    return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
  }, [timingHistory]);
  const averageSegments = useMemo(() => averageTimingSegments(timingHistory.flatMap(({ summary }) => summary.rows)), [timingHistory]);

  const executiveCategories = useMemo(() => {
    const categories = new Map<string, { pax: number; alimentos: number }>();
    for (const report of cashReports) {
      if (!Array.isArray(report.mesas_data)) continue;
      for (const row of report.mesas_data) {
        if (row.estado === "CANCELADA" || row.estado === "NO_SHOW") continue;
        const category = row.categoria || "Sin categoría";
        const current = categories.get(category) ?? { pax: 0, alimentos: 0 };
        current.pax += Number(row.pax) || 0;
        current.alimentos += Number(row.precio_manual) || 0;
        categories.set(category, current);
      }
    }
    return [...categories.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [cashReports]);

  const summary = useMemo(() => {
    if (tab === "cierre") {
      const pax = normalizedClosures.reduce((sum, c) => sum + c.pax, 0);
      const total = normalizedClosures.reduce(
        (sum, c) => sum + (executive ? c.alimentos + c.bebidas : c.total), 0
      );
      const avgOcc =
        normalizedClosures.length > 0
          ? normalizedClosures.reduce((sum, c) => sum + c.ocupacion, 0) /
            normalizedClosures.length
          : 0;
      return {
        pax,
        total,
        ticket: pax > 0 ? total / pax : 0,
        ocupacion: avgOcc,
        bars: normalizedClosures.map((c) => ({
          label: formatShortDateEs(c.date),
          value: executive ? c.alimentos + c.bebidas : c.total,
        })),
      };
    }

    const pax = cashReports.reduce(
      (sum, r) => sum + (Number(r.pax_total) || 0),
      0
    );
    const total = cashReports.reduce(
      (sum, r) => sum + (executive
        ? (Number(r.total_alimentos) || 0) + (Number(r.total_bebidas) || 0)
        : (Number(r.total_general) || 0)),
      0
    );
    return {
      pax,
      total,
      ticket: pax > 0 ? total / pax : 0,
      ocupacion: 0,
      bars: cashReports.map((r) => ({
        label: `${formatShortDateEs(r.fecha)} ${r.turno.slice(0, 1).toUpperCase()}`,
        value: Number(r.total_general) || 0,
      })),
    };
  }, [cashReports, executive, normalizedClosures, tab]);

  const maxBar = useMemo(
    () => Math.max(1, ...summary.bars.map((b) => b.value)),
    [summary.bars]
  );

  function openClosureModal(c: ClosureRecord) {
    const privado = Number(c.report_data?.privadoExtra ?? 0);
    const alimentos = Number(c.venta_alimentos) || 0;
    const bebidas = Number(c.venta_bebidas) || 0;
    const totalManual =
      c.report_data?.totalGeneralOverride != null
        ? Number(c.report_data.totalGeneralOverride)
        : alimentos + bebidas + privado;

    setEditingClosure({
      id: c.id,
      originalFecha: c.fecha,
      fecha: c.fecha,
      comensales_pax: Number(c.comensales_pax) || 0,
      venta_alimentos: alimentos,
      venta_bebidas: bebidas,
      privado,
      total_manual: totalManual,
      no_shows: Number(c.no_shows) || 0,
      ocupacion_pct: Number(c.ocupacion_pct) || 0,
      cocineros_a: Number(c.cocineros_a) || 0,
      cocineros_b: Number(c.cocineros_b) || 0,
      cocineros_c: Number(c.cocineros_c) || 0,
      chef_turno: c.chef_turno ?? "",
      gerente_turno: c.gerente_turno ?? "",
      bitacora: c.bitacora ?? "",
      report_data: c.report_data ?? null,
    });
  }

  async function handleSaveClosureEdit() {
    if (!editingClosure || !isAdmin) return;
    const nextDate = editingClosure.fecha.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      onNotify?.("error", "Ingresa una fecha válida (YYYY-MM-DD).");
      return;
    }

    setSavingEdit(true);
    try {
      const existingReportData = editingClosure.report_data ?? {};
      const payload: Record<string, unknown> = {
        fecha: nextDate,
        service_date: nextDate,
        shift_date: nextDate,
        fecha_cierre: nextDate,
        fecha_servicio: nextDate,
        comensales_pax: Math.max(0, Math.round(Number(editingClosure.comensales_pax) || 0)),
        venta_alimentos: Math.max(0, Number(editingClosure.venta_alimentos) || 0),
        venta_bebidas: Math.max(0, Number(editingClosure.venta_bebidas) || 0),
        no_shows: Math.max(0, Math.round(Number(editingClosure.no_shows) || 0)),
        ocupacion_pct: Math.max(0, Number(editingClosure.ocupacion_pct) || 0),
        cocineros_a: Math.max(0, Math.round(Number(editingClosure.cocineros_a) || 0)),
        cocineros_b: Math.max(0, Math.round(Number(editingClosure.cocineros_b) || 0)),
        cocineros_c: Math.max(0, Math.round(Number(editingClosure.cocineros_c) || 0)),
        chef_turno: editingClosure.chef_turno,
        gerente_turno: editingClosure.gerente_turno,
        bitacora: editingClosure.bitacora,
        report_data: {
          ...existingReportData,
          privadoExtra: Math.max(0, Number(editingClosure.privado) || 0),
          totalGeneralOverride: Math.max(0, Number(editingClosure.total_manual) || 0),
          bitacora: editingClosure.bitacora,
          staff: {
            ...(existingReportData.staff ?? {}),
            chef_turno: editingClosure.chef_turno,
            gerente_turno: editingClosure.gerente_turno,
            cocineros_a: Math.max(0, Math.round(Number(editingClosure.cocineros_a) || 0)),
            cocineros_b: Math.max(0, Math.round(Number(editingClosure.cocineros_b) || 0)),
            cocineros_c: Math.max(0, Math.round(Number(editingClosure.cocineros_c) || 0)),
          },
        },
        updated_at: new Date().toISOString(),
      };

      const { error } = await safeSupabaseWrite(supabase, {
        table: "daily_closures",
        operation: "update",
        payload,
        matchColumn: editingClosure.id ? "id" : "fecha",
        matchValue: editingClosure.id ?? editingClosure.originalFecha,
      });

      if (error) {
        onNotify?.("error", error);
        return;
      }

      setEditingClosure(null);
      onNotify?.("info", `Cierre actualizado (${nextDate}).`);
      await fetchHistory();
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDeleteClosure(c: ClosureRecord, rowKey: string) {
    if (!isAdmin) return;
    if (!window.confirm(`¿Eliminar definitivamente el cierre del ${c.fecha}?`)) return;
    setMutatingRowKey(rowKey);
    try {
      const query = c.id
        ? supabase.from("daily_closures").delete().eq("id", c.id)
        : supabase.from("daily_closures").delete().eq("fecha", c.fecha);
      const { error } = await query;
      if (error) {
        onNotify?.("error", error.message);
        return;
      }
      onNotify?.("info", `Cierre del ${c.fecha} eliminado.`);
      await fetchHistory();
    } finally {
      setMutatingRowKey(null);
    }
  }

  function openCashModal(r: DailyCashReport) {
    setEditingCash({
      id: r.id,
      originalFecha: r.fecha,
      originalTurno: r.turno,
      fecha: r.fecha,
      turno: r.turno,
      pax_total: Number(r.pax_total) || 0,
      total_alimentos: Number(r.total_alimentos) || 0,
      total_bebidas: Number(r.total_bebidas) || 0,
      total_general: Number(r.total_general) || 0,
    });
  }

  async function handleSaveCashEdit() {
    if (!editingCash || !isAdmin) return;
    const nextDate = editingCash.fecha.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      onNotify?.("error", "Ingresa una fecha válida (YYYY-MM-DD).");
      return;
    }

    setSavingEdit(true);
    try {
      const payload: Record<string, unknown> = {
        fecha: nextDate,
        service_date: nextDate,
        shift_date: nextDate,
        fecha_cierre: nextDate,
        fecha_servicio: nextDate,
        turno: editingCash.turno,
        pax_total: Math.max(0, Math.round(Number(editingCash.pax_total) || 0)),
        total_alimentos: Math.max(0, Number(editingCash.total_alimentos) || 0),
        total_bebidas: Math.max(0, Number(editingCash.total_bebidas) || 0),
        total_general: Math.max(0, Number(editingCash.total_general) || 0),
        updated_at: new Date().toISOString(),
      };

      if (editingCash.id) {
        const { error } = await safeSupabaseWrite(supabase, {
          table: "daily_cash_reports",
          operation: "update",
          payload,
          matchColumn: "id",
          matchValue: editingCash.id,
        });
        if (error) {
          onNotify?.("error", error);
          return;
        }
      } else {
        const { error } = await supabase
          .from("daily_cash_reports")
          .update({
            fecha: nextDate,
            turno: editingCash.turno,
            pax_total: payload.pax_total,
            total_alimentos: payload.total_alimentos,
            total_bebidas: payload.total_bebidas,
            total_general: payload.total_general,
          })
          .eq("fecha", editingCash.originalFecha)
          .eq("turno", editingCash.originalTurno);
        if (error) {
          onNotify?.("error", error.message);
          return;
        }
      }

      setEditingCash(null);
      onNotify?.("info", `Reporte de caja actualizado (${nextDate}).`);
      await fetchHistory();
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleDeleteCash(r: DailyCashReport, rowKey: string) {
    if (!isAdmin) return;
    if (!window.confirm(`¿Eliminar el reporte de caja del ${r.fecha} (${r.turno})?`)) return;
    setMutatingRowKey(rowKey);
    try {
      const query = r.id
        ? supabase.from("daily_cash_reports").delete().eq("id", r.id)
        : supabase
            .from("daily_cash_reports")
            .delete()
            .eq("fecha", r.fecha)
            .eq("turno", r.turno);
      const { error } = await query;
      if (error) {
        onNotify?.("error", error.message);
        return;
      }
      onNotify?.("info", `Reporte de caja del ${r.fecha} eliminado.`);
      await fetchHistory();
    } finally {
      setMutatingRowKey(null);
    }
  }

  return (
    <div ref={printRef} className="space-y-6 print:bg-white print:text-black">
      {/* Selector de periodo + descarga */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5DE] pb-4 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE] gap-1">
            {(
              [
                { key: "hoy", label: "Hoy" },
                { key: "ayer", label: "Ayer" },
                { key: "7d", label: "Últimos 7 días" },
                { key: "30d", label: "Últimos 30 días" },
                { key: "custom", label: "Rango personalizado" },
              ] as const
            ).map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key)}
                className={`rounded-full px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
                  preset === p.key
                    ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                    : "text-[#71717A] hover:text-[#18181B]"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {preset === "custom" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="max-w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-base font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
              />
              <span className="font-mono text-xs text-[#71717A]">—</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="max-w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-base font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchHistory()}
            className="rounded-full border border-[#E7E5DE] bg-[#EFECE4] text-[#52525B] p-2.5 hover:bg-[#EFECE4] hover:text-[#18181B] transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
          </button>
          <button
            type="button"
            onClick={async () => {
              setPdfError(null);
              try {
                if (!printRef.current) throw new Error("No se encontró el área de impresión.");
                await waitForPrintImages(printRef.current);
                window.print();
              } catch (error) {
                const message = error instanceof Error ? error.message : "No se pudo preparar la impresión.";
                setPdfError(message);
                onNotify?.("error", message);
              }
            }}
            className="rounded-full bg-[#18181B] text-white font-semibold px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#27272A] transition-all shadow-lg shadow-sm flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>DESCARGAR REPORTE GENERAL (PDF)</span>
          </button>
        </div>
      </div>

      {/* Pestañas + opción incluir fotos en PDF */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="inline-flex rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE]">
          <button
            type="button"
            onClick={() => setTab("cierre")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "cierre"
                ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            Cierre General (Cocina)
          </button>
          <button
            type="button"
            onClick={() => setTab("caja")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "caja"
                ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            Historial Caja / Hostess
          </button>
        </div>

        {tab === "cierre" && (
          <label className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 font-mono text-[10px] text-[#52525B] cursor-pointer">
            <input
              type="checkbox"
              checked={includePhotosInPdf}
              onChange={(e) => setIncludePhotosInPdf(e.target.checked)}
              className="accent-[#18181B]"
            />
            <span>Incluir fotos al descargar PDF</span>
          </label>
        )}
      </div>

      {/* Error de Supabase visible si falla SELECT */}
      {fetchError && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900 print:hidden">
          Error al consultar historial en Supabase: {fetchError}
        </div>
      )}
      {pdfError && <p role="alert" className="text-sm text-red-700">{pdfError}</p>}

      {showAllDates && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-2 print:hidden">
          <span>
            Mostrando todos los registros guardados ({tab === "cierre" ? allClosures.length : allCashReports.length} en total).
          </span>
          <button
            type="button"
            onClick={() => setShowAllDates(false)}
            className="font-mono text-[10px] uppercase underline cursor-pointer"
          >
            Volver al filtro de fechas
          </button>
        </div>
      )}

      {/* KPIs globales */}
      <section className="rounded-2xl border border-[#E7E5DE] bg-white p-4">
        <h2 className="font-semibold">Resumen de Tiempos</h2>
        <p className="mt-1 text-xl font-bold">Total: {formatTableDuration(averageTableMinutes)}</p>
        <div className="mt-2 grid gap-2 text-sm sm:grid-cols-3">
          <p>Mezcal &rarr; Entrantes: <strong>{averageSegments.mezcal_to_mandarina_seconds === null ? "—" : formatElapsed(averageSegments.mezcal_to_mandarina_seconds)}</strong></p>
          <p>Entrantes &rarr; Postres: <strong>{averageSegments.mandarina_to_postres_seconds === null ? "—" : formatElapsed(averageSegments.mandarina_to_postres_seconds)}</strong></p>
          <p>Postres → Bombones &amp; Ocultos: <strong>{averageSegments.postres_to_bombones_seconds === null ? "—" : formatElapsed(averageSegments.postres_to_bombones_seconds)}</strong></p>
        </div>
        {timingHistory.map(({ fecha, summary }, index) => <details key={`${fecha}-${index}`} className="mt-2">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">{fecha} · {formatTableDuration(summary.average_minutes)}</summary>
          <TableTimingsSummaryView summary={summary} />
        </details>)}
      </section>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-neutral-300 print:bg-white print:shadow-none">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] print:text-neutral-600">
            Comensales PAX
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B] print:text-black">
            {summary.pax}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E7E5DE] bg-gradient-to-br from-[#FAF9F5] to-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-black print:bg-white print:shadow-none">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#18181B] print:text-neutral-600">
            Ingreso Total
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B] print:text-black">
            ${summary.total.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-neutral-300 print:bg-white print:shadow-none">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] print:text-neutral-600">
            Ticket Promedio
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B] print:text-black">
            ${summary.ticket.toFixed(2)}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-neutral-300 print:bg-white print:shadow-none">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] print:text-neutral-600">
            Ocupación Promedio
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B] print:text-black">
            {summary.ocupacion.toFixed(1)}%
          </p>
        </div>
      </div>

      {/* Gráfica de barras */}
      {!executive && <section className="rounded-2xl border border-[#E7E5DE] bg-white p-5 space-y-3 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-neutral-300 print:bg-white print:shadow-none">
        <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.16em] font-semibold text-[#18181B] print:text-black">
          <BarChart3 className="h-4 w-4 text-[#D4AF37] print:text-black" />
          <span>Tendencia de Ventas Diarias</span>
        </div>

        {summary.bars.length === 0 ? (
          <div className="py-6 text-center space-y-2.5">
            <p className="text-xs text-[#71717A] print:text-neutral-500">
              Sin datos en el periodo {fromDate} a {toDate}.
            </p>
            {(tab === "cierre" ? allClosures.length : allCashReports.length) > 0 && (
              <button
                type="button"
                onClick={() => setShowAllDates(true)}
                className="rounded-full border border-[#18181B] bg-[#FAF9F5] px-4 py-1.5 font-mono text-[11px] font-semibold text-[#18181B] hover:bg-[#18181B] hover:text-white transition-colors cursor-pointer print:hidden"
              >
                Ver todos los cierres guardados (
                {tab === "cierre" ? allClosures.length : allCashReports.length})
              </button>
            )}
          </div>
        ) : (
          <div className="h-44 flex items-end gap-2 pt-4 border-b border-[#E7E5DE] pb-2 overflow-x-auto print:border-black">
            {summary.bars.map((bar, idx) => {
              const heightPct = Math.max(
                6,
                Math.round((bar.value / maxBar) * 100)
              );
              return (
                <div
                  key={`${bar.label}-${idx}`}
                  className="flex-1 min-w-[44px] flex flex-col items-center gap-1.5"
                >
                  <span className="font-mono text-[9px] text-[#52525B] tabular-nums print:text-neutral-600">
                    ${Math.round(bar.value).toLocaleString("es-MX")}
                  </span>
                  <div
                    style={{ height: `${heightPct}%` }}
                    className="w-full max-w-[36px] rounded-t-lg bg-gradient-to-t from-[#18181B] to-[#3F3F46] transition-all print:bg-black"
                  />
                  <span className="font-mono text-[9px] text-[#71717A] print:text-neutral-600">
                    {bar.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>}

      {/* Tabla detallada */}
      {!executive && <div className="rounded-2xl border border-[#E7E5DE] bg-white overflow-x-auto shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-neutral-300 print:bg-white print:shadow-none">
        {tab === "cierre" ? (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A] print:border-black print:bg-neutral-50 print:text-neutral-600">
                <th className="py-3 px-3.5">Fecha</th>
                <th className="py-3 px-3.5 text-right">PAX</th>
                <th className="py-3 px-3.5 text-right">Alimentos ($)</th>
                <th className="py-3 px-3.5 text-right">Bebidas ($)</th>
                <th className="py-3 px-3.5 text-right">Total ($)</th>
                <th className="py-3 px-3.5 text-right">Ocupación</th>
                <th className="py-3 px-3.5">Chef / Gerente</th>
                <th className="py-3 px-3.5 text-right print:hidden">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-[#18181B] print:divide-neutral-200 print:text-black">
              {closures.map((c, idx) => {
                const norm = normalizedClosures[idx];
                const rowKey = c.id ?? `closure-${norm.date}-${idx}`;
                const isBusy = mutatingRowKey === rowKey;
                const isDownloading = downloadingPdfKey === rowKey;
                return (
                  <tr key={rowKey} className="hover:bg-[#FAF9F5] transition-colors">
                    <td className="py-2.5 px-3.5 font-mono">
                      <span>
                        {formatShortDateEs(norm.date)}{" "}
                        <span className="text-[10px] text-[#71717A]">
                          ({norm.date})
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      {norm.pax}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      ${norm.alimentos.toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      ${norm.bebidas.toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-[#18181B] print:text-black">
                      ${norm.total.toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      {norm.ocupacion}%
                    </td>
                    <td className="py-2.5 px-3.5 text-[#52525B] print:text-black">
                      {norm.chef || "—"} / {norm.gerente || "—"}
                    </td>
                    <td className="py-2.5 px-3.5 text-right print:hidden">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy || isDownloading}
                          onClick={async () => {
                            setDownloadingPdfKey(rowKey);
                            setPdfError(null);
                            try {
                              const { exportOfficialClosurePdf } = await import(
                                "@/lib/closurePdfExport"
                              );
                              await exportOfficialClosurePdf({
                                supabase,
                                closure: norm,
                                includePhotos:
                                  includePhotosInPdf && norm.photos.length > 0,
                              });
                            } catch (error) {
                              const message = error instanceof Error ? error.message : "No se pudo preparar el PDF.";
                              setPdfError(message);
                              onNotify?.("error", message);
                            } finally {
                              setDownloadingPdfKey(null);
                            }
                          }}
                          className="rounded-lg border border-[#18181B] bg-[#18181B] px-2.5 py-1 text-[10px] font-mono text-white hover:bg-[#27272A] disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
                          title="Descargar PDF oficial del cierre"
                        >
                          <FileDown className="h-3 w-3" />
                          <span>{isDownloading ? "PDF..." : "Descargar PDF"}</span>
                        </button>
                        {onOpenInModule && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onOpenInModule("cierre", norm.date)}
                            className="rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1 text-[10px] font-mono text-[#52525B] hover:text-[#18181B] hover:border-[#18181B] inline-flex items-center gap-1 cursor-pointer"
                            title="Abrir en Cierre Diario"
                          >
                            <ExternalLink className="h-3 w-3" />
                            <span>Abrir cierre</span>
                          </button>
                        )}
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => openClosureModal(c)}
                              className="rounded-lg border border-[#E7E5DE] bg-white px-2.5 py-1 text-[10px] font-mono text-[#18181B] hover:border-[#18181B] inline-flex items-center gap-1 cursor-pointer"
                              title="Editar cierre completo y fecha"
                            >
                              <Pencil className="h-3 w-3" />
                              <span>Editar</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteClosure(c, rowKey)}
                              className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-mono text-red-600 hover:bg-red-100 inline-flex items-center gap-1 cursor-pointer"
                              title="Eliminar cierre"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span>Eliminar</span>
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A] print:border-black print:bg-neutral-50 print:text-neutral-600">
                <th className="py-3 px-3.5">Fecha</th>
                <th className="py-3 px-3.5">Turno</th>
                <th className="py-3 px-3.5 text-right">PAX</th>
                <th className="py-3 px-3.5 text-right">Alimentos ($)</th>
                <th className="py-3 px-3.5 text-right">Bebidas ($)</th>
                <th className="py-3 px-3.5 text-right">Total General ($)</th>
                {isAdmin && (
                  <th className="py-3 px-3.5 text-right print:hidden">Acciones Admin</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-[#18181B] print:divide-neutral-200 print:text-black">
              {cashReports.map((r, idx) => {
                const rowKey = r.id ?? `cash-${r.fecha}-${r.turno}-${idx}`;
                const isBusy = mutatingRowKey === rowKey;
                return (
                  <tr key={rowKey} className="hover:bg-[#FAF9F5] transition-colors">
                    <td className="py-2.5 px-3.5 font-mono">
                      <span>
                        {formatShortDateEs(r.fecha)}{" "}
                        <span className="text-[10px] text-[#71717A]">
                          ({r.fecha})
                        </span>
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 font-mono uppercase">
                      {TURNO_LABELS[r.turno]}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      {r.pax_total}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      ${Number(r.total_alimentos).toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      ${Number(r.total_bebidas).toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-[#18181B] print:text-black">
                      ${Number(r.total_general).toLocaleString("es-MX")}
                    </td>
                    {isAdmin && (
                      <td className="py-2.5 px-3.5 text-right print:hidden">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => openCashModal(r)}
                            className="rounded-lg border border-[#E7E5DE] bg-white px-2.5 py-1 text-[10px] font-mono text-[#18181B] hover:border-[#18181B] inline-flex items-center gap-1 cursor-pointer"
                            title="Editar caja y fecha"
                          >
                            <Pencil className="h-3 w-3" />
                            <span>Editar</span>
                          </button>
                          {onOpenInModule && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => onOpenInModule("caja", r.fecha)}
                              className="rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1 text-[10px] font-mono text-[#52525B] hover:text-[#18181B] hover:border-[#18181B] inline-flex items-center gap-1 cursor-pointer"
                              title="Abrir en Caja del Turno"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Abrir</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteCash(r, rowKey)}
                            className="rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[10px] font-mono text-red-600 hover:bg-red-100 inline-flex items-center gap-1 cursor-pointer"
                            title="Eliminar reporte"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>Eliminar</span>
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>}

      {executive && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-[#E7E5DE] bg-white p-4">
            <h2 className="font-bold">Tarifas y categorías · Caja</h2>
            <p className="mt-1 text-xs text-[#71717A]">PAX y alimentos de mesas registradas en caja; no incluye bebidas ni cargos extra.</p>
            {executiveCategories.length === 0 && <p className="mt-3 text-sm">Sin desglose registrado en este periodo.</p>}
            {executiveCategories.map(([name, values]) => (
              <div key={name} className="mt-2 flex flex-wrap justify-between gap-2 border-t border-[#E7E5DE] pt-2 text-sm">
                <span>{name}</span><span>{values.pax} PAX · ${values.alimentos.toLocaleString("es-MX")}</span>
              </div>
            ))}
          </section>
          <section className="space-y-3">
            <h2 className="font-bold">Pulso diario y bitácora</h2>
            {normalizedClosures.length === 0 && <p className="text-sm">Sin cierres en este periodo.</p>}
            {normalizedClosures.map((closure, index) => (
              <article key={closure.id ?? `${closure.date}-${index}`} className="rounded-2xl border border-[#E7E5DE] bg-white p-4">
                <h3 className="font-semibold">{closure.date}</h3>
                <p className="mt-1 text-sm">{closure.pax} PAX · Alimentos ${closure.alimentos.toLocaleString("es-MX")} · Bebidas ${closure.bebidas.toLocaleString("es-MX")}</p>
                <p className="mt-1 text-sm">Cancelaciones / no shows: {closure.cancelaciones}</p>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{closure.bitacora || "Sin notas de cierre."}</p>
              </article>
            ))}
          </section>
        </div>
      )}

      {/* Modal Admin: Editar Cierre Diario Completo */}
      {isAdmin && editingClosure && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border border-[#E7E5DE] bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E7E5DE] pb-3">
              <div>
                <h3 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B]">
                  Edición Total de Cierre Diario (Admin)
                </h3>
                <p className="text-[11px] text-[#71717A] mt-0.5">
                  Modifica cualquier campo o mueve el registro completo a otra fecha.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingClosure(null)}
                className="rounded-full p-1.5 text-[#71717A] hover:text-[#18181B] hover:bg-[#FAF9F5] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Fecha (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  value={editingClosure.fecha}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, fecha: e.target.value } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#D4AF37] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  PAX Totales
                </label>
                <input
                  type="number"
                  value={editingClosure.comensales_pax}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, comensales_pax: Number(e.target.value) } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Cancelaciones / No Shows
                </label>
                <input
                  type="number"
                  value={editingClosure.no_shows}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, no_shows: Number(e.target.value) } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Alimentos ($)
                </label>
                <input
                  type="number"
                  value={editingClosure.venta_alimentos}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setEditingClosure((prev) =>
                      prev
                        ? {
                            ...prev,
                            venta_alimentos: val,
                            total_manual: val + prev.venta_bebidas + prev.privado,
                          }
                        : prev
                    );
                  }}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Bebidas ($)
                </label>
                <input
                  type="number"
                  value={editingClosure.venta_bebidas}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setEditingClosure((prev) =>
                      prev
                        ? {
                            ...prev,
                            venta_bebidas: val,
                            total_manual: prev.venta_alimentos + val + prev.privado,
                          }
                        : prev
                    );
                  }}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Privado ($)
                </label>
                <input
                  type="number"
                  value={editingClosure.privado}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setEditingClosure((prev) =>
                      prev
                        ? {
                            ...prev,
                            privado: val,
                            total_manual:
                              prev.venta_alimentos + prev.venta_bebidas + val,
                          }
                        : prev
                    );
                  }}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Total ($)
                </label>
                <input
                  type="number"
                  value={editingClosure.total_manual}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, total_manual: Number(e.target.value) } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs font-semibold"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Ocupación (%)
                </label>
                <input
                  type="number"
                  value={editingClosure.ocupacion_pct}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, ocupacion_pct: Number(e.target.value) } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Chef en Turno
                </label>
                <input
                  type="text"
                  value={editingClosure.chef_turno}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, chef_turno: e.target.value } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Gerente en Turno
                </label>
                <input
                  type="text"
                  value={editingClosure.gerente_turno}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, gerente_turno: e.target.value } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Cocineros A / B / C
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <input
                    type="number"
                    value={editingClosure.cocineros_a}
                    onChange={(e) =>
                      setEditingClosure((prev) =>
                        prev ? { ...prev, cocineros_a: Number(e.target.value) } : prev
                      )
                    }
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2 py-2 font-mono text-xs text-center"
                    title="Cocineros A"
                  />
                  <input
                    type="number"
                    value={editingClosure.cocineros_b}
                    onChange={(e) =>
                      setEditingClosure((prev) =>
                        prev ? { ...prev, cocineros_b: Number(e.target.value) } : prev
                      )
                    }
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2 py-2 font-mono text-xs text-center"
                    title="Cocineros B"
                  />
                  <input
                    type="number"
                    value={editingClosure.cocineros_c}
                    onChange={(e) =>
                      setEditingClosure((prev) =>
                        prev ? { ...prev, cocineros_c: Number(e.target.value) } : prev
                      )
                    }
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2 py-2 font-mono text-xs text-center"
                    title="Cocineros C"
                  />
                </div>
              </div>
              <div className="sm:col-span-3 space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Bitácora
                </label>
                <textarea
                  rows={3}
                  value={editingClosure.bitacora}
                  onChange={(e) =>
                    setEditingClosure((prev) =>
                      prev ? { ...prev, bitacora: e.target.value } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E7E5DE] pt-3">
              <button
                type="button"
                onClick={() => setEditingClosure(null)}
                className="rounded-full border border-[#E7E5DE] px-4 py-2 font-mono text-[11px] uppercase tracking-wider text-[#71717A] hover:text-[#18181B] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void handleSaveClosureEdit()}
                className="rounded-full bg-[#18181B] text-white px-5 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#27272A] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingEdit ? "Guardando..." : "Guardar Cambios"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Admin: Editar Caja del Turno */}
      {isAdmin && editingCash && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="w-full max-w-lg rounded-3xl border border-[#E7E5DE] bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E7E5DE] pb-3">
              <div>
                <h3 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B]">
                  Edición de Caja del Turno (Admin)
                </h3>
                <p className="text-[11px] text-[#71717A] mt-0.5">
                  Corrige la fecha, turno o totales del reporte guardado.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCash(null)}
                className="rounded-full p-1.5 text-[#71717A] hover:text-[#18181B] hover:bg-[#FAF9F5] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Fecha (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  value={editingCash.fecha}
                  onChange={(e) =>
                    setEditingCash((prev) =>
                      prev ? { ...prev, fecha: e.target.value } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#D4AF37] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Turno
                </label>
                <select
                  value={editingCash.turno}
                  onChange={(e) =>
                    setEditingCash((prev) =>
                      prev ? { ...prev, turno: e.target.value as Turno } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                >
                  {TURNOS.map((t) => (
                    <option key={t} value={t}>
                      {TURNO_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  PAX Total
                </label>
                <input
                  type="number"
                  value={editingCash.pax_total}
                  onChange={(e) =>
                    setEditingCash((prev) =>
                      prev ? { ...prev, pax_total: Number(e.target.value) } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Alimentos ($)
                </label>
                <input
                  type="number"
                  value={editingCash.total_alimentos}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setEditingCash((prev) =>
                      prev
                        ? {
                            ...prev,
                            total_alimentos: val,
                            total_general: val + prev.total_bebidas,
                          }
                        : prev
                    );
                  }}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Bebidas ($)
                </label>
                <input
                  type="number"
                  value={editingCash.total_bebidas}
                  onChange={(e) => {
                    const val = Number(e.target.value) || 0;
                    setEditingCash((prev) =>
                      prev
                        ? {
                            ...prev,
                            total_bebidas: val,
                            total_general: prev.total_alimentos + val,
                          }
                        : prev
                    );
                  }}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Total General ($)
                </label>
                <input
                  type="number"
                  value={editingCash.total_general}
                  onChange={(e) =>
                    setEditingCash((prev) =>
                      prev ? { ...prev, total_general: Number(e.target.value) } : prev
                    )
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-xs font-semibold"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[#E7E5DE] pt-3">
              <button
                type="button"
                onClick={() => setEditingCash(null)}
                className="rounded-full border border-[#E7E5DE] px-4 py-2 font-mono text-[11px] uppercase tracking-wider text-[#71717A] hover:text-[#18181B] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void handleSaveCashEdit()}
                className="rounded-full bg-[#18181B] text-white px-5 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#27272A] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingEdit ? "Guardando..." : "Guardar Cambios"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
