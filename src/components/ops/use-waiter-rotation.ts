"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";

export type RotationWaiter = { id: string; name: string; active: boolean };

function parseRotation(value: unknown): RotationWaiter[] {
  if (!Array.isArray(value)) throw new Error("La rotación de meseros tiene un formato inválido.");
  const ids = new Set<string>();
  const names = new Set<string>();
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== "object" || !("id" in entry) || !("name" in entry) || !("active" in entry)
      || typeof entry.id !== "string" || !entry.id || typeof entry.name !== "string" || !entry.name.trim()
      || typeof entry.active !== "boolean") {
      throw new Error("La rotación de meseros tiene un registro inválido.");
    }
    const name = entry.name.trim();
    const key = name.toLocaleLowerCase("es");
    if (ids.has(entry.id) || names.has(key)) throw new Error("La rotación contiene meseros duplicados.");
    ids.add(entry.id);
    names.add(key);
    return { id: entry.id, name, active: entry.active };
  });
}

export function useWaiterRotation() {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const instance = useId();
  const request = useRef(0);
  const [waiters, setWaiters] = useState<RotationWaiter[]>([]);
  const [version, setVersion] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const current = ++request.current;
    const result = await supabase.from("app_settings").select("value, updated_at").eq("key", "waiters_rotation").maybeSingle();
    if (current !== request.current) return;
    if (result.error) { setError(result.error.message); setLoaded(false); return; }
    try {
      setWaiters(result.data ? parseRotation(result.data.value) : []);
      setVersion(result.data?.updated_at ?? null);
      setLoaded(true);
      setError("");
    } catch (err) {
      setLoaded(false);
      setError(err instanceof Error ? err.message : "No se pudo leer la rotación.");
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel(`waiters-rotation:${instance}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "app_settings", filter: "key=eq.waiters_rotation" },
        () => { if (active) void refresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") void refresh();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setError("No se pudo sincronizar la rotación de meseros.");
        }
      });
    void Promise.resolve().then(() => { if (active) return refresh(); });
    return () => { active = false; request.current += 1; void supabase.removeChannel(channel); };
  }, [instance, refresh, supabase]);

  const save = useCallback(async (next: RotationWaiter[], expected: string | null, userId: string) => {
    const valid = parseRotation(next);
    if (!loaded || error || version !== expected) throw new Error("La rotación cambió o no está disponible. Recarga antes de guardar.");
    const now = new Date(Math.max(Date.now(), version ? Date.parse(version) + 1 : 0)).toISOString();
    const payload = { key: "waiters_rotation", value: valid, updated_by: userId, updated_at: now };
    const result = version
      ? await supabase.from("app_settings").update(payload).eq("key", payload.key).eq("updated_at", version).select("updated_at").maybeSingle()
      : await supabase.from("app_settings").insert(payload).select("updated_at").single();
    if (result.error) throw new Error(result.error.message);
    if (!result.data) throw new Error("La rotación cambió en otro dispositivo. Recarga antes de guardar.");
    request.current += 1;
    setWaiters(valid);
    setVersion(result.data.updated_at);
  }, [error, loaded, supabase, version]);

  return { waiters, version, loaded, error, refresh, save };
}
