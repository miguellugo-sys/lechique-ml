"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  LayoutGrid,
  List,
  Printer,
  Search,
  Sparkles,
  Trash2,
  Users,
  Utensils,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { MenuProgress, TableTimerControls } from "@/components/ops/table-timers";
import { useWaiterRotation } from "@/components/ops/use-waiter-rotation";
import { WaiterSelect } from "@/components/ops/waiter-select";
import { TicketDesignerStudio } from "@/components/ops/ticket-designer-studio";
import { useTicketLayoutConfig } from "@/lib/ticketLayoutConfig";
import {
  chunkTicketsByColumns,
  computeAdaptivePrintSpec,
  extractTicketCelebrationKeywords,
  extractTicketCleanAllergies,
  extractTicketCleanInfo,
  formatTicketTime,
  formatTicketSurname,
  printAdaptiveBlankTickets,
  printAdaptiveTurnoTickets,
  type AdaptivePrintSpec,
} from "@/lib/printTickets";
import { waitForPrintImages } from "@/lib/waitForPrintImages";
import {
  extractNewAllergyTemplatesFromComanda,
  normalizeAllergyCompareKey,
  stripGuestCountFromAllergy,
} from "@/lib/allergyTemplatesPersistence";
import {
  resolveDishChangesForReservation,
  sanitizeAllergyList,
  sanitizeAllergyText,
  sanitizeCelebrationText,
  type ResolvedChangesOutput,
} from "@/lib/allergyResolver";
import {
  canDeleteComanda,
  hasFullComandasAccess,
  isRestrictedPaxRole,
  TURNO_LABELS,
} from "@/lib/roles";
import {
  type AllergyTemplate,
  type EventMenu,
  type MenuItem,
  type ShiftComanda,
  type Turno,
  type UserProfile,
} from "@/types/ops";
import type { AccessLevel } from "@/lib/accessDelegation";

interface ComandasDiaViewProps {
  profile: UserProfile;
  accessLevel?: AccessLevel;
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
  ) => Promise<boolean>;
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
  onAutoSaveAllergyTemplates?: (templates: AllergyTemplate[]) => Promise<void>;
}

