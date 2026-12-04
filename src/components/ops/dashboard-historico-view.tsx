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
  const [y, m, d] = baseDate.split("-").map(Number);
  if (!y || !m || !d) return baseDate;
  const dateObj = new Date(y, m - 1, d, 12, 0, 0);
  dateObj.setDate(dateObj.getDate() + delta);
  const yy = dateObj.getFullYear();
  const mm = String(dateObj.getMonth() + 1).padStart(2, "0");
  const dd = String(dateObj.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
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
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-[#18181B] print:divide-neutral-200 print:text-black">
              {closures.map((c) => {
                const total =
                  (Number(c.venta_alimentos) || 0) +
                  (Number(c.venta_bebidas) || 0);
                return (
                  <tr key={c.fecha} className="hover:bg-[#FAF9F5] transition-colors">
                    <td className="py-2.5 px-3.5 font-mono">{c.fecha}</td>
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
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-[#18181B] print:divide-neutral-200 print:text-black">
              {cashReports.map((r) => (
                <tr key={`${r.fecha}-${r.turno}`} className="hover:bg-[#FAF9F5] transition-colors">
                  <td className="py-2.5 px-3.5 font-mono">{r.fecha}</td>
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
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
