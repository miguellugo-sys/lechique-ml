"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { compressEvidenceImage } from "@/lib/imageCompression";
import { getSupabaseClient } from "@/lib/supabase";
import { formatCancunDateTime } from "@/lib/loginLogs";
import { getTodayInTimeZone } from "@/lib/timezone";
import { collectHistoryPages } from "@/lib/historyPagination";
import { createOptionalColumnSelector, missingOptionalColumn } from "@/lib/warehouseOptionalColumns";

type Order = {
  id: string; order_date: string; loaded_date: string | null; delivery_date: string | null;
  coverage_start: string | null; coverage_end: string | null; coverage_days: number | null;
  order_total_amount: number | null; delivered_total_amount: number | null;
  photo_path: string; created_at: string; title: string; area: string; notes: string;
};
type OrderRow = Omit<Order, "loaded_date" | "coverage_start" | "coverage_end" | "coverage_days" | "order_total_amount" | "delivered_total_amount" | "title" | "area" | "notes">
  & Partial<Pick<Order, "loaded_date" | "coverage_start" | "coverage_end" | "coverage_days" | "order_total_amount" | "delivered_total_amount" | "title" | "area" | "notes">>;
type ItemRow = Omit<Item, "partial_note" | "unit_price" | "line_total" | "material_code" | "segment" | "received_qty" | "status_note" | "checked_by_name" | "checked_at">
  & Partial<Pick<Item, "partial_note" | "unit_price" | "line_total" | "material_code" | "segment" | "received_qty" | "status_note" | "checked_by_name" | "checked_at">>;
const orderRequired = ["id", "order_date", "delivery_date", "photo_path", "created_at"];
const orderOptional = ["loaded_date", "coverage_start", "coverage_end", "coverage_days", "order_total_amount", "delivered_total_amount", "title", "area", "notes"];
const itemRequired = ["id", "order_id", "product_name", "requested_qty", "unit", "status"];
const itemOptional = ["partial_note", "unit_price", "line_total", "material_code", "segment", "received_qty", "status_note", "checked_by_name", "checked_at"];
type Item = {
  id: string; order_id: string; product_name: string; requested_qty: number | null;
  unit: string; status: "PENDIENTE" | "ENTREGADO" | "SIN_EXISTENCIA" | "PARCIAL";
  partial_note: string | null; unit_price: number | null; line_total: number | null;
  material_code: string | null; segment: string | null;
  received_qty: string | null; status_note: string | null;
  checked_by_name: string | null; checked_at: string | null;
};
const inputClass = "min-h-11 w-full rounded-xl border border-[#E7E5DE] bg-white px-3 text-base";
const buttonClass = "min-h-11 rounded-xl px-3 py-2 text-sm font-semibold touch-manipulation disabled:opacity-50";
const amount = (value: number | null) => value === null ? "Pendiente" : Number(value).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const validDays = (value: string) => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= 2147483647;

