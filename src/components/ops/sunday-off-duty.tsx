"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BrandLogos } from "@/components/brand-logos";
import { getSupabaseClient } from "@/lib/supabase";
import { pickDifferent, SUNDAY_FORTUNES, SUNDAY_MISSIONS } from "@/lib/sundayOffDuty";
import type { UserProfile } from "@/types/ops";

type Settings = { fortunes: string[]; missions: string[]; [key: string]: unknown };
type SettingsRow = { value: unknown; updated_at: string };

function parseSettings(value: unknown): Settings {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("La configuración de Modo Domingo no tiene un formato válido.");
  }
  const record = value as Record<string, unknown>;
  function entries(key: string): string[] {
    const list = record[key];
    if (list === undefined) return [];
    if (!Array.isArray(list) || !list.every((item) => typeof item === "string" && item.trim())) {
      throw new Error(`La lista ${key} de Modo Domingo no tiene un formato válido.`);
    }
    return list;
  }
  return { ...record, fortunes: entries("fortunes"), missions: entries("missions") };
}

export function SundayOffDuty({ profile, onOpenStudio }: { profile: UserProfile; onOpenStudio: () => void }) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [settings, setSettings] = useState<Settings>({ fortunes: [], missions: [] });
  const [version, setVersion] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [kind, setKind] = useState<"fortunes" | "missions">("missions");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [result, setResult] = useState<{ fortune: string; mission: string } | null>(null);
  const rollTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error: loadError } = await supabase.from("app_settings")
        .select("value,updated_at").eq("key", "sunday_off_duty").maybeSingle();
      if (!active) return;
      if (loadError) {
        setError(`No se pudieron cargar las ideas adicionales: ${loadError.message}`);
        return;
      }
      try {
        const row = data as SettingsRow | null;
        if (row && (typeof row.updated_at !== "string" || Number.isNaN(Date.parse(row.updated_at)))) {
          throw new Error("Falta una versión válida de la configuración.");
        }
        setSettings(row ? parseSettings(row.value) : { fortunes: [], missions: [] });
        setVersion(row?.updated_at ?? null);
        setLoaded(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Configuración inválida.");
      }
    }
    void load();
    return () => {
      active = false;
      if (rollTimeout.current) clearTimeout(rollTimeout.current);
    };
  }, [supabase]);

  function roll() {
    if (rolling) return;
    navigator.vibrate?.(35);
    const next = {
      fortune: pickDifferent([...new Set([...SUNDAY_FORTUNES, ...settings.fortunes])], result?.fortune ?? null),
      mission: pickDifferent([...new Set([...SUNDAY_MISSIONS, ...settings.missions])], result?.mission ?? null),
    };
    setRolling(true);
    rollTimeout.current = setTimeout(() => {
      setResult(next);
      setRolling(false);
      rollTimeout.current = null;
    }, 650);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entry = text.trim();
    if (!entry || saving || !loaded || profile.role !== "admin") return;
    const next = { ...settings, [kind]: [...settings[kind], entry] };
    setSaving(true);
    setError("");
    try {
      const now = new Date(Math.max(Date.now(), version ? Date.parse(version) + 1 : 0)).toISOString();
      const payload = { value: next, updated_by: profile.id, updated_at: now };
      const write = version
        ? await supabase.from("app_settings").update(payload).eq("key", "sunday_off_duty").eq("updated_at", version).select("updated_at")
        : await supabase.from("app_settings").insert({ key: "sunday_off_duty", ...payload }).select("updated_at");
      if (write.error) throw new Error(write.error.message);
      if (!write.data?.length) {
        throw new Error("La configuración cambió en otro dispositivo. Vuelve a abrir Modo Domingo antes de guardar.");
      }
      setSettings(next);
      setVersion(write.data[0].updated_at);
      setText("");
      setFormOpen(false);
    } catch (err) {
      setError(`No se pudo guardar la idea: ${err instanceof Error ? err.message : "Error inesperado."}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-screen bg-[#F6F5F0] px-4 py-6 text-[#141413] sm:px-8 sm:py-10">
      <div className="mx-auto w-full max-w-4xl">
        <div className="mb-10 flex items-center justify-between gap-4 sm:mb-14">
          <BrandLogos variant="light" />
          <span className="rounded-full border border-[#E11D48]/20 bg-white px-3 py-2 text-[10px] font-bold tracking-wider text-[#E11D48]">DOMINGO · RESTAURANTE CERRADO</span>
        </div>
        <div className="grid gap-8 md:grid-cols-[1fr_1fr] md:items-center md:gap-14">
          <section>
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-[#E11D48]">Un momento para ti</p>
            <h1 className="max-w-lg text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">Hoy se apagan los fuegos.</h1>
            <p className="mt-5 max-w-md text-base leading-7 text-[#595954]">El equipo cerró una semana de trabajo y hospitalidad. Hoy toca bajar el ritmo, recargar energía y disfrutar también del otro lado de la mesa.</p>
          </section>
          <section className="rounded-[2rem] border border-[#E7E5DE] bg-white p-5 text-center shadow-sm sm:p-8">
            <button type="button" onClick={roll} disabled={rolling}
              aria-label="Tirar el dado" className={`mx-auto flex min-h-[88px] min-w-[88px] items-center justify-center rounded-3xl bg-[#141413] text-5xl shadow-lg touch-manipulation disabled:opacity-80 ${rolling ? "animate-sunday-die" : ""}`}>
              🎲
            </button>
            <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-[#777771]">Un domingo a tu manera</p>
            <div aria-live="polite" className="mt-6 min-h-40 space-y-4 text-left">
              {result ? <>
                <div className="rounded-2xl bg-[#F6F5F0] p-4"><h2 className="text-sm font-bold">✨ Tu Suerte del Domingo</h2><p className="mt-1 text-sm leading-6">{result.fortune}</p></div>
                <div className="rounded-2xl bg-[#F6F5F0] p-4"><h2 className="text-sm font-bold">🎯 Misión del Día</h2><p className="mt-1 text-sm leading-6">{result.mission}</p></div>
              </> : <p className="py-8 text-center text-sm text-[#71717A]">Tira el dado y descubre una idea para desconectar.</p>}
            </div>
            <button type="button" onClick={roll} disabled={rolling}
              className="mt-5 min-h-12 w-full rounded-xl bg-[#E11D48] px-5 py-3 font-semibold text-white touch-manipulation disabled:opacity-60">
              {result ? "Tirar de nuevo" : "🎲 Tirar el dado"}
            </button>
            <button type="button" onClick={onOpenStudio} className="mt-3 min-h-11 w-full rounded-xl px-2 text-sm font-medium text-[#595954] underline-offset-4 hover:underline touch-manipulation">
              Abrir Studio operativo de todos modos →
            </button>
          </section>
        </div>
        {error && <p role="alert" className="mt-5 text-sm text-red-700">{error}</p>}
        {profile.role === "admin" && <div className="mt-8 border-t border-[#E7E5DE] pt-5">
          <button type="button" onClick={() => setFormOpen(!formOpen)} className="min-h-11 text-sm font-semibold text-[#595954] touch-manipulation">+ Agregar suerte / lugar</button>
          {formOpen && <form onSubmit={(event) => void save(event)} className="mt-2 flex max-w-2xl flex-col gap-3 sm:flex-row">
            <label className="sr-only" htmlFor="sunday-kind">Tipo de idea</label>
            <select id="sunday-kind" value={kind} onChange={(event) => setKind(event.target.value === "fortunes" ? "fortunes" : "missions")} className="min-h-11 rounded-xl border border-[#E7E5DE] bg-white px-3 text-base"><option value="missions">Misión o lugar</option><option value="fortunes">Suerte</option></select>
            <label className="sr-only" htmlFor="sunday-entry">Nueva idea</label>
            <input id="sunday-entry" value={text} onChange={(event) => setText(event.target.value)} required maxLength={500} placeholder="Escribe una idea" className="min-h-11 min-w-0 flex-1 rounded-xl border border-[#E7E5DE] bg-white px-3 text-base" />
            <button type="submit" disabled={!loaded || saving || !text.trim()} className="min-h-11 rounded-xl bg-[#141413] px-4 font-semibold text-white disabled:opacity-50">{saving ? "Guardando..." : "Guardar"}</button>
          </form>}
        </div>}
      </div>
    </main>
  );
}
