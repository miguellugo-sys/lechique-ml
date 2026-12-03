"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Lock, ShieldCheck, AlertCircle } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { ROLE_META } from "@/lib/roles";
import { APP_ROLES } from "@/types/ops";

interface LoginFormProps {
  isConfigured: boolean;
  nextPath?: string;
}

export function LoginForm({ isConfigured, nextPath = "/comandas" }: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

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
        setError(signInError?.message ?? "No fue posible validar el acceso.");
        return;
      }

      // Consultar profiles y validar rol estricto
      const { data: profileData, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", authData.user.id)
        .single();

      const validRoles = APP_ROLES as readonly string[];
      if (
        profileError ||
        !profileData?.role ||
        !validRoles.includes(profileData.role)
      ) {
        await supabase.auth.signOut();
        setError(
          profileError
            ? `Acceso denegado: ${profileError.message}`
            : "Tu usuario no tiene un rol válido asignado en profiles."
        );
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
        {/* Left: Login Form */}
        <section className="lg:col-span-6 flex items-center justify-center px-6 py-12 lg:border-r lg:border-neutral-200">
          <div className="w-full max-w-md space-y-8">
            <div className="space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-neutral-500">
                ACCESO OPERATIVO
              </p>
              <h1 className="text-3xl font-semibold tracking-tight">
                Iniciar sesión
              </h1>
              <p className="text-sm text-neutral-600">
                Autenticación con Supabase Auth y control de acceso por rol.
              </p>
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
                    credenciales de <code className="font-mono">lechique-ops</code>.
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

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-1.5">
                <label
                  htmlFor="email"
                  className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
                >
                  Correo electrónico
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="operacion@lechique.ml"
                  className="w-full border border-neutral-300 focus:border-black focus:outline-none px-3.5 py-2.5 text-sm bg-white transition-colors"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="password"
                  className="block font-mono text-[11px] uppercase tracking-[0.16em] text-neutral-700"
                >
                  Contraseña
                </label>
                <input
                  id="password"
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
                <span>{loading ? "Validando acceso..." : "Entrar a Comandas"}</span>
                {!loading && <ArrowRight className="h-3.5 w-3.5" />}
              </button>
            </form>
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
                5 NIVELES
              </span>
            </div>

            <div className="divide-y divide-neutral-200 border border-neutral-200 bg-white">
              {APP_ROLES.map((role) => (
                <div
                  key={role}
                  className="p-4 flex items-start justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold uppercase tracking-wider bg-black text-white px-2 py-0.5">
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
              sincronización en vivo con OpenTable.
            </p>
          </div>
        </section>
      </main>

      <footer className="border-t border-neutral-200 px-6 py-3 flex items-center justify-between font-mono text-[11px] text-neutral-500">
        <span>LE CHIQUE // OPERACIÓN INTERNA</span>
        <span>B&N EDITION</span>
      </footer>
    </div>
  );
}
