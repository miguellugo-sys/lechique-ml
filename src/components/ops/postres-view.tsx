"use client";

import { useMemo, useState } from "react";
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
import { sanitizeAllergyList, sanitizeAllergyText } from "@/lib/allergyResolver";
import { TURNO_LABELS } from "@/lib/roles";
import { getSupabaseClient } from "@/lib/supabase";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import { DEFAULT_TIMEZONE, formatSafeDateEs } from "@/lib/timezone";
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

interface PostresViewProps {
  fecha: string;
  turno: Turno | "todos";
  comandas: ShiftComanda[];
  menuItems: MenuItem[];
  canEditReservation?: boolean;
  onOpenPdfUpload: () => void;
  onUpdateComanda: (
    id: string,
    patch: Partial<ShiftComanda>,
    auditAction?: string
  ) => Promise<void>;
  onNotify: (type: "error" | "info", message: string) => void;
}

const DEFAULT_HOUSE_DESSERTS = [
  "Pre-postre",
  "Postre Principal",
  "Petit Fours",
];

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
    return JSON.parse(raw) as Record<string, DessertBoardState>;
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
  if (comanda.notas) {
    const clean = sanitizeAllergyText(comanda.notas);
    if (clean) list.push(clean);
  }
  return sanitizeAllergyList(list);
}

