"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { Clock, Lock, X } from "lucide-react";
import { LoginForm } from "@/components/login-form";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";

export type RegistrationGateMode = "open" | "approval" | "closed";

export function LoginRegistrationGate({
  isConfigured,
  nextPath,
}: {
  isConfigured: boolean;
  nextPath: string;
}) {
  const [mode, setMode] = useState<RegistrationGateMode>("open");
  const [blockedAlert, setBlockedAlert] = useState(false);

  useEffect(() => {
    if (!isConfigured || !isSupabaseConfigured) return;
    let active = true;
    const supabase = getSupabaseClient();

    async function loadGate() {
      const rpcRes = await supabase.rpc("get_registration_gate");
      if (!active) return;
      if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === "object") {
        const m = (rpcRes.data as { mode?: string }).mode;
        if (m === "open" || m === "approval" || m === "closed") {
          setMode(m);
          return;
        }
      }
      const { data } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", "registration_gate")
        .maybeSingle();
      if (!active) return;
      const fallback = (data?.value as { mode?: string } | null)?.mode;
      if (fallback === "open" || fallback === "approval" || fallback === "closed") {
        setMode(fallback);
      }
    }

    void loadGate();
    const onFocus = () => void loadGate();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [isConfigured]);

  function handleClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (mode !== "closed") return;
    const target = event.target as HTMLElement | null;
    const btn = target?.closest("button");
    if (!btn) return;
    const text = (btn.textContent ?? "").replace(/\s+/g, " ").trim();
    if (/^(registrarse|registro|crear\s+cuenta|solicitar\s+acceso)/i.test(text)) {
      event.preventDefault();
      event.stopPropagation();
      setBlockedAlert(true);
    }
  }

  return (
    <div onClickCapture={handleClickCapture} className="relative">
      {mode === "closed" && (
        <div className="bg-[#18181B] text-white px-4 py-2.5 text-center font-mono text-[11px] uppercase tracking-wider flex flex-wrap items-center justify-center gap-2 border-b border-white/15">
          <Lock className="h-3.5 w-3.5 text-[#E11D48] shrink-0" />
          <span>
            Registro de nuevas cuentas bloqueado por Administraci&oacute;n &middot; Solo acceso a cuentas activas
          </span>
        </div>
      )}

      {mode === "approval" && (
        <div className="bg-[#FAF9F5] text-[#18181B] px-4 py-2 text-center font-mono text-[11px] uppercase tracking-wider flex flex-wrap items-center justify-center gap-2 border-b border-[#E7E5DE]">
          <Clock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span>
            Nuevos registros requieren autorizaci&oacute;n de Administraci&oacute;n antes de ingresar
          </span>
        </div>
      )}

      {blockedAlert && mode === "closed" && (
        <div className="fixed inset-x-4 top-14 z-50 mx-auto max-w-md rounded-2xl border border-rose-300 bg-white p-4 text-xs text-[#18181B] shadow-2xl flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Lock className="h-4 w-4 text-[#E11D48] shrink-0 mt-0.5" />
            <div>
              <p className="font-bold uppercase font-mono text-[11px]">
                Registro deshabilitado
              </p>
              <p className="mt-1 text-[#52525B]">
                Administraci&oacute;n cerr&oacute; el registro de nuevas cuentas. Si ya tienes cuenta aprobada, inicia sesi&oacute;n normalmente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBlockedAlert(false)}
            className="p-1 text-[#71717A] hover:text-[#18181B] cursor-pointer"
            aria-label="Cerrar aviso"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <LoginForm isConfigured={isConfigured} nextPath={nextPath} />
    </div>
  );
}