"use client";

import { useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import type { RotationWaiter } from "@/components/ops/use-waiter-rotation";

export function WaiterSelect({ fecha, reservationId, guest, name, waiters, loaded, error, onAssigned }: {
  fecha: string;
  reservationId: string;
  guest: string;
  name: string;
  waiters: RotationWaiter[];
  loaded: boolean;
  error: string;
  onAssigned?: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [writeError, setWriteError] = useState("");
  const active = waiters.filter((waiter) => waiter.active);
  const value = pending ?? name;
  async function assign(next: string) {
    setSaving(true);
    setPending(next);
    setWriteError("");
    try {
      const { error: rpcError } = await getSupabaseClient().rpc("assign_waiter_rotation", {
        p_fecha: fecha, p_reserva_id: reservationId, p_waiter: next || null,
      });
      if (rpcError) {
        setWriteError(rpcError.code === "PGRST202" || rpcError.code === "42883"
          ? "Falta aplicar supabase/mejoras-operativas.sql."
          : rpcError.message);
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
  return <div className="min-w-0">
    <select aria-label={`Mesero de ${guest}`} value={value} disabled={!loaded || Boolean(error) || saving}
      onChange={(event) => void assign(event.target.value)}
      className="min-h-11 w-full min-w-0 rounded-lg border border-[#D6D3C9] bg-white px-2 text-base text-[#141413] disabled:opacity-70">
      <option value="">Sin asignar</option>
      {value && !active.some((waiter) => waiter.name === value) && <option value={value} disabled>{value} (fuera de rotación)</option>}
      {active.map((waiter) => <option key={waiter.id} value={waiter.name}>{waiter.name}</option>)}
    </select>
    {(writeError || error) && <p role="alert" className="text-xs text-red-700">{writeError || error}</p>}
  </div>;
}
