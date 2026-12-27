"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
} from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Boxes,
  CakeSlice,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  DollarSign,
  Eye,
  FileUp,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { EditorialFooter } from "@/components/editorial-footer";
import { OpenTableDatePicker } from "@/components/ops/opentable-date-picker";
import { ActionMenu } from "@/components/ui/action-menu";
import { ModuleSkeleton } from "@/components/ui/module-skeleton";
import { resolveCleanTicketSurname } from "@/lib/printTickets";
import {
  buildDeterministicReservationId,
  cleanWaiterValue,
  clearLocalComandasForDate,
  normalizeComandaItem,
  readLocalComandasForDate,
  saveLocalComandasForDate,
  selectComandasSnapshot,
  unpackShiftComandasRows,
} from "@/lib/closureNormalizer";
import {
  formatSafeDateEs,
  formatTimeZoneLabel,
  getClientTimeZone,
  getTodayInTimeZone,
  shiftISODate,
} from "@/lib/timezone";
import {
  hydrateAllergyTemplates,
  saveAllergyTemplatesToSupabase,
  type RawAllergyTemplateRow,
} from "@/lib/allergyTemplatesPersistence";
import { recordLoginEvent } from "@/lib/loginLogs";
import {
  getRecordedDessertChanges,
  resolveDishChangesForReservation,
  sanitizeAllergyList,
  sanitizeAllergyText,
  sanitizeCelebrationText,
  withAsteriskPrefix,
} from "@/lib/allergyResolver";
import { sanitizeOfficialDessertBoard } from "@/lib/dessertBoard";
import { NavigationSidebar } from "@/components/ops/navigation-sidebar";
import { MondayNotes } from "@/components/ops/monday-notes";
import { ReadOnlyComandasTimers, TableTimersProvider } from "@/components/ops/table-timers";
import { StockoutAlerts } from "@/components/ops/stockout-alerts";
import { useOperationalRealtime } from "@/components/ops/operational-realtime";
import { useAccessDelegation } from "@/components/ops/use-access-delegation";

