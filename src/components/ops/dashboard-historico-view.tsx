"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, Calendar, Check, Printer, RefreshCw, Trash2, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { TURNO_LABELS } from "@/lib/roles";
import {
  formatShortDateEs,
  getTodayInTimeZone,
  shiftISODate,
} from "@/lib/timezone";
import type { DailyCashReport, DailyClosure } from "@/types/ops";

type PeriodPreset = "hoy" | "ayer" | "7d" | "30d" | "custom";
type HistoryTab = "cierre" | "caja";

interface DashboardHistoricoViewProps {
  initialDate: string;
  isAdmin?: boolean;
  onNotify?: (type: "info" | "error", message: string) => void;
}

export function DashboardHistoricoView({
  initialDate,
  isAdmin = false,
  onNotify,
}: DashboardHistoricoViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const anchorToday = useMemo(() => getTodayInTimeZone() || initialDate, [initialDate]);
  const [preset, setPreset] = useState<PeriodPreset>("7d");
  const [fromDate, setFromDate] = useState(() => shiftISODate(anchorToday, -6));
  const [toDate, setToDate] = useState(anchorToday);
  const [tab, setTab] = useState<HistoryTab>("cierre");
  const [closures, setClosures] = useState<DailyClosure[]>([]);
  const [cashReports, setCashReports] = useState<DailyCashReport[]>([]);
  const [loading, setLoading] = useState(false);
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [editingDateValue, setEditingDateValue] = useState("");
  const [mutatingRowKey, setMutatingRowKey] = useState<string | null>(null);

  function applyPreset(next: PeriodPreset) {
    setPreset(next);
    const todayTz = getTodayInTimeZone() || initialDate;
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
    setLoading(true);
    try {
      const [cRes, rRes] = await Promise.all([
        supabase
          .from("daily_closures")
          .select("*")
          .gte("fecha", fromDate)
          .lte("fecha", toDate)
          .order("fecha", { ascending: true }),
        supabase
          .from("daily_cash_reports")
          .select("*")
          .gte("fecha", fromDate)
          .lte("fecha", toDate)
          .order("fecha", { ascending: true }),
      ]);

      setClosures((cRes.data as DailyClosure[]) ?? []);
      setCashReports((rRes.data as DailyCashReport[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, [fromDate, supabase, toDate]);

  useEffect(() => {
    let active = true;
    async function run() {
      const [cRes, rRes] = await Promise.all([
        supabase
          .from("daily_closures")
          .select("*")
          .gte("fecha", fromDate)
          .lte("fecha", toDate)
          .order("fecha", { ascending: true }),
        supabase
          .from("daily_cash_reports")
          .select("*")
          .gte("fecha", fromDate)
          .lte("fecha", toDate)
          .order("fecha", { ascending: true }),
      ]);

      if (!active) return;
      setClosures((cRes.data as DailyClosure[]) ?? []);
      setCashReports((rRes.data as DailyCashReport[]) ?? []);
    }
    void run();
    return () => {
      active = false;
    };
  }, [fromDate, supabase, toDate]);

  const summary = useMemo(() => {
    if (tab === "cierre") {
      const pax = closures.reduce(
        (sum, c) => sum + (Number(c.comensales_pax) || 0),
        0
      );
      const total = closures.reduce(
        (sum, c) =>
          sum +
          (Number(c.venta_alimentos) || 0) +
          (Number(c.venta_bebidas) || 0),
        0
      );
      const avgOcc =
        closures.length > 0
          ? closures.reduce(
              (sum, c) => sum + (Number(c.ocupacion_pct) || 0),
              0
            ) / closures.length
          : 0;
      return {
        pax,
        total,
        ticket: pax > 0 ? total / pax : 0,
        ocupacion: avgOcc,
        bars: closures.map((c) => ({
          label: formatShortDateEs(c.fecha),
          value:
            (Number(c.venta_alimentos) || 0) + (Number(c.venta_bebidas) || 0),
        })),
      };
    }

    const pax = cashReports.reduce(
      (sum, r) => sum + (Number(r.pax_total) || 0),
      0
    );
    const total = cashReports.reduce(
      (sum, r) => sum + (Number(r.total_general) || 0),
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
  }, [cashReports, closures, tab]);

  async function handleSaveClosureDate(c: DailyClosure, rowKey: string) {
    const nextDate = editingDateValue.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      onNotify?.("error", "Ingresa una fecha válida (YYYY-MM-DD).");
      return;
    }
    setMutatingRowKey(rowKey);
    try {
      const query = c.id
        ? supabase.from("daily_closures").update({ fecha: nextDate }).eq("id", c.id)
        : supabase.from("daily_closures").update({ fecha: nextDate }).eq("fecha", c.fecha);
      const { error } = await query;
      if (error) {
        onNotify?.("error", error.message);
        return;
      }
      setEditingRowKey(null);
      onNotify?.("info", `Fecha actualizada a ${nextDate}.`);
      await fetchHistory();
    } finally {
      setMutatingRowKey(null);
    }
  }

  async function handleDeleteClosure(c: DailyClosure, rowKey: string) {
    if (!window.confirm(`¿Eliminar el cierre del ${c.fecha}?`)) return;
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

  async function handleSaveCashDate(r: DailyCashReport, rowKey: string) {
    const nextDate = editingDateValue.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      onNotify?.("error", "Ingresa una fecha válida (YYYY-MM-DD).");
      return;
    }
    setMutatingRowKey(rowKey);
    try {
      const query = r.id
        ? supabase.from("daily_cash_reports").update({ fecha: nextDate }).eq("id", r.id)
        : supabase
            .from("daily_cash_reports")
            .update({ fecha: nextDate })
            .eq("fecha", r.fecha)
            .eq("turno", r.turno);
      const { error } = await query;
      if (error) {
        onNotify?.("error", error.message);
        return;
      }
      setEditingRowKey(null);
      onNotify?.("info", `Fecha de caja actualizada a ${nextDate}.`);
      await fetchHistory();
    } finally {
      setMutatingRowKey(null);
    }
  }

  async function handleDeleteCash(r: DailyCashReport, rowKey: string) {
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

  const maxBar = useMemo(
    () => Math.max(1, ...summary.bars.map((b) => b.value)),
    [summary.bars]
  );

  return (
    <div className="space-y-6 print:bg-white print:text-black">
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
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
              />
              <span className="font-mono text-xs text-[#71717A]">—</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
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
            onClick={() => window.print()}
            className="rounded-full bg-[#18181B] text-white font-semibold px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#27272A] transition-all shadow-lg shadow-sm flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>DESCARGAR REPORTE GENERAL (PDF)</span>
          </button>
        </div>
      </div>

      {/* Pestañas */}
      <div className="inline-flex rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE] print:hidden">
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

      {/* KPIs globales */}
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
      <section className="rounded-2xl border border-[#E7E5DE] bg-white p-5 space-y-3 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-neutral-300 print:bg-white print:shadow-none">
        <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.16em] font-semibold text-[#18181B] print:text-black">
          <BarChart3 className="h-4 w-4 text-[#D4AF37] print:text-black" />
          <span>Tendencia de Ventas Diarias</span>
        </div>

        {summary.bars.length === 0 ? (
          <p className="text-xs text-[#71717A] py-6 text-center print:text-neutral-500">
            Sin datos en el periodo {fromDate} a {toDate}.
          </p>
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
      </section>

      {/* Tabla detallada */}
      <div className="rounded-2xl border border-[#E7E5DE] bg-white overflow-x-auto shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-neutral-300 print:bg-white print:shadow-none">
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
                {isAdmin && (
                  <th className="py-3 px-3.5 text-right print:hidden">Admin</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-[#18181B] print:divide-neutral-200 print:text-black">
              {closures.map((c, idx) => {
                const rowKey = c.id ?? `closure-${c.fecha}-${idx}`;
                const total =
                  (Number(c.venta_alimentos) || 0) +
                  (Number(c.venta_bebidas) || 0);
                const isEditing = editingRowKey === rowKey;
                const isBusy = mutatingRowKey === rowKey;
                return (
                  <tr key={rowKey} className="hover:bg-[#FAF9F5] transition-colors">
                    <td className="py-2.5 px-3.5 font-mono">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="date"
                            value={editingDateValue}
                            onChange={(e) => setEditingDateValue(e.target.value)}
                            className="rounded-lg border border-[#D4AF37] bg-white px-2 py-1 text-xs font-mono"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveClosureDate(c, rowKey)}
                            className="rounded-md bg-emerald-600 text-white p-1 hover:bg-emerald-700 cursor-pointer"
                            title="Guardar fecha"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRowKey(null)}
                            className="rounded-md bg-zinc-200 text-zinc-700 p-1 hover:bg-zinc-300 cursor-pointer"
                            title="Cancelar"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span>
                          {formatShortDateEs(c.fecha)}{" "}
                          <span className="text-[10px] text-[#71717A]">
                            ({c.fecha})
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      {c.comensales_pax}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      ${Number(c.venta_alimentos).toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      ${Number(c.venta_bebidas).toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono font-semibold text-[#18181B] print:text-black">
                      ${total.toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3.5 text-right font-mono">
                      {c.ocupacion_pct}%
                    </td>
                    <td className="py-2.5 px-3.5 text-[#52525B] print:text-black">
                      {c.chef_turno || "—"} / {c.gerente_turno || "—"}
                    </td>
                    {isAdmin && (
                      <td className="py-2.5 px-3.5 text-right print:hidden">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingRowKey(rowKey);
                              setEditingDateValue(c.fecha);
                            }}
                            className="rounded-lg border border-[#E7E5DE] bg-white px-2 py-1 text-[10px] font-mono text-[#52525B] hover:text-[#18181B] hover:border-[#18181B] inline-flex items-center gap-1 cursor-pointer"
                            title="Corregir fecha"
                          >
                            <Calendar className="h-3 w-3" />
                            <span>Fecha</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteClosure(c, rowKey)}
                            className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-600 hover:bg-red-100 cursor-pointer"
                            title="Eliminar cierre"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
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
                  <th className="py-3 px-3.5 text-right print:hidden">Admin</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-[#18181B] print:divide-neutral-200 print:text-black">
              {cashReports.map((r, idx) => {
                const rowKey = r.id ?? `cash-${r.fecha}-${r.turno}-${idx}`;
                const isEditing = editingRowKey === rowKey;
                const isBusy = mutatingRowKey === rowKey;
                return (
                  <tr key={rowKey} className="hover:bg-[#FAF9F5] transition-colors">
                    <td className="py-2.5 px-3.5 font-mono">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="date"
                            value={editingDateValue}
                            onChange={(e) => setEditingDateValue(e.target.value)}
                            className="rounded-lg border border-[#D4AF37] bg-white px-2 py-1 text-xs font-mono"
                          />
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveCashDate(r, rowKey)}
                            className="rounded-md bg-emerald-600 text-white p-1 hover:bg-emerald-700 cursor-pointer"
                            title="Guardar fecha"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingRowKey(null)}
                            className="rounded-md bg-zinc-200 text-zinc-700 p-1 hover:bg-zinc-300 cursor-pointer"
                            title="Cancelar"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span>
                          {formatShortDateEs(r.fecha)}{" "}
                          <span className="text-[10px] text-[#71717A]">
                            ({r.fecha})
                          </span>
                        </span>
                      )}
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
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setEditingRowKey(rowKey);
                              setEditingDateValue(r.fecha);
                            }}
                            className="rounded-lg border border-[#E7E5DE] bg-white px-2 py-1 text-[10px] font-mono text-[#52525B] hover:text-[#18181B] hover:border-[#18181B] inline-flex items-center gap-1 cursor-pointer"
                            title="Corregir fecha"
                          >
                            <Calendar className="h-3 w-3" />
                            <span>Fecha</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteCash(r, rowKey)}
                            className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-600 hover:bg-red-100 cursor-pointer"
                            title="Eliminar reporte"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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
      </div>
    </div>
  );
}
