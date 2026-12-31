"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CakeSlice,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  FileUp,
  Flame,
  Plus,
  Save,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { sanitizeAllergyList } from "@/lib/allergyResolver";
import { analyzeDessertAllergies, getRecordedDessertChanges } from "@/lib/allergyResolver";
import {
  getFinishedDessertId,
  getMenuDesserts,
  isBombonesCourse,
  isOfficialDessertCourse,
  prepareDessertBoard,
  sanitizeOfficialDessertBoard,
} from "@/lib/dessertBoard";
import { isChefOrPrivateTable } from "@/components/ops/waiter-select";
import {
  DessertWorkIndicator,
  getTimerStartEpoch,
  sortComandasByArrivalOrder,
  TableTimerControls,
  useTableTimers,
} from "@/components/ops/table-timers";
import { useWaiterRotation } from "@/components/ops/use-waiter-rotation";
import { WaiterSelect } from "@/components/ops/waiter-select";
import { TURNO_LABELS } from "@/lib/roles";
import { getSupabaseClient } from "@/lib/supabase";
import { DEFAULT_TIMEZONE } from "@/lib/timezone";
import type {
  DessertBoardDish,
  DessertBoardState,
  DessertItemStatus,
  MenuItem,
  ShiftComanda,
  Turno,
} from "@/types/ops";

type PostresFilter =
  | "todas"
  | "alergias"
  | "celebraciones"
  | "pendientes"
  | "servidos";

type BoardChange = (board: DessertBoardState) => DessertBoardState;
type BoardQueue = {
  base: DessertBoardState;
  pending: Array<{ change: BoardChange; finishDishId: string | null; markServed: boolean; resolve: (saved: boolean) => void }>;
  running: boolean;
};

interface PostresViewProps {
  fecha: string;
  turno: Turno | "todos";
  comandas: ShiftComanda[];
  menuItems: MenuItem[];
  menuReady: boolean;
  canEditModule: boolean;
  canEditReservation?: boolean;
  onOpenPdfUpload: () => void;
  onUpdateComanda: (
    id: string,
    patch: Partial<ShiftComanda>,
    auditAction?: string
  ) => Promise<boolean>;
  onNotify: (type: "error" | "info", message: string) => void;
}

function cleanGuestName(raw: string): string {
  return raw
    .replace(/^(sr\.?|sra\.?|srta\.?|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/i, "")
    .trim();
}

function getCancunTimeNow(): string {
  try {
    return new Intl.DateTimeFormat("es-MX", {
      timeZone: DEFAULT_TIMEZONE,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toTimeString().slice(0, 5);
  }
}

function getLocalStorageKey(fecha: string): string {
  return `lechique_dessert_board_${fecha}`;
}

function readLocalBoards(fecha: string): Record<string, DessertBoardState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(getLocalStorageKey(fecha));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, DessertBoardState>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const sanitized: Record<string, DessertBoardState> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (!val || typeof val !== "object") continue;
      sanitized[key] = sanitizeOfficialDessertBoard(
        val,
        Boolean(val.has_celebration),
        { comandaId: key }
      );
    }
    return sanitized;
  } catch {
    return {};
  }
}

function writeLocalBoard(
  fecha: string,
  comandaId: string,
  board: DessertBoardState
) {
  if (typeof window === "undefined") return;
  try {
    const current = readLocalBoards(fecha);
    current[comandaId] = board;
    window.localStorage.setItem(
      getLocalStorageKey(fecha),
      JSON.stringify(current)
    );
  } catch {
    // Ignorar si storage está lleno
  }
}

function getComandaAllergies(comanda: ShiftComanda): string[] {
  const list: string[] = [];
  if (Array.isArray(comanda.alergias_limpias)) {
    list.push(...comanda.alergias_limpias);
  }
  if (Array.isArray(comanda.guest_profiles)) {
    for (const gp of comanda.guest_profiles) {
      if (gp.allergy) list.push(gp.allergy);
    }
  }
  return sanitizeAllergyList(list);
}