const AssistantDrawer = dynamic(
  () => import("@/components/ops/assistant-drawer").then((m) => m.AssistantDrawer),
  { ssr: false }
);
const ServiceChatDrawer = dynamic(
  () => import("@/components/ops/service-chat-drawer").then((m) => m.ServiceChatDrawer),
  { ssr: false }
);
const CapturaCierreView = dynamic(
  () => import("@/components/ops/captura-cierre-view").then((m) => m.CapturaCierreView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Cierre Diario..." /> }
);
const ComandasDiaView = dynamic(
  () => import("@/components/ops/comandas-dia-view").then((m) => m.ComandasDiaView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Comandas..." /> }
);
const DashboardHistoricoView = dynamic(
  () => import("@/components/ops/dashboard-historico-view").then((m) => m.DashboardHistoricoView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Histórico..." /> }
);
const MenuAlergiasView = dynamic(
  () => import("@/components/ops/menu-alergias-view").then((m) => m.MenuAlergiasView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Ingeniería de Menú..." /> }
);
const MobileServiceView = dynamic(
  () => import("@/components/ops/mobile-service-view").then((m) => m.MobileServiceView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando vista móvil..." /> }
);
const PostresView = dynamic(
  () => import("@/components/ops/postres-view").then((m) => m.PostresView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Postres..." /> }
);
const ReporteCajaView = dynamic(
  () => import("@/components/ops/reporte-caja-view").then((m) => m.ReporteCajaView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Caja..." /> }
);
const WarehouseOrdersView = dynamic(
  () => import("@/components/ops/warehouse-orders-view").then((m) => m.WarehouseOrdersView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Pedidos..." /> }
);
const SundayOffDuty = dynamic(
  () => import("@/components/ops/sunday-off-duty").then((m) => m.SundayOffDuty),
  { ssr: false }
);
import { getWorkspaceAccess } from "@/lib/accessDelegation";
import { isSundayInCancun } from "@/lib/sundayOffDuty";
import { getSupabaseClient } from "@/lib/supabase";
import {
  modifyShiftComandasInCloud,
  saveShiftComandasToCloud,
} from "@/lib/supabaseSafeWrite";
import {
  canDeleteComanda,
  isLeadershipRole,
  isRestrictedPaxRole,
  TURNO_LABELS,
} from "@/lib/roles";
import {
  TURNOS,
  type AllergyTemplate,
  type CancelledComanda,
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
  postres: "Postres · Repostería",
  caja: "Reporte de Caja",
  cierre: "Captura de Cierre",
  historico: "Dashboard Histórico",
  pedidos: "Pedidos de Almacén",
  menu: "Menú y Alergias",
};

function formatSpanishDate(isoDate: string): string {
  return formatSafeDateEs(isoDate);
}

function addDays(isoDate: string, delta: number): string {
  return shiftISODate(isoDate, delta);
}

function normalizeReservationName(value: string): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findExistingReservation(
  incoming: ShiftComanda,
  existing: ShiftComanda[],
  excludeIds?: Set<string>
): ShiftComanda | undefined {
  const pool = excludeIds
    ? existing.filter((item) => !excludeIds.has(item.id))
    : existing;
  const incomingName = normalizeReservationName(incoming.huesped);
  const incomingSurname = normalizeReservationName(
    resolveCleanTicketSurname(incoming.huesped)
  );
  const incomingRoom = (incoming.habitacion ?? "").trim().toLowerCase();
  const incomingTable = (incoming.mesa ?? "").trim().toLowerCase();
  const toMins = (h?: string | null) => {
    const m = (h ?? "").match(/^(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : -999;
  };
  const inMins = toMins(incoming.hora);

  // 1. Nombre completo normalizado o misma habitacion
  const direct = pool.find((item) => {
    const existingName = normalizeReservationName(item.huesped);
    if (existingName && existingName === incomingName) return true;
    const exRoom = (item.habitacion ?? "").trim().toLowerCase();
    if (incomingRoom && exRoom && incomingRoom !== "externos" && incomingRoom === exRoom) {
      return true;
    }
    return false;
  });
  if (direct) return direct;

  // 2. Mismo apellido limpio en el turno (tolera cambios de mesa S/N -> Priv y ajustes de horario de hasta 3h)
  if (incomingSurname && incomingSurname.length >= 3) {
    const bySurname = pool.filter(
      (item) =>
        normalizeReservationName(resolveCleanTicketSurname(item.huesped)) ===
        incomingSurname
    );
    if (bySurname.length === 1) return bySurname[0];
    if (bySurname.length > 1) {
      return (
        bySurname.find((item) => {
          const exTable = (item.mesa ?? "").trim().toLowerCase();
          return (
            incomingTable &&
            exTable &&
            !["s/m", "s/n", "sn"].includes(incomingTable) &&
            incomingTable === exTable
          );
        }) ??
        bySurname.find((item) => Math.abs(inMins - toMins(item.hora)) <= 180) ??
        bySurname[0]
      );
    }
  }

  return undefined;
}

function cancelledKey(item: Pick<CancelledComanda, "nombre" | "hora" | "habitacion">): string {
  return [
    normalizeReservationName(item.nombre),
    item.hora?.trim() || "",
    (item.habitacion ?? "").trim().toLowerCase(),
  ].join("|");
}

function getCancunNow(): string {
  try {
    return new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Cancun",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toTimeString().slice(0, 5);
  }
}

function readCancelledForDate(fecha: string): CancelledComanda[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(`lechique_cancelled_comandas_${fecha}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed as CancelledComanda[] : [];
  } catch {
    return [];
  }
}

function saveCancelledForDate(fecha: string, items: CancelledComanda[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      `lechique_cancelled_comandas_${fecha}`,
      JSON.stringify(items)
    );
  } catch {
    // Ignorar errores de storage
  }
}

function subscribeMobileViewport(callback: () => void) {
  const query = window.matchMedia("(max-width: 767px)");
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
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
  const { config: accessConfig, loaded: accessLoaded, error: accessError, refresh: refreshAccess } = useAccessDelegation(profile.id, profile.role);
  const mobileViewport = useSyncExternalStore(subscribeMobileViewport, () => window.matchMedia("(max-width: 767px)").matches, () => false);
  const realtimeState = useOperationalRealtime(profile.id);
  const [previewAsCook, setPreviewAsCook] = useState(false);
  const isPreviewingCook = profile.role === "admin" && previewAsCook;
  const effectiveProfile = useMemo<UserProfile>(
    () => (isPreviewingCook ? { ...profile, role: "cocinero" } : profile),
    [isPreviewingCook, profile]
  );
  const rawModuleAccess = useMemo(
    () => getWorkspaceAccess(accessConfig, profile.role, profile.id, accessLoaded && !accessError),
    [accessConfig, accessError, accessLoaded, profile.id, profile.role]
  );
  const moduleAccess = useMemo(
    () =>
      isPreviewingCook
        ? {
            comandas: "read" as const,
            postres: "none" as const,
            caja: "none" as const,
            cierre: "none" as const,
            historico: "none" as const,
            pedidos: "edit" as const,
            menu: "none" as const,
            notas: "none" as const,
          }
        : rawModuleAccess,
    [isPreviewingCook, rawModuleAccess]
  );

  const restrictedPax = isRestrictedPaxRole(effectiveProfile.role) && moduleAccess.comandas !== "edit";
  const fullAccess = moduleAccess.comandas === "edit";
  const allowDelete = canDeleteComanda(effectiveProfile.role);

  const [activeSection, setActiveSection] = useState<OpsSection>(
    profile.role === "pasteleria" ? "postres" : "comandas"
  );
  const effectiveActiveSection = moduleAccess[activeSection] !== "none"
    ? activeSection
    : (["comandas", "postres", "menu", "caja", "cierre", "historico", "pedidos"] as OpsSection[])
      .find((section) => moduleAccess[section] !== "none") ?? activeSection;
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantVisible, setAssistantVisible] = useState(true);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatUnreadCount, setChatUnreadCount] = useState(0);
  const [fecha, setFecha] = useState(initialDate);
  const [dismissedSundayDate, setDismissedSundayDate] = useState<string | null>(null);
  const [turno, setTurno] = useState<Turno | "todos">("todos");

  // Inspector & Topbar Menus
  const [selectedComandaId, setSelectedComandaId] = useState<string | null>(
    null
  );
  const [showPrintMenu, setShowPrintMenu] = useState(false);
  const [kdsFullscreen, setKdsFullscreen] = useState(false);
  const [printActionTrigger, setPrintActionTrigger] = useState<{
    type: "turno3" | "blank3" | "briefing";
    nonce: number;
  } | null>(null);

  const [comandas, setComandas] = useState<ShiftComanda[]>(initialComandas);
  const [upcomingComandas, setUpcomingComandas] = useState<ShiftComanda[]>(
    initialUpcomingComandas
  );
  const [menuItems, setMenuItems] = useState<MenuItem[]>(initialMenuItems);
  const [allergyTemplates, setAllergyTemplates] = useState<AllergyTemplate[]>(
    () =>
      hydrateAllergyTemplates(
        initialAllergies as RawAllergyTemplateRow[],
        initialMenuItems
      )
  );
  const [activeEventMenu, setActiveEventMenu] = useState<EventMenu | null>(
    null
  );
  const [eventMenuItems, setEventMenuItems] = useState<MenuItem[]>([]);
  const [useEventMenu, setUseEventMenu] = useState(false);
  const [eventMenuLoadedDate, setEventMenuLoadedDate] = useState("");
  const eventMenuRequest = useRef(0);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [feedback, setFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(schemaWarning ? { type: "error", message: schemaWarning } : null);

  // Modales
  const [showNewModal, setShowNewModal] = useState(false);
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

  // Carga directa PDF OpenTable (1 clic)
  const openTablePdfInputRef = useRef<HTMLInputElement | null>(null);
  const [pdfDirectStage, setPdfDirectStage] = useState<
    "idle" | "analyzing" | "saving"
  >("idle");
  const [manualSyncing, setManualSyncing] = useState(false);
  const [realtimeRetryNonce, setRealtimeRetryNonce] = useState(0);
  const syncInFlightRef = useRef(false);

  const notify = useCallback((type: "info" | "error", message: string) => {
    setFeedback({ type, message });
  }, [setFeedback]);

  const recordAudit = useCallback(
    async (
      action: string,
      entityId: string | null,
      details: Record<string, unknown>
    ) => {
      if (!fullAccess && action !== "postres.comanda_edited") return;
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

      const { data, error } = await supabase
        .from("shift_comandas")
        .select("*")
        .or(`fecha.eq.${safeFecha},service_date.eq.${safeFecha}`)
        .limit(500);

      const normalized = unpackShiftComandasRows(
        (data as Array<Record<string, unknown>>) ?? [],
        safeFecha
      );

      const rowsForDate = selectComandasSnapshot(
        normalized.filter((c) => (c.fecha || c.service_date) === safeFecha),
        Boolean(error),
        () => readLocalComandasForDate(safeFecha)
      );
      setComandas(rowsForDate.filter((c) => targetTurno === "todos" || c.turno === targetTurno));
      if (error) {
        setFeedback({ type: "error", message: `${error.message}${rowsForDate.length > 0 ? " Se muestra el respaldo local, que puede estar desactualizado." : ""}` });
        return;
      }
      if (rowsForDate.length > 0) saveLocalComandasForDate(safeFecha, rowsForDate);
      setFeedback((prev) => (prev?.type === "error" ? null : prev));

      if (restrictedPax) {
        const upcoming = normalized
          .filter((c) => (c.fecha || c.service_date || "") >= initialDate)
          .sort((a, b) => (a.fecha || "").localeCompare(b.fecha || ""));
        setUpcomingComandas(upcoming);
      }
    },
    [initialDate, restrictedPax, supabase]
  );

  const reloadMenuAndAllergies = useCallback(async () => {
    if (
      moduleAccess.menu === "none" &&
      moduleAccess.comandas === "none" &&
      moduleAccess.postres === "none"
    ) {
      return;
    }
    const [mRes, aRes] = await Promise.all([
      supabase
        .from("menu_items")
        .select("*")
        .order("orden", { ascending: true }),
      supabase.from("allergy_templates").select("*"),
    ]);
    const nextMenu: MenuItem[] = mRes.data
      ? (mRes.data as Array<Record<string, unknown>>)
          .map((r) => ({
            id: String(r.id ?? ""),
            orden: Number(r.orden ?? r.sort_order) || 1,
            seccion: String(r.seccion ?? r.section ?? "Degustaci\u00f3n"),
            platillo: String(r.platillo ?? r.dish_name ?? ""),
            alergenos:
              typeof r.alergenos === "string"
                ? r.alergenos
                : Array.isArray(r.alergenos)
                  ? r.alergenos.join(", ")
                  : null,
            descripcion: typeof r.descripcion === "string" ? r.descripcion : null,
            activo: Boolean(r.activo ?? r.active ?? true),
          }))
          .sort((a, b) => a.orden - b.orden)
      : menuItems;
    if (mRes.data) setMenuItems(nextMenu);
    if (aRes.data) {
      setAllergyTemplates(
        hydrateAllergyTemplates(
          aRes.data as RawAllergyTemplateRow[],
          nextMenu
        )
      );
    }
    if (mRes.error || aRes.error) {
      setFeedback({
        type: "error",
        message: `No se pudo actualizar el menú: ${mRes.error?.message ?? aRes.error?.message}`,
      });
    }
  }, [
    menuItems,
    moduleAccess.comandas,
    moduleAccess.menu,
    moduleAccess.postres,
    supabase,
  ]);

  const handleAutoSaveAllergyTemplates = useCallback(
    async (newTemplates: AllergyTemplate[]) => {
      if (newTemplates.length === 0) return;

      // Actualización optimista inmediata para que aparezcan como chips de 1 clic al instante
      setAllergyTemplates((prev) => [...newTemplates, ...prev]);

      const { error } = await saveAllergyTemplatesToSupabase(
        supabase,
        newTemplates,
        menuItems.length > 0 ? menuItems : eventMenuItems
      );

      if (error) {
        setFeedback({
          type: "error",
          message: `Comanda guardada, pero no se pudo registrar la nueva plantilla de alergia: ${error}`,
        });
        await reloadMenuAndAllergies();
        return;
      }

      await reloadMenuAndAllergies();
      const addedLabels = newTemplates.map((t) => t.keyword).join(", ");
      setFeedback({
        type: "info",
        message: `✓ Nueva plantilla de alergia auto-guardada: ${addedLabels}`,
      });
    },
    [eventMenuItems, menuItems, reloadMenuAndAllergies, supabase]
  );

  const reloadEventMenuForDate = useCallback(
    async (targetFecha: string) => {
      const request = ++eventMenuRequest.current;
      setEventMenuLoadedDate("");
      const { data: ev, error: eventError } = await supabase
        .from("event_menus")
        .select("*")
        .eq("event_date", targetFecha)
        .eq("active", true)
        .maybeSingle();

      if (request !== eventMenuRequest.current) return;
      if (eventError) {
        setFeedback({ type: "error", message: `No se pudo cargar el menú activo: ${eventError.message}` });
        return;
      }
      if (!ev) {
        setActiveEventMenu(null);
        setEventMenuItems([]);
        setEventMenuLoadedDate(targetFecha);
        return;
      }

      const evTyped = ev as EventMenu;
      const { data: items, error: itemsError } = await supabase
        .from("event_menu_items")
        .select("*")
        .eq("event_menu_id", evTyped.id)
        .order("orden", { ascending: true });

      if (request !== eventMenuRequest.current) return;
      if (itemsError) {
        setFeedback({ type: "error", message: `No se pudo cargar el menú activo: ${itemsError.message}` });
        return;
      }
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
      setActiveEventMenu(evTyped);
      setEventMenuItems(mapped);
      setEventMenuLoadedDate(targetFecha);
    },
    [supabase]
  );

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return reloadEventMenuForDate(fecha);
    });
    return () => {
      active = false;
      eventMenuRequest.current += 1;
    };
  }, [fecha, reloadEventMenuForDate]);

  const effectiveMenuItems = useMemo(
    () =>
      activeEventMenu && useEventMenu && eventMenuItems.length > 0
        ? eventMenuItems
        : menuItems,
    [activeEventMenu, eventMenuItems, menuItems, useEventMenu]
  );
  const postresMenuItems = activeEventMenu && useEventMenu ? eventMenuItems : menuItems;

  const syncWorkspaceNow = useCallback(
    async (manual = false) => {
      if (syncInFlightRef.current && !manual) return;
      syncInFlightRef.current = true;
      if (manual) setManualSyncing(true);
      try {
        window.dispatchEvent(new CustomEvent("lechique:force-sync"));
        await Promise.allSettled([
          fetchComandas(fecha, turno),
          reloadMenuAndAllergies(),
          reloadEventMenuForDate(fecha),
        ]);
        if (manual && typeof navigator !== "undefined" && "serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) {
            await reg.update().catch(() => {});
            if (reg.waiting) {
              reg.waiting.postMessage({ type: "SKIP_WAITING" });
            }
          }
        }
      } finally {
        syncInFlightRef.current = false;
        if (manual) {
          window.setTimeout(() => setManualSyncing(false), 350);
        }
      }
    },
    [fecha, fetchComandas, reloadEventMenuForDate, reloadMenuAndAllergies, turno]
  );

  useEffect(() => {
    const onWake = () => {
      if (document.visibilityState === "visible") {
        void syncWorkspaceNow(false);
        setRealtimeRetryNonce((n) => n + 1);
      }
    };
    const onFocusOrOnline = () => {
      void syncWorkspaceNow(false);
    };
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void syncWorkspaceNow(false);
      }
    }, 10000);

    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onFocusOrOnline);
    window.addEventListener("online", onFocusOrOnline);
    window.addEventListener("pageshow", onFocusOrOnline);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onFocusOrOnline);
      window.removeEventListener("online", onFocusOrOnline);
      window.removeEventListener("pageshow", onFocusOrOnline);
    };
  }, [syncWorkspaceNow]);

  function handleFechaChange(nextFecha: string) {
    const safeFecha =
      restrictedPax && nextFecha < initialDate ? initialDate : nextFecha;
    if (safeFecha !== fecha) setDismissedSundayDate(null);
    setFecha(safeFecha);
    setSelectedComandaId(null);
    void fetchComandas(safeFecha, turno);
  }

  function handleTurnoChange(nextTurno: Turno | "todos") {
    setTurno(nextTurno);
    setUseEventMenu(nextTurno === "evento_privado");
    setSelectedComandaId(null);
    void fetchComandas(fecha, nextTurno);
  }

  useEffect(() => {
    let active = true;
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
          const result = await presenceChannel.track({
            user_id: profile.id,
            email: profile.email,
            nombre: profile.nombre,
            role: profile.role,
            online_at: new Date().toISOString(),
            current_filter: `${SECTION_LABELS[activeSection]} · ${fecha}`,
          });
          if (active && result !== "ok") setFeedback({ type: "error", message: "No se pudo actualizar la presencia en vivo." });
        }
      });

    const dbChannel = supabase
      .channel(`lechique-ops:shift-comandas-db:${realtimeRetryNonce}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shift_comandas" },
        () => {
          void fetchComandas(fecha, turno);
        }
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "menu_items" }, () => {
        void reloadMenuAndAllergies();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "allergy_templates" }, () => {
        void reloadMenuAndAllergies();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "event_menus" }, () => {
        void reloadEventMenuForDate(fecha);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "event_menu_items" }, () => {
        void reloadEventMenuForDate(fecha);
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED" && (moduleAccess.comandas !== "none" || moduleAccess.postres !== "none")) {
          void fetchComandas(fecha, turno);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setFeedback({ type: "error", message: "No se pudo conectar la sincronización de comandas y menú." });
        }
      });

    return () => {
      active = false;
      void supabase.removeChannel(presenceChannel);
      void supabase.removeChannel(dbChannel);
    };
  }, [
    activeSection,
    fecha,
    moduleAccess.comandas,
    moduleAccess.postres,
    turno,
    profile.email,
    profile.id,
    profile.nombre,
    profile.role,
    reloadEventMenuForDate,
    reloadMenuAndAllergies,
    realtimeRetryNonce,
    supabase,
    fetchComandas,
  ]);

  async function resilientInsertComandas(
    rows: Array<Record<string, unknown>>
  ): Promise<{ count: number; error: string | null }> {
    const dateVal = fecha;
    const normalizedRows = rows
      .map((row) => normalizeComandaItem(row, dateVal))
      .filter((row): row is ShiftComanda => row !== null)
      .map((row) => {
        const stableId =
          (row.id && row.id.trim()) ||
          buildDeterministicReservationId(
            dateVal,
            row.hora ?? "18:00",
            row.mesa,
            row.huesped
          );
        const hasCeleb = Boolean(row.celebraciones && row.celebraciones.trim().length > 0);
        const withId: ShiftComanda = { ...row, id: stableId, isManual: true };
        const recordedChanges = getRecordedDessertChanges(withId, effectiveMenuItems);
        const sanitizedBoard = sanitizeOfficialDessertBoard(
          withId.dessert_board,
          hasCeleb,
          {
            comandaId: stableId,
            menuItems: effectiveMenuItems,
            recordedChanges,
            defaultServerName: withId.mesero,
          }
        );
        return {
          ...withId,
          dessert_board: sanitizedBoard,
        };
      });
    const result = await modifyShiftComandasInCloud(
      supabase, dateVal, { kind: "add", rows: normalizedRows }, profile.id, profile.nombre
    );
    if (!result.error) saveLocalComandasForDate(dateVal, result.rows);
    return { count: normalizedRows.length, error: result.error };
  }

  async function handleSignOut() {
    await recordLoginEvent(supabase, {
      userId: profile.id,
      email: profile.email,
      fullName: profile.nombre,
      role: profile.role,
      eventType: "logout",
    });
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

      const horaVal = newHora.trim() || "20:00";
      const mesaVal = newMesa.trim();
      const huespedVal = newHuesped.trim();
      const existingIds = new Set(comandas.map((c) => c.id));
      let newStableId = buildDeterministicReservationId(
        fecha,
        horaVal,
        mesaVal,
        huespedVal || folioValue
      );
      if (existingIds.has(newStableId)) {
        let counter = 2;
        while (
          existingIds.has(
            buildDeterministicReservationId(
              fecha,
              horaVal,
              mesaVal,
              huespedVal || folioValue,
              counter
            )
          )
        ) {
          counter += 1;
        }
        newStableId = buildDeterministicReservationId(
          fecha,
          horaVal,
          mesaVal,
          huespedVal || folioValue,
          counter
        );
      }

      const { count, error } = await resilientInsertComandas([
        {
          id: newStableId,
          fecha,
          turno: newTurno,
          folio: folioValue,
          mesa: mesaVal,
          hora: horaVal,
          categoria: newCategoria,
          huesped: huespedVal,
          pax: Number(newPax) || 1,
          estado: "pendiente",
          origen: "manual",
          notas: newNotas.trim() || null,
          created_by: profile.id,
          updated_by: profile.id,
          isManual: true,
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
    if (!fullAccess && auditAction !== "postres.comanda_edited") {
      setFeedback({ type: "error", message: "No tienes permiso para modificar esta comanda." });
      return false;
    }
    const dbPatch: Record<string, unknown> = {
      ...patch,
      updated_by: profile.id,
      updated_at: new Date().toISOString(),
    };
    delete dbPatch.alergias_limpias;

    const saveResult = await modifyShiftComandasInCloud(
      supabase, fecha,
      { kind: "update", id, patch: { ...patch, updated_at: dbPatch.updated_at as string } },
      profile.id, profile.nombre
    );
    if (saveResult.error) {
      setFeedback({ type: "error", message: saveResult.error });
      return false;
    }
    saveLocalComandasForDate(fecha, saveResult.rows);
    await recordAudit(auditAction, id, dbPatch);
    setFeedback({ type: "info", message: "Comanda actualizada." });
    await fetchComandas(fecha, turno);
    return true;
  }

  async function handleDeleteComanda(comanda: ShiftComanda) {
    if (!allowDelete) return;
    const saveResult = await modifyShiftComandasInCloud(
      supabase, fecha, { kind: "delete", id: comanda.id }, profile.id, profile.nombre
    );
    if (saveResult.error) {
      setFeedback({ type: "error", message: saveResult.error });
      return;
    }
    saveLocalComandasForDate(fecha, saveResult.rows);

    if (selectedComandaId === comanda.id) setSelectedComandaId(null);
    await recordAudit("shift_comanda.deleted", comanda.id, {
      folio: comanda.folio,
    });
    await fetchComandas(fecha, turno);
  }

  async function handleClearAll() {
    if (!allowDelete) return;
    const { error } = await supabase
      .from("shift_comandas")
      .delete()
      .or(`fecha.eq.${fecha},service_date.eq.${fecha}`);

    if (error) {
      setFeedback({ type: "error", message: error.message });
      return;
    }

    clearLocalComandasForDate(fecha);
    try {
      localStorage.removeItem(`lechique_cancelled_comandas_${fecha}`);
      localStorage.removeItem(`lechique_table_timers_${fecha}`);
    } catch {
      // Ignorar errores de storage
    }
    try {
      localStorage.removeItem(`lechique_dessert_board_${fecha}`);
    } catch (storageError) {
      console.warn("No se pudo limpiar el respaldo local de postres.", storageError);
    }
    setSelectedComandaId(null);
    setComandas([]);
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
      // Sanitizar igualmente cualquier tablero de postres legado del turno
      for (const c of comandas) {
        if (!c.dessert_board) continue;
        const detectedCeleb = Boolean(c.celebraciones && c.celebraciones.trim().length > 0);
        const hasCeleb =
          detectedCeleb;
        const sanitized = sanitizeOfficialDessertBoard(c.dessert_board, hasCeleb, {
          comandaId: c.id,
          menuItems: effectiveMenuItems,
          recordedChanges: getRecordedDessertChanges(c, effectiveMenuItems),
          defaultServerName: c.mesero,
        });
        if (JSON.stringify(sanitized.dishes) !== JSON.stringify(c.dessert_board.dishes)) {
          await modifyShiftComandasInCloud(
            supabase,
            fecha,
            { kind: "update", id: c.id, patch: { dessert_board: sanitized } },
            profile.id,
            profile.nombre
          );
        }
      }
      await fetchComandas(fecha, turno);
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
        const mergedSustituciones = { ...dishNameMap, ...nextSubs };
        const updatedComandaForDessert: ShiftComanda = {
          ...target,
          alergias_limpias: labels,
          guest_profiles: gps.length > 0 ? gps : target.guest_profiles ?? [],
          sustituciones: mergedSustituciones,
        };
        const detectedCeleb = Boolean(
          target.celebraciones && target.celebraciones.trim().length > 0
        );
        const hasCeleb =
          detectedCeleb;
        const sanitizedBoard = sanitizeOfficialDessertBoard(
          target.dessert_board,
          hasCeleb,
          {
            comandaId: target.id,
            menuItems: effectiveMenuItems,
            recordedChanges: getRecordedDessertChanges(
              updatedComandaForDessert,
              effectiveMenuItems
            ),
            defaultServerName: target.mesero,
          }
        );

        const result = await modifyShiftComandasInCloud(supabase, fecha, {
          kind: "update",
          id: target.id,
          patch: {
            alergias_limpias: labels,
            guest_profiles: gps.length > 0 ? gps : target.guest_profiles ?? [],
            cambios_aplicados: appliedCount,
            sustituciones: mergedSustituciones,
            dessert_board: sanitizedBoard,
            updated_by: profile.id,
          },
        }, profile.id, profile.nombre);
        if (result.error) {
          await fetchComandas(fecha, turno);
          setFeedback({ type: "error", message: `Se actualizaron ${updatedCount} mesas; no se pudo actualizar ${target.huesped}: ${result.error}` });
          return;
        }
        updatedCount += 1;
      }
    }

    await fetchComandas(fecha, turno);
    setFeedback({
      type: "info",
      message: `Motor IA resolvió sustituciones en ${updatedCount} mesas con alergias.`,
    });
  }

  async function handleDirectOpenTablePdfChange(
    event: ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0] ?? null;
    if (!file || !fullAccess) {
      event.target.value = "";
      return;
    }

    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setFeedback({
        type: "error",
        message: "Solo se permiten archivos PDF (.pdf).",
      });
      event.target.value = "";
      return;
    }

    setPdfDirectStage("analyzing");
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

      const clientTz = getClientTimeZone();
      const clientDate = getTodayInTimeZone(clientTz);
      const formData = new FormData();
      formData.append("file", file);
      formData.append("fileName", file.name);
      formData.append("allergyTemplates", JSON.stringify(buildResolverTemplatesPayload()));
      formData.append("menuItems", JSON.stringify(effectiveMenuItems));
      formData.append("clientTimeZone", clientTz);
      formData.append("clientLocalDate", clientDate);

      const geminiRes = await fetch("/api/ai/parse-opentable", {
        method: "POST",
        body: formData,
      });

      const geminiJson = (await geminiRes.json()) as {
        error?: string;
        service_date?: string;
        service_summary?: string;
        header_total_groups?: number | null;
        pdf_reported_total_pax?: number | null;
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
          waiter?: string;
          discount_percent?: number;
          bebida?: string;
          bebida_monto?: number;
          barra?: string;
          vip_tags?: string[];
          turno?: Turno;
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
      if (reservations.length === 0) {
        setFeedback({
          type: "error",
          message: "No se detectaron reservaciones válidas en el PDF.",
        });
        return;
      }

      const targetDate =
        (geminiJson.service_date &&
        /^\d{4}-\d{2}-\d{2}$/.test(geminiJson.service_date.trim())
          ? geminiJson.service_date.trim()
          : fecha);

      const seenReservationKeys = new Set<string>();
      const uniqueReservations = reservations.filter((r) => {
        const norm = normalizeComandaItem(
          r as unknown as Record<string, unknown>,
          targetDate
        );
        if (!norm) return false;
        const key = `${norm.huesped.toLowerCase()}|${norm.hora}|${norm.mesa}`;
        if (seenReservationKeys.has(key)) return false;
        seenReservationKeys.add(key);
        return true;
      });

      setPdfDirectStage("saving");
      const baseCode = targetDate.replaceAll("-", "").slice(2);
      const rowsToInsert = uniqueReservations.map((r, idx) => {
        const norm = normalizeComandaItem(
          r as unknown as Record<string, unknown>,
          targetDate
        )!;
        const guestName = norm.huesped;
        const paxVal = norm.pax > 0 ? norm.pax : 2;
        const mesaVal = norm.mesa || "S/M";
        const horaVal = norm.hora || "18:00";
        const cleanAllergies = sanitizeAllergyText(r.allergies ?? "");
        const resolvedLocal = resolveDishChangesForReservation(
          {
            alergias: cleanAllergies || null,
            guest_profiles: r.guest_profiles ?? [],
          },
          allergyTemplates,
          effectiveMenuItems
        );
        const subs: Record<string, string> = { ...resolvedLocal.byDishId };
        const dishNameMap: Record<string, string> = {
          ...resolvedLocal.byDishName,
        };
        for (const ch of r.menu_changes ?? []) {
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

        const labels = cleanAllergies
          ? cleanAllergies
              .split(/\/\/|,/)
              .map((item) => sanitizeAllergyText(item))
              .filter(Boolean)
          : resolvedLocal.matchedTemplates;

        const cleanIncomingGps = (r.guest_profiles ?? []).filter(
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
                  changes: r.menu_changes ?? [],
                }))
              : [];

        const celebrations = sanitizeCelebrationText(r.celebrations ?? "");
        const roomNumber = (r.room_number ?? "").trim();
        const notesText = [
          celebrations ? `Celebración: ${celebrations}` : "",
          cleanAllergies ? `Alergias: ${cleanAllergies}` : "",
          roomNumber ? `Hab: ${roomNumber}` : "",
          r.notes || "",
        ]
          .filter(Boolean)
          .join(" · ");

        return {
          fecha: targetDate,
          service_date: targetDate,
          turno: r.turno ?? norm.turno,
          folio:
            r.folio || `OT-${baseCode}-${String(idx + 1).padStart(2, "0")}`,
          mesa: mesaVal,
          table_number: mesaVal,
          hora: horaVal,
          reservation_time: horaVal,
          categoria: r.category || "HUÉSPED XCARET",
          habitacion: roomNumber || null,
          mesero: r.waiter || null,
          descuento: Number(r.discount_percent) || 0,
          bebida: r.bebida || null,
          bebida_monto: Number(r.bebida_monto) || 0,
          barra: r.barra || null,
          vip_tags: r.vip_tags ?? [],
          room_number: roomNumber || null,
          celebraciones: celebrations || null,
          guest_profiles: guestProfiles,
          alergias: cleanAllergies || null,
          alergias_limpias: labels,
          allergies: cleanAllergies || null,
          cambios_aplicados: Math.max(
            Object.keys(subs).length,
            Object.keys(dishNameMap).length
          ),
          sustituciones: subs,
          menu_changes: dishNameMap,
          cambios_menu: dishNameMap,
          huesped: guestName,
          guest_name: guestName,
          nombre: guestName,
          pax: paxVal,
          party_size: paxVal,
          estado: "pendiente",
          origen: "pdf_import",
          pdf_url: storagePath,
          pdf_nombre: file.name,
          notas: notesText || null,
          created_by: profile.id,
          updated_by: profile.id,
        };
      });

      const importedRows = rowsToInsert
        .map((row) =>
          normalizeComandaItem(row as Record<string, unknown>, targetDate)
        )
        .filter((row): row is ShiftComanda => row !== null);
      const { data: currentRow, error: currentRowError } = await supabase
        .from("shift_comandas")
        .select("*")
        .or(`fecha.eq.${targetDate},service_date.eq.${targetDate}`)
        .maybeSingle();
      if (currentRowError) throw new Error(`No se pudo consultar el turno antes de importar: ${currentRowError.message}`);
      const existingRows = unpackShiftComandasRows(currentRow ? [currentRow] : [], targetDate)
        .filter((comanda) => (comanda.fecha || comanda.service_date) === targetDate);
      let cancelledComandas: CancelledComanda[] = [
        ...readCancelledForDate(targetDate),
        ...((Array.isArray(currentRow?.cancelled_comandas)
          ? currentRow.cancelled_comandas
          : []) as CancelledComanda[]),
      ].filter((item, index, array) =>
        array.findIndex((other) => cancelledKey(other) === cancelledKey(item)) === index
      );

      // Reactivación: si vuelve una reserva que estaba dada de baja, sale de canceladas.
      for (const incoming of importedRows) {
        const incomingName = normalizeReservationName(incoming.huesped);
        cancelledComandas = cancelledComandas.filter((cancelled) => {
          const cancelledName = normalizeReservationName(cancelled.nombre);
          return !(cancelledName === incomingName);
        });
      }

      const matchedExistingIds = new Set<string>();
      const mergedRows: ShiftComanda[] = [];
      for (const incoming of importedRows) {
        const existing = findExistingReservation(incoming, existingRows, matchedExistingIds);
        if (!existing) {
          mergedRows.push(incoming);
          continue;
        }

        matchedExistingIds.add(existing.id);
        const existingMesa =
          existing.mesa?.trim() &&
          !["", "S/M", "S/N", "SN"].includes(existing.mesa.trim().toUpperCase())
            ? existing.mesa
            : incoming.mesa;
        const mergedProfiles = [
          ...(existing.guest_profiles ?? []),
          ...(incoming.guest_profiles ?? []),
        ].filter((profileItem, index, array) =>
          array.findIndex((other) =>
            normalizeReservationName(other.allergy ?? "") ===
            normalizeReservationName(profileItem.allergy ?? "")
          ) === index
        );
        const mergedAllergies = [...new Set([
          ...(existing.alergias_limpias ?? []),
          ...(incoming.alergias_limpias ?? []),
        ].filter(Boolean))];

        mergedRows.push({
          ...incoming,
          id: existing.id,
          mesa:
            incoming.mesa && !["", "S/M", "S/N", "SN"].includes(incoming.mesa.trim().toUpperCase())
              ? incoming.mesa
              : existingMesa,
          pax: incoming.pax > 0 ? incoming.pax : existing.pax,
          celebraciones: sanitizeCelebrationText(incoming.celebraciones) || sanitizeCelebrationText(existing.celebraciones) || null,
          notas: incoming.notas || existing.notas,
          estado: existing.estado,
          dessert_board: existing.dessert_board,
          isManual: existing.isManual,
          habitacion: incoming.habitacion || existing.habitacion,
          mesero:
            cleanWaiterValue(existing.mesero) ||
            cleanWaiterValue(existing.dessert_board?.server_name) ||
            cleanWaiterValue(incoming.mesero) ||
            null,
          bebida: incoming.bebida || existing.bebida,
          barra: incoming.barra || existing.barra,
          vip_tags: incoming.vip_tags?.length ? incoming.vip_tags : existing.vip_tags,
          guest_profiles: mergedProfiles,
          alergias_limpias: mergedAllergies,
          origen: "pdf_import",
        });
      }

      const manualRows = existingRows.filter(
        (item) =>
          item.isManual === true ||
          (item.origen === "manual" && item.isManual !== false)
      );
      for (const manual of manualRows) {
        if (!mergedRows.some((item) => item.id === manual.id)) {
          mergedRows.push(manual);
        }
      }

      const cancelledRows = existingRows.filter(
        (item) =>
          item.isManual !== true &&
          item.origen !== "manual" &&
          !matchedExistingIds.has(item.id)
      );
      for (const item of cancelledRows) {
        const words = item.huesped.trim().split(/\s+/).filter(Boolean);
        const cancelled: CancelledComanda = {
          id: item.id,
          nombre: words.slice(0, -1).join(" ") || words[0] || item.huesped,
          apellido: words.at(-1) || item.huesped,
          pax: Number(item.pax) || 0,
          hora: item.hora || "",
          mesa: item.mesa || "",
          habitacion: item.habitacion || "",
          categoria: item.categoria || "",
          motivo: "Baja en PDF OpenTable",
          cancelled_at: getCancunNow(),
        };
        if (!cancelledComandas.some((other) => cancelledKey(other) === cancelledKey(cancelled))) {
          cancelledComandas.push(cancelled);
        }
      }
      const cancellations = cancelledRows.length;
      const newCount = importedRows.filter(
        (incoming) => !findExistingReservation(incoming, existingRows)
      ).length;
      // Detectar cambios de PAX o alergias en mesas que ya existían en la versión previa del PDF
      const paxChangedCount = importedRows.reduce((acc, incoming) => {
        const prev = findExistingReservation(incoming, existingRows);
        if (!prev) return acc;
        return Number(prev.pax || 0) !== Number(incoming.pax || 0) ? acc + 1 : acc;
      }, 0);
      const allergyChangedGuests: string[] = [];
      for (const incoming of importedRows) {
        const prev = findExistingReservation(incoming, existingRows);
        if (!prev) continue;
        const prevKey = sanitizeAllergyList(prev.alergias_limpias).map((a) => a.toLowerCase()).sort().join("|");
        const nextKey = sanitizeAllergyList(incoming.alergias_limpias).map((a) => a.toLowerCase()).sort().join("|");
        if (prevKey !== nextKey && nextKey.length > 0) {
          allergyChangedGuests.push(resolveCleanTicketSurname(incoming.huesped) || incoming.huesped);
        }
      }
      const sanitizedImportedRows: ShiftComanda[] = mergedRows.map((row) => {
        const stableId =
          (row.id && row.id.trim()) ||
          buildDeterministicReservationId(
            targetDate,
            row.hora ?? "18:00",
            row.mesa,
            row.huesped
          );
        const detectedCeleb = Boolean(
          row.celebraciones && row.celebraciones.trim().length > 0
        );
        const hasCeleb =
          detectedCeleb;
        const withId: ShiftComanda = { ...row, id: stableId };
        const cleanBoard = sanitizeOfficialDessertBoard(
          withId.dessert_board,
          hasCeleb,
          {
            comandaId: stableId,
            menuItems: effectiveMenuItems,
            recordedChanges: getRecordedDessertChanges(withId, effectiveMenuItems),
            defaultServerName: withId.mesero,
          }
        );
        return {
          ...withId,
          dessert_board: cleanBoard,
        };
      });
      const sanitizedDessertBoardsMap: Record<string, unknown> = Object.fromEntries(
        sanitizedImportedRows
          .filter((r) => Boolean(r.dessert_board))
          .map((r) => [r.id, r.dessert_board])
      );

      const count = sanitizedImportedRows.length;
      if (currentRow && typeof currentRow.updated_at !== "string") {
        throw new Error("El turno no tiene una versión válida; no se puede importar.");
      }
      const cloudResult = await saveShiftComandasToCloud(
        supabase,
        targetDate,
        sanitizedImportedRows,
        {
          expectedVersion: currentRow?.updated_at ?? null,
          dessertBoard: sanitizedDessertBoardsMap,
          updatedBy: profile.id,
          updatedByName: profile.nombre,
          cancelledComandas,
        }
      );
      if (cloudResult.error) {
        setFeedback({
          type: "error",
          message: `No se pudo guardar el turno actualizado en Supabase: ${cloudResult.error}`,
        });
        return;
      }
      saveLocalComandasForDate(targetDate, sanitizedImportedRows);
      saveCancelledForDate(targetDate, cancelledComandas);

      await recordAudit("shift_comanda.pdf_batch_imported", null, {
        pdf_nombre: file.name,
        pdf_url: storagePath,
        count,
        fecha: targetDate,
      });

      if (targetDate !== fecha) setDismissedSundayDate(null);
      setFecha(targetDate);
      setTurno("todos");
      await fetchComandas(targetDate, "todos");
      const diffNotes = [
        paxChangedCount > 0 ? `${paxChangedCount} cambios de PAX` : null,
        allergyChangedGuests.length > 0
          ? `⚠ Alergias actualizadas en: ${allergyChangedGuests.slice(0, 4).join(", ")}${allergyChangedGuests.length > 4 ? ` (+${allergyChangedGuests.length - 4})` : ""}`
          : null,
      ].filter(Boolean);
      setFeedback({
        type: "info",
        message: `Turno actualizado: ${count} mesas activas (+${newCount} nuevas, -${cancellations} canceladas)${diffNotes.length > 0 ? ` · ${diffNotes.join(" · ")}` : ""} · Avances y ediciones conservados`,
      });
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Error inesperado al procesar el PDF de OpenTable.",
      });
    } finally {
      setPdfDirectStage("idle");
      event.target.value = "";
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
    { id: "postres", label: "Postres", icon: CakeSlice },
    { id: "menu", label: "Ingeniería de Menú", icon: BookOpen },
    { id: "caja", label: "Caja del Turno", icon: DollarSign },
    { id: "cierre", label: "Cierre Diario", icon: ClipboardCheck },
    { id: "historico", label: "Analítica & Histórico", icon: BarChart3 },
    { id: "pedidos", label: "Pedidos", icon: Boxes },
  ];

  const isSunday = isSundayInCancun(fecha);
  const showSunday = accessLoaded && !accessError && isSunday && dismissedSundayDate !== fecha;

  return (
    <TableTimersProvider fecha={fecha} profile={profile} comandas={comandas}>
    {showSunday && <SundayOffDuty key={`${profile.id}:${fecha}`} profile={profile} selectedDate={fecha} onOpenStudio={() => setDismissedSundayDate(fecha)} />}
    <div className={showSunday ? "hidden" : "min-h-screen flex flex-col bg-[#F6F5F0] text-[#18181B]"}>
      {isPreviewingCook && (
        <div
          role="status"
          className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 bg-[#141413] px-4 py-2 text-xs text-white border-b border-white/15 print:hidden"
        >
          <span className="inline-flex items-center gap-2 font-medium">
            <Eye className="h-3.5 w-3.5 text-[#E11D48] shrink-0" />
            <span>
              <strong>Vista previa activa:</strong> Est&aacute;s viendo la app exactamente como un{" "}
              <strong className="text-emerald-300">Cocinero</strong> (solo visual, sin cerrar tu sesi&oacute;n).
            </span>
          </span>
          <button
            type="button"
            onClick={() => setPreviewAsCook(false)}
            className="touch-manipulation rounded-full bg-[#E11D48] hover:bg-[#BE123C] px-3.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider text-white cursor-pointer"
          >
            Salir de vista previa
          </button>
        </div>
      )}
      {accessError && <div role="alert" className="m-4 flex flex-wrap items-center gap-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">
        <span>No se pudieron cargar los permisos: {accessError}</span>
        <button type="button" className="min-h-11 rounded-lg border border-red-300 px-3" onClick={() => void refreshAccess()}>Reintentar</button>
      </div>}
      {!accessLoaded && <p role="status" className="m-4 text-sm">Cargando permisos...</p>}
      {mobileViewport && !isPreviewingCook && isLeadershipRole(effectiveProfile.role) && moduleAccess.notas !== "none" && <MondayNotes profile={profile} canEdit={moduleAccess.notas === "edit"} />}
      {(mobileViewport && !isPreviewingCook && (effectiveProfile.role === "admin" || moduleAccess.pedidos !== "none")) && (
        <StockoutAlerts
          canClarify={
            profile.role === "admin" || moduleAccess.pedidos === "edit"
          }
        />
      )}
      {mobileViewport && feedback && <div role={feedback.type === "error" ? "alert" : "status"} className="mx-3 mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#E7E5DE] bg-white p-3 text-sm print:hidden">
        <span>{feedback.message}</span>
        <button type="button" className="min-h-11 min-w-11" aria-label="Cerrar aviso" onClick={() => setFeedback(null)}><X className="h-4 w-4" /></button>
      </div>}
      <input
        ref={openTablePdfInputRef}
        type="file"
        accept="application/pdf"
        className="hidden"
        onChange={(e) => void handleDirectOpenTablePdfChange(e)}
      />

      {/* Vista Mobile-First (< 768px) */}
      {mobileViewport && <MobileServiceView
        profile={profile}
        moduleAccess={moduleAccess}
        realtimeState={realtimeState}
        fecha={fecha}
        turno={turno}
        initialDate={initialDate}
        comandas={comandas}
        upcomingComandas={upcomingComandas}
        menuItems={effectiveMenuItems}
        postresMenuItems={postresMenuItems}
        menuReady={eventMenuLoadedDate === fecha}
        allergyTemplates={allergyTemplates}
        activeEventMenu={activeEventMenu}
        onFechaChange={handleFechaChange}
        onTurnoChange={handleTurnoChange}
        onUpdateComanda={handleUpdateComanda}
        onOpenAssistant={() => { setAssistantVisible(true); setAssistantOpen(true); }}
        onOpenNewModal={() => setShowNewModal(true)}
        onOpenPdfModal={() => openTablePdfInputRef.current?.click()}
        onReloadMenuAndAllergies={reloadMenuAndAllergies}
        onReloadEventMenu={() => reloadEventMenuForDate(fecha)}
        onNotify={notify}
        onAudit={recordAudit}
        onSignOut={handleSignOut}
        onForceSync={() => void syncWorkspaceNow(true)}
        syncing={manualSyncing}
        onOpenChat={() => setChatOpen(true)}
        chatUnreadCount={chatUnreadCount}
        onOpenSunday={isSunday ? () => setDismissedSundayDate(null) : undefined}
      />}

      {/* Vista Escritorio (>= 768px) Sticky App Shell */}
      {!mobileViewport && <div className="hidden md:flex h-dvh w-full overflow-hidden bg-[#F6F5F0] text-[#18181B] print:block print:h-auto print:w-auto print:overflow-visible print:bg-white">
        {!kdsFullscreen && (
          <NavigationSidebar
            items={navItems.filter((item) => moduleAccess[item.id] !== "none")}
            activeSection={effectiveActiveSection}
            onSelect={setActiveSection}
            profile={profile}
            realtimeState={realtimeState}
            presenceCount={fullAccess ? presenceUsers.length : null}
            onSignOut={handleSignOut}
            onNotify={notify}
          />
        )}

        {/* Contenedor derecho fijo */}
        <div className="flex-1 flex flex-col h-dvh overflow-hidden min-w-0 print:h-auto print:overflow-visible">
          <header className="shrink-0 z-30 border-b border-line bg-white px-5 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 print:hidden">
            {/* Izquierda: sección activa + navegación contextual de Fecha / Turno */}
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <div className="min-w-0 pr-1">
                <p className="label-mono leading-none">Le Chique Studio</p>
                <h1 className="mt-1 truncate text-sm font-semibold tracking-tight text-ink">
                  {navItems.find((item) => item.id === effectiveActiveSection)?.label ?? "Operación"}
                </h1>
              </div>

              <div className="flex items-center gap-0.5 rounded-full border border-line bg-surface-2 px-1.5 py-1">
                <button
                  type="button"
                  onClick={() => handleFechaChange(addDays(fecha, -1))}
                  disabled={restrictedPax && fecha <= initialDate}
                  className="transition-studio flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-white hover:text-ink disabled:opacity-30"
                  aria-label="Día anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <OpenTableDatePicker
                  fecha={fecha}
                  minDate={restrictedPax ? initialDate : undefined}
                  onChange={handleFechaChange}
                  formattedLabel={formatSpanishDate(fecha)}
                />
                <button
                  type="button"
                  onClick={() => handleFechaChange(addDays(fecha, 1))}
                  className="transition-studio flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-ink-2 hover:bg-white hover:text-ink"
                  aria-label="Día siguiente"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {/* El turno solo aplica a Comandas, Postres y Caja; Cierre, Histórico, Pedidos y Menú son por día. */}
              {(effectiveActiveSection === "comandas" ||
                effectiveActiveSection === "postres" ||
                effectiveActiveSection === "caja") && (
                <div className="flex items-center gap-2">
                  <div
                    role="group"
                    aria-label="Turno"
                    className="flex items-center rounded-full border border-line bg-track p-1"
                  >
                    {(["todos", ...TURNOS] as Array<Turno | "todos">).map((t) => (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={turno === t}
                        onClick={() => handleTurnoChange(t)}
                        className={`transition-studio min-h-8 cursor-pointer rounded-full px-3 py-1 font-mono text-[10px] uppercase tracking-wider ${
                          turno === t
                            ? "bg-ink font-semibold text-white shadow-xs"
                            : "text-ink-2 hover:text-ink"
                        }`}
                      >
                        {t === "todos" ? "Todos" : t === "evento_privado" ? "Evento" : TURNO_LABELS[t]}
                      </button>
                    ))}
                  </div>
                  {effectiveActiveSection === "caja" && turno === "todos" && (
                    <span className="label-mono normal-case tracking-normal">
                      Caja opera sobre Cena
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Derecha: utilidades globales compactas */}
            <div className="flex flex-wrap items-center gap-2">
              {(effectiveActiveSection === "comandas" || effectiveActiveSection === "postres") && (
                <button
                  type="button"
                  onClick={() => setKdsFullscreen((prev) => !prev)}
                  title={kdsFullscreen ? "Mostrar barra lateral" : "Modo Pase: ocultar barra lateral para más espacio"}
                  aria-pressed={kdsFullscreen}
                  className={`transition-studio flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                    kdsFullscreen
                      ? "border-ink bg-ink text-white"
                      : "border-line bg-white text-ink-2 hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  {kdsFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                  <span className="hidden xl:inline">{kdsFullscreen ? "Salir Pase" : "Modo Pase"}</span>
                </button>
              )}
              {isSunday && profile.role !== "admin" && (
                <button
                  type="button"
                  onClick={() => setDismissedSundayDate(null)}
                  className="transition-studio min-h-10 cursor-pointer rounded-full border border-accent-bright/30 px-3 text-xs font-semibold text-accent-bright hover:bg-rose-50 touch-manipulation"
                >
                  🎲 Modo Domingo
                </button>
              )}
              <button
                type="button"
                onClick={() => void syncWorkspaceNow(true)}
                disabled={manualSyncing}
                title="Sincronizar turno y pantalla ahora"
                aria-label="Sincronizar ahora"
                className="transition-studio flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-white px-3 font-mono text-[11px] font-medium uppercase tracking-wider text-ink-2 hover:bg-surface-2 disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${manualSyncing ? "animate-spin text-accent-bright" : ""}`} />
                <span className="hidden xl:inline">{manualSyncing ? "Sincronizando" : "Actualizar"}</span>
              </button>
              <button
                type="button"
                onClick={() => setChatOpen(true)}
                title="Abrir chat en vivo con usuarios activos"
                aria-label="Abrir chat de servicio"
                className="transition-studio relative flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-white px-3.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink hover:bg-surface-2"
              >
                <MessageSquare className="h-3.5 w-3.5 text-ink-2" />
                <span className="hidden lg:inline">Chat</span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 text-[9px] font-bold text-emerald-900">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-600" />
                  {Math.max(1, presenceUsers.length)}
                </span>
                {chatUnreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-bright px-1 font-mono text-[9px] font-bold text-white shadow-xs">
                    {chatUnreadCount > 9 ? "9+" : chatUnreadCount}
                  </span>
                )}
              </button>

              {!isPreviewingCook && isLeadershipRole(effectiveProfile.role) && moduleAccess.notas !== "none" && (
                <MondayNotes profile={profile} canEdit={moduleAccess.notas === "edit"} placement="inline" />
              )}
              {(!isPreviewingCook && (effectiveProfile.role === "admin" || moduleAccess.pedidos !== "none")) && (
                <StockoutAlerts
                  placement="inline"
                  canClarify={profile.role === "admin" || moduleAccess.pedidos === "edit"}
                />
              )}

              {!assistantVisible && (
                <button
                  type="button"
                  onClick={() => { setAssistantVisible(true); setAssistantOpen(true); }}
                  className="transition-studio min-h-10 cursor-pointer rounded-full border border-line bg-white px-4 text-xs font-semibold text-ink-2 hover:bg-surface-2 touch-manipulation"
                >
                  Bot
                </button>
              )}

              {profile.role === "admin" && (
                <ActionMenu
                  label="Utilidades de administrador"
                  items={[
                    ...(!isPreviewingCook
                      ? [{
                          id: "preview-cook",
                          label: "Ver como Cocinero",
                          icon: <Eye className="h-3.5 w-3.5" />,
                          onSelect: () => {
                            setActiveSection("comandas");
                            setPreviewAsCook(true);
                          },
                        }]
                      : []),
                    ...(isSunday
                      ? [{
                          id: "sunday-mode",
                          label: "🎲 Modo Domingo",
                          onSelect: () => setDismissedSundayDate(null),
                        }]
                      : []),
                  ]}
                />
              )}
            </div>
          </header>

          {/* Barra de herramientas contextual: solo en Pase & Comandas */}
          {effectiveActiveSection === "comandas" && moduleAccess.comandas !== "none" && (fullAccess || !restrictedPax || canDeleteComanda(profile.role)) && (
            <div className="shrink-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface-2 px-5 py-2 print:hidden">
              <p className="label-mono">Herramientas de comandas</p>
              <div className="flex flex-wrap items-center gap-2">
                {fullAccess && (
                  <>
                    <button
                      type="button"
                      disabled={pdfDirectStage !== "idle"}
                      onClick={() => openTablePdfInputRef.current?.click()}
                      className="transition-studio flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full bg-accent-bright px-4 font-mono text-[11px] font-semibold uppercase tracking-wider text-white shadow-card hover:bg-[#BE123C] disabled:opacity-65"
                    >
                      {pdfDirectStage !== "idle" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FileUp className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {pdfDirectStage === "analyzing"
                          ? "Analizando PDF..."
                          : pdfDirectStage === "saving"
                            ? "Guardando turno..."
                            : "+ Subir OpenTable PDF"}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowNewModal(true)}
                      className="transition-studio flex min-h-10 cursor-pointer items-center gap-1 rounded-full border border-line bg-white px-4 font-mono text-[11px] font-medium uppercase tracking-wider text-ink hover:bg-surface-2"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Reserva</span>
                    </button>
                  </>
                )}

                {!restrictedPax && (
                  <div className="relative">
                    <button
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={showPrintMenu}
                      onClick={() => setShowPrintMenu((prev) => !prev)}
                      className="transition-studio flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-white px-4 font-mono text-[11px] font-medium uppercase tracking-wider text-ink hover:bg-surface-2"
                    >
                      <Printer className="h-3.5 w-3.5 text-ink-2" />
                      <span>Imprimir</span>
                      <ChevronDown className="h-3 w-3" />
                    </button>

                    {showPrintMenu && (
                      <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-60 space-y-0.5 rounded-2xl border border-line bg-white p-1.5 shadow-card">
                        {([
                          ["turno3", "Imprimir Comandas 3x Hoja"],
                          ["blank3", "3 en Blanco PDF"],
                          ["briefing", "Hoja de Pre-Briefing"],
                        ] as const).map(([type, label]) => (
                          <button
                            key={type}
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setShowPrintMenu(false);
                              setActiveSection("comandas");
                              setPrintActionTrigger({ type, nonce: Date.now() });
                            }}
                            className="transition-studio min-h-10 w-full cursor-pointer rounded-xl px-3 py-2 text-left text-xs font-medium text-ink hover:bg-surface-2"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {canDeleteComanda(profile.role) && (
                  <ActionMenu
                    label="Más acciones de comandas"
                    items={[
                      {
                        id: "clear-shift",
                        label: "Limpiar turno del día",
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        danger: true,
                        onSelect: () => {
                          if (
                            window.confirm(
                              `¿Limpiar todas las comandas del ${formatSpanishDate(fecha)}? Esta acción no se puede deshacer.`
                            )
                          ) {
                            void handleClearAll();
                          }
                        },
                      },
                    ]}
                  />
                )}
              </div>
            </div>
          )}

          {/* Área de contenido con scroll exclusivo */}
          <main className="flex-1 min-w-0 overflow-y-auto p-4 flex flex-col gap-3.5 print:overflow-visible print:p-0">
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

            {effectiveActiveSection === "comandas" && moduleAccess.comandas !== "none" && (
              <>
              {moduleAccess.comandas !== "edit" && moduleAccess.postres === "edit" && <ReadOnlyComandasTimers comandas={comandas} />}
              <fieldset disabled={moduleAccess.comandas !== "edit"} className="min-w-0 border-0 p-0">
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
                onAutoSaveAllergyTemplates={handleAutoSaveAllergyTemplates}
                accessLevel={moduleAccess.comandas}
              />
              </fieldset>
              </>
            )}

            {moduleAccess.postres !== "none" && effectiveActiveSection === "postres" && (
              <fieldset disabled={moduleAccess.postres !== "edit"} className="min-w-0 border-0 p-0">
              <PostresView
                fecha={fecha}
                turno={turno}
                comandas={comandas}
                menuItems={postresMenuItems}
                canEditModule={moduleAccess.postres === "edit"}
                menuReady={eventMenuLoadedDate === fecha}
                onOpenPdfUpload={() => openTablePdfInputRef.current?.click()}
                onUpdateComanda={handleUpdateComanda}
                onNotify={notify}
              />
              </fieldset>
            )}

            {moduleAccess.pedidos !== "none" && effectiveActiveSection === "pedidos" && (
              <div className="min-w-0">
                <WarehouseOrdersView canEdit={moduleAccess.pedidos === "edit"} isAdmin={effectiveProfile.role === "admin"} />
              </div>
            )}

            {moduleAccess.caja !== "none" && effectiveActiveSection === "caja" && (
              <fieldset disabled={moduleAccess.caja !== "edit"} className="min-w-0 border-0 p-0">
              <div className="rounded-3xl bg-white border border-[#E7E5DE] p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-0 print:p-0 print:shadow-none">
                <ReporteCajaView
                  profile={profile}
                  canEditModule={moduleAccess.caja === "edit"}
                  fecha={fecha}
                  turno={turno}
                  comandas={comandas}
                  onFechaChange={handleFechaChange}
                  onNotify={notify}
                  onAudit={recordAudit}
                />
              </div>
              </fieldset>
            )}

            {moduleAccess.cierre !== "none" && effectiveActiveSection === "cierre" && (
              <fieldset disabled={moduleAccess.cierre !== "edit"} className="min-w-0 border-0 p-0">
              <div className="rounded-3xl bg-white border border-[#E7E5DE] p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:border-0 print:p-0 print:shadow-none">
                <CapturaCierreView
                  profile={profile}
                  initialDate={fecha}
                  comandas={comandas}
                  onFechaChange={handleFechaChange}
                  onNotify={notify}
                  onAudit={recordAudit}
                />
              </div>
              </fieldset>
            )}

            {moduleAccess.historico !== "none" && effectiveActiveSection === "historico" && (
              <div className="rounded-3xl bg-white border border-[#E7E5DE] p-6 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
                <DashboardHistoricoView
                  initialDate={fecha}
                  isAdmin={profile.role === "admin"}
                  onNotify={notify}
                  onOpenInModule={(section, targetDate) => {
                    handleFechaChange(targetDate);
                    setActiveSection(section);
                  }}
                />
              </div>
            )}

            {moduleAccess.menu !== "none" && effectiveActiveSection === "menu" && (
              <fieldset disabled={moduleAccess.menu !== "edit"} className="min-w-0 border-0 p-0">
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
              </fieldset>
            )}
          </main>
          <div className="px-4 sm:px-6 pb-2 flex justify-end print:hidden">
            <span className="font-mono text-[10px] text-[#71717A] tracking-wide">
              Zona horaria activa: {formatTimeZoneLabel(getClientTimeZone())}
            </span>
          </div>
          <EditorialFooter />
        </div>
      </div>}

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

      <ServiceChatDrawer
        open={chatOpen && !showSunday}
        onOpen={() => setChatOpen(true)}
        onClose={() => setChatOpen(false)}
        fecha={fecha}
        profile={profile}
        presenceUsers={presenceUsers}
        comandas={comandas}
        onUnreadChange={setChatUnreadCount}
      />

      <AssistantDrawer
        open={assistantOpen}
        visible={assistantVisible && !showSunday}
        onOpen={() => { setAssistantVisible(true); setAssistantOpen(true); }}
        onClose={() => setAssistantOpen(false)}
        onHide={() => { setAssistantOpen(false); setAssistantVisible(false); }}
        userId={profile.id}
        role={profile.role}
        currentDate={fecha}
        comandasToday={comandas}
        futurePax={upcomingComandas}
        menuItems={effectiveMenuItems}
      />
    </div>
    </TableTimersProvider>
  );
}