export function ComandasDiaView({
  profile,
  accessLevel,
  fecha,
  initialDate,
  comandas,
  upcomingComandas,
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
  onAutoSaveAllergyTemplates,
}: ComandasDiaViewProps) {
  const restrictedPax = isRestrictedPaxRole(profile.role) && accessLevel !== "edit";
  const fullAccess = accessLevel ? accessLevel === "edit" : hasFullComandasAccess(profile.role);
  const allowDelete = canDeleteComanda(profile.role);
  const rotation = useWaiterRotation();
  const ticketLayout = useTicketLayoutConfig();

  const [draftEdits, setDraftEdits] = useState<
    Record<string, Partial<ShiftComanda>>
  >({});
  const [rawAllergyInputs, setRawAllergyInputs] = useState<
    Record<string, string>
  >({});
  const [appliedCards, setAppliedCards] = useState<Record<string, boolean>>({});
  const [savingCards, setSavingCards] = useState<Record<string, boolean>>({});
  const draftRevisions = useRef<Record<string, number>>({});
  const savingCardsRef = useRef<Set<string>>(new Set());
  const [resolvingOne, setResolvingOne] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterTab, setFilterTab] = useState<
    "todas" | "alergias" | "celebraciones" | "pendientes"
  >("todas");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [expandedAccordion, setExpandedAccordion] = useState<
    Record<string, boolean>
  >({});
  const [showKpis, setShowKpis] = useState(true);
  const [collapsedWaves, setCollapsedWaves] = useState<Record<string, boolean>>(
    {}
  );
  const [expandedComandas, setExpandedComandas] = useState<
    Record<string, boolean>
  >({});
  const [showMenuEditorFor, setShowMenuEditorFor] = useState<
    Record<string, boolean>
  >({});
  const [showBriefingModal, setShowBriefingModal] = useState(false);
  const [printError, setPrintError] = useState("");
  const briefingRef = useRef<HTMLDivElement>(null);
  const [copiedWhatsapp, setCopiedWhatsapp] = useState(false);
  const [showBlank3Modal, setShowBlank3Modal] = useState(false);
  const [showTurno3Modal, setShowTurno3Modal] = useState(false);
  const [showTicketDesigner, setShowTicketDesigner] = useState(false);
  const [printingTicket, setPrintingTicket] = useState(false);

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
      const sec = (item.seccion || "DEGUSTACIÓN").toUpperCase();
      const list = map.get(sec) ?? [];
      list.push(item);
      map.set(sec, list);
    }
    return Array.from(map.entries());
  }, [activeMenu]);

  function toggleTemplateChip(comanda: ShiftComanda, tpl: AllergyTemplate) {
    const draft = getDraft(comanda);
    const label = (tpl.alergia_limpia || tpl.keyword.split(",")[0] || "").trim();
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

  const effectiveComandas = useMemo(
    () =>
      comandas.map((c) => {
        const edit = draftEdits[c.id];
        if (!edit) return c;
        return {
          ...c,
          ...edit,
          pax: Math.max(1, Number(edit.pax ?? c.pax) || 1),
          sustituciones: {
            ...(c.sustituciones ?? {}),
            ...(edit.sustituciones ?? {}),
          },
        };
      }),
    [comandas, draftEdits]
  );

  const resolvedByComandaId = useMemo(() => {
    const map = new Map<string, ResolvedChangesOutput>();
    for (const c of effectiveComandas) {
      map.set(c.id, resolveDishChangesForReservation(c, allergyTemplates, activeMenu));
    }
    return map;
  }, [activeMenu, allergyTemplates, effectiveComandas]);

  function getDishChangeLabel(
    comanda: ShiftComanda,
    dish: MenuItem
  ): string | null {
    const editSubs = draftEdits[comanda.id]?.sustituciones;
    if (
      editSubs &&
      Object.prototype.hasOwnProperty.call(editSubs, dish.id)
    ) {
      const explicitVal = editSubs[dish.id]?.trim() ?? "";
      return explicitVal || null;
    }
    const resolved = resolvedByComandaId.get(comanda.id);
    if (resolved?.byDishId[dish.id]) {
      return resolved.byDishId[dish.id];
    }
    const direct =
      (comanda.sustituciones ?? {})[dish.id]?.trim() ||
      (comanda.sustituciones ?? {})[dish.platillo]?.trim();
    if (direct) return direct;
    return null;
  }

  function buildTicketObservations(c: ShiftComanda): string[] {
    const cleanAlList = sanitizeAllergyList(c.alergias_limpias);
    const gpAllergies = (c.guest_profiles ?? [])
      .map((gp) => sanitizeAllergyText(gp.allergy))
      .filter(Boolean);

    const combinedAllergies: string[] = [];
    const addAllergyToken = (token: string) => {
      const trimmed = token.trim();
      if (!trimmed) return;
      const norm = trimmed.toLowerCase();
      const stripQty = norm.replace(/^\d+\s+/, "");
      const alreadyCovered = combinedAllergies.some((existing) => {
        const exNorm = existing.toLowerCase();
        const exStrip = exNorm.replace(/^\d+\s+/, "");
        return exNorm === norm || exStrip === stripQty;
      });
      if (!alreadyCovered) {
        combinedAllergies.push(trimmed);
      }
    };

    for (const item of cleanAlList) addAllergyToken(item);
    for (const item of gpAllergies) addAllergyToken(item);

    const lines: string[] = [];
    if (combinedAllergies.length > 0) {
      lines.push(combinedAllergies.join(" / "));
    }
    const celeb = sanitizeCelebrationText(c.celebraciones);
    if (celeb) {
      lines.push(celeb);
    }
    return lines;
  }

  const shiftPrintMetrics = useMemo(() => {
    let maxDishChanges = 0;
    let maxWrappedChangeLines = 0;
    let maxObsChars = 0;

    for (const c of effectiveComandas) {
      let dishChanges = 0;
      let wrappedExtraLines = 0;
      for (const dish of activeMenu) {
        const rawChange = getDishChangeLabel(c, dish);
        if (rawChange) {
          dishChanges += 1;
          const formatted = rawChange.startsWith("*") ? rawChange : `* ${rawChange}`;
          wrappedExtraLines += 1 + Math.max(0, Math.ceil(formatted.length / 26) - 1);
        }
      }
      const obsChars = ticketLayout.config.obsEnabled === false ? 0 : buildTicketObservations(c).join(" / ").length;
      if (dishChanges > maxDishChanges) maxDishChanges = dishChanges;
      if (wrappedExtraLines > maxWrappedChangeLines) {
        maxWrappedChangeLines = wrappedExtraLines;
      }
      if (obsChars > maxObsChars) maxObsChars = obsChars;
    }

    return {
      maxDishChanges,
      maxWrappedChangeLines,
      maxObsChars,
    };
  }, [activeMenu, effectiveComandas, resolvedByComandaId, draftEdits]);

  const adaptivePrintSpec = useMemo(
    () =>
      computeAdaptivePrintSpec({
        mode: ticketLayout.config.orientation,
        layout: ticketLayout.config,
        totalCourses: activeMenu.length,
        sectionCount: groupedMenuSections.length,
        ticketCount: effectiveComandas.length,
        maxDishChanges: shiftPrintMetrics.maxDishChanges,
        maxWrappedChangeLines: shiftPrintMetrics.maxWrappedChangeLines,
        maxObsChars: shiftPrintMetrics.maxObsChars,
      }),
    [
      activeMenu.length,
      effectiveComandas.length,
      groupedMenuSections.length,
      ticketLayout.config,
      shiftPrintMetrics,
    ]
  );

  const blankPrintSpec = useMemo(
    () =>
      computeAdaptivePrintSpec({
        mode: ticketLayout.config.orientation,
        layout: ticketLayout.config,
        totalCourses: activeMenu.length,
        sectionCount: groupedMenuSections.length,
        ticketCount: 0,
      }),
    [activeMenu.length, groupedMenuSections.length, ticketLayout.config]
  );

  async function handlePrintBlankAdaptive() {
    setPrintingTicket(true);
    setPrintError("");
    const layout = await ticketLayout.refresh();
    if (!layout) { setPrintingTicket(false); return; }
    const headerTitle =
      activeEventMenu && useEventMenu
        ? activeEventMenu.event_name
        : `Le Chique (${formattedShortDate})`;

    try {
      printAdaptiveBlankTickets({
        groupedSections: groupedMenuSections, headerTitle,
        documentTitle: `Comandas_Blanco_${formattedShortDate}`,
        spec: computeAdaptivePrintSpec({ mode: layout.orientation, totalCourses: activeMenu.length, sectionCount: groupedMenuSections.length, ticketCount: 0, layout }),
      });
    } catch (error) {
      setPrintError(error instanceof Error ? error.message : "No se pudo preparar la impresión.");
    } finally { setPrintingTicket(false); }
  }

  async function handlePrintTurnoAdaptive() {
    setPrintingTicket(true);
    setPrintError("");
    const layout = await ticketLayout.refresh();
    if (!layout) { setPrintingTicket(false); return; }
    const headerTitle =
      activeEventMenu && useEventMenu
        ? `${activeEventMenu.event_name} (${formattedShortDate})`
        : `Le Chique (${formattedShortDate})`;

    try {
      printAdaptiveTurnoTickets({
        comandas: effectiveComandas, groupedSections: groupedMenuSections, headerTitle,
        documentTitle: `Comandas_Le_Chique_${formattedShortDate}`,
        spec: computeAdaptivePrintSpec({ mode: layout.orientation, totalCourses: activeMenu.length, sectionCount: groupedMenuSections.length, ticketCount: effectiveComandas.length, ...shiftPrintMetrics, layout }),
        getDishChangeLabel, getObservationsText: buildTicketObservations,
      });
    } catch (error) {
      setPrintError(error instanceof Error ? error.message : "No se pudo preparar la impresión.");
    } finally { setPrintingTicket(false); }
  }

  const totalPaxSelected = useMemo(
    () => effectiveComandas.reduce((acc, c) => acc + (c.pax || 0), 0),
    [effectiveComandas]
  );

  const bentoStats = useMemo(() => {
    const waveCounts = new Map<string, number>();
    const allergyChips: string[] = [];
    let allergyTables = 0;
    let celebrationTables = 0;

    for (const c of comandas) {
      const h = (c.hora || "20:00").trim();
      waveCounts.set(h, (waveCounts.get(h) ?? 0) + (c.pax || 0));

      const gps = (c.guest_profiles ?? []).filter(
        (gp) => sanitizeAllergyText(gp.allergy).length > 0
      );
      const alList = sanitizeAllergyList(c.alergias_limpias);
      if (alList.length > 0 || gps.length > 0) {
        allergyTables += 1;
        for (const a of alList) {
          if (!allergyChips.includes(a)) allergyChips.push(a);
        }
        for (const gp of gps) {
          const cleanGp = sanitizeAllergyText(gp.allergy);
          if (cleanGp && !allergyChips.includes(cleanGp)) {
            allergyChips.push(cleanGp);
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
        sanitizeAllergyList(c.alergias_limpias).length > 0 ||
        (c.guest_profiles ?? []).some(
          (gp) => sanitizeAllergyText(gp.allergy).length > 0
        );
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

    for (const c of effectiveComandas) {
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

      const gps = (c.guest_profiles ?? []).filter(
        (gp) => sanitizeAllergyText(gp.allergy).length > 0
      );
      const alList = sanitizeAllergyList(c.alergias_limpias);

      if (alList.length > 0) {
        let tableRestricted = 0;
        for (const al of alList) {
          const m = al.match(/^(\d+)\s+(.+)$/);
          const count = m ? Math.max(1, Number(m[1])) : 1;
          const cleanLabel = (m ? m[2] : al).trim();
          tableRestricted += count;
          allergyMap.set(cleanLabel, (allergyMap.get(cleanLabel) ?? 0) + count);
        }
        allergyPaxCount += Math.min(c.pax || 0, Math.max(tableRestricted, gps.length));
      } else if (gps.length > 0) {
        allergyPaxCount += Math.min(c.pax || 0, gps.length);
        for (const gp of gps) {
          const label = sanitizeAllergyText(gp.allergy);
          if (!label) continue;
          allergyMap.set(label, (allergyMap.get(label) ?? 0) + 1);
        }
      }

      const celeb = sanitizeCelebrationText(c.celebraciones);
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
        for (const c of effectiveComandas) {
          const label = getDishChangeLabel(c, dish)?.trim() || "";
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
      totalMesas: effectiveComandas.length,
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
  }, [activeMenu, draftEdits, effectiveComandas, resolvedByComandaId, totalPaxSelected]);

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
      `*Alergias (${briefingSummary.allergyPaxCount} PAX):* ${briefingSummary.allergyTotals.length === 0
        ? "Sin alergias"
        : briefingSummary.allergyTotals
          .map(([label, qty]) => `${label}: ${qty} PAX`)
          .join(" | ")
      }`,
      `*Pastelería / Celebraciones (${briefingSummary.totalCelebrations}):* ${briefingSummary.celebrationTotals.length === 0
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
    const autoSubs = resolvedByComandaId.get(comanda.id)?.byDishId ?? {};
    const edit = draftEdits[comanda.id] ?? {};
    return {
      ...comanda,
      ...edit,
      sustituciones: {
        ...autoSubs,
        ...(comanda.sustituciones ?? {}),
        ...(edit.sustituciones ?? {}),
      },
    };
  }

  function updateDraft(id: string, patch: Partial<ShiftComanda>) {
    draftRevisions.current[id] = (draftRevisions.current[id] ?? 0) + 1;
    setAppliedCards((prev) => ({ ...prev, [id]: false }));
    setDraftEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), ...patch },
    }));
  }

  async function handleSaveCard(comanda: ShiftComanda) {
    if (savingCardsRef.current.has(comanda.id)) return;
    savingCardsRef.current.add(comanda.id);
    setSavingCards((prev) => ({ ...prev, [comanda.id]: true }));
    const revision = draftRevisions.current[comanda.id] ?? 0;
    const draft = getDraft(comanda);
    const subs = draft.sustituciones ?? {};
    const appliedCount = Object.values(subs).filter(
      (v) => typeof v === "string" && v.trim().length > 0
    ).length;

    const cleanAllergyArray = sanitizeAllergyList(draft.alergias_limpias);
    const cleanAllergiesStr = cleanAllergyArray.join(", ");

    try {
      const saved = await onUpdateComanda(
        comanda.id,
        {
          mesa: draft.mesa,
          pax: Math.max(1, Number(draft.pax) || comanda.pax),
          hora: draft.hora ?? null,
          categoria: draft.categoria ?? "HUÉSPED XCARET",
          habitacion: draft.habitacion ?? null,
          celebraciones: draft.celebraciones ?? null,
          alergias_limpias: cleanAllergyArray,
          allergies: cleanAllergiesStr || null,
          alergias: cleanAllergiesStr || null,
          guest_profiles: draft.guest_profiles ?? [],
          estado: draft.estado,
          notas: draft.notas ?? null,
          sustituciones: subs,
          cambios_aplicados: appliedCount,
        } as Partial<ShiftComanda>,
        "shift_comanda.updated"
      );

      if (saved && onAutoSaveAllergyTemplates && cleanAllergyArray.length > 0) {
        const newTemplates = extractNewAllergyTemplatesFromComanda({
          alergiasLimpias: cleanAllergyArray,
          sustituciones: subs,
          existingTemplates: allergyTemplates,
          menuItems: activeMenu,
        });
        if (newTemplates.length > 0) {
          await onAutoSaveAllergyTemplates(newTemplates);
        }
      }

      if (saved && (draftRevisions.current[comanda.id] ?? 0) === revision) {
        setDraftEdits((prev) => {
          const copy = { ...prev };
          delete copy[comanda.id];
          return copy;
        });
        setRawAllergyInputs((prev) => {
          const copy = { ...prev };
          delete copy[comanda.id];
          return copy;
        });
        setAppliedCards((prev) => ({ ...prev, [comanda.id]: true }));
      }
    } finally {
      savingCardsRef.current.delete(comanda.id);
      setSavingCards((prev) => ({ ...prev, [comanda.id]: false }));
    }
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
              PAX del día ({initialDate})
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
            Proyección de PAX Futuros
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
                  className={`rounded-2xl border px-4 py-3 text-left transition-all cursor-pointer space-y-1.5 ${fecha === day.fecha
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
    <div className="space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-slate-500 font-semibold">
          Pulso Operativo del Turno
        </p>
        <button
          type="button"
          onClick={() => setShowKpis((prev) => !prev)}
          className="rounded-full border border-slate-200 bg-white px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors inline-flex items-center gap-1 cursor-pointer"
        >
          {showKpis ? (
            <>
              <span>Ocultar resumen</span>
              <ChevronUp className="h-3 w-3" />
            </>
          ) : (
            <>
              <span>Mostrar resumen</span>
              <ChevronDown className="h-3 w-3" />
            </>
          )}
        </button>
      </div>

      {showKpis && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 print:hidden">
          <div className="rounded-2xl bg-white border border-slate-200 border-t-4 border-t-blue-600 p-4 shadow-xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 font-semibold">
                Ocupación del Turno
              </span>
              <span className="h-7 w-7 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center">
                <Users className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
                {totalPaxSelected}{" "}
                <span className="text-xs font-normal text-slate-500">PAX</span>
              </p>
              <span className="rounded-full bg-blue-50 text-blue-700 px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                {comandas.length} mesas
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {bentoStats.waves.map(([wave, pax]) => (
                <span
                  key={wave}
                  className="rounded-full bg-slate-50 border border-slate-200 px-2 py-0.5 font-mono text-[10px] text-slate-600"
                >
                  {wave} · {pax}
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 border-t-4 border-t-[#E11D48] p-4 shadow-xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 font-semibold">
                Radar de Alergias
              </span>
              <span className="h-7 w-7 rounded-full bg-rose-50 text-[#E11D48] flex items-center justify-center">
                <AlertTriangle className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
              {bentoStats.allergyTables}{" "}
              <span className="text-xs font-normal text-slate-500">mesas</span>
            </p>
            <div className="flex flex-wrap gap-1">
              {bentoStats.allergyChips.length === 0 ? (
                <span className="rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 font-mono text-[10px]">
                  Sin restricciones hoy
                </span>
              ) : (
                bentoStats.allergyChips.map((chip) => (
                  <span
                    key={chip}
                    className="rounded-full bg-rose-50 text-rose-700 border border-rose-200 px-2.5 py-0.5 font-mono text-[10px] font-medium truncate max-w-[160px]"
                  >
                    {chip}
                  </span>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 border-t-4 border-t-amber-500 p-4 shadow-xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 font-semibold">
                Hospitalidad &amp; VIP
              </span>
              <span className="h-7 w-7 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
            </div>
            <p className="text-2xl font-bold tracking-tight text-slate-900 font-mono tabular-nums">
              {bentoStats.celebrationTables}{" "}
              <span className="text-xs font-normal text-slate-500">
                celebraciones
              </span>
            </p>
            <span className="self-start rounded-full bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-0.5 font-mono text-[10px] font-medium">
              Aniversarios · Cumpleaños · VIP
            </span>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 border-t-4 border-t-emerald-500 p-4 shadow-xs flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-slate-500 font-semibold">
                Menú Activo
              </span>
              <span className="h-7 w-7 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Utensils className="h-3.5 w-3.5" />
              </span>
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 leading-snug">
                {activeEventMenu && useEventMenu
                  ? activeEventMenu.event_name
                  : "Degustación Le Chique"}
              </p>
              <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                {activeMenu.length} tiempos configurados
              </p>
            </div>
            {activeEventMenu ? (
              <button
                type="button"
                onClick={onToggleEventMenu}
                className="self-start rounded-full bg-emerald-600 text-white px-3 py-1 font-mono text-[10px] uppercase tracking-wider hover:bg-emerald-700 transition-colors cursor-pointer"
              >
                {useEventMenu ? "Cambiar a Menú Base" : "Usar Menú Evento"}
              </button>
            ) : (
              <span className="self-start rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                Servicio Oficial
              </span>
            )}
          </div>
        </div>
      )}

      <div className="sticky top-0 z-20 bg-[#F3F4F8]/95 backdrop-blur-md py-2.5 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar huésped, mesa o alergia..."
              className="w-64 rounded-full bg-white border border-slate-200 pl-9 pr-4 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#E11D48]/25 focus:border-[#E11D48]"
            />
          </div>

          <div className="flex flex-wrap items-center rounded-full bg-white p-1 border border-slate-200 gap-0.5">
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
                className={`rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider transition-all cursor-pointer ${filterTab === f.key
                  ? "bg-[#11131A] text-white font-semibold"
                  : "text-slate-600 hover:text-slate-900"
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
              className="rounded-full border border-slate-200 bg-white px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-800 hover:bg-slate-50 disabled:opacity-40 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="h-3 w-3 text-[#E11D48]" />
              <span>{recalculating ? "Re-analizando..." : "Re-analizar IA"}</span>
            </button>
          )}
        </div>

        <div className="flex items-center rounded-full bg-white p-1 border border-slate-200">
          <button
            type="button"
            onClick={() => setViewMode("cards")}
            className={`rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all ${viewMode === "cards"
              ? "bg-[#11131A] text-white font-semibold"
              : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <LayoutGrid className="h-3 w-3" />
            <span>Acordeón</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1.5 cursor-pointer transition-all ${viewMode === "table"
              ? "bg-[#11131A] text-white font-semibold"
              : "text-slate-600 hover:text-slate-900"
              }`}
          >
            <List className="h-3 w-3" />
            <span>Tabla</span>
          </button>
        </div>
      </div>

      {filteredComandas.length === 0 ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-12 text-center shadow-xs print:hidden">
          <p className="text-sm font-semibold text-slate-900">
            Sin reservaciones para este filtro en {fecha}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Sube el reporte OpenTable PDF o agrega una reserva manual desde la
            barra superior.
          </p>
        </div>
      ) : viewMode === "table" ? (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-xs overflow-x-auto print:hidden">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-mono text-xs font-semibold uppercase tracking-wide text-slate-600">
                <th className="py-2.5 px-3.5">Hora</th>
                <th className="py-2.5 px-3.5">Mesa</th>
                <th className="py-2.5 px-3.5">Huésped</th>
                <th className="py-2.5 px-3.5">PAX</th>
                <th className="py-2.5 px-3.5">Alergias / Celebración</th>
                <th className="py-2.5 px-3.5">Cocina</th>
                <th className="py-2.5 px-3.5">Tiempo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredComandas.map((c) => {
                const allergyText = sanitizeAllergyList(c.alergias_limpias).join(
                  ", "
                );
                const modCount = Object.values(
                  resolvedByComandaId.get(c.id)?.byDishId ??
                  c.sustituciones ??
                  {}
                ).filter(
                  (v) => typeof v === "string" && v.trim().length > 0
                ).length;

                return (
                  <tr
                    key={c.id}
                    onClick={() => {
                      setViewMode("cards");
                      setExpandedComandas((prev) => ({ ...prev, [c.id]: true }));
                      onSelectComanda?.(c.id);
                    }}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-mono font-semibold">
                      {c.hora || "20:00"}
                    </td>
                    <td className="py-3 px-4 font-mono">Mesa {c.mesa}</td>
                    <td className="py-3 px-4 font-semibold text-slate-900">
                      {c.huesped}
                    </td>
                    <td className="py-3 px-4 font-mono">{c.pax}</td>
                    <td className="py-3 px-4">
                      <div className="flex flex-wrap gap-1.5">
                        {allergyText && (
                          <span className="rounded-full bg-rose-100 text-rose-800 px-2.5 py-0.5 font-mono text-[10px] font-semibold inline-flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" />
                            <span>{allergyText}</span>
                          </span>
                        )}
                        {c.celebraciones && (
                          <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 font-mono text-[10px] font-semibold inline-flex items-center gap-1">
                            <Sparkles className="h-3 w-3" />
                            <span>{c.celebraciones}</span>
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                      {modCount > 0
                        ? `${modCount} cambios en menú`
                        : "Sin cambios"}
                    </td>
                    <td className="py-3 px-4"><TableTimerControls reservationId={c.id} readOnly={!fullAccess} /><MenuProgress reservationId={c.id} menuItems={activeMenu} readOnly={!fullAccess} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="space-y-4 print:hidden">
          {comandasByWave.map(([wave, list]) => {
            const isWaveCollapsed = Boolean(collapsedWaves[wave]);
            const wavePax = list.reduce((s, r) => s + (r.pax || 0), 0);

            return (
              <section key={wave} className="space-y-2">
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedWaves((prev) => ({
                      ...prev,
                      [wave]: !isWaveCollapsed,
                    }))
                  }
                  className="w-full flex items-center gap-3 group cursor-pointer"
                >
                  <span className="rounded-full bg-[#11131A] text-white px-3 py-1 font-mono text-[11px] font-semibold inline-flex items-center gap-1.5">
                    <Clock className="h-3 w-3 text-[#E11D48]" />
                    <span>{wave}</span>
                  </span>
                  <span className="font-mono text-[11px] text-slate-600 font-medium">
                    {list.length} mesas · {wavePax} PAX
                  </span>
                  <div className="flex-1 h-px bg-slate-200 group-hover:bg-slate-300 transition-colors" />
                  <ChevronDown
                    className={`h-4 w-4 text-slate-400 transition-transform ${isWaveCollapsed ? "-rotate-90" : ""
                      }`}
                  />
                </button>

                {!isWaveCollapsed && (
                  <div className="space-y-2">
                    {list.map((c) => {
                      const isExpanded = Boolean(expandedComandas[c.id]);
                      const draft = getDraft(c);
                      const gps = (draft.guest_profiles ?? []).filter(
                        (gp) => sanitizeAllergyText(gp.allergy).length > 0
                      );
                      const allergyText =
                        sanitizeAllergyList(draft.alergias_limpias).join(", ") ||
                        gps
                          .map((g) => sanitizeAllergyText(g.allergy))
                          .filter(Boolean)
                          .join(", ") ||
                        "";
                      const celeb = draft.celebraciones?.trim() || "";
                      const activeMods = activeMenu
                        .map((dish) => ({
                          dish,
                          val: (draft.sustituciones ?? {})[dish.id]?.trim() || "",
                        }))
                        .filter((item) => item.val.length > 0);
                      const showFullMenu = Boolean(showMenuEditorFor[c.id]);

                      return (
                        <div
                          key={c.id}
                          className={`rounded-2xl bg-white border transition-all overflow-hidden ${isExpanded
                            ? "border-slate-300 shadow-md"
                            : "border-slate-200 shadow-xs hover:border-slate-300"
                            }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedComandas((prev) => ({
                                ...prev,
                                [c.id]: !isExpanded,
                              }));
                              onSelectComanda?.(isExpanded ? null : c.id);
                            }}
                            className="w-full min-h-[56px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-50/70 transition-colors"
                          >
                            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                              <span className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-800">
                                {c.hora || "20:00"}
                              </span>
                              <span className="rounded-full bg-[#11131A] text-white px-2.5 py-0.5 font-mono text-[11px] font-semibold">
                                {c.pax} PAX
                              </span>
                              <span className="rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 font-mono text-[11px] font-semibold">
                                Mesa {c.mesa}
                              </span>
                              <span className="text-sm font-bold text-slate-900 truncate">
                                {c.huesped}
                              </span>
                              <span className="hidden sm:inline font-mono text-[10px] uppercase text-slate-500">
                                {c.categoria || "HUÉSPED XCARET"}
                                {c.habitacion ? ` · HAB ${c.habitacion}` : ""}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              {allergyText && (
                                <span className="rounded-full bg-rose-100 text-rose-800 px-2.5 py-0.5 font-mono text-[10px] font-semibold inline-flex items-center gap-1">
                                  <AlertTriangle className="h-3 w-3" />
                                  <span>{allergyText}</span>
                                </span>
                              )}
                              {celeb && (
                                <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 font-mono text-[10px] font-semibold inline-flex items-center gap-1">
                                  <Sparkles className="h-3 w-3" />
                                  <span>{celeb}</span>
                                </span>
                              )}
                              <span
                                className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${activeMods.length > 0
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-slate-100 text-slate-500"
                                  }`}
                              >
                                {activeMods.length > 0
                                  ? `${activeMods.length} cambios en menú`
                                  : "Sin cambios"}
                              </span>
                              <ChevronDown
                                className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${isExpanded ? "rotate-180 text-slate-900" : ""
                                  }`}
                              />
                            </div>
                          </button>

                          <div className="px-4 pb-2"><TableTimerControls reservationId={c.id} readOnly={!fullAccess} /><MenuProgress reservationId={c.id} menuItems={activeMenu} readOnly={!fullAccess} /></div>

                          {isExpanded && (
                            <div className="border-t border-slate-200 bg-slate-50/70 p-4 space-y-4">
                              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 text-xs">
                                <div className="space-y-1">
                                  <label className="block font-mono text-xs font-semibold uppercase text-slate-500">
                                    Mesa
                                  </label>
                                  <input
                                    type="text"
                                    value={draft.mesa}
                                    onChange={(e) =>
                                      updateDraft(c.id, { mesa: e.target.value })
                                    }
                                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-mono text-slate-900"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="block font-mono text-xs font-semibold uppercase text-slate-500">
                                    PAX
                                  </label>
                                  <input
                                    type="number"
                                    inputMode="numeric"
                                    min={1}
                                    max={30}
                                    value={draft.pax}
                                    onChange={(e) =>
                                      updateDraft(c.id, {
                                        pax: Math.max(
                                          1,
                                          Math.min(30, Number(e.target.value) || 1)
                                        ),
                                      })
                                    }
                                    className="pax-input w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-mono font-semibold text-slate-900 tabular-nums"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="block font-mono text-[9px] uppercase text-slate-500">
                                    Hora
                                  </label>
                                  <input
                                    type="text"
                                    value={draft.hora ?? ""}
                                    onChange={(e) =>
                                      updateDraft(c.id, { hora: e.target.value })
                                    }
                                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="block font-mono text-[9px] uppercase text-slate-500">
                                    Categoría
                                  </label>
                                  <select
                                    value={draft.categoria ?? "HUÉSPED XCARET"}
                                    onChange={(e) =>
                                      updateDraft(c.id, {
                                        categoria: e.target.value,
                                      })
                                    }
                                    className="w-full rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs"
                                  >
                                    <option value="HUÉSPED XCARET">
                                      HUÉSPED XCARET
                                    </option>
                                    <option value="PREFERENTE">
                                      PREFERENTE
                                    </option>
                                  </select>
                                </div>
                                <div className="space-y-1">
                                  <label className="block font-mono text-[9px] uppercase text-slate-500">
                                    Habitación
                                  </label>
                                  <input
                                    type="text"
                                    value={draft.habitacion ?? ""}
                                    onChange={(e) =>
                                      updateDraft(c.id, {
                                        habitacion: e.target.value,
                                      })
                                    }
                                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="block font-mono text-[9px] uppercase text-slate-500">
                                    Mesero
                                  </label>
                                  <WaiterSelect fecha={fecha} reservationId={c.id} guest={c.huesped} name={c.mesero ?? ""}
                                    waiters={rotation.waiters} loaded={rotation.loaded} error={rotation.error}
                                    onAssigned={() => updateDraft(c.id, {})} />
                                </div>
                                <div className="space-y-1 col-span-2 sm:col-span-1">
                                  <div className="flex items-center justify-between gap-1">
                                    <label className="block font-mono text-[9px] uppercase text-slate-500">
                                      Alergias
                                    </label>
                                    {onResolveOneWithAI && (
                                      <button
                                        type="button"
                                        disabled={resolvingOne}
                                        onClick={async () => {
                                          const alText = (
                                            draft.alergias_limpias ?? []
                                          )
                                            .filter(Boolean)
                                            .join(", ");
                                          if (!alText) return;
                                          setResolvingOne(true);
                                          try {
                                            const resolved =
                                              await onResolveOneWithAI(c, alText);
                                            if (resolved) {
                                              updateDraft(c.id, {
                                                sustituciones:
                                                  resolved.sustituciones,
                                                guest_profiles:
                                                  resolved.guest_profiles,
                                                cambios_aplicados:
                                                  resolved.cambios_aplicados,
                                              });
                                            }
                                          } finally {
                                            setResolvingOne(false);
                                          }
                                        }}
                                        className="font-mono text-[9px] font-semibold text-[#E11D48] hover:underline cursor-pointer"
                                      >
                                        {resolvingOne ? "IA..." : "Resolver IA"}
                                      </button>
                                    )}
                                  </div>
                                  <input
                                    type="text"
                                    value={
                                      rawAllergyInputs[c.id] ??
                                      (draft.alergias_limpias ?? []).join(", ")
                                    }
                                    onChange={(e) => {
                                      const rawText = e.target.value;
                                      setRawAllergyInputs((prev) => ({
                                        ...prev,
                                        [c.id]: rawText,
                                      }));
                                      updateDraft(c.id, {
                                        alergias_limpias: rawText
                                          .split(",")
                                          .map((s) => s.trim())
                                          .filter(Boolean),
                                      });
                                    }}
                                    onBlur={() =>
                                      setRawAllergyInputs((prev) => {
                                        const copy = { ...prev };
                                        delete copy[c.id];
                                        return copy;
                                      })
                                    }
                                    placeholder="Ej. 1 no cerdo, 1 sin aguacate"
                                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <label className="block font-mono text-[9px] uppercase text-slate-500">
                                    Celebración
                                  </label>
                                  <input
                                    type="text"
                                    value={draft.celebraciones ?? ""}
                                    onChange={(e) =>
                                      updateDraft(c.id, {
                                        celebraciones: e.target.value,
                                      })
                                    }
                                    placeholder="Cumpleaños..."
                                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                                  />
                                </div>
                              </div>

                              {allergyTemplates.filter(
                                (t) => t.activo && t.keyword.trim()
                              ).length > 0 && (
                                  <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
                                    <p className="font-mono text-[9px] uppercase tracking-wider font-semibold text-slate-500">
                                      Plantillas Rápidas (1 Clic)
                                    </p>
                                    <div className="flex flex-wrap gap-1.5">
                                      {allergyTemplates
                                        .filter(
                                          (t) => t.activo && t.keyword.trim()
                                        )
                                        .map((tpl) => {
                                          const label = tpl.keyword.trim();
                                          const normLabel =
                                            normalizeAllergyCompareKey(label);
                                          const isChipActive = (
                                            draft.alergias_limpias ?? []
                                          ).some((a) => {
                                            const normA =
                                              normalizeAllergyCompareKey(
                                                stripGuestCountFromAllergy(a) ||
                                                  a
                                              );
                                            return normA === normLabel;
                                          });
                                          return (
                                            <button
                                              key={tpl.id}
                                              type="button"
                                              onClick={() =>
                                                toggleTemplateChip(c, tpl)
                                              }
                                              className={`rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider border transition-all cursor-pointer ${isChipActive
                                                ? "bg-[#E11D48] text-white border-[#E11D48] font-semibold"
                                                : "bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400"
                                                }`}
                                            >
                                              {isChipActive
                                                ? `✓ ${label}`
                                                : `+ ${label}`}
                                            </button>
                                          );
                                        })}
                                    </div>
                                  </div>
                                )}

                              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                                    <span className="font-mono text-[10px] uppercase tracking-wider font-semibold text-slate-800">
                                      Tiempos Modificados ({activeMods.length})
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setShowMenuEditorFor((prev) => ({
                                        ...prev,
                                        [c.id]: !showFullMenu,
                                      }))
                                    }
                                    className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-700 hover:bg-slate-100 cursor-pointer"
                                  >
                                    {showFullMenu
                                      ? "Ocultar los 26 tiempos"
                                      : `Ver / editar ${activeMenu.length} tiempos`}
                                  </button>
                                </div>

                                {activeMods.length === 0 ? (
                                  <p className="text-xs text-slate-500">
                                    Menú estándar · Sin cambios en cocina.
                                  </p>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                    {activeMods.map(({ dish, val }) => (
                                      <div
                                        key={dish.id}
                                        className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-1.5 flex items-center justify-between gap-2 text-xs"
                                      >
                                        <span className="font-medium text-slate-800 truncate">
                                          #{dish.orden} {dish.platillo}
                                        </span>
                                        <span className="font-mono font-semibold text-rose-800 shrink-0">
                                          {val}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {showFullMenu && (
                                  <div className="pt-2 border-t border-slate-200 space-y-2 max-h-96 overflow-y-auto">
                                    {groupedMenuSections.map(
                                      ([sectionName, dishes]) => {
                                        const isOpenSec =
                                          expandedAccordion[sectionName] ??
                                          true;
                                        return (
                                          <div
                                            key={sectionName}
                                            className="rounded-xl border border-slate-200 overflow-hidden"
                                          >
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setExpandedAccordion(
                                                  (prev) => ({
                                                    ...prev,
                                                    [sectionName]: !isOpenSec,
                                                  })
                                                )
                                              }
                                              className="w-full px-3 py-1.5 bg-slate-50 flex items-center justify-between text-left cursor-pointer font-mono text-[10px] font-bold uppercase text-slate-700"
                                            >
                                              <span>{sectionName}</span>
                                              <ChevronDown
                                                className={`h-3.5 w-3.5 transition-transform ${isOpenSec ? "rotate-180" : ""
                                                  }`}
                                              />
                                            </button>
                                            {isOpenSec && (
                                              <div className="divide-y divide-slate-100">
                                                {dishes.map((item) => {
                                                  const subVal =
                                                    (draft.sustituciones ?? {})[
                                                    item.id
                                                    ] ?? "";
                                                  const hasMod =
                                                    subVal.trim().length > 0;
                                                  return (
                                                    <div
                                                      key={item.id}
                                                      className={`px-3 py-1.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs ${hasMod
                                                        ? "bg-rose-50/70"
                                                        : ""
                                                        }`}
                                                    >
                                                      <div className="sm:col-span-5 font-medium text-slate-800">
                                                        <span className="font-mono text-[10px] text-slate-400 mr-1.5">
                                                          #{item.orden}
                                                        </span>
                                                        {item.platillo}
                                                      </div>
                                                      <div className="sm:col-span-7">
                                                        <input
                                                          type="text"
                                                          value={subVal}
                                                          onChange={(e) =>
                                                            updateDraft(c.id, {
                                                              sustituciones: {
                                                                ...(draft.sustituciones ??
                                                                  {}),
                                                                [item.id]:
                                                                  e.target
                                                                    .value,
                                                              },
                                                            })
                                                          }
                                                          placeholder="Ej. * sin castacan..."
                                                          className={`w-full rounded-lg border px-2.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-[#E11D48]/25 ${hasMod
                                                            ? "border-rose-300 bg-white text-rose-800 font-semibold"
                                                            : "border-slate-200 bg-slate-50 text-slate-800"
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
                                      }
                                    )}
                                  </div>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <div className="flex items-center gap-2">
                                  {(c.pdf_url || c.pdf_path) && (
                                    <button
                                      type="button"
                                      onClick={() => void onOpenPdf(c)}
                                      className="rounded-full border border-slate-200 bg-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <FileText className="h-3 w-3" />
                                      <span>Ver PDF</span>
                                    </button>
                                  )}
                                  {allowDelete && (
                                    <button
                                      type="button"
                                      onClick={() => void onDeleteComanda(c)}
                                      className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      <span>Eliminar</span>
                                    </button>
                                  )}
                                </div>

                                <button
                                  type="button"
                                  onClick={() => void handleSaveCard(c)}
                                  disabled={savingCards[c.id]}
                                  className={`rounded-full text-white px-5 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider transition-colors duration-300 disabled:opacity-60 cursor-pointer shadow-xs ${appliedCards[c.id] ? "bg-emerald-600" : "bg-[#11131A] hover:bg-slate-800"}`}
                                >
                                  {savingCards[c.id] ? "Guardando..." : appliedCards[c.id] ? "✓ Aplicado" : "Guardar"}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Modal: Pre-Briefing Ejecutivo Consolidado */}
      {fullAccess && showBriefingModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <style>{`@media print { @page { size: letter portrait; margin: 10mm; } }`}</style>
          <div ref={briefingRef} className="bg-white text-black rounded-2xl border border-[#E7E5DE] w-full max-w-4xl p-6 space-y-4 max-h-[92vh] overflow-y-auto print:max-w-none print:max-h-none print:overflow-visible print:border-0 print:rounded-none print:p-0 print:space-y-3">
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
                  onClick={async () => {
                    setPrintError("");
                    try {
                      if (!briefingRef.current) throw new Error("No se encontró el área de impresión.");
                      await Promise.all([
                        document.fonts?.ready ?? Promise.resolve(),
                        waitForPrintImages(briefingRef.current),
                      ]);
                      window.print();
                    } catch (error) {
                      setPrintError(error instanceof Error ? error.message : "No se pudo preparar la impresión.");
                    }
                  }}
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
              {printError && <p role="alert" className="text-sm text-red-700 print:hidden">{printError}</p>}
            </div>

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

      {/* Modal: Plantilla en Blanco Adaptativa */}
      {fullAccess && showBlank3Modal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white text-black rounded-2xl w-full max-w-6xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3 print:hidden">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  PLANTILLA EN BLANCO · ESTILO LE CHIQUE ({formattedShortDate})
                  {activeEventMenu && useEventMenu
                    ? ` · ${activeEventMenu.event_name}`
                    : ""}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  {blankPrintSpec.orientationLabel} · Continuidad directa con observaciones · Largo recortable
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {profile.role === "admin" && <button type="button" className="rounded-lg border px-3 py-1.5 text-xs" onClick={() => setShowTicketDesigner(true)}>⚙ Diseñar Comanda</button>}
                <button
                  type="button"
                  onClick={handlePrintBlankAdaptive}
                  disabled={printingTicket || !ticketLayout.loaded || Boolean(ticketLayout.error)}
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
              {ticketLayout.error && <p role="alert">No se pudo cargar el diseño oficial: {ticketLayout.error} <button type="button" onClick={() => void ticketLayout.refresh()}>Reintentar</button></p>}
              {printError && <p role="alert" className="text-sm text-red-700">{printError}</p>}
            </div>

            <div
              className="flex flex-wrap items-start justify-center p-2"
              style={{ gap: "0mm" }}
            >
              {Array.from(
                { length: blankPrintSpec.columnsCount },
                (_, idx) => idx + 1
              ).map((slot) => (
                <div
                  key={slot}
                  style={{ width: `${blankPrintSpec.ticketWidthMm}mm` }}
                  className={`h-auto border border-dashed border-zinc-900 rounded-none p-[1.6mm] flex flex-col justify-start bg-white ${slot > 1 ? "border-l-0" : ""}`}
                >
                  <div className={`${ticketLayout.config.innerBoxes ? "border-b border-zinc-900" : ""} pb-[1.1mm] mb-[0.9mm] font-mono space-y-0.5`}>
                    <div className="flex justify-between font-bold text-[6.9pt] text-zinc-900">
                      <span className="truncate">
                        {activeEventMenu && useEventMenu
                          ? activeEventMenu.event_name
                          : `Le Chique (${formattedShortDate})`}
                      </span>
                      <span>#{slot}</span>
                    </div>
                    <div className="flex justify-between items-baseline text-[10pt]">
                      <span className="font-extrabold">__________</span>
                      <span className="text-[7.9pt] font-bold">____</span>
                    </div>
                    <div
                      style={{
                        fontSize:
                          blankPrintSpec.ticketWidthMm < 52 ? "6.5pt" : "6.8pt",
                      }}
                      className="flex items-center justify-between gap-[1.1mm] text-zinc-900 whitespace-nowrap pt-[0.3mm]"
                    >
                      <span className="shrink-0 inline-flex items-center gap-[0.7mm]">
                        <span className="font-bold">PAX:</span>
                        <span
                          style={{
                            fontSize:
                              "12.5pt",
                          }}
                          className="inline-block border-[1pt] border-black px-[1.6mm] py-[0.4mm] rounded-[0.8mm] font-black leading-none text-black bg-white"
                        >
                          &nbsp;&nbsp;
                        </span>
                      </span>
                      <span className="flex-1 min-w-0 inline-flex items-baseline gap-[0.7mm]">
                        <span>MESERO:</span>
                        <span
                          className="inline-block min-w-0 flex-1 border-b-[0.6pt] border-zinc-600 px-[0.4mm]"
                        >
                          &nbsp;
                        </span>
                      </span>
                      <span className="shrink-0 inline-flex items-baseline gap-[0.5mm]">
                        <span>MESA:</span>
                        <span
                          style={{
                            width:
                              blankPrintSpec.ticketWidthMm < 52 ? "6mm" : "7mm",
                          }}
                          className="inline-block border-b-[0.6pt] border-zinc-600"
                        >
                          &nbsp;
                        </span>
                      </span>
                    </div>
                  </div>

                  <table
                    className="w-full border-collapse table-fixed"
                    style={{
                      fontSize: `${blankPrintSpec.fontSizePt}pt`,
                      lineHeight: blankPrintSpec.lineHeight,
                    }}
                  >
                    <thead>
                      <tr className="border-b border-zinc-900 font-mono uppercase text-[6.1pt]">
                        <th
                          style={{
                            paddingTop: `${blankPrintSpec.rowPadPx}px`,
                            paddingBottom: `${blankPrintSpec.rowPadPx}px`,
                          }}
                          className="px-[1.5px] text-left w-[44%]"
                        >
                          CURSO
                        </th>
                        <th
                          style={{
                            paddingTop: `${blankPrintSpec.rowPadPx}px`,
                            paddingBottom: `${blankPrintSpec.rowPadPx}px`,
                          }}
                          className="px-[1.5px] text-left w-[28%]"
                        >
                          CAMBIO
                        </th>
                        <th
                          style={{
                            paddingTop: `${blankPrintSpec.rowPadPx}px`,
                            paddingBottom: `${blankPrintSpec.rowPadPx}px`,
                          }}
                          className="px-[1px] text-center w-[14%] border-l border-zinc-900 text-[5.2pt]"
                        >
                          TRAB
                        </th>
                        <th
                          style={{
                            paddingTop: `${blankPrintSpec.rowPadPx}px`,
                            paddingBottom: `${blankPrintSpec.rowPadPx}px`,
                          }}
                          className="px-[1px] text-center w-[14%] border-l border-zinc-900 text-[5.2pt]"
                        >
                          SALE
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupedMenuSections.map(([sectionName, dishes]) => (
                        <FragmentBlock
                          key={sectionName}
                          sectionName={sectionName}
                          dishes={dishes}
                          spec={blankPrintSpec}
                        />
                      ))}
                    </tbody>
                  </table>

                  <div style={{ minHeight: `${blankPrintSpec.obsBoxHeightMm}mm` }} className={`${ticketLayout.config.innerBoxes ? "border-t border-zinc-900" : ""} pt-[1mm] mt-[0.8mm] font-mono`} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: IMPRIMIR COMANDAS DEL TURNO (ADAPTATIVO) */}
      {fullAccess && showTurno3Modal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-white text-black rounded-2xl w-full max-w-6xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black pb-3 print:hidden">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  COMANDAS DEL TURNO · {formattedShortDate}
                  {activeEventMenu && useEventMenu
                    ? ` · ${activeEventMenu.event_name}`
                    : ""}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  {effectiveComandas.length} comandas · {totalPaxSelected} PAX ·{" "}
                  {adaptivePrintSpec.orientationLabel} · Largo recortable
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {profile.role === "admin" && <button type="button" className="rounded-lg border px-3 py-1.5 text-xs" onClick={() => setShowTicketDesigner(true)}>⚙ Diseñar Comanda</button>}
                <button
                  type="button"
                  onClick={handlePrintTurnoAdaptive}
                  disabled={printingTicket || !ticketLayout.loaded || Boolean(ticketLayout.error)}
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
              {ticketLayout.error && <p role="alert">No se pudo cargar el diseño oficial: {ticketLayout.error} <button type="button" onClick={() => void ticketLayout.refresh()}>Reintentar</button></p>}
              {printError && <p role="alert" className="text-sm text-red-700">{printError}</p>}
            </div>

            {chunkTicketsByColumns(
              effectiveComandas,
              adaptivePrintSpec.columnsCount
            ).map((pageGroup, pageIdx, allGroups) => (
              <div
                key={pageIdx}
                style={{ gap: "0mm" }}
                className={`flex flex-wrap items-start justify-center p-2 ${
                  pageIdx < allGroups.length - 1
                    ? "border-b border-dashed border-neutral-300 pb-4"
                    : ""
                }`}
              >
                {pageGroup.map((c, cIdx) => {
                  const obsEnabled = ticketLayout.config.obsEnabled !== false;
                  const allergyPlacement = ticketLayout.config.obsAllergiesPlacement ?? "inside";
                  const celebKeyword =
                    obsEnabled && ticketLayout.config.obsIncludeCelebrations !== false
                      ? extractTicketCelebrationKeywords(c.celebraciones)
                      : "";
                  const cleanAllergiesList =
                    obsEnabled && ticketLayout.config.obsIncludeAllergies !== false
                      ? extractTicketCleanAllergies(c)
                      : [];
                  const insideAllergies = allergyPlacement === "inside" ? cleanAllergiesList : [];
                  const outsideAllergies = allergyPlacement === "outside" ? cleanAllergiesList : [];
                  const extraComandaInfo =
                    obsEnabled && ticketLayout.config.obsIncludeNotes === true
                      ? extractTicketCleanInfo(c)
                      : "";
                  const surname = formatTicketSurname(c.huesped, ticketLayout.config.showHonorific);
                  const rawWaiter =
                    c.mesero?.trim() ||
                    c.dessert_board?.server_name?.trim() ||
                    "";
                  const waiterName = /^_+$/.test(rawWaiter) ? "" : rawWaiter;
                  const paxClean = Math.max(1, Math.round(Number(c.pax) || 1));

                  return (
                    <div key={c.id} style={{ width: `${adaptivePrintSpec.ticketWidthMm}mm` }} className="flex flex-col"><div className={`h-auto border border-dashed border-zinc-900 rounded-none p-[1.6mm] flex flex-col justify-start bg-white ${cIdx > 0 ? "border-l-0" : ""}`}>
                      <div className={`${ticketLayout.config.innerBoxes ? "border-b border-zinc-900" : ""} pb-[1.1mm] mb-[0.9mm] font-mono space-y-0.5`}>
                        <div className="flex justify-between font-bold text-[6.9pt] text-zinc-900">
                          <span className="truncate">
                            {activeEventMenu && useEventMenu
                              ? `${activeEventMenu.event_name} (${formattedShortDate})`
                              : `Le Chique (${formattedShortDate})`}
                          </span>
                        </div>
                        <div className="flex justify-between items-baseline gap-1">
                          <span
                            style={{
                              fontSize: `${ticketLayout.config.headerFontPt}pt`,
                            }}
                            className="font-extrabold uppercase truncate leading-[1.08]"
                          >
                            {surname}
                          </span>
                          <span className="shrink-0 text-[7.9pt] font-bold whitespace-nowrap">
                            {formatTicketTime(c.hora, ticketLayout.config.timeFormat)}
                          </span>
                        </div>
                        <div
                          style={{
                            fontSize:
                              adaptivePrintSpec.ticketWidthMm < 52
                                ? "6.5pt"
                                : "6.8pt",
                          }}
                          className="flex items-center justify-between gap-[1.1mm] text-zinc-900 whitespace-nowrap pt-[0.3mm]"
                        >
                          <span className="shrink-0 inline-flex items-center gap-[0.7mm]">
                            <span className="font-bold">PAX:</span>
                            <span
                              style={{
                                fontSize:
                                  "12.5pt",
                              }}
                              className="inline-block border-[1pt] border-black px-[1.6mm] py-[0.4mm] rounded-[0.8mm] font-black leading-none text-black bg-white"
                            >
                              {paxClean}
                            </span>
                          </span>
                          <span className="flex-1 min-w-0 inline-flex items-baseline gap-[0.7mm]">
                            <span>MESERO:</span>
                            <span
                              className="inline-block min-w-0 flex-1 border-b-[0.6pt] border-zinc-600 px-[0.4mm] font-semibold whitespace-normal break-words"
                            >
                              {waiterName || "\u00A0"}
                            </span>
                          </span>
                          <span className="shrink-0 inline-flex items-baseline gap-[0.5mm]">
                            <span>MESA:</span>
                            <span
                              style={{
                                width:
                                  adaptivePrintSpec.ticketWidthMm < 52
                                    ? "6mm"
                                    : "7mm",
                              }}
                              className="inline-block border-b-[0.6pt] border-zinc-600"
                            >
                              &nbsp;
                            </span>
                          </span>
                        </div>
                      </div>

                      <table
                        className="w-full border-collapse table-fixed"
                        style={{
                          fontSize: `${adaptivePrintSpec.fontSizePt}pt`,
                          lineHeight: adaptivePrintSpec.lineHeight,
                        }}
                      >
                        <thead>
                          <tr className="border-b border-zinc-900 font-mono uppercase text-[6.1pt]">
                            <th
                              style={{
                                paddingTop: `${adaptivePrintSpec.rowPadPx}px`,
                                paddingBottom: `${adaptivePrintSpec.rowPadPx}px`,
                              }}
                              className="px-[1.5px] text-left w-[44%]"
                            >
                              CURSO
                            </th>
                            <th
                              style={{
                                paddingTop: `${adaptivePrintSpec.rowPadPx}px`,
                                paddingBottom: `${adaptivePrintSpec.rowPadPx}px`,
                              }}
                              className="px-[1.5px] text-left w-[28%]"
                            >
                              CAMBIO
                            </th>
                            <th
                              style={{
                                paddingTop: `${adaptivePrintSpec.rowPadPx}px`,
                                paddingBottom: `${adaptivePrintSpec.rowPadPx}px`,
                              }}
                              className="px-[1px] text-center w-[14%] border-l border-zinc-900 text-[5.2pt]"
                            >
                              TRAB
                            </th>
                            <th
                              style={{
                                paddingTop: `${adaptivePrintSpec.rowPadPx}px`,
                                paddingBottom: `${adaptivePrintSpec.rowPadPx}px`,
                              }}
                              className="px-[1px] text-center w-[14%] border-l border-zinc-900 text-[5.2pt]"
                            >
                              SALE
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupedMenuSections.map(([sectionName, dishes]) => (
                            <FragmentBlock
                              key={sectionName}
                              sectionName={sectionName}
                              dishes={dishes}
                              spec={adaptivePrintSpec}
                              comanda={c}
                              getDishChangeLabel={getDishChangeLabel}
                            />
                          ))}
                        </tbody>
                      </table>

                      <div style={{ minHeight: `${adaptivePrintSpec.obsBoxHeightMm}mm` }} className={`${ticketLayout.config.innerBoxes ? "border-t border-zinc-900" : ""} pt-[1mm] mt-[0.8mm] font-mono space-y-[0.7mm]`}>
                        {obsEnabled && ticketLayout.config.obsTitle?.trim() ? (
                          <p className="font-bold text-[6.8pt] uppercase">
                            {ticketLayout.config.obsTitle.trim()}
                          </p>
                        ) : null}
                        {celebKeyword ? (
                          <p className="font-bold text-[7.7pt] leading-[1.18] break-words">
                            {celebKeyword}
                          </p>
                        ) : null}
                        {insideAllergies.length > 0 ? (
                          <p className="font-extrabold text-[7.6pt] leading-[1.18] uppercase break-words">
                            {insideAllergies.map((a) => (a.startsWith("*") ? a : `* ${a}`)).join(" / ")}
                          </p>
                        ) : null}
                        {extraComandaInfo ? (
                          <p className="font-semibold text-[7.3pt] leading-[1.18] break-words">
                            {extraComandaInfo}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {outsideAllergies.length > 0 && (
                      <div className="pt-[1.6mm] px-[1.8mm] font-mono font-extrabold text-[7.6pt] leading-[1.2] uppercase text-black break-words">
                        {outsideAllergies.map((a) => (a.startsWith("*") ? a : `* ${a}`)).join(" / ")}
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}
      {profile.role === "admin" && showTicketDesigner && (
        <div className="fixed inset-0 z-[60] overflow-auto bg-black/70 p-4">
          <TicketDesignerStudio profile={profile} comandas={effectiveComandas} groupedSections={groupedMenuSections}
            getDishChangeLabel={getDishChangeLabel} getObservationsText={buildTicketObservations}
            onClose={() => { setShowTicketDesigner(false); void ticketLayout.refresh(); }} />
        </div>
      )}
    </div>
  );
}

function FragmentBlock({
  sectionName,
  dishes,
  spec,
  comanda,
  getDishChangeLabel,
}: {
  sectionName: string;
  dishes: MenuItem[];
  spec: AdaptivePrintSpec;
  comanda?: ShiftComanda;
  getDishChangeLabel?: (c: ShiftComanda, d: MenuItem) => string | null;
}) {
  const secPadPx = Math.max(1.6, Number((spec.rowPadPx - 0.1).toFixed(1)));
  return (
    <>
      <tr>
        <td
          colSpan={2}
          style={{
            fontSize: `${spec.secFontSizePt}pt`,
            paddingTop: `${secPadPx}px`,
            paddingBottom: `${secPadPx}px`,
          }}
          className="px-[1.8px] bg-zinc-900 text-white border-b border-black font-mono font-bold uppercase tracking-[0.04em] text-center"
        >
          {sectionName}
        </td>
        <td className="border-l border-zinc-900" />
        <td className="border-l border-zinc-900" />
      </tr>
      {dishes.map((dish) => {
        const changeLabel =
          comanda && getDishChangeLabel
            ? getDishChangeLabel(comanda, dish)
            : null;
        return (
          <tr
            key={dish.id}
            className={`${
              changeLabel ? "bg-zinc-100" : ""
            }`}
          >
            <td
              colSpan={2}
              style={{
                paddingTop: `${spec.rowPadPx}px`,
                paddingBottom: `${spec.rowPadPx}px`,
              }}
              className="px-[1.8px] border-b border-zinc-300 align-top"
            >
              <div
                className={`text-left ${
                  spec.layout?.wrapDishNames === false
                    ? "truncate"
                    : "break-words"
                }`}
              >
                {dish.platillo}
              </div>
              {changeLabel ? (
                <div className="mt-[0.45mm] text-right font-bold leading-[1.12] break-words">
                  {changeLabel.startsWith("*")
                    ? changeLabel
                    : `* ${changeLabel}`}
                </div>
              ) : null}
            </td>
            <td
              style={{
                paddingTop: `${spec.rowPadPx}px`,
                paddingBottom: `${spec.rowPadPx}px`,
              }}
              className="px-[1px] text-center border-l border-zinc-400 whitespace-nowrap align-middle"
            >
              {spec.layout?.checkColumnStyle === "boxes" && <span className="inline-block h-[2.8mm] w-[2.8mm] border border-black" />}
            </td>
            <td
              style={{
                paddingTop: `${spec.rowPadPx}px`,
                paddingBottom: `${spec.rowPadPx}px`,
              }}
              className="px-[1px] text-center border-l border-zinc-400 whitespace-nowrap align-middle"
            >
              {spec.layout?.checkColumnStyle === "boxes" && <span className="inline-block h-[2.8mm] w-[2.8mm] border border-black" />}
            </td>
          </tr>
        );
      })}
    </>
  );
}