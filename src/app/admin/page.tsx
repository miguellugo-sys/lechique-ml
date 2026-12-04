"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  LogOut,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Users,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { EditorialFooter } from "@/components/editorial-footer";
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

type AdminFilter = "todos" | "pendiente" | (typeof ACTIVE_ROLES)[number];

export default function AdminPage() {
  const router = useRouter();
  const supabase = useMemo(
    () => (isSupabaseConfigured ? getSupabaseClient() : null),
    []
  );

  const [loading, setLoading] = useState(true);
  const [adminProfile, setAdminProfile] = useState<UserProfile | null>(null);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [draftRoles, setDraftRoles] = useState<Record<string, AppRole>>({});
  const [roleQuotas, setRoleQuotas] = useState<RoleQuotas>(DEFAULT_ROLE_QUOTAS);
  const [draftQuotas, setDraftQuotas] = useState<RoleQuotas>(DEFAULT_ROLE_QUOTAS);
  const [savingQuotas, setSavingQuotas] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [filter, setFilter] = useState<AdminFilter>("todos");
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(null);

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

  const fetchQuotas = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "role_quotas")
      .maybeSingle();

    if (!error && data?.value) {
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

      await Promise.all([fetchProfiles(), fetchQuotas()]);
      if (active) {
        setLoading(false);
      }
    }

    void verifyAdminAndLoad();

    return () => {
      active = false;
    };
  }, [fetchProfiles, fetchQuotas, router, supabase]);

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
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [adminProfile, fetchProfiles, supabase]);

  const filteredProfiles = useMemo(() => {
    if (filter === "todos") return profiles;
    return profiles.filter((p) => p.role === filter);
  }, [filter, profiles]);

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

  async function handleSaveRole(target: ProfileRow) {
    if (!supabase || !adminProfile) return;
    if (target.role === "admin") return;
    const nextRole = draftRoles[target.id] ?? target.role;
    if (nextRole === "admin" || nextRole === target.role) return;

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
      const { error } = await supabase
        .from("profiles")
        .update({
          role: nextRole,
          updated_at: new Date().toISOString(),
        })
        .eq("id", target.id);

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

  async function handleSignOut() {
    if (supabase) {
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
    <div className="min-h-screen bg-[#F6F5F0] text-[#18181B] flex flex-col">
      {/* Header */}
      <header className="bg-[#FAF9F5] border-b border-[#E7E5DE] px-6 py-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="bg-[#18181B] rounded-2xl px-3.5 py-2">
            <BrandLogos contextLabel="ADMIN" variant="dark" />
          </div>
          <span className="hidden xl:inline-block rounded-full border border-[#E7E5DE] bg-white px-3.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A] shrink-0">
            EQUIPO &amp; ACCESOS
          </span>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/comandas"
            className="rounded-full border border-[#E7E5DE] bg-white px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#18181B] hover:bg-[#EFECE4] transition-all flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Studio</span>
          </Link>

          <div className="text-right hidden sm:block">
            <p className="text-xs font-medium leading-tight text-[#18181B]">
              {adminProfile.nombre || adminProfile.email}
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              admin
            </p>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="rounded-full border border-[#E7E5DE] bg-white px-4 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#71717A] hover:text-[#18181B] hover:bg-[#EFECE4] transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Contadores de cupos */}
      <section className="px-6 pt-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
          <div className="rounded-2xl border border-[#18181B] bg-[#18181B] text-white px-4 py-3.5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-white/70">
              ADMIN
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums">
              {quotaCounts.admin}/{roleQuotas.admin}
            </span>
          </div>
          <div className="rounded-2xl border border-[#E7E5DE] bg-white px-4 py-3.5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              HOSTESS
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#18181B]">
              {quotaCounts.hostess}/{roleQuotas.hostess}
            </span>
          </div>
          <div className="rounded-2xl border border-[#E7E5DE] bg-white px-4 py-3.5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              GERENTES / CAPITANES
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#18181B]">
              {quotaCounts.gerenteCapitan}/{roleQuotas.gerente_capitan}
            </span>
          </div>
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 px-4 py-3.5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-indigo-700">
              SOUS CHEF
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-indigo-900">
              {quotaCounts.sousChef}/{roleQuotas.sous_chef}
            </span>
          </div>
          <div className="rounded-2xl border border-[#E7E5DE] bg-white px-4 py-3.5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              COCINEROS
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#18181B]">
              {quotaCounts.cocinero}/{roleQuotas.cocinero}
            </span>
          </div>
          <div className="rounded-2xl border border-[#E7E5DE] bg-white px-4 py-3.5 flex items-baseline justify-between shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
              MESEROS
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#18181B]">
              {quotaCounts.mesero}/{roleQuotas.mesero}
            </span>
          </div>
        </div>
      </section>

      {/* Control de Cupos por Puesto (solo Admin) */}
      {canManageQuotas(adminProfile.role) && (
        <section className="px-6 pt-4">
          <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[#18181B]">
                  Control de Cupos por Puesto
                </h2>
                <p className="text-xs text-[#71717A]">
                  Ajusta el límite máximo de usuarios activos por rol en tiempo
                  real.
                </p>
              </div>
              <button
                type="button"
                disabled={savingQuotas}
                onClick={() => void handleSaveQuotas()}
                className="rounded-xl bg-[#18181B] text-white hover:bg-[#27272A] disabled:opacity-50 px-4 py-2 text-xs font-semibold tracking-wide flex items-center gap-1.5 cursor-pointer transition-all"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{savingQuotas ? "Guardando..." : "GUARDAR CUPOS"}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {ACTIVE_ROLES.map((r) => {
                const currentLimit = draftQuotas[r];
                const minLimit = r === "admin" ? 1 : 0;
                return (
                  <div
                    key={r}
                    className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] p-2.5 space-y-1.5"
                  >
                    <p className="text-xs font-semibold text-[#18181B] truncate">
                      {ROLE_META[r].label}
                    </p>
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setDraftQuotas((prev) => ({
                            ...prev,
                            [r]: Math.max(minLimit, prev[r] - 1),
                          }))
                        }
                        className="h-7 w-7 rounded-lg border border-[#E7E5DE] bg-white text-[#18181B] hover:bg-[#EFECE4] flex items-center justify-center cursor-pointer"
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
                        className="w-12 rounded-lg border border-[#E7E5DE] bg-white py-1 text-center font-mono text-sm font-bold text-[#18181B] tabular-nums focus:outline-none focus:border-[#18181B]"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setDraftQuotas((prev) => ({
                            ...prev,
                            [r]: Math.min(99, prev[r] + 1),
                          }))
                        }
                        className="h-7 w-7 rounded-lg border border-[#E7E5DE] bg-white text-[#18181B] hover:bg-[#EFECE4] flex items-center justify-center cursor-pointer"
                        aria-label={`Aumentar cupo de ${ROLE_META[r].label}`}
                      >
                        <Plus className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Filter Bar */}
      <section className="px-6 pt-5 flex flex-wrap items-center justify-between gap-4">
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

      {feedback && (
        <div className="px-6 pt-4">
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
      <main className="flex-1 p-6 space-y-4">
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

        <div className="rounded-2xl border border-[#E7E5DE] bg-white shadow-[0_2px_12px_rgba(20,20,20,0.04)] overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]">
                <th className="py-3 px-4">Nombre</th>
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
                      <td className="py-3.5 px-4 font-medium text-[#18181B]">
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
                              "es-MX"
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
                              className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                            >
                              {ASSIGNABLE_ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {r} ({ROLE_META[r].label})
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              disabled={!changed || savingId === userRow.id}
                              onClick={() => void handleSaveRole(userRow)}
                              className="rounded-full bg-[#18181B] text-white px-4 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-[#27272A] disabled:opacity-30 transition-all flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                            >
                              <Shield className="h-3 w-3" />
                              <span>
                                {savingId === userRow.id
                                  ? "GUARDANDO..."
                                  : "GUARDAR ROL"}
                              </span>
                            </button>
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
      </main>
      <EditorialFooter />
    </div>
  );
}
