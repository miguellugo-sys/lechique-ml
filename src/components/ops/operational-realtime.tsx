"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";

export type ConnectionState = "connecting" | "connected" | "disconnected";

export function useOperationalRealtime(userId: string) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [state, setState] = useState<ConnectionState>("connecting");
  const [retryNonce, setRetryNonce] = useState(0);
  const stateRef = useRef<ConnectionState>("connecting");

  useEffect(() => {
    if (!userId) return;
    let active = true;
    let retryTimer: number | null = null;
    const channel = supabase.channel(`ops-global:${userId}:${retryNonce}`);

    channel.subscribe((status) => {
      if (!active) return;
      if (status === "SUBSCRIBED") {
        stateRef.current = "connected";
        setState("connected");
      } else if (
        status === "CHANNEL_ERROR" ||
        status === "TIMED_OUT" ||
        status === "CLOSED"
      ) {
        stateRef.current = "disconnected";
        setState("disconnected");
        if (retryTimer === null && document.visibilityState === "visible") {
          retryTimer = window.setTimeout(() => {
            if (active) setRetryNonce((n) => n + 1);
          }, 4000);
        }
      } else {
        stateRef.current = "connecting";
        setState("connecting");
      }
    });

    const onWake = () => {
      if (
        document.visibilityState === "visible" &&
        stateRef.current !== "connected"
      ) {
        setRetryNonce((n) => n + 1);
      }
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);

    return () => {
      active = false;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      void supabase.removeChannel(channel);
    };
  }, [retryNonce, supabase, userId]);

  return state;
}

export function OperationalRealtimeBadge({
  state,
  dark = false,
  compact = false,
}: {
  state: ConnectionState;
  dark?: boolean;
  compact?: boolean;
}) {
  const text =
    state === "connected"
      ? "En vivo"
      : state === "connecting"
        ? "Conectando"
        : "Sin conexi\u00f3n";
  const colors =
    state === "connected"
      ? dark
        ? "border-emerald-300/20 bg-emerald-400/10 text-emerald-200"
        : "border-emerald-200 bg-emerald-50 text-emerald-800"
      : dark
        ? "border-amber-300/20 bg-amber-400/10 text-amber-100"
        : "border-amber-200 bg-amber-50 text-amber-800";
  return (
    <span
      aria-live="polite"
      title={text}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 font-mono text-[10px] uppercase tracking-wide ${colors}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          state === "connected" ? "animate-pulse bg-emerald-500" : "bg-amber-500"
        }`}
      />
      <span className={compact ? "sr-only" : undefined}>{text}</span>
    </span>
  );
}