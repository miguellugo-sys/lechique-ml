"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import {
  EMPTY_ACCESS_DELEGATION,
  parseAccessDelegation,
  type AccessDelegationConfig,
} from "@/lib/accessDelegation";
import type { ActiveRole } from "@/types/ops";

type SettingsRow = Record<string, unknown> & { updated_at?: string };

export function useAccessDelegation(userId: string, role: ActiveRole) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [config, setConfig] = useState<AccessDelegationConfig>(EMPTY_ACCESS_DELEGATION);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    const { data, error: loadError } = await supabase.rpc("get_ops_access_delegation");
    if (request !== requestId.current) return;
    if (loadError) {
      setError(loadError.message);
      setLoaded(true);
      return;
    }

    try {
      const parsed = parseAccessDelegation(data);
      setConfig(parsed);
      setUpdatedAt((data as SettingsRow).updated_at ?? null);
      setError("");
      setLoaded(true);
    } catch (loadErr) {
      setError(loadErr instanceof Error ? loadErr.message : "Configuración de acceso inválida.");
      setLoaded(true);
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel("ops-access-delegation")
      .on("broadcast", { event: "ops_access_delegation_changed" },
        () => { if (active) void refresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setConnected(true);
          void Promise.resolve().then(() => { if (active) return refresh(); });
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setConnected(false);
        }
      });
    void Promise.resolve().then(() => { if (active) return refresh(); });
    return () => {
      active = false;
      requestId.current += 1;
      void supabase.removeChannel(channel);
    };
  }, [refresh, supabase, userId]);

  const save = useCallback(async (nextConfig: AccessDelegationConfig, expectedVersion: string | null) => {
    if (role !== "admin") throw new Error("Solo administración puede guardar delegaciones.");
    const now = new Date(Math.max(Date.now(), updatedAt ? Date.parse(updatedAt) + 1 : 0)).toISOString();
    if (!loaded || error) throw new Error("No se puede guardar sin cargar la delegación vigente.");
    if (expectedVersion !== updatedAt) throw new Error("La delegación cambió en otro dispositivo. Descarta los cambios y vuelve a intentarlo.");
    const payload = {
      key: "ops_access_delegation",
      value: nextConfig,
      updated_by: userId,
      updated_at: now,
    };
    const result = updatedAt
      ? await supabase.from("app_settings").update(payload).eq("key", payload.key).eq("updated_at", updatedAt).select("updated_at").maybeSingle()
      : await supabase.from("app_settings").insert(payload).select("updated_at").single();
    if (result.error) throw new Error(result.error.message);
    if (!result.data) throw new Error("La delegación cambió en otro dispositivo. Recarga antes de guardar.");
    setConfig(nextConfig);
    setUpdatedAt(result.data.updated_at);
    setError("");
  }, [error, loaded, role, supabase, updatedAt, userId]);

  return { config, loaded, connected, error, updatedAt, save, refresh };
}
