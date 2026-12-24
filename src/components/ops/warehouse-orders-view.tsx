"use client";

import {
  BarChart3 as AnalyticsTabIcon,
  Calendar as PlannerTabIcon,
  ClipboardList as OrdersTabIcon,
} from "lucide-react";
import {
  WarehouseAnalyticsPanel,
  WarehouseSmartAlertStrip,
} from "@/components/ops/warehouse-analytics-view";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Camera, Check, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { WarehouseRequisitionsPanel, type InTransitEntry } from "@/components/ops/warehouse-requisitions-panel";
import { WarehouseOrderPlanner } from "@/components/ops/warehouse-order-planner";
import { compressEvidenceImage } from "@/lib/imageCompression";
import { getSupabaseClient } from "@/lib/supabase";
import { formatCancunDateTime } from "@/lib/loginLogs";
import { getTodayInTimeZone } from "@/lib/timezone";
import { collectHistoryPages } from "@/lib/historyPagination";
import {
  createOptionalColumnSelector,
  missingOptionalColumn,
} from "@/lib/warehouseOptionalColumns";
import {
  buildWarehouseDateTabs,
  filterWarehouseItems,
  formatShortSpanishDate,
  isWarehouseOrderArchived,
  notifyStockoutRealtimeRefresh,
  SIN_FECHA_TAB_KEY,
  type WarehouseItemStatus,
  type WarehouseQuickFilter,
} from "@/lib/warehouseUiHelpers";

type Order = {
  id: string;
  order_date: string;
  loaded_date: string | null;
  delivery_date: string | null;
  archived_at: string | null;
  coverage_start: string | null;
  coverage_end: string | null;
  coverage_days: number | null;
  order_total_amount: number | null;
  delivered_total_amount: number | null;
  photo_path: string;
  created_at: string;
  title: string;
  area: string;
  notes: string;
};

type OrderRow = Omit<
  Order,
  | "loaded_date"
  | "archived_at"
  | "coverage_start"
  | "coverage_end"
  | "coverage_days"
  | "order_total_amount"
  | "delivered_total_amount"
  | "title"
  | "area"
  | "notes"
> &
  Partial<
    Pick<
      Order,
      | "loaded_date"
      | "archived_at"
      | "coverage_start"
      | "coverage_end"
      | "coverage_days"
      | "order_total_amount"
      | "delivered_total_amount"
      | "title"
      | "area"
      | "notes"
    >
  >;

type Item = {
  id: string;
  order_id: string;
  product_name: string;
  requested_qty: number | null;
  unit: string;
  status: WarehouseItemStatus;
  partial_note: string | null;
  unit_price: number | null;
  line_total: number | null;
  material_code: string | null;
  segment: string | null;
  received_qty: string | null;
  status_note: string | null;
  checked_by_name: string | null;
  checked_at: string | null;
};

type ItemRow = Omit<
  Item,
  | "partial_note"
  | "unit_price"
  | "line_total"
  | "material_code"
  | "segment"
  | "received_qty"
  | "status_note"
  | "checked_by_name"
  | "checked_at"
> &
  Partial<
    Pick<
      Item,
      | "partial_note"
      | "unit_price"
      | "line_total"
      | "material_code"
      | "segment"
      | "received_qty"
      | "status_note"
      | "checked_by_name"
      | "checked_at"
    >
  >;

const orderRequired = [
  "id",
  "order_date",
  "delivery_date",
  "photo_path",
  "created_at",
];
const orderOptional = [
  "loaded_date",
  "archived_at",
  "coverage_start",
  "coverage_end",
  "coverage_days",
  "order_total_amount",
  "delivered_total_amount",
  "title",
  "area",
  "notes",
];
const itemRequired = [
  "id",
  "order_id",
  "product_name",
  "requested_qty",
  "unit",
  "status",
];
const itemOptional = [
  "partial_note",
  "unit_price",
  "line_total",
  "material_code",
  "segment",
  "received_qty",
  "status_note",
  "checked_by_name",
  "checked_at",
];

const inputClass =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 focus:border-slate-400 focus:outline-none";
const buttonClass =
  "h-9 rounded-lg px-3 text-xs font-semibold touch-manipulation transition-colors disabled:opacity-50 cursor-pointer";

