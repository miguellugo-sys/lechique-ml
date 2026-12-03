"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ComandasWorkspace } from "@/components/comandas-workspace";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import {
  APP_ROLES,
  type AppRole,
  type AuditLog,
  type ShiftComanda,
  type UserProfile,
} from "@/types/ops";

export default function ComandasPage() {
  const router = useRouter();
  const supabase = useMemo(
    () => (isSupabaseConfigured ? getSupabaseClient() : null),
    []
  );

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [initialDate, setInitialDate] = useState("");
  const [initialComandas, setInitialComandas] = useState<ShiftComanda[]>([]);
  const [initialAuditLogs, setInitialAuditLogs] = useState<AuditLog[]>([]);
  const [schemaWarning, setSchemaWarning] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadSessionAndData() {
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

      const { data: profileRow, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .single();

      const validRoles = APP_ROLES as readonly string[];
      if (
        profileError ||
        !profileRow?.role ||
        !validRoles.includes(profileRow.role)
      ) {
        await supabase.auth.signOut();
        router.replace("/login");
        return;
      }

      const verifiedProfile: UserProfile = {
        id: user.id,
        email: user.email ?? "",
        full_name:
          typeof user.user_metadata?.full_name === "string"
            ? user.user_metadata.full_name
            : null,
        role: profileRow.role as AppRole,
      };

      const today = new Date().toISOString().slice(0, 10);

      const [comandasRes, auditRes] = await Promise.all([
        supabase
          .from("shift_comandas")
          .select("*")
          .eq("fecha", today)
          .order("created_at", { ascending: false }),
        supabase
          .from("audit_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(40),
      ]);

      if (!active) return;

      if (comandasRes.error || auditRes.error) {
        setSchemaWarning(
          "Asegúrate de ejecutar supabase/schema.sql en tu proyecto lechique-ops para habilitar shift_comandas, audit_logs y Storage."
        );
      }

      setInitialDate(today);
      setInitialComandas((comandasRes.data as ShiftComanda[]) ?? []);
      setInitialAuditLogs((auditRes.data as AuditLog[]) ?? []);
      setProfile(verifiedProfile);
      setLoading(false);
    }

    void loadSessionAndData();

    return () => {
      active = false;
    };
  }, [router, supabase]);

  if (loading || !profile) {
    return (
      <div className="min-h-screen bg-white text-black flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
        Verificando sesión y rol...
      </div>
    );
  }

  return (
    <ComandasWorkspace
      profile={profile}
      initialDate={initialDate}
      initialComandas={initialComandas}
      initialAuditLogs={initialAuditLogs}
      schemaWarning={schemaWarning}
    />
  );
}
