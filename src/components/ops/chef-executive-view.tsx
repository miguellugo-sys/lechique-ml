"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BrandLogos } from "@/components/brand-logos";
import { DashboardHistoricoView } from "@/components/ops/dashboard-historico-view";
import { getSupabaseClient } from "@/lib/supabase";
import { recordLoginEvent } from "@/lib/loginLogs";
import { isSundayInCancun } from "@/lib/sundayOffDuty";
import type { UserProfile } from "@/types/ops";

export function ChefExecutiveView({ profile, initialDate }: { profile: UserProfile; initialDate: string }) {
  const router = useRouter();
  const [error, setError] = useState("");

  async function signOut() {
    const supabase = getSupabaseClient();
    void recordLoginEvent(supabase, {
      userId: profile.id, email: profile.email, fullName: profile.nombre,
      role: profile.role, eventType: "logout",
    });
    const result = await supabase.auth.signOut();
    if (result.error) {
      setError(result.error.message);
      return;
    }
    router.replace("/login");
    router.refresh();
  }

  return (
    <div className="min-h-screen bg-[#F6F5F0] text-[#18181B]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5DE] bg-white px-4 py-3 print:hidden">
        <BrandLogos variant="dark" />
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold">Chef Firma</span>
          {isSundayInCancun(initialDate) && <span className="rounded-full border border-[#E7E5DE] px-3 py-1 text-xs text-[#71717A]">Domingo · Cerrado</span>}
          <button type="button" onClick={() => void signOut()} className="min-h-11 rounded-xl border border-[#E7E5DE] px-4 text-sm">Salir</button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl min-w-0 px-3 py-5 sm:px-6">
        <h1 className="mb-5 text-xl font-bold">Analítica &amp; Histórico · Ejecutivo Chef Firma</h1>
        {error && <p role="alert" className="mb-3 text-red-700">{error}</p>}
        <DashboardHistoricoView initialDate={initialDate} executive />
      </main>
    </div>
  );
}
