"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  Check,
  FileSpreadsheet,
  Package,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { OpenTableDatePicker } from "@/components/ops/opentable-date-picker";
import type { InTransitEntry } from "@/components/ops/warehouse-requisitions-panel";
import { getSupabaseClient } from "@/lib/supabase";
import { formatSafeDateEs } from "@/lib/timezone";
import {
  parseWatchConfig,
  type WarehouseWatchConfig,
} from "@/lib/warehouseAnalytics";
import {
  buildWarehouseOrderPlan,
  normalizeCatalogExactName,
  normalizePlannerProductName,
  shiftPlannerIsoDate,
  type PlannerCatalogInput,
  type PlannerOrderInput,
  type PlannerOrderItemInput,
  type PlannerRequisitionInput,
  type PlannerRequisitionItemInput,
  type PlannerSuggestionItem,
} from "@/lib/warehouseOrderPlanner";
import { formatShortSpanishDate } from "@/lib/warehouseUiHelpers";

const WATCH_STORAGE_KEY = "lechique_warehouse_watch_rules";

type RequisitionRecord = PlannerRequisitionInput & {
  notes: string;
  created_by: string | null;
  created_by_name: string | null;
  captured_at: string | null;
  created_at: string;
};

type RequisitionItemRecord = PlannerRequisitionItemInput & {
  catalog_id: string | null;
  normalized_name: string;
  is_new_product: boolean;
  requested_by: string | null;
  requested_by_name: string | null;
  created_at: string;
};

type SuggestionTab = "habituales" | "posibles";
type NeededSubFilter = "todos" | "urgentes" | "inactivos";

function readLocalWatchRules(): WarehouseWatchConfig {
  if (typeof window === "undefined") return { rules: {}, snoozedUntil: {} };
  try {
    const raw = window.localStorage.getItem(WATCH_STORAGE_KEY);
    return raw ? parseWatchConfig(JSON.parse(raw)) : { rules: {}, snoozedUntil: {} };
  } catch {
    return { rules: {}, snoozedUntil: {} };
  }
}

function formatMoneyEs(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return "—";
  }
  return `$${Number(value).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function csvEscape(value: string | number | null | undefined): string {
  const txt = value === null || value === undefined ? "" : String(value);
  return `"${txt.replace(/"/g, '""')}"`;
}

