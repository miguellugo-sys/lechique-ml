"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  ImagePlus,
  Lock,
  LogOut,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  Sparkles,
  Unlock,
  UserCheck,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { EditorialFooter } from "@/components/editorial-footer";
import { ModuleSkeleton } from "@/components/ui/module-skeleton";
import { AccessDelegationPanel } from "@/components/ops/access-delegation-panel";
import { WaiterRotationPanel } from "@/components/ops/waiter-rotation-panel";
import { AdminShiftComandasPanel } from "@/components/ops/admin-shift-comandas-panel";
import { TicketDesignerStudio } from "@/components/ops/ticket-designer-studio";
import {
  OperationalRealtimeBadge,
  useOperationalRealtime,
} from "@/components/ops/operational-realtime";
import {
  getWorkspaceAccess,
  type AccessLevel,
} from "@/lib/accessDelegation";
import {
  hydrateAllergyTemplates,
  type RawAllergyTemplateRow,
} from "@/lib/allergyTemplatesPersistence";
import {
  BRAND_LOGO_SLOTS,
  DEFAULT_BRAND_LOGOS,
  fetchBrandLogosFromSupabase,
  saveCachedBrandLogos,
  type BrandLogoSlot,
} from "@/lib/brandLogos";
import {
  formatCancunDateTime,
  isTodayInCancun,
  recordLoginEvent,
  type LoginLogRow,
} from "@/lib/loginLogs";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import { getTodayInTimeZone } from "@/lib/timezone";
import {
  canManageQuotas,
  DEFAULT_ROLE_QUOTAS,
  mergeRoleQuotas,
  ROLE_META,
  type RoleQuotas,
} from "@/lib/roles";
import {
  ACTIVE_ROLES,
  REQUESTABLE_ROLES,
  type AllergyTemplate,
  type AppRole,
  type MenuItem,
  type ProfileRow,
  type UserProfile,
} from "@/types/ops";

const AdminCalendarPanel = dynamic(
  () =>
    import("@/components/ops/admin-calendar-panel").then(
      (m) => m.AdminCalendarPanel
    ),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Calendario..." /> }
);

const GodModeCecosPanel = dynamic(
  () =>
    import("@/components/ops/god-mode-cecos-panel").then(
      (m) => m.GodModeCecosPanel
    ),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Modo Dios..." /> }
);

const MenuAlergiasView = dynamic(
  () =>
    import("@/components/ops/menu-alergias-view").then(
      (m) => m.MenuAlergiasView
    ),
  {
    ssr: false,
    loading: () => <ModuleSkeleton label="Cargando Ingenier\u00eda de Men\u00fa..." />,
  }
);

const ASSIGNABLE_ROLES: readonly AppRole[] = [
  ...REQUESTABLE_ROLES,
  "pendiente",
] as const;

type RegistrationGateMode = "open" | "approval" | "closed";
type AdminFilter = "todos" | "pendiente" | (typeof ACTIVE_ROLES)[number];
type AdminTab =
  | "modo_dios"
  | "calendario"
  | "menu"
  | "comanda"
  | "cuentas"
  | "operacion"
  | "marca";
type EquipoSubTab = "usuarios" | "cupos" | "delegacion" | "auditoria";
type OperacionSubTab = "rotacion" | "turnos";

const MASTER_ADMIN_TABS: { id: AdminTab; label: string; icon: typeof Users }[] = [
  { id: "modo_dios", label: "Modo Dios \u00b7 CeCos", icon: Sparkles },
  { id: "calendario", label: "Calendario", icon: CalendarDays },
  { id: "menu", label: "Ingenier\u00eda de Men\u00fa", icon: BookOpen },
  { id: "comanda", label: "Dise\u00f1ar Comanda", icon: FileText },
  { id: "cuentas", label: "Equipo & Accesos", icon: Users },
  { id: "operacion", label: "Operaci\u00f3n & Meseros", icon: UtensilsCrossed },
  { id: "marca", label: "Marca & Logos", icon: ImagePlus },
];

