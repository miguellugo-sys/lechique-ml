"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Lock,
  Unlock,
  ImagePlus,
  LogOut,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { EditorialFooter } from "@/components/editorial-footer";
import { AccessDelegationPanel } from "@/components/ops/access-delegation-panel";
import { WaiterRotationPanel } from "@/components/ops/waiter-rotation-panel";
import { AdminShiftComandasPanel } from "@/components/ops/admin-shift-comandas-panel";
import { TicketDesignerStudio } from "@/components/ops/ticket-designer-studio";
import { OperationalRealtimeBadge, useOperationalRealtime } from "@/components/ops/operational-realtime";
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
  type AppRole,
  type ProfileRow,
  type UserProfile,
} from "@/types/ops";

const ASSIGNABLE_ROLES: readonly AppRole[] = [
  ...REQUESTABLE_ROLES,
  "pendiente",
] as const;

type RegistrationGateMode = "open" | "approval" | "closed";
type AdminFilter = "todos" | "pendiente" | (typeof ACTIVE_ROLES)[number];
type AdminTab = "cuentas" | "delegacion" | "auditoria" | "meseros" | "comanda";

const ADMIN_TABS: { id: AdminTab; label: string; icon: typeof Users }[] = [
  { id: "cuentas", label: "Cupos y Cuentas", icon: Users },
  { id: "delegacion", label: "Delegación de Accesos", icon: Shield },
  { id: "auditoria", label: "Auditoría de Accesos", icon: UserCheck },
  { id: "meseros", label: "Comandas & Meseros", icon: Users },
  { id: "comanda", label: "Diseñar Comanda", icon: Users },
];

