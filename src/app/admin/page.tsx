"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  LogOut,
  RefreshCw,
  Shield,
  Users,
  X,
} from "lucide-react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { ROLE_META } from "@/lib/roles";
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

      await fetchProfiles();
      if (active) {
        setLoading(false);
      }
    }

    void verifyAdminAndLoad();

    return () => {
      active = false;
    };
  }, [fetchProfiles, router, supabase]);

  // Realtime updates en profiles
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
    let cocinero = 0;
    let mesero = 0;

    for (const p of profiles) {
      if (p.role === "admin") admin += 1;
      else if (p.role === "hostess") hostess += 1;
      else if (p.role === "gerente_capitan") gerenteCapitan += 1;
      else if (p.role === "cocinero") cocinero += 1;
      else if (p.role === "mesero") mesero += 1;
    }

    return { admin, hostess, gerenteCapitan, cocinero, mesero };
  }, [profiles]);

  async function handleSaveRole(target: ProfileRow) {
    if (!supabase || !adminProfile) return;
    if (target.role === "admin") return;
    const nextRole = draftRoles[target.id] ?? target.role;
    if (nextRole === "admin" || nextRole === target.role) return;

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
      <div className="min-h-screen bg-white text-black flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
        Verificando acceso de administración...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-black flex flex-col">
      {/* Header */}
      <header className="border-b border-black px-6 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2.5 w-2.5 bg-black" />
            <span className="font-mono text-xs uppercase tracking-[0.22em] font-semibold">
              LE CHIQUE // ADMIN
            </span>
          </div>
          <span className="border border-neutral-300 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700">
            GESTIÓN DE EQUIPO Y ROLES
          </span>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/comandas"
            className="border border-black px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] hover:bg-black hover:text-white transition-colors flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Comandas</span>
          </Link>

          <div className="text-right">
            <p className="text-xs font-medium leading-tight">
              {adminProfile.nombre || adminProfile.email}
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
              admin
            </p>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="border border-black px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] hover:bg-black hover:text-white transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Contadores de cupos en tiempo real */}
      <section className="border-b border-neutral-200 bg-white px-6 py-4">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="border border-black bg-black text-white px-3.5 py-2.5 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em]">
              ADMIN
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">
              {quotaCounts.admin}/1
            </span>
          </div>
          <div className="border border-neutral-300 bg-neutral-50 px-3.5 py-2.5 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
              HOSTESS
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">
              {quotaCounts.hostess}/2
            </span>
          </div>
          <div className="border border-neutral-300 bg-neutral-50 px-3.5 py-2.5 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
              GERENTES / CAPITANES
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">
              {quotaCounts.gerenteCapitan}/3
            </span>
          </div>
          <div className="border border-neutral-300 bg-neutral-50 px-3.5 py-2.5 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
              COCINEROS
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">
              {quotaCounts.cocinero}
            </span>
          </div>
          <div className="border border-neutral-300 bg-neutral-50 px-3.5 py-2.5 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
              MESEROS
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">
              {quotaCounts.mesero}
            </span>
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="border-b border-neutral-200 bg-neutral-50 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFilter("todos")}
            className={`border px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
              filter === "todos"
                ? "border-black bg-black text-white"
                : "border-neutral-300 bg-white text-black hover:border-black"
            }`}
          >
            Todos ({profiles.length})
          </button>

          <button
            type="button"
            onClick={() => setFilter("pendiente")}
            className={`border px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
              filter === "pendiente"
                ? "border-black bg-black text-white"
                : "border-neutral-300 bg-white text-black hover:border-black"
            }`}
          >
            Pendientes de aprobación ({pendingCount})
          </button>

          {ACTIVE_ROLES.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setFilter(r)}
              className={`border px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
                filter === r
                  ? "border-black bg-black text-white"
                  : "border-neutral-300 bg-white text-black hover:border-black"
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void fetchProfiles()}
          className="border border-neutral-300 bg-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:border-black transition-colors flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          <span>Actualizar</span>
        </button>
      </section>

      {feedback && (
        <div
          className={`px-6 py-3 border-b flex items-center justify-between text-xs ${
            feedback.type === "error"
              ? "bg-black text-white border-black"
              : "bg-neutral-100 text-black border-neutral-300"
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
      )}

      {/* Users Table */}
      <main className="flex-1 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4" />
            <h1 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
              Cuentas registradas en profiles
            </h1>
          </div>
          <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
            {filteredProfiles.length} usuarios
          </span>
        </div>

        <div className="border border-neutral-200 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
                <th className="py-2.5 px-3">Nombre</th>
                <th className="py-2.5 px-3">Correo</th>
                <th className="py-2.5 px-3">Puesto solicitado</th>
                <th className="py-2.5 px-3">Rol activo</th>
                <th className="py-2.5 px-3">Fecha de registro</th>
                <th className="py-2.5 px-3 text-right">Asignación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 text-xs">
              {filteredProfiles.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-10 px-4 text-center text-neutral-500"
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
                      className="hover:bg-neutral-50 transition-colors"
                    >
                      <td className="py-3 px-3 font-medium">
                        {userRow.nombre || "Sin nombre"}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-neutral-700">
                        {userRow.email}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] uppercase text-neutral-600">
                        {userRow.requested_role || "—"}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`font-mono text-[10px] uppercase tracking-wider px-2 py-0.5 ${
                            userRow.role === "pendiente"
                              ? "border border-black bg-white text-black"
                              : "bg-black text-white"
                          }`}
                        >
                          {userRow.role}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-neutral-600 tabular-nums">
                        {userRow.created_at
                          ? new Date(userRow.created_at).toLocaleDateString(
                              "es-MX"
                            )
                          : "—"}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {userRow.role === "admin" ? (
                          <span className="font-mono text-[10px] uppercase tracking-wider text-neutral-500">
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
                              className="border border-neutral-300 bg-white px-2.5 py-1.5 font-mono text-[11px] uppercase tracking-wider focus:border-black focus:outline-none"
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
                              className="bg-black text-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider hover:bg-neutral-800 disabled:bg-neutral-300 disabled:text-neutral-600 transition-colors flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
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
    </div>
  );
}
