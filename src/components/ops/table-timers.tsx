"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getSupabaseClient } from "@/lib/supabase";
import {
  DEFAULT_DESSERT_TIMER_THRESHOLDS,
  DEFAULT_TABLE_TIMER_THRESHOLDS,
  formatElapsed,
  getElapsedTone,
  type ElapsedThresholds,
} from "@/lib/elapsedIndicators";
import type { MenuItem, ShiftComanda, UserProfile } from "@/types/ops";
import { getMenuDesserts } from "@/lib/dessertBoard";

const SAFETY_TIMEOUT_MS = 6000;
const RECENT_WRITE_SHIELD_MS = 15000;

export type TableTimerAction = "start" | "pause" | "resume" | "finish" | "reset";

/** Devuelve el timestamp (ms) de inicio real de la mesa, o null si aún no inicia. */
export function getTimerStartEpoch(timer?: TableTimer | null): number | null {
  if (!timer || timer.status === "SIN_INICIAR") return null;
  const raw = timer.started_at ?? timer.mezcal_at ?? timer.running_since;
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Reacomoda las mesas conforme se van iniciando en servicio real:
 * 1) Primero las mesas ya iniciadas, en orden cronológico estricto de `started_at`
 *    (respetando el orden real de la línea de meseros aunque una mesa llegue adelantada).
 * 2) Debajo, las mesas aún sin iniciar en su orden original de reserva.
 */
