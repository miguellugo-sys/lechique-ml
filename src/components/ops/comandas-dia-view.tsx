"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  FileText,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  canDeleteComanda,
  ESTADO_LABELS,
  hasFullComandasAccess,
  isRestrictedPaxRole,
  TURNO_LABELS,
} from "@/lib/roles";
import {
  COMANDA_ESTADOS,
  type AllergyTemplate,
  type ComandaEstado,
  type EventMenu,
  type MenuItem,
  type ShiftComanda,
  type Turno,
  type UserProfile,
} from "@/types/ops";

interface ComandasDiaViewProps {
  profile: UserProfile;
  fecha: string;
  initialDate: string;
  comandas: ShiftComanda[];
  upcomingComandas: ShiftComanda[];
  selectedComandaId: string | null;
  menuItems: MenuItem[];
  allergyTemplates: AllergyTemplate[];
  activeEventMenu: EventMenu | null;
  useEventMenu: boolean;
  onToggleEventMenu: () => void;
  onFechaChange: (nextFecha: string) => void;
  onOpenNewModal: () => void;
  onUpdateComanda: (
    id: string,
    patch: Partial<ShiftComanda>,
    auditAction?: string
  ) => Promise<void>;
  onDeleteComanda: (comanda: ShiftComanda) => Promise<void>;
  onClearAll: () => Promise<void>;
  onOpenPdf: (comanda: ShiftComanda) => Promise<void>;
  onRecalculateAllergies: () => Promise<void>;
}

