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
import { BrandLogos } from "@/components/brand-logos";
import { EditorialFooter } from "@/components/editorial-footer";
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
      <div className="min-h-screen bg-[#0E1015] text-[#F4F1EA] flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
        Verificando acceso de administración...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0E1015] text-[#F4F1EA] flex flex-col">
      {/* Header */}
      <header className="bg-[#151820]/90 backdrop-blur-xl border-b border-white/[0.06] px-6 py-3.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <BrandLogos contextLabel="ADMIN" variant="dark" />
          <span className="hidden xl:inline-block rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/15 px-3 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-[#E5C76B] shrink-0">
            GESTIÓN DE EQUIPO Y ROLES
          </span>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/comandas"
            className="rounded-xl border border-white/[0.1] bg-[#191D26] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#F4F1EA] hover:bg-[#202531] transition-all flex items-center gap-1.5"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Comandas</span>
          </Link>

          <div className="text-right hidden sm:block">
            <p className="text-xs font-medium leading-tight text-[#F4F1EA]">
              {adminProfile.nombre || adminProfile.email}
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#E5C76B]">
              admin
            </p>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="rounded-xl border border-white/[0.1] bg-[#191D26] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[#CBD5E1] hover:bg-[#202531] hover:text-white transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Contadores de cupos */}
      <section className="px-6 pt-6">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#D4AF37]/15 px-4 py-3.5 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#E5C76B]">
              ADMIN
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#F4F1EA]">
              {quotaCounts.admin}/1
            </span>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-[#191D26] px-4 py-3.5 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]">
              HOSTESS
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#F4F1EA]">
              {quotaCounts.hostess}/2
            </span>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-[#191D26] px-4 py-3.5 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]">
              GERENTES / CAPITANES
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#F4F1EA]">
              {quotaCounts.gerenteCapitan}/3
            </span>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-[#191D26] px-4 py-3.5 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]">
              COCINEROS
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#F4F1EA]">
              {quotaCounts.cocinero}
            </span>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-[#191D26] px-4 py-3.5 flex items-baseline justify-between shadow-xl shadow-black/25">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]">
              MESEROS
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums text-[#F4F1EA]">
              {quotaCounts.mesero}
            </span>
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <section className="px-6 pt-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 rounded-full bg-white/[0.04] p-1 border border-white/[0.06]">
          <button
            type="button"
            onClick={() => setFilter("todos")}
            className={`rounded-full px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              filter === "todos"
                ? "bg-[#D4AF37] text-[#111317] font-semibold"
                : "text-[#9CA3AF] hover:text-[#F4F1EA]"
            }`}
          >
            Todos ({profiles.length})
          </button>

          <button
            type="button"
            onClick={() => setFilter("pendiente")}
            className={`rounded-full px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              filter === "pendiente"
                ? "bg-[#D4AF37] text-[#111317] font-semibold"
                : "text-[#9CA3AF] hover:text-[#F4F1EA]"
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
                  ? "bg-[#D4AF37] text-[#111317] font-semibold"
                  : "text-[#9CA3AF] hover:text-[#F4F1EA]"
              }`}
            >
              {r}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void fetchProfiles()}
          className="rounded-xl border border-white/[0.08] bg-[#191D26] px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider text-[#F4F1EA] hover:bg-[#202531] transition-all flex items-center gap-1.5 cursor-pointer"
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
            className={`rounded-xl px-4 py-3 border flex items-center justify-between text-xs ${
              feedback.type === "error"
                ? "bg-amber-500/15 text-amber-200 border-amber-400/25"
                : "bg-emerald-500/15 text-emerald-200 border-emerald-400/25"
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
            <Users className="h-4 w-4 text-[#E5C76B]" />
            <h1 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#F4F1EA]">
              Cuentas registradas en profiles
            </h1>
          </div>
          <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums">
            {filteredProfiles.length} usuarios
          </span>
        </div>

        <div className="rounded-2xl border border-white/[0.08] bg-[#191D26] shadow-xl shadow-black/25 overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-[#202531] font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]">
                <th className="py-3 px-4">Nombre</th>
                <th className="py-3 px-4">Correo</th>
                <th className="py-3 px-4">Puesto solicitado</th>
                <th className="py-3 px-4">Rol activo</th>
                <th className="py-3 px-4">Fecha de registro</th>
                <th className="py-3 px-4 text-right">Asignación</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {filteredProfiles.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-10 px-4 text-center text-[#9CA3AF]"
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
                      className="hover:bg-[#202531]/60 transition-colors"
                    >
                      <td className="py-3.5 px-4 font-medium text-[#F4F1EA]">
                        {userRow.nombre || "Sin nombre"}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#CBD5E1]">
                        {userRow.email}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] uppercase text-[#9CA3AF]">
                        {userRow.requested_role || "—"}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`rounded-full font-mono text-[10px] uppercase tracking-wider px-2.5 py-0.5 border ${
                            userRow.role === "pendiente"
                              ? "border-amber-400/25 bg-amber-500/15 text-amber-300"
                              : "border-[#D4AF37]/30 bg-[#D4AF37]/15 text-[#E5C76B]"
                          }`}
                        >
                          {userRow.role}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                        {userRow.created_at
                          ? new Date(userRow.created_at).toLocaleDateString(
                              "es-MX"
                            )
                          : "—"}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {userRow.role === "admin" ? (
                          <span className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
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
                              className="rounded-xl border border-white/[0.08] bg-[#12151C] px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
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
                              className="rounded-xl bg-[#D4AF37] text-[#111317] px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-[#E5C76B] disabled:opacity-30 transition-all flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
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
