"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";

type Alert = { id: string; product_name: string; occurrences: number; missing_dates: string[] };

export function StockoutAlerts() {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    const result = await supabase.from("admin_stockout_alerts").select("id,product_name,occurrences,missing_dates")
      .eq("status", "ACTIVA").order("updated_at", { ascending: false });
    if (request !== requestId.current) return;
    if (result.error) { setError(result.error.message); return; }
    setAlerts((result.data ?? []) as Alert[]);
    setError("");
  }, [supabase]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel("lechique-ops:stockout-alerts")
      .on("postgres_changes", { event: "*", schema: "public", table: "admin_stockout_alerts" }, () => { if (active) void refresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") void refresh();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setError("Sin conexión a las alertas en vivo.");
      });
    void Promise.resolve().then(() => { if (active) return refresh(); });
    return () => { active = false; requestId.current += 1; void supabase.removeChannel(channel); };
  }, [refresh, supabase]);

  async function clarify(id: string) {
    if (!window.confirm("¿Marcar esta incidencia como aclarada con Almacén?")) return;
    const result = await supabase.rpc("clarify_warehouse_alert", { p_id: id });
    if (result.error) setError(result.error.message);
    else await refresh();
  }
  async function copyReport() {
    const report = alerts.map((alert) => `${alert.product_name}: ${alert.occurrences}ª vez · ${alert.missing_dates.join(", ")}`).join("\n");
    try { await navigator.clipboard.writeText(report); }
    catch (err) { setError(err instanceof Error ? err.message : "No se pudo copiar el reporte."); }
  }

  return <div className="fixed right-3 top-3 z-[70] print:hidden">
    <button type="button" aria-label={`Incidencias de almacén: ${alerts.length}`} onClick={() => setOpen(!open)}
      className="relative flex h-11 w-11 items-center justify-center rounded-full border border-[#E7E5DE] bg-white shadow">
      <Bell className="h-5 w-5" />
      {(alerts.length > 0 || error) && <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-[#E11D48] px-1 text-center text-xs text-white">{error ? "!" : alerts.length}</span>}
    </button>
    {!open && alerts.length > 0 && <button type="button" onClick={() => setOpen(true)} className="mt-1 max-w-[190px] rounded-lg bg-[#E11D48] p-2 text-left text-xs font-bold text-white">Incidencias reincidentes de Almacén</button>}
    {open && <div className="absolute right-0 top-14 max-h-[75vh] w-[min(90vw,420px)] overflow-y-auto rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-xl">
      <div className="flex items-center justify-between gap-2"><h2 className="font-bold">Incidencias Reincidentes de Almacén</h2><button type="button" onClick={() => setOpen(false)} className="min-h-11 px-2">Cerrar</button></div>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {alerts.length === 0 && <p className="text-sm">Sin incidencias activas.</p>}
      {alerts.map((alert) => <div key={alert.id} className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3">
        <p className="break-words font-bold text-red-800">{alert.product_name} · {alert.occurrences}ª vez</p>
        <p className="mt-1 text-sm">Fechas: {alert.missing_dates.join(", ")}</p>
        <button type="button" onClick={() => void clarify(alert.id)} className="mt-2 min-h-11 rounded-lg bg-white px-3 text-sm font-semibold">Marcar como aclarado con Almacén</button>
      </div>)}
      {alerts.length > 0 && <button type="button" onClick={() => void copyReport()} className="mt-3 min-h-11 rounded-xl bg-[#18181B] px-3 text-sm font-semibold text-white">Exportar / Copiar reporte para Almacén</button>}
    </div>}
  </div>;
}
