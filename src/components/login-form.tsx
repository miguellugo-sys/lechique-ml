"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Lock,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { isActiveRole, ROLE_META } from "@/lib/roles";
import {
  APP_ROLES,
  REQUESTABLE_ROLES,
  type RequestableRole,
} from "@/types/ops";

interface LoginFormProps {
  isConfigured: boolean;
  nextPath?: string;
}

type AuthTab = "login" | "register";

export function LoginForm({
  isConfigured,
  nextPath = "/comandas",
}: LoginFormProps) {
  const router = useRouter();
  const [tab, setTab] = useState<AuthTab>("login");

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

      // Si no devolvió sesión automática, intentar iniciar sesión directamente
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
        err instanceof Error
          ? err.message
          : "No fue posible registrar la cuenta."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-white text-black flex flex-col justify-between">
      {/* Top bar */}
      <header className="border-b border-black px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="inline-block h-2.5 w-2.5 bg-black" />
          <span className="font-mono text-xs uppercase tracking-[0.22em] font-semibold">
            LE CHIQUE // OPS
          </span>
        </div>
        <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-600">
          SUPABASE · LECHIQUE-OPS
        </span>
      </header>

      {/* Main split */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-12">
        {/* Left: Login & Register Tabs */}
        <section className="lg:col-span-6 flex items-center justify-center px-6 py-12 lg:border-r lg:border-neutral-200">
          <div className="w-full max-w-md space-y-6">
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-neutral-500">
                ACCESO OPERATIVO
              </p>
              <h1 className="text-3xl font-semibold tracking-tight">
                {tab === "login" ? "Iniciar sesión" : "Solicitar acceso"}
              </h1>
              <p className="text-sm text-neutral-600">
                {tab === "login"
                  ? "Autenticación con Supabase Auth y control de acceso por rol."
                  : "Registro directo según cupo disponible (Hostess 2, Gerente/Capitán 3, Cocinero y Mesero abiertos)."}
              </p>
            </div>

            {/* Pestañas B&N */}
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
              <div className="border border-black bg-neutral-100 p-4 flex gap-3 items-start">
                <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold uppercase tracking-wider">
                    Variables de entorno pendientes
                  </p>
                  <p className="text-neutral-700">
                    Copia <code className="font-mono">.env.example</code> a{" "}
                    <code className="font-mono">.env.local</code> y agrega las
                    credenciales de{" "}
                    <code className="font-mono">lechique-ops</code>.
                  </p>
                </div>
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
                    className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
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
                    className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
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
                    className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white transition-colors"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full bg-black text-white hover:bg-neutral-800 disabled:bg-neutral-400 transition-colors py-3 px-4 text-xs font-mono uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Lock className="h-3.5 w-3.5" />
                  <span>
                    {loading ? "Verificando perfil..." : "Entrar a Comandas"}
                  </span>
                  {!loading && <ArrowRight className="h-3.5 w-3.5" />}
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="space-y-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="reg-nombre"
                    className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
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
                    className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="reg-email"
                    className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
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
                    className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="reg-password"
                    className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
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
                    className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="reg-role"
                    className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
                  >
                    Puesto solicitado
                  </label>
                  <select
                    id="reg-role"
                    value={requestedRole}
                    onChange={(e) =>
                      setRequestedRole(e.target.value as RequestableRole)
                    }
                    className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white transition-colors"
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
                  className="w-full bg-black text-white hover:bg-neutral-800 disabled:bg-neutral-400 transition-colors py-3 px-4 text-xs font-mono uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>
                    {loading ? "Creando cuenta..." : "Registrarse y entrar"}
                  </span>
                </button>
              </form>
            )}
          </div>
        </section>

        {/* Right: Roles matrix */}
        <section className="lg:col-span-6 bg-neutral-50 px-6 py-12 flex items-center justify-center border-t lg:border-t-0 border-neutral-200">
          <div className="w-full max-w-lg space-y-6">
            <div className="flex items-center justify-between border-b border-black pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4" />
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  Matriz de Roles
                </h2>
              </div>
              <span className="font-mono text-[11px] text-neutral-500">
                {APP_ROLES.length} ESTADOS
              </span>
            </div>

            <div className="divide-y divide-neutral-200 border border-neutral-200 bg-white">
              {APP_ROLES.map((role) => (
                <div
                  key={role}
                  className="p-3.5 flex items-start justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] font-semibold uppercase tracking-wider bg-black text-white px-2 py-0.5">
                        {role}
                      </span>
                      <span className="text-xs font-medium text-neutral-900">
                        {ROLE_META[role].label}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-600">
                      {ROLE_META[role].description}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <p className="font-mono text-[11px] text-neutral-500 leading-relaxed">
              MODO MANUAL: Gestión directa de comandas e importación de PDF. Sin
              extensión ni sincronización con OpenTable.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-neutral-200 px-6 py-3 flex items-center justify-between font-mono text-[11px] text-neutral-500">
        <span>LE CHIQUE // OPERACIÓN INTERNA</span>
        <span>B&amp;N EDITION</span>
      </footer>
    </div>
  );
}
