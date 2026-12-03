"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, Printer, RefreshCw } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { TURNO_LABELS } from "@/lib/roles";
import type { DailyCashReport, DailyClosure } from "@/types/ops";

type PeriodPreset = "hoy" | "ayer" | "7d" | "30d" | "custom";
type HistoryTab = "cierre" | "caja";

interface DashboardHistoricoViewProps {
  initialDate: string;
}

function shiftDays(baseDate: string, delta: number): string {
  const d = new Date(`${baseDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function DashboardHistoricoView({
  initialDate,
}: DashboardHistoricoViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [preset, setPreset] = useState<PeriodPreset>("7d");
  const [fromDate, setFromDate] = useState(() => shiftDays(initialDate, -6));
  const [toDate, setToDate] = useState(initialDate);
  const [tab, setTab] = useState<HistoryTab>("cierre");
  const [closures, setClosures] = useState<DailyClosure[]>([]);
  const [cashReports, setCashReports] = useState<DailyCashReport[]>([]);
  const [loading, setLoading] = useState(false);

  function applyPreset(next: PeriodPreset) {
    setPreset(next);
    if (next === "hoy") {
      setFromDate(initialDate);
      setToDate(initialDate);
    } else if (next === "ayer") {
      const y = shiftDays(initialDate, -1);
      setFromDate(y);
      setToDate(y);
    } else if (next === "7d") {
      setFromDate(shiftDays(initialDate, -6));
      setToDate(initialDate);
    } else if (next === "30d") {
      setFromDate(shiftDays(initialDate, -29));
      setToDate(initialDate);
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
          label: c.fecha.slice(5),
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
        label: `${r.fecha.slice(5)} ${r.turno.slice(0, 1).toUpperCase()}`,
        value: Number(r.total_general) || 0,
      })),
    };
  }, [cashReports, closures, tab]);

  const maxBar = useMemo(
    () => Math.max(1, ...summary.bars.map((b) => b.value)),
    [summary.bars]
  );

  return (
    <div className="space-y-6">
      {/* Selector de periodo + descarga */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
        <div className="flex flex-wrap items-center gap-2">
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
              className={`border px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
                preset === p.key
                  ? "border-black bg-black text-white"
                  : "border-neutral-300 bg-white text-black hover:border-black"
              }`}
            >
              {p.label}
            </button>
          ))}

          {preset === "custom" && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="border border-neutral-300 px-2 py-1 text-xs font-mono"
              />
              <span className="font-mono text-xs">—</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="border border-neutral-300 px-2 py-1 text-xs font-mono"
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchHistory()}
            className="border border-neutral-300 bg-white p-2 hover:border-black cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="bg-black text-white px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>DESCARGAR REPORTE GENERAL (PDF)</span>
          </button>
        </div>
      </div>

      {/* Pestañas */}
      <div className="grid grid-cols-2 max-w-md border border-black">
        <button
          type="button"
          onClick={() => setTab("cierre")}
          className={`py-2 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
            tab === "cierre"
              ? "bg-black text-white"
              : "bg-white text-black hover:bg-neutral-100"
          }`}
        >
          Cierre General (Cocina)
        </button>
        <button
          type="button"
          onClick={() => setTab("caja")}
          className={`py-2 font-mono text-[11px] uppercase tracking-wider border-l border-black cursor-pointer ${
            tab === "caja"
              ? "bg-black text-white"
              : "bg-white text-black hover:bg-neutral-100"
          }`}
        >
          Historial Caja / Hostess
        </button>
      </div>

      {/* KPIs globales */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-neutral-300 bg-white p-3.5">
          <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-500">
            Comensales PAX
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1">
            {summary.pax}
          </p>
        </div>
        <div className="border border-black bg-black text-white p-3.5">
          <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-400">
            Ingreso Total
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1">
            ${summary.total.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="border border-neutral-300 bg-white p-3.5">
          <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-500">
            Ticket Promedio
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1">
            ${summary.ticket.toFixed(2)}
          </p>
        </div>
        <div className="border border-neutral-300 bg-white p-3.5">
          <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-500">
            Ocupación Promedio
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1">
            {summary.ocupacion.toFixed(1)}%
          </p>
        </div>
      </div>

      {/* Gráfica de barras monocromática */}
      <section className="border border-neutral-300 bg-white p-4 space-y-3">
        <div className="flex items-center gap-2 font-mono text-xs uppercase tracking-[0.16em] font-semibold">
          <BarChart3 className="h-4 w-4" />
          <span>Tendencia de Ventas Diarias</span>
        </div>

        {summary.bars.length === 0 ? (
          <p className="text-xs text-neutral-500 py-6 text-center">
            Sin datos en el periodo {fromDate} a {toDate}.
          </p>
        ) : (
          <div className="h-44 flex items-end gap-2 pt-4 border-b border-black pb-2 overflow-x-auto">
            {summary.bars.map((bar, idx) => {
              const heightPct = Math.max(
                6,
                Math.round((bar.value / maxBar) * 100)
              );
              return (
                <div
                  key={`${bar.label}-${idx}`}
                  className="flex-1 min-w-[44px] flex flex-col items-center gap-1"
                >
                  <span className="font-mono text-[9px] text-neutral-600 tabular-nums">
                    ${Math.round(bar.value).toLocaleString("es-MX")}
                  </span>
                  <div
                    style={{ height: `${heightPct}%` }}
                    className="w-full max-w-[36px] bg-black transition-all"
                  />
                  <span className="font-mono text-[9px] text-neutral-600">
                    {bar.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Tabla detallada */}
      <div className="border border-neutral-300 bg-white overflow-x-auto">
        {tab === "cierre" ? (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                <th className="py-2.5 px-3">Fecha</th>
                <th className="py-2.5 px-3 text-right">PAX</th>
                <th className="py-2.5 px-3 text-right">Alimentos ($)</th>
                <th className="py-2.5 px-3 text-right">Bebidas ($)</th>
                <th className="py-2.5 px-3 text-right">Total ($)</th>
                <th className="py-2.5 px-3 text-right">Ocupación</th>
                <th className="py-2.5 px-3">Chef / Gerente</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {closures.map((c) => {
                const total =
                  (Number(c.venta_alimentos) || 0) +
                  (Number(c.venta_bebidas) || 0);
                return (
                  <tr key={c.fecha}>
                    <td className="py-2.5 px-3 font-mono">{c.fecha}</td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {c.comensales_pax}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      ${Number(c.venta_alimentos).toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      ${Number(c.venta_bebidas).toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold">
                      ${total.toLocaleString("es-MX")}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {c.ocupacion_pct}%
                    </td>
                    <td className="py-2.5 px-3">
                      {c.chef_turno || "—"} / {c.gerente_turno || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                <th className="py-2.5 px-3">Fecha</th>
                <th className="py-2.5 px-3">Turno</th>
                <th className="py-2.5 px-3 text-right">PAX</th>
                <th className="py-2.5 px-3 text-right">Alimentos ($)</th>
                <th className="py-2.5 px-3 text-right">Bebidas ($)</th>
                <th className="py-2.5 px-3 text-right">Total General ($)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200">
              {cashReports.map((r) => (
                <tr key={`${r.fecha}-${r.turno}`}>
                  <td className="py-2.5 px-3 font-mono">{r.fecha}</td>
                  <td className="py-2.5 px-3 font-mono uppercase">
                    {TURNO_LABELS[r.turno]}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    {r.pax_total}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    ${Number(r.total_alimentos).toLocaleString("es-MX")}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    ${Number(r.total_bebidas).toLocaleString("es-MX")}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold">
                    ${Number(r.total_general).toLocaleString("es-MX")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
