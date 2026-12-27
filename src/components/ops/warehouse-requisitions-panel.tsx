"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
    AlertTriangle,
    Check,
    ChevronDown,
    ChevronUp,
    Pencil,
    Plus,
    Search,
    Trash2,
    Truck,
    X,
} from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { formatShortSpanishDate } from "@/lib/warehouseUiHelpers";

export type InTransitEntry = {
    itemId: string;
    orderId: string;
    deliveryDate: string | null;
    productName: string;
    materialCode: string | null;
    requestedQty: number | null;
    receivedQty: string | null;
    unit: string;
    status: "PENDIENTE" | "PARCIAL";
};

type CatalogItem = {
    id: string;
    normalized_name: string;
    product_name: string;
    material_code: string | null;
    unit: string;
    segment: string | null;
    times_ordered: number;
    last_ordered_at: string;
};

type Requisition = {
    id: string;
    target_delivery_date: string;
    status: "ABIERTA" | "CAPTURADA";
    notes: string;
    created_by: string | null;
    created_by_name: string | null;
    captured_at: string | null;
    created_at: string;
};

type RequisitionItem = {
    id: string;
    requisition_id: string;
    catalog_id: string | null;
    material_code: string | null;
    product_name: string;
    normalized_name: string;
    requested_qty: number;
    unit: string;
    is_new_product: boolean;
    requested_by: string | null;
    requested_by_name: string | null;
    status: "PENDIENTE" | "CAPTURADO" | "DESCARTADO";
    created_at: string;
};

function normalizeName(raw: string): string {
    return raw
        .trim()
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ");
}

function addDaysIso(isoDate: string, days: number): string {
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
    return dt.toISOString().slice(0, 10);
}

const inputClass =
    "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-900 focus:border-slate-400 focus:outline-none";

