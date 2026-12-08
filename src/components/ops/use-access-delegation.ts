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

function isMissingDelegationRpc(error: { code?: string }) {
  return error.code === "PGRST202" || error.code === "42883";
}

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
    let rawConfig: unknown = data;
    let loadedAt = (data as SettingsRow | null)?.updated_at ?? null;

    if (loadError && isMissingDelegationRpc(loadError)) {
      if (role !== "admin") {
        setConfig(EMPTY_ACCESS_DELEGATION);
        setUpdatedAt(null);
        setError("");
        setLoaded(true);
        return;
      }

      const { data: setting, error: fallbackError } = await supabase
        .from("app_settings")
        .select("value, updated_at")
        .eq("key", "ops_access_delegation")
        .maybeSingle();
      if (request !== requestId.current) return;
      if (fallbackError) {
        setError(fallbackError.message);
        setLoaded(true);
        return;
      }
      rawConfig = setting?.value ?? EMPTY_ACCESS_DELEGATION;
      loadedAt = setting?.updated_at ?? null;
    } else if (loadError) {
      setError(loadError.message);
      setLoaded(true);
      return;
    }

    try {
      const parsed = rawConfig ? parseAccessDelegation(rawConfig) : EMPTY_ACCESS_DELEGATION;
      setConfig(parsed);
      setUpdatedAt(loadedAt);
      setError("");
      setLoaded(true);
    } catch (loadErr) {
      setError(loadErr instanceof Error ? loadErr.message : "Configuración de acceso inválida.");
      setLoaded(true);
    }
  }, [role, supabase]);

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

  const save = useCallback(async (nextConfig: AccessDelegationConfig) => {
    if (role !== "admin") throw new Error("Solo administración puede guardar delegaciones.");
    const now = new Date(Math.max(Date.now(), updatedAt ? Date.parse(updatedAt) + 1 : 0)).toISOString();
    const result = await supabase.from("app_settings").upsert({
      key: "ops_access_delegation",
      value: nextConfig,
      updated_by: userId,
      updated_at: now,
    }, { onConflict: "key" }).select("updated_at").single();
    if (result.error) throw new Error(result.error.message);
    setConfig(nextConfig);
    setUpdatedAt(result.data.updated_at);
    setError("");
  }, [role, supabase, updatedAt, userId]);

  return { config, loaded, connected, error, save };
}