export function ComandasDiaView({
  profile,
  fecha,
  initialDate,
  comandas,
  upcomingComandas,
  selectedComandaId,
  menuItems,
  allergyTemplates,
  activeEventMenu,
  useEventMenu,
  onToggleEventMenu,
  onFechaChange,
  onOpenNewModal,
  onUpdateComanda,
  onDeleteComanda,
  onClearAll,
  onOpenPdf,
  onRecalculateAllergies,
}: ComandasDiaViewProps) {
  const restrictedPax = isRestrictedPaxRole(profile.role);
  const fullAccess = hasFullComandasAccess(profile.role);
  const allowDelete = canDeleteComanda(profile.role);

  const [draftEdits, setDraftEdits] = useState<
    Record<string, Partial<ShiftComanda>>
  >({});
  const [showBriefingModal, setShowBriefingModal] = useState(false);
  const [showBlank3Modal, setShowBlank3Modal] = useState(false);
  const [showTurno3Modal, setShowTurno3Modal] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const activeMenu = useMemo(
    () =>
      [...menuItems]
        .filter((m) => m.activo)
        .sort((a, b) => a.orden - b.orden),
    [menuItems]
  );

  const paxSummary = useMemo(() => {
    const paxHoy = upcomingComandas
      .filter((c) => c.fecha === initialDate)
      .reduce((acc, c) => acc + (c.pax || 0), 0);

    const paxFuturosTotal = upcomingComandas
      .filter((c) => c.fecha > initialDate)
      .reduce((acc, c) => acc + (c.pax || 0), 0);

    const byDateMap = new Map<
      string,
      {
        fecha: string;
        pax: number;
        comandas: number;
        byTurno: Record<Turno, number>;
      }
    >();
    for (const row of upcomingComandas) {
      if (row.fecha <= initialDate) continue;
      const existing = byDateMap.get(row.fecha) ?? {
        fecha: row.fecha,
        pax: 0,
        comandas: 0,
        byTurno: { comida: 0, cena: 0, evento_privado: 0 },
      };
      existing.pax += row.pax || 0;
      existing.comandas += 1;
      existing.byTurno[row.turno] =
        (existing.byTurno[row.turno] ?? 0) + (row.pax || 0);
      byDateMap.set(row.fecha, existing);
    }

    return {
      paxHoy,
      paxFuturosTotal,
      futureDays: Array.from(byDateMap.values()),
    };
  }, [initialDate, upcomingComandas]);

  const formattedShortDate = useMemo(() => {
    const parts = fecha.split("-");
    if (parts.length !== 3) return fecha;
    return `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`;
  }, [fecha]);

  const groupedMenuSections = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    for (const item of activeMenu) {
      const sec = (item.seccion || "DEGUSTACIÓN").toUpperCase();
      const list = map.get(sec) ?? [];
      list.push(item);
      map.set(sec, list);
    }
    return Array.from(map.entries());
  }, [activeMenu]);

  function toggleTemplateChip(comanda: ShiftComanda, tpl: AllergyTemplate) {
    const draft = getDraft(comanda);
    const label = (tpl.keyword || tpl.alergia_limpia || "").trim();
    if (!label) return;

    const currentAllergies = [...(draft.alergias_limpias ?? [])];
    const isActive = currentAllergies.some(
      (a) => a.toLowerCase() === label.toLowerCase()
    );

    const nextSubs: Record<string, string> = { ...(draft.sustituciones ?? {}) };
    const perCourse = tpl.sustituciones_por_tiempo ?? {};

    if (!isActive) {
      currentAllergies.push(label);
      for (const [dishId, rawRep] of Object.entries(perCourse)) {
        const cleanRep = typeof rawRep === "string" ? rawRep.trim() : "";
        if (!cleanRep) continue;
        const bodyRep = cleanRep.replace(/^\*\s*/, "");
        const existing = (nextSubs[dishId] ?? "").trim();
        if (!existing) {
          nextSubs[dishId] = `* ${bodyRep}`;
        } else {
          const existingBody = existing.replace(/^\*\s*/, "");
          if (!existingBody.toLowerCase().includes(bodyRep.toLowerCase())) {
            nextSubs[dishId] = `* ${existingBody} / ${bodyRep}`;
          }
        }
      }
    } else {
      const idx = currentAllergies.findIndex(
        (a) => a.toLowerCase() === label.toLowerCase()
      );
      if (idx !== -1) currentAllergies.splice(idx, 1);

      for (const [dishId, rawRep] of Object.entries(perCourse)) {
        const cleanRep = typeof rawRep === "string" ? rawRep.trim() : "";
        if (!cleanRep) continue;
        const bodyRep = cleanRep.replace(/^\*\s*/, "").toLowerCase();
        const existing = (nextSubs[dishId] ?? "").trim();
        if (!existing) continue;
        const parts = existing
          .replace(/^\*\s*/, "")
          .split(/\s*\/\s*/)
          .map((p) => p.trim())
          .filter((p) => p && p.toLowerCase() !== bodyRep);
        nextSubs[dishId] = parts.length > 0 ? `* ${parts.join(" / ")}` : "";
      }
    }

    updateDraft(comanda.id, {
      alergias_limpias: currentAllergies,
      sustituciones: nextSubs,
    });
  }

  function chunkComandasBy3(list: ShiftComanda[]): ShiftComanda[][] {
    const pages: ShiftComanda[][] = [];
    for (let i = 0; i < list.length; i += 3) {
      pages.push(list.slice(i, i + 3));
    }
    return pages;
  }

  function getDishChangeLabel(
    comanda: ShiftComanda,
    dish: MenuItem
  ): string | null {
    const direct = (comanda.sustituciones ?? {})[dish.id]?.trim();
    if (direct) return direct;
    for (const gp of comanda.guest_profiles ?? []) {
      const ch = gp.changes.find(
        (c) =>
          Number(c.sort_order) === Number(dish.orden) ||
          c.original_dish.toLowerCase() === dish.platillo.toLowerCase()
      );
      if (ch?.replacement_dish) return ch.replacement_dish;
    }
    return null;
  }

  const totalPaxSelected = useMemo(
    () => comandas.reduce((acc, c) => acc + (c.pax || 0), 0),
    [comandas]
  );

  const visibleComandas = useMemo(() => {
    if (!selectedComandaId) return comandas;
    const found = comandas.find((c) => c.id === selectedComandaId);
    return found ? [found] : comandas;
  }, [comandas, selectedComandaId]);

  function getDraft(comanda: ShiftComanda): ShiftComanda {
    return { ...comanda, ...(draftEdits[comanda.id] ?? {}) };
  }

  function updateDraft(id: string, patch: Partial<ShiftComanda>) {
    setDraftEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), ...patch },
    }));
  }

  async function handleSaveCard(comanda: ShiftComanda) {
    const draft = getDraft(comanda);
    const subs = draft.sustituciones ?? {};
    const appliedCount = Object.values(subs).filter(
      (v) => typeof v === "string" && v.trim().length > 0
    ).length;

    await onUpdateComanda(
      comanda.id,
      {
        mesa: draft.mesa,
        hora: draft.hora ?? null,
        categoria: draft.categoria ?? "HUÉSPED XCARET",
        habitacion: draft.habitacion ?? null,
        mesero: draft.mesero ?? null,
        celebraciones: draft.celebraciones ?? null,
        alergias_limpias: draft.alergias_limpias ?? [],
        estado: draft.estado,
        notas: draft.notas ?? null,
        sustituciones: subs,
        cambios_aplicados: appliedCount,
      },
      "shift_comanda.updated"
    );

    setDraftEdits((prev) => {
      const copy = { ...prev };
      delete copy[comanda.id];
      return copy;
    });
  }

  async function handleRecalculate() {
    setRecalculating(true);
    try {
      await onRecalculateAllergies();
    } finally {
      setRecalculating(false);
    }
  }

  if (restrictedPax) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-[#191D26] border border-[#D4AF37]/30 p-4 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#E5C76B]">
              PAX del día ({initialDate})
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#F4F1EA]">
              {paxSummary.paxHoy}
            </span>
          </div>
          <div className="rounded-2xl bg-[#191D26] border border-white/[0.07] p-4 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]">
              PAX futuros (&gt; hoy)
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#F4F1EA]">
              {paxSummary.paxFuturosTotal}
            </span>
          </div>
          <div className="rounded-2xl bg-[#191D26] border border-white/[0.07] p-4 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]">
              PAX fecha ({fecha})
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#F4F1EA]">
              {totalPaxSelected}
            </span>
          </div>
        </div>

        <div className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-5 space-y-3 shadow-xl shadow-black/25">
          <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#E5C76B] border-b border-white/[0.08] pb-2.5">
            Proyección de PAX Futuros
          </h2>
          {paxSummary.futureDays.length === 0 ? (
            <p className="text-xs text-[#9CA3AF]">
              Sin fechas futuras cargadas por el momento.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {paxSummary.futureDays.map((day) => (
                <button
                  key={day.fecha}
                  type="button"
                  onClick={() => onFechaChange(day.fecha)}
                  className={`rounded-2xl border px-4 py-3 text-left transition-all cursor-pointer space-y-1.5 ${
                    fecha === day.fecha
                      ? "border-[#D4AF37]/40 bg-[#D4AF37]/15 text-[#F4F1EA]"
                      : "border-white/[0.07] bg-[#202531] text-[#F4F1EA] hover:border-white/20"
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-xs font-semibold">
                    <span>{day.fecha}</span>
                    <span className="text-[#E5C76B]">{day.pax} PAX</span>
                  </div>
                  <div className="flex gap-2 font-mono text-[10px] uppercase text-[#9CA3AF]">
                    <span>Comida: {day.byTurno.comida}</span>
                    <span>· Cena: {day.byTurno.cena}</span>
                    <span>· Privado: {day.byTurno.evento_privado}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {activeEventMenu && (
        <div className="rounded-2xl bg-[#D4AF37]/15 border border-[#D4AF37]/30 text-[#F4F1EA] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 shrink-0 text-[#E5C76B]" />
            <div className="text-xs">
              <span className="font-mono uppercase tracking-wider font-semibold text-[#E5C76B]">
                EVENTO ESPECIAL ACTIVO: {activeEventMenu.event_name}
              </span>
              <span className="text-[#CBD5E1] ml-2 font-mono text-[11px]">
                ·{" "}
                {useEventMenu
                  ? "Usando Menú Evento automáticamente"
                  : "Usando Menú Base (manual)"}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleEventMenu}
            className="rounded-xl border border-[#D4AF37]/40 bg-[#191D26] px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[#E5C76B] hover:bg-[#D4AF37] hover:text-[#111317] transition-all cursor-pointer"
          >
            {useEventMenu ? "Cambiar a Menú Base" : "Usar Menú Evento"}
          </button>
        </div>
      )}

      {/* Barra operativa elevada */}
      <div className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4 flex flex-wrap items-center justify-between gap-3 shadow-xl shadow-black/25 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewModal}
            className="rounded-xl bg-[#D4AF37] text-[#111317] px-3.5 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#E5C76B] flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>+ Agregar Manual</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBriefingModal(true)}
            className="rounded-xl border border-white/[0.08] bg-[#202531] text-[#F4F1EA] px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:border-white/20 flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <ClipboardList className="h-3.5 w-3.5 text-[#E5C76B]" />
            <span>Pre-Briefing</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBlank3Modal(true)}
            className="rounded-xl border border-white/[0.08] bg-[#202531] text-[#F4F1EA] px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:border-white/20 flex items-center gap-1.5 cursor-pointer transition-all"
          >
            <Printer className="h-3.5 w-3.5 text-[#9CA3AF]" />
            <span>3 en Blanco PDF</span>
          </button>

          <button
            type="button"
            disabled={comandas.length === 0}
            onClick={() => setShowTurno3Modal(true)}
            className="rounded-xl border border-[#D4AF37]/30 bg-[#D4AF37]/15 text-[#E5C76B] px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#D4AF37] hover:text-[#111317] disabled:opacity-40 transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>IMPRIMIR COMANDAS DEL TURNO (3 POR HOJA)</span>
          </button>

          {allowDelete && comandas.length > 0 && (
            <button
              type="button"
              onClick={() => void onClearAll()}
              className="rounded-xl border border-amber-400/25 bg-amber-500/10 text-amber-300 px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-amber-500/20 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpiar Todas</span>
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={recalculating || comandas.length === 0}
          onClick={() => void handleRecalculate()}
          className="rounded-xl border border-white/[0.08] bg-[#202531] text-[#F4F1EA] px-3.5 py-2 font-mono text-[10px] uppercase tracking-wider hover:border-[#D4AF37]/40 disabled:opacity-40 transition-all flex items-center gap-1.5 cursor-pointer"
        >
          <Sparkles className="h-3.5 w-3.5 text-[#E5C76B]" />
          <span>
            {recalculating
              ? "RE-ANALIZANDO..."
              : "RE-ANALIZAR OBSERVACIONES CON IA"}
          </span>
        </button>
      </div>

      {/* Tarjetas de detalle Editorial Michelin */}
      {visibleComandas.length === 0 ? (
        <div className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-12 text-center space-y-2 shadow-xl shadow-black/25 print:hidden">
          <p className="text-sm font-medium text-[#F4F1EA]">
            No hay reservaciones cargadas para {fecha}.
          </p>
          <p className="text-xs text-[#9CA3AF]">
            Usa &quot;SUBIR PDF&quot; en la columna izquierda o &quot;+ Agregar
            Manual&quot;.
          </p>
        </div>
      ) : (
        <div className="space-y-4 print:hidden">
          {visibleComandas.map((comanda) => {
            const draft = getDraft(comanda);
            const allergies = comanda.alergias_limpias ?? [];
            const guestProfiles = comanda.guest_profiles ?? [];
            const standardPax = Math.max(
              0,
              (comanda.pax || 0) - guestProfiles.length
            );
            const celebrationText =
              comanda.celebraciones?.trim() ||
              (comanda.notas &&
              /luna de miel|aniversario|cumple|vip|celebr/i.test(comanda.notas)
                ? "Celebración"
                : "");
            const appliedChanges = comanda.cambios_aplicados ?? 0;

            return (
              <article
                key={comanda.id}
                className="rounded-2xl bg-[#191D26] border border-white/[0.08] shadow-xl shadow-black/25 overflow-hidden"
              >
                <div className="px-6 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3 bg-[#202531]/70">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="rounded-xl bg-[#D4AF37]/15 text-[#E5C76B] border border-[#D4AF37]/30 font-mono text-xs font-semibold px-3 py-1">
                      Mesa {comanda.mesa}
                    </span>
                    <h3 className="text-base font-semibold tracking-tight text-[#F4F1EA]">
                      {comanda.huesped}
                    </h3>
                    <span className="font-mono text-xs text-[#9CA3AF]">
                      · {comanda.hora || "20:00"} ({comanda.pax} PAX)
                    </span>
                    {celebrationText && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider">
                        <span>🥂 {celebrationText}</span>
                      </span>
                    )}
                    {(allergies.length > 0 || guestProfiles.length > 0) && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider">
                        <AlertTriangle className="h-3 w-3" />
                        <span>
                          {allergies.filter(Boolean).join(", ") ||
                            guestProfiles
                              .map((g) => g.allergy)
                              .filter(Boolean)
                              .join(", ")}
                        </span>
                      </span>
                    )}
                    {appliedChanges > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#D4AF37]/15 text-[#E5C76B] border border-[#D4AF37]/30 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>{appliedChanges} cambios aplicados</span>
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {(comanda.pdf_url || comanda.pdf_path) && (
                      <button
                        type="button"
                        onClick={() => void onOpenPdf(comanda)}
                        className="rounded-xl border border-white/[0.1] bg-[#191D26] px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[#F4F1EA] hover:bg-[#202531] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileText className="h-3 w-3 text-[#E5C76B]" />
                        <span>VER PDF</span>
                      </button>
                    )}

                    <select
                      value={comanda.estado}
                      onChange={(e) =>
                        void onUpdateComanda(
                          comanda.id,
                          { estado: e.target.value as ComandaEstado },
                          "shift_comanda.status_updated"
                        )
                      }
                      className="rounded-xl border border-white/[0.1] bg-[#12151C] px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                    >
                      {COMANDA_ESTADOS.map((est) => (
                        <option key={est} value={est}>
                          {ESTADO_LABELS[est]}
                        </option>
                      ))}
                    </select>

                    {allowDelete && (
                      <button
                        type="button"
                        onClick={() => void onDeleteComanda(comanda)}
                        className="rounded-xl border border-white/[0.08] bg-[#191D26] p-1.5 text-[#9CA3AF] hover:text-amber-300 hover:border-amber-400/30 cursor-pointer transition-colors"
                        title="Eliminar reserva"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-6 space-y-5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Mesa
                      </label>
                      <input
                        type="text"
                        value={draft.mesa}
                        onChange={(e) =>
                          updateDraft(comanda.id, { mesa: e.target.value })
                        }
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs font-mono text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Hora
                      </label>
                      <input
                        type="text"
                        value={draft.hora ?? "20:00"}
                        onChange={(e) =>
                          updateDraft(comanda.id, { hora: e.target.value })
                        }
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs font-mono text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Categoría
                      </label>
                      <select
                        value={draft.categoria ?? "HUÉSPED XCARET"}
                        onChange={(e) =>
                          updateDraft(comanda.id, { categoria: e.target.value })
                        }
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs font-mono text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      >
                        <option value="HUÉSPED XCARET">HUÉSPED XCARET</option>
                        <option value="PREFERENTE">PREFERENTE</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Habitación
                      </label>
                      <input
                        type="text"
                        value={draft.habitacion ?? ""}
                        onChange={(e) =>
                          updateDraft(comanda.id, {
                            habitacion: e.target.value,
                          })
                        }
                        placeholder="Ej. 4460"
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs font-mono text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Mesero
                      </label>
                      <input
                        type="text"
                        value={draft.mesero ?? ""}
                        onChange={(e) =>
                          updateDraft(comanda.id, { mesero: e.target.value })
                        }
                        placeholder="Asignado"
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Alergias / Preferencias
                      </label>
                      <input
                        type="text"
                        value={(draft.alergias_limpias ?? []).join(", ")}
                        onChange={(e) =>
                          updateDraft(comanda.id, {
                            alergias_limpias: e.target.value
                              .split(",")
                              .map((s) => s.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="Ej. 1 no come cerdo..."
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Celebración
                      </label>
                      <input
                        type="text"
                        value={draft.celebraciones ?? ""}
                        onChange={(e) =>
                          updateDraft(comanda.id, {
                            celebraciones: e.target.value,
                          })
                        }
                        placeholder="Aniversario, Luna de miel..."
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                        Notas Administrativas
                      </label>
                      <input
                        type="text"
                        value={draft.notas ?? ""}
                        onChange={(e) =>
                          updateDraft(comanda.id, { notas: e.target.value })
                        }
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2 text-xs text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>
                  </div>

                  {/* Desglose por Comensal */}
                  {(standardPax > 0 || guestProfiles.length > 0) && (
                    <div className="space-y-3">
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#E5C76B]">
                        Desglose por Comensal ({comanda.pax} PAX)
                      </p>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                        {standardPax > 0 && (
                          <div className="rounded-2xl border border-white/[0.07] bg-[#202531] p-4 space-y-1.5">
                            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2 font-mono text-[11px] font-semibold text-[#F4F1EA]">
                              <span>
                                {standardPax} PAX · Menú Degustación Estándar
                              </span>
                              <span className="text-[#9CA3AF]">SIN CAMBIOS</span>
                            </div>
                            <p className="text-[11px] text-[#9CA3AF]">
                              Menú completo de {activeMenu.length} tiempos sin
                              restricciones.
                            </p>
                          </div>
                        )}

                        {guestProfiles.map((gp, gpIdx) => (
                          <div
                            key={`${gp.guest_label}-${gpIdx}`}
                            className="rounded-2xl border border-amber-400/25 bg-[#202531] p-4 space-y-2"
                          >
                            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                              <span className="font-mono text-[11px] font-semibold uppercase text-amber-300">
                                {gp.guest_label} · {gp.allergy}
                              </span>
                              <span className="rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25 font-mono text-[9px] px-2 py-0.5 uppercase">
                                {gp.changes.length} cambios
                              </span>
                            </div>

                            <div className="space-y-1 text-[11px]">
                              {activeMenu.map((dish) => {
                                const change = gp.changes.find(
                                  (ch) =>
                                    Number(ch.sort_order) ===
                                      Number(dish.orden) ||
                                    ch.original_dish.toLowerCase() ===
                                      dish.platillo.toLowerCase()
                                );
                                return (
                                  <div
                                    key={dish.id}
                                    className={`flex items-baseline justify-between gap-2 px-2 py-0.5 rounded-lg ${
                                      change ? "bg-amber-500/10" : ""
                                    }`}
                                  >
                                    <span className="font-mono text-[10px] text-[#9CA3AF] shrink-0">
                                      #{dish.orden}
                                    </span>
                                    {change ? (
                                      <div className="flex-1 text-right">
                                        <span className="line-through text-neutral-500 mr-1.5">
                                          {dish.platillo}
                                        </span>
                                        <span className="font-semibold text-[#E5C76B]">
                                          → {change.replacement_dish}
                                        </span>
                                      </div>
                                    ) : (
                                      <span className="flex-1 text-right text-[#CBD5E1] truncate">
                                        {dish.platillo}
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Barra de burbujas/chips interactivos de Plantillas de Alergias */}
                  {allergyTemplates.filter((t) => t.activo && t.keyword.trim()).length >
                    0 && (
                    <div className="space-y-2">
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#9CA3AF]">
                        Plantillas Rápidas (1 Clic)
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {allergyTemplates
                          .filter((t) => t.activo && t.keyword.trim())
                          .map((tpl) => {
                            const label = tpl.keyword.trim();
                            const isChipActive = (
                              draft.alergias_limpias ?? []
                            ).some((a) => a.toLowerCase() === label.toLowerCase());
                            return (
                              <button
                                key={tpl.id}
                                type="button"
                                onClick={() => toggleTemplateChip(comanda, tpl)}
                                className={`rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider border transition-all cursor-pointer ${
                                  isChipActive
                                    ? "bg-[#D4AF37]/20 text-[#E5C76B] border-[#D4AF37]/50 shadow-sm"
                                    : "bg-[#191D26] text-[#CBD5E1] border-white/[0.08] hover:border-[#D4AF37]/40 hover:text-[#F4F1EA]"
                                }`}
                              >
                                {isChipActive ? `✓ ${label}` : `+ ${label}`}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  )}

                  {/* Cambios por Platillo agrupados por sección */}
                  <div className="space-y-2.5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#E5C76B]">
                      Cambios por Platillo · Menú Degustación (
                      {activeMenu.length} tiempos)
                    </p>
                    {activeMenu.length === 0 ? (
                      <p className="text-xs text-[#9CA3AF] rounded-xl border border-dashed border-white/15 p-4">
                        No hay platillos cargados en{" "}
                        <code className="font-mono">menu_items</code>. Agrégalos
                        en &quot;Menú y Alergias&quot;.
                      </p>
                    ) : (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#12151C] divide-y divide-white/[0.06] overflow-hidden">
                        {groupedMenuSections.map(([sectionName, dishes]) => (
                          <div key={sectionName}>
                            <div className="bg-[#202531] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-wider text-[#E5C76B]">
                              {sectionName}
                            </div>
                            <div className="divide-y divide-white/[0.05]">
                              {dishes.map((item) => {
                                const subVal =
                                  (draft.sustituciones ?? {})[item.id] ?? "";
                                return (
                                  <div
                                    key={item.id}
                                    className="px-4 py-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-center text-xs"
                                  >
                                    <div className="md:col-span-1 font-mono text-[11px] text-[#9CA3AF]">
                                      #{item.orden}
                                    </div>
                                    <div className="md:col-span-5 font-medium text-[#F4F1EA]">
                                      {item.platillo}
                                    </div>
                                    <div className="md:col-span-6">
                                      <input
                                        type="text"
                                        value={subVal}
                                        onChange={(e) =>
                                          updateDraft(comanda.id, {
                                            sustituciones: {
                                              ...(draft.sustituciones ?? {}),
                                              [item.id]: e.target.value,
                                            },
                                          })
                                        }
                                        placeholder="Ej. * sin castacan, * solo pulpo..."
                                        className="w-full rounded-xl border border-white/[0.08] bg-[#191D26] px-3 py-1.5 text-xs text-[#F4F1EA] placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSaveCard(comanda)}
                      className="rounded-xl bg-[#D4AF37] text-[#111317] px-5 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#E5C76B] cursor-pointer transition-all shadow-lg shadow-black/25"
                    >
                      GUARDAR CAMBIOS
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal: Pre-Briefing */}
      {fullAccess && showBriefingModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white text-black rounded-2xl border border-neutral-300 w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-black pb-3 print:hidden">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  PRE-BRIEFING DE SERVICIO · {fecha}
                  {activeEventMenu && useEventMenu
                    ? ` · ${activeEventMenu.event_name}`
                    : ""}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  {comandas.length} mesas · {totalPaxSelected} PAX ·{" "}
                  {allergyTemplates.length} plantillas activas
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-xl bg-black text-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="h-3 w-3" />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBriefingModal(false)}
                  className="p-1 hover:bg-neutral-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="divide-y divide-neutral-200 border border-neutral-200 text-xs">
              {comandas.map((c) => (
                <div key={c.id} className="p-3 space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold">
                      Mesa {c.mesa} · {c.huesped} ({c.pax} PAX)
                    </span>
                    <span className="text-[11px] uppercase">
                      {c.hora || "20:00"} · {TURNO_LABELS[c.turno]}
                    </span>
                  </div>
                  <p className="text-neutral-700">
                    <strong>Alergias / Notas:</strong>{" "}
                    {(c.alergias_limpias ?? []).length > 0
                      ? c.alergias_limpias?.join(", ")
                      : c.notas || "Sin observaciones"}
                  </p>
                  {c.celebraciones && (
                    <p className="font-mono text-[11px]">
                      🥂 <strong>Celebración:</strong> {c.celebraciones}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: 3 en Blanco PDF (fondo blanco limpio para impresión económica) */}
      {fullAccess && showBlank3Modal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <style>{`@media print { @page { size: letter landscape; margin: 6mm; } }`}</style>
          <div className="bg-white text-black rounded-2xl w-full max-w-6xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-black pb-3 print:hidden">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  3 EN BLANCO PDF · ESTILO LE CHIQUE ({formattedShortDate})
                  {activeEventMenu && useEventMenu
                    ? ` · ${activeEventMenu.event_name}`
                    : ""}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  Hoja carta horizontal · 3 comandas verticales por página
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-xl bg-black text-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="h-3 w-3" />
                  <span>Imprimir / Guardar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBlank3Modal(false)}
                  className="p-1 hover:bg-neutral-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 print:grid-cols-3 gap-3">
              {[1, 2, 3].map((slot) => (
                <div
                  key={slot}
                  className="border border-black p-2.5 space-y-2 text-[10px]"
                >
                  <div className="border-b border-black pb-1.5 font-mono space-y-1">
                    <div className="flex justify-between font-bold text-[11px]">
                      <span>
                        {activeEventMenu && useEventMenu
                          ? activeEventMenu.event_name
                          : `Le Chique (${formattedShortDate})`}
                      </span>
                      <span>#{slot}</span>
                    </div>
                    <div className="flex justify-between text-[9px]">
                      <span>SR./SRA.: _________________</span>
                      <span>________</span>
                    </div>
                    <div className="flex justify-between text-[9px]">
                      <span>PAX: _____</span>
                      <span>MESERO: __________</span>
                    </div>
                  </div>

                  <table className="w-full border-collapse text-[9px]">
                    <thead>
                      <tr className="border-b border-black font-mono uppercase">
                        <th className="py-1 text-left">CURSO</th>
                        <th className="py-1 text-left">CAMBIO</th>
                        <th className="py-1 text-center w-8">TRAB</th>
                        <th className="py-1 text-center w-8">SALE</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupedMenuSections.map(([sectionName, dishes]) => (
                        <FragmentBlock
                          key={sectionName}
                          sectionName={sectionName}
                          dishes={dishes}
                        />
                      ))}
                    </tbody>
                  </table>

                  <div className="border-t border-black pt-1.5 font-mono text-[9px] min-h-[38px]">
                    <strong>OBSERVACIONES:</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: IMPRIMIR COMANDAS DEL TURNO (3 POR HOJA) */}
      {fullAccess && showTurno3Modal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <style>{`@media print { @page { size: letter landscape; margin: 6mm; } }`}</style>
          <div className="bg-white text-black rounded-2xl w-full max-w-6xl p-5 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-black pb-3 print:hidden">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  COMANDAS DEL TURNO (3 POR HOJA) · {formattedShortDate}
                  {activeEventMenu && useEventMenu
                    ? ` · ${activeEventMenu.event_name}`
                    : ""}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  {comandas.length} comandas · {totalPaxSelected} PAX · Hoja
                  carta horizontal
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-xl bg-black text-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="h-3 w-3" />
                  <span>Imprimir / Guardar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowTurno3Modal(false)}
                  className="p-1 hover:bg-neutral-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {chunkComandasBy3(comandas).map((pageGroup, pageIdx) => (
              <div
                key={pageIdx}
                className="grid grid-cols-1 md:grid-cols-3 print:grid-cols-3 gap-3 break-after-page"
              >
                {pageGroup.map((c) => {
                  const gps = c.guest_profiles ?? [];
                  const celeb = c.celebraciones?.trim();

                  return (
                    <div
                      key={c.id}
                      className="border border-black p-2.5 space-y-2 text-[10px]"
                    >
                      <div className="border-b border-black pb-1.5 font-mono space-y-0.5">
                        <div className="flex justify-between font-bold text-[11px]">
                          <span>
                            {activeEventMenu && useEventMenu
                              ? `${activeEventMenu.event_name} (${formattedShortDate})`
                              : `Le Chique (${formattedShortDate})`}
                          </span>
                        </div>
                        <div className="flex justify-between items-baseline text-[10px]">
                          <span className="font-bold truncate pr-2">
                            SR./SRA.: {c.huesped}
                          </span>
                          <span className="shrink-0">{c.hora || "20:00"}</span>
                        </div>
                        <div className="flex justify-between text-[9px]">
                          <span>PAX: {c.pax}</span>
                          <span>MESERO: {c.mesero || "__________"}</span>
                        </div>
                      </div>

                      <table className="w-full border-collapse text-[9px]">
                        <thead>
                          <tr className="border-b border-black font-mono uppercase">
                            <th className="py-1 text-left">CURSO</th>
                            <th className="py-1 text-left">CAMBIO</th>
                            <th className="py-1 text-center w-7">TRAB</th>
                            <th className="py-1 text-center w-7">SALE</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupedMenuSections.map(([sectionName, dishes]) => (
                            <FragmentBlock
                              key={sectionName}
                              sectionName={sectionName}
                              dishes={dishes}
                              comanda={c}
                              getDishChangeLabel={getDishChangeLabel}
                            />
                          ))}
                        </tbody>
                      </table>

                      <div className="border-t border-black pt-1.5 font-mono text-[9px] space-y-0.5">
                        <p className="font-bold">OBSERVACIONES:</p>
                        {gps.length > 0 ? (
                          gps.map((gp, i) => <p key={i}>{gp.allergy}</p>)
                        ) : (c.alergias_limpias ?? []).length > 0 ? (
                          <p>{c.alergias_limpias?.join(" / ")}</p>
                        ) : null}
                        {celeb && <p>{celeb}</p>}
                        {gps.length === 0 &&
                          (c.alergias_limpias ?? []).length === 0 &&
                          !celeb && <p>SIN ALERGIAS</p>}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function FragmentBlock({
  sectionName,
  dishes,
  comanda,
  getDishChangeLabel,
}: {
  sectionName: string;
  dishes: MenuItem[];
  comanda?: ShiftComanda;
  getDishChangeLabel?: (c: ShiftComanda, d: MenuItem) => string | null;
}) {
  return (
    <>
      <tr className="bg-neutral-100 border-b border-neutral-300">
        <td
          colSpan={4}
          className="py-0.5 px-1 font-mono text-[8px] font-bold uppercase tracking-wider"
        >
          {sectionName}
        </td>
      </tr>
      {dishes.map((dish) => {
        const changeLabel =
          comanda && getDishChangeLabel
            ? getDishChangeLabel(comanda, dish)
            : null;
        return (
          <tr key={dish.id} className="border-b border-neutral-200">
            <td className="py-0.5 pr-1">{dish.platillo}</td>
            <td className="py-0.5 pr-1 font-bold">
              {changeLabel
                ? changeLabel.startsWith("*")
                  ? changeLabel
                  : `* ${changeLabel}`
                : ""}
            </td>
            <td className="py-0.5 text-center text-neutral-400">[ ]</td>
            <td className="py-0.5 text-center text-neutral-400">[ ]</td>
          </tr>
        );
      })}
    </>
  );
}