export function WarehouseOrdersView({ canEdit, isAdmin }: { canEdit: boolean; isAdmin: boolean }) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [orders, setOrders] = useState<Order[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [today, setToday] = useState(() => getTodayInTimeZone());
  const [archived, setArchived] = useState(false);
  const [loadedDate, setLoadedDate] = useState(() => getTodayInTimeZone());
  const [deliveryDate, setDeliveryDate] = useState("");
  const [coverageDays, setCoverageDays] = useState("2");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [schemaWarning, setSchemaWarning] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [orderId, setOrderId] = useState("");
  const [editingOrder, setEditingOrder] = useState<string | null>(null);
  const [orderTitle, setOrderTitle] = useState("");
  const [orderArea, setOrderArea] = useState("");
  const [orderNotes, setOrderNotes] = useState("");
  const [orderDate, setOrderDate] = useState("");
  const [orderDelivery, setOrderDelivery] = useState("");
  const [orderCoverageDays, setOrderCoverageDays] = useState("2");
  const [name, setName] = useState("");
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("");
  const [price, setPrice] = useState("");
  const [materialCode, setMaterialCode] = useState("");
  const [segment, setSegment] = useState("");
  const [partialItemId, setPartialItemId] = useState<string | null>(null);
  const [partialNote, setPartialNote] = useState("");
  const [partialQty, setPartialQty] = useState("");
  const [excelMode, setExcelMode] = useState(false);
  const [excelNotes, setExcelNotes] = useState<Record<string, string>>({});
  const [excelQuantities, setExcelQuantities] = useState<Record<string, string>>({});
  const requestId = useRef(0);
  const visibleOrders = orders.filter((order) => archived && isAdmin
    ? order.delivery_date !== null && order.delivery_date < today
    : order.delivery_date === null || order.delivery_date >= today);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    const warnings = new Set<string>();
    const orderSelector = createOptionalColumnSelector(orderRequired, orderOptional);
    const itemSelector = createOptionalColumnSelector(itemRequired, itemOptional);
    const archiveResult = await supabase.rpc("archive_expired_warehouse_orders");
    if (archiveResult.error) {
      const { code, message } = archiveResult.error;
      const missingFunction = (code === "PGRST202" || code === "42883") && message.includes("archive_expired_warehouse_orders");
      const missingColumn = missingOptionalColumn(archiveResult.error, [...orderOptional, ...itemOptional, "archived_at"]);
      if (!missingFunction && !missingColumn) throw new Error(message);
      warnings.add(message);
    }
    const nextOrders = await collectHistoryPages<OrderRow>(async (offset, pageSize) => {
      if (request !== requestId.current) return [];
      return orderSelector.read<OrderRow[]>(async (columns) => {
        const query = supabase.from("warehouse_orders").select(columns)
          .order("created_at").order("id").range(offset, offset + pageSize - 1);
        const result = archived && isAdmin
          ? await query.lt("delivery_date", today)
          : await query.or(`delivery_date.is.null,delivery_date.gte.${today}`);
        return { data: result.data as OrderRow[] | null, error: result.error };
      });
    });
    if (request !== requestId.current) return;
    const nextItems: Item[] = [];
    for (let index = 0; index < nextOrders.length; index += 100) {
      const ids = nextOrders.slice(index, index + 100).map((order) => order.id);
      const pageItems = await collectHistoryPages<Item>(async (offset, pageSize) => {
        if (request !== requestId.current) return [];
        const rows = await itemSelector.read<ItemRow[]>(async (columns) => {
          const result = await supabase.from("warehouse_order_items").select(columns).in("order_id", ids)
            .order("created_at").order("id").range(offset, offset + pageSize - 1);
          return { data: result.data as ItemRow[] | null, error: result.error };
        });
        return rows.map((item): Item => ({
          ...item, partial_note: item.partial_note ?? null, unit_price: item.unit_price ?? null, line_total: item.line_total ?? null,
          material_code: item.material_code ?? null, segment: item.segment ?? null, received_qty: item.received_qty ?? null,
          status_note: item.status_note ?? item.partial_note ?? null, checked_by_name: item.checked_by_name ?? null, checked_at: item.checked_at ?? null,
        }));
      });
      if (request !== requestId.current) return;
      nextItems.push(...pageItems);
    }
    setOrders(nextOrders.map((order): Order => ({
      ...order, loaded_date: order.loaded_date ?? null, coverage_start: order.coverage_start ?? null, coverage_end: order.coverage_end ?? null, coverage_days: order.coverage_days ?? null,
      order_total_amount: order.order_total_amount ?? null, delivered_total_amount: order.delivered_total_amount ?? null,
      title: order.title ?? "", area: order.area ?? "", notes: order.notes ?? "",
    })));
    setItems(nextItems);
    for (const warning of [...orderSelector.warnings, ...itemSelector.warnings]) warnings.add(warning);
    setSchemaWarning([...warnings].join(" · "));
    setError("");
  }, [archived, isAdmin, supabase, today]);

  const safeRefresh = useCallback(async () => {
    const expected = requestId.current + 1;
    try { await refresh(); }
    catch (err) {
      if (expected === requestId.current) setError(err instanceof Error ? err.message : "No se pudieron cargar los pedidos.");
    }
  }, [refresh]);

  useEffect(() => {
    let active = true;
    const interval = window.setInterval(() => setToday(getTodayInTimeZone()), 1000);
    const channel = supabase.channel("warehouse-archive-changes")
      .on("broadcast", { event: "warehouse_archive_changed" }, () => { if (active) void safeRefresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "warehouse_orders" }, () => { if (active) void safeRefresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "warehouse_order_items" }, () => { if (active) void safeRefresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") { setConnectionError(""); void safeRefresh(); }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setConnectionError("No se pudo conectar Pedidos en tiempo real.");
      });
    void Promise.resolve().then(() => { if (active) return safeRefresh(); });
    return () => { active = false; requestId.current += 1; window.clearInterval(interval); void supabase.removeChannel(channel); };
  }, [safeRefresh, supabase]);

  async function upload(file: File) {
    if (!loadedDate || !deliveryDate) { setError("Indica la fecha de carga y la fecha de surtido."); return; }
    if (!validDays(coverageDays)) { setError("Indica un número entero de días de cobertura mayor que cero."); return; }
    setBusy(true); setError(""); setNotice("");
    try {
      const source = await compressEvidenceImage(file);
      const form = new FormData();
      form.set("image", source);
      form.set("loaded_date", loadedDate);
      form.set("delivery_date", deliveryDate);
      form.set("coverage_days", coverageDays);
      const response = await fetch("/api/ai/parse-warehouse-order", { method: "POST", body: form });
      const raw = await response.text();
      let body: { error?: string; total_validated?: boolean } = {};
      try { body = JSON.parse(raw) as typeof body; } catch { /* respuesta no JSON del servidor o plataforma */ }
      if (!response.ok) throw new Error(body.error || `El servidor respondió ${response.status}: ${raw.slice(0, 160) || "sin detalle"}`);
      await safeRefresh();
      setNotice(body.total_validated ? "Pedido cargado; el total del documento coincide." : "Pedido cargado sin TOTAL DEL GASTO verificable. Revisa los importes.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo procesar el archivo.");
    } finally { setBusy(false); }
  }

  async function mark(item: Item, status: Item["status"], note = "", received = "") {
    const receivedQty = received.trim();
    if (status === "PARCIAL" && receivedQty && !/^\d+(\.\d+)?$/.test(receivedQty)) {
      setError("La cantidad recibida debe ser un número no negativo."); return;
    }
    setBusy(true); setError("");
    try {
      const statusNote = status === "PARCIAL" || status === "SIN_EXISTENCIA" ? note.trim() || null : null;
      const result = await supabase.from("warehouse_order_items")
        .update({ status, partial_note: statusNote, status_note: statusNote, received_qty: status === "PARCIAL" ? receivedQty || null : null })
        .eq("id", item.id).select("id").single();
      if (result.error) { setError(result.error.message); return; }
      setPartialItemId(null);
      setPartialNote("");
      setPartialQty("");
      setExcelNotes((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      setExcelQuantities((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el ingrediente.");
    } finally { setBusy(false); }
  }

  async function saveItem(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !orderId) { setError("Indica el nombre del insumo y su pedido."); return; }
    const quantity = qty.trim() === "" ? null : Number(qty);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) { setError("Cantidad inválida."); return; }
    const unitPrice = price.trim() === "" ? null : Number(price);
    if (unitPrice !== null && (!Number.isFinite(unitPrice) || unitPrice < 0)) { setError("Precio unitario inválido."); return; }
    setBusy(true); setError("");
    try {
      const values = { product_name: name.trim(), requested_qty: quantity, unit: unit.trim(), unit_price: unitPrice, material_code: materialCode.trim() || null, segment: segment.trim() || null };
      const result = editing
        ? await supabase.from("warehouse_order_items").update(values).eq("id", editing).select("id").single()
        : await supabase.from("warehouse_order_items").insert({ ...values, order_id: orderId }).select("id").single();
      if (result.error) { setError(result.error.message); return; }
      setEditing(null); setOrderId(""); setName(""); setQty(""); setUnit(""); setPrice(""); setMaterialCode(""); setSegment(""); await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el ingrediente.");
    } finally { setBusy(false); }
  }

  async function saveOrder(event: FormEvent) {
    event.preventDefault();
    if (!editingOrder) return;
    if (!validDays(orderCoverageDays)) { setError("Indica un número entero de días de cobertura mayor que cero."); return; }
    setBusy(true); setError("");
    try {
      const result = await supabase.from("warehouse_orders").update({
        title: orderTitle.trim(), area: orderArea.trim(), notes: orderNotes.trim(), order_date: orderDate,
        loaded_date: orderDate, delivery_date: orderDelivery || null, coverage_days: Number(orderCoverageDays),
      }).eq("id", editingOrder).select("id").single();
      if (result.error) throw new Error(result.error.message);
      setEditingOrder(null);
      await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el pedido.");
    } finally { setBusy(false); }
  }

  async function removeOrder(order: Order) {
    if (!window.confirm("¿Eliminar este pedido y todos sus insumos? Esta acción no se puede deshacer.")) return;
    setBusy(true); setError("");
    try {
      const result = await supabase.from("warehouse_orders").delete().eq("id", order.id).select("id").single();
      if (result.error) throw new Error(result.error.message);
      setEditingOrder(null); setOrderId(""); setEditing(null);
      await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar el pedido.");
    } finally { setBusy(false); }
  }

  async function removeItem(item: Item) {
    if (!window.confirm(`¿Eliminar el insumo "${item.product_name}"?`)) return;
    setBusy(true); setError("");
    try {
      const result = await supabase.from("warehouse_order_items").delete().eq("id", item.id).select("id").single();
      if (result.error) throw new Error(result.error.message);
      if (editing === item.id) { setEditing(null); setOrderId(""); }
      await safeRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar el insumo.");
    } finally { setBusy(false); }
  }

  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-xl font-bold">Pedidos de Almacén</h2><p className="text-sm text-[#71717A]">Hoy {today} · Lista en vivo</p></div>
      <button type="button" aria-pressed={excelMode} className={`${buttonClass} border border-[#E7E5DE] ${excelMode ? "bg-[#18181B] text-white" : "bg-white"}`} onClick={() => setExcelMode((current) => !current)}>
        Modo Excel {excelMode ? "activado" : "desactivado"}
      </button>
      {canEdit && !archived && <label className={`${buttonClass} cursor-pointer bg-[#18181B] text-white`}>
        {busy ? "Procesando..." : "Tomar o subir foto"}
        <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" disabled={busy} className="sr-only"
          onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} />
      </label>}
    </div>
    {isAdmin && <div className="flex flex-wrap gap-2">
      <button type="button" aria-pressed={!archived} onClick={() => setArchived(false)} className={`${buttonClass} ${!archived ? "bg-[#141413] text-white" : "border border-[#E7E5DE]"}`}>Activos</button>
      <button type="button" aria-pressed={archived} onClick={() => setArchived(true)} className={`${buttonClass} ${archived ? "bg-[#141413] text-white" : "border border-[#E7E5DE]"}`}>Archivados</button>
    </div>}
    {canEdit && !archived && <div className="grid gap-2 sm:grid-cols-3">
      <label className="text-sm">Fecha de pedido cargado<input type="date" required className={inputClass} value={loadedDate} onChange={(event) => setLoadedDate(event.target.value)} /></label>
      <label className="text-sm">Fecha de surtido<input type="date" required className={inputClass} value={deliveryDate} onChange={(event) => setDeliveryDate(event.target.value)} /></label>
      <label className="text-sm">Días de cobertura<input type="number" min="1" step="1" inputMode="numeric" required className={inputClass} value={coverageDays} onChange={(event) => setCoverageDays(event.target.value)} /></label>
    </div>}
    {(error || connectionError) && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error || connectionError}</p>}
    {schemaWarning && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">Advertencia de esquema o archivo: {schemaWarning}</p>}
    {notice && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{notice}</p>}
    {!error && visibleOrders.length === 0 && <p className="rounded-xl bg-white p-4 text-sm">No hay pedidos {archived ? "archivados" : "activos"}.</p>}
    {visibleOrders.map((order) => <article key={order.id} className="space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-4">
      <div className="flex items-center justify-between gap-3">
        <div><h3 className="font-bold">{order.title || "Requisición"} · {formatCancunDateTime(order.created_at)}</h3>
          {order.area && <p className="text-sm">{order.area}</p>}
          <p className="text-sm">Cargado: {order.loaded_date ?? "Pendiente"} · Surtido: {order.delivery_date ?? "Pendiente de confirmar"}</p>
          <p className="text-sm">Cobertura: {order.coverage_start && order.coverage_end ? `${order.coverage_start} al ${order.coverage_end}${order.coverage_days === null ? "" : ` (${order.coverage_days} días)`}` : "Pendiente"}</p>
          <p className="text-sm">Importe solicitado: {amount(order.order_total_amount)} · Recibido: {amount(order.delivered_total_amount)}</p>
          {order.notes && <p className="whitespace-pre-wrap text-sm">{order.notes}</p>}</div>
        {order.photo_path && <a href={`/api/warehouse-photo/${encodeURIComponent(order.id)}`} target="_blank" rel="noopener noreferrer" className="shrink-0">
          {order.photo_path.endsWith(".xlsx") ? <span className="text-sm underline">Ver Excel</span> : <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/warehouse-photo/${encodeURIComponent(order.id)}`} alt="Ampliar foto del pedido" className="h-16 w-16 rounded-lg object-cover" onError={() => setError("No se pudo cargar la foto del pedido.")} />
          </>}
        </a>}
      </div>
      {canEdit && <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={`${buttonClass} border border-[#E7E5DE]`} onClick={() => {
          setEditingOrder(order.id); setOrderTitle(order.title); setOrderArea(order.area); setOrderNotes(order.notes); setOrderDate(order.loaded_date ?? ""); setOrderDelivery(order.delivery_date ?? ""); setOrderCoverageDays(order.coverage_days?.toString() ?? "");
        }}>Editar pedido</button>
        <button type="button" disabled={busy} className={`${buttonClass} text-[#E11D48]`} onClick={() => void removeOrder(order)}>Eliminar pedido</button>
      </div>}
      {canEdit && editingOrder === order.id && <form onSubmit={saveOrder} className="space-y-2 rounded-xl bg-[#F6F5F0] p-3">
        <label className="block text-sm">Título<input className={inputClass} value={orderTitle} onChange={(e) => setOrderTitle(e.target.value)} /></label>
        <label className="block text-sm">Área<input className={inputClass} value={orderArea} onChange={(e) => setOrderArea(e.target.value)} /></label>
        <label className="block text-sm">Notas<textarea className={`${inputClass} py-2`} value={orderNotes} onChange={(e) => setOrderNotes(e.target.value)} /></label>
        <label className="block text-sm">Fecha de pedido cargado<input type="date" required className={inputClass} value={orderDate} onChange={(e) => setOrderDate(e.target.value)} /></label>
        <label className="block text-sm">Fecha de surtido<input type="date" required={isAdmin || order.delivery_date !== null}
          disabled={!isAdmin && order.delivery_date === null} className={inputClass} value={orderDelivery} onChange={(e) => setOrderDelivery(e.target.value)} /></label>
        <label className="block text-sm">Días de cobertura<input type="number" min="1" step="1" inputMode="numeric" required className={inputClass} value={orderCoverageDays} onChange={(e) => setOrderCoverageDays(e.target.value)} /></label>
        {!isAdmin && order.delivery_date === null && <p className="text-sm text-amber-800">Administración debe confirmar la fecha de surtido de este pedido anterior.</p>}
        <div className="flex gap-2"><button disabled={busy} className={`${buttonClass} bg-[#18181B] text-white`}>Guardar pedido</button>
          <button type="button" disabled={busy} className={buttonClass} onClick={() => setEditingOrder(null)}>Cancelar</button></div>
      </form>}
      {excelMode && <div className="overflow-x-auto">
        <table className="w-full min-w-[570px] border-collapse text-left text-sm">
          <thead><tr className="border-b border-[#E7E5DE] text-xs text-[#71717A]">
            <th className="p-1">Insumo</th><th className="p-1">Cant.</th><th className="p-1">Precio Unit.</th><th className="p-1">Total</th><th className="p-1">Surtido</th>
          </tr></thead>
          <tbody>{items.filter((item) => item.order_id === order.id).map((item) => <tr key={item.id} className="border-b border-[#E7E5DE]">
            <td className="p-1">{item.product_name}<span className="block text-xs text-[#71717A]">{[item.material_code, item.segment, item.unit].filter(Boolean).join(" · ")}</span></td>
            <td className="p-1">{item.requested_qty ?? "—"}</td>
            <td className="p-1">{amount(item.unit_price)}</td>
            <td className="p-1">{amount(item.line_total)}</td>
            <td className="p-1"><span className="block text-xs text-[#71717A]">{item.status.replace("_", " ")}</span>
            {canEdit ? <input aria-label={`Cantidad recibida de ${item.product_name}`} inputMode="decimal" disabled={busy} placeholder="Cantidad recibida"
              className="min-h-10 w-full min-w-24 rounded-md border border-[#E7E5DE] px-2 text-base"
              value={excelQuantities[item.id] ?? item.received_qty ?? ""}
              onChange={(event) => setExcelQuantities((current) => ({ ...current, [item.id]: event.target.value }))} />
              : item.received_qty && <span className="block">{item.received_qty} {item.unit}</span>}
            {canEdit ? <input aria-label={`Nota de ${item.product_name}`} placeholder="Nota" maxLength={240} disabled={busy}
              className="min-h-10 w-full min-w-32 rounded-md border border-[#E7E5DE] px-2 text-base"
              value={excelNotes[item.id] ?? item.status_note ?? ""}
              onChange={(event) => setExcelNotes((current) => ({ ...current, [item.id]: event.target.value }))} />
              : item.status_note && <span className="block">{item.status_note}</span>}
            {canEdit && <div className="flex gap-1">
              <button type="button" aria-label={`Surtido completo: ${item.product_name}`} title="Surtido completo" disabled={busy || item.status === "ENTREGADO"} onClick={() => void mark(item, "ENTREGADO")} className="min-h-10 min-w-10 rounded-md bg-emerald-600 text-white disabled:opacity-50">✓</button>
              <button type="button" aria-label={`No surtido: ${item.product_name}`} title="No surtido" disabled={busy} onClick={() => void mark(item, "SIN_EXISTENCIA", excelNotes[item.id] ?? item.status_note ?? "")} className="min-h-10 min-w-10 rounded-md bg-[#E11D48] text-white disabled:opacity-50">✕</button>
              <button type="button" disabled={busy} onClick={() => void mark(item, "PARCIAL", excelNotes[item.id] ?? item.status_note ?? "", excelQuantities[item.id] ?? item.received_qty ?? "")} className="min-h-10 rounded-md bg-amber-500 px-2 text-xs font-semibold text-white disabled:opacity-50">Parcial</button>
            </div>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {!excelMode && items.filter((item) => item.order_id === order.id).map((item) => <div key={item.id} className="space-y-2 border-t border-[#E7E5DE] pt-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0"><p className="break-words font-semibold">{item.product_name} · {item.requested_qty ?? "—"} {item.unit}</p>
            {(item.material_code || item.segment) && <p className="text-xs text-[#71717A]">{[item.material_code, item.segment].filter(Boolean).join(" · ")}</p>}
            <p className="text-sm">Precio unitario: {amount(item.unit_price)} · Importe: {amount(item.line_total)}</p>
            <p className="text-xs text-[#71717A]">{item.status.replace("_", " ")}{item.checked_by_name ? ` · ${item.checked_by_name}` : ""}{item.checked_at ? ` · ${formatCancunDateTime(item.checked_at)}` : ""}</p>
            {item.status === "PARCIAL" && <p className="text-xs text-amber-800">Cantidad recibida: {item.received_qty ?? "Pendiente"}</p>}
            {(item.status === "PARCIAL" || item.status === "SIN_EXISTENCIA") && item.status_note && <p className="text-xs text-amber-800">Nota: {item.status_note}</p>}</div>
          {canEdit && <div className="flex gap-1">
            <button type="button" disabled={busy} className={buttonClass} onClick={() => { setEditing(item.id); setOrderId(item.order_id); setName(item.product_name); setQty(item.requested_qty?.toString() ?? ""); setUnit(item.unit); setPrice(item.unit_price?.toString() ?? ""); setMaterialCode(item.material_code ?? ""); setSegment(item.segment ?? ""); }}>Editar</button>
            <button type="button" disabled={busy} className={`${buttonClass} text-[#E11D48]`} onClick={() => void removeItem(item)}>Eliminar</button>
          </div>}
        </div>
        {canEdit && <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy || item.status === "ENTREGADO"} onClick={() => void mark(item, "ENTREGADO")} className={`${buttonClass} bg-emerald-600 text-white`}>✓ Entregado</button>
          <button type="button" disabled={busy || item.status === "SIN_EXISTENCIA"} onClick={() => void mark(item, "SIN_EXISTENCIA")} className={`${buttonClass} bg-[#E11D48] text-white`}>✕ Sin existencia</button>
          <button type="button" disabled={busy} onClick={() => { setPartialItemId(item.id); setPartialNote(item.status_note ?? ""); setPartialQty(item.received_qty ?? ""); }} className={`${buttonClass} ${item.status === "PARCIAL" ? "bg-amber-500 text-white" : "border border-amber-300 bg-amber-50 text-amber-900"}`}>~ Parcial</button>
        </div>}
        {canEdit && partialItemId === item.id && <form onSubmit={(event) => { event.preventDefault(); void mark(item, "PARCIAL", partialNote, partialQty); }} className="flex flex-col gap-2 sm:flex-row">
          <input value={partialQty} onChange={(event) => setPartialQty(event.target.value)} inputMode="decimal" placeholder="Cantidad recibida (opcional)" aria-label={`Cantidad recibida de ${item.product_name}`} className={inputClass} />
          <input value={partialNote} onChange={(event) => setPartialNote(event.target.value)} maxLength={240} placeholder="Nota o sustitución (opcional)" aria-label={`Nota de entrega parcial de ${item.product_name}`} className={inputClass} />
          <button type="submit" disabled={busy} className={`${buttonClass} shrink-0 bg-amber-600 text-white`}>{busy ? "Guardando..." : "Guardar parcial"}</button>
          <button type="button" disabled={busy} onClick={() => { setPartialItemId(null); setPartialNote(""); setPartialQty(""); }} className={buttonClass}>Cancelar</button>
        </form>}
        {canEdit && orderId === order.id && editing === item.id && <form onSubmit={saveItem} className="space-y-2 rounded-xl bg-[#F6F5F0] p-3">
          <label className="block text-sm">Insumo<input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required /></label>
          <div className="grid grid-cols-2 gap-2"><label className="text-sm">Material<input className={inputClass} value={materialCode} onChange={(e) => setMaterialCode(e.target.value)} /></label>
            <label className="text-sm">Segmento<input className={inputClass} value={segment} onChange={(e) => setSegment(e.target.value)} /></label></div>
          <div className="grid grid-cols-2 gap-2"><label className="text-sm">Cantidad<input className={inputClass} type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
            <label className="text-sm">Unidad<input className={inputClass} value={unit} onChange={(e) => setUnit(e.target.value)} /></label></div>
          <label className="block text-sm">Precio unitario<input className={inputClass} type="number" step="0.01" min="0" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
          <div className="flex gap-2"><button disabled={busy} className={`${buttonClass} bg-[#18181B] text-white`}>Guardar</button>
            <button type="button" disabled={busy} className={buttonClass} onClick={() => { setEditing(null); setOrderId(""); }}>Cancelar</button></div>
        </form>}
      </div>)}
      {canEdit && <button type="button" disabled={busy} className={`${buttonClass} text-[#E11D48]`} onClick={() => { setEditing(null); setOrderId(order.id); setName(""); setQty(""); setUnit(""); setPrice(""); setMaterialCode(""); setSegment(""); }}>+ Agregar insumo</button>}
      {canEdit && orderId === order.id && !editing && <form onSubmit={saveItem} className="space-y-2 rounded-xl bg-[#F6F5F0] p-3">
        <label className="block text-sm">Insumo<input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required /></label>
        <div className="grid grid-cols-2 gap-2"><label className="text-sm">Material<input className={inputClass} value={materialCode} onChange={(e) => setMaterialCode(e.target.value)} /></label>
          <label className="text-sm">Segmento<input className={inputClass} value={segment} onChange={(e) => setSegment(e.target.value)} /></label></div>
        <div className="grid grid-cols-2 gap-2"><label className="text-sm">Cantidad<input className={inputClass} type="number" step="any" min="0" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
          <label className="text-sm">Unidad<input className={inputClass} value={unit} onChange={(e) => setUnit(e.target.value)} /></label></div>
        <label className="block text-sm">Precio unitario<input className={inputClass} type="number" step="0.01" min="0" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <div className="flex gap-2"><button disabled={busy} className={`${buttonClass} bg-[#18181B] text-white`}>Guardar</button>
          <button type="button" disabled={busy} className={buttonClass} onClick={() => setOrderId("")}>Cancelar</button></div>
      </form>}
    </article>)}
  </section>;
}