export function PostresView({
  fecha,
  turno,
  comandas,
  menuItems,
  menuReady,
  canEditModule,
  onOpenPdfUpload,
  onUpdateComanda,
  onNotify,
}: PostresViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const rotation = useWaiterRotation();
  const {
    timers,
    update: updateTimer,
    refresh: refreshTimers,
  } = useTableTimers();
  const boardQueues = useRef<Record<string, BoardQueue>>({});
  const attemptedMigration = useRef(new Set<string>());

  const [filter, setFilter] = useState<PostresFilter>("todas");
  const [sortMode, setSortMode] = useState<"llegada" | "hora">("llegada");
  const [boardOverrides, setBoardOverrides] = useState<
    Record<string, { board: DessertBoardState; pending: boolean }>
  >({});

  useEffect(() => {
    const clearSettledOverrides = () => {
      setBoardOverrides((prev) => {
        const next: Record<string, { board: DessertBoardState; pending: boolean }> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.pending) next[k] = v;
        }
        return Object.keys(next).length === Object.keys(prev).length ? prev : next;
      });
    };
    window.addEventListener("lechique:force-sync", clearSettledOverrides);
    return () => window.removeEventListener("lechique:force-sync", clearSettledOverrides);
  }, []);
  const [busyButtons, setBusyButtons] = useState<Record<string, boolean>>({});
  const [undoToast, setUndoToast] = useState<{
    comandaId: string;
    dishId: string;
    dishName: string;
    prevEstado: DessertItemStatus;
    prevHora: string | null;
  } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftMesa, setDraftMesa] = useState("");
  const [draftPax, setDraftPax] = useState(2);
  const [draftCelebraciones, setDraftCelebraciones] = useState("");
  const [draftNotas, setDraftNotas] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const { boards, migrationBoards } = useMemo(() => {
    const local = readLocalBoards(fecha);
    const merged: Record<string, DessertBoardState> = {};
    const cleanup: Record<string, DessertBoardState> = {};

    for (const c of comandas) {
      const remote = c.dessert_board;
      const override = boardOverrides[c.id];
      const existing = remote && override
        ? (override.pending || (Date.parse(override.board.updated_at ?? "") || 0) >= (Date.parse(remote.updated_at ?? "") || 0)
            ? override.board : remote)
        : remote ?? override?.board ?? local[c.id];
      const { board, needsMigration } = prepareDessertBoard(
        c.id, existing, menuItems, Boolean(c.celebraciones?.trim()), menuReady
      );
      merged[c.id] = board;
      if (needsMigration) cleanup[c.id] = board;
    }

    return { boards: merged, migrationBoards: cleanup };
  }, [boardOverrides, comandas, menuItems, menuReady, fecha]);

  const changesByComanda = useMemo(() => {
    const result: Record<string, Record<string, string>> = {};
    for (const comanda of comandas) {
      result[comanda.id] = getRecordedDessertChanges(comanda, getMenuDesserts(menuItems));
    }
    return result;
  }, [comandas, menuItems]);


  const persistBoard = useCallback((comandaId: string, change: BoardChange, finishDishId: string | null = null, markServed = false): Promise<boolean> => {
    const comanda = comandas.find((item) => item.id === comandaId);
    const board = boards[comandaId];
    if (!comanda || !board) {
      onNotify("error", "No se encontró el tablero de esta mesa.");
      return Promise.resolve(false);
    }
    const dateVal = comanda.fecha || comanda.service_date || fecha;
    const hasCelebration = Boolean(comanda.celebraciones?.trim());
    const queueKey = `${dateVal}:${comandaId}`;
    const queue = boardQueues.current[queueKey] ?? { base: board, pending: [], running: false };
    boardQueues.current[queueKey] = queue;

    function showPending() {
      const next = queue.pending.reduce((current, operation) => operation.change(current), queue.base);
      setBoardOverrides((prev) => ({ ...prev, [comandaId]: { board: next, pending: queue.pending.length > 0 } }));
    }

    async function drain() {
      queue.running = true;
      while (queue.pending.length > 0) {
        const operation = queue.pending[0];
        let success = false;
        const controller = new AbortController();
        const timeout = window.setTimeout(() => controller.abort(), 6000);
        try {
          for (let attempt = 0; attempt < 3; attempt++) {
            const rawNextBoard = operation.change(queue.base);
            const effectiveHasCeleb = hasCelebration;
            const nextBoard = sanitizeOfficialDessertBoard(
              rawNextBoard,
              effectiveHasCeleb,
              {
                comandaId,
                menuItems,
                recordedChanges: changesByComanda[comandaId],
                defaultServerName: comanda?.mesero,
              }
            );
            const timerChanged = nextBoard.dishes.some((dish) =>
              dish.estado !== "pendiente" &&
              dish.estado !== (queue.base.dishes.find((previous) => previous.id === dish.id)?.estado ?? "pendiente")
            );
            const bombonesDish = nextBoard.dishes.find((dish) =>
              isBombonesCourse(dish.nombre)
            );
            const shouldFinishTable =
              Boolean(operation.finishDishId) ||
              (bombonesDish?.estado === "listo" &&
                (queue.base.dishes.find((d) => isBombonesCourse(d.nombre))?.estado ??
                  "pendiente") !== "listo");

            const { data, error } = await supabase.rpc("save_dessert_board_v2", {
              p_fecha: dateVal,
              p_reserva_id: comandaId,
              p_board: nextBoard,
              p_expected_updated_at: queue.base.updated_at ?? null,
              p_finish_dish_id: shouldFinishTable
                ? bombonesDish?.id ?? operation.finishDishId
                : null,
              p_mark_served: operation.markServed,
            }).abortSignal(controller.signal);
            if (!error) {
              if (!data || !Array.isArray(data.dishes)) throw new Error("El servidor devolvió un tablero inválido.");
              queue.base = sanitizeOfficialDessertBoard(
                data as DessertBoardState,
                effectiveHasCeleb,
                {
                  comandaId,
                  menuItems,
                  recordedChanges: changesByComanda[comandaId],
                  defaultServerName: comanda?.mesero,
                }
              );
              writeLocalBoard(dateVal, comandaId, queue.base);
              if (shouldFinishTable) {
                await updateTimer(comandaId, "finish").catch(() => {});
              } else if (timerChanged) {
                void refreshTimers();
              }
              success = true;
              break;
            }
            if (error.code !== "40001" || attempt === 2) throw new Error(error.message || "Error de comunicación con el servidor.");
            const latest = await supabase.from("shift_comandas").select("dessert_board,comandas")
              .or(`fecha.eq.${dateVal},service_date.eq.${dateVal}`).abortSignal(controller.signal).maybeSingle();
            if (latest.error) throw new Error(latest.error.message);
            if (!latest.data) throw new Error("No se encontró el turno para actualizar el tablero.");
            const aggregate = latest.data.dessert_board as Record<string, DessertBoardState> | null;
            const nested = Array.isArray(latest.data.comandas)
              ? (latest.data.comandas as ShiftComanda[]).find((item) => item.id === comandaId)?.dessert_board
              : null;
            queue.base = prepareDessertBoard(
              comandaId, aggregate?.[comandaId] ?? nested, menuItems,
              hasCelebration, menuReady, changesByComanda[comandaId]
            ).board;
          }
        } catch (error) {
          onNotify("error", controller.signal.aborted
            ? "Tiempo de espera agotado (6s) al guardar postre. Reintenta."
            : `No se guardó el tablero: ${error instanceof Error ? error.message : "Error inesperado."}`);
        } finally {
          window.clearTimeout(timeout);
        }
        queue.pending.shift();
        showPending();
        operation.resolve(success);
      }
      queue.running = false;
      delete boardQueues.current[queueKey];
      window.setTimeout(() => {
        setBoardOverrides((prev) => {
          const entry = prev[comandaId];
          if (!entry || entry.pending) return prev;
          const copy = { ...prev };
          delete copy[comandaId];
          return copy;
        });
      }, 2500);
    }

    return new Promise((resolve) => {
      queue.pending.push({ change, finishDishId, markServed, resolve });
      showPending();
      if (!queue.running) void drain();
    });
  }, [boards, changesByComanda, comandas, fecha, menuItems, menuReady, onNotify, refreshTimers, supabase, updateTimer]);

  useEffect(() => {
    if (!canEditModule) return;
    for (const [comandaId, board] of Object.entries(migrationBoards)) {
      const key = JSON.stringify([fecha, comandaId, board.updated_at, board.dishes]);
      if (attemptedMigration.current.has(key)) continue;
      attemptedMigration.current.add(key);
      const comanda = comandas.find((item) => item.id === comandaId);
      void persistBoard(comandaId, (current) => prepareDessertBoard(
        comandaId, current, menuItems, Boolean(comanda?.celebraciones?.trim()), menuReady
      ).board);
    }
  }, [canEditModule, comandas, migrationBoards, fecha, menuItems, menuReady, persistBoard]);

  async function runWithButtonGuard(buttonKey: string, task: () => Promise<void>) {
    if (busyButtons[buttonKey]) return;
    setBusyButtons((prev) => ({ ...prev, [buttonKey]: true }));
    const safetyId = window.setTimeout(() => {
      setBusyButtons((prev) => {
        if (!prev[buttonKey]) return prev;
        const next = { ...prev };
        delete next[buttonKey];
        return next;
      });
    }, 6250);
    try {
      await task();
    } finally {
      window.clearTimeout(safetyId);
      setBusyButtons((prev) => {
        const next = { ...prev };
        delete next[buttonKey];
        return next;
      });
    }
  }

  function cycleDishStatus(comandaId: string, dishId: string) {
    const comanda = comandas.find((item) => item.id === comandaId);
    const queue = boardQueues.current[`${comanda?.fecha || comanda?.service_date || fecha}:${comandaId}`];
    const board = queue ? queue.pending.reduce((current, operation) => operation.change(current), queue.base) : boards[comandaId];
    if (!board) return;
    const selected = board.dishes.find((dish) => dish.id === dishId);
    if (!selected) {
      onNotify("error", "No se encontró el postre de esta mesa.");
      return;
    }
    const prevEstado = selected.estado;
    const prevHora = selected.listo_hora ?? null;
    const nextEstado: DessertItemStatus = selected.estado === "pendiente"
      ? "en_preparacion" : selected.estado === "en_preparacion" ? "listo" : "pendiente";
    const hora = nextEstado === "listo" ? getCancunTimeNow() : null;
    const finishId = getFinishedDessertId(selected, nextEstado);
    const currentTimerStatus = timers[comandaId]?.status ?? "SIN_INICIAR";

    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    setUndoToast({
      comandaId,
      dishId,
      dishName: selected.nombre,
      prevEstado,
      prevHora,
    });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
      undoTimerRef.current = null;
    }, 5000);

    void runWithButtonGuard(`${comandaId}:${dishId}`, async () => {
      if (
        !finishId &&
        (nextEstado === "en_preparacion" || nextEstado === "listo") &&
        currentTimerStatus === "SIN_INICIAR"
      ) {
        await updateTimer(comandaId, "start").catch(() => {});
      }
      await persistBoard(
        comandaId,
        (current) => ({
          ...current,
          dishes: current.dishes.map((dish) =>
            dish.id === dishId ||
            (selected.menu_item_id && dish.menu_item_id === selected.menu_item_id) ||
            dish.nombre === selected.nombre
              ? { ...dish, estado: nextEstado, listo_hora: hora }
              : dish
          ),
        }),
        finishId,
        nextEstado === "listo"
      );
    });
  }

  async function updateInlineField(
    comanda: ShiftComanda,
    patch: Partial<ShiftComanda>
  ) {
    const saved = await onUpdateComanda(comanda.id, {
      fecha: comanda.fecha || comanda.service_date || fecha,
      service_date: comanda.fecha || comanda.service_date || fecha,
      ...patch,
    }, "postres.inline_edited");
    if (saved && "celebraciones" in patch) {
      const hasCeleb = Boolean(patch.celebraciones && patch.celebraciones.trim().length > 0);
      await persistBoard(comanda.id, (current) =>
        sanitizeOfficialDessertBoard(
          { ...current, has_celebration: hasCeleb },
          hasCeleb,
          {
            comandaId: comanda.id,
            menuItems,
            recordedChanges: changesByComanda[comanda.id],
            defaultServerName: comanda.mesero,
          }
        )
      );
    }
  }

  function toggleDishStatus(
    comandaId: string,
    dishId: string,
    targetStatus: DessertItemStatus
  ) {
    const board = boards[comandaId];
    if (!board) return;

    const hora = targetStatus === "listo" ? getCancunTimeNow() : null;
    const selected = board.dishes.find((dish) => dish.id === dishId);
    if (!selected) return;
    const nextEstado: DessertItemStatus = selected.estado === targetStatus ? "pendiente" : targetStatus;
    const finishId = getFinishedDessertId(selected, nextEstado);
    const currentTimerStatus = timers[comandaId]?.status ?? "SIN_INICIAR";

    void runWithButtonGuard(`${comandaId}:${dishId}:${targetStatus}`, async () => {
      if (
        !finishId &&
        (nextEstado === "en_preparacion" || nextEstado === "listo") &&
        currentTimerStatus === "SIN_INICIAR"
      ) {
        await updateTimer(comandaId, "start").catch(() => {});
      }
      await persistBoard(
        comandaId,
        (current) => ({
          ...current,
          dishes: current.dishes.map((dish) =>
            dish.id === dishId
              ? {
                  ...dish,
                  estado: nextEstado,
                  listo_hora: nextEstado === "listo" ? hora : null,
                }
              : dish
          ),
        }),
        finishId,
        nextEstado === "listo"
      );
    });
  }

  function toggleWholeTable(comandaId: string, targetStatus: DessertItemStatus) {
    const board = boards[comandaId];
    if (!board) return;

    const allInTarget = board.dishes.every((d) => d.estado === targetStatus);
    const nextEstado: DessertItemStatus = allInTarget ? "pendiente" : targetStatus;
    const hora = nextEstado === "listo" ? getCancunTimeNow() : null;
    const bombonesDish = board.dishes.find((d) => isBombonesCourse(d.nombre));
    const finishId =
      nextEstado === "listo" && bombonesDish ? bombonesDish.id : null;
    const currentTimerStatus = timers[comandaId]?.status ?? "SIN_INICIAR";

    const nextDishes = board.dishes.map((d) => ({
      ...d,
      estado: nextEstado,
      listo_hora: hora,
    }));

    void runWithButtonGuard(`${comandaId}:whole:${targetStatus}`, async () => {
      if (
        nextEstado === "en_preparacion" &&
        currentTimerStatus === "SIN_INICIAR"
      ) {
        await updateTimer(comandaId, "start").catch(() => {});
      }
      await persistBoard(
        comandaId,
        (current) => ({
          ...current,
          dishes: current.dishes.map(
            (dish) => nextDishes.find((next) => next.id === dish.id) ?? dish
          ),
        }),
        finishId,
        nextEstado === "listo"
      );
    });
  }

  function startEditing(comanda: ShiftComanda) {
    setEditingId(comanda.id);
    setDraftMesa(comanda.mesa || "");
    setDraftPax(comanda.pax || 2);
    setDraftCelebraciones(comanda.celebraciones || "");
    setDraftNotas(comanda.notas || "");
  }

  async function saveComandaEdit(comanda: ShiftComanda) {
    setSavingEdit(true);
    try {
      const dateVal = comanda.fecha || comanda.service_date || fecha;
      const saved = await onUpdateComanda(
        comanda.id,
        {
          fecha: dateVal,
          service_date: dateVal,
          mesa: draftMesa.trim() || comanda.mesa,
          pax: Math.max(1, Number(draftPax) || 1),
          celebraciones: draftCelebraciones.trim() || null,
          notas: draftNotas.trim() || null,
        },
        "postres.comanda_edited"
      );
      if (saved) setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  }

  const arrivalRankById = useMemo(() => {
    const started = comandas
      .map((c) => ({ id: c.id, ms: getTimerStartEpoch(timers[c.id]) }))
      .filter((entry): entry is { id: string; ms: number } => entry.ms !== null)
      .sort((a, b) => a.ms - b.ms);
    const map = new Map<string, number>();
    started.forEach((entry, index) => map.set(entry.id, index + 1));
    return map;
  }, [comandas, timers]);

  const scopedComandas = useMemo(() => {
    const byTurno =
      turno === "todos"
        ? comandas
        : comandas.filter((c) => c.turno === turno);

    const filtered = byTurno.filter((c) => {
      const allergies = analyzeDessertAllergies(getComandaAllergies(c)).keywords;
      const hasCelebration = Boolean(c.celebraciones?.trim());
      const board = boards[c.id];
      const allServed =
        board &&
        board.dishes.length > 0 &&
        board.dishes.every((d) => d.estado === "listo");

      if (filter === "alergias") return allergies.length > 0;
      if (filter === "celebraciones") return hasCelebration;
      if (filter === "pendientes") return !allServed;
      if (filter === "servidos") return Boolean(allServed);
      return true;
    });

    return sortMode === "llegada"
      ? sortComandasByArrivalOrder(filtered, timers)
      : filtered;
  }, [boards, comandas, filter, sortMode, timers, turno]);

  const counts = useMemo(() => {
    const byTurno =
      turno === "todos"
        ? comandas
        : comandas.filter((c) => c.turno === turno);
    let alergias = 0;
    let celebraciones = 0;
    let pendientes = 0;
    let servidos = 0;

    for (const c of byTurno) {
      if (analyzeDessertAllergies(getComandaAllergies(c)).keywords.length > 0) alergias++;
      if (c.celebraciones?.trim()) {
        celebraciones++;
      }
      const board = boards[c.id];
      const allServed =
        board &&
        board.dishes.length > 0 &&
        board.dishes.every((d) => d.estado === "listo");
      if (allServed) servidos++;
      else pendientes++;
    }

    return {
      todas: byTurno.length,
      alergias,
      celebraciones,
      pendientes,
      servidos,
    };
  }, [boards, comandas, turno]);

  return (
    <div className="space-y-4">
      {undoToast && (
        <div
          role="status"
          className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 md:bottom-6 flex items-center gap-3 rounded-full border border-ink/15 bg-ink px-4 py-2 text-xs text-white shadow-xl"
        >
          <span className="truncate max-w-[220px]">
            <strong>{undoToast.dishName}</strong> actualizado
          </span>
          <button
            type="button"
            onClick={() => {
              const target = undoToast;
              setUndoToast(null);
              if (undoTimerRef.current !== null) {
                window.clearTimeout(undoTimerRef.current);
                undoTimerRef.current = null;
              }
              void persistBoard(
                target.comandaId,
                (current) => ({
                  ...current,
                  dishes: current.dishes.map((dish) =>
                    dish.id === target.dishId
                      ? { ...dish, estado: target.prevEstado, listo_hora: target.prevHora }
                      : dish
                  ),
                }),
                null,
                false
              );
            }}
            className="rounded-full bg-white/15 hover:bg-white/25 px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-white cursor-pointer"
          >
            Deshacer
          </button>
        </div>
      )}
      {!canEditModule && (
        <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Postres está en modo de solo lectura. Solicita permiso de edición para cambiar los estados.
        </p>
      )}
      {/* Barra plana unificada de filtros y acción secundaria (mismo patrón que Comandas) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="no-scrollbar flex flex-1 min-w-0 items-center gap-1 overflow-x-auto whitespace-nowrap">
          {(
            [
              { id: "todas", label: "Todas", count: counts.todas },
              { id: "alergias", label: "Alergias", count: counts.alergias },
              { id: "celebraciones", label: "Celebraciones", count: counts.celebraciones },
              { id: "pendientes", label: "Pendientes", count: counts.pendientes },
              { id: "servidos", label: "Servidos", count: counts.servidos },
            ] as const
          ).map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`transition-studio h-8 cursor-pointer inline-flex items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium ${
                  active
                    ? "bg-ink text-white"
                    : "text-ink-2 hover:bg-white hover:text-ink"
                }`}
              >
                <span>{f.label}</span>
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    active ? "text-white/75" : "text-muted"
                  }`}
                >
                  {f.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Orden de mesas"
            className="inline-flex items-center rounded-lg border border-line bg-white p-0.5"
          >
            <button
              type="button"
              onClick={() => setSortMode("llegada")}
              className={`transition-studio h-7 rounded-md px-2.5 text-xs font-medium cursor-pointer ${
                sortMode === "llegada"
                  ? "bg-ink text-white"
                  : "text-muted hover:text-ink"
              }`}
              title="Reacomodar automáticamente conforme inician las mesas (orden real de meseros)"
            >
              Llegada real
            </button>
            <button
              type="button"
              onClick={() => setSortMode("hora")}
              className={`transition-studio h-7 rounded-md px-2.5 text-xs font-medium cursor-pointer ${
                sortMode === "hora"
                  ? "bg-ink text-white"
                  : "text-muted hover:text-ink"
              }`}
              title="Ordenar por hora de reserva en OpenTable"
            >
              Hora reserva
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenPdfUpload}
            className="transition-studio shrink-0 h-9 inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-white px-3.5 text-xs font-medium text-ink hover:bg-surface-2"
          >
            <FileUp className="h-3.5 w-3.5 text-accent" />
            <span>Subir PDF</span>
          </button>
        </div>
      </div>

      {/* Estado vacío si aún no se sube PDF */}
      {scopedComandas.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#D6D3C9] bg-white p-12 text-center">
          <CakeSlice className="mx-auto h-9 w-9 text-rose-400" />
          <p className="mt-3 text-sm font-semibold text-[#18181B]">
            {comandas.length === 0
              ? "No hay mesas cargadas para este turno"
              : "Ninguna mesa coincide con el filtro seleccionado"}
          </p>
          <p className="mt-1 text-xs text-[#71717A]">
            {comandas.length === 0
              ? "Sube el PDF de OpenTable para generar automáticamente las comandas de repostería."
              : "Prueba seleccionando otro filtro arriba."}
          </p>
          {comandas.length === 0 && (
            <button
              type="button"
              onClick={onOpenPdfUpload}
              className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#E11D48] px-5 py-2.5 text-xs font-semibold text-white hover:bg-rose-700"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>Cargar PDF de OpenTable</span>
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="xl:hidden rounded-xl border border-[#E7E5DE] bg-white">
            {scopedComandas.map((comanda) => {
              const board = boards[comanda.id];
              const dishes = board?.dishes ?? [];
              const rawAllergies = [
                ...(Array.isArray(comanda.alergias_limpias) ? comanda.alergias_limpias : []),
                ...(Array.isArray(comanda.guest_profiles)
                  ? comanda.guest_profiles.map((item) => item.allergy ?? "")
                  : []),
              ].filter(Boolean);
              const allergyAnalysis = analyzeDessertAllergies(rawAllergies);
              const fullGuestName = cleanGuestName(comanda.huesped || "") || "Mesa";
              const celebration = comanda.celebraciones?.trim() ?? "";
              return (
                <div key={comanda.id} className="border-b border-[#E7E5DE] px-2 py-2 last:border-b-0">
                  <div className="grid grid-cols-[minmax(68px,1fr)_minmax(0,1.15fr)] items-center gap-2">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-[13px] font-bold uppercase">{fullGuestName}</span>
                      {comanda.hora && (
                        <span className="shrink-0 font-mono text-[10px] text-[#71717A]">{comanda.hora}</span>
                      )}
                    </div>
                    <div className="flex min-w-0 items-center justify-end gap-1">
                      <input
                        key={`m-sm-${comanda.id}-${comanda.mesa || ""}`} aria-label={`Mesa de ${fullGuestName}`}
                        defaultValue={comanda.mesa || ""}
                        onBlur={(event) => void updateInlineField(comanda, { mesa: event.target.value.trim() })}
                        className="touch-manipulation h-9 w-[58px] min-w-0 rounded-lg border border-[#D6D3C9] bg-white px-1.5 text-base font-bold"
                      />
                      <input
                        key={`p-sm-${comanda.id}-${comanda.pax || 1}`} aria-label={`PAX de ${fullGuestName}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        defaultValue={comanda.pax || 1}
                        onBlur={(event) => void updateInlineField(comanda, { pax: Math.max(1, Number(event.target.value) || 1) })}
                        className="pax-input touch-manipulation h-9 w-[46px] min-w-0 rounded-lg border border-[#D6D3C9] bg-white px-1 text-base font-bold"
                      />
                      {allergyAnalysis.keywords.slice(0, 1).map((keyword) => (
                        <span
                          key={keyword}
                          className={`max-w-[74px] truncate rounded-full px-1.5 py-1 text-[9px] font-bold ${
                            allergyAnalysis.sweetAffected
                              ? "chip-allergy"
                              : "border border-line bg-surface-2 text-ink-2"
                          }`}
                        >
                          {keyword}
                        </span>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          const next = window.prompt("Celebración", celebration);
                          if (next !== null) void updateInlineField(comanda, { celebraciones: next.trim() || null });
                        }}
                        className="touch-manipulation h-9 max-w-[82px] shrink-0 truncate rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2 text-[9px] font-semibold"
                      >
                        {celebration
                          ? /cumple/i.test(celebration)
                            ? "🎂 Cumple"
                            : /anivers/i.test(celebration)
                              ? "🥂 Aniv."
                              : /luna/i.test(celebration)
                                ? "🍯 Luna"
                                : celebration.slice(0, 8)
                          : "+ Celeb"}
                      </button>
                    </div>
                  </div>
                  {board && <div className="mt-2">
                    <WaiterSelect fecha={fecha} reservationId={comanda.id} guest={fullGuestName} name={comanda.mesero ?? board.server_name ?? ""} mesa={comanda.mesa} categoria={comanda.categoria} allowTwoWaiters={isChefOrPrivateTable(comanda.mesa, comanda.categoria)}
                      waiters={rotation.waiters} loaded={rotation.loaded} error={rotation.error} />
                  </div>}
                  <div className="mt-1"><TableTimerControls reservationId={comanda.id} /></div>
                  {dishes.length === 0 ? (
                    <p className="mt-1.5 text-xs text-[#52525B]">{menuReady ? "No hay postres configurados en el menú activo o no tienes acceso al menú." : "Cargando menú activo..."}</p>
                  ) : <div role="region" aria-label={`Postres de ${fullGuestName}`} className="mt-1.5 flex min-w-0 flex-wrap items-start gap-2">
                    {dishes.map((dish) => {
                      const working = dish.estado === "en_preparacion";
                      const ready = dish.estado === "listo";
                      const change = dish.menu_item_id ? changesByComanda[comanda.id]?.[dish.menu_item_id] : undefined;
                      const note = [change, dish.alergia_nota,
                        /buñuelo/i.test(dish.nombre) && allergyAnalysis.sweetAffected && !change && !dish.alergia_nota
                          ? allergyAnalysis.keywords.join(", ") : null].filter(Boolean).join(" · ");
                      const needsAdjustment =
                        Boolean(note) ||
                        (allergyAnalysis.sweetAffected &&
                          isOfficialDessertCourse(dish.nombre) &&
                          !isBombonesCourse(dish.nombre));
                      return (
                        <span key={dish.id} className="flex w-max max-w-36 shrink-0 flex-col items-center gap-1 sm:max-w-44">
                          <button
                            type="button"
                            title={dish.nombre}
                            disabled={Boolean(busyButtons[`${comanda.id}:${dish.id}`])}
                            onClick={() => cycleDishStatus(comanda.id, dish.id)}
                            className={`touch-manipulation relative min-h-11 w-full rounded-lg border px-2 py-1.5 text-xs font-semibold whitespace-normal leading-tight [overflow-wrap:anywhere] disabled:opacity-100 disabled:[-webkit-text-fill-color:currentColor] ${
                              ready
                                ? "border-emerald-700 bg-emerald-700 text-white"
                                : working
                                  ? "border-amber-400 bg-amber-100 text-amber-900"
                                  : needsAdjustment
                                    ? "border-rose-300 bg-rose-50 text-rose-700"
                                    : "border-[#D6D3C9] bg-[#F6F5F0] text-[#18181B]"
                            }`}
                          >
                            {ready ? "✓ " : ""}
                            {dish.nombre}
                            {note && <span className="mt-1 block text-[11px] font-semibold">{note}</span>}
                            {needsAdjustment && !ready && (
                              <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-rose-600" />
                            )}
                          </button>
                          <DessertWorkIndicator reservationId={comanda.id} dishId={dish.id} working={working} />
                        </span>
                      );
                    })}
                  </div>}
                </div>
              );
            })}
          </div>
          <div className="hidden xl:block card-studio overflow-hidden">
            {/* Encabezados sutiles alineados a la matriz */}
            <div className="grid grid-cols-[minmax(160px,1.1fr)_122px_minmax(110px,0.9fr)_108px_minmax(0,2.2fr)] items-center gap-3 border-b border-line bg-surface-2 px-4 py-2.5 label-mono">
              <span>Huésped / Mesero / Cronómetro</span>
              <span>Mesa &amp; PAX</span>
              <span>Restricciones</span>
              <span>Celebración</span>
              <span>Secuencia de Postres</span>
            </div>
            <div>
              {scopedComandas.map((comanda) => {
                const board = boards[comanda.id];
                const dishes = board?.dishes ?? [];
                const rawAllergies = [
                  ...(Array.isArray(comanda.alergias_limpias)
                    ? comanda.alergias_limpias
                    : []),
                  ...(Array.isArray(comanda.guest_profiles)
                    ? comanda.guest_profiles.map((profile) => profile.allergy ?? "")
                    : []),
                ].filter(Boolean);
                const allergyAnalysis = analyzeDessertAllergies(rawAllergies);
                const celebration = comanda.celebraciones?.trim() ?? "";
                const celebrationShort = /cumple|birthday/i.test(celebration)
                  ? "Cumpleaños"
                  : /anivers|anniversary/i.test(celebration)
                    ? "Aniversario"
                    : /luna|honeymoon/i.test(celebration)
                      ? "Luna de miel"
                      : celebration
                        ? celebration.split(/[,.]/)[0].slice(0, 18)
                        : "";
                const fullGuestName = cleanGuestName(comanda.huesped || "") || "Mesa";
                const allServed =
                  dishes.length > 0 &&
                  dishes.every((dish) => dish.estado === "listo");
                const anyWorking = dishes.some(
                  (dish) => dish.estado === "en_preparacion"
                );

                return (
                  <div
                    key={comanda.id}
                    className={`transition-studio grid grid-cols-[minmax(160px,1.1fr)_122px_minmax(110px,0.9fr)_108px_minmax(0,2.2fr)] items-center gap-3 border-b border-line px-4 py-3 last:border-b-0 ${
                      allServed
                        ? "bg-emerald-50/35"
                        : anyWorking
                          ? "bg-amber-50/30"
                          : "bg-white hover:bg-surface-2/50"
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-baseline gap-2">
                        {arrivalRankById.has(comanda.id) && (
                          <span
                            title="Orden real de llegada / inicio de mesa"
                            className="shrink-0 rounded bg-surface-2 border border-line px-1.5 py-0.2 font-mono text-[10px] font-bold tabular-nums text-ink"
                          >
                            #{arrivalRankById.get(comanda.id)}
                          </span>
                        )}
                        <span className="truncate text-sm font-bold text-ink">
                          {fullGuestName}
                        </span>
                        {comanda.hora && (
                          <span className="font-mono text-[10px] tabular-nums text-muted">
                            {comanda.hora}
                          </span>
                        )}
                      </div>
                      {board && <WaiterSelect fecha={fecha} reservationId={comanda.id} guest={fullGuestName} name={comanda.mesero ?? board.server_name ?? ""} mesa={comanda.mesa} categoria={comanda.categoria} allowTwoWaiters={isChefOrPrivateTable(comanda.mesa, comanda.categoria)}
                        waiters={rotation.waiters} loaded={rotation.loaded} error={rotation.error} />}
                      <TableTimerControls reservationId={comanda.id} />
                    </div>

                    <div className="flex items-center gap-1.5">
                      <input
                        key={`m-xl-${comanda.id}-${comanda.mesa || ""}`} aria-label={`Mesa de ${fullGuestName}`}
                        defaultValue={comanda.mesa || ""}
                        onBlur={(event) =>
                          void updateInlineField(comanda, {
                            mesa: event.target.value.trim(),
                          })
                        }
                        className="min-h-10 w-[68px] rounded-lg border border-line bg-white px-2 font-mono text-sm font-bold tabular-nums text-ink focus:border-ink focus:outline-none"
                      />
                      <input
                        key={`p-xl-${comanda.id}-${comanda.pax || 1}`} aria-label={`PAX de ${fullGuestName}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        defaultValue={comanda.pax || 1}
                        onBlur={(event) =>
                          void updateInlineField(comanda, {
                            pax: Math.max(1, Number(event.target.value) || 1),
                          })
                        }
                        className="pax-input min-h-10 w-11 rounded-lg border border-line bg-white px-1.5 font-mono text-sm font-bold tabular-nums text-ink focus:border-ink focus:outline-none"
                      />
                    </div>

                    <div className="min-w-0">
                      {allergyAnalysis.keywords.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {allergyAnalysis.keywords.slice(0, 2).map((keyword) => (
                            <span
                              key={keyword}
                              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                allergyAnalysis.sweetAffected
                                  ? "chip-allergy"
                                  : "border border-line bg-surface-2 text-ink-2"
                              }`}
                            >
                              {allergyAnalysis.sweetAffected
                                ? keyword
                                : `${keyword} (s/cambio)`}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const next = window.prompt(
                          "Celebración",
                          celebration
                        );
                        if (next !== null) {
                          void updateInlineField(comanda, {
                            celebraciones: next.trim() || null,
                          });
                        }
                      }}
                      className={`transition-studio min-h-8 w-fit rounded-full px-2.5 text-[10px] font-semibold cursor-pointer ${
                        celebrationShort
                          ? "chip-vip"
                          : "border border-dashed border-line text-muted hover:border-ink hover:text-ink"
                      }`}
                    >
                      {celebrationShort
                        ? /cumple/i.test(celebrationShort)
                          ? "🎂 Cumpleaños"
                          : /anivers/i.test(celebrationShort)
                            ? "🥂 Aniversario"
                            : /luna/i.test(celebrationShort)
                              ? "🍯 Luna de miel"
                              : celebrationShort
                        : "+ Celeb"}
                    </button>

                    {dishes.length === 0 ? (
                      <p className="text-xs text-ink-2">{menuReady ? "No hay postres configurados en el menú activo o no tienes acceso al menú." : "Cargando menú activo..."}</p>
                    ) : <div role="region" aria-label={`Postres de ${fullGuestName}`} className="flex min-w-0 flex-wrap items-start gap-2.5">
                      {dishes.map((dish) => {
                        const working = dish.estado === "en_preparacion";
                        const ready = dish.estado === "listo";
                        const change = dish.menu_item_id ? changesByComanda[comanda.id]?.[dish.menu_item_id] : undefined;
                        const note = [change, dish.alergia_nota,
                          /buñuelo/i.test(dish.nombre) && allergyAnalysis.sweetAffected && !change && !dish.alergia_nota
                            ? allergyAnalysis.keywords.join(", ") : null].filter(Boolean).join(" · ");
                        const needsAdjustment =
                          Boolean(note) ||
                          (allergyAnalysis.sweetAffected &&
                            isOfficialDessertCourse(dish.nombre) &&
                            !isBombonesCourse(dish.nombre));
                        return (
                          <span key={dish.id} className="flex w-max max-w-48 shrink-0 flex-col items-center gap-1">
                            <button
                              type="button"
                              title={dish.nombre}
                              disabled={Boolean(busyButtons[`${comanda.id}:${dish.id}`])}
                              onClick={() => cycleDishStatus(comanda.id, dish.id)}
                              className={`touch-manipulation transition-studio relative min-h-11 w-full rounded-xl border px-3 py-2 text-xs font-semibold whitespace-normal leading-snug [overflow-wrap:anywhere] cursor-pointer disabled:opacity-100 disabled:[-webkit-text-fill-color:currentColor] ${
                                ready
                                  ? "border-emerald-700 bg-emerald-700 text-white shadow-2xs"
                                  : working
                                    ? "chip-prep shadow-2xs"
                                    : needsAdjustment
                                    ? "chip-allergy"
                                    : "border-line bg-surface-2 text-ink hover:border-ink/30"
                              }`}
                            >
                              {ready ? "✓ " : ""}
                              {dish.nombre}
                              {note && (
                                <span
                                  className={`mt-1 block rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-tight ${
                                    ready
                                      ? "bg-white/15 text-white"
                                      : "bg-white/75 text-rose-900"
                                  }`}
                                >
                                  {note}
                                </span>
                              )}
                              {needsAdjustment && !ready && (
                                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent-bright" />
                              )}
                            </button>
                            <DessertWorkIndicator reservationId={comanda.id} dishId={dish.id} working={working} />
                          </span>
                        );
                      })}
                    </div>}
                  </div>
                );
              })}
            </div>
          </div>
        <div className="hidden">
          {scopedComandas.map((comanda) => {
            const board = boards[comanda.id];
            const dishes = board?.dishes ?? [];
            const allergies = getComandaAllergies(comanda);
            const cleanName = cleanGuestName(comanda.huesped || "Mesa");
            const isVip = Boolean(
              comanda.categoria?.toUpperCase().includes("VIP")
            );
            const hasCelebration = Boolean(comanda.celebraciones?.trim());
            const allServed =
              dishes.length > 0 && dishes.every((d) => d.estado === "listo");
            const anyWorking = dishes.some((d) => d.estado === "en_preparacion");
            const isEditing = editingId === comanda.id;

            return (
              <article
                key={comanda.id}
                className={`flex flex-col justify-between rounded-3xl border bg-white p-5 shadow-xs transition ${
                  allServed
                    ? "border-emerald-300 bg-emerald-50/20"
                    : anyWorking
                      ? "border-amber-300"
                      : "border-[#E7E5DE]"
                }`}
              >
                <div>
                  {/* Cabecera de Mesa */}
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E7E5DE] pb-3.5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-xl bg-[#18181B] px-2.5 py-1 font-mono text-xs font-bold text-white">
                          Mesa {comanda.mesa || "S/M"}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#18181B]">
                          <Users className="h-3 w-3 text-[#71717A]" />
                          {comanda.pax} PAX
                        </span>
                        {comanda.hora && (
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#71717A]">
                            <Clock className="h-3 w-3" />
                            {comanda.hora}
                          </span>
                        )}
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                          {TURNO_LABELS[comanda.turno]}
                        </span>
                      </div>

                      <h3 className="mt-2 text-base font-semibold text-[#18181B]">
                        {cleanName}
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        isEditing ? setEditingId(null) : startEditing(comanda)
                      }
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-[11px] font-medium text-[#18181B] hover:bg-[#EFECE4]"
                    >
                      {isEditing ? (
                        <>
                          <X className="h-3 w-3" />
                          <span>Cancelar</span>
                        </>
                      ) : (
                        <>
                          <Edit3 className="h-3 w-3" />
                          <span>Editar</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* Formulario de edición directa */}
                  {isEditing && (
                    <div className="mt-3 space-y-2.5 rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-3.5">
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                            Mesa
                          </label>
                          <input
                            type="text"
                            value={draftMesa}
                            onChange={(e) => setDraftMesa(e.target.value)}
                            className="mt-1 w-full rounded-lg border border-[#E7E5DE] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                            PAX
                          </label>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            value={draftPax}
                            onChange={(e) => setDraftPax(Number(e.target.value))}
                            className="pax-input mt-1 w-full rounded-lg border border-[#E7E5DE] bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                          Celebraciones / VIP
                        </label>
                        <input
                          type="text"
                          value={draftCelebraciones}
                          onChange={(e) => setDraftCelebraciones(e.target.value)}
                          placeholder="Ej. Aniversario, Cumpleaños con vela..."
                          className="mt-1 w-full rounded-lg border border-[#E7E5DE] bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                          Alergias / Notas de postre
                        </label>
                        <input
                          type="text"
                          value={draftNotas}
                          onChange={(e) => setDraftNotas(e.target.value)}
                          placeholder="Ej. Sin lácteos, sin nueces..."
                          className="mt-1 w-full rounded-lg border border-[#E7E5DE] bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void saveComandaEdit(comanda)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-[#18181B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#27272A] disabled:opacity-50"
                      >
                        <Save className="h-3.5 w-3.5" />
                        <span>{savingEdit ? "Guardando..." : "Guardar cambios"}</span>
                      </button>
                    </div>
                  )}

                  {/* Badges de Alergias y Celebraciones / VIP */}
                  {(allergies.length > 0 || hasCelebration || isVip) && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {allergies.map((al) => (
                        <span
                          key={al}
                          className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-800"
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          {al}
                        </span>
                      ))}
                      {(hasCelebration || isVip) && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
                          <Sparkles className="h-3 w-3 shrink-0" />
                          {comanda.celebraciones || comanda.categoria || "VIP"}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Checklist de Platos de Postres */}
                  <div className="mt-4 space-y-2">
                    {dishes.map((dish) => {
                      const working = dish.estado === "en_preparacion";
                      const ready = dish.estado === "listo";
                      return (
                        <div
                          key={dish.id}
                          className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 transition ${
                            ready
                              ? "border-emerald-200 bg-emerald-50/70"
                              : working
                                ? "border-amber-200 bg-amber-50/70"
                                : "border-[#E7E5DE] bg-[#FAF9F5]"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-xs font-semibold ${
                                ready
                                  ? "text-emerald-900 line-through"
                                  : "text-[#18181B]"
                              }`}
                            >
                              {dish.nombre}
                            </p>
                            {dish.alergia_nota && (
                              <p className="text-[10px] font-medium text-rose-700">
                                {dish.alergia_nota}
                              </p>
                            )}
                            {ready && dish.listo_hora && (
                              <p className="font-mono text-[10px] text-emerald-700">
                                Salió a mesa · {dish.listo_hora} (Cancún)
                              </p>
                            )}
                            <DessertWorkIndicator reservationId={comanda.id} dishId={dish.id} working={working} />
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                toggleDishStatus(
                                  comanda.id,
                                  dish.id,
                                  "en_preparacion"
                                )
                              }
                              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                                working
                                  ? "border-amber-500 bg-amber-500 text-white"
                                  : "border-[#E7E5DE] bg-white text-neutral-600 hover:border-amber-400"
                              }`}
                            >
                              <Flame className="h-3 w-3" />
                              <span>Trabajando</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                toggleDishStatus(comanda.id, dish.id, "listo")
                              }
                              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                                ready
                                  ? "border-emerald-600 bg-emerald-600 text-white"
                                  : "border-[#E7E5DE] bg-white text-neutral-700 hover:border-emerald-500"
                              }`}
                            >
                              <Check className="h-3 w-3" />
                              <span>Listo</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                </div>

                {/* Acciones globales de la mesa */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E7E5DE] pt-3">
                  <button
                    type="button"
                    onClick={() =>
                      toggleWholeTable(comanda.id, "en_preparacion")
                    }
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                      anyWorking && !allServed
                        ? "border-amber-500 bg-amber-500 text-white"
                        : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-amber-400"
                    }`}
                  >
                    <Flame className="h-3.5 w-3.5" />
                    <span>Mesa en preparación</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleWholeTable(comanda.id, "listo")}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                      allServed
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-[#18181B] bg-[#18181B] text-white hover:bg-[#27272A]"
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {allServed ? "Mesa servida ✓" : "Marcar mesa salida"}
                    </span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        </>
      )}
    </div>
  );
}
