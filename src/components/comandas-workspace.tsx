"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  DollarSign,
  FileUp,
  LogOut,
  Plus,
  Printer,
  Shield,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { EditorialFooter } from "@/components/editorial-footer";
import {
  resolveDishChangesForReservation,
  sanitizeAllergyList,
  sanitizeAllergyText,
  withAsteriskPrefix,
} from "@/lib/allergyResolver";
import { AssistantDrawer } from "@/components/ops/assistant-drawer";
import { CapturaCierreView } from "@/components/ops/captura-cierre-view";
import { ComandasDiaView } from "@/components/ops/comandas-dia-view";
import { DashboardHistoricoView } from "@/components/ops/dashboard-historico-view";
import { MenuAlergiasView } from "@/components/ops/menu-alergias-view";
import { MobileServiceView } from "@/components/ops/mobile-service-view";
import { ReporteCajaView } from "@/components/ops/reporte-caja-view";
import { getSupabaseClient } from "@/lib/supabase";
import {
  canDeleteComanda,
  hasFullComandasAccess,
  isRestrictedPaxRole,
  TURNO_LABELS,
} from "@/lib/roles";
import {
  TURNOS,
  type AllergyTemplate,
  type EventMenu,
  type EventMenuItem,
  type GuestProfile,
  type MenuItem,
  type OpsSection,
  type PresenceUser,
  type ShiftComanda,
  type Turno,
  type UserProfile,
} from "@/types/ops";

interface ComandasWorkspaceProps {
  profile: UserProfile;
  initialDate: string;
  initialComandas: ShiftComanda[];
  initialUpcomingComandas?: ShiftComanda[];
  initialAuditLogs?: unknown[];
  initialMenuItems?: MenuItem[];
  initialAllergies?: AllergyTemplate[];
  schemaWarning?: string | null;
}

const SECTION_LABELS: Record<OpsSection, string> = {
  comandas: "Comandas del Día",
  caja: "Reporte de Caja",
  cierre: "Captura de Cierre",
  historico: "Dashboard Histórico",
  menu: "Menú y Alergias",
};

function formatSpanishDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const formatted = d.toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function addDays(isoDate: string, delta: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function ComandasWorkspace({
  profile,
  initialDate,
  initialComandas,
  initialUpcomingComandas = [],
  initialMenuItems = [],
  initialAllergies = [],
  schemaWarning,
}: ComandasWorkspaceProps) {
  const router = useRouter();
  const supabase = useMemo(() => getSupabaseClient(), []);

  const restrictedPax = isRestrictedPaxRole(profile.role);
  const fullAccess = hasFullComandasAccess(profile.role);
  const allowDelete = canDeleteComanda(profile.role);

  const [activeSection, setActiveSection] = useState<OpsSection>("comandas");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [fecha, setFecha] = useState(initialDate);
  const [turno, setTurno] = useState<Turno | "todos">("todos");

  // Inspector & Topbar Menus
  const [selectedComandaId, setSelectedComandaId] = useState<string | null>(
    null
  );
  const [showPrintMenu, setShowPrintMenu] = useState(false);
  const [printActionTrigger, setPrintActionTrigger] = useState<{
    type: "turno3" | "blank3" | "briefing";
    nonce: number;
  } | null>(null);

  const [comandas, setComandas] = useState<ShiftComanda[]>(initialComandas);
  const [upcomingComandas, setUpcomingComandas] = useState<ShiftComanda[]>(
    initialUpcomingComandas
  );
  const [menuItems, setMenuItems] = useState<MenuItem[]>(initialMenuItems);
  const [allergyTemplates, setAllergyTemplates] =
    useState<AllergyTemplate[]>(initialAllergies);
  const [activeEventMenu, setActiveEventMenu] = useState<EventMenu | null>(
    null
  );
  const [eventMenuItems, setEventMenuItems] = useState<MenuItem[]>([]);
  const [useEventMenu, setUseEventMenu] = useState(true);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [feedback, setFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(schemaWarning ? { type: "error", message: schemaWarning } : null);

  // Modales
  const [showNewModal, setShowNewModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Nueva comanda manual
  const [newTurno, setNewTurno] = useState<Turno>("cena");
  const [newFolio, setNewFolio] = useState("");
  const [newMesa, setNewMesa] = useState("");
  const [newHora, setNewHora] = useState("20:00");
  const [newCategoria, setNewCategoria] = useState("HUÉSPED XCARET");
  const [newHuesped, setNewHuesped] = useState("");
  const [newPax, setNewPax] = useState(2);
  const [newNotas, setNewNotas] = useState("");

  // Carga PDF
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfStoragePath, setPdfStoragePath] = useState<string | null>(null);
  const [pdfParsing, setPdfParsing] = useState(false);
  const [pdfParsePreview, setPdfParsePreview] = useState<string | null>(null);
  const [pdfServiceDate, setPdfServiceDate] = useState<string | null>(null);
  const [pdfPaxWarning, setPdfPaxWarning] = useState<string | null>(null);
  const [pdfDetectedList, setPdfDetectedList] = useState<
    Array<{
      folio: string;
      hora: string;
      mesa: string;
      huesped: string;
      pax: number;
      pax_review_flag?: boolean;
      categoria: string;
      room_number: string;
      allergies: string;
      celebrations: string;
      notas: string;
      menu_changes: Array<{
        sort_order: number;
        original_dish: string;
        replacement_dish: string;
      }>;
      guest_profiles?: GuestProfile[];
    }>
  >([]);
  const [pdfTurno, setPdfTurno] = useState<Turno>("cena");
  const [pdfMesa, setPdfMesa] = useState("PDF");
  const [pdfHuesped, setPdfHuesped] = useState("");
  const [pdfPax, setPdfPax] = useState(2);
  const [pdfNotas, setPdfNotas] = useState("");

  const notify = useCallback((type: "info" | "error", message: string) => {
    setFeedback({ type, message });
  }, []);

  const recordAudit = useCallback(
    async (
      action: string,
      entityId: string | null,
      details: Record<string, unknown>
    ) => {
      if (!fullAccess) return;
      await supabase.from("audit_logs").insert({
        actor_id: profile.id,
        actor_email: profile.email,
        actor_role: profile.role,
        action,
        entity: "shift_comandas",
        entity_id: entityId,
        details,
      });
    },
    [fullAccess, profile.email, profile.id, profile.role, supabase]
  );

  const fetchComandas = useCallback(
    async (targetFecha: string, targetTurno: Turno | "todos") => {
      const safeFecha =
        restrictedPax && targetFecha < initialDate ? initialDate : targetFecha;

      let query = supabase
        .from("shift_comandas")
        .select("*")
        .eq("fecha", safeFecha)
        .order("created_at", { ascending: false });

      if (targetTurno !== "todos") {
        query = query.eq("turno", targetTurno);
      }

      const { data, error } = await query;
      if (error) {
        setFeedback({ type: "error", message: error.message });
        return;
      }
      setComandas((data as ShiftComanda[]) ?? []);
      setFeedback((prev) => (prev?.type === "error" ? null : prev));

      if (restrictedPax) {
        const { data: futureData } = await supabase
          .from("shift_comandas")
          .select("*")
          .gte("fecha", initialDate)
          .order("fecha", { ascending: true });
        if (futureData) {
          setUpcomingComandas(futureData as ShiftComanda[]);
        }
      }
    },
    [initialDate, restrictedPax, supabase]
  );

  const reloadMenuAndAllergies = useCallback(async () => {
    if (!fullAccess) return;
    const [mRes, aRes] = await Promise.all([
      supabase
        .from("menu_items")
        .select("*")
        .order("orden", { ascending: true }),
      supabase.from("allergy_templates").select("*"),
    ]);
    if (mRes.data) setMenuItems(mRes.data as MenuItem[]);
    if (aRes.data) setAllergyTemplates(aRes.data as AllergyTemplate[]);
  }, [fullAccess, supabase]);

  const reloadEventMenuForDate = useCallback(
    async (targetFecha: string) => {
      const { data: ev } = await supabase
        .from("event_menus")
        .select("*")
        .eq("event_date", targetFecha)
        .eq("active", true)
        .maybeSingle();

      if (!ev) {
        setActiveEventMenu(null);
        setEventMenuItems([]);
        return;
      }

      const evTyped = ev as EventMenu;
      setActiveEventMenu(evTyped);
      const { data: items } = await supabase
        .from("event_menu_items")
        .select("*")
        .eq("event_menu_id", evTyped.id)
        .order("orden", { ascending: true });

      const mapped: MenuItem[] = ((items as EventMenuItem[]) ?? []).map(
        (it) => ({
          id: it.id,
          orden: Number(it.orden) || 1,
          seccion: `${it.seccion}${it.firma ? ` · ${it.firma}` : ""}`,
          platillo: it.platillo,
          alergenos: it.alergenos ?? null,
          descripcion: null,
          activo: true,
        })
      );
      setEventMenuItems(mapped);
    },
    [supabase]
  );

  useEffect(() => {
    let active = true;
    async function run() {
      const { data: ev } = await supabase
        .from("event_menus")
        .select("*")
        .eq("event_date", fecha)
        .eq("active", true)
        .maybeSingle();

      if (!active) return;
      if (!ev) {
        setActiveEventMenu(null);
        setEventMenuItems([]);
        return;
      }

      const evTyped = ev as EventMenu;
      setActiveEventMenu(evTyped);
      const { data: items } = await supabase
        .from("event_menu_items")
        .select("*")
        .eq("event_menu_id", evTyped.id)
        .order("orden", { ascending: true });

      if (!active) return;
      const mapped: MenuItem[] = ((items as EventMenuItem[]) ?? []).map(
        (it) => ({
          id: it.id,
          orden: Number(it.orden) || 1,
          seccion: `${it.seccion}${it.firma ? ` · ${it.firma}` : ""}`,
          platillo: it.platillo,
          alergenos: it.alergenos ?? null,
          descripcion: null,
          activo: true,
        })
      );
      setEventMenuItems(mapped);
    }
    void run();
    return () => {
      active = false;
    };
  }, [fecha, supabase]);

  const effectiveMenuItems = useMemo(
    () =>
      activeEventMenu && useEventMenu && eventMenuItems.length > 0
        ? eventMenuItems
        : menuItems,
    [activeEventMenu, eventMenuItems, menuItems, useEventMenu]
  );

  function handleFechaChange(nextFecha: string) {
    const safeFecha =
      restrictedPax && nextFecha < initialDate ? initialDate : nextFecha;
    setFecha(safeFecha);
    setSelectedComandaId(null);
    void fetchComandas(safeFecha, turno);
  }

  function handleTurnoChange(nextTurno: Turno | "todos") {
    setTurno(nextTurno);
    setSelectedComandaId(null);
    void fetchComandas(fecha, nextTurno);
  }

  useEffect(() => {
    const presenceChannel = supabase.channel("lechique-ops:comandas-presence", {
      config: { presence: { key: profile.id } },
    });

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        const state = presenceChannel.presenceState<PresenceUser>();
        const flat: PresenceUser[] = [];
        for (const entries of Object.values(state)) {
          if (entries.length > 0) flat.push(entries[0]);
        }
        setPresenceUsers(flat);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await presenceChannel.track({
            user_id: profile.id,
            email: profile.email,
            nombre: profile.nombre,
            role: profile.role,
            online_at: new Date().toISOString(),
            current_filter: `${SECTION_LABELS[activeSection]} · ${fecha}`,
          });
        }
      });

    const dbChannel = supabase
      .channel("lechique-ops:shift-comandas-db")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shift_comandas" },
        () => {
          void fetchComandas(fecha, turno);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(presenceChannel);
      void supabase.removeChannel(dbChannel);
    };
  }, [
    activeSection,
    fecha,
    turno,
    profile.email,
    profile.id,
    profile.nombre,
    profile.role,
    supabase,
    fetchComandas,
  ]);

  async function resilientInsertComandas(
    rows: Array<Record<string, unknown>>
  ): Promise<{ count: number; error: string | null }> {
    let workingRows = rows.map((r) => ({ ...r }));

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { data, error } = await supabase
        .from("shift_comandas")
        .insert(workingRows)
        .select("id");

      if (!error) {
        return { count: data?.length ?? workingRows.length, error: null };
      }

      // Si falta alguna columna opcional en Supabase, eliminar solo esa columna y reintentar
      const colMatch =
        error.message.match(/column "([^"]+)" of relation/i) ||
        error.message.match(/Could not find the '([^']+)' column/i);

      if (colMatch?.[1]) {
        const missingCol = colMatch[1];
        workingRows = workingRows.map((r) => {
          const copy = { ...r };
          delete copy[missingCol];
          return copy;
        });
        continue;
      }

      return { count: 0, error: error.message };
    }

    return { count: 0, error: "No se pudo insertar en shift_comandas." };
  }

  async function resilientUpdateComanda(
    id: string,
    patch: Record<string, unknown>
  ): Promise<{ error: string | null }> {
    const workingPatch: Record<string, unknown> = { ...patch };

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { error } = await supabase
        .from("shift_comandas")
        .update(workingPatch)
        .eq("id", id);

      if (!error) return { error: null };

      const colMatch =
        error.message.match(/column "([^"]+)" of relation/i) ||
        error.message.match(/Could not find the '([^']+)' column/i);

      if (colMatch?.[1]) {
        delete workingPatch[colMatch[1]];
        continue;
      }

      return { error: error.message };
    }

    return { error: "No se pudo actualizar en shift_comandas." };
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  async function handleCreateComanda(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fullAccess) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      const folioValue =
        newFolio.trim() ||
        `LC-${fecha.replaceAll("-", "").slice(2)}-${Math.floor(
          100 + Math.random() * 900
        )}`;

      const { count, error } = await resilientInsertComandas([
        {
          fecha,
          turno: newTurno,
          folio: folioValue,
          mesa: newMesa.trim(),
          hora: newHora.trim() || "20:00",
          categoria: newCategoria,
          huesped: newHuesped.trim(),
          pax: Number(newPax) || 1,
          estado: "pendiente",
          origen: "manual",
          notas: newNotas.trim() || null,
          created_by: profile.id,
          updated_by: profile.id,
        },
      ]);

      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      await recordAudit("shift_comanda.created", null, {
        folio: folioValue,
        mesa: newMesa.trim(),
        count,
      });

      setShowNewModal(false);
      setNewFolio("");
      setNewMesa("");
      setNewHuesped("");
      setNewPax(2);
      setNewNotas("");
      await fetchComandas(fecha, turno);
      setFeedback({ type: "info", message: `Comanda ${folioValue} agregada.` });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateComanda(
    id: string,
    patch: Partial<ShiftComanda>,
    auditAction = "shift_comanda.updated"
  ) {
    if (!fullAccess) return;
    const dbPatch: Record<string, unknown> = {
      ...patch,
      updated_by: profile.id,
      updated_at: new Date().toISOString(),
    };
    delete dbPatch.alergias_limpias;

    const { error } = await resilientUpdateComanda(id, dbPatch);

    if (error) {
      setFeedback({ type: "error", message: error });
      return;
    }

    setComandas((prev) =>
      prev.map((c) => (c.id === id ? { ...c, ...patch } : c))
    );
    await recordAudit(auditAction, id, dbPatch);
    await fetchComandas(fecha, turno);
    setFeedback({ type: "info", message: "Comanda actualizada." });
  }

  async function handleDeleteComanda(comanda: ShiftComanda) {
    if (!allowDelete) return;
    const { error } = await supabase
      .from("shift_comandas")
      .delete()
      .eq("id", comanda.id);

    if (error) {
      setFeedback({ type: "error", message: error.message });
      return;
    }

    if (selectedComandaId === comanda.id) setSelectedComandaId(null);
    await recordAudit("shift_comanda.deleted", comanda.id, {
      folio: comanda.folio,
    });
    await fetchComandas(fecha, turno);
  }

  async function handleClearAll() {
    if (!allowDelete || comandas.length === 0) return;
    const { error } = await supabase
      .from("shift_comandas")
      .delete()
      .eq("fecha", fecha);

    if (error) {
      setFeedback({ type: "error", message: error.message });
      return;
    }

    setSelectedComandaId(null);
    await recordAudit("shift_comanda.cleared_day", null, {
      fecha,
      count: comandas.length,
    });
    await fetchComandas(fecha, turno);
    setFeedback({
      type: "info",
      message: `Se limpiaron las comandas de ${fecha}.`,
    });
  }

  function buildResolverTemplatesPayload() {
    return allergyTemplates
      .filter((a) => a.activo)
      .map((a) => {
        const changesMap: Record<string, string> = {};
        for (const [dishId, rep] of Object.entries(
          a.sustituciones_por_tiempo ?? {}
        )) {
          if (typeof rep !== "string" || !rep.trim()) continue;
          const dish = effectiveMenuItems.find((m) => m.id === dishId);
          if (dish) changesMap[dish.platillo] = rep.trim();
        }
        return {
          keyword: a.keyword,
          alergia_limpia: a.alergia_limpia,
          sustitucion_sugerida: a.sustitucion_sugerida,
          changes_map: changesMap,
        };
      });
  }

  function mapMenuChangesToSustituciones(
    menuChanges: Array<{
      sort_order?: number;
      original_dish: string;
      replacement_dish: string;
    }>
  ): Record<string, string> {
    const subs: Record<string, string> = {};
    for (const ch of menuChanges) {
      const matched = effectiveMenuItems.find(
        (m) =>
          m.platillo.trim().toLowerCase() ===
            ch.original_dish.trim().toLowerCase() ||
          Number(m.orden) === Number(ch.sort_order)
      );
      if (matched && ch.replacement_dish?.trim()) {
        subs[matched.id] = ch.replacement_dish.trim();
      }
    }
    return subs;
  }

  async function handleResolveOneWithAI(
    comanda: ShiftComanda,
    allergiesText: string
  ): Promise<{
    sustituciones: Record<string, string>;
    guest_profiles: GuestProfile[];
    cambios_aplicados: number;
  } | null> {
    const clean = allergiesText.trim();
    if (!clean) return null;

    const res = await fetch("/api/ai/resolve-menu-changes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reservations: [
          {
            id: comanda.id,
            guest_name: comanda.huesped,
            pax: comanda.pax,
            table_number: comanda.mesa,
            allergies: clean,
          },
        ],
        allergyTemplates: buildResolverTemplatesPayload(),
        menuItems: effectiveMenuItems,
      }),
    });

    if (!res.ok) return null;
    const json = (await res.json()) as {
      resolved?: Array<{
        id?: string;
        guest_profiles: GuestProfile[];
        menu_changes: Array<{
          sort_order: number;
          original_dish: string;
          replacement_dish: string;
        }>;
      }>;
    };

    const item = json.resolved?.[0];
    if (!item) return null;

    const subs = mapMenuChangesToSustituciones(item.menu_changes ?? []);
    const appliedCount = Math.max(
      Object.keys(subs).length,
      (item.guest_profiles ?? []).reduce(
        (acc, gp) => acc + (gp.changes?.length ?? 0),
        0
      )
    );

    return {
      sustituciones: subs,
      guest_profiles: item.guest_profiles ?? [],
      cambios_aplicados: appliedCount,
    };
  }

  async function handleRecalculateAllergies() {
    if (!fullAccess || comandas.length === 0) return;

    const candidates = comandas
      .map((c) => {
        const fromArr = sanitizeAllergyList(c.alergias_limpias).join(", ");
        const fromGps = (c.guest_profiles ?? [])
          .map((g) => sanitizeAllergyText(g.allergy))
          .filter(Boolean)
          .join(", ");
        const rawExtra = c as typeof c & {
          alergias?: string | null;
          allergies?: string | null;
        };
        const rawDirect = sanitizeAllergyText(
          rawExtra.alergias || rawExtra.allergies
        );
        const allergiesText = rawDirect || fromArr || fromGps;
        return { comanda: c, allergiesText: allergiesText.trim() };
      })
      .filter((item) => item.allergiesText.length > 0);

    if (candidates.length === 0) {
      setFeedback({
        type: "info",
        message:
          "No se detectaron mesas con alergias o preferencias para resolver.",
      });
      return;
    }

    const res = await fetch("/api/ai/resolve-menu-changes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reservations: candidates.map(({ comanda, allergiesText }) => ({
          id: comanda.id,
          guest_name: comanda.huesped,
          pax: comanda.pax,
          table_number: comanda.mesa,
          allergies: allergiesText,
        })),
        allergyTemplates: buildResolverTemplatesPayload(),
        menuItems: effectiveMenuItems,
      }),
    });

    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: string;
      };
      setFeedback({
        type: "error",
        message:
          errJson.error ?? "No se pudo resolver las alergias con Gemini IA.",
      });
      return;
    }

    const json = (await res.json()) as {
      resolved?: Array<{
        id?: string;
        guest_name: string;
        allergies: string;
        guest_profiles: GuestProfile[];
        menu_changes: Array<{
          sort_order: number;
          original_dish: string;
          replacement_dish: string;
        }>;
      }>;
    };

    let updatedCount = 0;
    for (const item of json.resolved ?? []) {
      const target = candidates.find(
        (c) =>
          (item.id && c.comanda.id === item.id) ||
          c.comanda.huesped.toLowerCase() === item.guest_name.toLowerCase()
      )?.comanda;
      if (!target) continue;

      const resolvedLocal = resolveDishChangesForReservation(
        {
          alergias: item.allergies,
          guest_profiles: item.guest_profiles ?? target.guest_profiles ?? [],
          sustituciones: target.sustituciones ?? {},
        },
        allergyTemplates,
        effectiveMenuItems
      );
      const nextSubs: Record<string, string> = {
        ...resolvedLocal.byDishId,
        ...mapMenuChangesToSustituciones(item.menu_changes ?? []),
      };
      const dishNameMap: Record<string, string> = {
        ...resolvedLocal.byDishName,
      };
      for (const ch of item.menu_changes ?? []) {
        if (ch.original_dish && ch.replacement_dish) {
          dishNameMap[ch.original_dish] = withAsteriskPrefix(
            ch.replacement_dish
          );
        }
      }

      const gps = item.guest_profiles ?? [];
      const labels =
        gps.map((gp) => gp.allergy).filter(Boolean).length > 0
          ? gps.map((gp) => gp.allergy).filter(Boolean)
          : resolvedLocal.matchedTemplates;
      const appliedCount = Math.max(
        Object.keys(nextSubs).length,
        Object.keys(dishNameMap).length,
        gps.reduce((sum, gp) => sum + (gp.changes?.length ?? 0), 0)
      );

      if (appliedCount > 0 || gps.length > 0) {
        updatedCount += 1;
        const cleanAllergiesStr = labels.join(", ");
        await resilientUpdateComanda(target.id, {
          alergias: cleanAllergiesStr || null,
          allergies: cleanAllergiesStr || null,
          guest_profiles: gps.length > 0 ? gps : target.guest_profiles ?? [],
          cambios_aplicados: appliedCount,
          sustituciones: nextSubs,
          menu_changes: dishNameMap,
          cambios_menu: dishNameMap,
          updated_by: profile.id,
        });
      }
    }

    await fetchComandas(fecha, turno);
    setFeedback({
      type: "info",
      message: `Motor IA resolvió sustituciones en ${updatedCount} mesas con alergias.`,
    });
  }

  function resetPdfModalState() {
    setPdfFile(null);
    setPdfStoragePath(null);
    setPdfParsing(false);
    setPdfParsePreview(null);
    setPdfServiceDate(null);
    setPdfPaxWarning(null);
    setPdfDetectedList([]);
    setPdfMesa("PDF");
    setPdfHuesped("");
    setPdfPax(2);
    setPdfNotas("");
  }

  async function handlePdfFileSelected(file: File | null) {
    setPdfFile(file);
    setPdfStoragePath(null);
    setPdfParsePreview(null);
    setPdfServiceDate(null);
    setPdfPaxWarning(null);
    setPdfDetectedList([]);

    if (!file || !fullAccess) return;

    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setFeedback({
        type: "error",
        message: "Solo se permiten archivos PDF (.pdf).",
      });
      return;
    }

    setPdfParsing(true);
    setFeedback(null);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const storagePath = `${fecha}/${Date.now()}_${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from("comandas-pdfs")
        .upload(storagePath, file, {
          contentType: "application/pdf",
          upsert: false,
        });

      if (uploadError) {
        setFeedback({
          type: "error",
          message: `Error al subir PDF a Storage: ${uploadError.message}`,
        });
        return;
      }

      setPdfStoragePath(storagePath);

      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const pdfBase64 = btoa(binary);

      const geminiRes = await fetch("/api/ai/parse-opentable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdfBase64,
          allergyTemplates: buildResolverTemplatesPayload(),
          menuItems: effectiveMenuItems,
        }),
      });

      const geminiJson = (await geminiRes.json()) as {
        error?: string;
        service_date?: string;
        service_summary?: string;
        pax_mismatch_warning?: string | null;
        reservations?: Array<{
          folio?: string;
          reservation_time: string;
          guest_name: string;
          pax: number;
          pax_review_flag?: boolean;
          table_number?: string;
          category?: string;
          room_number?: string;
          allergies?: string;
          celebrations?: string;
          notes?: string;
          menu_changes?: Array<{
            sort_order: number;
            original_dish: string;
            replacement_dish: string;
          }>;
          guest_profiles?: GuestProfile[];
        }>;
      };

      if (!geminiRes.ok) {
        setFeedback({
          type: "error",
          message:
            geminiJson.error ??
            "No se pudo analizar el PDF con Gemini IA. Inténtalo de nuevo.",
        });
        return;
      }

      const reservations = geminiJson.reservations ?? [];
      const mapped = reservations.map((r, idx) => ({
        folio: r.folio || `OT-${String(idx + 1).padStart(2, "0")}`,
        hora: r.reservation_time || "20:00",
        mesa: (r.table_number ?? "").trim() || "S/M",
        huesped: r.guest_name,
        pax: Number(r.pax) || 2,
        pax_review_flag: Boolean(r.pax_review_flag),
        categoria:
          r.category === "PREFERENTE" ? "PREFERENTE" : "HUÉSPED XCARET",
        room_number: r.room_number || "",
        allergies: (r.allergies ?? "").trim(),
        celebrations: (r.celebrations ?? "").trim(),
        notas: [
          r.celebrations ? `Celebración: ${r.celebrations}` : "",
          r.allergies ? `Alergias: ${r.allergies}` : "",
          r.room_number ? `Hab: ${r.room_number}` : "",
          r.notes || "",
        ]
          .filter(Boolean)
          .join(" · "),
        menu_changes: r.menu_changes ?? [],
        guest_profiles: r.guest_profiles ?? [],
      }));

      const detectedDate =
        geminiJson.service_date &&
        /^\d{4}-\d{2}-\d{2}$/.test(geminiJson.service_date.trim())
          ? geminiJson.service_date.trim()
          : null;
      setPdfServiceDate(detectedDate);
      setPdfPaxWarning(geminiJson.pax_mismatch_warning ?? null);

      setPdfDetectedList(mapped);
      setPdfParsePreview(
        geminiJson.service_summary ||
          `${mapped.length} reservaciones detectadas por Gemini IA.`
      );
      if (mapped[0]) {
        setPdfMesa(mapped[0].mesa);
        setPdfHuesped(mapped[0].huesped);
        setPdfPax(mapped[0].pax);
        setPdfNotas(mapped[0].notas);
      }
    } finally {
      setPdfParsing(false);
    }
  }

  async function handleImportAllDetected() {
    if (!fullAccess || !pdfFile || pdfDetectedList.length === 0) return;

    const targetDate =
      pdfServiceDate && /^\d{4}-\d{2}-\d{2}$/.test(pdfServiceDate)
        ? pdfServiceDate
        : fecha;

    setSubmitting(true);
    setFeedback(null);
    try {
      const { data: existingPdfRows, error: checkErr } = await supabase
        .from("shift_comandas")
        .select("id")
        .eq("fecha", targetDate)
        .eq("turno", pdfTurno)
        .or("origen.eq.pdf_import,folio.ilike.OT-%");

      if (!checkErr && (existingPdfRows?.length ?? 0) > 0) {
        const confirmed = window.confirm(
          `El PDF corresponde al ${formatSpanishDate(targetDate)} y ya tiene ${existingPdfRows?.length ?? 0} reserva(s) cargadas. ¿Deseas reemplazar las de ese día?`
        );
        if (!confirmed) {
          return;
        }
        const idsToDelete = (existingPdfRows ?? []).map((r) => r.id);
        if (idsToDelete.length > 0) {
          const { error: delErr } = await supabase
            .from("shift_comandas")
            .delete()
            .in("id", idsToDelete);
          if (delErr) {
            setFeedback({
              type: "error",
              message: `No se pudieron reemplazar las reservas previas: ${delErr.message}`,
            });
            return;
          }
        }
      }

      const baseCode = targetDate.replaceAll("-", "").slice(2);
      const rowsToInsert = pdfDetectedList.map((item, idx) => {
        const resolvedLocal = resolveDishChangesForReservation(
          {
            alergias: item.allergies || null,
            guest_profiles: item.guest_profiles ?? [],
          },
          allergyTemplates,
          effectiveMenuItems
        );
        const subs: Record<string, string> = { ...resolvedLocal.byDishId };
        const dishNameMap: Record<string, string> = {
          ...resolvedLocal.byDishName,
        };
        for (const ch of item.menu_changes ?? []) {
          const val = withAsteriskPrefix(ch.replacement_dish);
          if (ch.original_dish && val) {
            dishNameMap[ch.original_dish] = val;
          }
          const matched = effectiveMenuItems.find(
            (m) =>
              m.platillo.toLowerCase() === ch.original_dish.toLowerCase() ||
              Number(m.orden) === Number(ch.sort_order)
          );
          if (matched && val) subs[matched.id] = val;
        }
        const cleanAllergies = sanitizeAllergyText(item.allergies);
        const labels = cleanAllergies
          ? cleanAllergies
              .split(/\/\/|,/)
              .map((s) => sanitizeAllergyText(s))
              .filter(Boolean)
          : resolvedLocal.matchedTemplates;

        const cleanIncomingGps = (item.guest_profiles ?? []).filter(
          (gp) => sanitizeAllergyText(gp.allergy).length > 0
        );
        const guestProfiles: GuestProfile[] =
          cleanIncomingGps.length > 0
            ? cleanIncomingGps.map((gp) => ({
                ...gp,
                allergy: sanitizeAllergyText(gp.allergy),
              }))
            : labels.length > 0
              ? labels.map((al, gIdx) => ({
                  guest_label: `Comensal ${gIdx + 1}`,
                  allergy: al,
                  changes: item.menu_changes ?? [],
                }))
              : [];

        return {
          fecha: targetDate,
          turno: pdfTurno,
          folio:
            item.folio ||
            `OT-${baseCode}-${String(idx + 1).padStart(2, "0")}`,
          mesa: item.mesa || "S/M",
          table_number: item.mesa || "S/M",
          hora: item.hora || "20:00",
          categoria: item.categoria || "HUÉSPED XCARET",
          habitacion: item.room_number || null,
          celebraciones: item.celebrations || null,
          guest_profiles: guestProfiles,
          alergias: cleanAllergies || null,
          allergies: cleanAllergies || null,
          cambios_aplicados: Math.max(
            Object.keys(subs).length,
            Object.keys(dishNameMap).length
          ),
          sustituciones: subs,
          menu_changes: dishNameMap,
          cambios_menu: dishNameMap,
          huesped: item.huesped,
          pax: Number(item.pax) || 2,
          estado: "pendiente",
          origen: "pdf_import",
          pdf_url: pdfStoragePath,
          pdf_nombre: pdfFile.name,
          notas:
            item.notas ||
            [
              item.celebrations ? `Celebración: ${item.celebrations}` : "",
              item.allergies ? `Alergias: ${item.allergies}` : "",
              item.room_number ? `Hab: ${item.room_number}` : "",
            ]
              .filter(Boolean)
              .join(" · ") ||
            null,
          created_by: profile.id,
          updated_by: profile.id,
        };
      });

      const { count, error } = await resilientInsertComandas(rowsToInsert);
      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      await recordAudit("shift_comanda.pdf_batch_imported", null, {
        pdf_nombre: pdfFile.name,
        pdf_url: pdfStoragePath,
        count,
        fecha: targetDate,
      });

      const totalImportedPax = rowsToInsert.reduce(
        (sum, r) => sum + (Number(r.pax) || 0),
        0
      );

      setShowPdfModal(false);
      resetPdfModalState();
      setFecha(targetDate);
      setTurno(pdfTurno);
      await fetchComandas(targetDate, pdfTurno);
      setFeedback({
        type: "info",
        message: `Se cargaron ${count} mesas (${totalImportedPax} PAX) en ${formatSpanishDate(targetDate)} desde "${pdfFile.name}".`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadPdf(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fullAccess || !pdfFile) return;

    setSubmitting(true);
    try {
      let storagePath = pdfStoragePath;
      if (!storagePath) {
        const safeName = pdfFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        storagePath = `${fecha}/${Date.now()}_${safeName}`;
        const { error } = await supabase.storage
          .from("comandas-pdfs")
          .upload(storagePath, pdfFile, {
            contentType: "application/pdf",
            upsert: false,
          });
        if (error) {
          setFeedback({ type: "error", message: error.message });
          return;
        }
      }

      const folioValue = `PDF-${fecha.replaceAll("-", "").slice(2)}-${Math.floor(
        100 + Math.random() * 900
      )}`;
      const { error } = await resilientInsertComandas([
        {
          fecha,
          turno: pdfTurno,
          folio: folioValue,
          mesa: pdfMesa.trim() || "PDF",
          huesped: pdfHuesped.trim() || pdfFile.name.replace(/\.pdf$/i, ""),
          pax: Number(pdfPax) || 1,
          estado: "pendiente",
          origen: "pdf_import",
          pdf_url: storagePath,
          pdf_nombre: pdfFile.name,
          notas: pdfNotas.trim() || "PDF cargado manualmente.",
          created_by: profile.id,
          updated_by: profile.id,
        },
      ]);

      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      setShowPdfModal(false);
      resetPdfModalState();
      await fetchComandas(fecha, turno);
      setFeedback({
        type: "info",
        message: `PDF "${pdfFile.name}" vinculado al folio ${folioValue}.`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOpenPdf(comanda: ShiftComanda) {
    const path = comanda.pdf_url ?? comanda.pdf_path;
    if (!fullAccess || !path) return;
    const { data, error } = await supabase.storage
      .from("comandas-pdfs")
      .createSignedUrl(path, 120);

    if (error || !data?.signedUrl) {
      setFeedback({
        type: "error",
        message: error?.message ?? "No se pudo generar enlace del PDF.",
      });
      return;
    }

    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  const navItems: Array<{
    id: OpsSection;
    label: string;
    icon: typeof UtensilsCrossed;
  }> = [
    { id: "comandas", label: "Pase & Comandas", icon: UtensilsCrossed },
    { id: "menu", label: "Ingeniería de Menú", icon: BookOpen },
    { id: "caja", label: "Caja del Turno", icon: DollarSign },
    { id: "cierre", label: "Cierre Diario", icon: ClipboardCheck },
    { id: "historico", label: "Analítica & Histórico", icon: BarChart3 },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F5F0] text-[#18181B]">
      {/* Vista Mobile-First (< 768px) */}
      <MobileServiceView
        profile={profile}
        fecha={fecha}
        initialDate={initialDate}
        comandas={comandas}
        upcomingComandas={upcomingComandas}
        menuItems={effectiveMenuItems}
        allergyTemplates={allergyTemplates}
        activeEventMenu={activeEventMenu}
        onFechaChange={handleFechaChange}
        onOpenAssistant={() => setAssistantOpen(true)}
        onOpenNewModal={() => setShowNewModal(true)}
        onOpenPdfModal={() => setShowPdfModal(true)}
        onReloadMenuAndAllergies={reloadMenuAndAllergies}
        onReloadEventMenu={() => reloadEventMenuForDate(fecha)}
        onNotify={notify}
        onAudit={recordAudit}
        onSignOut={handleSignOut}
      />

      {/* Vista Escritorio (>= 768px) Sticky App Shell */}
      <div className="hidden md:flex h-screen w-screen overflow-hidden bg-[#F3F4F8] text-[#18181B] print:block print:h-auto print:w-auto print:overflow-visible print:bg-white">
        {/* Sidebar Izquierdo Grafito Noche (#11131A) */}
        <aside className="w-[216px] h-screen shrink-0 bg-[#11131A] text-white flex flex-col justify-between p-3.5 overflow-y-auto border-r border-white/10 print:hidden">
          <div className="space-y-6">
            {/* Logo Le Chique grande + Estrella Michelin en rojo oficial */}
            <div className="rounded-2xl bg-[#181B24] border border-white/10 px-3.5 py-3 shadow-lg">
              <BrandLogos variant="dark" size="sidebar" />
            </div>

            <nav className="space-y-1.5">
              {navItems
                .filter((item) => !restrictedPax || item.id === "comandas")
                .map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveSection(item.id)}
                      className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium tracking-tight transition-all cursor-pointer ${
                        active
                          ? "bg-[#E11D48] text-white shadow-md shadow-[#E11D48]/25"
                          : "text-slate-300 hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}

              {profile.role === "admin" && (
                <Link
                  href="/admin"
                  className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-xs font-medium tracking-tight text-slate-300 hover:bg-white/10 hover:text-white transition-all"
                >
                  <Shield className="h-4 w-4 shrink-0" />
                  <span>Equipo &amp; Accesos</span>
                </Link>
              )}
            </nav>
          </div>

          <div className="space-y-3 pt-4 border-t border-white/10">
            {fullAccess && (
              <div className="flex items-center gap-2 px-2 text-[11px] font-mono text-slate-300">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{presenceUsers.length} en vivo</span>
              </div>
            )}

            <div className="rounded-2xl border border-white/10 bg-[#181B24] p-3 space-y-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {profile.nombre || profile.email}
                </p>
                <span
                  className={`inline-block mt-1 rounded-full border px-2.5 py-0.5 font-mono text-xs uppercase tracking-wide ${
                    profile.role === "sous_chef"
                      ? "bg-indigo-500/20 border-indigo-400/30 text-indigo-200"
                      : "bg-white/10 border-white/10 text-slate-300"
                  }`}
                >
                  {profile.role === "sous_chef" ? "SOUS CHEF" : profile.role}
                </span>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                className="w-full rounded-xl border border-white/10 bg-white/5 py-1.5 font-mono text-xs uppercase tracking-wide text-slate-300 hover:text-white hover:bg-white/10 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Salir</span>
              </button>
            </div>

            <div className="flex items-center justify-between px-2 font-mono text-xs uppercase tracking-wide text-slate-400">
              <span>Le Chique</span>
              <span className="font-semibold text-white">by ML</span>
            </div>
          </div>
        </aside>

        {/* Contenedor derecho fijo */}
        <div className="flex-1 flex flex-col h-screen overflow-hidden min-w-0 print:h-auto print:overflow-visible">
          <header className="shrink-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-sm px-6 py-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
            {/* Izquierda: Selector de fecha + cápsula de turno */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-full">
                <button
                  type="button"
                  onClick={() => handleFechaChange(addDays(fecha, -1))}
                  disabled={restrictedPax && fecha <= initialDate}
                  className="p-0.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 cursor-pointer"
                  aria-label="Día anterior"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono text-xs px-2 text-slate-900 font-semibold">
                  {formatSpanishDate(fecha)}
                </span>
                <button
                  type="button"
                  onClick={() => handleFechaChange(addDays(fecha, 1))}
                  className="p-0.5 text-slate-500 hover:text-slate-900 cursor-pointer"
                  aria-label="Día siguiente"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="flex items-center rounded-full bg-slate-100 p-1 border border-slate-200">
                <button
                  type="button"
                  onClick={() => handleTurnoChange("todos")}
                  className={`px-3 py-1 rounded-full font-mono text-[10px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
                    turno === "todos"
                      ? "bg-[#11131A] text-white font-semibold shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Todos
                </button>
                {TURNOS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => handleTurnoChange(t)}
                    className={`px-3 py-1 rounded-full font-mono text-[10px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
                      turno === t
                        ? "bg-[#11131A] text-white font-semibold shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {t === "evento_privado" ? "Evento" : TURNO_LABELS[t]}
                  </button>
                ))}
              </div>
            </div>

            {/* Derecha: Botón principal Rojo Michelin + Reserva + Imprimir */}
            <div className="flex flex-wrap items-center gap-2">
              {fullAccess && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowPdfModal(true)}
                    className="rounded-full bg-[#E11D48] hover:bg-[#BE123C] text-white px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer shadow-md shadow-[#E11D48]/20"
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    <span>+ Subir OpenTable PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowNewModal(true)}
                    className="rounded-full border border-slate-200 bg-white text-slate-800 px-4 py-2 font-mono text-[11px] font-medium uppercase tracking-wider hover:bg-slate-50 transition-all flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>+ Reserva</span>
                  </button>
                </>
              )}

              {!restrictedPax && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowPrintMenu((prev) => !prev)}
                    className="rounded-full border border-slate-200 bg-white text-slate-800 px-4 py-2 font-mono text-[11px] font-medium uppercase tracking-wider hover:bg-slate-50 transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="h-3.5 w-3.5 text-slate-700" />
                    <span>Imprimir</span>
                    <ChevronDown className="h-3 w-3" />
                  </button>

                  {showPrintMenu && (
                    <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-slate-200 bg-white shadow-xl p-1.5 z-40 space-y-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setShowPrintMenu(false);
                          setActiveSection("comandas");
                          setPrintActionTrigger({
                            type: "turno3",
                            nonce: Date.now(),
                          });
                        }}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        Imprimir Comandas 3x Hoja
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPrintMenu(false);
                          setActiveSection("comandas");
                          setPrintActionTrigger({
                            type: "blank3",
                            nonce: Date.now(),
                          });
                        }}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        3 en Blanco PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPrintMenu(false);
                          setActiveSection("comandas");
                          setPrintActionTrigger({
                            type: "briefing",
                            nonce: Date.now(),
                          });
                        }}
                        className="w-full text-left px-3 py-2 rounded-xl text-xs font-medium text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        Hoja de Pre-Briefing
                      </button>
                    </div>
                  )}
                </div>
              )}

              {canDeleteComanda(profile.role) && comandas.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="rounded-full border border-transparent px-3 py-2 font-mono text-[10px] uppercase tracking-wider text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-all flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Limpiar turno</span>
                </button>
              )}
            </div>
          </header>

          {/* Área de contenido con scroll exclusivo */}
          <main className="flex-1 overflow-y-auto p-4 flex flex-col gap-3.5 print:overflow-visible print:p-0">
            {feedback && (
              <div
                className={`rounded-2xl px-4 py-3 border flex items-center justify-between text-xs print:hidden ${
                  feedback.type === "error"
                    ? "bg-[#FFF1EE] text-[#C2410C] border-[#FED7AA]"
                    : "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>{feedback.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  className="p-1 hover:opacity-70 cursor-pointer"
                  aria-label="Cerrar aviso"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {(activeSection === "comandas" || restrictedPax) && (
              <ComandasDiaView
                profile={profile}
                fecha={fecha}
                initialDate={initialDate}
                comandas={comandas}
                upcomingComandas={upcomingComandas}
                selectedComandaId={selectedComandaId}
                onSelectComanda={setSelectedComandaId}
                printActionTrigger={printActionTrigger}
                menuItems={effectiveMenuItems}
                allergyTemplates={allergyTemplates}
                activeEventMenu={activeEventMenu}
                useEventMenu={useEventMenu}
                onToggleEventMenu={() => setUseEventMenu((prev) => !prev)}
                onFechaChange={handleFechaChange}
                onOpenNewModal={() => setShowNewModal(true)}
                onUpdateComanda={handleUpdateComanda}
                onDeleteComanda={handleDeleteComanda}
                onClearAll={handleClearAll}
                onOpenPdf={handleOpenPdf}
                onRecalculateAllergies={handleRecalculateAllergies}
                onResolveOneWithAI={handleResolveOneWithAI}
              />
            )}

            {fullAccess && activeSection === "caja" && (
              <div className="rounded-3xl bg-white border border-[#E7E5DE] p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-0 print:p-0 print:shadow-none">
                <ReporteCajaView
                  profile={profile}
                  fecha={fecha}
                  comandas={comandas}
                  onFechaChange={handleFechaChange}
                  onNotify={notify}
                  onAudit={recordAudit}
                />
              </div>
            )}

            {fullAccess && activeSection === "cierre" && (
              <div className="rounded-3xl bg-white border border-[#E7E5DE] p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
                <CapturaCierreView
                  profile={profile}
                  initialDate={fecha}
                  comandas={comandas}
                  onNotify={notify}
                  onAudit={recordAudit}
                />
              </div>
            )}

            {fullAccess && activeSection === "historico" && (
              <div className="rounded-3xl bg-white border border-[#E7E5DE] p-6 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
                <DashboardHistoricoView initialDate={fecha} />
              </div>
            )}

            {fullAccess && activeSection === "menu" && (
              <div className="rounded-3xl bg-white border border-[#E7E5DE] p-6 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
                <MenuAlergiasView
                  fecha={fecha}
                  menuItems={menuItems}
                  allergyTemplates={allergyTemplates}
                  onReloadMenuAndAllergies={reloadMenuAndAllergies}
                  onReloadEventMenu={() => reloadEventMenuForDate(fecha)}
                  onNotify={notify}
                  onAudit={recordAudit}
                />
              </div>
            )}
          </main>
          <EditorialFooter />
        </div>
      </div>

      {/* Modal: + Reserva Manual */}
      {fullAccess && showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white text-[#18181B] border border-[#E7E5DE] rounded-3xl shadow-2xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E7E5DE] pb-3">
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B]">
                Nueva Reserva Manual
              </h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="p-1.5 rounded-full hover:bg-[#F6F5F0] text-[#71717A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateComanda} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Turno
                  </label>
                  <select
                    value={newTurno}
                    onChange={(e) => setNewTurno(e.target.value as Turno)}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                  >
                    {TURNOS.map((t) => (
                      <option key={t} value={t}>
                        {TURNO_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Hora
                  </label>
                  <input
                    type="text"
                    value={newHora}
                    onChange={(e) => setNewHora(e.target.value)}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs font-mono text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Mesa
                  </label>
                  <input
                    type="text"
                    required
                    value={newMesa}
                    onChange={(e) => setNewMesa(e.target.value)}
                    placeholder="50"
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs font-mono text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    PAX
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={newPax}
                    onChange={(e) => setNewPax(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs font-mono text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Folio
                  </label>
                  <input
                    type="text"
                    value={newFolio}
                    onChange={(e) => setNewFolio(e.target.value)}
                    placeholder="Auto"
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs font-mono text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Categoría
                  </label>
                  <select
                    value={newCategoria}
                    onChange={(e) => setNewCategoria(e.target.value)}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                  >
                    <option value="HUÉSPED XCARET">HUÉSPED XCARET</option>
                    <option value="PREFERENTE">PREFERENTE</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Huésped
                  </label>
                  <input
                    type="text"
                    required
                    value={newHuesped}
                    onChange={(e) => setNewHuesped(e.target.value)}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Notas / Alergias
                </label>
                <textarea
                  rows={2}
                  value={newNotas}
                  onChange={(e) => setNewNotas(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-xs text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="rounded-full border border-[#E7E5DE] px-4 py-2 font-mono text-[11px] uppercase tracking-wider text-[#71717A] hover:text-[#18181B] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-full bg-[#18181B] text-white px-5 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#27272A] cursor-pointer"
                >
                  {submitting ? "Guardando..." : "Guardar Comanda"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: SUBIR PDF */}
      {fullAccess && showPdfModal && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white text-[#18181B] border border-[#E7E5DE] rounded-3xl shadow-2xl w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E7E5DE] pb-3">
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B]">
                OpenTable del Día · Subir PDF con Gemini IA
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowPdfModal(false);
                  resetPdfModalState();
                }}
                className="p-1.5 rounded-full hover:bg-[#F6F5F0] text-[#71717A] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUploadPdf} className="space-y-4">
              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Archivo PDF de OpenTable
                </label>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  required
                  onChange={(e) =>
                    void handlePdfFileSelected(e.target.files?.[0] ?? null)
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] px-3 py-2 text-xs bg-[#FAF9F5] text-[#52525B] file:mr-3 file:border-0 file:rounded-full file:bg-[#18181B] file:text-white file:px-3.5 file:py-1 file:font-mono file:text-[10px] file:font-semibold file:uppercase"
                />
              </div>

              {pdfParsing && (
                <div className="rounded-2xl border border-[#FDE68A] bg-[#FEF9C3]/60 text-[#92400E] px-3.5 py-2.5 font-mono text-[11px] uppercase tracking-wider">
                  ANALIZANDO PDF CON GEMINI IA...
                </div>
              )}

              {pdfParsePreview !== null && (
                <div className="space-y-3 rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-3.5">
                  {pdfServiceDate && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 flex items-center justify-between">
                      <span>
                        Fecha detectada en PDF:{" "}
                        <strong className="font-semibold">
                          {formatSpanishDate(pdfServiceDate)}
                        </strong>
                      </span>
                      <span className="font-mono text-xs">{pdfServiceDate}</span>
                    </div>
                  )}
                  {pdfPaxWarning && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>{pdfPaxWarning}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    <span>{pdfParsePreview}</span>
                    <span className="font-semibold text-[#18181B]">
                      {pdfDetectedList.length} mesas detectadas
                    </span>
                  </div>

                  {pdfDetectedList.length > 0 && (
                    <>
                      <div className="max-h-56 overflow-y-auto rounded-xl border border-[#E7E5DE] bg-white divide-y divide-[#E7E5DE] text-xs">
                        {pdfDetectedList.map((item, idx) => (
                          <div
                            key={`${item.folio}-${idx}`}
                            className={`p-2.5 flex items-start justify-between gap-2 ${
                              item.pax_review_flag
                                ? "bg-amber-50/70 border-l-4 border-l-amber-400"
                                : ""
                            }`}
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                                <span className="font-semibold text-[#18181B]">
                                  {item.hora}
                                </span>
                                <span className="text-[#71717A]">
                                  · {item.pax} PAX
                                </span>
                                {item.pax_review_flag && (
                                  <span className="rounded-full bg-amber-100 text-amber-800 border border-amber-300 px-2 py-0.5 font-semibold">
                                    Revisar PAX / Mesa
                                  </span>
                                )}
                                {item.allergies && (
                                  <span className="rounded-full bg-[#FFF1EE] text-[#C2410C] border border-[#FED7AA] px-2 py-0.5">
                                    {item.allergies}
                                  </span>
                                )}
                                {item.celebrations && (
                                  <span className="rounded-full bg-[#FEF9C3]/60 text-[#92400E] border border-[#FDE68A] px-2 py-0.5">
                                    {item.celebrations}
                                  </span>
                                )}
                              </div>
                              <p className="font-semibold text-[#18181B] truncate">
                                {item.huesped}
                              </p>
                            </div>
                            <span className="rounded-xl bg-[#F6F5F0] border border-[#E7E5DE] text-[#18181B] font-mono text-[10px] px-2.5 py-0.5 shrink-0">
                              {item.mesa}
                            </span>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleImportAllDetected()}
                        className="w-full rounded-full bg-[#18181B] text-white hover:bg-[#27272A] disabled:opacity-40 py-2.5 px-4 font-mono text-[11px] uppercase tracking-wider font-semibold cursor-pointer transition-all"
                      >
                        {submitting
                          ? "IMPORTANDO..."
                          : `IMPORTAR TODAS LAS RESERVAS (${pdfDetectedList.length} MESAS)`}
                      </button>
                    </>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Turno
                  </label>
                  <select
                    value={pdfTurno}
                    onChange={(e) => setPdfTurno(e.target.value as Turno)}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 text-xs text-[#18181B]"
                  >
                    {TURNOS.map((t) => (
                      <option key={t} value={t}>
                        {TURNO_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Mesa
                  </label>
                  <input
                    type="text"
                    value={pdfMesa}
                    onChange={(e) => setPdfMesa(e.target.value)}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 text-xs font-mono text-[#18181B]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    Huésped
                  </label>
                  <input
                    type="text"
                    value={pdfHuesped}
                    onChange={(e) => setPdfHuesped(e.target.value)}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 text-xs text-[#18181B]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                    PAX
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={pdfPax}
                    onChange={(e) => setPdfPax(Number(e.target.value))}
                    className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 text-xs font-mono text-[#18181B]"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  Notas
                </label>
                <input
                  type="text"
                  value={pdfNotas}
                  onChange={(e) => setPdfNotas(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 text-xs text-[#18181B]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowPdfModal(false);
                    resetPdfModalState();
                  }}
                  className="rounded-full border border-[#E7E5DE] px-4 py-2 font-mono text-[11px] uppercase tracking-wider text-[#71717A] hover:text-[#18181B] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting || !pdfFile}
                  className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#EFECE4] disabled:opacity-40 cursor-pointer transition-all"
                >
                  {submitting ? "Guardando..." : "Guardar Manualmente"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AssistantDrawer
        open={assistantOpen}
        onOpen={() => setAssistantOpen(true)}
        onClose={() => setAssistantOpen(false)}
        userId={profile.id}
        role={profile.role}
        currentDate={fecha}
        comandasToday={comandas}
        futurePax={upcomingComandas}
        menuItems={effectiveMenuItems}
      />
    </div>
  );
}