export function PostresView({
  fecha,
  turno,
  comandas,
  menuItems,
  onOpenPdfUpload,
  onUpdateComanda,
  onNotify,
}: PostresViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [filter, setFilter] = useState<PostresFilter>("todas");
  const [boardOverrides, setBoardOverrides] = useState<
    Record<string, DessertBoardState>
  >({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftMesa, setDraftMesa] = useState("");
  const [draftPax, setDraftPax] = useState(2);
  const [draftCelebraciones, setDraftCelebraciones] = useState("");
  const [draftNotas, setDraftNotas] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [newDishTextByComanda, setNewDishTextByComanda] = useState<
    Record<string, string>
  >({});

  // Detectar postres configurados en Ingeniería de Menú
  const configuredDesserts = useMemo(() => {
    const sweetItems = menuItems
      .filter((m) => {
        if (m.activo === false) return false;
        const sec = (m.seccion ?? "").toLowerCase();
        return (
          sec.includes("postre") ||
          sec.includes("dulce") ||
          sec.includes("reposter") ||
          sec.includes("petit") ||
          sec.includes("pastel")
        );
      })
      .sort((a, b) => a.orden - b.orden)
      .map((m) => m.platillo.trim())
      .filter(Boolean);

    return sweetItems.length > 0 ? sweetItems : DEFAULT_HOUSE_DESSERTS;
  }, [menuItems]);

  const boards = useMemo(() => {
    const local = readLocalBoards(fecha);
    const merged: Record<string, DessertBoardState> = {};

    for (const c of comandas) {
      const existing =
        boardOverrides[c.id] ?? c.dessert_board ?? local[c.id];
      if (existing && Array.isArray(existing.dishes) && existing.dishes.length > 0) {
        merged[c.id] = existing;
      } else {
        const allergies = getComandaAllergies(c);
        const allergyNote =
          allergies.length > 0 ? `Adaptar: ${allergies.join(", ")}` : null;
        merged[c.id] = {
          dishes: configuredDesserts.map((nombre, idx) => ({
            id: `${c.id}-d-${idx}`,
            nombre,
            estado: "pendiente",
            listo_hora: null,
            alergia_nota: allergyNote,
          })),
          nota_postre: existing?.nota_postre ?? null,
          updated_at: existing?.updated_at ?? null,
        };
      }
    }

    return merged;
  }, [boardOverrides, comandas, configuredDesserts, fecha]);

  async function persistBoard(comandaId: string, nextBoard: DessertBoardState) {
    const stamped: DessertBoardState = {
      ...nextBoard,
      updated_at: new Date().toISOString(),
    };

    setBoardOverrides((prev) => ({ ...prev, [comandaId]: stamped }));
    writeLocalBoard(fecha, comandaId, stamped);

    const dateVal =
      comandas.find((c) => c.id === comandaId)?.fecha ||
      comandas.find((c) => c.id === comandaId)?.service_date ||
      fecha;

    const res = await safeSupabaseWrite(supabase, {
      table: "shift_comandas",
      operation: "update",
      payload: {
        fecha: dateVal,
        service_date: dateVal,
        dessert_board: stamped,
        updated_at: stamped.updated_at,
      },
      matchColumn: "id",
      matchValue: comandaId,
    });

    if (res.error) {
      onNotify(
        "error",
        "Guardado en respaldo local (sin conexión con Supabase en este momento)."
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
    const nextDishes = board.dishes.map((d) => {
      if (d.id !== dishId) return d;
      const nextEstado: DessertItemStatus =
        d.estado === targetStatus ? "pendiente" : targetStatus;
      return {
        ...d,
        estado: nextEstado,
        listo_hora: nextEstado === "listo" ? hora ?? getCancunTimeNow() : null,
      };
    });

    void persistBoard(comandaId, { ...board, dishes: nextDishes });
  }

  function toggleWholeTable(comandaId: string, targetStatus: DessertItemStatus) {
    const board = boards[comandaId];
    if (!board) return;

    const allInTarget = board.dishes.every((d) => d.estado === targetStatus);
    const nextEstado: DessertItemStatus = allInTarget ? "pendiente" : targetStatus;
    const hora = nextEstado === "listo" ? getCancunTimeNow() : null;

    const nextDishes = board.dishes.map((d) => ({
      ...d,
      estado: nextEstado,
      listo_hora: hora,
    }));

    void persistBoard(comandaId, { ...board, dishes: nextDishes });
  }

  function handleAddDish(comandaId: string) {
    const label = (newDishTextByComanda[comandaId] ?? "").trim();
    if (!label) return;
    const board = boards[comandaId];
    if (!board) return;

    const nextDishes: DessertBoardDish[] = [
      ...board.dishes,
      {
        id: `${comandaId}-custom-${Date.now()}`,
        nombre: label,
        estado: "pendiente",
        listo_hora: null,
      },
    ];
    setNewDishTextByComanda((prev) => ({ ...prev, [comandaId]: "" }));
    void persistBoard(comandaId, { ...board, dishes: nextDishes });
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
      await onUpdateComanda(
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
      setEditingId(null);
    } finally {
      setSavingEdit(false);
    }
  }

  const scopedComandas = useMemo(() => {
    const byTurno =
      turno === "todos"
        ? comandas
        : comandas.filter((c) => c.turno === turno);

    return byTurno.filter((c) => {
      const allergies = getComandaAllergies(c);
      const hasCelebration = Boolean(
        c.celebraciones?.trim() ||
          c.categoria?.toUpperCase().includes("VIP")
      );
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
  }, [boards, comandas, filter, turno]);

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
      if (getComandaAllergies(c).length > 0) alergias++;
      if (c.celebraciones?.trim() || c.categoria?.toUpperCase().includes("VIP")) {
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
      {/* Encabezado y botón de PDF OpenTable */}
      <div className="rounded-3xl border border-[#E7E5DE] bg-white p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 border border-rose-200">
              <CakeSlice className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-[#18181B]">
                Comandero Virtual de Repostería · Postres
              </h2>
              <p className="text-xs text-[#71717A]">
                {formatSafeDateEs(fecha)} · Alimentado en tiempo real desde OpenTable
                ({counts.todas} mesas en turno)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenPdfUpload}
            className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#18181B] px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-white transition hover:bg-[#27272A]"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>Subir PDF OpenTable</span>
          </button>
        </div>

        {/* Filtros rápidos */}
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E7E5DE] pt-4">
          {(
            [
              { id: "todas", label: `Todas (${counts.todas})` },
              { id: "alergias", label: `Con Alergias (${counts.alergias})` },
              { id: "celebraciones", label: `Celebraciones (${counts.celebraciones})` },
              { id: "pendientes", label: `Pendientes de salir (${counts.pendientes})` },
              { id: "servidos", label: `Servidos (${counts.servidos})` },
            ] as const
          ).map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`cursor-pointer rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? "border-[#E11D48] bg-[#E11D48] text-white shadow-xs"
                    : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]/30"
                }`}
              >
                {f.label}
              </button>
            );
          })}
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
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
                            min={1}
                            value={draftPax}
                            onChange={(e) => setDraftPax(Number(e.target.value))}
                            className="mt-1 w-full rounded-lg border border-[#E7E5DE] bg-white px-2.5 py-1.5 text-xs"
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

                  {/* Agregar plato extra a esta mesa */}
                  <div className="mt-2.5 flex items-center gap-2">
                    <input
                      type="text"
                      value={newDishTextByComanda[comanda.id] ?? ""}
                      onChange={(e) =>
                        setNewDishTextByComanda((prev) => ({
                          ...prev,
                          [comanda.id]: e.target.value,
                        }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddDish(comanda.id);
                        }
                      }}
                      placeholder="+ Agregar postre o nota extra..."
                      className="flex-1 rounded-xl border border-[#E7E5DE] bg-white px-3 py-1.5 text-xs focus:border-[#18181B] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddDish(comanda.id)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#EFECE4]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Agregar</span>
                    </button>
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
      )}
    </div>
  );
}
