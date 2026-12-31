"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { Building2, Clock, Lock, X } from "lucide-react";
import { LoginForm } from "@/components/login-form";
import {
  DEFAULT_GOD_MODE_CONFIG,
  GOD_MODE_SETTINGS_KEY,
  normalizeGodModePayload,
  readCachedGodModeConfig,
  readSelectedCecoId,
  writeCachedGodModeConfig,
  writeSelectedCecoId,
  type GodModeCecosPayload,
} from "@/lib/cecoGodMode";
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
  const [godConfig, setGodConfig] = useState<GodModeCecosPayload>(() =>
    readCachedGodModeConfig()
  );
  const [selectedCecoId, setSelectedCecoId] = useState<string>(() =>
    readSelectedCecoId(DEFAULT_GOD_MODE_CONFIG.loginTheme.defaultCecoId)
  );

  useEffect(() => {
    if (!isConfigured || !isSupabaseConfigured) return;
    let active = true;
    const supabase = getSupabaseClient();

    async function loadGateAndCecos() {
      const [rpcRes, cecosRes] = await Promise.all([
        supabase.rpc("get_registration_gate"),
        supabase
          .from("app_settings")
          .select("value")
          .eq("key", GOD_MODE_SETTINGS_KEY)
          .maybeSingle(),
      ]);
      if (!active) return;

      if (!cecosRes.error && cecosRes.data?.value) {
        const normalized = normalizeGodModePayload(cecosRes.data.value);
        setGodConfig(normalized);
        writeCachedGodModeConfig(normalized);
        setSelectedCecoId((prev) =>
          normalized.cecos.some((c) => c.id === prev && c.active)
            ? prev
            : normalized.loginTheme.defaultCecoId
        );
      }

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

    void loadGateAndCecos();
    const onFocus = () => void loadGateAndCecos();
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
    };
  }, [isConfigured]);

  function handleSelectCeco(id: string) {
    setSelectedCecoId(id);
    writeSelectedCecoId(id);
  }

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

  const activeCecos = godConfig.cecos.filter((c) => c.active);
  const currentCeco =
    activeCecos.find((c) => c.id === selectedCecoId) ?? activeCecos[0];
  const darkHeader = godConfig.loginTheme.surfaceStyle === "obsidian_dark";

  return (
    <div onClickCapture={handleClickCapture} className="relative">
      {godConfig.loginTheme.showCecoSelectorOnLogin && activeCecos.length > 0 && (
        <div
          className={`border-b px-4 py-3 ${
            darkHeader
              ? "border-white/15 bg-[#141416] text-white"
              : "border-[#EAE9E4] bg-[#F8F8F6] text-[#141416]"
          }`}
        >
          <div className="mx-auto max-w-5xl flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-[#141416] border border-white/15 p-1.5 flex items-center justify-center shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logos/ML.png"
                  alt="ML"
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <div>
                <p className="text-xs font-bold tracking-tight">
                  {godConfig.loginTheme.masterBrandTitle}
                </p>
                <p
                  className={`text-[11px] ${
                    darkHeader ? "text-white/65" : "text-[#71717A]"
                  }`}
                >
                  {currentCeco
                    ? `${currentCeco.loginHeadline} \u00b7 ${currentCeco.property}`
                    : godConfig.loginTheme.masterBrandSubtitle}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {activeCecos.map((ceco) => {
                const selected = ceco.id === currentCeco?.id;
                return (
                  <button
                    key={ceco.id}
                    type="button"
                    onClick={() => handleSelectCeco(ceco.id)}
                    style={selected ? { borderColor: ceco.accentColor } : undefined}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                      selected
                        ? "bg-white text-[#141416] border-2 shadow-2xs"
                        : darkHeader
                          ? "border-white/15 bg-white/5 text-white/80 hover:bg-white/10"
                          : "border-[#EAE9E4] bg-white text-[#52525B] hover:text-[#141416]"
                    }`}
                  >
                    <Building2 className="h-3.5 w-3.5 opacity-70" />
                    <span>{ceco.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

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