export default function AdminPage() {
  const router = useRouter();
  const supabase = useMemo(
    () => (isSupabaseConfigured ? getSupabaseClient() : null),
    []
  );

  const [loading, setLoading] = useState(true);
  const [activeAdminTab, setActiveAdminTab] = useState<AdminTab>("cuentas");
  const [adminProfile, setAdminProfile] = useState<UserProfile | null>(null);
  const realtimeState = useOperationalRealtime(adminProfile?.id ?? "admin-loading");
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [draftRoles, setDraftRoles] = useState<Record<string, AppRole>>({});
  const [roleQuotas, setRoleQuotas] = useState<RoleQuotas>(DEFAULT_ROLE_QUOTAS);
  const [draftQuotas, setDraftQuotas] = useState<RoleQuotas>(DEFAULT_ROLE_QUOTAS);
  const [savingQuotas, setSavingQuotas] = useState(false);
  const [registrationMode, setRegistrationMode] = useState<RegistrationGateMode>("approval");
  const [savingGate, setSavingGate] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<AdminFilter>("todos");
  const [refreshing, setRefreshing] = useState(false);
  const [loginLogs, setLoginLogs] = useState<LoginLogRow[]>([]);
  const [loginLogsError, setLoginLogsError] = useState<string | null>(null);
  const [activityTab, setActivityTab] = useState<"general" | "usuario">("general");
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

  function handleAdminTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, current: AdminTab) {
    const currentIndex = ADMIN_TABS.findIndex((tab) => tab.id === current);
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % ADMIN_TABS.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex + ADMIN_TABS.length - 1) % ADMIN_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = ADMIN_TABS.length - 1;
    else return;

    event.preventDefault();
    const nextTab = ADMIN_TABS[nextIndex].id;
    setActiveAdminTab(nextTab);
    document.getElementById(`admin-tab-${nextTab}`)?.focus();
  }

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
      setFeedback({ type: "error", message: `No se pudieron cargar los cupos: ${error.message}` });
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

      if (profileError || !myProfile?.role || myProfile.role === "pendiente") {
        await supabase.auth.signOut();
        router.replace("/login");
        return;
      }

      if (myProfile.role !== "admin") {
        router.replace("/comandas");
        return;
      }

      if (!active) return;

      setAdminProfile({
        id: user.id,
        email: user.email ?? "",
        nombre:
          typeof myProfile.nombre === "string" && myProfile.nombre.trim()
            ? myProfile.nombre
            : null,
        role: "admin",
      });

      const [, , , , loadedLogos] = await Promise.all([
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
  }, [fetchLoginLogs, fetchProfiles, fetchQuotas, fetchRegistrationGate, router, supabase]);

  useEffect(() => {
    if (!supabase || !adminProfile) return;

    const channel = supabase
      .channel("lechique-ops:admin-profiles")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles" },
        () => {
          void fetchProfiles();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "app_settings", filter: "key=eq.role_quotas" },
        () => { void fetchQuotas(); }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "app_settings", filter: "key=eq.registration_gate" },
        () => { void fetchRegistrationGate(); }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [adminProfile, fetchProfiles, fetchQuotas, fetchRegistrationGate, supabase]);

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
        if (log.logged_at < existing.firstAccess) existing.firstAccess = log.logged_at;
        if (log.logged_at > existing.lastAccess) existing.lastAccess = log.logged_at;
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
    if (!supabase || !adminProfile || !canManageQuotas(adminProfile.role)) return;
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
      setFeedback({ type: "error", message: "El rol seleccionado no es válido." });
      return;
    }
    if (nextRole === target.role) return;

    if (nextRole !== "pendiente") {
      const currentCount = profiles.filter((p) => p.role === nextRole).length;
      const maxQuota = roleQuotas[nextRole];
      if (currentCount >= maxQuota) {
        setFeedback({
          type: "error",
          message: `Cupo máximo alcanzado para ${ROLE_META[nextRole].label} (${currentCount}/${maxQuota}). Ajusta los cupos arriba si deseas ampliar el límite.`,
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
          message: "No se obtuvo la URL pública del logo subido.",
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
        message: "Logo actualizado y aplicado en tiempo real en toda la plataforma.",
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
      <div className="min-h-screen bg-[#F6F5F0] text-[#18181B] flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
        Verificando acceso de administración...
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-[#F6F5F0] text-[#18181B] flex flex-col">
      {/* Header */}
      <header className="bg-[#FAF9F5] border-b border-[#E7E5DE] px-3 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-2" style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)", paddingBottom: "12px" }}>
        <div className="flex items-center gap-4 min-w-0">
          <div className="bg-[#18181B] rounded-2xl px-3.5 py-2">
            <BrandLogos contextLabel="ADMIN" variant="dark" />
          </div>
          <span className="hidden xl:inline-block rounded-full border border-[#E7E5DE] bg-white px-3.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A] shrink-0">
            EQUIPO &amp; ACCESOS
          </span>
        </div>

        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 sm:gap-3">
          <OperationalRealtimeBadge state={realtimeState} />

          <Link
            href="/comandas"
            className="min-h-10 rounded-full border border-[#E7E5DE] bg-white px-2.5 sm:px-4 py-1.5 font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.1em] sm:tracking-[0.14em] text-[#18181B] hover:bg-[#EFECE4] transition-all flex items-center gap-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Studio</span>
          </Link>

          <div className="max-w-[84px] min-w-0 text-right sm:max-w-none">
            <p className="truncate text-[10px] sm:text-xs font-medium leading-tight text-[#18181B]">
              {adminProfile.nombre || adminProfile.email}
            </p>
            <p className="font-mono text-[9px] sm:text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              Admin
            </p>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-10 rounded-full border border-[#E7E5DE] bg-white px-2.5 sm:px-4 py-1.5 font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.1em] sm:tracking-[0.14em] text-[#71717A] hover:text-[#18181B] hover:bg-[#EFECE4] transition-all flex items-center gap-1"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      <nav className="sticky top-0 z-30 border-b border-line bg-[#F6F5F0]/95 px-3 py-2 backdrop-blur sm:px-6" aria-label="Secciones de Equipo & Accesos">
        <div
          className="no-scrollbar mx-auto flex max-w-screen-2xl items-center gap-1 overflow-x-auto rounded-2xl border border-line bg-white p-1 md:grid md:grid-cols-5"
          role="tablist"
          aria-label="Panel de administración"
        >
          {ADMIN_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`admin-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={activeAdminTab === id}
              aria-controls="admin-tabpanel"
              tabIndex={activeAdminTab === id ? 0 : -1}
              onClick={() => setActiveAdminTab(id)}
              onKeyDown={(event) => handleAdminTabKeyDown(event, id)}
              className={`transition-studio shrink-0 flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-center font-mono text-[10px] uppercase leading-tight tracking-wide cursor-pointer sm:min-h-11 sm:text-xs ${
                activeAdminTab === id
                  ? "bg-ink font-semibold text-white shadow-2xs"
                  : "text-ink-2 hover:bg-surface-2 hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{label}</span>
            </button>
          ))}
        </div>
      </nav>

      <main
        id="admin-tabpanel"
        role="tabpanel"
        aria-labelledby={`admin-tab-${activeAdminTab}`}
        tabIndex={0}
        className="flex-1 min-w-0 space-y-4 py-4 sm:py-6"
      >
            {activeAdminTab === "cuentas" && (
        <section className="px-3 sm:px-6">
          <div className="rounded-3xl border border-[#E7E5DE] bg-white p-4 sm:p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-mono text-xs uppercase tracking-[0.16em] font-bold text-[#18181B]">
                    Candado de Registro &amp; Autorizaci&oacute;n de Acceso
                  </h2>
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
                      ? "Bloqueado \u00b7 Nadie se registra"
                      : registrationMode === "approval"
                        ? "Con tu Autorizaci\u00f3n"
                        : "Abierto por Cupos"}
                  </span>
                </div>
                <p className="text-xs text-[#71717A]">
                  Prende o apaga el registro de cuentas nuevas, o haz que esperen tu aprobaci&oacute;n antes de entrar a la app.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {pendingCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilter("pendiente")}
                    className="min-h-10 rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-amber-950 hover:bg-amber-100 cursor-pointer"
                  >
                    {pendingCount} esperando autorizaci&oacute;n &rarr;
                  </button>
                )}

                <button
                  type="button"
                  disabled={savingGate}
                  onClick={() =>
                    void handleChangeRegistrationGate(
                      registrationMode === "closed" ? "approval" : "closed"
                    )
                  }
                  className={`min-h-10 rounded-full px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                    registrationMode === "closed"
                      ? "bg-emerald-700 text-white hover:bg-emerald-800"
                      : "bg-[#E11D48] text-white hover:bg-[#BE123C]"
                  }`}
                >
                  {registrationMode === "closed" ? (
                    <>
                      <Unlock className="h-3.5 w-3.5" />
                      <span>Prender Registro (Con Autorizaci&oacute;n)</span>
                    </>
                  ) : (
                    <>
                      <Lock className="h-3.5 w-3.5" />
                      <span>Apagar / Bloquear Registro</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={savingGate}
                onClick={() => void handleChangeRegistrationGate("closed")}
                className={`rounded-2xl border p-3.5 text-left transition-all cursor-pointer ${
                  registrationMode === "closed"
                    ? "border-[#18181B] bg-[#18181B] text-white shadow-sm"
                    : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]/40"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase">
                    <Lock className="h-3.5 w-3.5 text-[#E11D48]" />
                    <span>1. Bloqueado (Cerrado)</span>
                  </span>
                  {registrationMode === "closed" && (
                    <span className="font-mono text-[9px] uppercase bg-white/15 px-2 py-0.5 rounded-full">
                      Activo
                    </span>
                  )}
                </div>
                <p
                  className={`mt-1 text-xs ${
                    registrationMode === "closed" ? "text-white/75" : "text-[#71717A]"
                  }`}
                >
                  Nadie nuevo puede registrarse. Solo entran las cuentas que ya est&aacute;n dadas de alta.
                </p>
              </button>

              <button
                type="button"
                disabled={savingGate}
                onClick={() => void handleChangeRegistrationGate("approval")}
                className={`rounded-2xl border p-3.5 text-left transition-all cursor-pointer ${
                  registrationMode === "approval"
                    ? "border-[#18181B] bg-[#18181B] text-white shadow-sm"
                    : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]/40"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase">
                    <Clock className="h-3.5 w-3.5 text-amber-400" />
                    <span>2. Esperar mi Autorizaci&oacute;n</span>
                  </span>
                  {registrationMode === "approval" && (
                    <span className="font-mono text-[9px] uppercase bg-white/15 px-2 py-0.5 rounded-full">
                      Activo
                    </span>
                  )}
                </div>
                <p
                  className={`mt-1 text-xs ${
                    registrationMode === "approval" ? "text-white/75" : "text-[#71717A]"
                  }`}
                >
                  Pueden enviar solicitud, pero quedan bloqueados en Pendientes hasta que los autorices abajo.
                </p>
              </button>

              <button
                type="button"
                disabled={savingGate}
                onClick={() => void handleChangeRegistrationGate("open")}
                className={`rounded-2xl border p-3.5 text-left transition-all cursor-pointer ${
                  registrationMode === "open"
                    ? "border-[#18181B] bg-[#18181B] text-white shadow-sm"
                    : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]/40"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase">
                    <Unlock className="h-3.5 w-3.5 text-emerald-400" />
                    <span>3. Abierto por Cupos</span>
                  </span>
                  {registrationMode === "open" && (
                    <span className="font-mono text-[9px] uppercase bg-white/15 px-2 py-0.5 rounded-full">
                      Activo
                    </span>
                  )}
                </div>
                <p
                  className={`mt-1 text-xs ${
                    registrationMode === "open" ? "text-white/75" : "text-[#71717A]"
                  }`}
                >
                  Los nuevos registros entran directo mientras haya cupo disponible en el puesto elegido.
                </p>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Panel único integrado: Cupos activos + Control -/+ por puesto */}
      {activeAdminTab === "cuentas" && (
        <section className="px-3 sm:px-6">
          <div className="card-studio p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="label-mono font-bold text-ink">
                  Cupos por Puesto · Uso Activo y Límites
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  Visualiza usuarios activos por rol y ajusta el límite máximo en un solo panel.
                </p>
              </div>
              {canManageQuotas(adminProfile.role) && (
                <button
                  type="button"
                  disabled={savingQuotas}
                  onClick={() => void handleSaveQuotas()}
                  className="transition-studio min-h-10 rounded-full bg-ink text-white hover:bg-[#27272A] disabled:opacity-50 px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{savingQuotas ? "Guardando..." : "Guardar Cupos"}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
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
                    className={`rounded-xl border p-2.5 space-y-2 ${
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

                    {canManageQuotas(adminProfile.role) && (
                      <div className="flex items-center justify-between gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setDraftQuotas((prev) => ({
                              ...prev,
                              [r]: Math.max(minLimit, prev[r] - 1),
                            }))
                          }
                          className={`h-8 w-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                            r === "admin"
                              ? "border-white/20 bg-white/10 text-white hover:bg-white/20"
                              : "border-line bg-white text-ink hover:bg-track"
                          }`}
                          aria-label={`Reducir cupo de ${ROLE_META[r].label}`}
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
                              ? "border-white/25 bg-white/10 text-white focus:border-white"
                              : "border-line bg-white text-ink focus:border-ink"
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
                          className={`h-8 w-8 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                            r === "admin"
                              ? "border-white/20 bg-white/10 text-white hover:bg-white/20"
                              : "border-line bg-white text-ink hover:bg-track"
                          }`}
                          aria-label={`Aumentar cupo de ${ROLE_META[r].label}`}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {activeAdminTab === "delegacion" && adminProfile.role === "admin" && (
        <AccessDelegationPanel userId={adminProfile.id} profiles={profiles} />
      )}
      {activeAdminTab === "meseros" && adminProfile.role === "admin" && <>
        <WaiterRotationPanel userId={adminProfile.id} />
        <AdminShiftComandasPanel profile={adminProfile} />
      </>}
      {activeAdminTab === "comanda" && adminProfile.role === "admin" && <TicketDesignerStudio profile={adminProfile} />}

      {/* Filter Bar */}
      {activeAdminTab === "cuentas" && (
      <section className="px-3 sm:px-6 pt-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE]">
          <button
            type="button"
            onClick={() => setFilter("todos")}
            className={`rounded-full px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              filter === "todos"
                ? "bg-[#18181B] text-white font-semibold"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            Todos ({profiles.length})
          </button>

          <button
            type="button"
            onClick={() => setFilter("pendiente")}
            className={`rounded-full px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              filter === "pendiente"
                ? "bg-[#18181B] text-white font-semibold"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            Pendientes ({pendingCount})
          </button>

          {ACTIVE_ROLES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setFilter(r)}
              className={`rounded-full px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
                filter === r
                  ? "bg-[#18181B] text-white font-semibold"
                  : "text-[#71717A] hover:text-[#18181B]"
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void fetchProfiles()}
          className="rounded-full border border-[#E7E5DE] bg-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider text-[#18181B] hover:bg-[#EFECE4] transition-all flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          <span>Actualizar</span>
        </button>
      </section>
      )}

      {activeAdminTab === "cuentas" && feedback && (
        <div className="px-3 sm:px-6 pt-4">
          <div
            className={`rounded-2xl px-4 py-3 border flex items-center justify-between text-xs ${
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

      {/* Users Table */}
      {activeAdminTab === "cuentas" && (
        <section className="space-y-4 px-3 sm:px-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#18181B]" />
            <h1 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B]">
              Cuentas registradas en profiles
            </h1>
          </div>
          <span className="font-mono text-[11px] text-[#71717A] tabular-nums">
            {filteredProfiles.length} usuarios
          </span>
        </div>

        <div className="no-scrollbar rounded-2xl border border-[#E7E5DE] bg-white shadow-[0_2px_12px_rgba(20,20,20,0.04)] overflow-x-auto">
          <table className="w-full min-w-[820px] text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
                <th className="sticky left-0 z-10 bg-[#FAF9F5] py-3 px-4">Nombre</th>
                <th className="py-3 px-4">Correo</th>
                <th className="py-3 px-4">Puesto solicitado</th>
                <th className="py-3 px-4">Rol activo</th>
                <th className="py-3 px-4">Fecha de registro</th>
                <th className="py-3 px-4 text-right">Asignación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-xs">
              {filteredProfiles.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-10 px-4 text-center text-[#71717A]"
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
                      className="hover:bg-[#FAF9F5] transition-colors"
                    >
                      <td className="sticky left-0 z-10 bg-white py-3.5 px-4 font-medium text-[#18181B]">
                        {userRow.nombre || "Sin nombre"}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#52525B]">
                        {userRow.email}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] uppercase text-[#71717A]">
                        {userRow.requested_role || "—"}
                      </td>
                      <td className="py-3.5 px-4">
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
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#71717A] tabular-nums">
                        {userRow.created_at
                          ? new Date(userRow.created_at).toLocaleDateString(
                              "es-MX", { timeZone: "America/Cancun" }
                            )
                          : "—"}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {userRow.role === "admin" ? (
                          <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                            Cupo único bloqueado
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-2">
                            <select
                              value={draft}
                              onChange={(e) =>
                                setDraftRoles((prev) => ({
                                  ...prev,
                                  [userRow.id]: e.target.value as AppRole,
                                }))
                              }
                              aria-label={`Rol para ${userRow.email}`}
                              className="min-h-11 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 font-mono text-base uppercase tracking-wider text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 sm:text-xs"
                            >
                              {ASSIGNABLE_ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {r.toUpperCase()} ({ROLE_META[r].label})
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              disabled={!changed || savingId === userRow.id}
                              onClick={() => void handleSaveRole(userRow)}
                              className="min-h-11 rounded-full bg-[#18181B] text-white px-4 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-[#27272A] disabled:opacity-30 transition-all flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <Shield className="h-3 w-3" />
                              <span>
                                {savingId === userRow.id
                                  ? "GUARDANDO..."
                                  : "GUARDAR ROL"}
                              </span>
                            </button>

                            {userRow.role === "pendiente" ? (
                              <button
                                type="button"
                                disabled={savingId === userRow.id}
                                onClick={() => {
                                  const reqMatch = REQUESTABLE_ROLES.find(
                                    (r) => r === userRow.requested_role
                                  );
                                  const targetRole: AppRole =
                                    draft !== "pendiente"
                                      ? draft
                                      : (reqMatch ?? "cocinero");
                                  void handleSaveRole(userRow, targetRole);
                                }}
                                title="Autorizar acceso inmediato"
                                className="min-h-11 rounded-full bg-emerald-700 text-white px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-emerald-800 disabled:opacity-40 transition-all flex items-center gap-1 cursor-pointer"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Autorizar</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={savingId === userRow.id}
                                onClick={() => void handleSaveRole(userRow, "pendiente")}
                                title="Bloquear acceso de este usuario (pasa a Pendiente)"
                                className="min-h-11 rounded-full border border-rose-200 bg-rose-50 text-rose-800 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-rose-100 disabled:opacity-40 transition-all flex items-center gap-1 cursor-pointer"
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

        {/* Registro de Accesos & Actividad (Solo Admin) */}
        </section>
      )}

        {activeAdminTab === "auditoria" && adminProfile.role === "admin" && (
          <section className="rounded-3xl border border-[#E7E5DE] bg-white p-5 sm:p-6 shadow-[0_2px_12px_rgba(20,20,20,0.04)] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5DE] pb-4">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B] flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-[#D4AF37]" />
                  <span>Registro de Accesos &amp; Actividad (America/Cancun)</span>
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Auditoría de inicios y cierres de sesión por usuario (solo visible para Admin).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE]">
                  <button
                    type="button"
                    onClick={() => setActivityTab("general")}
                    className={`rounded-full px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-wider transition-all cursor-pointer ${
                      activityTab === "general"
                        ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                        : "text-[#71717A] hover:text-[#18181B]"
                    }`}
                  >
                    Registro General ({loginLogs.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivityTab("usuario")}
                    className={`rounded-full px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-wider transition-all cursor-pointer ${
                      activityTab === "usuario"
                        ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                        : "text-[#71717A] hover:text-[#18181B]"
                    }`}
                  >
                    Historial por Usuario ({uniqueLogUsers.length})
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void fetchLoginLogs()}
                  className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] p-2 text-[#52525B] hover:text-[#18181B] cursor-pointer"
                  title="Actualizar registro de accesos"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {loginLogsError && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                No se pudo consultar `login_logs`: {loginLogsError}
              </div>
            )}

            {activityTab === "general" ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="h-3.5 w-3.5 text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={activitySearch}
                      onChange={(e) => setActivitySearch(e.target.value)}
                      placeholder="Buscar por nombre o correo..."
                      className="min-h-11 w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] pl-8 pr-3 py-2 text-base text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 sm:text-xs"
                    />
                  </div>
                  <select
                    value={activityRoleFilter}
                    onChange={(e) => setActivityRoleFilter(e.target.value)}
                    className="min-h-11 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2 font-mono text-base uppercase tracking-wider text-[#18181B] sm:text-xs"
                  >
                    <option value="todos">Todos los roles</option>
                    {ACTIVE_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_META[r].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="overflow-x-auto rounded-2xl border border-[#E7E5DE]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                        <th className="py-2.5 px-3.5">Nombre</th>
                        <th className="py-2.5 px-3.5">Correo</th>
                        <th className="py-2.5 px-3.5">Rol</th>
                        <th className="py-2.5 px-3.5">Fecha y hora (Cancún)</th>
                        <th className="py-2.5 px-3.5">Evento</th>
                        <th className="py-2.5 px-3.5">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E7E5DE]">
                      {filteredLoginLogs.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#71717A]">
                            Sin registros de acceso para los filtros actuales.
                          </td>
                        </tr>
                      ) : (
                        filteredLoginLogs.map((log, idx) => {
                          const userKey = log.email.toLowerCase();
                          const displayName = log.full_name?.trim() || log.email;
                          const activeToday = isTodayInCancun(log.logged_at);
                          return (
                            <tr
                              key={log.id ?? `${log.email}-${log.logged_at}-${idx}`}
                              className="hover:bg-[#FAF9F5] transition-colors"
                            >
                              <td className="py-2.5 px-3.5 font-medium">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedUserKey(userKey);
                                    setActivityTab("usuario");
                                  }}
                                  className="text-left text-[#18181B] hover:underline font-semibold cursor-pointer"
                                  title="Ver historial completo de este usuario"
                                >
                                  {displayName}
                                </button>
                              </td>
                              <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#52525B]">
                                {log.email}
                              </td>
                              <td className="py-2.5 px-3.5 font-mono text-[11px] uppercase">
                                {log.role || "—"}
                              </td>
                              <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#18181B]">
                                {formatCancunDateTime(log.logged_at)}
                              </td>
                              <td className="py-2.5 px-3.5">
                                <span
                                  className={`inline-flex rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                                    log.event_type === "logout"
                                      ? "bg-zinc-100 text-zinc-700 border border-zinc-200"
                                      : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                  }`}
                                >
                                  {log.event_type === "logout"
                                    ? "Cierre de sesión"
                                    : "Inicio de sesión"}
                                </span>
                              </td>
                              <td className="py-2.5 px-3.5">
                                <span
                                  className={`inline-flex rounded-full px-2.5 py-0.5 font-mono text-[10px] ${
                                    activeToday
                                      ? "bg-[#FEF9C3]/80 text-[#92400E] border border-[#FDE68A] font-semibold"
                                      : "bg-[#F6F5F0] text-[#71717A] border border-[#E7E5DE]"
                                  }`}
                                >
                                  {activeToday ? "Activo hoy" : "Último acceso"}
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
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={activeUserKey}
                    onChange={(e) => setSelectedUserKey(e.target.value)}
                    className="min-h-11 min-w-[240px] rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 text-base font-medium text-[#18181B] sm:text-sm"
                  >
                    {uniqueLogUsers.length === 0 ? (
                      <option value="">Sin usuarios registrados</option>
                    ) : (
                      uniqueLogUsers.map((u) => (
                        <option key={u.key} value={u.key}>
                          {u.name} ({u.email}) — {u.loginCount} ingreso(s)
                        </option>
                      ))
                    )}
                  </select>

                  <div className="flex flex-wrap gap-1.5">
                    {uniqueLogUsers.slice(0, 10).map((u) => (
                      <button
                        key={u.key}
                        type="button"
                        onClick={() => setSelectedUserKey(u.key)}
                        className={`rounded-full px-3 py-1 font-mono text-[10px] border transition-colors cursor-pointer ${
                          activeUserKey === u.key
                            ? "bg-[#18181B] text-white border-[#18181B]"
                            : "bg-[#FAF9F5] text-[#18181B] border-[#E7E5DE] hover:border-[#18181B]"
                        }`}
                      >
                        {u.name} ({u.loginCount})
                      </button>
                    ))}
                  </div>
                </div>

                {selectedUserSummary && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-3.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                        Ingresos acumulados
                      </p>
                      <p className="font-mono text-xl font-bold text-[#18181B] mt-1">
                        {selectedUserSummary.loginCount}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-3.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                        Último acceso (Cancún)
                      </p>
                      <p className="font-mono text-xs font-semibold text-[#18181B] mt-1.5">
                        {formatCancunDateTime(selectedUserSummary.lastAccess)}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-3.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                        Primer acceso (Cancún)
                      </p>
                      <p className="font-mono text-xs font-semibold text-[#18181B] mt-1.5">
                        {formatCancunDateTime(selectedUserSummary.firstAccess)}
                      </p>
                    </div>
                  </div>
                )}

                <div className="overflow-x-auto rounded-2xl border border-[#E7E5DE]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                        <th className="py-2.5 px-3.5">Fecha y hora (Cancún)</th>
                        <th className="py-2.5 px-3.5">Evento</th>
                        <th className="py-2.5 px-3.5">Rol</th>
                        <th className="py-2.5 px-3.5">Zona horaria</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E7E5DE]">
                      {selectedUserLogs.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-[#71717A]">
                            Selecciona un usuario para ver su historial.
                          </td>
                        </tr>
                      ) : (
                        selectedUserLogs.map((log, idx) => (
                          <tr key={log.id ?? `${log.logged_at}-${idx}`} className="hover:bg-[#FAF9F5]">
                            <td className="py-2.5 px-3.5 font-mono text-[#18181B]">
                              {formatCancunDateTime(log.logged_at)}
                            </td>
                            <td className="py-2.5 px-3.5">
                              <span
                                className={`inline-flex rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  log.event_type === "logout"
                                    ? "bg-zinc-100 text-zinc-700 border border-zinc-200"
                                    : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                }`}
                              >
                                {log.event_type === "logout"
                                  ? "Cierre de sesión"
                                  : "Inicio de sesión"}
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 font-mono text-[11px] uppercase">
                              {log.role || "—"}
                            </td>
                            <td className="py-2.5 px-3.5 font-mono text-[11px] text-[#71717A]">
                              {log.timezone || "America/Cancun"}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Identidad & Logos de Marca (Solo Admin) */}
        {activeAdminTab === "cuentas" && adminProfile.role === "admin" && (
          <details className="mx-3 rounded-3xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] sm:mx-6 sm:p-6">
            <summary className="flex min-h-11 cursor-pointer items-center gap-2 border-b border-[#E7E5DE] pb-3 font-mono text-xs font-semibold uppercase tracking-[0.16em] text-[#18181B]">
              <ImagePlus className="h-4 w-4 shrink-0 text-[#D4AF37]" />
              <span>Identidad &amp; Logos de Marca</span>
            </summary>
            <p className="mt-3 text-xs text-[#71717A]">
              Sube o reemplaza logos en tiempo real (PNG, JPG, WEBP o SVG). Se reflejan al instante en Login, Splash, cabeceras y Chatbot.
            </p>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {BRAND_LOGO_SLOTS.map((meta) => {
                const currentUrl =
                  brandLogos[meta.slot] || DEFAULT_BRAND_LOGOS[meta.slot];
                const isCustom = currentUrl !== DEFAULT_BRAND_LOGOS[meta.slot];
                const isBusy = uploadingLogoSlot === meta.slot;
                return (
                  <div
                    key={meta.slot}
                    className="rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#18181B]">
                          {meta.title}
                        </p>
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[9px] uppercase ${
                            isCustom
                              ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                              : "bg-white text-[#71717A] border border-[#E7E5DE]"
                          }`}
                        >
                          {isCustom ? "Personalizado" : "Base"}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#71717A] leading-snug">
                        {meta.description}
                      </p>

                      <div
                        className={`h-24 rounded-xl border border-[#E7E5DE] flex items-center justify-center p-3 overflow-hidden ${
                          meta.previewBg === "dark" ? "bg-[#141417]" : "bg-white"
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

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <label className="flex-1 rounded-full bg-[#18181B] text-white px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-[#27272A] text-center cursor-pointer transition-colors">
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
                        className="rounded-full border border-[#E7E5DE] bg-white px-2.5 py-1.5 font-mono text-[10px] text-[#52525B] hover:text-[#18181B] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed"
                        title="Restaurar por defecto"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Restaurar</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </details>
        )}
      </main>
      <EditorialFooter />
    </div>
  );
}
