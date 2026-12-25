"use client";

import { useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import type { RotationWaiter } from "@/components/ops/use-waiter-rotation";

export function isChefOrPrivateTable(mesa?: string | null, categoria?: string | null): boolean {
  const m = (mesa ?? "").trim().toUpperCase();
  const c = (categoria ?? "").trim().toUpperCase();
  return (
    m === "CHEF" ||
    m === "MESA CHEF" ||
    m === "PRIV" ||
    m === "PRIVADO" ||
    m.includes("CHEF") ||
    m.includes("PRIV") ||
    c.includes("PRIVADO")
  );
}

export function splitWaiterPair(raw?: string | null): [string, string] {
  const clean = (raw ?? "").trim();
  if (!clean) return ["", ""];
  const parts = clean
    .split(/\s*(?:\+|&|\/|,|\by\b|\band\b)\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return [parts[0] ?? "", parts[1] ?? ""];
}

export function joinWaiterPair(first: string, second: string): string {
  const a = first.trim();
  const b = second.trim();
  if (a && b && a.toLowerCase() !== b.toLowerCase()) return `${a} y ${b}`;
  return a || b || "";
}

export function WaiterSelect({
  fecha,
  reservationId,
  guest,
  name,
  mesa,
  categoria,
  allowTwoWaiters,
  waiters,
  loaded,
  error,
  onAssigned,
}: {
  fecha: string;
  reservationId: string;
  guest: string;
  name: string;
  mesa?: string | null;
  categoria?: string | null;
  allowTwoWaiters?: boolean;
  waiters: RotationWaiter[];
  loaded: boolean;
  error: string;
  onAssigned?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [writeError, setWriteError] = useState("");
  const active = waiters.filter((waiter) => waiter.active);
  const currentValue = pending ?? name;
  const dualEnabled = allowTwoWaiters ?? isChefOrPrivateTable(mesa, categoria);
  const [firstWaiter, secondWaiter] = splitWaiterPair(currentValue);

  async function assignCombined(nextFirst: string, nextSecond: string) {
    const combined = dualEnabled ? joinWaiterPair(nextFirst, nextSecond) : nextFirst.trim();
    setSaving(true);
    setPending(combined);
    setWriteError("");
    try {
      const { error: rpcError } = await getSupabaseClient().rpc("assign_waiter_rotation", {
        p_fecha: fecha,
        p_reserva_id: reservationId,
        p_waiter: combined || null,
      });
      if (rpcError) {
        setWriteError(rpcError.message);
        return;
      }
      onAssigned?.();
    } catch (err) {
      setWriteError(err instanceof Error ? err.message : "No se pudo asignar el mesero.");
    } finally {
      setSaving(false);
      setPending(null);
    }
  }

  const selectClass =
    "min-h-11 w-full min-w-0 rounded-lg border border-[#D6D3C9] bg-white px-2 text-base text-[#141413] disabled:opacity-70";

  return (
    <div className="min-w-0 space-y-1.5">
      <select
        aria-label={dualEnabled ? `Mesero 1 de ${guest}` : `Mesero de ${guest}`}
        value={firstWaiter}
        disabled={!loaded || Boolean(error) || saving}
        onChange={(event) => void assignCombined(event.target.value, secondWaiter)}
        className={selectClass}
      >
        <option value="">{dualEnabled ? "Mesero 1 (sin asignar)" : "Sin asignar"}</option>
        {firstWaiter && !active.some((waiter) => waiter.name === firstWaiter) && (
          <option value={firstWaiter} disabled>
            {firstWaiter} (fuera de rotación)
          </option>
        )}
        {active.map((waiter) => (
          <option key={waiter.id} value={waiter.name}>
            {waiter.name}
          </option>
        ))}
      </select>

      {dualEnabled && (
        <select
          aria-label={`Mesero 2 de ${guest}`}
          value={secondWaiter}
          disabled={!loaded || Boolean(error) || saving}
          onChange={(event) => void assignCombined(firstWaiter, event.target.value)}
          className={selectClass}
        >
          <option value="">Mesero 2 (opcional)</option>
          {secondWaiter && !active.some((waiter) => waiter.name === secondWaiter) && (
            <option value={secondWaiter} disabled>
              {secondWaiter} (fuera de rotación)
            </option>
          )}
          {active.map((waiter) => (
            <option key={waiter.id} value={waiter.name}>
              {waiter.name}
            </option>
          ))}
        </select>
      )}

      {(writeError || error) && (
        <p role="alert" className="text-xs text-red-700">
          {writeError || error}
        </p>
      )}
    </div>
  );
}