export function WarehouseRequisitionsPanel({
    mode,
    today,
    canEdit,
    isAdmin,
    inTransitEntries,
}: {
    mode: "solicitudes" | "catalogo";
    today: string;
    canEdit: boolean;
    isAdmin: boolean;
    inTransitEntries: InTransitEntry[];
}) {
    const supabase = useMemo(() => getSupabaseClient(), []);

    const [userId, setUserId] = useState<string | null>(null);
    const [userName, setUserName] = useState<string>("");

    const [catalog, setCatalog] = useState<CatalogItem[]>([]);
    const [requisitions, setRequisitions] = useState<Requisition[]>([]);
    const [reqItems, setReqItems] = useState<RequisitionItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    // Estado de vista Solicitudes
    const [showCaptured, setShowCaptured] = useState(false);
    const [selectedReqId, setSelectedReqId] = useState<string>("");
    const [newReqDate, setNewReqDate] = useState(() => addDaysIso(today, 1));
    const [showTransitList, setShowTransitList] = useState(false);

    // Formulario rápido móvil para pedir producto
    const [productQuery, setProductQuery] = useState("");
    const [selectedCatalog, setSelectedCatalog] = useState<CatalogItem | null>(null);
    const [reqQty, setReqQty] = useState("");
    const [reqUnit, setReqUnit] = useState("");
    const [reqCode, setReqCode] = useState("");
    const [showSuggestions, setShowSuggestions] = useState(false);

    // Edición rápida de código/unidad/cantidad en un renglón de solicitud (Admin/Sous Chef)
    const [editingReqItemId, setEditingReqItemId] = useState<string | null>(null);
    const [editReqCode, setEditReqCode] = useState("");
    const [editReqUnit, setEditReqUnit] = useState("");
    const [editReqQty, setEditReqQty] = useState("");

    // Estado de vista Catálogo
    const [catalogSearch, setCatalogSearch] = useState("");
    const [newCatName, setNewCatName] = useState("");
    const [newCatCode, setNewCatCode] = useState("");
    const [newCatUnit, setNewCatUnit] = useState("");
    const [editingCatId, setEditingCatId] = useState<string | null>(null);
    const [editCatName, setEditCatName] = useState("");
    const [editCatCode, setEditCatCode] = useState("");
    const [editCatUnit, setEditCatUnit] = useState("");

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
            const label =
                (prof && typeof prof.full_name === "string" && prof.full_name.trim()) ||
                user.email?.split("@")[0] ||
                "Cocina";
            setUserName(label);
        })();
        return () => {
            active = false;
        };
    }, [supabase]);

    const loadData = useCallback(async () => {
        try {
            const [catRes, reqRes, itemsRes] = await Promise.all([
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
                    .limit(100),
                supabase
                    .from("warehouse_requisition_items")
                    .select(
                        "id, requisition_id, catalog_id, material_code, product_name, normalized_name, requested_qty, unit, is_new_product, requested_by, requested_by_name, status, created_at"
                    )
                    .order("created_at", { ascending: true })
                    .limit(2000),
            ]);

            if (catRes.error) throw catRes.error;
            if (reqRes.error) throw reqRes.error;
            if (itemsRes.error) throw itemsRes.error;

            setCatalog((catRes.data ?? []) as CatalogItem[]);
            setRequisitions((reqRes.data ?? []) as Requisition[]);
            setReqItems((itemsRes.data ?? []) as RequisitionItem[]);
            setError("");
        } catch (err) {
            setError(
                err && typeof err === "object" && "message" in err && typeof err.message === "string"
                    ? err.message
                    : "No se pudieron cargar las solicitudes y el catálogo."
            );
        } finally {
            setLoading(false);
        }
    }, [supabase]);

    useEffect(() => {
        let active = true;
        const initTimer = window.setTimeout(() => { if (active) void loadData(); }, 0);

        const channel = supabase
            .channel("warehouse-requisitions-realtime")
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
            window.clearTimeout(initTimer);
            void supabase.removeChannel(channel);
        };
    }, [loadData, supabase]);

    // Índice rápido de productos en tránsito (pendientes o parciales en pedidos activos)
    const findInTransit = useCallback(
        (productName: string, materialCode?: string | null): InTransitEntry[] => {
            const normName = normalizeName(productName);
            const normCode = materialCode ? materialCode.trim().toLowerCase() : "";
            if (!normName && !normCode) return [];

            return inTransitEntries.filter((entry) => {
                if (normCode && entry.materialCode && entry.materialCode.trim().toLowerCase() === normCode) {
                    return true;
                }
                if (normName && normalizeName(entry.productName) === normName) {
                    return true;
                }
                return false;
            });
        },
        [inTransitEntries]
    );

    const visibleRequisitions = useMemo(
        () =>
            requisitions.filter((r) =>
                showCaptured ? r.status === "CAPTURADA" : r.status === "ABIERTA"
            ),
        [requisitions, showCaptured]
    );

    const activeReq = useMemo(() => {
        if (visibleRequisitions.length === 0) return null;
        return (
            visibleRequisitions.find((r) => r.id === selectedReqId) ??
            visibleRequisitions[0]
        );
    }, [selectedReqId, visibleRequisitions]);

    const activeReqItems = useMemo(() => {
        if (!activeReq) return [];
        return reqItems.filter(
            (it) => it.requisition_id === activeReq.id && it.status !== "DESCARTADO"
        );
    }, [activeReq, reqItems]);

    const suggestions = useMemo(() => {
        const q = normalizeName(productQuery);
        if (!q) return catalog.slice(0, 8);
        return catalog
            .filter((c) => {
                const nameMatch = c.normalized_name.includes(q);
                const codeMatch = c.material_code
                    ? c.material_code.toLowerCase().includes(q)
                    : false;
                return nameMatch || codeMatch;
            })
            .slice(0, 10);
    }, [catalog, productQuery]);

    const currentInTransitMatches = useMemo(() => {
        if (selectedCatalog) {
            return findInTransit(selectedCatalog.product_name, selectedCatalog.material_code);
        }
        if (productQuery.trim().length >= 2) {
            return findInTransit(productQuery, reqCode);
        }
        return [];
    }, [findInTransit, productQuery, reqCode, selectedCatalog]);

    function formatTransitSummary(matches: InTransitEntry[]): string {
        return matches
            .map((m) => {
                const qtyTxt = m.requestedQty !== null ? `${m.requestedQty}` : "?";
                const unitTxt = m.unit ? ` ${m.unit}` : "";
                const dateTxt = m.deliveryDate
                    ? formatShortSpanishDate(m.deliveryDate, today)
                    : "próxima entrega";
                return `${qtyTxt}${unitTxt} · llega ${dateTxt}`;
            })
            .join(" | ");
    }

    async function ensureOpenRequisitionForDate(targetDate: string): Promise<string> {
        const existing = requisitions.find(
            (r) => r.status === "ABIERTA" && r.target_delivery_date === targetDate
        );
        if (existing) return existing.id;

        const { data, error: insErr } = await supabase
            .from("warehouse_requisitions")
            .insert({
                target_delivery_date: targetDate,
                status: "ABIERTA",
                created_by: userId,
                created_by_name: userName || "Cocina",
            })
            .select("id")
            .single();

        if (insErr) throw insErr;
        return data.id as string;
    }

    async function handleCreateDateRequisition() {
        if (!newReqDate) return;
        setBusy(true);
        setError("");
        try {
            const id = await ensureOpenRequisitionForDate(newReqDate);
            setShowCaptured(false);
            setSelectedReqId(id);
            await loadData();
            setNotice(`Lista abierta para el ${formatShortSpanishDate(newReqDate, today)}.`);
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo crear la lista.");
        } finally {
            setBusy(false);
        }
    }

    async function handleAddRequestItem(event: FormEvent) {
        event.preventDefault();
        const cleanName = (selectedCatalog?.product_name ?? productQuery).trim();
        const qtyNum = Number(reqQty);

        if (!cleanName) {
            setError("Escribe o selecciona un producto.");
            return;
        }
        if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
            setError("Indica una cantidad mayor a cero.");
            return;
        }

        const transitMatches = findInTransit(
            cleanName,
            selectedCatalog?.material_code ?? reqCode
        );
        if (transitMatches.length > 0) {
            const ok = window.confirm(
                `Aviso: "${cleanName}" ya viene en camino (${formatTransitSummary(
                    transitMatches
                )}).\n\n¿Seguro que necesitas pedirlo también en esta solicitud?`
            );
            if (!ok) return;
        }

        setBusy(true);
        setError("");
        setNotice("");

        try {
            const targetReqId =
                activeReq && activeReq.status === "ABIERTA"
                    ? activeReq.id
                    : await ensureOpenRequisitionForDate(newReqDate);

            const norm = normalizeName(cleanName);
            const matchedCatalog =
                selectedCatalog ??
                catalog.find((c) => c.normalized_name === norm) ??
                null;

            const { error: insErr } = await supabase
                .from("warehouse_requisition_items")
                .insert({
                    requisition_id: targetReqId,
                    catalog_id: matchedCatalog?.id ?? null,
                    material_code: (reqCode || matchedCatalog?.material_code || "").trim() || null,
                    product_name: matchedCatalog?.product_name ?? cleanName,
                    requested_qty: qtyNum,
                    unit: (reqUnit || matchedCatalog?.unit || "").trim().toUpperCase(),
                    is_new_product: !matchedCatalog,
                    requested_by: userId,
                    requested_by_name: userName || "Cocina",
                    status: "PENDIENTE",
                });

            if (insErr) throw insErr;

            setSelectedReqId(targetReqId);
            setProductQuery("");
            setSelectedCatalog(null);
            setReqQty("");
            setReqUnit("");
            setReqCode("");
            setShowSuggestions(false);
            await loadData();
            setNotice(
                matchedCatalog
                    ? `"${matchedCatalog.product_name}" agregado a la solicitud.`
                    : `"${cleanName}" agregado a la solicitud y sumado al catálogo.`
            );
        } catch (err) {
            setError(
                err instanceof Error ? err.message : "No se pudo agregar el producto."
            );
        } finally {
            setBusy(false);
        }
    }

    async function toggleItemCaptured(item: RequisitionItem) {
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

    async function saveReqItemEdit(item: RequisitionItem) {
        const qtyNum = Number(editReqQty);
        if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
            setError("Cantidad inválida.");
            return;
        }
        setBusy(true);
        setError("");
        try {
            const { error: updErr } = await supabase
                .from("warehouse_requisition_items")
                .update({
                    material_code: editReqCode.trim() || null,
                    unit: editReqUnit.trim().toUpperCase(),
                    requested_qty: qtyNum,
                })
                .eq("id", item.id);
            if (updErr) throw updErr;
            setEditingReqItemId(null);
            await loadData();
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo guardar el cambio.");
        } finally {
            setBusy(false);
        }
    }

    async function removeReqItem(item: RequisitionItem) {
        if (!window.confirm(`¿Quitar "${item.product_name}" de la solicitud?`)) return;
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

    async function toggleRequisitionCaptured(req: Requisition) {
        if (!canEdit) return;
        const nextStatus = req.status === "ABIERTA" ? "CAPTURADA" : "ABIERTA";
        setBusy(true);
        setError("");
        try {
            const { error: updErr } = await supabase
                .from("warehouse_requisitions")
                .update({
                    status: nextStatus,
                    captured_by: nextStatus === "CAPTURADA" ? userId : null,
                    captured_at: nextStatus === "CAPTURADA" ? new Date().toISOString() : null,
                })
                .eq("id", req.id);
            if (updErr) throw updErr;
            await loadData();
            setNotice(
                nextStatus === "CAPTURADA"
                    ? "Solicitud marcada como capturada en el sistema del hotel."
                    : "Solicitud reabierta."
            );
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo cambiar el estado.");
        } finally {
            setBusy(false);
        }
    }

    // Acciones de Catálogo vivo
    async function handleAddCatalogProduct(event: FormEvent) {
        event.preventDefault();
        const cleanName = newCatName.trim();
        if (!cleanName) return;
        setBusy(true);
        setError("");
        try {
            const { error: upErr } = await supabase.from("warehouse_catalog").upsert(
                {
                    normalized_name: normalizeName(cleanName),
                    product_name: cleanName,
                    material_code: newCatCode.trim() || null,
                    unit: newCatUnit.trim().toUpperCase(),
                },
                { onConflict: "normalized_name" }
            );
            if (upErr) throw upErr;
            setNewCatName("");
            setNewCatCode("");
            setNewCatUnit("");
            await loadData();
            setNotice(`"${cleanName}" guardado en el catálogo.`);
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo guardar en catálogo.");
        } finally {
            setBusy(false);
        }
    }

    async function saveCatalogEdit(item: CatalogItem) {
        const cleanName = editCatName.trim();
        if (!cleanName) return;
        setBusy(true);
        setError("");
        try {
            const { error: updErr } = await supabase
                .from("warehouse_catalog")
                .update({
                    product_name: cleanName,
                    normalized_name: normalizeName(cleanName),
                    material_code: editCatCode.trim() || null,
                    unit: editCatUnit.trim().toUpperCase(),
                })
                .eq("id", item.id);
            if (updErr) throw updErr;
            setEditingCatId(null);
            await loadData();
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo actualizar el producto.");
        } finally {
            setBusy(false);
        }
    }

    async function deleteCatalogItem(item: CatalogItem) {
        if (!isAdmin) return;
        if (!window.confirm(`¿Eliminar "${item.product_name}" del catálogo?`)) return;
        setBusy(true);
        setError("");
        try {
            const { error: delErr } = await supabase
                .from("warehouse_catalog")
                .delete()
                .eq("id", item.id);
            if (delErr) throw delErr;
            await loadData();
        } catch (err) {
            setError(err instanceof Error ? err.message : "No se pudo eliminar del catálogo.");
        } finally {
            setBusy(false);
        }
    }

    const filteredCatalog = useMemo(() => {
        const q = normalizeName(catalogSearch);
        if (!q) return catalog;
        return catalog.filter(
            (c) =>
                c.normalized_name.includes(q) ||
                (c.material_code && c.material_code.toLowerCase().includes(q))
        );
    }, [catalog, catalogSearch]);

    if (loading) {
        return (
            <div className="rounded-2xl border border-[#E7E5DE] bg-white p-6 text-center text-xs text-slate-500">
                Cargando datos de almacén...
            </div>
        );
    }

    return (
        <div className="space-y-3.5">
            {error && (
                <p
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                >
                    {error}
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
                    >
                        <X className="h-3.5 w-3.5" />
                    </button>
                </div>
            )}

            {mode === "solicitudes" ? (
                <>
                    {/* Resumen desplegable de productos EN CAMINO (pedidos pasados sin surtir) */}
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-2.5">
                        <button
                            type="button"
                            onClick={() => setShowTransitList((v) => !v)}
                            className="flex w-full items-center justify-between gap-2 text-left cursor-pointer"
                        >
                            <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                                <Truck className="h-4 w-4 text-amber-700 shrink-0" />
                                <span>
                                    Productos en camino sin surtir ({inTransitEntries.length})
                                </span>
                            </div>
                            {showTransitList ? (
                                <ChevronUp className="h-4 w-4 text-amber-800" />
                            ) : (
                                <ChevronDown className="h-4 w-4 text-amber-800" />
                            )}
                        </button>

                        {showTransitList && (
                            <div className="mt-2.5 max-h-56 overflow-y-auto border-t border-amber-200/80 pt-2">
                                {inTransitEntries.length === 0 ? (
                                    <p className="text-xs text-amber-900/80">
                                        No hay productos pendientes de surtir en pedidos activos.
                                    </p>
                                ) : (
                                    <div className="grid gap-1.5 sm:grid-cols-2">
                                        {inTransitEntries.map((entry) => (
                                            <div
                                                key={entry.itemId}
                                                className="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1.5 text-xs border border-amber-200/70"
                                            >
                                                <div className="min-w-0">
                                                    <p className="font-semibold text-slate-900 truncate">
                                                        {entry.productName}
                                                    </p>
                                                    {entry.materialCode && (
                                                        <span className="font-mono text-[10px] text-slate-500">
                                                            {entry.materialCode}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="text-right shrink-0">
                                                    <span className="font-bold text-amber-900 tabular-nums">
                                                        {entry.requestedQty ?? "?"} {entry.unit}
                                                    </span>
                                                    <span className="block font-mono text-[10px] text-slate-500">
                                                        Llega{" "}
                                                        {entry.deliveryDate
                                                            ? formatShortSpanishDate(entry.deliveryDate, today)
                                                            : "por confirmar"}
                                                    </span>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Barra de fechas de solicitudes abiertas / capturadas */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E7E5DE] bg-white px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 mr-1">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowCaptured(false);
                                        setSelectedReqId("");
                                    }}
                                    className={`h-8 rounded-lg px-2.5 text-xs font-semibold cursor-pointer ${!showCaptured
                                            ? "bg-[#18181B] text-white"
                                            : "text-slate-600 hover:text-slate-900"
                                        }`}
                                >
                                    Abiertas (
                                    {requisitions.filter((r) => r.status === "ABIERTA").length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setShowCaptured(true);
                                        setSelectedReqId("");
                                    }}
                                    className={`h-8 rounded-lg px-2.5 text-xs font-semibold cursor-pointer ${showCaptured
                                            ? "bg-[#18181B] text-white"
                                            : "text-slate-600 hover:text-slate-900"
                                        }`}
                                >
                                    Capturadas (
                                    {requisitions.filter((r) => r.status === "CAPTURADA").length})
                                </button>
                            </div>

                            {visibleRequisitions.map((req) => {
                                const count = reqItems.filter(
                                    (it) => it.requisition_id === req.id && it.status !== "DESCARTADO"
                                ).length;
                                const isSelected = activeReq?.id === req.id;
                                return (
                                    <button
                                        key={req.id}
                                        type="button"
                                        onClick={() => setSelectedReqId(req.id)}
                                        className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold cursor-pointer ${isSelected
                                                ? "border-[#18181B] bg-[#18181B] text-white"
                                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                            }`}
                                    >
                                        <span>
                                            {formatShortSpanishDate(req.target_delivery_date, today)}
                                        </span>
                                        <span
                                            className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none ${isSelected
                                                    ? "bg-white/20 text-white"
                                                    : "bg-slate-100 text-slate-600"
                                                }`}
                                        >
                                            {count}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>

                        {!showCaptured && (
                            <div className="flex items-center gap-1.5">
                                <input
                                    type="date"
                                    value={newReqDate}
                                    onChange={(e) => setNewReqDate(e.target.value)}
                                    aria-label="Fecha de entrega de nueva solicitud"
                                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900"
                                />
                                <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleCreateDateRequisition()}
                                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                                >
                                    <Plus className="h-3.5 w-3.5" />
                                    <span>Abrir fecha</span>
                                </button>
                            </div>
                        )}
                    </div>

                    {/* Formulario rápido para celular / tableta */}
                    {!showCaptured && (
                        <form
                            onSubmit={handleAddRequestItem}
                            className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-xs space-y-3"
                        >
                            <div className="flex items-center justify-between gap-2">
                                <h3 className="text-sm font-bold text-slate-900">
                                    Pedir producto{" "}
                                    <span className="font-normal text-slate-500">
                                        (para{" "}
                                        {formatShortSpanishDate(
                                            activeReq?.target_delivery_date ?? newReqDate,
                                            today
                                        )}
                                        )
                                    </span>
                                </h3>
                                {selectedCatalog && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setSelectedCatalog(null);
                                            setProductQuery("");
                                            setReqUnit("");
                                            setReqCode("");
                                        }}
                                        className="text-xs text-slate-500 hover:text-slate-800 underline cursor-pointer"
                                    >
                                        Limpiar selección
                                    </button>
                                )}
                            </div>

                            <div className="relative">
                                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                                <input
                                    type="text"
                                    value={productQuery}
                                    onFocus={() => setShowSuggestions(true)}
                                    onChange={(e) => {
                                        setProductQuery(e.target.value);
                                        setSelectedCatalog(null);
                                        setShowSuggestions(true);
                                    }}
                                    placeholder="Busca producto o código (o escribe uno nuevo)..."
                                    className="h-11 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-9 text-sm text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                                />
                                {productQuery && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setProductQuery("");
                                            setSelectedCatalog(null);
                                            setReqUnit("");
                                            setReqCode("");
                                        }}
                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                                    >
                                        <X className="h-4 w-4" />
                                    </button>
                                )}

                                {showSuggestions && productQuery.trim().length > 0 && !selectedCatalog && (
                                    <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                                        {suggestions.map((cat) => {
                                            const matches = findInTransit(cat.product_name, cat.material_code);
                                            return (
                                                <button
                                                    key={cat.id}
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedCatalog(cat);
                                                        setProductQuery(cat.product_name);
                                                        setReqUnit(cat.unit || "");
                                                        setReqCode(cat.material_code || "");
                                                        setShowSuggestions(false);
                                                    }}
                                                    className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2.5 text-left hover:bg-slate-50 cursor-pointer"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="text-sm font-semibold text-slate-900 truncate">
                                                            {cat.product_name}
                                                        </p>
                                                        <p className="font-mono text-[11px] text-slate-500">
                                                            {[cat.material_code, cat.unit].filter(Boolean).join(" · ") ||
                                                                "Sin código"}
                                                        </p>
                                                    </div>
                                                    {matches.length > 0 && (
                                                        <span className="shrink-0 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                                                            <Truck className="h-3 w-3" />
                                                            <span>{formatTransitSummary(matches)}</span>
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}

                                        {!catalog.some(
                                            (c) => c.normalized_name === normalizeName(productQuery)
                                        ) && (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowSuggestions(false)}
                                                    className="flex w-full items-center gap-2 bg-slate-50 px-3 py-2.5 text-left text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
                                                >
                                                    <Plus className="h-3.5 w-3.5 text-emerald-600" />
                                                    <span>
                                                        Agregar como producto nuevo: &ldquo;{productQuery.trim()}&rdquo;
                                                    </span>
                                                </button>
                                            )}
                                    </div>
                                )}
                            </div>

                            {currentInTransitMatches.length > 0 && (
                                <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                                    <div>
                                        <strong>Ya viene en camino:</strong>{" "}
                                        {formatTransitSummary(currentInTransitMatches)}. Agrégalo solo si
                                        necesitas pedir adicional.
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                <input
                                    type="number"
                                    step="any"
                                    min="0.01"
                                    inputMode="decimal"
                                    required
                                    placeholder="Cantidad *"
                                    value={reqQty}
                                    onChange={(e) => setReqQty(e.target.value)}
                                    className={inputClass}
                                />
                                <input
                                    type="text"
                                    placeholder="Unidad (KG, PZ, LT)"
                                    value={reqUnit}
                                    onChange={(e) => setReqUnit(e.target.value)}
                                    className={inputClass}
                                />
                                <input
                                    type="text"
                                    placeholder="Código almacén (opcional)"
                                    value={reqCode}
                                    onChange={(e) => setReqCode(e.target.value)}
                                    className={inputClass}
                                />
                                <button
                                    type="submit"
                                    disabled={busy}
                                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-4 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                                >
                                    <Plus className="h-4 w-4" />
                                    <span>Agregar</span>
                                </button>
                            </div>
                        </form>
                    )}

                    {/* Lista consolidada de la solicitud activa (para revisión y captura en sistema del hotel) */}
                    {!activeReq ? (
                        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-6 text-center text-xs text-slate-500">
                            {showCaptured
                                ? "No hay solicitudes capturadas todavía."
                                : "Aún no hay solicitudes abiertas. Agrega el primer producto arriba para iniciar la lista."}
                        </div>
                    ) : (
                        <article className="overflow-hidden rounded-2xl border border-[#E7E5DE] bg-white shadow-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-[#FAF9F5] px-4 py-3">
                                <div>
                                    <h3 className="text-sm font-bold text-slate-900">
                                        Solicitud para{" "}
                                        {formatShortSpanishDate(activeReq.target_delivery_date, today)}{" "}
                                        <span className="font-mono text-xs font-normal text-slate-500">
                                            ({activeReq.target_delivery_date})
                                        </span>
                                    </h3>
                                    <p className="text-xs text-slate-500">
                                        {activeReqItems.length}{" "}
                                        {activeReqItems.length === 1 ? "producto" : "productos"} ·{" "}
                                        {activeReqItems.filter((i) => i.status === "CAPTURADO").length}{" "}
                                        capturados
                                    </p>
                                </div>

                                {canEdit && (
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void toggleRequisitionCaptured(activeReq)}
                                        className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold cursor-pointer ${activeReq.status === "ABIERTA"
                                                ? "bg-emerald-600 text-white hover:bg-emerald-700"
                                                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                            }`}
                                    >
                                        <Check className="h-3.5 w-3.5" />
                                        <span>
                                            {activeReq.status === "ABIERTA"
                                                ? "Marcar solicitud como capturada"
                                                : "Reabrir solicitud"}
                                        </span>
                                    </button>
                                )}
                            </div>

                            {activeReqItems.length === 0 ? (
                                <p className="p-5 text-center text-xs text-slate-500">
                                    Sin productos en esta lista todavía.
                                </p>
                            ) : (
                                <div className="divide-y divide-slate-100">
                                    {activeReqItems.map((item) => {
                                        const isCaptured = item.status === "CAPTURADO";
                                        const transitMatches = findInTransit(
                                            item.product_name,
                                            item.material_code
                                        );
                                        const isEditingThis = editingReqItemId === item.id;
                                        const canDelete =
                                            canEdit || (userId !== null && item.requested_by === userId && !isCaptured);

                                        return (
                                            <div
                                                key={item.id}
                                                className={`px-4 py-2.5 transition-colors ${isCaptured ? "bg-slate-50/70" : "bg-white"
                                                    }`}
                                            >
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex flex-wrap items-center gap-1.5">
                                                            {item.material_code ? (
                                                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-slate-800">
                                                                    {item.material_code}
                                                                </span>
                                                            ) : (
                                                                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                                                    SIN CÓDIGO
                                                                </span>
                                                            )}

                                                            <span
                                                                className={`text-sm font-semibold ${isCaptured
                                                                        ? "line-through text-slate-400"
                                                                        : "text-slate-900"
                                                                    }`}
                                                            >
                                                                {item.product_name}
                                                            </span>

                                                            {item.is_new_product && (
                                                                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                                                    Nuevo
                                                                </span>
                                                            )}

                                                            {transitMatches.length > 0 && (
                                                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-950">
                                                                    <Truck className="h-3 w-3" />
                                                                    <span>
                                                                        En camino: {formatTransitSummary(transitMatches)}
                                                                    </span>
                                                                </span>
                                                            )}
                                                        </div>

                                                        <p className="mt-0.5 text-[11px] text-slate-500">
                                                            Pidió: {item.requested_by_name || "Cocina"}
                                                        </p>
                                                    </div>

                                                    <div className="flex items-center gap-2 shrink-0">
                                                        <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-900 tabular-nums">
                                                            {item.requested_qty} {item.unit}
                                                        </span>

                                                        {canEdit && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    disabled={busy}
                                                                    title={
                                                                        isCaptured
                                                                            ? "Desmarcar capturado"
                                                                            : "Marcar capturado en sistema del hotel"
                                                                    }
                                                                    onClick={() => void toggleItemCaptured(item)}
                                                                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border cursor-pointer ${isCaptured
                                                                            ? "border-emerald-600 bg-emerald-600 text-white"
                                                                            : "border-slate-200 bg-white text-slate-600 hover:border-emerald-500 hover:text-emerald-700"
                                                                        }`}
                                                                >
                                                                    <Check className="h-4 w-4" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    disabled={busy}
                                                                    title="Editar código, unidad o cantidad"
                                                                    onClick={() => {
                                                                        if (isEditingThis) {
                                                                            setEditingReqItemId(null);
                                                                            return;
                                                                        }
                                                                        setEditingReqItemId(item.id);
                                                                        setEditReqCode(item.material_code || "");
                                                                        setEditReqUnit(item.unit || "");
                                                                        setEditReqQty(String(item.requested_qty));
                                                                    }}
                                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 cursor-pointer"
                                                                >
                                                                    <Pencil className="h-3.5 w-3.5" />
                                                                </button>
                                                            </>
                                                        )}

                                                        {canDelete && (
                                                            <button
                                                                type="button"
                                                                disabled={busy}
                                                                title="Quitar producto"
                                                                onClick={() => void removeReqItem(item)}
                                                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                                            >
                                                                <Trash2 className="h-3.5 w-3.5" />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>

                                                {canEdit && isEditingThis && (
                                                    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-2">
                                                        <input
                                                            type="text"
                                                            placeholder="Código almacén"
                                                            value={editReqCode}
                                                            onChange={(e) => setEditReqCode(e.target.value)}
                                                            className="h-8 w-36 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                                                        />
                                                        <input
                                                            type="number"
                                                            step="any"
                                                            min="0.01"
                                                            placeholder="Cant."
                                                            value={editReqQty}
                                                            onChange={(e) => setEditReqQty(e.target.value)}
                                                            className="h-8 w-24 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                                                        />
                                                        <input
                                                            type="text"
                                                            placeholder="UM"
                                                            value={editReqUnit}
                                                            onChange={(e) => setEditReqUnit(e.target.value)}
                                                            className="h-8 w-20 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                                                        />
                                                        <button
                                                            type="button"
                                                            disabled={busy}
                                                            onClick={() => void saveReqItemEdit(item)}
                                                            className="h-8 rounded-lg bg-[#18181B] px-3 text-xs font-semibold text-white cursor-pointer"
                                                        >
                                                            Guardar
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => setEditingReqItemId(null)}
                                                            className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-600 cursor-pointer"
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
                        </article>
                    )}
                </>
            ) : (
                /* PESTAÑA CATÁLOGO VIVO */
                <div className="space-y-3">
                    <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h3 className="text-sm font-bold text-slate-900">
                                    Catálogo de Almacén ({catalog.length} productos)
                                </h3>
                                <p className="text-xs text-slate-500">
                                    Se alimenta automáticamente con cada pedido y cada producto nuevo que pida cocina.
                                </p>
                            </div>
                            <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
                                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                                <input
                                    type="search"
                                    value={catalogSearch}
                                    onChange={(e) => setCatalogSearch(e.target.value)}
                                    placeholder="Buscar producto o código..."
                                    className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 text-xs text-slate-900 focus:border-slate-400 focus:bg-white focus:outline-none"
                                />
                            </div>
                        </div>

                        <form
                            onSubmit={handleAddCatalogProduct}
                            className="grid gap-2 sm:grid-cols-4 pt-1 border-t border-slate-100"
                        >
                            <input
                                type="text"
                                required
                                placeholder="Nuevo producto *"
                                value={newCatName}
                                onChange={(e) => setNewCatName(e.target.value)}
                                className={inputClass}
                            />
                            <input
                                type="text"
                                placeholder="Código almacén"
                                value={newCatCode}
                                onChange={(e) => setNewCatCode(e.target.value)}
                                className={inputClass}
                            />
                            <input
                                type="text"
                                placeholder="Unidad (KG, PZ, LT)"
                                value={newCatUnit}
                                onChange={(e) => setNewCatUnit(e.target.value)}
                                className={inputClass}
                            />
                            <button
                                type="submit"
                                disabled={busy}
                                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-3 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                            >
                                <Plus className="h-3.5 w-3.5" />
                                <span>Guardar en catálogo</span>
                            </button>
                        </form>
                    </div>

                    <div className="overflow-hidden rounded-2xl border border-[#E7E5DE] bg-white">
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[540px] border-collapse text-left">
                                <thead>
                                    <tr className="border-b border-slate-200 bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-slate-500">
                                        <th className="py-2.5 pl-4 pr-2">Código</th>
                                        <th className="px-2 py-2.5">Producto</th>
                                        <th className="px-2 py-2.5 w-20">UM</th>
                                        <th className="px-2 py-2.5 w-24 text-right">Pedidos</th>
                                        {(canEdit || isAdmin) && (
                                            <th className="py-2.5 pl-2 pr-4 w-24 text-right">Acciones</th>
                                        )}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-xs">
                                    {filteredCatalog.length === 0 ? (
                                        <tr>
                                            <td colSpan={5} className="p-6 text-center text-slate-500">
                                                Sin productos coincidentes.
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredCatalog.map((item) => {
                                            const isEditing = editingCatId === item.id;
                                            const transitMatches = findInTransit(
                                                item.product_name,
                                                item.material_code
                                            );

                                            return (
                                                <tr key={item.id} className="hover:bg-slate-50/70">
                                                    <td className="py-2 pl-4 pr-2 font-mono text-[11px] text-slate-700">
                                                        {isEditing ? (
                                                            <input
                                                                value={editCatCode}
                                                                onChange={(e) => setEditCatCode(e.target.value)}
                                                                className="h-8 w-28 rounded border border-slate-300 px-2 text-xs"
                                                            />
                                                        ) : (
                                                            item.material_code || (
                                                                <span className="text-slate-300">—</span>
                                                            )
                                                        )}
                                                    </td>
                                                    <td className="px-2 py-2">
                                                        {isEditing ? (
                                                            <input
                                                                value={editCatName}
                                                                onChange={(e) => setEditCatName(e.target.value)}
                                                                className="h-8 w-full rounded border border-slate-300 px-2 text-xs"
                                                            />
                                                        ) : (
                                                            <div className="flex flex-wrap items-center gap-1.5">
                                                                <span className="font-semibold text-slate-900">
                                                                    {item.product_name}
                                                                </span>
                                                                {transitMatches.length > 0 && (
                                                                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                                                                        <Truck className="h-2.5 w-2.5" />
                                                                        <span>{formatTransitSummary(transitMatches)}</span>
                                                                    </span>
                                                                )}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td className="px-2 py-2 font-mono text-[11px] text-slate-600">
                                                        {isEditing ? (
                                                            <input
                                                                value={editCatUnit}
                                                                onChange={(e) => setEditCatUnit(e.target.value)}
                                                                className="h-8 w-16 rounded border border-slate-300 px-2 text-xs"
                                                            />
                                                        ) : (
                                                            item.unit || "—"
                                                        )}
                                                    </td>
                                                    <td className="px-2 py-2 text-right font-mono text-slate-500">
                                                        {item.times_ordered}
                                                    </td>
                                                    {(canEdit || isAdmin) && (
                                                        <td className="py-2 pl-2 pr-4 text-right whitespace-nowrap">
                                                            {isEditing ? (
                                                                <div className="inline-flex gap-1">
                                                                    <button
                                                                        type="button"
                                                                        disabled={busy}
                                                                        onClick={() => void saveCatalogEdit(item)}
                                                                        className="rounded bg-[#18181B] px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
                                                                    >
                                                                        OK
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => setEditingCatId(null)}
                                                                        className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-600 cursor-pointer"
                                                                    >
                                                                        ×
                                                                    </button>
                                                                </div>
                                                            ) : (
                                                                <div className="inline-flex gap-1">
                                                                    {canEdit && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setEditingCatId(item.id);
                                                                                setEditCatName(item.product_name);
                                                                                setEditCatCode(item.material_code || "");
                                                                                setEditCatUnit(item.unit || "");
                                                                            }}
                                                                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 cursor-pointer"
                                                                            title="Editar producto o código"
                                                                        >
                                                                            <Pencil className="h-3 w-3" />
                                                                        </button>
                                                                    )}
                                                                    {isAdmin && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => void deleteCatalogItem(item)}
                                                                            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                                                                            title="Eliminar del catálogo"
                                                                        >
                                                                            <Trash2 className="h-3 w-3" />
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </td>
                                                    )}
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}