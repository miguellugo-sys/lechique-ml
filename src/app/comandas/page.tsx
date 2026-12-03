import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ComandasWorkspace } from "@/components/comandas-workspace";
import { normalizeRole } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import type { AuditLog, ShiftComanda, UserProfile } from "@/types/ops";

async function ComandasContent() {
  const supabase = await createClient();

  if (!supabase) {
    redirect("/login");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: profileRow } = await supabase
    .from("profiles")
    .select("id, email, full_name, role")
    .eq("id", user.id)
    .maybeSingle();

  const profile: UserProfile = {
    id: user.id,
    email: profileRow?.email ?? user.email ?? "",
    full_name:
      profileRow?.full_name ??
      (typeof user.user_metadata?.full_name === "string"
        ? user.user_metadata.full_name
        : null),
    role: normalizeRole(
      profileRow?.role ??
        user.app_metadata?.role ??
        user.user_metadata?.role
    ),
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

  const schemaWarning =
    comandasRes.error || auditRes.error
      ? "Asegúrate de ejecutar supabase/schema.sql en tu proyecto lechique-ops para habilitar shift_comandas, audit_logs y Storage."
      : null;

  return (
    <ComandasWorkspace
      profile={profile}
      initialDate={today}
      initialComandas={(comandasRes.data as ShiftComanda[]) ?? []}
      initialAuditLogs={(auditRes.data as AuditLog[]) ?? []}
      schemaWarning={schemaWarning}
    />
  );
}

export default function ComandasPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-white text-black flex items-center justify-center font-mono text-xs uppercase tracking-[0.2em]">
          Cargando comandas...
        </div>
      }
    >
      <ComandasContent />
    </Suspense>
  );
}
