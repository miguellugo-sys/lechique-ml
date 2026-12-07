"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import { compressEvidenceImage } from "@/lib/imageCompression";
import { getSupabaseClient } from "@/lib/supabase";
import { formatCancunDateTime } from "@/lib/loginLogs";
import type { UserProfile } from "@/types/ops";

type Order = { id: string; order_date: string; photo_path: string; created_at: string };
type Item = {
  id: string; order_id: string; product_name: string; requested_qty: number | null;
  unit: string; status: "PENDIENTE" | "ENTREGADO" | "SIN_EXISTENCIA" | "PARCIAL";
  partial_note: string | null;
  checked_by_name: string | null; checked_at: string | null;
};
const inputClass = "min-h-11 w-full rounded-xl border border-[#E7E5DE] bg-white px-3 text-base";
const buttonClass = "min-h-11 rounded-xl px-3 py-2 text-sm font-semibold touch-manipulation disabled:opacity-50";

export function WarehouseOrdersView({ profile, fecha }: { profile: UserProfile; fecha: string }) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const instanceId = useId();
  const canManage = profile.role === "admin" || profile.role === "sous_chef";
  const [orders, setOrders] = useState<Order[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [orderId, setOrderId] = useState("");
  const [name, setName] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("");
  const [partialItemId, setPartialItemId] = useState<string | null>(null);
  const [partialNote, setPartialNote] = useState("");
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    const result = await supabase.from("warehouse_orders").select("*").eq("order_date", fecha).order("created_at");
    if (request !== requestId.current) return;
    if (result.error) { setError(result.error.message); return; }
    const nextOrders = (result.data ?? []) as Order[];
    const itemResult = nextOrders.length
      ? await supabase.from("warehouse_order_items").select("*").in("order_id", nextOrders.map((order) => order.id)).order("created_at")
      : { data: [], error: null };
    if (request !== requestId.current) return;
    if (itemResult.error) { setError(itemResult.error.message); return; }
    const signed = await Promise.all(nextOrders.map(async (order) => {
      const { data, error: signedError } = await supabase.storage.from("warehouse-orders").createSignedUrl(order.photo_path, 3600);
      if (signedError) throw signedError;
      return [order.id, data.signedUrl] as const;
    }));
    if (request !== requestId.current) return;
    setOrders(nextOrders);
    setItems((itemResult.data ?? []) as Item[]);
    setPhotos(Object.fromEntries(signed));
    setError("");
  }, [fecha, supabase]);

  const safeRefresh = useCallback(async () => {
    try { await refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : "No se pudieron cargar las fotos."); }
  }, [refresh]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel(`lechique-ops:warehouse:${fecha}:${instanceId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "warehouse_orders" }, () => { if (active) void safeRefresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "warehouse_order_items" }, () => { if (active) void safeRefresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") void safeRefresh();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setError("No se pudo conectar Pedidos en tiempo real.");
      });
    void Promise.resolve().then(() => { if (active) return safeRefresh(); });
    return () => { active = false; requestId.current += 1; void supabase.removeChannel(channel); };
  }, [fecha, instanceId, safeRefresh, supabase]);

  async function upload(file: File) {
    setBusy(true); setError("");
    try {
      const compressed = await compressEvidenceImage(file);
      const form = new FormData();
      form.set("image", compressed);
      form.set("fecha", fecha);
      const response = await fetch("/api/ai/parse-warehouse-order", { method: "POST", body: form });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || "No se pudo procesar la foto.");
      await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo procesar la foto.");
    } finally { setBusy(false); }
  }

  async function mark(item: Item, status: Item["status"], note: string | null = null) {
    setBusy(true); setError("");
    try {
      const result = await supabase.from("warehouse_order_items")
        .update({ status, partial_note: status === "PARCIAL" ? note?.trim() || null : null })
        .eq("id", item.id).select("id").single();
      if (result.error) { setError(result.error.message); return; }
      setPartialItemId(null);
      setPartialNote("");
      await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el ingrediente.");
    } finally { setBusy(false); }
  }

  async function saveItem(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || (!editing && !orderId)) return;
    const quantity = qty.trim() === "" ? null : Number(qty);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) { setError("Cantidad inválida."); return; }
    setBusy(true); setError("");
    try {
      const values = { product_name: name.trim(), requested_qty: quantity, unit: unit.trim() };
      const result = editing
        ? await supabase.from("warehouse_order_items").update(values).eq("id", editing).select("id").single()
        : await supabase.from("warehouse_order_items").insert({ ...values, order_id: orderId }).select("id").single();
      if (result.error) { setError(result.error.message); return; }
      setEditing(null); setName(""); setQty(""); setUnit(""); await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el ingrediente.");
    } finally { setBusy(false); }
  }

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-bold">Pedidos de Almacén</h2><p className="text-sm text-[#71717A]">{fecha} · Lista en vivo</p></div>
      {canManage && <label className={`${buttonClass} cursor-pointer bg-[#18181B] text-white`}>
        {busy ? "Procesando..." : "Tomar o subir foto"}
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy} className="sr-only"
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
      </label>}
    </div>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {orders.length === 0 && <p className="rounded-xl bg-white p-4 text-sm">No hay pedidos para esta fecha.</p>}
    {orders.map((order) => <article key={order.id} className="space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-bold">Requisición · {formatCancunDateTime(order.created_at)}</h3>
        {photos[order.id] && <a href={photos[order.id]} target="_blank" rel="noopener noreferrer" className="shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photos[order.id]} alt="Ampliar foto del pedido" className="h-16 w-16 rounded-lg object-cover" />
        </a>}
      </div>
      {items.filter((item) => item.order_id === order.id).map((item) => <div key={item.id} className="space-y-2 border-t border-[#E7E5DE] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0"><p className="break-words font-semibold">{item.product_name} · {item.requested_qty ?? "—"} {item.unit}</p>
            <p className="text-xs text-[#71717A]">{item.status.replace("_", " ")}{item.checked_by_name ? ` · ${item.checked_by_name}` : ""}{item.checked_at ? ` · ${formatCancunDateTime(item.checked_at)}` : ""}</p>
            {item.status === "PARCIAL" && item.partial_note && <p className="text-xs text-amber-800">Nota: {item.partial_note}</p>}</div>
          {canManage && <button type="button" className={buttonClass} onClick={() => { setEditing(item.id); setOrderId(item.order_id); setName(item.product_name); setQty(item.requested_qty?.toString() ?? ""); setUnit(item.unit); }}>Editar</button>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || item.status === "ENTREGADO"} onClick={() => void mark(item, "ENTREGADO")} className={`${buttonClass} bg-emerald-600 text-white`}>✓ Entregado</button>
          <button type="button" disabled={busy || item.status === "SIN_EXISTENCIA"} onClick={() => void mark(item, "SIN_EXISTENCIA")} className={`${buttonClass} bg-[#E11D48] text-white`}>✕ Sin existencia</button>
          <button type="button" disabled={busy} onClick={() => { setPartialItemId(item.id); setPartialNote(item.partial_note ?? ""); }} className={`${buttonClass} ${item.status === "PARCIAL" ? "bg-amber-500 text-white" : "border border-amber-300 bg-amber-50 text-amber-900"}`}>~ Parcial</button>
        </div>
        {partialItemId === item.id && <form onSubmit={(event) => { event.preventDefault(); void mark(item, "PARCIAL", partialNote); }} className="flex flex-col gap-2 sm:flex-row">
          <input value={partialNote} onChange={(event) => setPartialNote(event.target.value)} maxLength={240} placeholder="Cantidad recibida o sustitución (opcional)" aria-label={`Nota de entrega parcial de ${item.product_name}`} className={inputClass} />
          <button type="submit" disabled={busy} className={`${buttonClass} shrink-0 bg-amber-600 text-white`}>{busy ? "Guardando..." : "Guardar parcial"}</button>
          <button type="button" disabled={busy} onClick={() => { setPartialItemId(null); setPartialNote(""); }} className={buttonClass}>Cancelar</button>
        </form>}
      </div>)}
    </article>)}
    {canManage && orders.length > 0 && <form onSubmit={saveItem} className="space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-4">
      <h3 className="font-bold">{editing ? "Editar ingrediente" : "Agregar ingrediente"}</h3>
      {!editing && <label className="block text-sm">Pedido<select className={inputClass} value={orderId} onChange={(e) => setOrderId(e.target.value)} required>
        <option value="">Selecciona un pedido</option>{orders.map((order) => <option key={order.id} value={order.id}>{formatCancunDateTime(order.created_at)}</option>)}
      </select></label>}
      <label className="block text-sm">Ingrediente<input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required /></label>
      <div className="grid grid-cols-2 gap-2"><label className="text-sm">Cantidad<input className={inputClass} type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
        <label className="text-sm">Unidad<input className={inputClass} value={unit} onChange={(e) => setUnit(e.target.value)} /></label></div>
      <div className="flex gap-2"><button disabled={busy} className={`${buttonClass} bg-[#18181B] text-white`}>Guardar</button>
        {editing && <button type="button" className={buttonClass} onClick={() => { setEditing(null); setName(""); setQty(""); setUnit(""); }}>Cancelar</button>}</div>
    </form>}
  </section>;
}
