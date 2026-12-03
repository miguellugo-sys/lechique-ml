"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  LayoutGrid,
  List,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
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
  onSelectComanda?: (id: string | null) => void;
  printActionTrigger?: {
    type: "turno3" | "blank3" | "briefing";
    nonce: number;
  } | null;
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
  onResolveOneWithAI?: (
    comanda: ShiftComanda,
    allergiesText: string
  ) => Promise<{
    sustituciones: Record<string, string>;
    guest_profiles: import("@/types/ops").GuestProfile[];
    cambios_aplicados: number;
  } | null>;
}

export function ComandasDiaView({
  profile,
  fecha,
  initialDate,
  comandas,
  upcomingComandas,
  selectedComandaId,
  onSelectComanda,
  printActionTrigger,
  menuItems,
  allergyTemplates,
  activeEventMenu,
  useEventMenu,
  onToggleEventMenu,
  onFechaChange,
  onUpdateComanda,
  onDeleteComanda,
  onOpenPdf,
  onRecalculateAllergies,
  onResolveOneWithAI,
}: ComandasDiaViewProps) {
  const restrictedPax = isRestrictedPaxRole(profile.role);
  const fullAccess = hasFullComandasAccess(profile.role);
  const allowDelete = canDeleteComanda(profile.role);

  const [draftEdits, setDraftEdits] = useState<
    Record<string, Partial<ShiftComanda>>
  >({});
  const [resolvingOne, setResolvingOne] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<
    "todas" | "alergias" | "celebraciones" | "pendientes"
  >("todas");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [expandedAccordion, setExpandedAccordion] = useState<
    Record<string, boolean>
  >({});
  const [showBriefingModal, setShowBriefingModal] = useState(false);
  const [copiedWhatsapp, setCopiedWhatsapp] = useState(false);
  const [showBlank3Modal, setShowBlank3Modal] = useState(false);
  const [showTurno3Modal, setShowTurno3Modal] = useState(false);

  useEffect(() => {
    if (!printActionTrigger) return;
    const timer = setTimeout(() => {
      if (printActionTrigger.type === "turno3") setShowTurno3Modal(true);
      else if (printActionTrigger.type === "blank3") setShowBlank3Modal(true);
      else if (printActionTrigger.type === "briefing") setShowBriefingModal(true);
    }, 0);
    return () => clearTimeout(timer);
  }, [printActionTrigger]);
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
      const sec = (item.seccion || "DEGUSTACIÃ“N").toUpperCase();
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

  const inspectedComanda = useMemo(
    () => comandas.find((c) => c.id === selectedComandaId) ?? null,
    [comandas, selectedComandaId]
  );

  const bentoStats = useMemo(() => {
    const waveCounts = new Map<string, number>();
    const allergyChips: string[] = [];
    let allergyTables = 0;
    let celebrationTables = 0;

    for (const c of comandas) {
      const h = (c.hora || "20:00").trim();
      waveCounts.set(h, (waveCounts.get(h) ?? 0) + (c.pax || 0));

      const gps = c.guest_profiles ?? [];
      const alList = (c.alergias_limpias ?? []).filter(Boolean);
      if (alList.length > 0 || gps.length > 0) {
        allergyTables += 1;
        for (const a of alList) {
          if (!allergyChips.includes(a)) allergyChips.push(a);
        }
        for (const gp of gps) {
          if (gp.allergy && !allergyChips.includes(gp.allergy)) {
            allergyChips.push(gp.allergy);
          }
        }
      }

      if (c.celebraciones?.trim()) {
        celebrationTables += 1;
      }
    }

    return {
      waves: Array.from(waveCounts.entries()).slice(0, 4),
      allergyTables,
      allergyChips: allergyChips.slice(0, 4),
      celebrationTables,
    };
  }, [comandas]);

  const filteredComandas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return comandas.filter((c) => {
      const hasAllergy =
        (c.alergias_limpias ?? []).filter(Boolean).length > 0 ||
        (c.guest_profiles ?? []).length > 0;
      const hasCeleb = Boolean(c.celebraciones?.trim());

      if (filterTab === "alergias" && !hasAllergy) return false;
      if (filterTab === "celebraciones" && !hasCeleb) return false;
      if (filterTab === "pendientes" && c.estado !== "pendiente") return false;

      if (!q) return true;
      return (
        c.huesped.toLowerCase().includes(q) ||
        c.mesa.toLowerCase().includes(q) ||
        (c.hora ?? "").toLowerCase().includes(q) ||
        (c.alergias_limpias ?? []).join(" ").toLowerCase().includes(q) ||
        (c.celebraciones ?? "").toLowerCase().includes(q)
      );
    });
  }, [comandas, filterTab, searchQuery]);

  const comandasByWave = useMemo(() => {
    const groups = new Map<string, ShiftComanda[]>();
    for (const c of filteredComandas) {
      const wave = (c.hora || "20:00").trim();
      const list = groups.get(wave) ?? [];
      list.push(c);
      groups.set(wave, list);
    }
    return Array.from(groups.entries());
  }, [filteredComandas]);

  const briefingSummary = useMemo(() => {
    let allergyPaxCount = 0;
    let totalCelebrations = 0;
    let xcaretTables = 0;
    let preferenteTables = 0;

    const waveMap = new Map<string, { mesas: number; pax: number }>();
    const allergyMap = new Map<string, number>();
    const celebrationMap = new Map<string, number>();
    const turnoSet = new Set<string>();

    for (const c of comandas) {
      turnoSet.add(TURNO_LABELS[c.turno]);
      const h = (c.hora || "20:00").trim();
      const w = waveMap.get(h) ?? { mesas: 0, pax: 0 };
      w.mesas += 1;
      w.pax += c.pax || 0;
      waveMap.set(h, w);

      if ((c.categoria ?? "").toUpperCase().includes("PREFERENTE")) {
        preferenteTables += 1;
      } else {
        xcaretTables += 1;
      }

      const gps = c.guest_profiles ?? [];
      const alList = (c.alergias_limpias ?? []).filter(Boolean);

      if (gps.length > 0) {
        allergyPaxCount += Math.min(c.pax || 0, gps.length);
        for (const gp of gps) {
          const label = (gp.allergy || "").trim();
          if (!label) continue;
          allergyMap.set(label, (allergyMap.get(label) ?? 0) + 1);
        }
      } else if (alList.length > 0) {
        let tableRestricted = 0;
        for (const al of alList) {
          const m = al.match(/^(\d+)\s+(.+)$/);
          const count = m ? Math.max(1, Number(m[1])) : 1;
          const cleanLabel = (m ? m[2] : al).trim();
          tableRestricted += count;
          allergyMap.set(cleanLabel, (allergyMap.get(cleanLabel) ?? 0) + count);
        }
        allergyPaxCount += Math.min(c.pax || 0, tableRestricted);
      }

      const celeb = (c.celebraciones ?? "").trim();
      if (celeb) {
        totalCelebrations += 1;
        celebrationMap.set(celeb, (celebrationMap.get(celeb) ?? 0) + 1);
      }
    }

    const standardPaxCount = Math.max(0, totalPaxSelected - allergyPaxCount);
    const waves = Array.from(waveMap.entries()).map(([hora, info]) => ({
      hora,
      mesas: info.mesas,
      pax: info.pax,
    }));
    const maxWavePax = Math.max(1, ...waves.map((w) => w.pax));

    const kitchenConsolidation = activeMenu
      .map((dish) => {
        const counts = new Map<string, number>();
        for (const c of comandas) {
          const direct = (c.sustituciones ?? {})[dish.id]?.trim();
          let label = direct || "";
          if (!label) {
            for (const gp of c.guest_profiles ?? []) {
              const ch = gp.changes.find(
                (item) =>
                  Number(item.sort_order) === Number(dish.orden) ||
                  item.original_dish.toLowerCase() === dish.platillo.toLowerCase()
              );
              if (ch?.replacement_dish) {
                label = ch.replacement_dish.trim();
                break;
              }
            }
          }
          if (label) {
            counts.set(label, (counts.get(label) ?? 0) + 1);
          }
        }
        return {
          orden: dish.orden,
          seccion: dish.seccion,
          platillo: dish.platillo,
          changes: Array.from(counts.entries()).map(([text, qty]) => ({
            text,
            qty,
          })),
        };
      })
      .filter((item) => item.changes.length > 0);

    const turnoLabel =
      turnoSet.size === 1 ? Array.from(turnoSet)[0] : "Todos los Turnos";

    return {
      totalPax: totalPaxSelected,
      totalMesas: comandas.length,
      standardPaxCount,
      allergyPaxCount,
      totalCelebrations,
      waves,
      maxWavePax,
      kitchenConsolidation,
      allergyTotals: Array.from(allergyMap.entries()),
      celebrationTotals: Array.from(celebrationMap.entries()),
      xcaretTables,
      preferenteTables,
      turnoLabel,
    };
  }, [activeMenu, comandas, totalPaxSelected]);

  async function handleCopyBriefingWhatsapp() {
    const menuLabel =
      activeEventMenu && useEventMenu
        ? activeEventMenu.event_name
        : "Degustación Regular";
    const lines: string[] = [
      `*LE CHIQUE · PRE-BRIEFING DE SERVICIO (${fecha})*`,
      `Turno: ${briefingSummary.turnoLabel} | Menú: ${menuLabel}`,
      `PAX Totales: ${briefingSummary.totalPax} (${briefingSummary.totalMesas} mesas) · Estándar: ${briefingSummary.standardPaxCount} · Con Cambios: ${briefingSummary.allergyPaxCount}`,
      "",
      "*Curva de Entradas:*",
      ...briefingSummary.waves.map(
        (w) => `• ${w.hora}: ${w.mesas} mesas (${w.pax} PAX)`
      ),
      "",
      "*Consolidado Cocina (Mise en Place):*",
      ...(briefingSummary.kitchenConsolidation.length === 0
        ? ["• 0 modificaciones de cocina para este turno"]
        : briefingSummary.kitchenConsolidation.map(
            (k) =>
              `• #${k.orden} ${k.platillo}: ${k.changes
                .map((c) => `${c.qty}x ${c.text}`)
                .join(" · ")}`
          )),
      "",
      `*Alergias (${briefingSummary.allergyPaxCount} PAX):* ${
        briefingSummary.allergyTotals.length === 0
          ? "Sin alergias"
          : briefingSummary.allergyTotals
              .map(([label, qty]) => `${label}: ${qty} PAX`)
              .join(" | ")
      }`,
      `*Pastelería / Celebraciones (${briefingSummary.totalCelebrations}):* ${
        briefingSummary.celebrationTotals.length === 0
          ? "Sin celebraciones"
          : briefingSummary.celebrationTotals
              .map(([label, qty]) => `${label}: ${qty}`)
              .join(" | ")
      }`,
    ];

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopiedWhatsapp(true);
      setTimeout(() => setCopiedWhatsapp(false), 2500);
    } catch {
      // ignore clipboard errors
    }
  }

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
        categoria: draft.categoria ?? "HUÃ‰SPED XCARET",
        habitacion: draft.habitacion ?? null,
        mesero: draft.mesero ?? null,
        celebraciones: draft.celebraciones ?? null,
        alergias_limpias: draft.alergias_limpias ?? [],
        guest_profiles: draft.guest_profiles ?? [],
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
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-[#18181B] text-white p-5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/70">
              PAX del dÃ­a ({initialDate})
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {paxSummary.paxHoy}
            </span>
          </div>
          <div className="rounded-2xl bg-white border border-[#E7E5DE] p-5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              PAX futuros (&gt; hoy)
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#18181B]">
              {paxSummary.paxFuturosTotal}
            </span>
          </div>
          <div className="rounded-2xl bg-white border border-[#E7E5DE] p-5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              PAX fecha ({fecha})
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums text-[#18181B]">
              {totalPaxSelected}
            </span>
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-[#E7E5DE] p-5 space-y-3 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
          <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B] border-b border-[#E7E5DE] pb-2.5">
            ProyecciÃ³n de PAX Futuros
          </h2>
          {paxSummary.futureDays.length === 0 ? (
            <p className="text-xs text-[#71717A]">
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
                      ? "border-[#18181B] bg-[#18181B] text-white"
                      : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]/40"
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-xs font-semibold">
                    <span>{day.fecha}</span>
                    <span>{day.pax} PAX</span>
                  </div>
                  <div className="flex gap-2 font-mono text-[10px] uppercase opacity-75">
                    <span>Comida: {day.byTurno.comida}</span>
                    <span>Â· Cena: {day.byTurno.cena}</span>
                    <span>Â· Privado: {day.byTurno.evento_privado}</span>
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
    <div className="space-y-6">
      {/* 1. Bento Grid Superior de Pulso Operativo (4 tarjetas) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 print:hidden">
        <div className="rounded-2xl bg-white border border-[#E7E5DE] p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              OcupaciÃ³n del Turno
            </span>
            <span className="rounded-full bg-[#F6F5F0] border border-[#E7E5DE] px-2.5 py-0.5 font-mono text-[10px] text-[#18181B]">
              {comandas.length} mesas
            </span>
          </div>
          <p className="text-3xl font-semibold tracking-tight text-[#18181B] font-mono tabular-nums">
            {totalPaxSelected}{" "}
            <span className="text-sm font-normal text-[#71717A]">PAX</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {bentoStats.waves.map(([wave, pax]) => (
              <span
                key={wave}
                className="rounded-full bg-[#FAF9F5] border border-[#E7E5DE] px-2 py-0.5 font-mono text-[10px] text-[#52525B]"
              >
                {wave} Â· {pax}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-[#E7E5DE] p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              Radar de Alergias
            </span>
            <AlertTriangle className="h-4 w-4 text-[#C2410C]" />
          </div>
          <p className="text-3xl font-semibold tracking-tight text-[#18181B] font-mono tabular-nums">
            {bentoStats.allergyTables}{" "}
            <span className="text-sm font-normal text-[#71717A]">mesas</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {bentoStats.allergyChips.length === 0 ? (
              <span className="rounded-full bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] px-2.5 py-0.5 font-mono text-[10px]">
                Sin restricciones hoy
              </span>
            ) : (
              bentoStats.allergyChips.map((chip) => (
                <span
                  key={chip}
                  className="rounded-full bg-[#FFF1EE] text-[#C2410C] border border-[#FED7AA] px-2.5 py-0.5 font-mono text-[10px] truncate max-w-[160px]"
                >
                  {chip}
                </span>
              ))
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white border border-[#E7E5DE] p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              Hospitalidad &amp; VIP
            </span>
            <span className="text-sm">ðŸ¥‚</span>
          </div>
          <p className="text-3xl font-semibold tracking-tight text-[#18181B] font-mono tabular-nums">
            {bentoStats.celebrationTables}{" "}
            <span className="text-sm font-normal text-[#71717A]">
              celebraciones
            </span>
          </p>
          <p className="text-xs text-[#71717A]">
            Aniversarios, cumpleaÃ±os y lunas de miel detectados en turno.
          </p>
        </div>

        <div
          className={`rounded-2xl border p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] flex flex-col justify-between gap-3 ${
            activeEventMenu && useEventMenu
              ? "bg-[#ECFDF5] border-[#A7F3D0]"
              : "bg-white border-[#E7E5DE]"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              MenÃº Activo
            </span>
            <Sparkles
              className={`h-4 w-4 ${
                activeEventMenu && useEventMenu
                  ? "text-[#065F46]"
                  : "text-[#18181B]"
              }`}
            />
          </div>
          <div>
            <p className="text-sm font-semibold text-[#18181B] leading-snug">
              {activeEventMenu && useEventMenu
                ? activeEventMenu.event_name
                : "DegustaciÃ³n Le Chique"}
            </p>
            <p className="font-mono text-xs text-[#71717A] mt-0.5">
              {activeMenu.length} tiempos configurados
            </p>
          </div>
          {activeEventMenu ? (
            <button
              type="button"
              onClick={onToggleEventMenu}
              className="self-start rounded-full bg-[#18181B] text-white px-3 py-1 font-mono text-[10px] uppercase tracking-wider hover:bg-[#27272A] transition-colors cursor-pointer"
            >
              {useEventMenu ? "Cambiar a MenÃº Base" : "Usar MenÃº Evento"}
            </button>
          ) : (
            <span className="self-start rounded-full bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] px-2.5 py-0.5 font-mono text-[10px]">
              Servicio Oficial
            </span>
          )}
        </div>
      </div>

      {/* 2. Barra de Filtros RÃ¡pidos + Buscador + Conmutador de Vista */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#71717A]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar huÃ©sped, mesa o alergia..."
              className="w-64 rounded-full bg-white border border-[#E7E5DE] pl-9 pr-4 py-2 text-xs text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
            />
          </div>

          <div className="flex flex-wrap items-center rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE] gap-0.5">
            {(
              [
                { key: "todas", label: "Todas" },
                { key: "alergias", label: "Con Alergias" },
                { key: "celebraciones", label: "Celebraciones" },
                { key: "pendientes", label: "Pendientes" },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilterTab(f.key)}
                className={`rounded-full px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-wider transition-all cursor-pointer ${
                  filterTab === f.key
                    ? "bg-[#18181B] text-white font-semibold"
                    : "text-[#71717A] hover:text-[#18181B]"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {fullAccess && comandas.length > 0 && (
            <button
              type="button"
              disabled={recalculating}
              onClick={() => void handleRecalculate()}
              className="rounded-full border border-[#E7E5DE] bg-white px-3.5 py-2 font-mono text-[10px] uppercase tracking-wider text-[#18181B] hover:bg-[#EFECE4] disabled:opacity-40 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="h-3 w-3" />
              <span>{recalculating ? "Re-analizando..." : "Re-analizar IA"}</span>
            </button>
          )}
        </div>

        <div className="flex items-center rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE]">
          <button
            type="button"
            onClick={() => setViewMode("cards")}
            className={`rounded-full px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all ${
              viewMode === "cards"
                ? "bg-white text-[#18181B] shadow-xs font-semibold"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            <LayoutGrid className="h-3 w-3" />
            <span>Tarjetas</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`rounded-full px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all ${
              viewMode === "table"
                ? "bg-white text-[#18181B] shadow-xs font-semibold"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            <List className="h-3 w-3" />
            <span>Tabla</span>
          </button>
        </div>
      </div>

      {/* 3. Tablero Principal Agrupado por Olas de Horario */}
      {filteredComandas.length === 0 ? (
        <div className="rounded-3xl bg-white border border-[#E7E5DE] p-12 text-center shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:hidden">
          <p className="text-sm font-medium text-[#18181B]">
            Sin reservaciones para este filtro en {fecha}
          </p>
          <p className="text-xs text-[#71717A] mt-1">
            Sube el reporte OpenTable PDF o agrega una reserva manual desde la
            barra superior.
          </p>
        </div>
      ) : viewMode === "table" ? (
        <div className="rounded-2xl bg-white border border-[#E7E5DE] shadow-[0_2px_12px_rgba(20,20,20,0.04)] overflow-x-auto print:hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                <th className="py-3 px-4">Hora</th>
                <th className="py-3 px-4">Mesa</th>
                <th className="py-3 px-4">HuÃ©sped</th>
                <th className="py-3 px-4">PAX</th>
                <th className="py-3 px-4">Alergias / CelebraciÃ³n</th>
                <th className="py-3 px-4">Cocina</th>
                <th className="py-3 px-4 text-right">AcciÃ³n</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE]">
              {filteredComandas.map((c) => {
                const allergyText = (c.alergias_limpias ?? [])
                  .filter(Boolean)
                  .join(", ");
                const modCount = Object.values(c.sustituciones ?? {}).filter(
                  (v) => typeof v === "string" && v.trim().length > 0
                ).length;

                return (
                  <tr
                    key={c.id}
                    onClick={() => onSelectComanda?.(c.id)}
                    className="hover:bg-[#FAF9F5] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-mono font-medium">
                      {c.hora || "20:00"}
                    </td>
                    <td className="py-3 px-4 font-mono">Mesa {c.mesa}</td>
                    <td className="py-3 px-4 font-semibold text-[#18181B]">
                      {c.huesped}
                    </td>
                    <td className="py-3 px-4 font-mono">{c.pax}</td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {allergyText && (
                          <span className="rounded-full bg-[#FFF1EE] text-[#C2410C] border border-[#FED7AA] px-2.5 py-0.5 font-mono text-[10px]">
                            âš ï¸ {allergyText}
                          </span>
                        )}
                        {c.celebraciones && (
                          <span className="rounded-full bg-[#FEF9C3]/60 text-[#92400E] border border-[#FDE68A] px-2.5 py-0.5 font-mono text-[10px]">
                            ðŸ¥‚ {c.celebraciones}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#71717A]">
                      {modCount > 0
                        ? `${modCount} tiempos modificados`
                        : "Sin cambios"}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-[11px] font-semibold text-[#18181B]">
                      Editar â†’
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-6 print:hidden">
          {comandasByWave.map(([wave, list]) => (
            <section key={wave} className="space-y-3">
              <div className="flex items-center gap-3">
                <span className="rounded-full bg-[#18181B] text-white px-3 py-1 font-mono text-[11px] font-semibold">
                  {wave}
                </span>
                <span className="font-mono text-[11px] text-[#71717A]">
                  {list.length} mesas Â·{" "}
                  {list.reduce((s, r) => s + (r.pax || 0), 0)} PAX
                </span>
                <div className="flex-1 h-px bg-[#E7E5DE]" />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {list.map((c) => {
                  const gps = c.guest_profiles ?? [];
                  const allergyText =
                    (c.alergias_limpias ?? []).filter(Boolean).join(", ") ||
                    gps.map((g) => g.allergy).filter(Boolean).join(", ") ||
                    "";
                  const celeb = c.celebraciones?.trim() || "";
                  const modList = Object.values(c.sustituciones ?? {}).filter(
                    (v) => typeof v === "string" && v.trim().length > 0
                  );

                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onSelectComanda?.(c.id)}
                      className="rounded-2xl bg-white border border-[#E7E5DE] hover:border-[#18181B]/40 p-5 text-left shadow-[0_2px_12px_rgba(20,20,20,0.04)] hover:shadow-md transition-all flex flex-col justify-between gap-4 cursor-pointer group"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-mono text-[11px]">
                            <span className="rounded-full bg-[#F6F5F0] border border-[#E7E5DE] px-2.5 py-0.5 font-semibold text-[#18181B]">
                              {c.hora || "20:00"}
                            </span>
                            <span className="rounded-full bg-[#18181B] text-white px-2.5 py-0.5 font-semibold">
                              {c.pax} PAX
                            </span>
                          </div>
                          <span className="rounded-full bg-[#FAF9F5] border border-[#E7E5DE] px-2.5 py-0.5 font-mono text-[10px] text-[#71717A]">
                            Mesa {c.mesa}
                          </span>
                        </div>

                        <div>
                          <h3 className="text-base font-semibold tracking-tight text-[#18181B] truncate">
                            {c.huesped}
                          </h3>
                          <p className="font-mono text-[10px] text-[#71717A] uppercase mt-0.5">
                            {c.categoria || "HUÃ‰SPED XCARET"}
                            {c.habitacion ? ` Â· Hab ${c.habitacion}` : ""}
                          </p>
                        </div>

                        {(allergyText || celeb) && (
                          <div className="flex flex-wrap gap-1.5">
                            {allergyText && (
                              <span className="rounded-full bg-[#FFF1EE] text-[#C2410C] border border-[#FED7AA] px-2.5 py-0.5 font-mono text-[10px]">
                                âš ï¸ {allergyText}
                              </span>
                            )}
                            {celeb && (
                              <span className="rounded-full bg-[#FEF9C3]/60 text-[#92400E] border border-[#FDE68A] px-2.5 py-0.5 font-mono text-[10px]">
                                ðŸ¥‚ {celeb}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="pt-3 border-t border-[#E7E5DE] flex items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-[11px] text-[#71717A] truncate">
                          {modList.length > 0
                            ? `${modList.length} tiempos modificados: ${modList.slice(0, 2).join(", ")}`
                            : "MenÃº estÃ¡ndar Â· Sin cambios"}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-[#18181B] shrink-0 inline-flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                          <span>Editar comanda</span>
                          <ArrowRight className="h-3 w-3" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* 4. Inspector Deslizante de Comanda (Slide-over Drawer) */}
      {inspectedComanda && (() => {
        const draft = getDraft(inspectedComanda);
        const activeMods = activeMenu
          .map((dish) => ({
            dish,
            val: (draft.sustituciones ?? {})[dish.id]?.trim() || "",
          }))
          .filter((item) => item.val.length > 0);

        return (
          <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-xs print:hidden">
            <div className="max-w-2xl w-full bg-white text-[#18181B] shadow-2xl border-l border-[#E7E5DE] flex flex-col h-full">
              {/* Header Drawer */}
              <div className="px-6 py-4 border-b border-[#E7E5DE] bg-[#FAF9F5] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <span>{draft.folio}</span>
                    <span>Â· Mesa {draft.mesa}</span>
                    <span>Â· {draft.pax} PAX</span>
                  </div>
                  <h2 className="text-lg font-semibold tracking-tight text-[#18181B] truncate">
                    {draft.huesped}
                  </h2>
                </div>

                <div className="flex items-center gap-2">
                  {(inspectedComanda.pdf_url || inspectedComanda.pdf_path) && (
                    <button
                      type="button"
                      onClick={() => void onOpenPdf(inspectedComanda)}
                      className="rounded-full border border-[#E7E5DE] bg-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-[#18181B] hover:bg-[#EFECE4] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FileText className="h-3 w-3" />
                      <span>PDF</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSelectComanda?.(null)}
                    className="p-2 rounded-full hover:bg-[#EFECE4] text-[#71717A] hover:text-[#18181B] cursor-pointer"
                    aria-label="Cerrar inspector"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Cuerpo scrolleable */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-[#F6F5F0]">
                {/* Datos rÃ¡pidos editables */}
                <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="col-span-2 space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      HuÃ©sped
                    </label>
                    <input
                      type="text"
                      value={draft.huesped}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          huesped: e.target.value,
                        })
                      }
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      Hora
                    </label>
                    <input
                      type="text"
                      value={draft.hora ?? ""}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          hora: e.target.value,
                        })
                      }
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      PAX
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={draft.pax}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          pax: Number(e.target.value) || 1,
                        })
                      }
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      Mesa
                    </label>
                    <input
                      type="text"
                      value={draft.mesa}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          mesa: e.target.value,
                        })
                      }
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      Mesero
                    </label>
                    <input
                      type="text"
                      value={draft.mesero ?? ""}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          mesero: e.target.value,
                        })
                      }
                      placeholder="Asignado"
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      HabitaciÃ³n
                    </label>
                    <input
                      type="text"
                      value={draft.habitacion ?? ""}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          habitacion: e.target.value,
                        })
                      }
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      Estado
                    </label>
                    <select
                      value={draft.estado}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          estado: e.target.value as ComandaEstado,
                        })
                      }
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs"
                    >
                      {COMANDA_ESTADOS.map((st) => (
                        <option key={st} value={st}>
                          {ESTADO_LABELS[st]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                        Alergias / Preferencias
                      </label>
                      {onResolveOneWithAI && (
                        <button
                          type="button"
                          disabled={resolvingOne}
                          onClick={async () => {
                            const alText = (draft.alergias_limpias ?? [])
                              .filter(Boolean)
                              .join(", ");
                            if (!alText) return;
                            setResolvingOne(true);
                            try {
                              const resolved = await onResolveOneWithAI(
                                inspectedComanda,
                                alText
                              );
                              if (resolved) {
                                updateDraft(inspectedComanda.id, {
                                  sustituciones: resolved.sustituciones,
                                  guest_profiles: resolved.guest_profiles,
                                  cambios_aplicados: resolved.cambios_aplicados,
                                });
                              }
                            } finally {
                              setResolvingOne(false);
                            }
                          }}
                          className="rounded-full bg-[#18181B] text-white px-2.5 py-0.5 font-mono text-[9px] uppercase tracking-wider hover:bg-[#27272A] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          <span>
                            {resolvingOne ? "Resolviendo..." : "Resolver IA"}
                          </span>
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={(draft.alergias_limpias ?? []).join(", ")}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          alergias_limpias: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="Ej. 1 no come cerdo"
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs"
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                      CelebraciÃ³n
                    </label>
                    <input
                      type="text"
                      value={draft.celebraciones ?? ""}
                      onChange={(e) =>
                        updateDraft(inspectedComanda.id, {
                          celebraciones: e.target.value,
                        })
                      }
                      placeholder="Aniversario, CumpleaÃ±os..."
                      className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 text-xs"
                    />
                  </div>
                </div>

                {/* Selector RÃ¡pido de Plantillas (17 chips) */}
                {allergyTemplates.filter((t) => t.activo && t.keyword.trim())
                  .length > 0 && (
                  <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4 space-y-2.5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#71717A]">
                      Selector RÃ¡pido de Plantillas (1 Clic)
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
                              onClick={() =>
                                toggleTemplateChip(inspectedComanda, tpl)
                              }
                              className={`rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider border transition-all cursor-pointer ${
                                isChipActive
                                  ? "bg-[#18181B] text-white border-[#18181B] font-semibold"
                                  : "bg-[#FAF9F5] text-[#52525B] border-[#E7E5DE] hover:border-[#18181B]"
                              }`}
                            >
                              {isChipActive ? `âœ“ ${label}` : `+ ${label}`}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                {/* Desglose por Comensal */}
                {(draft.guest_profiles ?? []).length > 0 && (
                  <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4 space-y-2.5">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#71717A]">
                      Desglose por Comensal ({draft.pax} PAX)
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(draft.guest_profiles ?? []).map((gp, gpIdx) => {
                        const gpCount = Math.max(
                          gp.changes?.length ?? 0,
                          (draft.guest_profiles ?? []).length === 1
                            ? activeMods.length
                            : 0
                        );
                        return (
                          <div
                            key={`${gp.guest_label}-${gpIdx}`}
                            className="rounded-xl border border-[#FED7AA] bg-[#FFF1EE]/60 p-3 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="font-mono text-[10px] font-semibold uppercase text-[#C2410C] truncate">
                                {gp.guest_label} · {gp.allergy}
                              </p>
                            </div>
                            <span className="rounded-full bg-[#FEF9C3] text-[#92400E] border border-[#FDE68A] px-2.5 py-0.5 font-mono text-[9px] font-semibold uppercase shrink-0">
                              {gpCount} CAMBIOS
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Resumen de Cambios Activos arriba */}
                <div className="rounded-2xl bg-[#FFF1EE] border border-[#FED7AA] p-4 space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#C2410C]">
                      Resumen de Cambios Activos ({activeMods.length})
                    </p>
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#C2410C]" />
                  </div>
                  {activeMods.length === 0 ? (
                    <p className="text-xs text-[#9A3412]">
                      MenÃº estÃ¡ndar completo sin modificaciones en cocina.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {activeMods.map(({ dish, val }) => (
                        <div
                          key={dish.id}
                          className="flex items-center justify-between gap-2 text-xs text-[#7C2D12]"
                        >
                          <span className="font-medium truncate">
                            #{dish.orden} {dish.platillo}
                          </span>
                          <span className="font-mono font-semibold shrink-0">
                            {val}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* AcordeÃ³n Limpio de los 26 Tiempos por SecciÃ³n */}
                <div className="space-y-2.5">
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-[#71717A]">
                    MenÃº por SecciÃ³n ({activeMenu.length} tiempos)
                  </p>
                  <div className="space-y-2">
                    {groupedMenuSections.map(([sectionName, dishes]) => {
                      const isOpenSec = expandedAccordion[sectionName] ?? true;
                      const secMods = dishes.filter(
                        (d) =>
                          ((draft.sustituciones ?? {})[d.id] ?? "").trim()
                            .length > 0
                      ).length;

                      return (
                        <div
                          key={sectionName}
                          className="rounded-2xl bg-white border border-[#E7E5DE] overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAccordion((prev) => ({
                                ...prev,
                                [sectionName]: !isOpenSec,
                              }))
                            }
                            className="w-full px-4 py-2.5 bg-[#FAF9F5] flex items-center justify-between text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-2">
                              {isOpenSec ? (
                                <ChevronDown className="h-3.5 w-3.5 text-[#71717A]" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5 text-[#71717A]" />
                              )}
                              <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#18181B]">
                                {sectionName}
                              </span>
                            </div>
                            {secMods > 0 && (
                              <span className="rounded-full bg-[#FFF1EE] text-[#C2410C] border border-[#FED7AA] px-2 py-0.5 font-mono text-[9px]">
                                {secMods} cambios
                              </span>
                            )}
                          </button>

                          {isOpenSec && (
                            <div className="divide-y divide-[#E7E5DE]">
                              {dishes.map((item) => {
                                const subVal =
                                  (draft.sustituciones ?? {})[item.id] ?? "";
                                const hasMod = subVal.trim().length > 0;
                                return (
                                  <div
                                    key={item.id}
                                    className={`px-4 py-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs transition-colors ${
                                      hasMod ? "bg-[#FFF1EE]/65" : ""
                                    }`}
                                  >
                                    <div className="sm:col-span-5 font-medium text-[#18181B]">
                                      <span className="font-mono text-[10px] text-[#71717A] mr-1.5">
                                        #{item.orden}
                                      </span>
                                      {item.platillo}
                                    </div>
                                    <div className="sm:col-span-7">
                                      <input
                                        type="text"
                                        value={subVal}
                                        onChange={(e) =>
                                          updateDraft(inspectedComanda.id, {
                                            sustituciones: {
                                              ...(draft.sustituciones ?? {}),
                                              [item.id]: e.target.value,
                                            },
                                          })
                                        }
                                        placeholder="Ej. * sin castacan..."
                                        className={`w-full rounded-xl border px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 ${
                                          hasMod
                                            ? "border-[#FED7AA] bg-white text-[#C2410C] font-semibold"
                                            : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B]"
                                        }`}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Footer Drawer */}
              <div className="px-6 py-4 border-t border-[#E7E5DE] bg-white flex items-center justify-between gap-3">
                {allowDelete ? (
                  <button
                    type="button"
                    onClick={() => void onDeleteComanda(inspectedComanda)}
                    className="rounded-full border border-[#FED7AA] bg-[#FFF1EE] text-[#C2410C] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#FEE2E2] transition-colors inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Eliminar</span>
                  </button>
                ) : (
                  <div />
                )}

                <button
                  type="button"
                  onClick={async () => {
                    await handleSaveCard(inspectedComanda);
                    onSelectComanda?.(null);
                  }}
                  className="rounded-full bg-[#18181B] text-white px-6 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#27272A] transition-all cursor-pointer shadow-sm"
                >
                  GUARDAR CAMBIOS
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal: Pre-Briefing Ejecutivo Consolidado (1 página) */}
      {fullAccess && showBriefingModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <style>{`@media print { @page { size: letter portrait; margin: 10mm; } }`}</style>
          <div className="bg-white text-black rounded-2xl border border-[#E7E5DE] w-full max-w-4xl p-6 space-y-4 max-h-[92vh] overflow-y-auto print:max-w-none print:max-h-none print:overflow-visible print:border-0 print:rounded-none print:p-0 print:space-y-3">
            {/* Barra de acciones (oculta al imprimir) */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5DE] pb-3 print:hidden">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#71717A]">
                Resumen Ejecutivo Consolidado (Sin datos personales)
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyBriefingWhatsapp()}
                  className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-wider hover:bg-[#EFECE4] flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedWhatsapp ? (
                    <Check className="h-3 w-3 text-[#065F46]" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>
                    {copiedWhatsapp
                      ? "COPIADO PARA WHATSAPP"
                      : "COPIAR RESUMEN PARA WHATSAPP"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-full bg-[#18181B] text-white px-4 py-1.5 font-mono text-[10px] uppercase tracking-wider hover:bg-[#27272A] flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="h-3 w-3" />
                  <span>IMPRIMIR HOJA DE BRIEFING (1 PÁGINA)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBriefingModal(false)}
                  className="p-1.5 rounded-full hover:bg-[#F6F5F0] cursor-pointer"
                  aria-label="Cerrar Pre-Briefing"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Encabezado Oficial */}
            <div className="border-b-2 border-black pb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="bg-black rounded-xl px-3 py-1.5 print:bg-black">
                <BrandLogos variant="dark" />
              </div>
              <div className="text-right font-mono space-y-0.5">
                <h2 className="text-xs font-bold uppercase tracking-[0.16em]">
                  HOJA DE PRE-BRIEFING · RESUMEN DE SERVICIO
                </h2>
                <p className="text-[10px] uppercase">
                  {formattedShortDate} · {briefingSummary.turnoLabel} ·{" "}
                  {activeEventMenu && useEventMenu
                    ? activeEventMenu.event_name
                    : "Degustación Regular"}
                </p>
              </div>
            </div>

            {/* Bloque 1 — KPIs Globales del Servicio */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono">
              <div className="border border-black p-2.5">
                <p className="text-[9px] uppercase text-neutral-600">
                  PAX Totales / Mesas
                </p>
                <p className="text-lg font-bold tabular-nums">
                  {briefingSummary.totalPax}{" "}
                  <span className="text-xs font-normal">
                    ({briefingSummary.totalMesas} mesas)
                  </span>
                </p>
              </div>
              <div className="border border-black p-2.5">
                <p className="text-[9px] uppercase text-neutral-600">
                  Menús Estándar
                </p>
                <p className="text-lg font-bold tabular-nums">
                  {briefingSummary.standardPaxCount}{" "}
                  <span className="text-xs font-normal">PAX</span>
                </p>
              </div>
              <div className="border border-black p-2.5">
                <p className="text-[9px] uppercase text-neutral-600">
                  Con Alergias / Cambios
                </p>
                <p className="text-lg font-bold tabular-nums">
                  {briefingSummary.allergyPaxCount}{" "}
                  <span className="text-xs font-normal">PAX</span>
                </p>
              </div>
              <div className="border border-black p-2.5">
                <p className="text-[9px] uppercase text-neutral-600">
                  Total Celebraciones
                </p>
                <p className="text-lg font-bold tabular-nums">
                  {briefingSummary.totalCelebrations}
                </p>
              </div>
            </div>

            {/* Bloque 2 — Curva de Entrada por Horario */}
            <section className="space-y-1.5">
              <h3 className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] border-b border-black pb-1">
                Curva de Entrada por Horario (Olas de Servicio)
              </h3>
              {briefingSummary.waves.length === 0 ? (
                <p className="text-xs text-neutral-500 font-mono">
                  Sin reservaciones en este turno.
                </p>
              ) : (
                <div className="space-y-1 font-mono text-[10px]">
                  {briefingSummary.waves.map((w) => {
                    const pct = Math.max(
                      8,
                      Math.round((w.pax / briefingSummary.maxWavePax) * 100)
                    );
                    return (
                      <div
                        key={w.hora}
                        className="grid grid-cols-12 items-center gap-2"
                      >
                        <span className="col-span-2 font-bold">{w.hora}</span>
                        <span className="col-span-2 text-neutral-700">
                          {w.mesas} mesas
                        </span>
                        <span className="col-span-2 font-semibold">
                          {w.pax} PAX
                        </span>
                        <div className="col-span-6 h-2.5 bg-neutral-100 border border-neutral-300">
                          <div
                            style={{ width: `${pct}%` }}
                            className="h-full bg-black"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Bloque 3 — Consolidado de Cocina / Mise en Place por Tiempo */}
            <section className="space-y-1.5">
              <h3 className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] border-b border-black pb-1">
                Consolidado de Cocina / Mise en Place por Tiempo
              </h3>
              {briefingSummary.kitchenConsolidation.length === 0 ? (
                <p className="font-mono text-xs py-2">
                  0 modificaciones de cocina para este turno.
                </p>
              ) : (
                <table className="w-full text-left border-collapse text-[10px] font-mono border border-black">
                  <thead>
                    <tr className="border-b border-black bg-neutral-100 uppercase">
                      <th className="py-1.5 px-2 w-14"># Tiempo</th>
                      <th className="py-1.5 px-2 w-28">Sección</th>
                      <th className="py-1.5 px-2">Platillo</th>
                      <th className="py-1.5 px-2">Total Cambios a Preparar</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-300">
                    {briefingSummary.kitchenConsolidation.map((row) => (
                      <tr key={row.orden}>
                        <td className="py-1.5 px-2 font-bold">#{row.orden}</td>
                        <td className="py-1.5 px-2 uppercase">{row.seccion}</td>
                        <td className="py-1.5 px-2 font-semibold">
                          {row.platillo}
                        </td>
                        <td className="py-1.5 px-2 font-bold">
                          {row.changes
                            .map((ch) => `${ch.qty}x ${ch.text}`)
                            .join(" · ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            {/* Bloques 4 y 5 — Totales de Alergias + Resumen de Pastelería & Hospitalidad */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 font-mono text-[10px]">
              <div className="border border-black p-3 space-y-1.5">
                <h3 className="font-bold uppercase tracking-[0.14em] border-b border-neutral-300 pb-1">
                  Totales de Alergias y Restricciones
                </h3>
                {briefingSummary.allergyTotals.length === 0 ? (
                  <p className="text-neutral-600">
                    Sin alergias registradas en este turno.
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {briefingSummary.allergyTotals.map(([label, qty]) => (
                      <li key={label} className="flex justify-between">
                        <span>{label}</span>
                        <span className="font-bold">{qty} PAX</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="border border-black p-3 space-y-1.5">
                <h3 className="font-bold uppercase tracking-[0.14em] border-b border-neutral-300 pb-1">
                  Pastelería &amp; Hospitalidad
                </h3>
                {briefingSummary.celebrationTotals.length === 0 ? (
                  <p className="text-neutral-600">
                    Sin celebraciones en este turno.
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {briefingSummary.celebrationTotals.map(([label, qty]) => (
                      <li key={label} className="flex justify-between">
                        <span>{label}</span>
                        <span className="font-bold">{qty}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="border-t border-neutral-300 pt-1.5 mt-1.5 flex justify-between text-neutral-700">
                  <span>Huésped Xcaret: {briefingSummary.xcaretTables} mesas</span>
                  <span>
                    Preferente / Ext: {briefingSummary.preferenteTables} mesas
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: 3 en Blanco PDF (fondo blanco limpio para impresiÃ³n econÃ³mica) */}
      {fullAccess && showBlank3Modal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <style>{`@media print { @page { size: letter landscape; margin: 6mm; } }`}</style>
          <div className="bg-white text-black rounded-2xl w-full max-w-6xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-black pb-3 print:hidden">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  3 EN BLANCO PDF Â· ESTILO LE CHIQUE ({formattedShortDate})
                  {activeEventMenu && useEventMenu
                    ? ` Â· ${activeEventMenu.event_name}`
                    : ""}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  Hoja carta horizontal Â· 3 comandas verticales por pÃ¡gina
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
                  COMANDAS DEL TURNO (3 POR HOJA) Â· {formattedShortDate}
                  {activeEventMenu && useEventMenu
                    ? ` Â· ${activeEventMenu.event_name}`
                    : ""}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  {comandas.length} comandas Â· {totalPaxSelected} PAX Â· Hoja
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
