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
      const row = data as SettingsRow | null;
      const parsed = row ? parseAccessDelegation(row) : EMPTY_ACCESS_DELEGATION;
      setConfig(parsed);
      setUpdatedAt(row?.updated_at ?? null);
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
