"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { unpackShiftComandasRows } from "@/lib/closureNormalizer";
import { getSupabaseClient } from "@/lib/supabase";
import { modifyShiftComandasInCloud } from "@/lib/supabaseSafeWrite";
import { getTodayInTimeZone } from "@/lib/timezone";
import type { ShiftComanda, UserProfile } from "@/types/ops";

type Draft = { mesa: string; hora: string; pax: string; notas: string };
const fields = (row: ShiftComanda): Draft => ({ mesa: row.mesa, hora: row.hora ?? "", pax: String(row.pax), notas: row.notas ?? "" });

export function AdminShiftComandasPanel({ profile }: { profile: UserProfile }) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const instance = useId();
  const request = useRef(0);
  const [fecha, setFecha] = useState(() => getTodayInTimeZone());
  const [rows, setRows] = useState<ShiftComanda[]>([]);
  const [editId, setEditId] = useState("");
  const [original, setOriginal] = useState<Draft | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    const token = ++request.current;
    const result = await supabase.from("shift_comandas").select("*").or(`fecha.eq.${fecha},service_date.eq.${fecha}`).maybeSingle();
    if (token !== request.current) return;
    if (result.error) { setError(result.error.message); return; }
    setRows(unpackShiftComandasRows(result.data ? [result.data] : [], fecha).filter((row) => (row.fecha || row.service_date) === fecha));
    setError("");
  }, [fecha, supabase]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel(`admin-shift:${instance}:${fecha}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "shift_comandas" }, () => { if (active) void refresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") void refresh();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setError("No se pudo sincronizar el turno.");
      });
    void Promise.resolve().then(() => { if (active) return refresh(); });
    return () => { active = false; request.current += 1; void supabase.removeChannel(channel); };
  }, [fecha, instance, refresh, supabase]);

  async function save() {
    if (!draft || !original || busy) return;
    const pax = Number(draft.pax);
    if (!Number.isInteger(pax) || pax < 1) { setError("El PAX debe ser un entero positivo."); return; }
    const patch: Partial<ShiftComanda> = {};
    if (draft.mesa !== original.mesa) patch.mesa = draft.mesa.trim();
    if (draft.hora !== original.hora) patch.hora = draft.hora.trim() || null;
    if (draft.pax !== original.pax) patch.pax = pax;
    if (draft.notas !== original.notas) patch.notas = draft.notas.trim() || null;
    setBusy(true);
    try {
      let auditError = "";
      if (Object.keys(patch).length) {
        const result = await modifyShiftComandasInCloud(supabase, fecha, { kind: "update", id: editId, patch }, profile.id, profile.nombre);
        if (result.error) { setError(result.error); return; }
        const audit = await supabase.from("audit_logs").insert({
          actor_id: profile.id, actor_email: profile.email, actor_role: profile.role,
          action: "shift_comanda.updated", entity: "shift_comandas", entity_id: editId, details: patch,
        });
        if (audit.error) auditError = `La comanda se guardó, pero no se registró la auditoría: ${audit.error.message}`;
      }
      setDraft(null); setOriginal(null); setEditId("");
      await refresh();
      if (auditError) setError(auditError);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la comanda.");
    } finally { setBusy(false); }
  }
  return <section className="mx-3 space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-4 sm:mx-6">
    <h3 className="font-bold">Comandas del turno</h3>
    <label className="block max-w-64 text-sm">Fecha del turno
      <input type="date" value={fecha} disabled={busy} onChange={(event) => {
        setFecha(event.target.value); setDraft(null); setOriginal(null); setEditId("");
      }} className="min-h-11 w-full rounded-lg border border-[#E7E5DE] px-2 text-base" />
    </label>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {rows.length === 0 && <p className="text-sm text-[#71717A]">Sin comandas para esta fecha.</p>}
    {rows.map((row) => <div key={row.id} className="border-t border-[#E7E5DE] py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">{row.huesped} · Mesa {row.mesa} · {row.hora || "Sin hora"} · {row.pax} PAX</p>
        <button type="button" disabled={busy} className="min-h-10 rounded-lg border border-[#E7E5DE] px-3 text-sm" onClick={() => {
          setEditId(row.id); setDraft(fields(row)); setOriginal(fields(row));
        }}>Editar</button>
      </div>
      {editId === row.id && draft && <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <label className="text-sm">Mesa<input value={draft.mesa} onChange={(e) => setDraft({ ...draft, mesa: e.target.value })} className="min-h-11 w-full rounded-lg border border-[#E7E5DE] px-2 text-base" /></label>
        <label className="text-sm">Hora<input value={draft.hora} onChange={(e) => setDraft({ ...draft, hora: e.target.value })} className="min-h-11 w-full rounded-lg border border-[#E7E5DE] px-2 text-base" /></label>
        <label className="text-sm">PAX<input type="number" inputMode="numeric" min={1} value={draft.pax} onChange={(e) => setDraft({ ...draft, pax: e.target.value })} className="pax-input min-h-11 w-full rounded-lg border border-[#E7E5DE] px-2 text-base" /></label>
        <label className="text-sm">Notas<textarea value={draft.notas} onChange={(e) => setDraft({ ...draft, notas: e.target.value })} className="min-h-11 w-full rounded-lg border border-[#E7E5DE] px-2 text-base" /></label>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => void save()} className="min-h-11 rounded-lg bg-[#141413] px-3 text-white disabled:opacity-50">Guardar</button>
          <button type="button" disabled={busy} onClick={() => { setDraft(null); setEditId(""); }} className="min-h-11 rounded-lg px-3">Cancelar</button>
        </div>
      </div>}
    </div>)}
  </section>;
}