const formatCurrency = (value: number | null) =>
  value === null
    ? "—"
    : `$${Number(value).toLocaleString("es-MX", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

const formatSummaryAmount = (value: number | null) =>
  value === null
    ? "Pendiente"
    : `$${Number(value).toLocaleString("es-MX", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

const validDays = (value: string) =>
  /^[1-9]\d*$/.test(value) &&
  Number.isSafeInteger(Number(value)) &&
  Number(value) <= 2147483647;

function WarehouseOrdersOperationsView({
  canEdit,
  isAdmin,
  activeSection,
}: {
  canEdit: boolean;
  isAdmin: boolean;
  activeSection: "recepcion" | "programar" | "solicitudes" | "catalogo";
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [orders, setOrders] = useState<Order[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [today, setToday] = useState(() => getTodayInTimeZone());
  const [archived, setArchived] = useState(false);
  const [selectedDateTab, setSelectedDateTab] = useState<string>("");
  const [quickFilter, setQuickFilter] = useState<WarehouseQuickFilter>("todos");
  const [searchQuery, setSearchQuery] = useState("");
  const [showUploadPanel, setShowUploadPanel] = useState(false);

  const [loadedDate, setLoadedDate] = useState(() => getTodayInTimeZone());
  const [deliveryDate, setDeliveryDate] = useState(() => getTodayInTimeZone());
  const [coverageDays, setCoverageDays] = useState("2");

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [schemaWarning, setSchemaWarning] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyItemIds, setBusyItemIds] = useState<Record<string, boolean>>({});

  // Sub-fila compacta de Cantidad recibida y Nota: solo abierta si estatus === PARCIAL (y no fue colapsada) o el usuario pulsó ✎ / Parcial
  const [subRowState, setSubRowState] = useState<
    Record<string, "open" | "closed">
  >({});
  const [draftQtyByItem, setDraftQtyByItem] = useState<Record<string, string>>(
    {}
  );
  const [draftNoteByItem, setDraftNoteByItem] = useState<
    Record<string, string>
  >({});
  const [partialIntentIds, setPartialIntentIds] = useState<
    Record<string, boolean>
  >({});

  // Edición/alta puntual de metadatos de pedido o insumo
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [addingToOrderId, setAddingToOrderId] = useState<string>("");
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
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

  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;
    const warnings = new Set<string>();
    const orderSelector = createOptionalColumnSelector(
      orderRequired,
      orderOptional
    );
    const itemSelector = createOptionalColumnSelector(
      itemRequired,
      itemOptional
    );

    const archiveResult = await supabase.rpc(
      "archive_expired_warehouse_orders"
    );
    if (archiveResult.error) {
      const { code, message } = archiveResult.error;
      const missingFunction =
        (code === "PGRST202" || code === "42883") &&
        message.includes("archive_expired_warehouse_orders");
      const missingColumn = missingOptionalColumn(archiveResult.error, [
        ...orderOptional,
        ...itemOptional,
        "archived_at",
      ]);
      if (!missingFunction && !missingColumn) throw new Error(message);
      warnings.add(message);
    }

    const nextOrders = await collectHistoryPages<OrderRow>(
      async (offset, pageSize) => {
        if (request !== requestId.current) return [];
        return orderSelector.read<OrderRow[]>(async (columns) => {
          const result = await supabase
            .from("warehouse_orders")
            .select(columns)
            .order("delivery_date", { ascending: true, nullsFirst: false })
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(offset, offset + pageSize - 1);
          return {
            data: result.data as OrderRow[] | null,
            error: result.error,
          };
        });
      }
    );

    if (request !== requestId.current) return;

    const nextItems: Item[] = [];
    for (let index = 0; index < nextOrders.length; index += 100) {
      const ids = nextOrders.slice(index, index + 100).map((o) => o.id);
      const pageItems = await collectHistoryPages<Item>(
        async (offset, pageSize) => {
          if (request !== requestId.current) return [];
          const rows = await itemSelector.read<ItemRow[]>(async (columns) => {
            const result = await supabase
              .from("warehouse_order_items")
              .select(columns)
              .in("order_id", ids)
              .order("created_at", { ascending: true })
              .order("id", { ascending: true })
              .range(offset, offset + pageSize - 1);
            return {
              data: result.data as ItemRow[] | null,
              error: result.error,
            };
          });
          return rows.map(
            (item): Item => ({
              ...item,
              partial_note: item.partial_note ?? null,
              unit_price: item.unit_price ?? null,
              line_total: item.line_total ?? null,
              material_code: item.material_code ?? null,
              segment: item.segment ?? null,
              received_qty: item.received_qty ?? null,
              status_note: item.status_note ?? item.partial_note ?? null,
              checked_by_name: item.checked_by_name ?? null,
              checked_at: item.checked_at ?? null,
            })
          );
        }
      );
      if (request !== requestId.current) return;
      nextItems.push(...pageItems);
    }

    setOrders(
      nextOrders.map(
        (order): Order => ({
          ...order,
          loaded_date: order.loaded_date ?? null,
          archived_at: order.archived_at ?? null,
          coverage_start: order.coverage_start ?? null,
          coverage_end: order.coverage_end ?? null,
          coverage_days: order.coverage_days ?? null,
          order_total_amount: order.order_total_amount ?? null,
          delivered_total_amount: order.delivered_total_amount ?? null,
          title: order.title ?? "",
          area: order.area ?? "",
          notes: order.notes ?? "",
        })
      )
    );
    setItems(nextItems);
    for (const warning of [
      ...orderSelector.warnings,
      ...itemSelector.warnings,
    ]) {
      warnings.add(warning);
    }
    setSchemaWarning([...warnings].join(" · "));
    setError("");
  }, [supabase]);

  const safeRefresh = useCallback(async () => {
    const expected = requestId.current + 1;
    try {
      await refresh();
    } catch (err) {
      if (expected === requestId.current) {
        setError(
          err instanceof Error
            ? err.message
            : "No se pudieron cargar los pedidos."
        );
      }
    }
  }, [refresh]);

  useEffect(() => {
    let active = true;
    const interval = window.setInterval(() => {
      const nextToday = getTodayInTimeZone();
      setToday((prev) => {
        if (prev !== nextToday && active) {
          void safeRefresh();
        }
        return nextToday;
      });
    }, 15000);

    let debouncedOrderRefresh: number | null = null;
    const queueSafeRefresh = () => {
      if (!active) return;
      if (debouncedOrderRefresh !== null) window.clearTimeout(debouncedOrderRefresh);
      debouncedOrderRefresh = window.setTimeout(() => {
        if (active) void safeRefresh();
      }, 700);
    };
    const channel = supabase
      .channel("warehouse-archive-changes")
      .on("broadcast", { event: "warehouse_archive_changed" }, () => {
        if (active) void safeRefresh();
      })
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_orders" },
        () => {
          if (active) void safeRefresh();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_order_items" },
        queueSafeRefresh
      )
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setConnectionError("");
          void safeRefresh();
        }
        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setConnectionError("No se pudo conectar Pedidos en tiempo real.");
        }
      });

    void Promise.resolve().then(() => {
      if (active) return safeRefresh();
    });

    return () => {
      active = false;
      requestId.current += 1;
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [safeRefresh, supabase]);

  // Clasificación automática Activos vs Archivados por fecha Cancún y archived_at
  const activeOrders = useMemo(
    () => orders.filter((order) => !isWarehouseOrderArchived(order, today)),
    [orders, today]
  );

  const inTransitEntries = useMemo<InTransitEntry[]>(() => {
    const orderMap = new Map(activeOrders.map((o) => [o.id, o]));
    return items
      .filter(
        (it) =>
          orderMap.has(it.order_id) &&
          (it.status === "PENDIENTE" || it.status === "PARCIAL")
      )
      .map((it) => {
        const ord = orderMap.get(it.order_id)!;
        return {
          itemId: it.id,
          orderId: it.order_id,
          deliveryDate: ord.delivery_date,
          productName: it.product_name,
          materialCode: it.material_code,
          requestedQty: it.requested_qty,
          receivedQty: it.received_qty,
          unit: it.unit,
          status: it.status as "PENDIENTE" | "PARCIAL",
        };
      });
  }, [activeOrders, items]);

  const archivedOrders = useMemo(
    () => orders.filter((order) => isWarehouseOrderArchived(order, today)),
    [orders, today]
  );

  const modeOrders = archived ? archivedOrders : activeOrders;

  const dateTabs = useMemo(
    () => buildWarehouseDateTabs(modeOrders, items, today, archived),
    [archived, items, modeOrders, today]
  );

  const effectiveDateTab = useMemo(() => {
    if (dateTabs.length === 0) return "";
    if (selectedDateTab && dateTabs.some((t) => t.key === selectedDateTab)) {
      return selectedDateTab;
    }
    if (!archived) {
      const todayTab = dateTabs.find((t) => t.key === today);
      if (todayTab) return todayTab.key;
    }
    return dateTabs[0].key;
  }, [archived, dateTabs, selectedDateTab, today]);

  const ordersForActiveDate = useMemo(
    () =>
      modeOrders.filter((order) => {
        const key = order.delivery_date
          ? order.delivery_date.slice(0, 10)
          : SIN_FECHA_TAB_KEY;
        return key === effectiveDateTab;
      }),
    [effectiveDateTab, modeOrders]
  );

  const itemsForActiveDate = useMemo(() => {
    const orderIdSet = new Set(ordersForActiveDate.map((o) => o.id));
    return items.filter((it) => orderIdSet.has(it.order_id));
  }, [items, ordersForActiveDate]);

  const dayFilterCounts = useMemo(() => {
    let pendientes = 0;
    let noLlegaron = 0;
    let entregados = 0;
    for (const it of itemsForActiveDate) {
      if (it.status === "PENDIENTE" || it.status === "PARCIAL") pendientes += 1;
      else if (it.status === "SIN_EXISTENCIA") noLlegaron += 1;
      else if (it.status === "ENTREGADO") entregados += 1;
    }
    return {
      todos: itemsForActiveDate.length,
      pendientes,
      no_llegaron: noLlegaron,
      entregados,
    };
  }, [itemsForActiveDate]);

  async function upload(file: File) {
    const targetDelivery =
      deliveryDate ||
      (effectiveDateTab && effectiveDateTab !== SIN_FECHA_TAB_KEY
        ? effectiveDateTab
        : today);
    if (!loadedDate || !targetDelivery) {
      setError("Indica la fecha de carga y la fecha de surtido.");
      return;
    }
    if (!validDays(coverageDays)) {
      setError(
        "Indica un número entero de días de cobertura mayor que cero."
      );
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const source = await compressEvidenceImage(file);
      const form = new FormData();
      form.set("image", source);
      form.set("loaded_date", loadedDate);
      form.set("delivery_date", targetDelivery);
      form.set("coverage_days", coverageDays);
      const response = await fetch("/api/ai/parse-warehouse-order", {
        method: "POST",
        body: form,
      });
      const raw = await response.text();
      let body: { error?: string; total_validated?: boolean } = {};
      try {
        body = JSON.parse(raw) as typeof body;
      } catch {
        // respuesta no JSON
      }
      if (!response.ok) {
        throw new Error(
          body.error ||
            `El servidor respondió ${response.status}: ${raw.slice(0, 160) || "sin detalle"}`
        );
      }
      if (targetDelivery < today && isAdmin) {
        setArchived(true);
      } else {
        setArchived(false);
      }
      setSelectedDateTab(targetDelivery);
      setShowUploadPanel(false);
      await safeRefresh();
      setNotice(
        body.total_validated
          ? "Pedido cargado; el total SAP del documento coincide."
          : "Pedido cargado sin TOTAL DEL GASTO verificable. Revisa los importes."
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo procesar el archivo."
      );
    } finally {
      setBusy(false);
    }
  }

  async function mark(
    item: Item,
    status: WarehouseItemStatus,
    note = "",
    received = ""
  ) {
    const receivedQty = received.trim();
    if (
      status === "PARCIAL" &&
      receivedQty &&
      !/^\d+(\.\d+)?$/.test(receivedQty)
    ) {
      setError("La cantidad recibida debe ser un número no negativo.");
      return;
    }

    const statusNote =
      status === "PARCIAL" || status === "SIN_EXISTENCIA"
        ? note.trim() || null
        : note.trim() || null;
    const nextReceivedQty = status === "PARCIAL" ? receivedQty || null : null;

    setBusyItemIds((prev) => ({ ...prev, [item.id]: true }));
    setError("");

    // Actualización optimista inmediata para respuesta instantánea en cocina
    const previousItems = items;
    setItems((curr) =>
      curr.map((it) =>
        it.id === item.id
          ? {
              ...it,
              status,
              partial_note: statusNote,
              status_note: statusNote,
              received_qty: nextReceivedQty,
            }
          : it
      )
    );

    try {
      const result = await supabase
        .from("warehouse_order_items")
        .update({
          status,
          partial_note: statusNote,
          status_note: statusNote,
          received_qty: nextReceivedQty,
        })
        .eq("id", item.id)
        .select("id")
        .single();

      if (result.error) {
        setItems(previousItems);
        setError(result.error.message);
        return;
      }

      setPartialIntentIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      if (status !== "PARCIAL") {
        setSubRowState((prev) => ({ ...prev, [item.id]: "closed" }));
      } else {
        // Si ya capturó cantidad recibida o nota al guardar parcial, colapsar sub-fila dejando el badge ámbar limpio
        setSubRowState((prev) => ({ ...prev, [item.id]: "closed" }));
      }

      notifyStockoutRealtimeRefresh();
      await safeRefresh();
    } catch (err) {
      setItems(previousItems);
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo actualizar el ingrediente."
      );
    } finally {
      setBusyItemIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    }
  }

  function openSubRowForItem(item: Item, forPartial = false) {
    setDraftQtyByItem((prev) => ({
      ...prev,
      [item.id]: prev[item.id] ?? item.received_qty ?? "",
    }));
    setDraftNoteByItem((prev) => ({
      ...prev,
      [item.id]: prev[item.id] ?? item.status_note ?? "",
    }));
    if (forPartial) {
      setPartialIntentIds((prev) => ({ ...prev, [item.id]: true }));
    }
    setSubRowState((prev) => ({ ...prev, [item.id]: "open" }));
  }

  function toggleSubRowForItem(item: Item) {
    const currentlyOpen =
      subRowState[item.id] === "open" ||
      (subRowState[item.id] === undefined && item.status === "PARCIAL");
    if (currentlyOpen) {
      setSubRowState((prev) => ({ ...prev, [item.id]: "closed" }));
      setPartialIntentIds((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
    } else {
      openSubRowForItem(item, false);
    }
  }

  async function saveItem(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !addingToOrderId) {
      setError("Indica el nombre del insumo y su pedido.");
      return;
    }
    const quantity = qty.trim() === "" ? null : Number(qty);
    if (quantity !== null && (!Number.isFinite(quantity) || quantity < 0)) {
      setError("Cantidad inválida.");
      return;
    }
    const unitPrice = price.trim() === "" ? null : Number(price);
    if (unitPrice !== null && (!Number.isFinite(unitPrice) || unitPrice < 0)) {
      setError("Precio unitario inválido.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const values = {
        product_name: name.trim(),
        requested_qty: quantity,
        unit: unit.trim(),
        unit_price: unitPrice,
        material_code: materialCode.trim() || null,
        segment: segment.trim() || null,
      };
      const result = editingItemId
        ? await supabase
            .from("warehouse_order_items")
            .update(values)
            .eq("id", editingItemId)
            .select("id")
            .single()
        : await supabase
            .from("warehouse_order_items")
            .insert({ ...values, order_id: addingToOrderId })
            .select("id")
            .single();
      if (result.error) {
        setError(result.error.message);
        return;
      }
      setEditingItemId(null);
      setAddingToOrderId("");
      setName("");
      setQty("");
      setUnit("");
      setPrice("");
      setMaterialCode("");
      setSegment("");
      await safeRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo guardar el insumo."
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveOrder(event: FormEvent) {
    event.preventDefault();
    if (!editingOrderId) return;
    if (!validDays(orderCoverageDays)) {
      setError(
        "Indica un número entero de días de cobertura mayor que cero."
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await supabase
        .from("warehouse_orders")
        .update({
          title: orderTitle.trim(),
          area: orderArea.trim(),
          notes: orderNotes.trim(),
          order_date: orderDate,
          loaded_date: orderDate,
          delivery_date: orderDelivery || null,
          coverage_days: Number(orderCoverageDays),
        })
        .eq("id", editingOrderId)
        .select("id")
        .single();
      if (result.error) throw new Error(result.error.message);
      setEditingOrderId(null);
      if (orderDelivery) {
        setSelectedDateTab(orderDelivery);
      }
      await safeRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo guardar el pedido."
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeOrder(order: Order) {
    if (
      !window.confirm(
        "¿Eliminar este pedido y todos sus insumos? Esta acción no se puede deshacer."
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await supabase
        .from("warehouse_orders")
        .delete()
        .eq("id", order.id)
        .select("id")
        .single();
      if (result.error) throw new Error(result.error.message);
      setEditingOrderId(null);
      setAddingToOrderId("");
      setEditingItemId(null);
      notifyStockoutRealtimeRefresh();
      await safeRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo eliminar el pedido."
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(item: Item) {
    if (!window.confirm(`¿Eliminar el insumo "${item.product_name}"?`)) return;
    setBusy(true);
    setError("");
    try {
      const result = await supabase
        .from("warehouse_order_items")
        .delete()
        .eq("id", item.id)
        .select("id")
        .single();
      if (result.error) throw new Error(result.error.message);
      if (editingItemId === item.id) {
        setEditingItemId(null);
        setAddingToOrderId("");
      }
      notifyStockoutRealtimeRefresh();
      await safeRefresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo eliminar el insumo."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3.5">
      {activeSection === "programar" ? (
        <WarehouseOrderPlanner
          today={today}
          canEdit={canEdit}
          orders={orders}
          orderItems={items}
          inTransitEntries={inTransitEntries}
        />
      ) : activeSection !== "recepcion" ? (
        <WarehouseRequisitionsPanel
          mode={activeSection}
          today={today}
          canEdit={canEdit}
          isAdmin={isAdmin}
          inTransitEntries={inTransitEntries}
        />
      ) : (
        <>
      {/* Nivel 2: Switch Activos/Archivados + Botón Cargar Pedido SAP */}
      <div className="flex flex-wrap items-center justify-between gap-3 card-studio px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <p className="label-mono font-semibold">Recepción SAP</p>
            <p className="font-mono text-xs text-ink-2 tabular-nums">
              Cancún · {formatShortSpanishDate(today, today)} ({today})
            </p>
          </div>

          <div className="inline-flex items-center rounded-full border border-line bg-track p-1">
            <button
              type="button"
              aria-pressed={!archived}
              onClick={() => {
                setArchived(false);
                setSelectedDateTab("");
              }}
              className={`transition-studio h-8 rounded-full px-3.5 text-xs font-semibold cursor-pointer ${
                !archived
                  ? "bg-ink text-white shadow-2xs"
                  : "text-ink-2 hover:text-ink"
              }`}
            >
              Activos ({activeOrders.length})
            </button>
            <button
              type="button"
              aria-pressed={archived}
              onClick={() => {
                setArchived(true);
                setSelectedDateTab("");
              }}
              className={`transition-studio h-8 rounded-full px-3.5 text-xs font-semibold cursor-pointer ${
                archived
                  ? "bg-ink text-white shadow-2xs"
                  : "text-ink-2 hover:text-ink"
              }`}
            >
              Archivados ({archivedOrders.length})
            </button>
          </div>
        </div>

        {canEdit && !archived && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (
                  !showUploadPanel &&
                  effectiveDateTab &&
                  effectiveDateTab !== SIN_FECHA_TAB_KEY
                ) {
                  setDeliveryDate(effectiveDateTab);
                } else if (!deliveryDate) {
                  setDeliveryDate(today);
                }
                setShowUploadPanel((curr) => !curr);
              }}
              className={`transition-studio inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 font-mono text-[11px] font-semibold uppercase tracking-wider cursor-pointer ${
                showUploadPanel
                  ? "border border-line bg-surface-2 text-ink hover:bg-track"
                  : "bg-accent-bright text-white hover:bg-[#BE123C] shadow-xs"
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              <span>{showUploadPanel ? "Ocultar carga" : "+ Subir pedido SAP"}</span>
            </button>
          </div>
        )}
      </div>

      {/* Panel desplegable de carga de nuevo pedido */}
      {canEdit && !archived && showUploadPanel && (
        <div className="card-studio bg-surface-2 p-4 space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-4 items-end">
            <label className="text-xs font-medium text-ink-2 space-y-1">
              <span>Fecha de pedido cargado</span>
              <input
                type="date"
                required
                className={inputClass}
                value={loadedDate}
                onChange={(e) => setLoadedDate(e.target.value)}
              />
            </label>
            <label className="text-xs font-medium text-ink-2 space-y-1">
              <span>Fecha de surtido</span>
              <input
                type="date"
                required
                className={inputClass}
                value={deliveryDate}
                onChange={(e) => setDeliveryDate(e.target.value)}
              />
            </label>
            <label className="text-xs font-medium text-ink-2 space-y-1">
              <span>Días de cobertura</span>
              <input
                type="number"
                min="1"
                step="1"
                inputMode="numeric"
                required
                className={inputClass}
                value={coverageDays}
                onChange={(e) => setCoverageDays(e.target.value)}
              />
            </label>
            <label className="transition-studio inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full bg-ink px-4 font-mono text-[11px] font-semibold uppercase tracking-wider text-white hover:bg-[#27272A] cursor-pointer">
              <Camera className="h-3.5 w-3.5" />
              <span>{busy ? "Procesando IA..." : "Seleccionar o tomar foto"}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                disabled={busy}
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void upload(file);
                }}
              />
            </label>
          </div>
        </div>
      )}

      {/* Alertas de estado / errores */}
      {(error || connectionError) && (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900"
        >
          {error || connectionError}
        </p>
      )}
      {schemaWarning && (
        <p
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
        >
          Advertencia de esquema: {schemaWarning}
        </p>
      )}
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice("")}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Barra horizontal de pestañas por FECHA DE SURTIDO */}
      {dateTabs.length > 0 && (
        <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1">
          {dateTabs.map((tab) => {
            const isSelected = tab.key === effectiveDateTab;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setSelectedDateTab(tab.key)}
                title={`${tab.orderCount} ${tab.orderCount === 1 ? "pedido" : "pedidos"} · ${tab.itemCount} insumos${
                  tab.missingCount > 0
                    ? ` · ${tab.missingCount} no llegaron`
                    : tab.pendingCount > 0
                      ? ` · ${tab.pendingCount} pendientes`
                      : ""
                }`}
                className={`transition-studio shrink-0 inline-flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                  isSelected
                    ? "border-ink bg-ink text-white shadow-2xs"
                    : "border-line bg-white text-ink-2 hover:border-ink/30 hover:bg-surface-2 hover:text-ink"
                }`}
              >
                {tab.dotTone === "red" && (
                  <span
                    aria-label="Con faltantes"
                    className="h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-red-200 shrink-0"
                  />
                )}
                {tab.dotTone === "yellow" && (
                  <span
                    aria-label="Con pendientes"
                    className="h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-amber-100 shrink-0"
                  />
                )}
                {tab.dotTone === "green" && (
                  <span
                    aria-label="Completo"
                    className="h-2 w-2 rounded-full bg-emerald-500 shrink-0"
                  />
                )}
                <span>{tab.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                    isSelected
                      ? "bg-white/20 text-white"
                      : "bg-surface-2 text-muted"
                  }`}
                >
                  {tab.badgeCount}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Nivel 3: Barra compacta de Filtro Rápido + Buscador SAP/Nombre */}
      {ordersForActiveDate.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 card-studio px-3 py-2">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                {
                  id: "todos" as WarehouseQuickFilter,
                  label: "Todos",
                  count: dayFilterCounts.todos,
                },
                {
                  id: "pendientes" as WarehouseQuickFilter,
                  label: "Pendientes",
                  count: dayFilterCounts.pendientes,
                },
                {
                  id: "no_llegaron" as WarehouseQuickFilter,
                  label: "No llegaron",
                  count: dayFilterCounts.no_llegaron,
                },
                {
                  id: "entregados" as WarehouseQuickFilter,
                  label: "Entregados",
                  count: dayFilterCounts.entregados,
                },
              ] as const
            ).map((pill) => {
              const active = quickFilter === pill.id;
              const highlightMissing =
                pill.id === "no_llegaron" && pill.count > 0 && !active;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setQuickFilter(pill.id)}
                  className={`transition-studio inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold cursor-pointer ${
                    active
                      ? "bg-ink text-white"
                      : highlightMissing
                        ? "bg-yellow-100 text-ink border border-yellow-400 hover:bg-yellow-200/80"
                        : "text-ink-2 hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  <span>{pill.label}</span>
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      active ? "text-white/80" : "text-muted"
                    }`}
                  >
                    ({pill.count})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative min-w-[210px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar insumo o código SAP..."
              aria-label="Buscar por nombre o código SAP"
              className="h-9 w-full rounded-full border border-line bg-surface-2 pl-9 pr-8 text-xs text-ink placeholder:text-muted focus:border-ink focus:bg-white focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Estado vacío */}
      {!error && modeOrders.length === 0 && (
        <div className="card-studio p-6 text-center space-y-2">
          <p className="text-sm font-medium text-ink-2">
            {archived
              ? isAdmin
                ? "No hay pedidos archivados todavía."
                : "Los pedidos de días anteriores se archivan automáticamente al cerrar el día (historial completo disponible para Administración)."
              : "No hay pedidos activos programados para hoy o próximos días."}
          </p>
          {canEdit && !archived && !showUploadPanel && (
            <button
              type="button"
              onClick={() => setShowUploadPanel(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#18181B] px-3 text-xs font-semibold text-white cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Subir primer pedido</span>
            </button>
          )}
        </div>
      )}

      {/* Lista de pedidos EXCLUSIVA de la pestaña de fecha seleccionada */}
      {ordersForActiveDate.map((order) => {
        const orderItemsAll = items.filter((it) => it.order_id === order.id);
        const visibleOrderItems = filterWarehouseItems(
          orderItemsAll,
          quickFilter,
          searchQuery
        );
        const orderDeliveredCount = orderItemsAll.filter(
          (i) => i.status === "ENTREGADO"
        ).length;
        const orderMissingCount = orderItemsAll.filter(
          (i) => i.status === "SIN_EXISTENCIA"
        ).length;

        return (
          <article
            key={order.id}
            className="overflow-hidden rounded-2xl border border-[#E7E5DE] bg-white shadow-[0_2px_12px_rgba(20,20,20,0.03)]"
          >
            {/* Cabecera compacta del pedido */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-[#FAF9F5] px-4 py-2.5">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    {order.title || "Requisición SAP"}
                  </h3>
                  {order.area && (
                    <span className="rounded-md bg-slate-200/70 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
                      {order.area}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-slate-500">
                    Surtido:{" "}
                    <strong className="text-slate-800">
                      {order.delivery_date ?? "Sin confirmar"}
                    </strong>
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    · Cobertura:{" "}
                    {order.coverage_start && order.coverage_end
                      ? `${order.coverage_start} → ${order.coverage_end}${
                          order.coverage_days ? ` (${order.coverage_days}d)` : ""
                        }`
                      : "Pendiente"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                  <span>
                    Solicitado:{" "}
                    <strong className="text-slate-900 tabular-nums">
                      {formatSummaryAmount(order.order_total_amount)}
                    </strong>
                  </span>
                  <span>
                    Recibido:{" "}
                    <strong className="text-emerald-700 tabular-nums">
                      {formatSummaryAmount(order.delivered_total_amount)}
                    </strong>
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">
                    {orderDeliveredCount}/{orderItemsAll.length} entregados
                    {orderMissingCount > 0
                      ? ` · ${orderMissingCount} sin llegar`
                      : ""}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    Cargado {order.loaded_date ?? order.order_date} ·{" "}
                    {formatCancunDateTime(order.created_at)}
                  </span>
                </div>
                {order.notes && (
                  <p className="text-xs text-slate-600 italic">{order.notes}</p>
                )}
              </div>

              <div className="flex items-center gap-2">
                {order.photo_path && (
                  <a
                    href={`/api/warehouse-photo/${encodeURIComponent(order.id)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Ver respaldo original del pedido"
                    className="shrink-0"
                  >
                    {order.photo_path.endsWith(".xlsx") ? (
                      <span className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                        Ver Excel
                      </span>
                    ) : (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={`/api/warehouse-photo/${encodeURIComponent(order.id)}`}
                        alt="Respaldo del pedido"
                        className="h-9 w-9 rounded-lg border border-slate-200 object-cover"
                        onError={() =>
                          setError("No se pudo cargar la foto del pedido.")
                        }
                      />
                    )}
                  </a>
                )}

                {canEdit && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditingItemId(null);
                        setAddingToOrderId(
                          addingToOrderId === order.id && !editingItemId
                            ? ""
                            : order.id
                        );
                        setName("");
                        setQty("");
                        setUnit("");
                        setPrice("");
                        setMaterialCode("");
                        setSegment("");
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Insumo</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (editingOrderId === order.id) {
                          setEditingOrderId(null);
                          return;
                        }
                        setEditingOrderId(order.id);
                        setOrderTitle(order.title);
                        setOrderArea(order.area);
                        setOrderNotes(order.notes);
                        setOrderDate(order.loaded_date ?? order.order_date);
                        setOrderDelivery(order.delivery_date ?? "");
                        setOrderCoverageDays(
                          order.coverage_days?.toString() ?? "2"
                        );
                      }}
                      className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void removeOrder(order)}
                      aria-label="Eliminar pedido"
                      title="Eliminar pedido"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Formulario compacto para editar cabecera del pedido */}
            {canEdit && editingOrderId === order.id && (
              <form
                onSubmit={saveOrder}
                className="border-b border-slate-200 bg-[#F6F5F0] p-3 space-y-2.5"
              >
                <div className="grid gap-2 sm:grid-cols-5">
                  <label className="text-xs font-medium text-slate-700 space-y-1">
                    <span>Título</span>
                    <input
                      className={inputClass}
                      value={orderTitle}
                      onChange={(e) => setOrderTitle(e.target.value)}
                    />
                  </label>
                  <label className="text-xs font-medium text-slate-700 space-y-1">
                    <span>Área</span>
                    <input
                      className={inputClass}
                      value={orderArea}
                      onChange={(e) => setOrderArea(e.target.value)}
                    />
                  </label>
                  <label className="text-xs font-medium text-slate-700 space-y-1">
                    <span>Fecha carga</span>
                    <input
                      type="date"
                      required
                      className={inputClass}
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value)}
                    />
                  </label>
                  <label className="text-xs font-medium text-slate-700 space-y-1">
                    <span>Fecha surtido</span>
                    <input
                      type="date"
                      required={isAdmin || order.delivery_date !== null}
                      disabled={!isAdmin && order.delivery_date === null}
                      className={inputClass}
                      value={orderDelivery}
                      onChange={(e) => setOrderDelivery(e.target.value)}
                    />
                  </label>
                  <label className="text-xs font-medium text-slate-700 space-y-1">
                    <span>Cobertura (días)</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      inputMode="numeric"
                      required
                      className={inputClass}
                      value={orderCoverageDays}
                      onChange={(e) => setOrderCoverageDays(e.target.value)}
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    placeholder="Notas generales del pedido (opcional)"
                    className={`${inputClass} flex-1 min-w-[200px]`}
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className={`${buttonClass} bg-[#18181B] text-white`}
                  >
                    Guardar pedido
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className={`${buttonClass} border border-slate-200 bg-white text-slate-700`}
                    onClick={() => setEditingOrderId(null)}
                  >
                    Cancelar
                  </button>
                </div>
                {!isAdmin && order.delivery_date === null && (
                  <p className="text-xs text-amber-800">
                    Administración debe confirmar la fecha de surtido de este
                    pedido anterior.
                  </p>
                )}
              </form>
            )}

            {/* Formulario compacto para agregar o editar metadatos SAP de un insumo */}
            {canEdit && addingToOrderId === order.id && (
              <form
                onSubmit={saveItem}
                className="border-b border-slate-200 bg-[#F6F5F0] p-3 space-y-2"
              >
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-600">
                  {editingItemId ? "Editar insumo SAP" : "Nuevo insumo en el pedido"}
                </p>
                <div className="grid gap-2 sm:grid-cols-6">
                  <input
                    className={`${inputClass} sm:col-span-2`}
                    placeholder="Nombre del insumo *"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                  <input
                    className={inputClass}
                    placeholder="Código SAP"
                    value={materialCode}
                    onChange={(e) => setMaterialCode(e.target.value)}
                  />
                  <input
                    className={inputClass}
                    placeholder="Segmento"
                    value={segment}
                    onChange={(e) => setSegment(e.target.value)}
                  />
                  <div className="flex gap-1.5">
                    <input
                      className={inputClass}
                      type="number"
                      step="any"
                      min="0"
                      placeholder="Cant."
                      value={qty}
                      onChange={(e) => setQty(e.target.value)}
                    />
                    <input
                      className={`${inputClass} w-20`}
                      placeholder="UM"
                      value={unit}
                      onChange={(e) => setUnit(e.target.value)}
                    />
                  </div>
                  <input
                    className={inputClass}
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder="Precio unit."
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className={`${buttonClass} bg-[#18181B] text-white`}
                  >
                    {editingItemId ? "Actualizar insumo" : "Agregar insumo"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className={`${buttonClass} border border-slate-200 bg-white text-slate-700`}
                    onClick={() => {
                      setEditingItemId(null);
                      setAddingToOrderId("");
                    }}
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            )}

            {/* Tabla compacta de 1 renglón (~40px) por insumo */}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-slate-200 bg-white font-mono text-[10px] uppercase tracking-wider text-slate-500">
                    <th className="py-2 pl-4 pr-2 font-semibold">Insumo</th>
                    <th className="px-2 py-2 font-semibold whitespace-nowrap w-24">
                      Cant.
                    </th>
                    <th className="px-2 py-2 font-semibold text-right whitespace-nowrap w-28">
                      Precio Unit.
                    </th>
                    <th className="px-2 py-2 font-semibold text-right whitespace-nowrap w-28">
                      Total
                    </th>
                    <th className="py-2 pl-2 pr-4 font-semibold text-right whitespace-nowrap w-44">
                      Recepción
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visibleOrderItems.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-4 py-5 text-center text-xs text-slate-500"
                      >
                        No hay insumos que coincidan con el filtro actual en
                        este pedido.
                      </td>
                    </tr>
                  ) : (
                    visibleOrderItems.map((item) => {
                      const itemBusy = Boolean(busyItemIds[item.id]);
                      const isDelivered = item.status === "ENTREGADO";
                      const isMissing = item.status === "SIN_EXISTENCIA";
                      const isPartial = item.status === "PARCIAL";

                      const isSubRowOpen =
                        subRowState[item.id] === "open" ||
                        (subRowState[item.id] === undefined && isPartial);

                      const subtitleMeta = [
                        item.material_code,
                        item.segment,
                        item.checked_by_name
                          ? `Rev: ${item.checked_by_name}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ");

                      const draftQty =
                        draftQtyByItem[item.id] ?? item.received_qty ?? "";
                      const draftNote =
                        draftNoteByItem[item.id] ?? item.status_note ?? "";
                      const wantsPartial =
                        Boolean(partialIntentIds[item.id]) || isPartial;

                      return (
                        <Fragment key={item.id}>
                          <tr
                            className={`h-10 border-b border-slate-100 transition-colors ${
                              isMissing
                                ? "bg-yellow-50/50 hover:bg-yellow-50/80"
                                : isDelivered
                                  ? "bg-slate-50/40 hover:bg-slate-50/80"
                                  : isPartial
                                    ? "bg-amber-50/35 hover:bg-amber-50/60"
                                    : "hover:bg-slate-50/70"
                            }`}
                          >
                            {/* Columna 1: Insumo + SAP sutil + Estados visuales exactos */}
                            <td className="py-1.5 pl-4 pr-2 align-middle">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={
                                    isDelivered
                                      ? "text-[13px] line-through decoration-red-600 decoration-[2.5px] text-slate-500"
                                      : isMissing
                                        ? "text-[13px] bg-yellow-100/90 underline decoration-yellow-500 decoration-[3px] underline-offset-4 font-bold text-slate-950 px-1.5 py-0.5 rounded"
                                        : "text-[13px] font-medium text-slate-900"
                                  }
                                >
                                  {item.product_name}
                                </span>

                                {isPartial && (
                                  <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                    Recibido: {item.received_qty ?? "?"} de{" "}
                                    {item.requested_qty ?? "—"}
                                    {item.unit ? ` ${item.unit}` : ""}
                                    {item.status_note
                                      ? ` · ${item.status_note}`
                                      : ""}
                                  </span>
                                )}

                                {!isPartial && item.status_note && (
                                  <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                                    Nota: {item.status_note}
                                  </span>
                                )}
                              </div>

                              {subtitleMeta && (
                                <span className="block font-mono text-[10px] leading-tight text-slate-400 truncate max-w-[420px]">
                                  {subtitleMeta}
                                </span>
                              )}
                            </td>

                            {/* Columna 2: Cantidad */}
                            <td className="px-2 py-1.5 align-middle text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                              {item.requested_qty ?? "—"}
                              {item.unit ? (
                                <span className="ml-1 text-[11px] text-slate-400">
                                  {item.unit}
                                </span>
                              ) : null}
                            </td>

                            {/* Columna 3: Precio Unitario */}
                            <td className="px-2 py-1.5 align-middle text-right text-xs text-slate-600 tabular-nums whitespace-nowrap">
                              {formatCurrency(item.unit_price)}
                            </td>

                            {/* Columna 4: Total */}
                            <td className="px-2 py-1.5 align-middle text-right text-xs font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                              {formatCurrency(item.line_total)}
                            </td>

                            {/* Columna 5: Acciones rápidas (✓ | ✕ | Parcial | ✎) */}
                            <td className="py-1.5 pl-2 pr-4 align-middle text-right whitespace-nowrap">
                              {canEdit ? (
                                <div className="inline-flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    disabled={busy || itemBusy}
                                    aria-label={`Sí llegó: ${item.product_name}`}
                                    title={
                                      isDelivered
                                        ? "Entregado (clic para volver a pendiente)"
                                        : "Marcar como entregado (Sí llegó)"
                                    }
                                    onClick={() =>
                                      void mark(
                                        item,
                                        isDelivered ? "PENDIENTE" : "ENTREGADO"
                                      )
                                    }
                                    className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                                      isDelivered
                                        ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                                        : "border-slate-200 bg-white text-slate-600 hover:border-emerald-500 hover:bg-emerald-50 hover:text-emerald-700"
                                    }`}
                                  >
                                    <Check className="h-3.5 w-3.5 stroke-[2.6]" />
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busy || itemBusy}
                                    aria-label={`No llegó: ${item.product_name}`}
                                    title={
                                      isMissing
                                        ? "Sin existencia (clic para volver a pendiente)"
                                        : "Marcar como NO llegó (Sin existencia)"
                                    }
                                    onClick={() =>
                                      void mark(
                                        item,
                                        isMissing
                                          ? "PENDIENTE"
                                          : "SIN_EXISTENCIA",
                                        item.status_note ?? ""
                                      )
                                    }
                                    className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-bold transition-all cursor-pointer disabled:opacity-50 ${
                                      isMissing
                                        ? "border-yellow-500 bg-yellow-400 text-slate-950 shadow-xs"
                                        : "border-slate-200 bg-white text-slate-600 hover:border-rose-400 hover:bg-rose-50 hover:text-[#E11D48]"
                                    }`}
                                  >
                                    ✕
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busy || itemBusy}
                                    onClick={() => openSubRowForItem(item, true)}
                                    className={`inline-flex h-7 items-center rounded-lg border px-2 text-[11px] font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                                      isPartial
                                        ? "border-amber-500 bg-amber-500 text-white shadow-xs"
                                        : "border-slate-200 bg-white text-slate-600 hover:border-amber-400 hover:bg-amber-50 hover:text-amber-900"
                                    }`}
                                  >
                                    Parcial
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busy || itemBusy}
                                    aria-label={`Nota u opciones de ${item.product_name}`}
                                    title="Agregar nota o editar insumo"
                                    onClick={() => toggleSubRowForItem(item)}
                                    className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                                      isSubRowOpen
                                        ? "border-slate-800 bg-slate-800 text-white"
                                        : "border-transparent text-slate-400 hover:border-slate-200 hover:bg-slate-100 hover:text-slate-700"
                                    }`}
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                </div>
                              ) : (
                                <span
                                  className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                    isDelivered
                                      ? "bg-emerald-50 text-emerald-700"
                                      : isMissing
                                        ? "bg-yellow-200 text-slate-950"
                                        : isPartial
                                          ? "bg-amber-100 text-amber-900"
                                          : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {isDelivered
                                    ? "Entregado"
                                    : isMissing
                                      ? "No llegó"
                                      : isPartial
                                        ? "Parcial"
                                        : "Pendiente"}
                                </span>
                              )}
                            </td>
                          </tr>

                          {/* Sub-fila compacta: SOLO visible si estatus === PARCIAL o al pulsar ✎ / Parcial */}
                          {canEdit && isSubRowOpen && (
                            <tr className="border-b border-slate-200 bg-slate-50/90">
                              <td colSpan={5} className="px-4 py-2">
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const targetStatus: WarehouseItemStatus =
                                      wantsPartial || draftQty.trim() !== ""
                                        ? "PARCIAL"
                                        : item.status;
                                    void mark(
                                      item,
                                      targetStatus,
                                      draftNote,
                                      draftQty
                                    );
                                  }}
                                  className="flex flex-wrap items-center gap-2"
                                >
                                  <input
                                    value={draftQty}
                                    onChange={(e) =>
                                      setDraftQtyByItem((prev) => ({
                                        ...prev,
                                        [item.id]: e.target.value,
                                      }))
                                    }
                                    inputMode="decimal"
                                    placeholder={`Cant. recibida${
                                      item.unit ? ` (${item.unit})` : ""
                                    }`}
                                    aria-label={`Cantidad recibida de ${item.product_name}`}
                                    className="h-8 w-36 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-amber-500 focus:outline-none"
                                  />
                                  <input
                                    value={draftNote}
                                    onChange={(e) =>
                                      setDraftNoteByItem((prev) => ({
                                        ...prev,
                                        [item.id]: e.target.value,
                                      }))
                                    }
                                    maxLength={240}
                                    placeholder="Nota o sustitución (ej. llegó otra marca, faltó mitad...)"
                                    aria-label={`Nota de ${item.product_name}`}
                                    className="h-8 min-w-[180px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 focus:border-slate-400 focus:outline-none"
                                  />
                                  <button
                                    type="submit"
                                    disabled={busy || itemBusy}
                                    className="h-8 rounded-lg bg-amber-500 px-3 text-xs font-semibold text-white hover:bg-amber-600 transition-colors cursor-pointer disabled:opacity-50"
                                  >
                                    {wantsPartial || draftQty.trim() !== ""
                                      ? "Guardar parcial"
                                      : "Guardar nota"}
                                  </button>

                                  <div className="ml-auto flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        setEditingItemId(item.id);
                                        setAddingToOrderId(item.order_id);
                                        setName(item.product_name);
                                        setQty(
                                          item.requested_qty?.toString() ?? ""
                                        );
                                        setUnit(item.unit);
                                        setPrice(
                                          item.unit_price?.toString() ?? ""
                                        );
                                        setMaterialCode(
                                          item.material_code ?? ""
                                        );
                                        setSegment(item.segment ?? "");
                                      }}
                                      className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 cursor-pointer"
                                    >
                                      Editar datos SAP
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void removeItem(item)}
                                      className="h-8 rounded-lg border border-red-200 bg-white px-2.5 text-[11px] font-medium text-red-600 hover:bg-red-50 cursor-pointer"
                                    >
                                      Eliminar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSubRowState((prev) => ({
                                          ...prev,
                                          [item.id]: "closed",
                                        }))
                                      }
                                      aria-label="Cerrar detalle"
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </form>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </article>
        );
      })}
        </>
      )}
    </section>
  );
}


export function WarehouseOrdersView({
  canEdit,
  isAdmin = false,
}: {
  canEdit: boolean;
  isAdmin?: boolean;
}) {
  const [sectionTab, setSectionTab] = useState<
    "recepcion" | "programar" | "solicitudes" | "catalogo" | "analitica"
  >("recepcion");
  const [alertCount, setAlertCount] = useState(0);

  return (
    <div className="space-y-3.5">
      {/* Nivel 1 unificado: Recepción SAP · Solicitudes de Cocina · Catálogo · Analítica */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 card-studio px-3.5 py-2.5 print:hidden">
        <div className="no-scrollbar inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-line bg-track p-1">
          {(
            [
              { id: "recepcion" as const, label: "Recepción SAP", icon: OrdersTabIcon },
              { id: "programar" as const, label: "Programar Pedido", icon: PlannerTabIcon },
              { id: "solicitudes" as const, label: "Solicitudes de Cocina", icon: OrdersTabIcon },
              { id: "catalogo" as const, label: "Catálogo", icon: OrdersTabIcon },
              { id: "analitica" as const, label: "Analítica", icon: AnalyticsTabIcon },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = sectionTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSectionTab(item.id)}
                className={`transition-studio shrink-0 inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider cursor-pointer ${
                  active
                    ? "bg-ink text-white shadow-2xs"
                    : "text-ink-2 hover:text-ink"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
                {item.id === "analitica" && alertCount > 0 && (
                  <span className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-bright px-1 font-mono text-[9px] font-bold text-white">
                    {alertCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="label-mono hidden lg:block">
          {sectionTab === "analitica"
            ? "Pedido vs. Generado · Presupuesto $1,400/PAX · Radar de Olvidos"
            : sectionTab === "programar"
              ? "Sugerido inteligente por fecha, día de la semana y posibles faltantes"
              : "Captura SAP, punteo de llegada y control activo"}
        </p>
      </div>

      {sectionTab !== "analitica" ? (
        <>
          <WarehouseSmartAlertStrip
            canEdit={canEdit}
            onOpenAnalytics={() => setSectionTab("analitica")}
            onAlertCountChange={setAlertCount}
          />
          <WarehouseOrdersOperationsView
            canEdit={canEdit}
            isAdmin={isAdmin}
            activeSection={sectionTab}
          />
        </>
      ) : (
        <WarehouseAnalyticsPanel
          canEdit={canEdit}
          isAdmin={isAdmin}
          onAlertCountChange={setAlertCount}
        />
      )}
    </div>
  );
}