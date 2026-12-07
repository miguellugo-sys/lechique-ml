"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Lock,
  UserPlus,
} from "lucide-react";
import { BrandLogos, MlMonogramLogo } from "@/components/brand-logos";
import { useBrandLogos } from "@/lib/brandLogos";
import { recordLoginEvent } from "@/lib/loginLogs";
import { getSupabaseClient } from "@/lib/supabase";
import {
  DEFAULT_ROLE_QUOTAS,
  isActiveRole,
  mergeRoleQuotas,
  ROLE_META,
  type RoleQuotas,
} from "@/lib/roles";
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
  const brandLogos = useBrandLogos();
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
  const [loginSuccessTransition, setLoginSuccessTransition] = useState(false);
  const [loginDestination, setLoginDestination] = useState(nextPath);
  const [roleQuotas, setRoleQuotas] = useState<RoleQuotas>(DEFAULT_ROLE_QUOTAS);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isConfigured) return;
    let active = true;
    async function loadQuotas() {
      try {
        const supabase = getSupabaseClient();
        const { data } = await supabase
          .from("app_settings")
          .select("value")
          .eq("key", "role_quotas")
          .maybeSingle();
        if (active && data?.value) {
          setRoleQuotas(
            mergeRoleQuotas(data.value as Partial<Record<string, unknown>>)
          );
        }
      } catch {
        // Respaldo con DEFAULT_ROLE_QUOTAS
      }
    }
    void loadQuotas();
    return () => {
      active = false;
    };
  }, [isConfigured]);

  useEffect(() => {
    if (!loginSuccessTransition) return;
    const timer = setTimeout(() => {
      router.replace(loginDestination);
      router.refresh();
    }, 3000);
    return () => clearTimeout(timer);
  }, [loginSuccessTransition, loginDestination, router]);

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

      void recordLoginEvent(supabase, {
        userId: authData.user.id,
        email: authData.user.email ?? email.trim(),
        fullName:
          typeof profileData.nombre === "string" && profileData.nombre.trim()
            ? profileData.nombre
            : null,
        role: profileData.role,
        eventType: "login",
        deduplicateSession: false,
      });

      setLoginDestination(profileData.role === "chef_firma" ? "/comandas" : nextPath);
      setLoginSuccessTransition(true);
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
      const { count: roleCount, error: countError } = await supabase
        .from("profiles")
        .select("id", { count: "exact", head: true })
        .eq("role", requestedRole);

      const maxForRole = roleQuotas[requestedRole];
      if (
        !countError &&
        typeof roleCount === "number" &&
        roleCount >= maxForRole
      ) {
        setError(
          `El cupo para ${ROLE_META[requestedRole].label} (${roleCount}/${maxForRole}) está completo. Contacta a Administración.`
        );
        return;
      }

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
          void recordLoginEvent(supabase, {
            userId: activeUser.id,
            email: activeUser.email ?? regEmail.trim(),
            fullName:
              typeof profileData.nombre === "string" &&
              profileData.nombre.trim()
                ? profileData.nombre
                : null,
            role: profileData.role,
            eventType: "login",
            deduplicateSession: false,
          });

          setLoginDestination(profileData.role === "chef_firma" ? "/comandas" : nextPath);
          setLoginSuccessTransition(true);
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
    <>
      {loginSuccessTransition && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#11131A] text-[#F4F1EA] overflow-hidden px-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute h-80 w-80 rounded-full bg-[#C41E3A]/20 blur-3xl animate-ml-heartbeat"
          />
          <div className="relative z-10 flex flex-col items-center text-center gap-6">
            <div className="animate-ml-heartbeat">
              <div className="animate-ml-glow-blink relative flex items-center justify-center p-2">
                <MlMonogramLogo variant="dark" size="lg" showByLabel={false} />
              </div>
            </div>

            <div className="flex items-center gap-3 opacity-90">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={brandLogos.michelin_logo}
                alt="Guía Michelin"
                className="h-6 w-auto object-contain select-none"
              />
              <span className="h-4 w-px bg-white/20" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={brandLogos.lechique_logo}
                alt="Le Chique"
                className="h-6 w-auto object-contain brightness-0 invert select-none"
              />
            </div>

            <div className="w-64 space-y-2.5 pt-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-white/75">
                Iniciando sesión · Le Chique
              </p>
              <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-gradient-to-r from-[#C41E3A] via-[#F4F1EA] to-[#C41E3A] animate-ml-progress" />
              </div>
            </div>
          </div>
        </div>
      )}

      {!loginSuccessTransition && (
        <div className="min-h-screen w-full overflow-x-hidden bg-[#FAF9F5] text-[#18181B] grid grid-cols-1 lg:grid-cols-2">
      {/* Mitad Izquierda Editorial (oculta en móvil, visible en desktop) */}
      <div className="relative hidden lg:flex flex-col justify-between p-10 bg-[#18181B] text-white overflow-hidden">
        {activeBg && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={activeBg}
            alt=""
            onError={() => setBgIndex((prev) => prev + 1)}
            className="absolute inset-0 h-full w-full object-cover opacity-40 scale-105 pointer-events-none select-none"
          />
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-t from-[#18181B] via-[#18181B]/65 to-[#18181B]/45"
        />

        <div className="relative z-10 flex items-center justify-between">
          <div className="bg-[#18181B]/80 backdrop-blur-md border border-white/10 rounded-2xl px-4 py-3">
            <BrandLogos variant="dark" />
          </div>
          <span className="rounded-full border border-white/20 bg-white/10 backdrop-blur-md px-3.5 py-1 font-mono text-[10px] uppercase tracking-[0.2em] text-white/90">
            Riviera Maya · México
          </span>
        </div>

        <div className="relative z-10 max-w-md space-y-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-white/60">
            Culinary Intelligence &amp; Service Studio
          </p>
          <blockquote className="text-2xl font-medium tracking-tight leading-snug text-white">
            &ldquo;Cada tiempo es una coreografía exacta entre sala, cocina y
            hospitalidad sin fricciones.&rdquo;
          </blockquote>
          <p className="font-mono text-xs text-white/70">
            LE CHIQUE · GUÍA MICHELIN
          </p>
        </div>
      </div>

      {/* Mitad Derecha Formulario Minimalista */}
      <div className="flex flex-col justify-between p-6 sm:p-10 lg:p-14 bg-[#FAF9F5]">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <div className="bg-[#18181B] rounded-2xl px-3.5 py-2 min-w-0">
            <BrandLogos variant="dark" />
          </div>
          <MlMonogramLogo variant="light" size="sm" showByLabel={false} />
        </div>

        <div className="my-auto mx-auto w-full max-w-md space-y-6 py-8">
          <div className="space-y-1.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#71717A]">
              Acceso Operativo
            </p>
            <h1 className="text-2xl font-semibold tracking-tight text-[#18181B]">
              {tab === "login"
                ? "Bienvenido a Le Chique Studio"
                : "Solicitar acceso al equipo"}
            </h1>
          </div>

          {/* Pestañas tipo cápsula */}
          <div className="grid grid-cols-2 rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE]">
            <button
              type="button"
              onClick={() => switchTab("login")}
              className={`py-2 rounded-full font-mono text-[11px] uppercase tracking-[0.14em] transition-all duration-200 cursor-pointer ${
                tab === "login"
                  ? "bg-[#18181B] text-white font-semibold shadow-sm"
                  : "text-[#71717A] hover:text-[#18181B]"
              }`}
            >
              INICIAR SESIÓN
            </button>
            <button
              type="button"
              onClick={() => switchTab("register")}
              className={`py-2 rounded-full font-mono text-[11px] uppercase tracking-[0.14em] transition-all duration-200 cursor-pointer ${
                tab === "register"
                  ? "bg-[#18181B] text-white font-semibold shadow-sm"
                  : "text-[#71717A] hover:text-[#18181B]"
              }`}
            >
              REGISTRARSE
            </button>
          </div>

          {!isConfigured && (
            <div className="rounded-2xl border border-[#FED7AA] bg-[#FFF1EE] text-[#C2410C] p-3.5 flex gap-2.5 items-start text-xs">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>
                Configura <code className="font-mono">.env.local</code> con las
                credenciales de <code className="font-mono">lechique-ops</code>.
              </span>
            </div>
          )}

          {error && (
            <div className="rounded-2xl border border-[#FED7AA] bg-[#FFF1EE] text-[#C2410C] p-3.5 text-xs flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="rounded-2xl border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] p-3.5 text-xs flex items-start gap-2.5">
              <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {tab === "login" ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="login-email"
                  className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]"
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
                  className="w-full rounded-xl border border-[#E7E5DE] bg-white px-4 py-2.5 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 focus:border-[#18181B] transition-all"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]"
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
                  className="w-full rounded-xl border border-[#E7E5DE] bg-white px-4 py-2.5 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 focus:border-[#18181B] transition-all"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-full bg-[#18181B] text-white hover:bg-[#27272A] disabled:opacity-50 transition-all py-3 px-5 text-xs font-mono font-semibold uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>
                  {loading ? "Verificando perfil..." : "Entrar a Studio"}
                </span>
                {!loading && <ArrowRight className="h-3.5 w-3.5" />}
              </button>
            </form>
          ) : (
            <form onSubmit={handleRegister} className="space-y-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="reg-nombre"
                  className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]"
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
                  className="w-full rounded-xl border border-[#E7E5DE] bg-white px-4 py-2 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 focus:border-[#18181B]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="reg-email"
                  className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]"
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
                  className="w-full rounded-xl border border-[#E7E5DE] bg-white px-4 py-2 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 focus:border-[#18181B]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="reg-password"
                  className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]"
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
                  className="w-full rounded-xl border border-[#E7E5DE] bg-white px-4 py-2 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 focus:border-[#18181B]"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="reg-role"
                  className="block font-mono text-[10px] uppercase tracking-[0.16em] text-[#71717A]"
                >
                  Puesto (cupos cerrados)
                </label>
                <select
                  id="reg-role"
                  value={requestedRole}
                  onChange={(e) =>
                    setRequestedRole(e.target.value as RequestableRole)
                  }
                  className="w-full rounded-xl border border-[#E7E5DE] bg-white px-4 py-2 text-sm text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 focus:border-[#18181B]"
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
                className="w-full rounded-full bg-[#18181B] text-white hover:bg-[#27272A] disabled:opacity-50 transition-all py-3 px-5 text-xs font-mono font-semibold uppercase tracking-[0.18em] flex items-center justify-center gap-2 cursor-pointer shadow-sm"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>
                  {loading ? "Creando cuenta..." : "Registrarse y entrar"}
                </span>
              </button>
            </form>
          )}
        </div>

        <div className="border-t border-[#E7E5DE] pt-4 flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-[0.2em] text-[#71717A]">
          <span className="truncate">LE CHIQUE // STUDIO CULINARIO</span>
          <MlMonogramLogo variant="light" size="sm" showByLabel={false} />
        </div>
      </div>
    </div>
      )}
    </>
  );
}
