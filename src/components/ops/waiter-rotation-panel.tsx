"use client";

import { useState } from "react";
import { useWaiterRotation, type RotationWaiter } from "@/components/ops/use-waiter-rotation";

export function WaiterRotationPanel({ userId }: { userId: string }) {
  const rotation = useWaiterRotation();
  const [draft, setDraft] = useState<RotationWaiter[] | null>(null);
  const [baseVersion, setBaseVersion] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const rows = draft ?? rotation.waiters;
  const changedRemotely = draft !== null && baseVersion !== rotation.version;

  function edit(next: RotationWaiter[]) {
    if (draft === null) setBaseVersion(rotation.version);
    setDraft(next);
    setError("");
  }
  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    try {
      await rotation.save(draft, baseVersion, userId);
      setDraft(null);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la rotación.");
    } finally { setSaving(false); }
  }
  function move(index: number, direction: number) {
    const target = index + direction;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    edit(next);
  }
  return <section className="mx-3 space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-4 sm:mx-6">
    <h2 className="text-lg font-bold">Comandas &amp; Meseros</h2>
    <p className="text-sm text-[#71717A]">La secuencia determina la asignación circular de las mesas. Las comandas se editan en Pase &amp; Comandas.</p>
    {(error || rotation.error || changedRemotely) && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{error || rotation.error || "La rotación cambió en otro dispositivo. Descarta los cambios y vuelve a editar."}</p>}
    {rows.map((waiter, index) => <div key={waiter.id} className="flex flex-wrap items-center gap-2 border-b border-[#E7E5DE] py-2">
      <span className="w-6 text-sm font-bold">{index + 1}</span>
      <input aria-label={`Nombre de mesero ${index + 1}`} className="min-h-11 min-w-32 flex-1 rounded-lg border border-[#E7E5DE] px-2 text-base" value={waiter.name}
        onChange={(event) => edit(rows.map((item) => item.id === waiter.id ? { ...item, name: event.target.value } : item))} />
      <label className="flex min-h-11 items-center gap-1 text-sm"><input type="checkbox" checked={waiter.active}
        onChange={(event) => edit(rows.map((item) => item.id === waiter.id ? { ...item, active: event.target.checked } : item))} /> Activo</label>
      <button type="button" aria-label={`Subir ${waiter.name}`} disabled={index === 0} onClick={() => move(index, -1)} className="min-h-11 min-w-11 rounded-lg border border-[#E7E5DE] disabled:opacity-40">↑</button>
      <button type="button" aria-label={`Bajar ${waiter.name}`} disabled={index === rows.length - 1} onClick={() => move(index, 1)} className="min-h-11 min-w-11 rounded-lg border border-[#E7E5DE] disabled:opacity-40">↓</button>
    </div>)}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={!rotation.loaded || saving} onClick={() => edit([...rows, { id: crypto.randomUUID(), name: "", active: true }])} className="min-h-11 rounded-lg border border-[#E7E5DE] px-3">+ Agregar mesero</button>
      <button type="button" disabled={!draft || changedRemotely || saving} onClick={() => void save()} className="min-h-11 rounded-lg bg-[#141413] px-3 text-white disabled:opacity-50">{saving ? "Guardando..." : "Guardar rotación"}</button>
      {draft && <button type="button" disabled={saving} onClick={() => { setDraft(null); setError(""); void rotation.refresh(); }} className="min-h-11 rounded-lg px-3">Descartar</button>}
    </div>
  </section>;
}
