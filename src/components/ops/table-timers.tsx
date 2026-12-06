"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import type { UserProfile } from "@/types/ops";

export interface TableTimer {
  status?: "SIN_INICIAR" | "EN_CURSO" | "PAUSADA" | "FINALIZADA";
  started_at?: string;
  started_by?: string;
  running_since?: string;
  finished_at?: string;
  elapsed_seconds?: number;
  total_minutes?: number;
  last_plated_at?: string;
  dessert_timestamps?: Record<string, { working_at?: string; served_at?: string }>;
}

interface TimerContextValue {
  fecha: string;
  timers: Record<string, TableTimer>;
  now: number;
  canEdit: boolean;
  error: string | null;
  update: (id: string, action: string) => Promise<void>;
}
const TimerContext = createContext<TimerContextValue | null>(null);

export function TableTimersProvider({ fecha, profile, children }: {
  fecha: string; profile: UserProfile; children: ReactNode;
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [timers, setTimers] = useState<Record<string, TableTimer>>({});
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [loadedDate, setLoadedDate] = useState("");
  const request = useRef(0);
  const generation = useRef(0);
  const canEdit = ["admin", "gerente_capitan", "sous_chef", "hostess", "pasteleria"].includes(profile.role);

  const refresh = useCallback(async () => {
    const requestId = ++request.current;
    const result = await supabase.from("shift_comandas").select("table_timers")
      .or(`fecha.eq.${fecha},service_date.eq.${fecha}`).maybeSingle();
    if (requestId !== request.current) return;
    if (result.error) {
      setError(`No se pudieron consultar los cronómetros: ${result.error.message}`);
      return;
    }
    setTimers((result.data?.table_timers ?? {}) as Record<string, TableTimer>);
    setLoadedDate(fecha);
    setError(null);
  }, [fecha, supabase]);

  useEffect(() => {
    let active = true;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    const channel = supabase.channel(`lechique-ops:table-timers:${fecha}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "shift_comandas" },
        () => { if (active) void refresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") { setConnectionError(null); void refresh(); }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnectionError("No se pudo conectar la sincronización de cronómetros.");
        }
      });
    void Promise.resolve().then(() => { if (active) return refresh(); });
    return () => {
      active = false;
      generation.current += 1;
      request.current += 1;
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [fecha, refresh, supabase]);

  const update = useCallback(async (id: string, action: string) => {
    const currentGeneration = generation.current;
    const { data, error: writeError } = await supabase.rpc("update_table_timer", {
      p_fecha: fecha, p_reserva_id: id, p_action: action,
    });
    if (writeError) throw new Error(writeError.message);
    if (currentGeneration !== generation.current) return;
    request.current += 1;
    setTimers((current) => ({ ...current, [id]: data as TableTimer }));
    setError(null);
    void refresh();
  }, [fecha, refresh, supabase]);

  const value = useMemo(() => ({
    fecha, timers: loadedDate === fecha ? timers : {}, now, canEdit,
    error: error ?? connectionError ?? (loadedDate === fecha ? null : "Cargando cronómetros..."), update,
  }), [fecha, timers, now, canEdit, error, connectionError, loadedDate, update]);
  return <TimerContext.Provider value={value}>{children}</TimerContext.Provider>;
}

export function useTableTimers() {
  const value = useContext(TimerContext);
  if (!value) throw new Error("Falta el proveedor de cronómetros.");
  return value;
}

export function TableTimerControls({ reservationId }: { reservationId: string }) {
  const { timers, now, canEdit, error, update } = useTableTimers();
  const [busy, setBusy] = useState(false);
  const [writeError, setWriteError] = useState("");
  const timer = timers[reservationId];
  const status = timer?.status ?? "SIN_INICIAR";
  const runningSince = timer?.running_since ? Date.parse(timer.running_since) : NaN;
  const seconds = Math.max(0, Math.floor((Number(timer?.elapsed_seconds) || 0) +
    (status === "EN_CURSO" && now && Number.isFinite(runningSince) ? Math.max(0, (now - runningSince) / 1000) : 0)));
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, "0")).join(":");

  async function act(action: string) {
    if (busy) return;
    if (action === "reset" && !window.confirm("¿Reiniciar el cronómetro de esta mesa?")) return;
    if (action === "pause" && !window.confirm("¿Pausar el cronómetro de esta mesa?")) return;
    if (action === "finish" && !window.confirm("¿Cerrar el tiempo de esta mesa?")) return;
    setBusy(true);
    setWriteError("");
    try { await update(reservationId, action); }
    catch (err) { setWriteError(err instanceof Error ? err.message : "No se pudo guardar el cronómetro."); }
    finally { setBusy(false); }
  }
  const button = "min-h-11 rounded-lg border border-[#E7E5DE] px-2 text-xs font-semibold touch-manipulation disabled:opacity-50";
  return <div className="flex flex-wrap items-center gap-1.5" onClick={(event) => event.stopPropagation()}>
    {status === "SIN_INICIAR" ? <span className="text-xs text-[#71717A]">Sin iniciar</span>
      : status === "FINALIZADA" ? <span className="text-xs font-bold text-emerald-700">✓ {Math.floor((timer?.total_minutes ?? 0) / 60)}h {(timer?.total_minutes ?? 0) % 60}m</span>
        : <span className="font-mono text-xs font-bold">⏱ {clock}{status === "PAUSADA" ? " · Pausada" : ""}</span>}
    {canEdit && status === "SIN_INICIAR" && <button type="button" disabled={busy || Boolean(error)} className={`${button} bg-[#E11D48] text-white`} onClick={() => void act("start")}>▶ Iniciar Mesa</button>}
    {canEdit && (status === "EN_CURSO" || status === "PAUSADA") && <>
      <button type="button" disabled={busy} className={button} onClick={() => void act(status === "EN_CURSO" ? "pause" : "resume")}>{status === "EN_CURSO" ? "Pausar" : "Reanudar"}</button>
      <button type="button" disabled={busy} className={button} onClick={() => void act("finish")}>⏹ Cerrar tiempo</button>
    </>}
    {canEdit && status !== "SIN_INICIAR" && <button type="button" disabled={busy} className={button} onClick={() => void act("reset")}>Reiniciar</button>}
    {(writeError || error) && <span role="alert" className="w-full text-xs text-red-700">{writeError || error}</span>}
  </div>;
}
