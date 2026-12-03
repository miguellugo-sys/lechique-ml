"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Lock,
  UserPlus,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { getSupabaseClient } from "@/lib/supabase";
import { isActiveRole, ROLE_META } from "@/lib/roles";
import { REQUESTABLE_ROLES, type RequestableRole } from "@/types/ops";

interface LoginFormProps {
  isConfigured: boolean;
  nextPath?: string;
}

type AuthTab = "login" | "register";

const BG_SOURCES = [
  "/logos/login-bg.jpg",
  "/logos/login-bg.png",
  "/logos/lechique.png",
];

export function LoginForm({
  isConfigured,
  nextPath = "/comandas",
}: LoginFormProps) {
  const router = useRouter();
  const [tab, setTab] = useState<AuthTab>("login");
  const [bgIndex, setBgIndex] = useState(0);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [regNombre, setRegNombre] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [requestedRole, setRequestedRole] =
    useState<RequestableRole>("hostess");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  function switchTab(nextTab: AuthTab) {
    setTab(nextTab);
    setError(null);
    setSuccessMsg(null);
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!isConfigured) {
      setError(
        "Configura NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.local."
      );
      return;
    }

    setLoading(true);
    try {
      const supabase = getSupabaseClient();
      const { data: authData, error: signInError } =
        await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

      if (signInError || !authData.user) {
        setError(signInError?.message ?? "Credenciales inválidas.");
        return;
      }

      const { data: profileData, error: profileError } = await supabase
        .from("profiles")
        .select("role, nombre")
        .eq("id", authData.user.id)
        .single();

      if (
        profileError ||
        !profileData?.role ||
        profileData.role === "pendiente" ||
        !isActiveRole(profileData.role)
      ) {
        await supabase.auth.signOut();
        if (profileData?.role === "pendiente") {
          setError(
            "Tu cuenta está pendiente de aprobación por Administración. Intenta más tarde."
          );
        } else {
          setError(
            profileError
              ? `Acceso denegado: ${profileError.message}`
              : "Tu usuario no tiene un rol activo válido en profiles."
          );
        }
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No fue posible iniciar sesión en Supabase."
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!isConfigured) {
      setError(
        "Configura NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en .env.local."
      );
      return;
    }

    setLoading(true);
    try {
      const supabase = getSupabaseClient();
      const { data, error: signUpError } = await supabase.auth.signUp({
        email: regEmail.trim(),
        password: regPassword,
        options: {
          data: {
            nombre: regNombre.trim(),
            requested_role: requestedRole,
          },
        },
      });

      if (signUpError) {
        setError(signUpError.message);
        return;
      }

      let activeUser = data.session?.user ?? null;
      if (!activeUser && data.user) {
        const { data: signInData } = await supabase.auth.signInWithPassword({
          email: regEmail.trim(),
          password: regPassword,
        });
        activeUser = signInData.session?.user ?? null;
      }

      if (activeUser) {
        const { data: profileData, error: profileError } = await supabase
          .from("profiles")
          .select("role, nombre")
          .eq("id", activeUser.id)
          .single();

        if (
          !profileError &&
          profileData?.role &&
          profileData.role !== "pendiente" &&
          isActiveRole(profileData.role)
        ) {
          router.replace(nextPath);
          router.refresh();
          return;
        }

        await supabase.auth.signOut();
        setSuccessMsg(
          `Cuenta creada para ${regEmail.trim()}. Quedó pendiente de aprobación por Administración.`
        );
      } else {
        setSuccessMsg(
          `Cuenta creada para ${regEmail.trim()} (${ROLE_META[requestedRole].label}). Revisa tu correo o inicia sesión.`
        );
      }

      setRegNombre("");
      setRegEmail("");
      setRegPassword("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No fue posible registrar la cuenta."
      );
    } finally {
      setLoading(false);
    }
  }

  const activeBg = BG_SOURCES[bgIndex];

  return (
    <div className="relative min-h-screen w-full bg-[#0E1015] flex items-center justify-center p-4 overflow-hidden">
      {activeBg && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={activeBg}
          alt=""
          onError={() => setBgIndex((prev) => prev + 1)}
          className="absolute inset-0 h-full w-full object-cover grayscale contrast-125 opacity-20 pointer-events-none select-none"
        />
      )}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-b from-[#0E1015]/80 via-[#0E1015]/75 to-[#0E1015]/95"
      />

      {/* Tarjeta cristal oscuro editorial */}
      <div className="relative z-10 bg-[#151820]/90 backdrop-blur-xl text-[#F4F1EA] border border-white/10 rounded-3xl shadow-2xl max-w-md w-full p-8 space-y-6">
        <div className="flex flex-col items-center gap-3 border-b border-white/[0.08] pb-5">
          <BrandLogos variant="dark" />
          <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#E5C76B]">
            SISTEMA OPERATIVO · HOSPITALITY LUXURY
          </p>
        </div>

        {/* Pestañas tipo cápsula */}
        <div className="grid grid-cols-2 rounded-full bg-white/[0.04] p-1 border border-white/[0.06]">
          <button
            type="button"
            onClick={() => switchTab("login")}
            className={`py-2 rounded-full font-mono text-[11px] uppercase tracking-[0.14em] transition-all duration-200 cursor-pointer ${
              tab === "login"
                ? "bg-[#D4AF37] text-[#111317] font-semibold shadow-md"
                : "text-[#9CA3AF] hover:text-[#F4F1EA]"
            }`}
          >
            INICIAR SESIÓN
          </button>
          <button
            type="button"
            onClick={() => switchTab("register")}
            className={`py-2 rounded-full font-mono text-[11px] uppercase tracking-[0.14em] transition-all duration-200 cursor-pointer ${
              tab === "register"
                ? "bg-[#D4AF37] text-[#111317] font-semibold shadow-md"
                : "text-[#9CA3AF] hover:text-[#F4F1EA]"
            }`}
          >
            REGISTRARSE
          </button>
        </div>

        {!isConfigured && (
          <div className="rounded-xl border border-amber-400/25 bg-amber-500/15 text-amber-200 p-3.5 flex gap-2.5 items-start text-xs">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>
              Configura <code className="font-mono">.env.local</code> con las
              credenciales de <code className="font-mono">lechique-ops</code>.
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-amber-400/30 bg-amber-500/15 text-amber-200 p-3.5 text-xs flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/15 text-emerald-200 p-3.5 text-xs flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {tab === "login" ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]"
              >
                Correo electrónico
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="usuario@mlcocina.com"
                className="w-full rounded-xl border border-white/[0.08] bg-[#191D26] px-3.5 py-2.5 text-sm text-[#F4F1EA] placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40 transition-all"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]"
              >
                Contraseña
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-xl border border-white/[0.08] bg-[#191D26] px-3.5 py-2.5 text-sm text-[#F4F1EA] placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40 transition-all"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#D4AF37] text-[#111317] hover:bg-[#E5C76B] disabled:opacity-50 transition-all py-3 px-4 text-xs font-mono font-semibold uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-black/30"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>
                {loading ? "Verificando perfil..." : "Entrar a Comandas"}
              </span>
              {!loading && <ArrowRight className="h-3.5 w-3.5" />}
            </button>
          </form>
        ) : (
          <form onSubmit={handleRegister} className="space-y-3.5">
            <div className="space-y-1">
              <label
                htmlFor="reg-nombre"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]"
              >
                Nombre completo
              </label>
              <input
                id="reg-nombre"
                type="text"
                required
                value={regNombre}
                onChange={(e) => setRegNombre(e.target.value)}
                placeholder="Nombre y apellido"
                className="w-full rounded-xl border border-white/[0.08] bg-[#191D26] px-3.5 py-2 text-sm text-[#F4F1EA] placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="reg-email"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]"
              >
                Correo electrónico
              </label>
              <input
                id="reg-email"
                type="email"
                required
                autoComplete="email"
                value={regEmail}
                onChange={(e) => setRegEmail(e.target.value)}
                placeholder="usuario@mlcocina.com"
                className="w-full rounded-xl border border-white/[0.08] bg-[#191D26] px-3.5 py-2 text-sm text-[#F4F1EA] placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="reg-password"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]"
              >
                Contraseña
              </label>
              <input
                id="reg-password"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={regPassword}
                onChange={(e) => setRegPassword(e.target.value)}
                placeholder="Mínimo 6 caracteres"
                className="w-full rounded-xl border border-white/[0.08] bg-[#191D26] px-3.5 py-2 text-sm text-[#F4F1EA] placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="reg-role"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#9CA3AF]"
              >
                Puesto (cupos cerrados)
              </label>
              <select
                id="reg-role"
                value={requestedRole}
                onChange={(e) =>
                  setRequestedRole(e.target.value as RequestableRole)
                }
                className="w-full rounded-xl border border-white/[0.08] bg-[#191D26] px-3.5 py-2 text-sm text-[#F4F1EA] focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              >
                {REQUESTABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_META[r].label} ({r})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#D4AF37] text-[#111317] hover:bg-[#E5C76B] disabled:opacity-50 transition-all py-3 px-4 text-xs font-mono font-semibold uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-black/30"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>
                {loading ? "Creando cuenta..." : "Registrarse y entrar"}
              </span>
            </button>
          </form>
        )}

        <div className="border-t border-white/[0.08] pt-4 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.2em] text-[#9CA3AF]">
          <span>LE CHIQUE // OPS</span>
          <span className="text-[#E5C76B] font-semibold">by ML</span>
        </div>
      </div>
    </div>
  );
}
