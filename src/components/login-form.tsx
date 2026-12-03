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

  // Login state
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  // Register state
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
    <div className="relative min-h-screen w-full bg-[#1C2127] flex items-center justify-center p-4 overflow-hidden">
      {/* Fondo de pantalla completa con velo sutil */}
      {activeBg && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={activeBg}
          alt=""
          onError={() => setBgIndex((prev) => prev + 1)}
          className="absolute inset-0 h-full w-full object-cover grayscale contrast-125 opacity-25 pointer-events-none select-none"
        />
      )}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[#1C2127]/75 backdrop-blur-[1px]"
      />

      {/* Tarjeta blanca centrada estilo OpenTable */}
      <div className="relative z-10 bg-white text-black shadow-2xl rounded-sm max-w-md w-full p-8 space-y-6">
        <div className="flex flex-col items-center gap-3 border-b border-neutral-200 pb-5">
          <BrandLogos />
          <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-neutral-500">
            SISTEMA OPERATIVO · GUESTCENTER
          </p>
        </div>

        {/* Pestañas INICIAR SESIÓN / REGISTRARSE */}
        <div className="grid grid-cols-2 border border-black">
          <button
            type="button"
            onClick={() => switchTab("login")}
            className={`py-2.5 font-mono text-[11px] uppercase tracking-[0.16em] transition-colors cursor-pointer ${
              tab === "login"
                ? "bg-black text-white"
                : "bg-white text-black hover:bg-neutral-100"
            }`}
          >
            INICIAR SESIÓN
          </button>
          <button
            type="button"
            onClick={() => switchTab("register")}
            className={`py-2.5 font-mono text-[11px] uppercase tracking-[0.16em] border-l border-black transition-colors cursor-pointer ${
              tab === "register"
                ? "bg-black text-white"
                : "bg-white text-black hover:bg-neutral-100"
            }`}
          >
            REGISTRARSE
          </button>
        </div>

        {!isConfigured && (
          <div className="border border-black bg-neutral-100 p-3.5 flex gap-2.5 items-start text-xs">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>
              Configura <code className="font-mono">.env.local</code> con las
              credenciales de <code className="font-mono">lechique-ops</code>.
            </span>
          </div>
        )}

        {error && (
          <div className="border border-black bg-black text-white p-3.5 text-xs flex items-start gap-2.5">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="border border-black bg-neutral-100 text-black p-3.5 text-xs flex items-start gap-2.5">
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {tab === "login" ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-email"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700"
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
                className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700"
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
                className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#1C2127] text-white hover:bg-black disabled:bg-neutral-400 transition-colors py-3 px-4 text-xs font-mono uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer"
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
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700"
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
                className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2 text-sm bg-white"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="reg-email"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700"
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
                className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2 text-sm bg-white"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="reg-password"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700"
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
                className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2 text-sm bg-white"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="reg-role"
                className="block font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700"
              >
                Puesto (cupos cerrados)
              </label>
              <select
                id="reg-role"
                value={requestedRole}
                onChange={(e) =>
                  setRequestedRole(e.target.value as RequestableRole)
                }
                className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2 text-sm bg-white"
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
              className="w-full bg-[#1C2127] text-white hover:bg-black disabled:bg-neutral-400 transition-colors py-3 px-4 text-xs font-mono uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span>
                {loading ? "Creando cuenta..." : "Registrarse y entrar"}
              </span>
            </button>
          </form>
        )}

        <div className="border-t border-neutral-200 pt-4 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.2em] text-neutral-500">
          <span>LE CHIQUE // OPS</span>
          <span className="text-black font-semibold">by ML</span>
        </div>
      </div>
    </div>
  );
}
