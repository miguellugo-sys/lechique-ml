"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { MenuPublisherStudio } from "@/components/ops/menu-publisher-studio";
import { getSupabaseClient } from "@/lib/supabase";
import { isActiveRole } from "@/lib/roles";
import type { UserProfile } from "@/types/ops";

export default function PapeleriaPage() {
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const client = getSupabaseClient();
        const { data: session, error: authError } = await client.auth.getUser();
        if (authError) throw authError;
        if (!session.user) throw new Error("Inicia sesión para acceder a Papelería & Menús.");
        const { data, error: profileError } = await client.from("profiles").select("role,nombre").eq("id", session.user.id).single();
        if (profileError) throw profileError;
        if (!isActiveRole(data.role) || !["admin", "hostess", "gerente_capitan", "sous_chef"].includes(data.role)) throw new Error("Tu rol no tiene acceso a Papelería & Menús.");
        if (active) setProfile({ id: session.user.id, email: session.user.email ?? "", nombre: data.nombre, role: data.role });
      } catch (cause) {
        if (active) setError(cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string"
          ? cause.message : "No se pudo verificar el acceso.");
      } finally { if (active) setLoading(false); }
    }
    void load();
    return () => { active = false; };
  }, []);
  return <main className="min-h-screen bg-[#F6F5F0]">
    <div className="px-4 pt-4"><Link className="text-sm underline" href="/comandas">← Volver a operación</Link></div>
    {loading && <p role="status" className="p-4">Verificando acceso…</p>}
    {error && <p role="alert" className="p-4 text-red-700">{error}</p>}
    {profile && <MenuPublisherStudio profile={profile} />}
  </main>;
}