export function sortComandasByArrivalOrder<T extends { id: string }>(
  items: T[],
  timers: Record<string, TableTimer | undefined>
): T[] {
  return items
    .map((item, idx) => ({
      item,
      idx,
      startedMs: getTimerStartEpoch(timers[item.id]),
    }))
    .sort((a, b) => {
      const aStarted = a.startedMs !== null;
      const bStarted = b.startedMs !== null;
      if (aStarted && bStarted) {
        if (a.startedMs !== b.startedMs) return a.startedMs! - b.startedMs!;
        return a.idx - b.idx;
      }
      if (aStarted !== bStarted) return aStarted ? -1 : 1;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

export interface TableTimer {
  status?: "SIN_INICIAR" | "EN_CURSO" | "PAUSADA" | "FINALIZADA";
  started_at?: string;
  started_by?: string;
  running_since?: string;
  paused_at?: string;
  finished_at?: string;
  elapsed_seconds?: number;
  total_minutes?: number;
  last_plated_at?: string;
  mezcal_at?: string;
  mezcal_elapsed_seconds?: number;
  mandarina_at?: string;
  mandarina_elapsed_seconds?: number;
  postres_at?: string;
  postres_elapsed_seconds?: number;
  menu_progress?: Record<
    string,
    { name: string; at: string; elapsed_seconds: number }
  >;
  dessert_timestamps?: Record<
    string,
    { working_at?: string; served_at?: string }
  >;
}

interface TimerContextValue {
  fecha: string;
  timers: Record<string, TableTimer>;
  now: number;
  canEdit: boolean;
  error: string | null;
  update: (id: string, action: TableTimerAction | string) => Promise<void>;
  markCourse: (id: string, dishId: string) => Promise<void>;
  refresh: () => Promise<void>;
}

const TimerContext = createContext<TimerContextValue | null>(null);

function isStartedTimer(t?: TableTimer | null): t is TableTimer {
  return Boolean(
    t &&
      (t.status === "EN_CURSO" ||
        t.status === "PAUSADA" ||
        t.status === "FINALIZADA")
  );
}

function normalizeSlugTokens(guestName: string): string[] {
  return (guestName ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((tok) => tok.length >= 3 && !/^(sra?|srta|mr|mrs|ms|dr|dra|hab|mesa)$/.test(tok));
}

function readLocalTimers(fecha: string): Record<string, TableTimer> {
  if (typeof window === "undefined" || !fecha) return {};
  try {
    const raw = window.localStorage.getItem(`lechique_table_timers_${fecha}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, TableTimer>)
      : {};
  } catch {
    return {};
  }
}

function writeLocalTimers(fecha: string, map: Record<string, TableTimer>) {
  if (typeof window === "undefined" || !fecha) return;
  try {
    window.localStorage.setItem(
      `lechique_table_timers_${fecha}`,
      JSON.stringify(map)
    );
  } catch {
    // Ignorar errores de almacenamiento
  }
}

function computeNextTimerFallback(
  prev: TableTimer | undefined,
  action: string,
  nowIso: string,
  actorName: string
): TableTimer {
  const current: TableTimer = { ...(prev ?? {}) };
  const status = current.status ?? "SIN_INICIAR";
  const nowMs = Date.parse(nowIso) || Date.now();
  const runningMs = current.running_since
    ? Date.parse(current.running_since)
    : NaN;
  const liveDelta =
    status === "EN_CURSO" && Number.isFinite(runningMs)
      ? Math.max(0, Math.floor((nowMs - runningMs) / 1000))
      : 0;
  const baseElapsed = Math.max(0, Number(current.elapsed_seconds) || 0);

  if (action === "start") {
    if (status === "EN_CURSO" || status === "PAUSADA" || status === "FINALIZADA") {
      return {
        ...current,
        mezcal_at: current.mezcal_at ?? current.started_at ?? nowIso,
      };
    }
    return {
      ...current,
      status: "EN_CURSO",
      started_at: current.started_at ?? nowIso,
      mezcal_at: current.mezcal_at ?? nowIso,
      mezcal_elapsed_seconds: current.mezcal_elapsed_seconds ?? 0,
      started_by: current.started_by ?? actorName,
      running_since: nowIso,
      elapsed_seconds: 0,
      finished_at: undefined,
      paused_at: undefined,
    };
  }

  if (action === "pause") {
    if (status !== "EN_CURSO") return current;
    const totalElapsed = baseElapsed + liveDelta;
    const next: TableTimer = {
      ...current,
      status: "PAUSADA",
      paused_at: nowIso,
      elapsed_seconds: totalElapsed,
    };
    delete next.running_since;
    return next;
  }

  if (action === "resume") {
    const next: TableTimer = {
      ...current,
      status: "EN_CURSO",
      started_at: current.started_at ?? nowIso,
      mezcal_at: current.mezcal_at ?? current.started_at ?? nowIso,
      started_by: current.started_by ?? actorName,
      running_since: nowIso,
      elapsed_seconds: baseElapsed,
    };
    delete next.paused_at;
    delete next.finished_at;
    return next;
  }

  if (action === "finish") {
    if (status === "FINALIZADA") return current;
    let totalElapsed = baseElapsed + liveDelta;
    if (status === "SIN_INICIAR" && totalElapsed === 0) {
      const stamps = Object.values(current.dessert_timestamps ?? {});
      const earliestMs = stamps.reduce<number>((min, s) => {
        const w = s.working_at ? Date.parse(s.working_at) : NaN;
        if (Number.isFinite(w) && w < min) return w;
        return min;
      }, Infinity);
      if (Number.isFinite(earliestMs) && earliestMs < nowMs) {
        totalElapsed = Math.max(0, Math.floor((nowMs - earliestMs) / 1000));
      }
    }
    const next: TableTimer = {
      ...current,
      status: "FINALIZADA",
      started_at: current.started_at ?? nowIso,
      finished_at: nowIso,
      elapsed_seconds: totalElapsed,
      total_minutes: Math.floor(totalElapsed / 60),
    };
    delete next.running_since;
    delete next.paused_at;
    return next;
  }

  if (action === "reset") {
    return {
      status: "EN_CURSO",
      started_at: nowIso,
      mezcal_at: nowIso,
      mezcal_elapsed_seconds: 0,
      started_by: actorName,
      running_since: nowIso,
      elapsed_seconds: 0,
      dessert_timestamps: current.dessert_timestamps ?? {},
    };
  }

  return current;
}

export function TableTimersProvider({
  fecha,
  profile,
  comandas = [],
  children,
}: {
  fecha: string;
  profile: UserProfile;
  comandas?: ShiftComanda[];
  children: ReactNode;
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [timers, setTimers] = useState<Record<string, TableTimer>>({});
  const [error, setError] = useState<string | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loadedDate, setLoadedDate] = useState("");
  const request = useRef(0);
  const generation = useRef(0);
  const comandasRef = useRef<ShiftComanda[]>(comandas);
  const recentWritesRef = useRef<
    Record<string, { timer: TableTimer; ts: number }>
  >({});
  const reboundPairsRef = useRef(new Set<string>());

  useEffect(() => {
    comandasRef.current = comandas;
  }, [comandas]);

  const canEdit = [
    "admin",
    "gerente_capitan",
    "sous_chef",
    "hostess",
    "pasteleria",
    "mesero",
  ].includes(profile.role);
  const actorName = profile.nombre?.trim() || profile.email || "Operaci\u00f3n";

  const reconcileAndMergeTimers = useCallback(
    (
      remoteRaw: Record<string, TableTimer>,
      shiftHasRow: boolean
    ): Record<string, TableTimer> => {
      const merged: Record<string, TableTimer> = { ...remoteRaw };
      const activeComandas = comandasRef.current.filter(
        (c) => (c.fecha || c.service_date || fecha) === fecha
      );
      const activeIds = new Set(activeComandas.map((c) => c.id));

      if (!shiftHasRow && activeComandas.length === 0) {
        writeLocalTimers(fecha, {});
        return {};
      }

      // 1. Re-vincular cronometros huerfanos (ej. cuando cambio mesa S/N -> Priv o se re-subio PDF)
      const orphanEntries = Object.entries(merged).filter(
        ([k, val]) => !activeIds.has(k) && isStartedTimer(val)
      );

      if (orphanEntries.length > 0) {
        const usedOrphans = new Set<string>();
        for (const comanda of activeComandas) {
          if (isStartedTimer(merged[comanda.id])) continue;
          const tokens = normalizeSlugTokens(comanda.huesped);
          if (tokens.length === 0) continue;

          const fullJoined = tokens.join("_");
          const match = orphanEntries.find(([orphanKey]) => {
            if (usedOrphans.has(orphanKey)) return false;
            const lowKey = orphanKey.toLowerCase();
            if (fullJoined.length >= 3 && lowKey.includes(`_${fullJoined}`)) {
              return true;
            }
            return tokens.some(
              (tok) => tok.length >= 4 && lowKey.includes(`_${tok}`)
            );
          });

          if (match) {
            const [oldKey, orphanTimer] = match;
            usedOrphans.add(oldKey);
            merged[comanda.id] = orphanTimer;
            const pairKey = `${fecha}:${oldKey}->${comanda.id}`;
            if (!reboundPairsRef.current.has(pairKey)) {
              reboundPairsRef.current.add(pairKey);
              void supabase
                .rpc("rebind_table_timer", {
                  p_fecha: fecha,
                  p_old_id: oldKey,
                  p_new_id: comanda.id,
                })
                .then(() => {});
            }
          }
        }
      }

      // 2. Escudo contra lecturas atrasadas (<15s) y respaldo local si la fila del turno sigue activa
      const nowMs = Date.now();
      const localBackup = readLocalTimers(fecha);

      for (const [id, entry] of Object.entries(recentWritesRef.current)) {
        if (nowMs - entry.ts <= RECENT_WRITE_SHIELD_MS) {
          if (!isStartedTimer(merged[id])) {
            merged[id] = entry.timer;
          }
        } else {
          delete recentWritesRef.current[id];
        }
      }

      if (shiftHasRow) {
        for (const comanda of activeComandas) {
          if (!isStartedTimer(merged[comanda.id]) && isStartedTimer(localBackup[comanda.id])) {
            merged[comanda.id] = localBackup[comanda.id];
            const recoverKey = `recover:${fecha}:${comanda.id}`;
            if (!reboundPairsRef.current.has(recoverKey) && localBackup[comanda.id].status === "EN_CURSO") {
              reboundPairsRef.current.add(recoverKey);
              void supabase
                .rpc("update_table_timer", {
                  p_fecha: fecha,
                  p_reserva_id: comanda.id,
                  p_action: "start",
                })
                .then(() => {});
            }
          }
        }
      }

      writeLocalTimers(fecha, merged);
      return merged;
    },
    [fecha, supabase]
  );

  const refresh = useCallback(async () => {
    const requestId = ++request.current;
    const controller = new AbortController();
    const timerId = window.setTimeout(
      () => controller.abort(),
      SAFETY_TIMEOUT_MS
    );
    try {
      const result = await supabase
        .from("shift_comandas")
        .select("id, table_timers")
        .or(`fecha.eq.${fecha},service_date.eq.${fecha}`)
        .order("updated_at", { ascending: false })
        .limit(1)
        .abortSignal(controller.signal);
      if (requestId !== request.current) return;
      if (result.error) {
        setError(
          `No se pudieron consultar los cron\u00f3metros: ${result.error.message}`
        );
        return;
      }
      const row = Array.isArray(result.data) ? result.data[0] : null;
      const remoteMap = (row?.table_timers ?? {}) as Record<string, TableTimer>;
      setTimers(reconcileAndMergeTimers(remoteMap, Boolean(row?.id)));
      setLoadedDate(fecha);
      setError(null);
    } catch {
      // Ignorar abortos de refresh en segundo plano
    } finally {
      window.clearTimeout(timerId);
    }
  }, [fecha, reconcileAndMergeTimers, supabase]);

  useEffect(() => {
    if (loadedDate === fecha && comandas.length > 0) {
      const timer = window.setTimeout(() => {
        setTimers((prev) => reconcileAndMergeTimers(prev, true));
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [comandas, fecha, loadedDate, reconcileAndMergeTimers]);

  useEffect(() => {
    let active = true;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    const channel = supabase
      .channel(`lechique-ops:table-timers:${fecha}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shift_comandas" },
        () => {
          if (active) void refresh();
        }
      )
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setConnectionError(null);
          void refresh();
        }
        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnectionError(
            "No se pudo conectar la sincronizaci\u00f3n de cron\u00f3metros."
          );
        }
      });
    void Promise.resolve().then(() => {
      if (active) return refresh();
    });
    return () => {
      active = false;
      generation.current += 1;
      request.current += 1;
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [fecha, refresh, supabase]);

  useEffect(() => {
    const syncTimers = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onForce = () => void refresh();
    const pollId = window.setInterval(syncTimers, 10000);
    document.addEventListener("visibilitychange", syncTimers);
    window.addEventListener("focus", onForce);
    window.addEventListener("online", onForce);
    window.addEventListener("lechique:force-sync", onForce);
    return () => {
      window.clearInterval(pollId);
      document.removeEventListener("visibilitychange", syncTimers);
      window.removeEventListener("focus", onForce);
      window.removeEventListener("online", onForce);
      window.removeEventListener("lechique:force-sync", onForce);
    };
  }, [refresh]);

  const fallbackDirectTimerUpdate = useCallback(
    async (
      id: string,
      action: string,
      signal: AbortSignal
    ): Promise<TableTimer> => {
      for (let attempt = 0; attempt < 3; attempt++) {
        const { data: rows, error: readErr } = await supabase
          .from("shift_comandas")
          .select("id, table_timers, updated_at")
          .or(`fecha.eq.${fecha},service_date.eq.${fecha}`)
          .order("updated_at", { ascending: false })
          .limit(1)
          .abortSignal(signal);

        if (readErr) throw new Error(readErr.message);
        const row = Array.isArray(rows) ? rows[0] : null;
        if (!row?.id) {
          throw new Error("No se encontr\u00f3 el turno activo para esta mesa.");
        }

        const nowIso = new Date(
          Math.max(
            Date.now(),
            row.updated_at ? Date.parse(String(row.updated_at)) + 1 : 0
          )
        ).toISOString();
        const existingMap =
          row.table_timers &&
          typeof row.table_timers === "object" &&
          !Array.isArray(row.table_timers)
            ? (row.table_timers as Record<string, TableTimer>)
            : {};
        const nextTimer = computeNextTimerFallback(
          existingMap[id],
          action,
          nowIso,
          actorName
        );
        const nextMap: Record<string, TableTimer> = {
          ...existingMap,
          [id]: nextTimer,
        };

        let query = supabase
          .from("shift_comandas")
          .update({
            table_timers: nextMap,
            updated_at: nowIso,
          })
          .eq("id", row.id);

        if (typeof row.updated_at === "string") {
          query = query.eq("updated_at", row.updated_at);
        }

        const { data: updated, error: updateErr } = await query
          .select("id")
          .abortSignal(signal)
          .maybeSingle();

        if (updateErr) throw new Error(updateErr.message);
        if (updated?.id) return nextTimer;
      }
      throw new Error(
        "El turno cambi\u00f3 simult\u00e1neamente. Intenta de nuevo en un instante."
      );
    },
    [actorName, fecha, supabase]
  );

  const update = useCallback(
    async (id: string, action: TableTimerAction | string) => {
      const cleanId = (id ?? "").trim();
      if (!cleanId) {
        throw new Error("La reserva no tiene un identificador v\u00e1lido.");
      }
      const currentGeneration = generation.current;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller.abort(),
        SAFETY_TIMEOUT_MS
      );

      try {
        const { data, error: writeError } = await supabase
          .rpc("update_table_timer", {
            p_fecha: fecha,
            p_reserva_id: cleanId,
            p_action: action,
          })
          .abortSignal(controller.signal);

        let resolvedTimer: TableTimer;

        if (!writeError && data && typeof data === "object") {
          const typed = data as TableTimer;
          const nowIso = new Date().toISOString();
          resolvedTimer =
            (action === "start" || action === "reset") && !typed.mezcal_at
              ? { ...typed, mezcal_at: typed.started_at ?? nowIso }
              : typed;
        } else if (writeError?.code === "42501") {
          throw new Error(writeError.message);
        } else if (
          action === "start" &&
          writeError?.message &&
          /ya tiene un cron[o\u00f3]metro/i.test(writeError.message)
        ) {
          await refresh();
          return;
        } else {
          resolvedTimer = await fallbackDirectTimerUpdate(
            cleanId,
            action,
            controller.signal
          );
        }

        if (currentGeneration !== generation.current) return;
        recentWritesRef.current[cleanId] = {
          timer: resolvedTimer,
          ts: Date.now(),
        };
        request.current += 1;
        setTimers((current) => {
          const next = { ...current, [cleanId]: resolvedTimer };
          writeLocalTimers(fecha, next);
          return next;
        });
        setError(null);
      } catch (err) {
        if (controller.signal.aborted) {
          throw new Error(
            "Tiempo de espera agotado (6s). Verifica la red e intenta de nuevo."
          );
        }
        throw err instanceof Error
          ? err
          : new Error("No se pudo actualizar el cron\u00f3metro de la mesa.");
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [fallbackDirectTimerUpdate, fecha, refresh, supabase]
  );

  const markCourse = useCallback(
    async (id: string, dishId: string) => {
      const currentGeneration = generation.current;
      const controller = new AbortController();
      const timeoutId = window.setTimeout(
        () => controller.abort(),
        SAFETY_TIMEOUT_MS
      );
      try {
        const { data, error: writeError } = await supabase
          .rpc("mark_menu_course", {
            p_fecha: fecha,
            p_reserva_id: id,
            p_dish_id: dishId,
          })
          .abortSignal(controller.signal);
        if (writeError) {
          throw new Error(writeError.message);
        }
        if (currentGeneration !== generation.current) return;
        const resolved = data as TableTimer;
        recentWritesRef.current[id] = { timer: resolved, ts: Date.now() };
        request.current += 1;
        setTimers((current) => {
          const next = { ...current, [id]: resolved };
          writeLocalTimers(fecha, next);
          return next;
        });
      } catch (err) {
        if (controller.signal.aborted) {
          throw new Error("Tiempo de espera agotado (6s) al marcar el tiempo.");
        }
        throw err;
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    [fecha, supabase]
  );

  const value = useMemo(
    () => ({
      fecha,
      timers: loadedDate === fecha ? timers : {},
      now,
      canEdit,
      error:
        error ??
        connectionError ??
        (loadedDate === fecha ? null : "Cargando cron\u00f3metros..."),
      update,
      markCourse,
      refresh,
    }),
    [
      fecha,
      timers,
      now,
      canEdit,
      error,
      connectionError,
      loadedDate,
      update,
      markCourse,
      refresh,
    ]
  );
  return (
    <TimerContext.Provider value={value}>{children}</TimerContext.Provider>
  );
}

export function useTableTimers() {
  const value = useContext(TimerContext);
  if (!value) throw new Error("Falta el proveedor de cron\u00f3metros.");
  return value;
}

export function TableTimerControls({
  reservationId,
  thresholds = DEFAULT_TABLE_TIMER_THRESHOLDS,
  readOnly = false,
}: {
  reservationId: string;
  thresholds?: ElapsedThresholds;
  readOnly?: boolean;
}) {
  const { timers, now, canEdit, error, update } = useTableTimers();
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [writeError, setWriteError] = useState("");
  const timer = timers[reservationId];
  const status = timer?.status ?? "SIN_INICIAR";
  const runningSince = timer?.running_since
    ? Date.parse(timer.running_since)
    : NaN;
  const seconds = Math.max(
    0,
    Math.floor(
      (Number(timer?.elapsed_seconds) || 0) +
        (status === "EN_CURSO" && now && Number.isFinite(runningSince)
          ? Math.max(0, (now - runningSince) / 1000)
          : 0)
    )
  );
  const clock = formatElapsed(seconds);
  const tone = getElapsedTone(
    seconds,
    thresholds.attentionSeconds,
    thresholds.delayedSeconds
  );
  const busy = busyAction !== null;

  async function act(action: TableTimerAction) {
    if (busy) return;
    if (
      action === "reset" &&
      !window.confirm("\u00bfReiniciar el cron\u00f3metro de esta mesa?")
    ) {
      return;
    }
    setBusyAction(action);
    setWriteError("");
    const safetyReset = window.setTimeout(
      () => setBusyAction(null),
      SAFETY_TIMEOUT_MS + 250
    );
    try {
      await update(reservationId, action);
    } catch (err) {
      setWriteError(
        err instanceof Error
          ? err.message
          : "No se pudo guardar el cron\u00f3metro."
      );
    } finally {
      window.clearTimeout(safetyReset);
      setBusyAction(null);
    }
  }

  const button =
    "min-h-9 rounded-lg border border-[#E7E5DE] px-2 text-xs font-semibold touch-manipulation disabled:opacity-50";
  const totalMinutes =
    typeof timer?.total_minutes === "number"
      ? timer.total_minutes
      : Math.floor(seconds / 60);

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      onClick={(event) => event.stopPropagation()}
    >
      {status === "SIN_INICIAR" ? (
        <span className="text-xs text-[#71717A]">Sin iniciar</span>
      ) : status === "FINALIZADA" ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700">
          {"\u2713 Finalizada \u00b7 "}
          {Math.floor(totalMinutes / 60)}h {totalMinutes % 60}m
        </span>
      ) : (
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-1 font-mono text-xs font-bold ${
            status === "PAUSADA"
              ? "bg-[#F6F5F0] text-[#52525B]"
              : tone === "delayed"
                ? "bg-rose-100 text-rose-800"
                : tone === "attention"
                  ? "bg-amber-100 text-amber-800"
                  : "bg-emerald-50 text-emerald-800"
          }`}
        >
          {"\u23F1 "}
          {clock}
          {status === "PAUSADA"
            ? " \u00b7 Pausada"
            : tone === "delayed"
              ? " \u00b7 Demorado"
              : tone === "attention"
                ? " \u00b7 Atenci\u00f3n"
                : " \u00b7 Normal"}
        </span>
      )}
      {canEdit && !readOnly && status === "SIN_INICIAR" && (
        <button
          type="button"
          disabled={busy}
          className={`${button} min-h-10 bg-[#E11D48] text-white border-[#E11D48]`}
          onClick={() => void act("start")}
        >
          {"\u25B6 Iniciar Mesa \u00b7 Mezcal"}
        </button>
      )}
      {canEdit && !readOnly && status === "EN_CURSO" && (
        <>
          <button
            type="button"
            disabled={busy}
            className={button}
            onClick={() => void act("pause")}
          >
            Pausar
          </button>
          <button
            type="button"
            disabled={busy}
            className={`${button} border-emerald-300 bg-emerald-50 text-emerald-800`}
            onClick={() => void act("finish")}
          >
            {"\u2713 Finalizar"}
          </button>
        </>
      )}
      {canEdit && !readOnly && status === "PAUSADA" && (
        <>
          <button
            type="button"
            disabled={busy}
            className={button}
            onClick={() => void act("resume")}
          >
            Reanudar
          </button>
          <button
            type="button"
            disabled={busy}
            className={`${button} border-emerald-300 bg-emerald-50 text-emerald-800`}
            onClick={() => void act("finish")}
          >
            {"\u2713 Finalizar"}
          </button>
        </>
      )}
      {canEdit && !readOnly && status === "FINALIZADA" && (
        <button
          type="button"
          disabled={busy}
          className={button}
          onClick={() => void act("resume")}
        >
          {"\u21BA Reabrir"}
        </button>
      )}
      {canEdit && !readOnly && status !== "SIN_INICIAR" && (
        <button
          type="button"
          disabled={busy}
          className={button}
          onClick={() => void act("reset")}
        >
          Reiniciar
        </button>
      )}
      {(writeError || error) && (
        <span role="alert" className="w-full text-xs text-red-700">
          {writeError || error}
        </span>
      )}
    </div>
  );
}

export function MenuProgress({
  reservationId,
  menuItems,
  readOnly = false,
}: {
  reservationId: string;
  menuItems: MenuItem[];
  readOnly?: boolean;
}) {
  const { timers, canEdit, markCourse } = useTableTimers();
  const [busyDishId, setBusyDishId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const timer = timers[reservationId];
  const ordered = menuItems
    .filter((item) => item.activo)
    .sort((a, b) => a.orden - b.orden);
  const entranteIdx = ordered.findIndex(
    (item) =>
      (item.seccion ?? "").toLocaleLowerCase("es").includes("entrant") ||
      Math.round(Number(item.orden)) === 9
  );
  const start = entranteIdx >= 0 ? entranteIdx : ordered.length > 0 ? 0 : -1;
  const dessertIds = new Set(getMenuDesserts(ordered).map((item) => item.id));
  const dessertStart = ordered.findIndex(
    (item, index) => index > start && dessertIds.has(item.id)
  );
  const remaining =
    start < 0
      ? []
      : ordered.slice(start, dessertStart < 0 ? undefined : dessertStart);
  const running = timer?.status === "EN_CURSO" || timer?.status === "PAUSADA";

  async function mark(id: string) {
    if (busyDishId) return;
    setBusyDishId(id);
    setError("");
    const safetyReset = window.setTimeout(
      () => setBusyDishId(null),
      SAFETY_TIMEOUT_MS + 250
    );
    try {
      await markCourse(reservationId, id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo marcar el tiempo."
      );
    } finally {
      window.clearTimeout(safetyReset);
      setBusyDishId(null);
    }
  }

  return (
    <details className="mt-2 text-xs">
      <summary className="min-h-10 cursor-pointer py-2 font-semibold">
        {"Men\u00fa restante \u00b7 "}
        {Object.keys(timer?.menu_progress ?? {}).length}/{remaining.length}
      </summary>
      {start < 0 ? (
        <p role="alert" className="text-amber-800">
          {"No hay tiempos activos configurados en el men\u00fa."}
        </p>
      ) : (
        <div className="flex flex-wrap gap-1">
          {remaining.map((item) => {
            const marked = Boolean(timer?.menu_progress?.[item.id]);
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={marked}
                disabled={
                  busyDishId === item.id ||
                  marked ||
                  !canEdit ||
                  readOnly ||
                  !running
                }
                onClick={() => void mark(item.id)}
                className={`min-h-10 rounded-lg border px-2 text-left disabled:opacity-60 ${
                  marked
                    ? "border-emerald-500 bg-emerald-50 text-emerald-800"
                    : "border-[#E7E5DE]"
                }`}
              >
                {marked ? "\u2713 " : ""}
                {item.platillo}
              </button>
            );
          })}
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
    </details>
  );
}

export function ReadOnlyComandasTimers({
  comandas,
}: {
  comandas: ShiftComanda[];
}) {
  const { canEdit } = useTableTimers();
  if (!canEdit || comandas.length === 0) return null;
  return (
    <section className="mb-4 rounded-2xl border border-[#E7E5DE] bg-white p-4 print:hidden">
      <h2 className="mb-3 text-sm font-semibold text-[#18181B]">
        {"Cron\u00f3metros por mesa"}
      </h2>
      <div className="flex flex-wrap gap-3">
        {comandas.map((comanda) => (
          <div
            key={comanda.id}
            className="rounded-xl border border-[#E7E5DE] p-3"
          >
            <p className="mb-1 text-xs font-semibold">
              Mesa {comanda.mesa} {"\u00b7"} {comanda.huesped}
            </p>
            <TableTimerControls reservationId={comanda.id} />
          </div>
        ))}
      </div>
    </section>
  );
}

export function DessertWorkIndicator({
  reservationId,
  dishId,
  working,
  thresholds = DEFAULT_DESSERT_TIMER_THRESHOLDS,
}: {
  reservationId: string;
  dishId: string;
  working: boolean;
  thresholds?: ElapsedThresholds;
}) {
  const { timers, now } = useTableTimers();
  if (!working) return null;
  const workingAt =
    timers[reservationId]?.dessert_timestamps?.[dishId]?.working_at;
  const started = workingAt ? Date.parse(workingAt) : NaN;
  if (!Number.isFinite(started) || !now) {
    return (
      <span className="inline-flex items-center rounded-full bg-[#F6F5F0] px-2 py-1 text-[10px] font-medium text-[#71717A]">
        {"Trabajando \u00b7 sin marca"}
      </span>
    );
  }
  const seconds = Math.max(0, Math.floor((now - started) / 1000));
  const tone = getElapsedTone(
    seconds,
    thresholds.attentionSeconds,
    thresholds.delayedSeconds
  );
  const toneClass =
    tone === "delayed"
      ? "bg-rose-100 text-rose-800"
      : tone === "attention"
        ? "bg-amber-100 text-amber-800"
        : "bg-emerald-50 text-emerald-800";
  const label =
    tone === "delayed"
      ? "Demorado"
      : tone === "attention"
        ? "Atenci\u00f3n"
        : "Normal";
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-1 font-mono text-[10px] font-semibold ${toneClass}`}
    >
      {"\u23F1 "}
      {formatElapsed(seconds)} {"\u00b7"} {label}
    </span>
  );
}