export default function AdminPage() {
  const router = useRouter();
  const supabase = useMemo(
    () => (isSupabaseConfigured ? getSupabaseClient() : null),
    []
  );

  const [loading, setLoading] = useState(true);
  const [activeAdminTab, setActiveAdminTab] = useState<AdminTab>("modo_dios");
  const [equipoSubTab, setEquipoSubTab] = useState<EquipoSubTab>("usuarios");
  const [operacionSubTab, setOperacionSubTab] =
    useState<OperacionSubTab>("rotacion");
  const [adminProfile, setAdminProfile] = useState<UserProfile | null>(null);
  const [menuAccessLevel, setMenuAccessLevel] = useState<AccessLevel>("edit");
  const realtimeState = useOperationalRealtime(
    adminProfile?.id ?? "admin-loading"
  );

  // Datos de Ingenieria de Menu en Admin
  const [menuDate, setMenuDate] = useState<string>("");
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [allergyTemplates, setAllergyTemplates] = useState<AllergyTemplate[]>(
    []
  );

  // Datos de Equipo & Accesos
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [draftRoles, setDraftRoles] = useState<Record<string, AppRole>>({});
  const [roleQuotas, setRoleQuotas] = useState<RoleQuotas>(DEFAULT_ROLE_QUOTAS);
  const [draftQuotas, setDraftQuotas] =
    useState<RoleQuotas>(DEFAULT_ROLE_QUOTAS);
  const [savingQuotas, setSavingQuotas] = useState(false);
  const [registrationMode, setRegistrationMode] =
    useState<RegistrationGateMode>("approval");
  const [savingGate, setSavingGate] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<AdminFilter>("todos");
  const [refreshing, setRefreshing] = useState(false);
  const [loginLogs, setLoginLogs] = useState<LoginLogRow[]>([]);
  const [loginLogsError, setLoginLogsError] = useState<string | null>(null);
  const [activityTab, setActivityTab] = useState<"general" | "usuario">(
    "general"
  );
  const [activitySearch, setActivitySearch] = useState("");
  const [activityRoleFilter, setActivityRoleFilter] = useState<string>("todos");
  const [selectedUserKey, setSelectedUserKey] = useState<string>("");
  const [brandLogos, setBrandLogos] = useState<Record<BrandLogoSlot, string>>(
    DEFAULT_BRAND_LOGOS
  );
  const [uploadingLogoSlot, setUploadingLogoSlot] =
    useState<BrandLogoSlot | null>(null);
  const [feedback, setFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

  const isMasterAdmin = adminProfile?.role === "admin";
  const visibleTabs = useMemo(
    () =>
      isMasterAdmin
        ? MASTER_ADMIN_TABS
        : MASTER_ADMIN_TABS.filter((t) => t.id === "menu"),
    [isMasterAdmin]
  );

  const notify = useCallback((type: "info" | "error", message: string) => {
    setFeedback({ type, message });
  }, []);

  function selectAdminTab(nextTab: AdminTab) {
    setActiveAdminTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", nextTab);
      window.history.replaceState({}, "", url.toString());
    }
  }

  function handleAdminTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    current: AdminTab
  ) {
    const currentIndex = visibleTabs.findIndex((tab) => tab.id === current);
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight")
      nextIndex = (currentIndex + 1) % visibleTabs.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (currentIndex + visibleTabs.length - 1) % visibleTabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = visibleTabs.length - 1;
    else return;

    event.preventDefault();
    const nextTab = visibleTabs[nextIndex].id;
    selectAdminTab(nextTab);
    document.getElementById(`admin-tab-${nextTab}`)?.focus();
  }

  const fetchMenuAndAllergies = useCallback(async () => {
    if (!supabase) return;
    const [mRes, aRes] = await Promise.all([
      supabase.from("menu_items").select("*").order("orden", { ascending: true }),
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
      : [];
    setMenuItems(nextMenu);
    if (aRes.data) {
      setAllergyTemplates(
        hydrateAllergyTemplates(aRes.data as RawAllergyTemplateRow[], nextMenu)
      );
    }
  }, [supabase]);

  const recordMenuAudit = useCallback(
    async (
      action: string,
      entityId: string | null,
      details: Record<string, unknown>
    ) => {
      if (!supabase || !adminProfile) return;
      await supabase.from("audit_logs").insert({
        actor_id: adminProfile.id,
        actor_email: adminProfile.email,
        actor_role: adminProfile.role,
        action,
        entity: "menu_engineering",
        entity_id: entityId,
        details,
      });
    },
    [adminProfile, supabase]
  );

  const fetchProfiles = useCallback(async () => {
    if (!supabase) return;
    setRefreshing(true);
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, email, nombre, requested_role, role, created_at")
        .order("created_at", { ascending: false });

      if (error) {
        setFeedback({ type: "error", message: error.message });
        return;
      }

      const rows = (data as ProfileRow[]) ?? [];
      setProfiles(rows);
      const nextDrafts: Record<string, AppRole> = {};
      for (const row of rows) {
        nextDrafts[row.id] = row.role;
      }
      setDraftRoles(nextDrafts);
    } finally {
      setRefreshing(false);
    }
  }, [supabase]);

  const fetchLoginLogs = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("login_logs")
      .select("*")
      .order("logged_at", { ascending: false })
      .limit(300);

    if (error) {
      setLoginLogsError(error.message);
      return;
    }
    setLoginLogsError(null);
    setLoginLogs((data as LoginLogRow[]) ?? []);
  }, [supabase]);

  const fetchRegistrationGate = useCallback(async () => {
    if (!supabase) return;
    const rpcRes = await supabase.rpc("get_registration_gate");
    if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === "object") {
      const m = (rpcRes.data as { mode?: string }).mode;
      if (m === "open" || m === "approval" || m === "closed") {
        setRegistrationMode(m);
        return;
      }
    }
    const { data } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "registration_gate")
      .maybeSingle();
    const fallback = (data?.value as { mode?: string } | null)?.mode;
    if (fallback === "open" || fallback === "approval" || fallback === "closed") {
      setRegistrationMode(fallback);
    }
  }, [supabase]);

  const fetchQuotas = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "role_quotas")
      .maybeSingle();

    if (error) {
      setFeedback({
        type: "error",
        message: `No se pudieron cargar los cupos: ${error.message}`,
      });
      return;
    }
    if (data?.value) {
      const merged = mergeRoleQuotas(
        data.value as Partial<Record<string, unknown>>
      );
      setRoleQuotas(merged);
      setDraftQuotas(merged);
    } else {
      setRoleQuotas(DEFAULT_ROLE_QUOTAS);
      setDraftQuotas(DEFAULT_ROLE_QUOTAS);
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;

    async function verifyAdminAndLoad() {
      if (!supabase) {
        router.replace("/login");
        return;
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        await supabase.auth.signOut();
        router.replace("/login");
        return;
      }

      const { data: myProfile, error: profileError } = await supabase
        .from("profiles")
        .select("role, nombre")
        .eq("id", user.id)
        .single();

      const userRole = ACTIVE_ROLES.find((r) => r === myProfile?.role);
      if (profileError || !userRole) {
        await supabase.auth.signOut();
        router.replace("/login");
        return;
      }
      const requestedUrlTab =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("tab")
          : null;

      if (active) setMenuDate((prev) => prev || getTodayInTimeZone());

      if (userRole !== "admin") {
        // Verificar si tiene permiso delegado para Ingenieria de Menu
        const delRes = await supabase.rpc("get_ops_access_delegation");
        const delConfig = (!delRes.error && delRes.data
          ? delRes.data
          : { roles: {}, users: {} }) as unknown as Parameters<typeof getWorkspaceAccess>[0];
        const access = getWorkspaceAccess(delConfig, userRole, user.id, !delRes.error);

        if (access.menu === "none") {
          router.replace("/comandas");
          return;
        }
        if (!active) return;

        setMenuAccessLevel(access.menu);
        setAdminProfile({
          id: user.id,
          email: user.email ?? "",
          nombre:
            typeof myProfile.nombre === "string" && myProfile.nombre.trim()
              ? myProfile.nombre
              : null,
          role: userRole,
        });
        setActiveAdminTab("menu");
        await fetchMenuAndAllergies();
        if (active) setLoading(false);
        return;
      }

      if (!active) return;

      setMenuAccessLevel("edit");
      setAdminProfile({
        id: user.id,
        email: user.email ?? "",
        nombre:
          typeof myProfile.nombre === "string" && myProfile.nombre.trim()
            ? myProfile.nombre
            : null,
        role: "admin",
      });

      const validTab = MASTER_ADMIN_TABS.find((t) => t.id === requestedUrlTab)?.id;
      if (validTab) {
        setActiveAdminTab(validTab);
      }

      const [, , , , , loadedLogos] = await Promise.all([
        fetchMenuAndAllergies(),
        fetchProfiles(),
        fetchQuotas(),
        fetchRegistrationGate(),
        fetchLoginLogs(),
        fetchBrandLogosFromSupabase(supabase),
      ]);
      if (active) {
        setBrandLogos(loadedLogos);
        setLoading(false);
      }
    }

    void verifyAdminAndLoad();

    return () => {
      active = false;
    };
  }, [
    fetchLoginLogs,
    fetchMenuAndAllergies,
    fetchProfiles,
    fetchQuotas,
    fetchRegistrationGate,
    router,
    supabase,
  ]);

  useEffect(() => {
    if (!supabase || !adminProfile || adminProfile.role !== "admin") return;

    const channel = supabase
      .channel("lechique-ops:admin-profiles")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles" },
        () => {
          void fetchProfiles();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [adminProfile, fetchProfiles, supabase]);

  const filteredProfiles = useMemo(() => {
    if (filter === "todos") return profiles;
    return profiles.filter((p) => p.role === filter);
  }, [filter, profiles]);

  const filteredLoginLogs = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return loginLogs.filter((log) => {
      if (activityRoleFilter !== "todos" && log.role !== activityRoleFilter) {
        return false;
      }
      if (!q) return true;
      const name = (log.full_name ?? "").toLowerCase();
      const mail = (log.email ?? "").toLowerCase();
      return name.includes(q) || mail.includes(q);
    });
  }, [activityRoleFilter, activitySearch, loginLogs]);

  const uniqueLogUsers = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        email: string;
        loginCount: number;
        firstAccess: string;
        lastAccess: string;
      }
    >();
    for (const log of loginLogs) {
      const key = (log.email || "").toLowerCase();
      if (!key) continue;
      const existing = map.get(key);
      const isLogin = log.event_type !== "logout";
      if (!existing) {
        map.set(key, {
          key,
          name: log.full_name?.trim() || log.email,
          email: log.email,
          loginCount: isLogin ? 1 : 0,
          firstAccess: log.logged_at,
          lastAccess: log.logged_at,
        });
      } else {
        if (isLogin) existing.loginCount += 1;
        if (log.logged_at < existing.firstAccess)
          existing.firstAccess = log.logged_at;
        if (log.logged_at > existing.lastAccess)
          existing.lastAccess = log.logged_at;
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      b.lastAccess.localeCompare(a.lastAccess)
    );
  }, [loginLogs]);

  const activeUserKey = useMemo(() => {
    if (selectedUserKey && uniqueLogUsers.some((u) => u.key === selectedUserKey)) {
      return selectedUserKey;
    }
    return uniqueLogUsers[0]?.key ?? "";
  }, [selectedUserKey, uniqueLogUsers]);

  const selectedUserSummary = useMemo(
    () => uniqueLogUsers.find((u) => u.key === activeUserKey) ?? null,
    [activeUserKey, uniqueLogUsers]
  );

  const selectedUserLogs = useMemo(
    () =>
      activeUserKey
        ? loginLogs.filter((l) => (l.email || "").toLowerCase() === activeUserKey)
        : [],
    [activeUserKey, loginLogs]
  );

  const pendingCount = useMemo(
    () => profiles.filter((p) => p.role === "pendiente").length,
    [profiles]
  );

  const quotaCounts = useMemo(() => {
    let admin = 0;
    let hostess = 0;
    let gerenteCapitan = 0;
    let sousChef = 0;
    let cocinero = 0;
    let mesero = 0;

    for (const p of profiles) {
      if (p.role === "admin") admin += 1;
      else if (p.role === "hostess") hostess += 1;
      else if (p.role === "gerente_capitan") gerenteCapitan += 1;
      else if (p.role === "sous_chef") sousChef += 1;
      else if (p.role === "cocinero") cocinero += 1;
      else if (p.role === "mesero") mesero += 1;
    }

    return { admin, hostess, gerenteCapitan, sousChef, cocinero, mesero };
  }, [profiles]);

  async function handleChangeRegistrationGate(nextMode: RegistrationGateMode) {
    if (!supabase || !adminProfile || savingGate) return;
    setSavingGate(true);
    setFeedback(null);
    try {
      const rpcRes = await supabase.rpc("set_registration_gate", {
        p_mode: nextMode,
      });
      if (rpcRes.error) {
        const { error: fallbackErr } = await safeSupabaseWrite(supabase, {
          table: "app_settings",
          operation: "upsert",
          onConflict: "key",
          payload: {
            key: "registration_gate",
            value: {
              mode: nextMode,
              updated_by: adminProfile.id,
              updated_at: new Date().toISOString(),
            },
            updated_by: adminProfile.id,
            updated_at: new Date().toISOString(),
          },
        });
        if (fallbackErr) {
          setFeedback({ type: "error", message: fallbackErr });
          return;
        }
      }

      setRegistrationMode(nextMode);
      await supabase.from("audit_logs").insert({
        actor_id: adminProfile.id,
        actor_email: adminProfile.email,
        actor_role: "admin",
        action: "app_settings.registration_gate_updated",
        entity: "app_settings",
        entity_id: "registration_gate",
        details: { mode: nextMode },
      });

      const msg =
        nextMode === "closed"
          ? "Registro bloqueado: ya nadie nuevo puede registrarse."
          : nextMode === "approval"
            ? "Modo con autorizaci\u00f3n activo: todo nuevo registro quedar\u00e1 pendiente hasta que lo autorices."
            : "Registro abierto: las cuentas nuevas entran seg\u00fan los cupos disponibles.";
      setFeedback({ type: "info", message: msg });
    } finally {
      setSavingGate(false);
    }
  }

  async function handleSaveQuotas() {
    if (!supabase || !adminProfile || !canManageQuotas(adminProfile.role))
      return;
    setSavingQuotas(true);
    setFeedback(null);
    try {
      const normalized = mergeRoleQuotas(draftQuotas);
      const valueWithAudit = {
        ...normalized,
        updated_by_id: adminProfile.id,
        updated_by_email: adminProfile.email,
        updated_by_name: adminProfile.nombre ?? adminProfile.email,
      };
      const { error } = await safeSupabaseWrite(supabase, {
        table: "app_settings",
        operation: "upsert",
        onConflict: "key",
        payload: {
          key: "role_quotas",
          value: valueWithAudit,
          updated_by: adminProfile.id,
          updated_by_name: adminProfile.nombre ?? adminProfile.email,
          updated_at: new Date().toISOString(),
        },
      });

      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      setRoleQuotas(normalized);
      setDraftQuotas(normalized);
      await supabase.from("audit_logs").insert({
        actor_id: adminProfile.id,
        actor_email: adminProfile.email,
        actor_role: "admin",
        action: "app_settings.role_quotas_updated",
        entity: "app_settings",
        entity_id: "role_quotas",
        details: normalized,
      });
      setFeedback({
        type: "info",
        message: "Cupos por puesto guardados correctamente en Supabase.",
      });
    } finally {
      setSavingQuotas(false);
    }
  }

  async function handleSaveRole(target: ProfileRow, overrideRole?: AppRole) {
    if (!supabase || !adminProfile) return;
    if (target.role === "admin") return;
    const nextRole = overrideRole ?? draftRoles[target.id] ?? target.role;
    if (!ASSIGNABLE_ROLES.includes(nextRole)) {
      setFeedback({ type: "error", message: "El rol seleccionado no es v\u00e1lido." });
      return;
    }
    if (nextRole === target.role) return;

    if (nextRole !== "pendiente") {
      const currentCount = profiles.filter((p) => p.role === nextRole).length;
      const maxQuota = roleQuotas[nextRole];
      if (currentCount >= maxQuota) {
        setFeedback({
          type: "error",
          message: `Cupo m\u00e1ximo alcanzado para ${ROLE_META[nextRole].label} (${currentCount}/${maxQuota}). Ajusta los cupos en la sub-pesta\u00f1a Cupos.`,
        });
        return;
      }
    }

    setSavingId(target.id);
    setFeedback(null);
    try {
      const { error } = await supabase.rpc("assign_profile_role", {
        p_target_id: target.id,
        p_expected_role: target.role,
        p_new_role: nextRole,
      });

      if (error) {
        setFeedback({ type: "error", message: error.message });
        return;
      }

      await supabase.from("audit_logs").insert({
        actor_id: adminProfile.id,
        actor_email: adminProfile.email,
        actor_role: "admin",
        action: "profile.role_updated",
        entity: "profiles",
        entity_id: target.id,
        details: {
          target_email: target.email,
          from: target.role,
          to: nextRole,
          requested_role: target.requested_role,
        },
      });

      await fetchProfiles();
      setFeedback({
        type: "info",
        message: `Rol de ${target.nombre || target.email} actualizado a ${nextRole}.`,
      });
    } finally {
      setSavingId(null);
    }
  }

  async function handleUploadBrandLogo(slot: BrandLogoSlot, file: File | null) {
    if (!supabase || !adminProfile || adminProfile.role !== "admin" || !file) {
      return;
    }
    setUploadingLogoSlot(slot);
    setFeedback(null);
    try {
      const rawExt = file.name.split(".").pop()?.toLowerCase() || "png";
      const ext = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : "png";
      const filePath = `logos/${slot}-${Date.now()}.${ext}`;

      let usedBucket = "brand-logos";
      let uploadRes = await supabase.storage
        .from(usedBucket)
        .upload(filePath, file, { upsert: true });

      if (uploadRes.error) {
        usedBucket = "comandas-pdfs";
        uploadRes = await supabase.storage
          .from(usedBucket)
          .upload(filePath, file, { upsert: true });
      }

      if (uploadRes.error) {
        setFeedback({
          type: "error",
          message: `No se pudo subir el logo: ${uploadRes.error.message}`,
        });
        return;
      }

      const { data: pubData } = supabase.storage
        .from(usedBucket)
        .getPublicUrl(filePath);
      let nextUrl = pubData?.publicUrl ?? "";

      if (usedBucket === "comandas-pdfs") {
        const { data: signedData } = await supabase.storage
          .from(usedBucket)
          .createSignedUrl(filePath, 60 * 60 * 24 * 365);
        if (signedData?.signedUrl) {
          nextUrl = signedData.signedUrl;
        }
      }

      if (!nextUrl) {
        setFeedback({
          type: "error",
          message: "No se obtuvo la URL p\u00fablica del logo subido.",
        });
        return;
      }

      const nextMap: Record<BrandLogoSlot, string> = {
        ...brandLogos,
        [slot]: nextUrl,
      };

      const { error } = await safeSupabaseWrite(supabase, {
        table: "app_settings",
        operation: "upsert",
        onConflict: "key",
        payload: {
          key: "brand_logos",
          value: nextMap,
          updated_by: adminProfile.id,
          updated_at: new Date().toISOString(),
        },
      });

      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      setBrandLogos(nextMap);
      saveCachedBrandLogos(nextMap);
      setFeedback({
        type: "info",
        message: "Logo actualizado y aplicado en tiempo real.",
      });
    } finally {
      setUploadingLogoSlot(null);
    }
  }

  async function handleResetBrandLogo(slot: BrandLogoSlot) {
    if (!supabase || !adminProfile || adminProfile.role !== "admin") return;
    setUploadingLogoSlot(slot);
    setFeedback(null);
    try {
      const nextMap: Record<BrandLogoSlot, string> = {
        ...brandLogos,
        [slot]: DEFAULT_BRAND_LOGOS[slot],
      };

      const { error } = await safeSupabaseWrite(supabase, {
        table: "app_settings",
        operation: "upsert",
        onConflict: "key",
        payload: {
          key: "brand_logos",
          value: nextMap,
          updated_by: adminProfile.id,
          updated_at: new Date().toISOString(),
        },
      });

      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      setBrandLogos(nextMap);
      saveCachedBrandLogos(nextMap);
      setFeedback({
        type: "info",
        message: "Logo restaurado a su archivo base por defecto.",
      });
    } finally {
      setUploadingLogoSlot(null);
    }
  }

  async function handleSignOut() {
    if (supabase) {
      if (adminProfile) {
        await recordLoginEvent(supabase, {
          userId: adminProfile.id,
          email: adminProfile.email,
          fullName: adminProfile.nombre,
          role: adminProfile.role,
          eventType: "logout",
        });
      }
      await supabase.auth.signOut();
    }
    router.replace("/login");
    router.refresh();
  }

  if (loading || !adminProfile) {
    return (
      <div className="min-h-screen bg-background text-ink flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
        Cargando Consola ML...
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-background text-ink flex flex-col">
      {/* Cabecera Exclusiva con Identidad ML (Sin logos de Le Chique) */}
      <header
        className="bg-white border-b border-line px-4 sm:px-6 flex flex-wrap items-center justify-between gap-3"
        style={{
          paddingTop: "calc(env(safe-area-inset-top) + 10px)",
          paddingBottom: "10px",
        }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="bg-[#141416] rounded-xl px-3 py-1.5 flex items-center gap-2.5 border border-black/10 shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logos/ML.png"
              alt="ML"
              className="h-6 w-auto object-contain select-none"
            />
            <span className="h-3.5 w-px bg-white/20" />
            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-white">
              {isMasterAdmin ? "CONSOLA MAESTRA" : "INGENIER\u00cdA"}
            </span>
          </div>
          <span className="hidden lg:inline-block rounded-lg border border-line bg-surface-2 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-2 shrink-0">
            {isMasterAdmin
              ? "MODO DIOS \u00b7 MULTI-CECO"
              : "ACCESO DELEGADO \u00b7 MEN\u00da"}
          </span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <OperationalRealtimeBadge state={realtimeState} />

          <Link
            href="/comandas"
            className="transition-studio h-9 rounded-lg border border-line bg-white px-3 text-xs font-medium text-ink hover:bg-surface-2 flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Operaci&oacute;n</span>
          </Link>

          <div className="hidden sm:block text-right px-1">
            <p className="truncate text-xs font-semibold leading-tight text-ink">
              {adminProfile.nombre || adminProfile.email}
            </p>
            <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-muted">
              {adminProfile.role}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="transition-studio h-9 rounded-lg border border-line bg-white px-3 text-xs font-medium text-muted hover:text-ink hover:bg-surface-2 flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Barra de navegacion primaria plana */}
      <nav
        className="sticky top-0 z-30 border-b border-line bg-white/95 px-4 py-2 backdrop-blur sm:px-6"
        aria-label="Secciones de Consola Maestra"
      >
        <div
          className={`no-scrollbar mx-auto flex max-w-screen-2xl items-center gap-1 overflow-x-auto ${
            isMasterAdmin ? "xl:grid xl:grid-cols-7" : ""
          }`}
          role="tablist"
          aria-label="Panel de administraci\u00f3n"
        >
          {visibleTabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`admin-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={activeAdminTab === id}
              aria-controls="admin-tabpanel"
              tabIndex={activeAdminTab === id ? 0 : -1}
              onClick={() => selectAdminTab(id)}
              onKeyDown={(event) => handleAdminTabKeyDown(event, id)}
              className={`transition-studio shrink-0 flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                activeAdminTab === id
                  ? "bg-ink text-white font-semibold"
                  : "text-ink-2 hover:bg-surface-2 hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{label}</span>
              {id === "cuentas" && pendingCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 font-mono text-[10px] font-bold ${
                    activeAdminTab === id
                      ? "bg-accent-bright text-white"
                      : "bg-amber-100 text-amber-900"
                  }`}
                >
                  {pendingCount}
                </span>
              )}
            </button>
          ))}
        </div>
      </nav>

      {/* Aviso global limpio */}
      {feedback && (
        <div className="mx-auto w-full max-w-screen-2xl px-4 sm:px-6 pt-4">
          <div
            className={`rounded-xl px-4 py-2.5 border flex items-center justify-between text-xs ${
              feedback.type === "error"
                ? "bg-[#FFF1EE] text-[#C2410C] border-[#FED7AA]"
                : "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.type === "error" ? (
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              )}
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
        </div>
      )}

      <main
        id="admin-tabpanel"
        role="tabpanel"
        aria-labelledby={`admin-tab-${activeAdminTab}`}
        tabIndex={0}
        className="flex-1 min-w-0 py-5 space-y-5"
      >
        {/* 1. MODO DIOS · MULTI-CECO & LOGIN WHITE-LABEL */}
        {activeAdminTab === "modo_dios" && isMasterAdmin && (
          <GodModeCecosPanel adminProfile={adminProfile} onNotify={notify} />
        )}

        {/* 1.5 CALENDARIO MAESTRO EXCLUSIVO ADMIN */}
        {activeAdminTab === "calendario" && isMasterAdmin && (
          <AdminCalendarPanel
            adminProfile={adminProfile}
            profiles={profiles}
            onNotify={notify}
          />
        )}

        {/* 2. INGENIERIA DE MENU (Reubicada desde /comandas) */}
        {activeAdminTab === "menu" && (
          <section className="mx-auto max-w-screen-2xl px-4 sm:px-6 space-y-4">
            <div className="card-studio px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-ink">
                  Ingenier&iacute;a de Men&uacute;, Sub-recetas IA y Plantillas de Alergias
                </h2>
                <p className="text-xs text-muted">
                  Los cambios guardados aqu&iacute; sincronizan de inmediato con Pase &amp; Comandas y Postres.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="admin-menu-date"
                  className="label-mono text-muted"
                >
                  Fecha Men&uacute; Evento:
                </label>
                <input
                  id="admin-menu-date"
                  type="date"
                  value={menuDate}
                  onChange={(e) =>
                    setMenuDate(e.target.value || getTodayInTimeZone())
                  }
                  className="h-9 rounded-lg border border-line bg-white px-2.5 font-mono text-xs text-ink"
                />
              </div>
            </div>

            <fieldset
              disabled={menuAccessLevel !== "edit"}
              className="min-w-0 border-0 p-0"
            >
              <MenuAlergiasView
                fecha={menuDate}
                menuItems={menuItems}
                allergyTemplates={allergyTemplates}
                onReloadMenuAndAllergies={fetchMenuAndAllergies}
                onReloadEventMenu={fetchMenuAndAllergies}
                onNotify={notify}
                onAudit={recordMenuAudit}
              />
            </fieldset>
          </section>
        )}

        {/* 3. DISENAR COMANDA */}
        {activeAdminTab === "comanda" && isMasterAdmin && (
          <TicketDesignerStudio profile={adminProfile} />
        )}

        {/* 4. EQUIPO & ACCESOS (Sub-pestanas limpias sin bloques amontonados) */}
        {activeAdminTab === "cuentas" && isMasterAdmin && (
          <div className="mx-auto max-w-screen-2xl px-4 sm:px-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "usuarios", label: `Usuarios & Candado (${profiles.length})` },
                    { id: "cupos", label: "Cupos por Puesto" },
                    { id: "delegacion", label: "Delegaci\u00f3n de Permisos" },
                    { id: "auditoria", label: `Auditor\u00eda (${loginLogs.length})` },
                  ] as const
                ).map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setEquipoSubTab(st.id)}
                    className={`transition-studio h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                      equipoSubTab === st.id
                        ? "bg-ink text-white font-semibold"
                        : "bg-white border border-line text-ink-2 hover:text-ink"
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              {equipoSubTab === "usuarios" && (
                <button
                  type="button"
                  onClick={() => void fetchProfiles()}
                  className="h-8 rounded-lg border border-line bg-white px-3 text-xs font-medium text-ink hover:bg-surface-2 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
                  />
                  <span>Actualizar</span>
                </button>
              )}
            </div>

            {equipoSubTab === "usuarios" && (
              <div className="space-y-4">
                {/* Candado compacto */}
                <div className="card-studio p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-ink">
                        Candado de Registro en `/login`:
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          registrationMode === "closed"
                            ? "bg-rose-100 text-rose-900 border border-rose-300"
                            : registrationMode === "approval"
                              ? "bg-amber-100 text-amber-950 border border-amber-300"
                              : "bg-emerald-100 text-emerald-900 border border-emerald-300"
                        }`}
                      >
                        {registrationMode === "closed"
                          ? "Bloqueado"
                          : registrationMode === "approval"
                            ? "Requiere tu Autorizaci\u00f3n"
                            : "Abierto por Cupos"}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingGate}
                        onClick={() => void handleChangeRegistrationGate("closed")}
                        className={`h-8 rounded-lg px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          registrationMode === "closed"
                            ? "bg-ink text-white"
                            : "border border-line bg-surface-2 text-ink-2 hover:text-ink"
                        }`}
                      >
                        <Lock className="h-3 w-3 text-accent-bright" />
                        <span>Bloqueado</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingGate}
                        onClick={() => void handleChangeRegistrationGate("approval")}
                        className={`h-8 rounded-lg px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          registrationMode === "approval"
                            ? "bg-ink text-white"
                            : "border border-line bg-surface-2 text-ink-2 hover:text-ink"
                        }`}
                      >
                        <Clock className="h-3 w-3 text-amber-500" />
                        <span>Con Autorizaci&oacute;n</span>
                      </button>
                      <button
                        type="button"
                        disabled={savingGate}
                        onClick={() => void handleChangeRegistrationGate("open")}
                        className={`h-8 rounded-lg px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                          registrationMode === "open"
                            ? "bg-ink text-white"
                            : "border border-line bg-surface-2 text-ink-2 hover:text-ink"
                        }`}
                      >
                        <Unlock className="h-3 w-3 text-emerald-500" />
                        <span>Abierto</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Filtros de usuarios */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilter("todos")}
                    className={`h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                      filter === "todos"
                        ? "bg-ink text-white font-semibold"
                        : "bg-white border border-line text-ink-2 hover:text-ink"
                    }`}
                  >
                    Todos ({profiles.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter("pendiente")}
                    className={`h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                      filter === "pendiente"
                        ? "bg-ink text-white font-semibold"
                        : pendingCount > 0
                          ? "bg-amber-50 border border-amber-300 text-amber-950 font-semibold"
                          : "bg-white border border-line text-ink-2 hover:text-ink"
                    }`}
                  >
                    Pendientes ({pendingCount})
                  </button>
                  {ACTIVE_ROLES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setFilter(r)}
                      className={`h-8 rounded-lg px-2.5 font-mono text-[11px] uppercase cursor-pointer ${
                        filter === r
                          ? "bg-ink text-white font-semibold"
                          : "bg-white border border-line text-ink-2 hover:text-ink"
                      }`}
                    >
                      {ROLE_META[r].label}
                    </button>
                  ))}
                </div>

                {/* Tabla limpia de cuentas */}
                <div className="no-scrollbar card-studio overflow-x-auto">
                  <table className="w-full min-w-[820px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-line bg-surface-2 label-mono">
                        <th className="sticky left-0 z-10 bg-surface-2 py-2.5 px-4">
                          Nombre
                        </th>
                        <th className="py-2.5 px-4">Correo</th>
                        <th className="py-2.5 px-4">Solicitado</th>
                        <th className="py-2.5 px-4">Rol activo</th>
                        <th className="py-2.5 px-4">Alta</th>
                        <th className="py-2.5 px-4 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line text-xs">
                      {filteredProfiles.length === 0 ? (
                        <tr>
                          <td
                            colSpan={6}
                            className="py-10 px-4 text-center text-muted"
                          >
                            No hay usuarios para el filtro seleccionado.
                          </td>
                        </tr>
                      ) : (
                        filteredProfiles.map((userRow) => {
                          const draft = draftRoles[userRow.id] ?? userRow.role;
                          const changed = draft !== userRow.role;

                          return (
                            <tr
                              key={userRow.id}
                              className="hover:bg-surface-2/50 transition-colors"
                            >
                              <td className="sticky left-0 z-10 bg-white py-3 px-4 font-semibold text-ink">
                                {userRow.nombre || "Sin nombre"}
                              </td>
                              <td className="py-3 px-4 font-mono text-[11px] text-ink-2">
                                {userRow.email}
                              </td>
                              <td className="py-3 px-4 font-mono text-[11px] uppercase text-muted">
                                {userRow.requested_role || "\u2014"}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={`rounded-full font-mono text-[10px] uppercase tracking-wider px-2.5 py-0.5 border ${
                                    userRow.role === "pendiente"
                                      ? "border-[#FED7AA] bg-[#FFF1EE] text-[#C2410C]"
                                      : userRow.role === "sous_chef"
                                        ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                                        : "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                                  }`}
                                >
                                  {userRow.role === "sous_chef"
                                    ? "SOUS CHEF"
                                    : userRow.role}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-mono text-[11px] text-muted tabular-nums">
                                {userRow.created_at
                                  ? new Date(
                                      userRow.created_at
                                    ).toLocaleDateString("es-MX", {
                                      timeZone: "America/Cancun",
                                    })
                                  : "\u2014"}
                              </td>
                              <td className="py-3 px-4 text-right">
                                {userRow.role === "admin" ? (
                                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                                    Admin Maestro
                                  </span>
                                ) : (
                                  <div className="inline-flex items-center gap-1.5">
                                    <select
                                      value={draft}
                                      onChange={(e) =>
                                        setDraftRoles((prev) => ({
                                          ...prev,
                                          [userRow.id]: e.target
                                            .value as AppRole,
                                        }))
                                      }
                                      aria-label={`Rol para ${userRow.email}`}
                                      className="h-9 rounded-lg border border-line bg-surface-2 px-2.5 font-mono text-xs uppercase text-ink"
                                    >
                                      {ASSIGNABLE_ROLES.map((r) => (
                                        <option key={r} value={r}>
                                          {ROLE_META[r].label}
                                        </option>
                                      ))}
                                    </select>

                                    <button
                                      type="button"
                                      disabled={
                                        !changed || savingId === userRow.id
                                      }
                                      onClick={() =>
                                        void handleSaveRole(userRow)
                                      }
                                      className="h-9 rounded-lg bg-ink text-white px-3 font-mono text-[10px] font-semibold uppercase hover:bg-zinc-800 disabled:opacity-30 inline-flex items-center gap-1 cursor-pointer"
                                    >
                                      <Shield className="h-3 w-3" />
                                      <span>Guardar</span>
                                    </button>

                                    {userRow.role === "pendiente" ? (
                                      <button
                                        type="button"
                                        disabled={savingId === userRow.id}
                                        onClick={() => {
                                          const reqMatch =
                                            REQUESTABLE_ROLES.find(
                                              (r) =>
                                                r === userRow.requested_role
                                            );
                                          const targetRole: AppRole =
                                            draft !== "pendiente"
                                              ? draft
                                              : (reqMatch ?? "cocinero");
                                          void handleSaveRole(
                                            userRow,
                                            targetRole
                                          );
                                        }}
                                        className="h-9 rounded-lg bg-emerald-700 text-white px-3 font-mono text-[10px] font-semibold uppercase hover:bg-emerald-800 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <CheckCircle2 className="h-3.5 w-3.5" />
                                        <span>Autorizar</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={savingId === userRow.id}
                                        onClick={() =>
                                          void handleSaveRole(
                                            userRow,
                                            "pendiente"
                                          )
                                        }
                                        className="h-9 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 px-2.5 font-mono text-[10px] font-semibold uppercase hover:bg-rose-100 inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Lock className="h-3 w-3" />
                                        <span>Bloquear</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {equipoSubTab === "cupos" && (
              <div className="card-studio p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-ink">
                      Cupos por Puesto &middot; Uso Activo y L&iacute;mites
                    </h2>
                    <p className="text-xs text-muted mt-0.5">
                      Ajusta el l&iacute;mite m&aacute;ximo permitido por rol para nuevos ingresos y cambios.
                    </p>
                  </div>
                  {canManageQuotas(adminProfile.role) && (
                    <button
                      type="button"
                      disabled={savingQuotas}
                      onClick={() => void handleSaveQuotas()}
                      className="transition-studio h-9 rounded-lg bg-ink text-white hover:bg-zinc-800 disabled:opacity-50 px-4 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>
                        {savingQuotas ? "Guardando..." : "Guardar Cupos"}
                      </span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
                  {ACTIVE_ROLES.map((r) => {
                    const currentLimit = draftQuotas[r];
                    const savedLimit = roleQuotas[r];
                    const minLimit = r === "admin" ? 1 : 0;
                    const activeCount =
                      r === "admin"
                        ? quotaCounts.admin
                        : r === "hostess"
                          ? quotaCounts.hostess
                          : r === "gerente_capitan"
                            ? quotaCounts.gerenteCapitan
                            : r === "sous_chef"
                              ? quotaCounts.sousChef
                              : r === "cocinero"
                                ? quotaCounts.cocinero
                                : r === "mesero"
                                  ? quotaCounts.mesero
                                  : profiles.filter((p) => p.role === r).length;
                    const atLimit = savedLimit > 0 && activeCount >= savedLimit;

                    return (
                      <div
                        key={r}
                        className={`rounded-xl border p-3 space-y-2.5 ${
                          r === "admin"
                            ? "border-ink bg-ink text-white"
                            : "border-line bg-surface-2 text-ink"
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-1">
                          <p
                            className={`font-mono text-[10px] uppercase tracking-wider font-semibold truncate ${
                              r === "admin" ? "text-white/80" : "text-ink-2"
                            }`}
                            title={ROLE_META[r].label}
                          >
                            {ROLE_META[r].label}
                          </p>
                          <span
                            className={`font-mono text-xs font-bold tabular-nums shrink-0 ${
                              r === "admin"
                                ? "text-white"
                                : atLimit
                                  ? "text-rose-800"
                                  : "text-ink"
                            }`}
                          >
                            {activeCount}/{savedLimit}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setDraftQuotas((prev) => ({
                                ...prev,
                                [r]: Math.max(minLimit, prev[r] - 1),
                              }))
                            }
                            className={`h-8 w-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                              r === "admin"
                                ? "border-white/20 bg-white/10 text-white"
                                : "border-line bg-white text-ink hover:bg-track"
                            }`}
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <input
                            type="number"
                            min={minLimit}
                            max={99}
                            value={currentLimit}
                            onChange={(e) =>
                              setDraftQuotas((prev) => ({
                                ...prev,
                                [r]: Math.max(
                                  minLimit,
                                  Math.min(99, Number(e.target.value) || 0)
                                ),
                              }))
                            }
                            className={`h-8 w-11 rounded-lg border py-0.5 text-center font-mono text-sm font-bold tabular-nums focus:outline-none ${
                              r === "admin"
                                ? "border-white/25 bg-white/10 text-white"
                                : "border-line bg-white text-ink"
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setDraftQuotas((prev) => ({
                                ...prev,
                                [r]: Math.min(99, prev[r] + 1),
                              }))
                            }
                            className={`h-8 w-8 rounded-lg border flex items-center justify-center cursor-pointer ${
                              r === "admin"
                                ? "border-white/20 bg-white/10 text-white"
                                : "border-line bg-white text-ink hover:bg-track"
                            }`}
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {equipoSubTab === "delegacion" && (
              <AccessDelegationPanel userId={adminProfile.id} profiles={profiles} />
            )}

            {equipoSubTab === "auditoria" && (
              <div className="card-studio p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                  <div className="flex items-center gap-2">
                    <UserCheck className="h-4 w-4 text-ink" />
                    <h2 className="text-sm font-bold text-ink">
                      Registro de Accesos &amp; Actividad (America/Cancun)
                    </h2>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActivityTab("general")}
                      className={`h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                        activityTab === "general"
                          ? "bg-ink text-white"
                          : "border border-line bg-surface-2 text-ink-2"
                      }`}
                    >
                      General ({loginLogs.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivityTab("usuario")}
                      className={`h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                        activityTab === "usuario"
                          ? "bg-ink text-white"
                          : "border border-line bg-surface-2 text-ink-2"
                      }`}
                    >
                      Por Usuario ({uniqueLogUsers.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => void fetchLoginLogs()}
                      className="h-8 w-8 rounded-lg border border-line bg-white flex items-center justify-center text-ink-2 hover:text-ink cursor-pointer"
                      title="Actualizar"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {loginLogsError && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
                    No se pudo consultar `login_logs`: {loginLogsError}
                  </div>
                )}

                {activityTab === "general" ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <div className="relative flex-1 min-w-[220px]">
                        <Search className="h-3.5 w-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={activitySearch}
                          onChange={(e) => setActivitySearch(e.target.value)}
                          placeholder="Buscar por nombre o correo..."
                          className="h-9 w-full rounded-lg border border-line bg-surface-2/60 pl-8 pr-3 text-xs text-ink focus:bg-white focus:outline-none"
                        />
                      </div>
                      <select
                        value={activityRoleFilter}
                        onChange={(e) => setActivityRoleFilter(e.target.value)}
                        className="h-9 rounded-lg border border-line bg-white px-3 font-mono text-xs uppercase text-ink"
                      >
                        <option value="todos">Todos los roles</option>
                        {ACTIVE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_META[r].label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-line">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-line bg-surface-2 label-mono">
                            <th className="py-2.5 px-3.5">Nombre</th>
                            <th className="py-2.5 px-3.5">Correo</th>
                            <th className="py-2.5 px-3.5">Rol</th>
                            <th className="py-2.5 px-3.5">Fecha y hora</th>
                            <th className="py-2.5 px-3.5">Evento</th>
                            <th className="py-2.5 px-3.5">Estado</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {filteredLoginLogs.length === 0 ? (
                            <tr>
                              <td
                                colSpan={6}
                                className="py-8 text-center text-muted"
                              >
                                Sin registros para este filtro.
                              </td>
                            </tr>
                          ) : (
                            filteredLoginLogs.map((log, idx) => {
                              const userKey = log.email.toLowerCase();
                              const displayName =
                                log.full_name?.trim() || log.email;
                              const activeToday = isTodayInCancun(log.logged_at);
                              return (
                                <tr
                                  key={
                                    log.id ?? `${log.email}-${log.logged_at}-${idx}`
                                  }
                                  className="hover:bg-surface-2/50"
                                >
                                  <td className="py-2.5 px-3.5 font-medium">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedUserKey(userKey);
                                        setActivityTab("usuario");
                                      }}
                                      className="text-left text-ink hover:underline font-semibold cursor-pointer"
                                    >
                                      {displayName}
                                    </button>
                                  </td>
                                  <td className="py-2.5 px-3.5 font-mono text-[11px] text-ink-2">
                                    {log.email}
                                  </td>
                                  <td className="py-2.5 px-3.5 font-mono text-[11px] uppercase">
                                    {log.role || "\u2014"}
                                  </td>
                                  <td className="py-2.5 px-3.5 font-mono text-[11px] text-ink">
                                    {formatCancunDateTime(log.logged_at)}
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    <span
                                      className={`inline-flex rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${
                                        log.event_type === "logout"
                                          ? "bg-zinc-100 text-zinc-700 border border-zinc-200"
                                          : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                      }`}
                                    >
                                      {log.event_type === "logout"
                                        ? "Salida"
                                        : "Ingreso"}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3.5">
                                    <span
                                      className={`inline-flex rounded-full px-2 py-0.5 font-mono text-[10px] ${
                                        activeToday
                                          ? "bg-amber-50 text-amber-900 border border-amber-200 font-semibold"
                                          : "bg-surface-2 text-muted border border-line"
                                      }`}
                                    >
                                      {activeToday ? "Activo hoy" : "Hist\u00f3rico"}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <select
                      value={activeUserKey}
                      onChange={(e) => setSelectedUserKey(e.target.value)}
                      className="h-9 min-w-[260px] rounded-lg border border-line bg-white px-3 text-xs font-medium text-ink"
                    >
                      {uniqueLogUsers.map((u) => (
                        <option key={u.key} value={u.key}>
                          {u.name} ({u.email}) \u2014 {u.loginCount} ingreso(s)
                        </option>
                      ))}
                    </select>

                    {selectedUserSummary && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="rounded-xl border border-line bg-surface-2 p-3">
                          <p className="label-mono">Ingresos acumulados</p>
                          <p className="font-mono text-lg font-bold text-ink mt-1">
                            {selectedUserSummary.loginCount}
                          </p>
                        </div>
                        <div className="rounded-xl border border-line bg-surface-2 p-3">
                          <p className="label-mono">&Uacute;ltimo acceso</p>
                          <p className="font-mono text-xs font-semibold text-ink mt-1.5">
                            {formatCancunDateTime(selectedUserSummary.lastAccess)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-line bg-surface-2 p-3">
                          <p className="label-mono">Primer acceso</p>
                          <p className="font-mono text-xs font-semibold text-ink mt-1.5">
                            {formatCancunDateTime(selectedUserSummary.firstAccess)}
                          </p>
                        </div>
                      </div>
                    )}

                    <div className="overflow-x-auto rounded-xl border border-line">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-line bg-surface-2 label-mono">
                            <th className="py-2.5 px-3.5">Fecha y hora</th>
                            <th className="py-2.5 px-3.5">Evento</th>
                            <th className="py-2.5 px-3.5">Rol</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {selectedUserLogs.map((log, idx) => (
                            <tr
                              key={log.id ?? `${log.logged_at}-${idx}`}
                              className="hover:bg-surface-2/50"
                            >
                              <td className="py-2.5 px-3.5 font-mono text-ink">
                                {formatCancunDateTime(log.logged_at)}
                              </td>
                              <td className="py-2.5 px-3.5">
                                {log.event_type === "logout"
                                  ? "Cierre de sesi\u00f3n"
                                  : "Inicio de sesi\u00f3n"}
                              </td>
                              <td className="py-2.5 px-3.5 font-mono uppercase">
                                {log.role || "\u2014"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* 5. OPERACION & MESEROS (Sub-pestanas limpias) */}
        {activeAdminTab === "operacion" && isMasterAdmin && (
          <div className="space-y-4">
            <div className="mx-auto max-w-screen-2xl px-4 sm:px-6">
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3">
                <button
                  type="button"
                  onClick={() => setOperacionSubTab("rotacion")}
                  className={`transition-studio h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                    operacionSubTab === "rotacion"
                      ? "bg-ink text-white font-semibold"
                      : "bg-white border border-line text-ink-2 hover:text-ink"
                  }`}
                >
                  Rotaci&oacute;n de Meseros
                </button>
                <button
                  type="button"
                  onClick={() => setOperacionSubTab("turnos")}
                  className={`transition-studio h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
                    operacionSubTab === "turnos"
                      ? "bg-ink text-white font-semibold"
                      : "bg-white border border-line text-ink-2 hover:text-ink"
                  }`}
                >
                  Comandas por Turno
                </button>
              </div>
            </div>

            {operacionSubTab === "rotacion" ? (
              <WaiterRotationPanel userId={adminProfile.id} />
            ) : (
              <AdminShiftComandasPanel profile={adminProfile} />
            )}
          </div>
        )}

        {/* 6. MARCA & LOGOS (Pestana dedicada limpia) */}
        {activeAdminTab === "marca" && isMasterAdmin && (
          <section className="mx-auto max-w-screen-2xl px-4 sm:px-6">
            <div className="card-studio p-5 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-ink">
                  Identidad &amp; Logos Base del Sistema
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Reemplaza logos en tiempo real (PNG, JPG, WEBP o SVG) para cabeceras operativas, splash y asistente.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {BRAND_LOGO_SLOTS.map((meta) => {
                  const currentUrl =
                    brandLogos[meta.slot] || DEFAULT_BRAND_LOGOS[meta.slot];
                  const isCustom = currentUrl !== DEFAULT_BRAND_LOGOS[meta.slot];
                  const isBusy = uploadingLogoSlot === meta.slot;
                  return (
                    <div
                      key={meta.slot}
                      className="rounded-xl border border-line bg-surface-2/60 p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-ink">
                            {meta.title}
                          </p>
                          <span
                            className={`rounded-full px-2 py-0.5 font-mono text-[9px] uppercase ${
                              isCustom
                                ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                : "bg-white text-muted border border-line"
                            }`}
                          >
                            {isCustom ? "Personalizado" : "Base"}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted leading-snug">
                          {meta.description}
                        </p>

                        <div
                          className={`h-24 rounded-xl border border-line flex items-center justify-center p-3 overflow-hidden ${
                            meta.previewBg === "dark"
                              ? "bg-[#141417]"
                              : "bg-white"
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={currentUrl}
                            alt={meta.title}
                            className="max-h-full max-w-full object-contain select-none"
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <label className="flex-1 h-9 rounded-lg bg-ink text-white px-3 text-xs font-semibold hover:bg-zinc-800 flex items-center justify-center cursor-pointer transition-colors">
                          <span>{isBusy ? "Subiendo..." : "Subir logo"}</span>
                          <input
                            type="file"
                            accept="image/*"
                            disabled={isBusy}
                            className="hidden"
                            onChange={(e) => {
                              const f = e.target.files?.[0] ?? null;
                              e.target.value = "";
                              void handleUploadBrandLogo(meta.slot, f);
                            }}
                          />
                        </label>

                        <button
                          type="button"
                          disabled={isBusy || !isCustom}
                          onClick={() => void handleResetBrandLogo(meta.slot)}
                          className="h-9 rounded-lg border border-line bg-white px-3 text-xs font-medium text-ink-2 hover:text-ink disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Base</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}
      </main>
      <EditorialFooter />
    </div>
  );
}