export function WarehouseOrderPlanner({
  today,
  canEdit,
  orders,
  orderItems,
  inTransitEntries,
}: {
  today: string;
  canEdit: boolean;
  orders: PlannerOrderInput[];
  orderItems: PlannerOrderItemInput[];
  inTransitEntries: InTransitEntry[];
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);

  const [userId, setUserId] = useState<string | null>(null);
  const [userName, setUserName] = useState<string>("Cocina");

  const [targetDate, setTargetDate] = useState<string>(() =>
    shiftPlannerIsoDate(today, 1)
  );
  const [suggestionTab, setSuggestionTab] = useState<SuggestionTab>("habituales");
  const [neededFilter, setNeededFilter] = useState<NeededSubFilter>("todos");
  const [includeLongDormant, setIncludeLongDormant] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [catalog, setCatalog] = useState<PlannerCatalogInput[]>([]);
  const [requisitions, setRequisitions] = useState<RequisitionRecord[]>([]);
  const [reqItems, setReqItems] = useState<RequisitionItemRecord[]>([]);
  const [watchConfig, setWatchConfig] = useState<WarehouseWatchConfig>(() =>
    readLocalWatchRules()
  );

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);

  // Selección por lote y cantidades editables antes de agregar
  const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
  const [draftQtyByKey, setDraftQtyByKey] = useState<Record<string, string>>({});
  const [draftUnitByKey, setDraftUnitByKey] = useState<Record<string, string>>({});

  // Alta manual rápida (del catálogo o insumo nuevo)
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualQty, setManualQty] = useState("");
  const [manualUnit, setManualUnit] = useState("");
  const [manualCode, setManualCode] = useState("");

  // Edición de renglón ya programado y notas del pedido
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editQty, setEditQty] = useState("");
  const [editUnit, setEditUnit] = useState("");
  const [editCode, setEditCode] = useState("");
  const [notesDraft, setNotesDraft] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const { data } = await supabase.auth.getUser();
      const user = data.user;
      if (!user || !active) return;
      setUserId(user.id);
      const { data: prof } = await supabase
        .from("profiles")
        .select("full_name, email")
        .eq("id", user.id)
        .maybeSingle();
      if (!active) return;
      const fullName =
        prof && typeof prof.full_name === "string" && prof.full_name.trim()
          ? prof.full_name.trim()
          : user.email?.split("@")[0] || "Cocina";
      setUserName(fullName);
    })();
    return () => {
      active = false;
    };
  }, [supabase]);

  const loadData = useCallback(async () => {
    try {
      const [catRes, reqRes, itemsRes, watchRes] = await Promise.all([
        supabase
          .from("warehouse_catalog")
          .select(
            "id, normalized_name, product_name, material_code, unit, segment, times_ordered, last_ordered_at"
          )
          .order("times_ordered", { ascending: false })
          .order("product_name", { ascending: true })
          .limit(2000),
        supabase
          .from("warehouse_requisitions")
          .select(
            "id, target_delivery_date, status, notes, created_by, created_by_name, captured_at, created_at"
          )
          .order("target_delivery_date", { ascending: true })
          .order("created_at", { ascending: false })
          .limit(150),
        supabase
          .from("warehouse_requisition_items")
          .select(
            "id, requisition_id, catalog_id, material_code, product_name, normalized_name, requested_qty, unit, is_new_product, requested_by, requested_by_name, status, created_at"
          )
          .order("created_at", { ascending: true })
          .limit(3000),
        supabase
          .from("app_settings")
          .select("value")
          .eq("key", "warehouse_watch_rules")
          .maybeSingle(),
      ]);

      if (catRes.error) throw catRes.error;
      if (reqRes.error) throw reqRes.error;
      if (itemsRes.error) throw itemsRes.error;

      setCatalog((catRes.data ?? []) as PlannerCatalogInput[]);
      setRequisitions(
        ((reqRes.data ?? []) as Array<Partial<RequisitionRecord>>).map((r) => ({
          id: String(r.id ?? ""),
          target_delivery_date: String(r.target_delivery_date ?? ""),
          status: r.status === "CAPTURADA" ? "CAPTURADA" : "ABIERTA",
          notes: typeof r.notes === "string" ? r.notes : "",
          created_by: r.created_by ?? null,
          created_by_name: r.created_by_name ?? null,
          captured_at: r.captured_at ?? null,
          created_at: String(r.created_at ?? ""),
        }))
      );
      setReqItems((itemsRes.data ?? []) as RequisitionItemRecord[]);

      const localWatch = readLocalWatchRules();
      if (!watchRes.error && watchRes.data?.value) {
        const remote = parseWatchConfig(watchRes.data.value);
        setWatchConfig({
          rules: { ...localWatch.rules, ...remote.rules },
          snoozedUntil: { ...localWatch.snoozedUntil, ...remote.snoozedUntil },
        });
      } else {
        setWatchConfig(localWatch);
      }

      setError("");
    } catch (err) {
      setError(
        err && typeof err === "object" && "message" in err && typeof err.message === "string"
          ? err.message
          : "No se pudieron cargar los datos para programar el pedido."
      );
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return loadData();
    });

    const channel = supabase
      .channel("warehouse-order-planner-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_catalog" },
        () => {
          if (active) void loadData();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_requisitions" },
        () => {
          if (active) void loadData();
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_requisition_items" },
        () => {
          if (active) void loadData();
        }
      )
      .subscribe();

    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [loadData, supabase]);

  // Solicitud activa o capturada correspondiente a targetDate
  const activeReqForDate = useMemo(() => {
    const openMatch = requisitions.find(
      (r) => r.target_delivery_date === targetDate && r.status === "ABIERTA"
    );
    if (openMatch) return openMatch;
    return (
      requisitions.find((r) => r.target_delivery_date === targetDate) ?? null
    );
  }, [requisitions, targetDate]);

  const activeReqItems = useMemo(() => {
    if (!activeReqForDate) return [];
    return reqItems.filter(
      (it) => it.requisition_id === activeReqForDate.id && it.status !== "DESCARTADO"
    );
  }, [activeReqForDate, reqItems]);

  const plan = useMemo(
    () =>
      buildWarehouseOrderPlan({
        targetDate,
        today,
        orders,
        orderItems,
        requisitions,
        requisitionItems: reqItems,
        catalog,
        inTransitEntries,
        watchConfig,
        activeOrderItems: activeReqItems,
        includeLongDormant,
      }),
    [
      activeReqItems,
      catalog,
      inTransitEntries,
      includeLongDormant,
      orderItems,
      orders,
      reqItems,
      requisitions,
      targetDate,
      today,
      watchConfig,
    ]
  );

  // Calcular precio estimado de los renglones ya programados
  const resolveUnitPriceForPlannedItem = useCallback(
    (productName: string, materialCode: string | null): number | null => {
      const code = (materialCode ?? "").trim().toUpperCase();
      if (code.length >= 3 && plan.priceByKey[`sap_${code}`]) {
        return plan.priceByKey[`sap_${code}`];
      }
      const norm = normalizePlannerProductName(productName);
      if (norm && plan.priceByKey[norm]) {
        return plan.priceByKey[norm];
      }
      const match = [...plan.habitualForDay, ...plan.possiblyNeeded].find(
        (s) =>
          (code && s.materialCode?.toUpperCase() === code) ||
          normalizePlannerProductName(s.productName) === norm
      );
      return match?.latestUnitPrice ?? null;
    },
    [plan]
  );

  const plannedEstimatedTotal = useMemo(() => {
    let sum = 0;
    for (const it of activeReqItems) {
      const unitPrice = resolveUnitPriceForPlannedItem(
        it.product_name,
        it.material_code
      );
      if (unitPrice !== null && Number(it.requested_qty) > 0) {
        sum += Number(it.requested_qty) * unitPrice;
      }
    }
    return Math.round(sum * 100) / 100;
  }, [activeReqItems, resolveUnitPriceForPlannedItem]);

  const visibleSuggestions = useMemo(() => {
    const base =
      suggestionTab === "habituales"
        ? plan.habitualForDay
        : plan.possiblyNeeded.filter((item) => {
            if (neededFilter === "urgentes") {
              return (
                item.category === "recent_stockout" ||
                item.category === "watch_due" ||
                item.category === "cadence_overdue"
              );
            }
            if (neededFilter === "inactivos") {
              return item.category === "dormant_catalog";
            }
            return true;
          });

    const q = normalizePlannerProductName(searchQuery);
    if (!q) return base;
    return base.filter((item) => {
      const hay = normalizePlannerProductName(
        `${item.productName} ${item.materialCode ?? ""} ${item.segment ?? ""}`
      );
      return hay.includes(q);
    });
  }, [neededFilter, plan, searchQuery, suggestionTab]);

  const extraCatalogMatches = useMemo(() => {
    const q = normalizePlannerProductName(searchQuery);
    if (q.length < 2) return [];
    const shownNames = new Set(
      visibleSuggestions.map((s) => normalizePlannerProductName(s.productName))
    );
    return catalog
      .filter((c) => {
        const norm = normalizePlannerProductName(c.product_name);
        if (shownNames.has(norm)) return false;
        const code = (c.material_code ?? "").toLowerCase();
        return norm.includes(q) || code.includes(q);
      })
      .slice(0, 8);
  }, [catalog, searchQuery, visibleSuggestions]);

  const selectedList = useMemo(() => {
    const allByKey = new Map<string, PlannerSuggestionItem>();
    for (const item of plan.habitualForDay) allByKey.set(item.key, item);
    for (const item of plan.possiblyNeeded) {
      if (!allByKey.has(item.key)) allByKey.set(item.key, item);
    }
    const picked: PlannerSuggestionItem[] = [];
    for (const [k, checked] of Object.entries(selectedKeys)) {
      if (!checked) continue;
      const found = allByKey.get(k);
      if (found && !found.alreadyInOrder) picked.push(found);
    }
    return picked;
  }, [plan, selectedKeys]);

  const openDatesWithRequisitions = useMemo(
    () =>
      requisitions
        .filter((r) => r.status === "ABIERTA" && r.target_delivery_date >= today)
        .slice(0, 6),
    [requisitions, today]
  );

  async function ensureOpenRequisition(dateIso: string): Promise<string> {
    const existingOpen = requisitions.find(
      (r) => r.target_delivery_date === dateIso && r.status === "ABIERTA"
    );
    if (existingOpen) return existingOpen.id;

    const { data, error: insErr } = await supabase
      .from("warehouse_requisitions")
      .insert({
        target_delivery_date: dateIso,
        status: "ABIERTA",
        notes: (notesDraft ?? "").trim(),
        created_by: userId,
        created_by_name: userName || "Cocina",
      })
      .select("id")
      .single();

    if (insErr) throw insErr;
    return String(data.id);
  }

  function readEffectiveDraftQty(item: PlannerSuggestionItem): number {
    const raw = draftQtyByKey[item.key];
    if (raw !== undefined && raw.trim() !== "") {
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed * 100) / 100;
      }
    }
    return item.suggestedQty > 0 ? item.suggestedQty : 1;
  }

  function readEffectiveDraftUnit(item: PlannerSuggestionItem): string {
    const raw = draftUnitByKey[item.key];
    if (raw !== undefined) return raw.trim().toUpperCase();
    return (item.unit ?? "").trim().toUpperCase();
  }

  async function addSuggestionItems(itemsToAdd: PlannerSuggestionItem[]) {
    if (!canEdit || itemsToAdd.length === 0) return;
    setBusy(true);
    setError("");
    setNotice("");

    try {
      const reqId = await ensureOpenRequisition(targetDate);

      // Evitar duplicados si algún producto ya está en activeReqItems
      const existingByNorm = new Map(
        activeReqItems.map((it) => [
          normalizePlannerProductName(it.product_name),
          it,
        ])
      );
      const existingByCode = new Map(
        activeReqItems
          .filter((it) => Boolean(it.material_code?.trim()))
          .map((it) => [it.material_code!.trim().toUpperCase(), it])
      );

      const inserts: Array<Record<string, unknown>> = [];
      const updates: Array<{ id: string; requested_qty: number; unit: string }> = [];

      for (const sug of itemsToAdd) {
        const qty = readEffectiveDraftQty(sug);
        const unit = readEffectiveDraftUnit(sug);
        const codeUpper = (sug.materialCode ?? "").trim().toUpperCase();
        const norm = normalizePlannerProductName(sug.productName);

        const matchExisting =
          (codeUpper ? existingByCode.get(codeUpper) : undefined) ??
          existingByNorm.get(norm);

        if (matchExisting) {
          updates.push({
            id: matchExisting.id,
            requested_qty:
              Math.round((Number(matchExisting.requested_qty) + qty) * 100) / 100,
            unit: unit || matchExisting.unit,
          });
        } else {
          const matchedCatalog =
            (sug.catalogId
              ? catalog.find((c) => c.id === sug.catalogId)
              : null) ??
            catalog.find(
              (c) =>
                c.normalized_name === normalizeCatalogExactName(sug.productName)
            ) ??
            null;

          inserts.push({
            requisition_id: reqId,
            catalog_id: matchedCatalog?.id ?? null,
            material_code: codeUpper || matchedCatalog?.material_code || null,
            product_name: matchedCatalog?.product_name ?? sug.productName,
            requested_qty: qty,
            unit: unit || (matchedCatalog?.unit ?? "").toUpperCase(),
            is_new_product: !matchedCatalog,
            requested_by: userId,
            requested_by_name: userName || "Cocina",
            status: "PENDIENTE",
          });
        }
      }

      if (inserts.length > 0) {
        const { error: insErr } = await supabase
          .from("warehouse_requisition_items")
          .insert(inserts);
        if (insErr) throw insErr;
      }

      for (const upd of updates) {
        const { error: updErr } = await supabase
          .from("warehouse_requisition_items")
          .update({ requested_qty: upd.requested_qty, unit: upd.unit })
          .eq("id", upd.id);
        if (updErr) throw updErr;
      }

      setSelectedKeys((prev) => {
        const next = { ...prev };
        for (const s of itemsToAdd) delete next[s.key];
        return next;
      });

      await loadData();
      setNotice(
        itemsToAdd.length === 1
          ? `${itemsToAdd[0].productName} agregado al pedido del ${formatShortSpanishDate(targetDate, today)}.`
          : `${itemsToAdd.length} productos agregados al pedido del ${formatShortSpanishDate(targetDate, today)}.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudieron agregar los productos al pedido programado."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleManualAdd(event: FormEvent) {
    event.preventDefault();
    if (!canEdit) return;
    const cleanName = manualName.trim();
    const qtyNum = Number(manualQty);
    if (!cleanName) {
      setError("Escribe el nombre del producto.");
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError("Indica una cantidad mayor a cero.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const reqId = await ensureOpenRequisition(targetDate);
      const exactNorm = normalizeCatalogExactName(cleanName);
      const matchedCat =
        catalog.find((c) => c.normalized_name === exactNorm) ?? null;

      const { error: insErr } = await supabase
        .from("warehouse_requisition_items")
        .insert({
          requisition_id: reqId,
          catalog_id: matchedCat?.id ?? null,
          material_code:
            (manualCode || matchedCat?.material_code || "").trim().toUpperCase() ||
            null,
          product_name: matchedCat?.product_name ?? cleanName,
          requested_qty: Math.round(qtyNum * 100) / 100,
          unit: (manualUnit || matchedCat?.unit || "").trim().toUpperCase(),
          is_new_product: !matchedCat,
          requested_by: userId,
          requested_by_name: userName || "Cocina",
          status: "PENDIENTE",
        });

      if (insErr) throw insErr;

      setManualName("");
      setManualQty("");
      setManualUnit("");
      setManualCode("");
      setShowManualForm(false);
      await loadData();
      setNotice(`Producto agregado al pedido del ${formatShortSpanishDate(targetDate, today)}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo agregar el producto.");
    } finally {
      setBusy(false);
    }
  }

  async function handleQuickAddFromCatalog(cat: PlannerCatalogInput) {
    const pseudo: PlannerSuggestionItem = {
      key: `cat_${cat.id}`,
      catalogId: cat.id,
      productName: cat.product_name,
      normalizedName: cat.normalized_name,
      materialCode: cat.material_code,
      segment: cat.segment,
      unit: cat.unit,
      suggestedQty: 1,
      latestUnitPrice: resolveUnitPriceForPlannedItem(
        cat.product_name,
        cat.material_code
      ),
      estimatedLineTotal: null,
      timesOrdered: cat.times_ordered,
      weekdayHits: 0,
      totalWeekdayOrders: plan.totalWeekdayOrders,
      typicalIntervalDays: null,
      lastOrderedDate: cat.last_ordered_at?.slice(0, 10) ?? null,
      daysUntilTarget: null,
      category: "dormant_catalog",
      badgeLabel: "Catálogo",
      reasonText: "Agregado desde búsqueda de catálogo",
      priorityTone: "neutral",
      alreadyInOrder: false,
      existingOrderQty: null,
      inTransitSummary: null,
      recentIssue: null,
    };
    await addSuggestionItems([pseudo]);
  }

  async function togglePlannedItemCaptured(item: RequisitionItemRecord) {
    if (!canEdit) return;
    const nextStatus = item.status === "CAPTURADO" ? "PENDIENTE" : "CAPTURADO";
    setBusy(true);
    setError("");
    try {
      const { error: updErr } = await supabase
        .from("warehouse_requisition_items")
        .update({ status: nextStatus })
        .eq("id", item.id);
      if (updErr) throw updErr;
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el renglón.");
    } finally {
      setBusy(false);
    }
  }

  async function savePlannedItemEdit(item: RequisitionItemRecord) {
    const q = Number(editQty);
    if (!Number.isFinite(q) || q <= 0) {
      setError("La cantidad debe ser mayor a cero.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: updErr } = await supabase
        .from("warehouse_requisition_items")
        .update({
          requested_qty: Math.round(q * 100) / 100,
          unit: editUnit.trim().toUpperCase(),
          material_code: editCode.trim().toUpperCase() || null,
        })
        .eq("id", item.id);
      if (updErr) throw updErr;
      setEditingItemId(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el cambio.");
    } finally {
      setBusy(false);
    }
  }

  async function removePlannedItem(item: RequisitionItemRecord) {
    if (!canEdit) return;
    setBusy(true);
    setError("");
    try {
      const { error: delErr } = await supabase
        .from("warehouse_requisition_items")
        .delete()
        .eq("id", item.id);
      if (delErr) throw delErr;
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo quitar el producto.");
    } finally {
      setBusy(false);
    }
  }

  async function saveOrderNotes() {
    if (!canEdit) return;
    const textVal = (notesDraft ?? activeReqForDate?.notes ?? "").trim();
    setBusy(true);
    setError("");
    try {
      if (activeReqForDate) {
        const { error: updErr } = await supabase
          .from("warehouse_requisitions")
          .update({ notes: textVal })
          .eq("id", activeReqForDate.id);
        if (updErr) throw updErr;
      } else {
        await ensureOpenRequisition(targetDate);
      }
      setNotesDraft(null);
      await loadData();
      setNotice("Nota del pedido guardada.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar la nota.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleOrderCaptured() {
    if (!canEdit || !activeReqForDate) return;
    const nextStatus =
      activeReqForDate.status === "ABIERTA" ? "CAPTURADA" : "ABIERTA";
    setBusy(true);
    setError("");
    try {
      const { error: updErr } = await supabase
        .from("warehouse_requisitions")
        .update({
          status: nextStatus,
          captured_by: nextStatus === "CAPTURADA" ? userId : null,
          captured_at:
            nextStatus === "CAPTURADA" ? new Date().toISOString() : null,
        })
        .eq("id", activeReqForDate.id);
      if (updErr) throw updErr;
      await loadData();
      setNotice(
        nextStatus === "CAPTURADA"
          ? "Pedido marcado como capturado en SAP."
          : "Pedido reabierto para edición."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el estado.");
    } finally {
      setBusy(false);
    }
  }

  function selectAllAvailableVisible() {
    const selectable = visibleSuggestions.filter(
      (s) => !s.alreadyInOrder && !s.inTransitSummary
    );
    const allSelected =
      selectable.length > 0 && selectable.every((s) => Boolean(selectedKeys[s.key]));

    setSelectedKeys((prev) => {
      const next = { ...prev };
      if (allSelected) {
        for (const s of selectable) delete next[s.key];
      } else {
        for (const s of selectable) next[s.key] = true;
      }
      return next;
    });
  }

  async function handleCopyOrderList() {
    if (activeReqItems.length === 0) return;
    const header = `PEDIDO ALMACÉN LE CHIQUE · ENTREGA ${formatSafeDateEs(targetDate).toUpperCase()} (${targetDate})`;
    const lines = activeReqItems.map((it, idx) => {
      const code = it.material_code ? `[${it.material_code}] ` : "";
      const u = it.unit ? ` ${it.unit}` : "";
      return `${idx + 1}. ${code}${it.product_name} — ${it.requested_qty}${u}`;
    });
    const notesLine = activeReqForDate?.notes?.trim()
      ? `\nNotas: ${activeReqForDate.notes.trim()}`
      : "";
    const payload = [header, ...lines].join("\n") + notesLine;

    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      setNotice("No se pudo copiar automáticamente; usa Exportar CSV o Imprimir.");
    }
  }

  function handleExportCsv() {
    if (activeReqItems.length === 0) return;
    const rows: string[] = [];
    rows.push(
      [
        csvEscape("LE CHIQUE · PEDIDO PROGRAMADO DE ALMACÉN"),
        csvEscape(targetDate),
        csvEscape(plan.weekdayNameEs),
      ].join(",")
    );
    rows.push("");
    rows.push(
      [
        "CODIGO SAP",
        "PRODUCTO",
        "CANTIDAD",
        "UNIDAD",
        "ULTIMO PRECIO SAP ($)",
        "IMPORTE ESTIMADO ($)",
        "ESTADO",
        "SOLICITADO POR",
      ]
        .map(csvEscape)
        .join(",")
    );

    for (const it of activeReqItems) {
      const price = resolveUnitPriceForPlannedItem(
        it.product_name,
        it.material_code
      );
      const est =
        price !== null ? Math.round(Number(it.requested_qty) * price * 100) / 100 : null;
      rows.push(
        [
          it.material_code ?? "",
          it.product_name,
          it.requested_qty,
          it.unit,
          price ?? "",
          est ?? "",
          it.status,
          it.requested_by_name ?? "Cocina",
        ]
          .map(csvEscape)
          .join(",")
      );
    }

    const blob = new Blob(["\uFEFF" + rows.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `Pedido_Programado_LeChique_${targetDate}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const quickDatePresets = useMemo(
    () => [
      { label: "Hoy", iso: today },
      { label: "Mañana", iso: shiftPlannerIsoDate(today, 1) },
      { label: "Pasado mañana", iso: shiftPlannerIsoDate(today, 2) },
      { label: "+3 días", iso: shiftPlannerIsoDate(today, 3) },
      { label: "+4 días", iso: shiftPlannerIsoDate(today, 4) },
      { label: "+7 días", iso: shiftPlannerIsoDate(today, 7) },
    ],
    [today]
  );

  const urgentNeededCount = useMemo(
    () =>
      plan.possiblyNeeded.filter(
        (x) =>
          !x.alreadyInOrder &&
          (x.category === "recent_stockout" ||
            x.category === "watch_due" ||
            x.category === "cadence_overdue")
      ).length,
    [plan]
  );

  const effectiveNotesValue = notesDraft ?? activeReqForDate?.notes ?? "";

  if (loading) {
    return (
      <div className="card-studio p-6 text-center text-xs text-ink-2">
        Analizando historial de pedidos y catálogo para tus sugerencias...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Cabecera de selección de fecha objetivo + métricas del pedido */}
      <div className="card-studio p-4 space-y-3 print:hidden">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="label-mono font-semibold">
              Programador Inteligente por Fecha
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-ink">
                Pedido para {formatSafeDateEs(targetDate)}
              </h2>
              <span className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-ink-2">
                {plan.totalWeekdayOrders > 0
                  ? `${plan.totalWeekdayOrders} ${plan.totalWeekdayOrders === 1 ? "pedido previo" : "pedidos previos"} en ${plan.weekdayNameEs.toLowerCase()}`
                  : `Usando historial general (${orders.length} pedidos SAP)`}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="rounded-xl border border-line bg-surface-2 px-3 py-1.5 text-right">
              <span className="block font-mono text-[10px] uppercase tracking-wider text-muted">
                En este pedido
              </span>
              <span className="font-mono text-sm font-bold text-ink tabular-nums">
                {activeReqItems.length}{" "}
                {activeReqItems.length === 1 ? "producto" : "productos"}
              </span>
            </div>

            <div className="rounded-xl border border-line bg-surface-2 px-3 py-1.5 text-right">
              <span className="block font-mono text-[10px] uppercase tracking-wider text-muted">
                Importe est. SAP
              </span>
              <span className="font-mono text-sm font-bold text-ink tabular-nums">
                {plannedEstimatedTotal > 0
                  ? formatMoneyEs(plannedEstimatedTotal)
                  : "Sin costo ref."}
              </span>
            </div>

            <button
              type="button"
              onClick={() => void loadData()}
              title="Actualizar sugerencias"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface-2 text-ink-2 hover:text-ink cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Selector de fecha + atajos rápidos + pedidos ya abiertos */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="rounded-full border border-line bg-surface-2 px-2 py-0.5">
              <OpenTableDatePicker
                fecha={targetDate}
                onChange={(nextIso) => {
                  setTargetDate(nextIso);
                  setNotesDraft(null);
                  setSelectedKeys({});
                }}
                compact
              />
            </div>

            {quickDatePresets.map((preset) => {
              const active = targetDate === preset.iso;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setTargetDate(preset.iso);
                    setNotesDraft(null);
                    setSelectedKeys({});
                  }}
                  className={`transition-studio h-8 rounded-full border px-3 text-xs font-semibold cursor-pointer ${
                    active
                      ? "border-ink bg-ink text-white"
                      : "border-line bg-white text-ink-2 hover:bg-surface-2 hover:text-ink"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {openDatesWithRequisitions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                Abiertos:
              </span>
              {openDatesWithRequisitions.map((r) => {
                const count = reqItems.filter(
                  (i) => i.requisition_id === r.id && i.status !== "DESCARTADO"
                ).length;
                const active = r.target_delivery_date === targetDate;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setTargetDate(r.target_delivery_date);
                      setNotesDraft(null);
                    }}
                    className={`inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] font-semibold cursor-pointer ${
                      active
                        ? "border-emerald-700 bg-emerald-700 text-white"
                        : "border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                    }`}
                  >
                    <span>
                      {formatShortSpanishDate(r.target_delivery_date, today)}
                    </span>
                    <span className="font-mono text-[10px]">({count})</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900 print:hidden"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 print:hidden"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice("")}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Cuerpo principal: Izquierda Sugerencias Inteligentes | Derecha Pedido Programado */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* COLUMNA IZQUIERDA: SUGERENCIAS */}
        <div className="space-y-3 lg:col-span-7 print:hidden">
          <div className="card-studio p-3.5 space-y-3">
            {/* Switch entre las 2 bolsas de sugerencias */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-line bg-track p-1">
                <button
                  type="button"
                  onClick={() => setSuggestionTab("habituales")}
                  className={`transition-studio inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                    suggestionTab === "habituales"
                      ? "bg-ink text-white shadow-2xs"
                      : "text-ink-2 hover:text-ink"
                  }`}
                >
                  <span>Habituales de {plan.weekdayNameEs.toLowerCase()}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      suggestionTab === "habituales"
                        ? "bg-white/20 text-white"
                        : "bg-white text-ink-2"
                    }`}
                  >
                    {plan.habitualForDay.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSuggestionTab("posibles")}
                  className={`transition-studio inline-flex min-h-9 items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold cursor-pointer ${
                    suggestionTab === "posibles"
                      ? "bg-ink text-white shadow-2xs"
                      : "text-ink-2 hover:text-ink"
                  }`}
                >
                  <span>No pedidos / Posibles necesarios</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      urgentNeededCount > 0 && suggestionTab !== "posibles"
                        ? "bg-accent-bright text-white font-bold"
                        : suggestionTab === "posibles"
                          ? "bg-white/20 text-white"
                          : "bg-white text-ink-2"
                    }`}
                  >
                    {plan.possiblyNeeded.length}
                  </span>
                </button>
              </div>

              {canEdit && (
                <button
                  type="button"
                  onClick={() => setShowManualForm((v) => !v)}
                  className="inline-flex h-8 items-center gap-1 rounded-full border border-line bg-surface-2 px-3 text-xs font-semibold text-ink hover:bg-track cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{showManualForm ? "Cerrar alta" : "Otro producto"}</span>
                </button>
              )}
            </div>

            {/* Explicación contextual + sub-filtros en pestaña de posibles necesarios */}
            {suggestionTab === "habituales" ? (
              <p className="text-xs text-ink-2">
                Productos que sueles pedir para{" "}
                <strong className="text-ink">
                  {plan.weekdayNameEs.toLowerCase()}
                </strong>{" "}
                y básicos de cada ciclo, con su cantidad habitual precargada.
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      { id: "todos", label: "Todos" },
                      {
                        id: "urgentes",
                        label: `Faltantes o ciclo vencido (${urgentNeededCount})`,
                      },
                      { id: "inactivos", label: "Llevan días sin pedirse" },
                    ] as const
                  ).map((pill) => (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setNeededFilter(pill.id)}
                      className={`h-7 rounded-full border px-2.5 text-[11px] font-semibold cursor-pointer ${
                        neededFilter === pill.id
                          ? "border-ink bg-ink text-white"
                          : "border-line bg-surface-2 text-ink-2 hover:text-ink"
                      }`}
                    >
                      {pill.label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1.5 text-[11px] text-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeLongDormant}
                    onChange={(e) => setIncludeLongDormant(e.target.checked)}
                    className="rounded border-line"
                  />
                  <span>Incluir +60 días</span>
                </label>
              </div>
            )}

            {/* Formulario desplegable para agregar cualquier producto extra */}
            {canEdit && showManualForm && (
              <form
                onSubmit={handleManualAdd}
                className="rounded-xl border border-line bg-surface-2 p-3 space-y-2"
              >
                <p className="label-mono font-semibold">
                  Agregar producto manual al pedido del{" "}
                  {formatShortSpanishDate(targetDate, today)}
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                  <input
                    type="text"
                    list="planner-catalog-datalist"
                    required
                    value={manualName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setManualName(val);
                      const exact = catalog.find(
                        (c) =>
                          c.normalized_name === normalizeCatalogExactName(val)
                      );
                      if (exact) {
                        if (!manualUnit && exact.unit) setManualUnit(exact.unit);
                        if (!manualCode && exact.material_code) {
                          setManualCode(exact.material_code);
                        }
                      }
                    }}
                    placeholder="Nombre del producto *"
                    className="h-9 rounded-xl border border-line bg-white px-3 text-xs text-ink sm:col-span-5 focus:border-ink focus:outline-none"
                  />
                  <datalist id="planner-catalog-datalist">
                    {catalog.slice(0, 150).map((c) => (
                      <option key={c.id} value={c.product_name} />
                    ))}
                  </datalist>
                  <input
                    type="number"
                    step="any"
                    min="0.01"
                    required
                    value={manualQty}
                    onChange={(e) => setManualQty(e.target.value)}
                    placeholder="Cant. *"
                    className="h-9 rounded-xl border border-line bg-white px-2.5 text-xs text-ink sm:col-span-2 focus:border-ink focus:outline-none"
                  />
                  <input
                    type="text"
                    value={manualUnit}
                    onChange={(e) => setManualUnit(e.target.value)}
                    placeholder="UM (KG, PZ)"
                    className="h-9 rounded-xl border border-line bg-white px-2.5 text-xs uppercase text-ink sm:col-span-2 focus:border-ink focus:outline-none"
                  />
                  <input
                    type="text"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="Código SAP"
                    className="h-9 rounded-xl border border-line bg-white px-2.5 text-xs uppercase text-ink sm:col-span-3 focus:border-ink focus:outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-ink px-4 text-xs font-semibold text-white hover:bg-[#27272A] disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Sumar al pedido</span>
                  </button>
                </div>
              </form>
            )}

            {/* Barra de búsqueda + acciones en lote */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrar sugeridos o buscar en catálogo SAP..."
                  className="h-9 w-full rounded-full border border-line bg-surface-2 pl-8 pr-8 text-xs text-ink placeholder:text-muted focus:border-ink focus:bg-white focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {canEdit && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={selectAllAvailableVisible}
                    className="h-8 rounded-full border border-line bg-white px-3 text-xs font-medium text-ink-2 hover:bg-surface-2 hover:text-ink cursor-pointer"
                  >
                    Seleccionar disponibles
                  </button>

                  {selectedList.length > 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void addSuggestionItems(selectedList)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-accent-bright px-3.5 text-xs font-semibold text-white hover:bg-[#BE123C] disabled:opacity-50 cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Agregar seleccionados ({selectedList.length})</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Lista de sugerencias */}
            {visibleSuggestions.length === 0 ? (
              <div className="rounded-xl border border-line bg-surface-2 p-6 text-center space-y-1.5">
                <Package className="mx-auto h-5 w-5 text-muted" />
                <p className="text-xs font-semibold text-ink">
                  {searchQuery
                    ? "No hay sugerencias que coincidan con esa búsqueda."
                    : suggestionTab === "habituales"
                      ? "Aún no hay suficientes pedidos históricos para sugerir habituales."
                      : "Todo al día: no se detectan faltantes ni ciclos vencidos para esta fecha."}
                </p>
                <p className="text-[11px] text-ink-2">
                  Puedes usar el botón Otro producto o buscar cualquier insumo del catálogo arriba.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-line rounded-xl border border-line bg-white overflow-hidden">
                {visibleSuggestions.map((item) => {
                  const checked = Boolean(selectedKeys[item.key]);
                  const qtyInputVal =
                    draftQtyByKey[item.key] ?? String(item.suggestedQty);
                  const unitInputVal =
                    draftUnitByKey[item.key] ?? item.unit;

                  const badgeClass =
                    item.priorityTone === "rose"
                      ? "chip-allergy"
                      : item.priorityTone === "amber"
                        ? "chip-prep"
                        : item.priorityTone === "emerald"
                          ? "chip-ready"
                          : "border border-line bg-surface-2 text-ink-2";

                  return (
                    <div
                      key={item.key}
                      className={`p-3 transition-colors ${
                        item.alreadyInOrder
                          ? "bg-emerald-50/35"
                          : checked
                            ? "bg-surface-2"
                            : "bg-white hover:bg-surface-2/60"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2.5">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {canEdit && !item.alreadyInOrder && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedKeys((prev) => ({
                                  ...prev,
                                  [item.key]: e.target.checked,
                                }))
                              }
                              aria-label={`Seleccionar ${item.productName}`}
                              className="mt-1 h-4 w-4 rounded border-line cursor-pointer"
                            />
                          )}

                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.materialCode && (
                                <span className="rounded bg-track px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                                  {item.materialCode}
                                </span>
                              )}
                              <span className="text-xs font-bold text-ink">
                                {item.productName}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold ${badgeClass}`}
                              >
                                {item.badgeLabel}
                              </span>
                            </div>

                            <p className="text-[11px] text-ink-2 leading-snug">
                              {item.reasonText}
                              {item.latestUnitPrice !== null && (
                                <span className="ml-1.5 font-mono text-[10px] text-muted">
                                  · Últ. costo {formatMoneyEs(item.latestUnitPrice)}
                                </span>
                              )}
                            </p>

                            {item.inTransitSummary && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                <Truck className="h-3 w-3 shrink-0" />
                                <span>En camino: {item.inTransitSummary}</span>
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Controles de cantidad y agregar */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.alreadyInOrder ? (
                            <span className="inline-flex h-8 items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-3 text-xs font-semibold text-emerald-950">
                              <Check className="h-3.5 w-3.5" />
                              <span>
                                En pedido ({item.existingOrderQty} {item.unit})
                              </span>
                            </span>
                          ) : canEdit ? (
                            <>
                              <input
                                type="number"
                                step="any"
                                min="0.01"
                                inputMode="decimal"
                                aria-label={`Cantidad para ${item.productName}`}
                                value={qtyInputVal}
                                onChange={(e) =>
                                  setDraftQtyByKey((prev) => ({
                                    ...prev,
                                    [item.key]: e.target.value,
                                  }))
                                }
                                className="h-8 w-16 rounded-lg border border-line bg-surface-2 px-2 text-right font-mono text-xs font-semibold text-ink focus:border-ink focus:bg-white focus:outline-none"
                              />
                              <input
                                type="text"
                                aria-label={`Unidad para ${item.productName}`}
                                value={unitInputVal}
                                placeholder="UM"
                                onChange={(e) =>
                                  setDraftUnitByKey((prev) => ({
                                    ...prev,
                                    [item.key]: e.target.value,
                                  }))
                                }
                                className="h-8 w-14 rounded-lg border border-line bg-surface-2 px-1.5 text-center font-mono text-[11px] uppercase text-ink-2 focus:border-ink focus:bg-white focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void addSuggestionItems([item])}
                                className="inline-flex h-8 items-center gap-1 rounded-full bg-ink px-3 text-xs font-semibold text-white hover:bg-[#27272A] disabled:opacity-50 cursor-pointer"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>Pedir</span>
                              </button>
                            </>
                          ) : (
                            <span className="font-mono text-xs text-ink-2 tabular-nums">
                              Sug: {item.suggestedQty} {item.unit}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Coincidencias adicionales del catálogo general al buscar */}
            {canEdit && extraCatalogMatches.length > 0 && (
              <div className="rounded-xl border border-line bg-surface-2 p-3 space-y-2">
                <p className="label-mono font-semibold">
                  Más coincidencias en Catálogo SAP ({extraCatalogMatches.length})
                </p>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {extraCatalogMatches.map((cat) => (
                    <div
                      key={cat.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">
                          {cat.product_name}
                        </p>
                        <p className="font-mono text-[10px] text-muted">
                          {[cat.material_code, cat.unit]
                            .filter(Boolean)
                            .join(" · ") || "Sin código"}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleQuickAddFromCatalog(cat)}
                        className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 text-[11px] font-semibold text-ink hover:bg-track cursor-pointer"
                      >
                        <Plus className="h-3 w-3" />
                        <span>Agregar</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* COLUMNA DERECHA: PEDIDO PROGRAMADO CONSOLIDADO */}
        <div className="lg:col-span-5 lg:sticky lg:top-4 space-y-3">
          <article className="card-studio overflow-hidden">
            <div className="border-b border-line bg-surface-2 px-4 py-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="label-mono font-semibold">Pedido Programado</p>
                  <h3 className="text-sm font-bold text-ink">
                    {formatSafeDateEs(targetDate)}{" "}
                    <span className="font-mono text-xs font-normal text-muted">
                      ({targetDate})
                    </span>
                  </h3>
                </div>

                {activeReqForDate && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                      activeReqForDate.status === "CAPTURADA"
                        ? "chip-ready"
                        : "chip-prep"
                    }`}
                  >
                    {activeReqForDate.status === "CAPTURADA"
                      ? "Capturado en SAP"
                      : "Abierto"}
                  </span>
                )}
              </div>

              {/* Acciones de exportación y cierre */}
              {activeReqItems.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 print:hidden">
                  <button
                    type="button"
                    onClick={() => void handleCopyOrderList()}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-line bg-white px-3 text-[11px] font-semibold text-ink hover:bg-track cursor-pointer"
                  >
                    <Check className="h-3 w-3 text-emerald-700" />
                    <span>{copied ? "¡Lista copiada!" : "Copiar lista"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-line bg-white px-3 text-[11px] font-semibold text-ink hover:bg-track cursor-pointer"
                  >
                    <FileSpreadsheet className="h-3 w-3 text-emerald-700" />
                    <span>CSV</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-line bg-white px-3 text-[11px] font-semibold text-ink hover:bg-track cursor-pointer"
                  >
                    <Printer className="h-3 w-3" />
                    <span>Imprimir</span>
                  </button>

                  {canEdit && activeReqForDate && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleOrderCaptured()}
                      className={`ml-auto inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-semibold cursor-pointer ${
                        activeReqForDate.status === "ABIERTA"
                          ? "bg-emerald-700 text-white hover:bg-emerald-800"
                          : "border border-line bg-white text-ink-2 hover:text-ink"
                      }`}
                    >
                      <Check className="h-3 w-3" />
                      <span>
                        {activeReqForDate.status === "ABIERTA"
                          ? "Marcar capturado"
                          : "Reabrir"}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {activeReqItems.length === 0 ? (
              <div className="p-6 text-center space-y-1.5">
                <p className="text-xs font-semibold text-ink">
                  Aún no hay productos programados para el{" "}
                  {formatShortSpanishDate(targetDate, today)}.
                </p>
                <p className="text-[11px] text-ink-2">
                  Selecciona insumos de la izquierda (habituales del{" "}
                  {plan.weekdayNameEs.toLowerCase()} o posibles necesarios) para
                  armar tu pedido en segundos.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-line max-h-[540px] overflow-y-auto print:max-h-none">
                {activeReqItems.map((it) => {
                  const isCaptured = it.status === "CAPTURADO";
                  const isEditing = editingItemId === it.id;
                  const unitPrice = resolveUnitPriceForPlannedItem(
                    it.product_name,
                    it.material_code
                  );
                  const lineEst =
                    unitPrice !== null
                      ? Math.round(Number(it.requested_qty) * unitPrice * 100) / 100
                      : null;

                  return (
                    <div
                      key={it.id}
                      className={`px-4 py-2.5 ${
                        isCaptured ? "bg-surface-2/80" : "bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {it.material_code && (
                              <span className="rounded bg-track px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink">
                                {it.material_code}
                              </span>
                            )}
                            <span
                              className={`text-xs font-semibold ${
                                isCaptured
                                  ? "line-through text-muted"
                                  : "text-ink"
                              }`}
                            >
                              {it.product_name}
                            </span>
                          </div>
                          <p className="mt-0.5 font-mono text-[10px] text-muted">
                            {lineEst !== null
                              ? `Est. ${formatMoneyEs(lineEst)}`
                              : "Sin costo previo"}
                            {it.requested_by_name
                              ? ` · ${it.requested_by_name}`
                              : ""}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <span className="rounded-lg bg-surface-2 border border-line px-2 py-1 font-mono text-xs font-bold text-ink tabular-nums">
                            {it.requested_qty} {it.unit}
                          </span>

                          {canEdit && (
                            <div className="inline-flex items-center gap-1 print:hidden">
                              <button
                                type="button"
                                disabled={busy}
                                title={
                                  isCaptured
                                    ? "Desmarcar capturado"
                                    : "Marcar capturado en SAP"
                                }
                                onClick={() => void togglePlannedItemCaptured(it)}
                                className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border cursor-pointer ${
                                  isCaptured
                                    ? "border-emerald-600 bg-emerald-600 text-white"
                                    : "border-line bg-white text-ink-2 hover:border-emerald-600 hover:text-emerald-700"
                                }`}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                title="Editar cantidad o código SAP"
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingItemId(null);
                                    return;
                                  }
                                  setEditingItemId(it.id);
                                  setEditQty(String(it.requested_qty));
                                  setEditUnit(it.unit || "");
                                  setEditCode(it.material_code || "");
                                }}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-white text-ink-2 hover:text-ink cursor-pointer"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                title="Quitar del pedido"
                                onClick={() => void removePlannedItem(it)}
                                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-white text-muted hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {canEdit && isEditing && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-surface-2 p-2 print:hidden">
                          <input
                            type="text"
                            placeholder="Código SAP"
                            value={editCode}
                            onChange={(e) => setEditCode(e.target.value)}
                            className="h-7 w-28 rounded-lg border border-line bg-white px-2 font-mono text-xs uppercase text-ink"
                          />
                          <input
                            type="number"
                            step="any"
                            min="0.01"
                            value={editQty}
                            onChange={(e) => setEditQty(e.target.value)}
                            className="h-7 w-20 rounded-lg border border-line bg-white px-2 font-mono text-xs text-ink"
                          />
                          <input
                            type="text"
                            placeholder="UM"
                            value={editUnit}
                            onChange={(e) => setEditUnit(e.target.value)}
                            className="h-7 w-16 rounded-lg border border-line bg-white px-2 font-mono text-xs uppercase text-ink"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void savePlannedItemEdit(it)}
                            className="h-7 rounded-lg bg-ink px-2.5 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingItemId(null)}
                            className="h-7 rounded-lg border border-line bg-white px-2 text-[11px] text-ink-2 cursor-pointer"
                          >
                            Cancelar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Pie del pedido: notas y total estimado */}
            <div className="border-t border-line bg-surface-2 px-4 py-3 space-y-2.5">
              {plannedEstimatedTotal > 0 && (
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink-2">
                    Total estimado (según últimos precios SAP)
                  </span>
                  <span className="font-mono font-bold text-ink tabular-nums">
                    {formatMoneyEs(plannedEstimatedTotal)}
                  </span>
                </div>
              )}

              {canEdit ? (
                <div className="flex items-center gap-1.5 print:hidden">
                  <input
                    type="text"
                    value={effectiveNotesValue}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Nota para este pedido programado (ej. evento sábado, banquete...)"
                    className="h-8 flex-1 rounded-xl border border-line bg-white px-2.5 text-xs text-ink placeholder:text-muted focus:border-ink focus:outline-none"
                  />
                  {notesDraft !== null &&
                    notesDraft !== (activeReqForDate?.notes ?? "") && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void saveOrderNotes()}
                        className="h-8 rounded-xl bg-ink px-3 text-xs font-semibold text-white cursor-pointer"
                      >
                        Guardar nota
                      </button>
                    )}
                </div>
              ) : (
                effectiveNotesValue && (
                  <p className="text-xs italic text-ink-2">
                    Nota: {effectiveNotesValue}
                  </p>
                )
              )}
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}
