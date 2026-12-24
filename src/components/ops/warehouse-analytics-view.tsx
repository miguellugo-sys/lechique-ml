"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  BellOff,
  Check,
  FileSpreadsheet,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  TrendingUp,
  X,
} from "lucide-react";
import { collectHistoryPages } from "@/lib/historyPagination";
import { getSupabaseClient } from "@/lib/supabase";
import {
  formatShortDateEs,
  getTodayInTimeZone,
  shiftISODate,
} from "@/lib/timezone";
import {
  computeWarehouseIntelligence,
  normalizeWarehouseProductKey,
  parseWatchConfig,
  WAREHOUSE_BUDGET_PER_PAX,
  type AnalyticsItemInput,
  type AnalyticsOrderInput,
  type ProductCadenceRow,
  type WarehouseWatchConfig,
} from "@/lib/warehouseAnalytics";
import { createOptionalColumnSelector } from "@/lib/warehouseOptionalColumns";

const ORDER_REQUIRED = ["id", "order_date", "delivery_date", "created_at"];
const ORDER_OPTIONAL = [
  "loaded_date",
  "coverage_start",
  "coverage_end",
  "coverage_days",
  "order_total_amount",
  "delivered_total_amount",
  "title",
  "area",
];
const ITEM_REQUIRED = [
  "id",
  "order_id",
  "product_name",
  "requested_qty",
  "unit",
  "status",
];
const ITEM_OPTIONAL = [
  "unit_price",
  "line_total",
  "material_code",
  "segment",
  "received_qty",
  "status_note",
];

const WATCH_STORAGE_KEY = "lechique_warehouse_watch_rules";

type AnalyticsPeriod = "7d" | "14d" | "30d" | "all" | "custom";
type AnalyticsSubTab = "olvidos" | "cadencia" | "finanzas" | "pareto";
type CadenceFilter =
  | "todos"
  | "diario_ciclo"
  | "frecuente"
  | "semanal"
  | "vigilados"
  | "alza_precio";

function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "\u2014";
  }
  return `$${Number(value).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatCompactMoney(value: number): string {
  return `$${Math.round(Number(value) || 0).toLocaleString("es-MX")}`;
}

function csvCell(value: string | number | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  return `"${str.replace(/"/g, '""')}"`;
}

function readLocalWatchConfig(): WarehouseWatchConfig {
  if (typeof window === "undefined") return { rules: {}, snoozedUntil: {} };
  try {
    const raw = window.localStorage.getItem(WATCH_STORAGE_KEY);
    return raw ? parseWatchConfig(JSON.parse(raw)) : { rules: {}, snoozedUntil: {} };
  } catch {
    return { rules: {}, snoozedUntil: {} };
  }
}

function writeLocalWatchConfig(cfg: WarehouseWatchConfig): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WATCH_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignorar errores de cuota
  }
}

function useWarehouseIntelligenceData(
  fromDate: string,
  toDate: string,
  showAllDates: boolean,
  includeFinancials = true
) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [today, setToday] = useState(() => getTodayInTimeZone());
  const [orders, setOrders] = useState<AnalyticsOrderInput[]>([]);
  const [items, setItems] = useState<AnalyticsItemInput[]>([]);
  const [closures, setClosures] = useState<Array<Record<string, unknown>>>([]);
  const [cashReports, setCashReports] = useState<Array<Record<string, unknown>>>([]);
  const [comandasRows, setComandasRows] = useState<Array<Record<string, unknown>>>([]);
  const [watchConfig, setWatchConfig] = useState<WarehouseWatchConfig>(() =>
    readLocalWatchConfig()
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const reqRef = useRef(0);

  const loadAll = useCallback(async () => {
    const currentReq = ++reqRef.current;
    setLoading(true);
    setError("");
    setToday(getTodayInTimeZone());

    try {
      const orderSelector = createOptionalColumnSelector(
        ORDER_REQUIRED,
        ORDER_OPTIONAL
      );
      const itemSelector = createOptionalColumnSelector(
        ITEM_REQUIRED,
        ITEM_OPTIONAL
      );

      const loadedOrders = await collectHistoryPages<Record<string, unknown>>(
        async (offset, pageSize) => {
          if (currentReq !== reqRef.current) return [];
          return orderSelector.read<Array<Record<string, unknown>>>(
            async (columns) => {
              const res = await supabase
                .from("warehouse_orders")
                .select(columns)
                .order("delivery_date", { ascending: true, nullsFirst: false })
                .order("created_at", { ascending: true })
                .order("id", { ascending: true })
                .range(offset, offset + pageSize - 1);
              return {
                data: (res.data as Array<Record<string, unknown>> | null) ?? null,
                error: res.error,
              };
            }
          );
        }
      );

      if (currentReq !== reqRef.current) return;

      const loadedItems: AnalyticsItemInput[] = [];
      for (let i = 0; i < loadedOrders.length; i += 100) {
        const ids = loadedOrders
          .slice(i, i + 100)
          .map((o) => String(o.id ?? ""))
          .filter(Boolean);
        if (ids.length === 0) continue;

        const chunk = await collectHistoryPages<AnalyticsItemInput>(
          async (offset, pageSize) => {
            if (currentReq !== reqRef.current) return [];
            const rawRows = await itemSelector.read<
              Array<Record<string, unknown>>
            >(async (columns) => {
              const res = await supabase
                .from("warehouse_order_items")
                .select(columns)
                .in("order_id", ids)
                .order("created_at", { ascending: true })
                .order("id", { ascending: true })
                .range(offset, offset + pageSize - 1);
              return {
                data: (res.data as Array<Record<string, unknown>> | null) ?? null,
                error: res.error,
              };
            });

            return rawRows.map((r) => ({
              id: String(r.id ?? ""),
              order_id: String(r.order_id ?? ""),
              product_name: String(r.product_name ?? ""),
              requested_qty:
                r.requested_qty !== null && r.requested_qty !== undefined
                  ? Number(r.requested_qty)
                  : null,
              unit: String(r.unit ?? ""),
              status: String(r.status ?? "PENDIENTE"),
              unit_price:
                r.unit_price !== null && r.unit_price !== undefined
                  ? Number(r.unit_price)
                  : null,
              line_total:
                r.line_total !== null && r.line_total !== undefined
                  ? Number(r.line_total)
                  : null,
              material_code:
                typeof r.material_code === "string" ? r.material_code : null,
              segment: typeof r.segment === "string" ? r.segment : null,
              received_qty:
                typeof r.received_qty === "string" ? r.received_qty : null,
              status_note:
                typeof r.status_note === "string" ? r.status_note : null,
            }));
          }
        );
        if (currentReq !== reqRef.current) return;
        loadedItems.push(...chunk);
      }

      const [closuresRes, cashRes, shiftRes, watchRes] =
        await Promise.allSettled([
          includeFinancials
            ? collectHistoryPages<Record<string, unknown>>(
                async (offset, pageSize) => {
                  const r = await supabase
                    .from("daily_closures")
                    .select("id, fecha, comensales_pax, venta_alimentos, venta_bebidas, updated_at")
                    .order("fecha")
                    .order("id")
                    .range(offset, offset + pageSize - 1);
                  if (r.error) return [];
                  return (r.data as Array<Record<string, unknown>>) ?? [];
                }
              )
            : Promise.resolve([] as Array<Record<string, unknown>>),
          includeFinancials
            ? collectHistoryPages<Record<string, unknown>>(
                async (offset, pageSize) => {
                  const r = await supabase
                    .from("daily_cash_reports")
                    .select("id, fecha, turno, pax_total, total_alimentos, total_bebidas, total_general, updated_at")
                    .order("fecha")
                    .order("id")
                    .range(offset, offset + pageSize - 1);
                  if (r.error) return [];
                  return (r.data as Array<Record<string, unknown>>) ?? [];
                }
              )
            : Promise.resolve([] as Array<Record<string, unknown>>),
          includeFinancials
            ? supabase
                .from("shift_comandas")
                .select("id, fecha, service_date, pax, comandas, updated_at")
                .order("updated_at", { ascending: false })
                .limit(35)
            : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
          supabase
            .from("app_settings")
            .select("value")
            .eq("key", "warehouse_watch_rules")
            .maybeSingle(),
        ]);

      if (currentReq !== reqRef.current) return;

      setOrders(
        loadedOrders.map((o) => ({
          id: String(o.id ?? ""),
          order_date: String(o.order_date ?? ""),
          loaded_date: typeof o.loaded_date === "string" ? o.loaded_date : null,
          delivery_date:
            typeof o.delivery_date === "string" ? o.delivery_date : null,
          coverage_start:
            typeof o.coverage_start === "string" ? o.coverage_start : null,
          coverage_end:
            typeof o.coverage_end === "string" ? o.coverage_end : null,
          coverage_days:
            o.coverage_days !== null && o.coverage_days !== undefined
              ? Number(o.coverage_days)
              : null,
          order_total_amount:
            o.order_total_amount !== null && o.order_total_amount !== undefined
              ? Number(o.order_total_amount)
              : null,
          delivered_total_amount:
            o.delivered_total_amount !== null &&
            o.delivered_total_amount !== undefined
              ? Number(o.delivered_total_amount)
              : null,
          title: typeof o.title === "string" ? o.title : "",
          area: typeof o.area === "string" ? o.area : "",
        }))
      );
      setItems(loadedItems);

      if (closuresRes.status === "fulfilled") {
        setClosures(closuresRes.value);
      }
      if (cashRes.status === "fulfilled") {
        setCashReports(cashRes.value);
      }
      if (shiftRes.status === "fulfilled" && Array.isArray(shiftRes.value.data)) {
        setComandasRows(
          shiftRes.value.data as Array<Record<string, unknown>>
        );
      }

      const localWatch = readLocalWatchConfig();
      if (
        watchRes.status === "fulfilled" &&
        watchRes.value.data &&
        watchRes.value.data.value
      ) {
        const remoteWatch = parseWatchConfig(watchRes.value.data.value);
        const merged: WarehouseWatchConfig = {
          rules: { ...localWatch.rules, ...remoteWatch.rules },
          snoozedUntil: {
            ...localWatch.snoozedUntil,
            ...remoteWatch.snoozedUntil,
          },
        };
        setWatchConfig(merged);
        writeLocalWatchConfig(merged);
      } else {
        setWatchConfig(localWatch);
      }
    } catch (err) {
      if (currentReq === reqRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : "No se pudo cargar la anal\u00edtica de almac\u00e9n."
        );
      }
    } finally {
      if (currentReq === reqRef.current) {
        setLoading(false);
      }
    }
  }, [includeFinancials, supabase]);

  useEffect(() => {
    let active = true;
    let debounceTimer: number | null = null;
    const scheduleReload = () => {
      if (!active) return;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      debounceTimer = window.setTimeout(() => {
        if (active) void loadAll();
      }, 900);
    };

    const channel = supabase
      .channel(`warehouse-intelligence:${Math.random().toString(36).slice(2, 8)}`)
      .on("broadcast", { event: "warehouse_watch_changed" }, scheduleReload)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_orders" },
        scheduleReload
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_order_items" },
        scheduleReload
      )
      .subscribe();

    void Promise.resolve().then(() => {
      if (active) return loadAll();
    });

    return () => {
      active = false;
      reqRef.current += 1;
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      void supabase.removeChannel(channel);
    };
  }, [loadAll, supabase]);

  const persistWatchConfig = useCallback(
    async (updater: (prev: WarehouseWatchConfig) => WarehouseWatchConfig) => {
      const next = updater(watchConfig);
      setWatchConfig(next);
      writeLocalWatchConfig(next);

      await supabase.from("app_settings").upsert(
        {
          key: "warehouse_watch_rules",
          value: next,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "key" }
      );

      const notifyCh = supabase.channel("warehouse-watch-broadcast");
      notifyCh.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void notifyCh
            .send({
              type: "broadcast",
              event: "warehouse_watch_changed",
              payload: { ts: Date.now() },
            })
            .finally(() => {
              void supabase.removeChannel(notifyCh);
            });
        }
      });
    },
    [supabase, watchConfig]
  );

  const report = useMemo(
    () =>
      computeWarehouseIntelligence({
        orders,
        items,
        closureRows: closures,
        cashReportRows: cashReports,
        shiftComandaRows: comandasRows,
        watchConfig,
        today,
        fromDate,
        toDate,
        showAllDates,
      }),
    [
      cashReports,
      closures,
      comandasRows,
      fromDate,
      items,
      orders,
      showAllDates,
      toDate,
      today,
      watchConfig,
    ]
  );

  return {
    today,
    loading,
    error,
    report,
    watchConfig,
    refresh: loadAll,
    persistWatchConfig,
  };
}

/**
 * Cintillo inteligente que aparece arriba en Pedidos & Recepcion
 * para avisar si se esta olvidando algun insumo recurrente o vigilado (ej. Caviar).
 */
export function WarehouseSmartAlertStrip({
  canEdit,
  onOpenAnalytics,
  onAlertCountChange,
}: {
  canEdit: boolean;
  onOpenAnalytics: () => void;
  onAlertCountChange?: (count: number) => void;
}) {
  const anchorToday = useMemo(() => getTodayInTimeZone(), []);
  const { today, report, persistWatchConfig } = useWarehouseIntelligenceData(
    shiftISODate(anchorToday, -13),
    anchorToday,
    false,
    false
  );

  useEffect(() => {
    onAlertCountChange?.(report.forgottenAlerts.length);
  }, [onAlertCountChange, report.forgottenAlerts.length]);

  if (report.forgottenAlerts.length === 0) return null;

  return (
    <div
      role="status"
      className="rounded-2xl border border-amber-300 bg-gradient-to-r from-amber-50 via-[#FAF9F5] to-rose-50/60 p-3.5 shadow-2xs print:hidden"
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E11D48] text-white shadow-2xs">
            <AlertTriangle className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                Radar Inteligente de Almac&eacute;n &middot;{" "}
                {report.forgottenAlerts.length} posible
                {report.forgottenAlerts.length === 1 ? "" : "s"} olvido
                {report.forgottenAlerts.length === 1 ? "" : "s"}
              </p>
              <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-900">
                Revisa antes de cerrar pedido
              </span>
            </div>
            <div className="mt-1.5 space-y-1.5">
              {report.forgottenAlerts.slice(0, 3).map((al) => (
                <div
                  key={al.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-white/90 px-3 py-1.5 text-xs"
                >
                  <p className="text-[#18181B]">
                    <strong className="font-bold text-[#BE123C]">
                      &iquest;Olvidaste pedir {al.productName}?
                    </strong>{" "}
                    <span className="text-[#52525B]">{al.message}</span>
                  </p>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() =>
                        void persistWatchConfig((prev) => ({
                          ...prev,
                          snoozedUntil: {
                            ...prev.snoozedUntil,
                            [al.key]: today,
                          },
                        }))
                      }
                      className="touch-manipulation inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1 font-mono text-[10px] font-semibold text-[#18181B] hover:border-[#18181B] cursor-pointer"
                    >
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span>Tengo stock hoy</span>
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenAnalytics}
          className="touch-manipulation shrink-0 rounded-full bg-[#18181B] px-3.5 py-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-white hover:bg-[#27272A] cursor-pointer"
        >
          Ver radar completo ({report.forgottenAlerts.length}) &rarr;
        </button>
      </div>
    </div>
  );
}

/**
 * Panel completo de Analitica, Presupuesto ($1,400/PAX) y Cadencia Inteligente de Almacen.
 */
export function WarehouseAnalyticsPanel({
  canEdit,
  isAdmin,
  onAlertCountChange,
}: {
  canEdit: boolean;
  isAdmin: boolean;
  onAlertCountChange?: (count: number) => void;
}) {
  const anchorToday = useMemo(() => getTodayInTimeZone(), []);
  const [period, setPeriod] = useState<AnalyticsPeriod>("14d");
  const [fromDate, setFromDate] = useState(() => shiftISODate(anchorToday, -13));
  const [toDate, setToDate] = useState(anchorToday);
  const [showAllDates, setShowAllDates] = useState(false);
  const [subTab, setSubTab] = useState<AnalyticsSubTab>("olvidos");
  const [cadenceFilter, setCadenceFilter] = useState<CadenceFilter>("todos");
  const [searchQuery, setSearchQuery] = useState("");

  // Formulario para vigilar insumos criticos (ej. Caviar, Trufa, Foie)
  const [watchName, setWatchName] = useState("");
  const [watchDays, setWatchDays] = useState("4");
  const [watchQty, setWatchQty] = useState("");
  const [watchUnit, setWatchUnit] = useState("PZ");

  const { today, loading, error, report, refresh, persistWatchConfig } =
    useWarehouseIntelligenceData(fromDate, toDate, showAllDates);

  useEffect(() => {
    onAlertCountChange?.(report.forgottenAlerts.length);
  }, [onAlertCountChange, report.forgottenAlerts.length]);

  function applyPeriod(next: AnalyticsPeriod) {
    setPeriod(next);
    const base = getTodayInTimeZone() || anchorToday;
    if (next === "all") {
      setShowAllDates(true);
      return;
    }
    setShowAllDates(false);
    if (next === "7d") {
      setFromDate(shiftISODate(base, -6));
      setToDate(base);
    } else if (next === "14d") {
      setFromDate(shiftISODate(base, -13));
      setToDate(base);
    } else if (next === "30d") {
      setFromDate(shiftISODate(base, -29));
      setToDate(base);
    }
  }

  function handleAddWatchRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = watchName.trim();
    const maxDays = Math.max(1, Math.min(60, Math.round(Number(watchDays) || 4)));
    if (!label) return;

    const existingRow = report.cadenceRows.find(
      (r) =>
        normalizeWarehouseProductKey(r.productName, null) ===
        normalizeWarehouseProductKey(label, null)
    );
    const key =
      existingRow?.key ?? normalizeWarehouseProductKey(label, null);

    void persistWatchConfig((prev) => {
      const nextSnoozed = { ...prev.snoozedUntil };
      delete nextSnoozed[key];
      return {
        rules: {
          ...prev.rules,
          [key]: {
            key,
            label: existingRow?.productName ?? label,
            maxDays,
            expectedQty: Number(watchQty) > 0 ? Number(watchQty) : null,
            unit: watchUnit.trim() || existingRow?.unit || "",
          },
        },
        snoozedUntil: nextSnoozed,
      };
    });

    setWatchName("");
    setWatchQty("");
  }

  function toggleRowWatch(row: ProductCadenceRow) {
    if (row.isWatched) {
      void persistWatchConfig((prev) => {
        const nextRules = { ...prev.rules };
        delete nextRules[row.key];
        delete nextRules[normalizeWarehouseProductKey(row.productName, null)];
        return { ...prev, rules: nextRules };
      });
      return;
    }
    const suggested = row.typicalIntervalDays ?? 4;
    const rawPrompt = window.prompt(
      `\u00bfCada cu\u00e1ntos d\u00edas m\u00e1ximo debe pedirse "${row.productName}" para avisarte si falta?`,
      String(suggested)
    );
    if (rawPrompt === null) return;
    const maxDays = Math.max(1, Math.min(60, Math.round(Number(rawPrompt) || suggested)));
    void persistWatchConfig((prev) => ({
      ...prev,
      rules: {
        ...prev.rules,
        [row.key]: {
          key: row.key,
          label: row.productName,
          maxDays,
          expectedQty: row.avgQty,
          unit: row.unit,
        },
      },
    }));
  }

  function handleExportWarehouseCsv() {
    const lines: string[] = [];
    lines.push(
      [
        csvCell("LE CHIQUE - ANALITICA E INTELIGENCIA DE ALMACEN"),
        csvCell(showAllDates ? "HISTORIAL COMPLETO" : `${fromDate} a ${toDate}`),
      ].join(",")
    );
    lines.push("");
    lines.push(csvCell("1. RESUMEN EJECUTIVO"));
    lines.push(
      [
        "TOTAL PEDIDO ($)",
        "TOTAL SURTIDO REAL ($)",
        "NO SURTIDO / FALTANTES ($)",
        "PAX DEL PERIODO",
        `PRESUPUESTO ($${WAREHOUSE_BUDGET_PER_PAX} x PAX)`,
        "SALDO PRESUPUESTAL ($)",
        "COSTO REAL POR PAX ($)",
        "VENTA ALIMENTOS GENERADA ($)",
        "% COSTO ALMACEN / ALIMENTOS",
        "UTILIDAD BRUTA ALIMENTOS ($)",
      ]
        .map(csvCell)
        .join(",")
    );
    lines.push(
      [
        report.kpis.requestedTotal,
        report.kpis.deliveredTotal,
        report.kpis.unfulfilledTotal,
        report.kpis.periodPax,
        report.kpis.budgetAllowed,
        report.kpis.budgetVariance,
        report.kpis.costPerPax ?? "",
        report.kpis.foodRevenueTotal,
        report.kpis.foodCostPct !== null ? `${report.kpis.foodCostPct}%` : "",
        report.kpis.grossFoodMargin,
      ]
        .map(csvCell)
        .join(",")
    );

    lines.push("");
    lines.push(csvCell("2. HISTORICO DIARIO PRORRATEADO: PEDIDO VS GENERADO"));
    lines.push(
      [
        "FECHA",
        "FUENTE INGRESO",
        "PAX",
        "PRESUPUESTO ($1400xPAX)",
        "PEDIDO PRORRATEADO ($)",
        "SURTIDO PRORRATEADO ($)",
        "SALDO PRESUPUESTO ($)",
        "VENTA ALIMENTOS ($)",
        "% COSTO / ALIMENTOS",
        "COSTO POR PAX ($)",
      ]
        .map(csvCell)
        .join(",")
    );
    for (const d of report.dailyLedger) {
      lines.push(
        [
          d.date,
          d.revenueSource.toUpperCase(),
          d.pax,
          d.budgetAllowed,
          d.requestedProrated,
          d.deliveredProrated,
          d.budgetVariance,
          d.foodRevenue,
          d.foodCostPct !== null ? `${d.foodCostPct}%` : "",
          d.costPerPax ?? "",
        ]
          .map(csvCell)
          .join(",")
      );
    }

    lines.push("");
    lines.push(csvCell("3. CADENCIA DE INSUMOS Y DETECCION DE OLVIDOS"));
    lines.push(
      [
        "INSUMO",
        "CODIGO SAP",
        "VECES PEDIDO",
        "CADENCIA (DIAS)",
        "ULTIMO PEDIDO",
        "DIAS SIN PEDIR",
        "CANTIDAD HABITUAL",
        "UNIDAD",
        "ULTIMO PRECIO UNIT ($)",
        "VARIACION PRECIO %",
        "GASTO SURTIDO ACUM ($)",
        "FALTANTES (SIN EXISTENCIA)",
        "PARCIALES",
        "% SURTIDO",
        "VIGILADO",
      ]
        .map(csvCell)
        .join(",")
    );
    for (const r of report.cadenceRows) {
      lines.push(
        [
          r.productName,
          r.materialCode ?? "",
          r.timesOrdered,
          r.typicalIntervalDays ?? "",
          r.lastOrderedDate ?? "",
          r.daysSinceLastOrder ?? "",
          r.avgQty ?? "",
          r.unit,
          r.latestUnitPrice ?? "",
          r.priceDeltaPct !== null ? `${r.priceDeltaPct}%` : "",
          r.totalDeliveredSpend,
          r.stockoutCount,
          r.partialCount,
          `${r.fillRatePct}%`,
          r.isWatched ? `SI (cada ${r.watchMaxDays}d)` : "NO",
        ]
          .map(csvCell)
          .join(",")
      );
    }

    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `LeChique_Analitica_Almacen_${today}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const filteredCadenceRows = useMemo(() => {
    const q = searchQuery
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();

    return report.cadenceRows.filter((row) => {
      if (cadenceFilter === "diario_ciclo" && row.cadenceBucket !== "diario_ciclo") {
        return false;
      }
      if (cadenceFilter === "frecuente" && row.cadenceBucket !== "frecuente") {
        return false;
      }
      if (cadenceFilter === "semanal" && row.cadenceBucket !== "semanal") {
        return false;
      }
      if (cadenceFilter === "vigilados" && !row.isWatched) {
        return false;
      }
      if (
        cadenceFilter === "alza_precio" &&
        (row.priceDeltaPct === null || row.priceDeltaPct <= 0)
      ) {
        return false;
      }
      if (!q) return true;
      const hay = `${row.productName} ${row.materialCode ?? ""} ${row.segment ?? ""}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [cadenceFilter, report.cadenceRows, searchQuery]);

  const maxChartValue = useMemo(() => {
    let max = 1;
    for (const d of report.dailyLedger) {
      max = Math.max(max, d.deliveredProrated, d.budgetAllowed);
    }
    return max;
  }, [report.dailyLedger]);

  const budgetTone =
    report.kpis.budgetUsagePct === null
      ? "neutral"
      : report.kpis.budgetUsagePct > 100
        ? "red"
        : report.kpis.budgetUsagePct >= 85
          ? "amber"
          : "green";

  return (
    <div className="space-y-5 print:bg-white print:text-black">
      {/* Barra superior: Rango de fechas + Exportar + Imprimir */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E5DE] bg-white p-3.5 shadow-2xs print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-full border border-[#E7E5DE] bg-[#EFECE4] p-1">
            {(
              [
                { id: "7d", label: "7 d\u00edas" },
                { id: "14d", label: "14 d\u00edas" },
                { id: "30d", label: "30 d\u00edas" },
                { id: "all", label: "Todo el historial" },
                { id: "custom", label: "Personalizado" },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPeriod(p.id)}
                className={`rounded-full px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider transition-all cursor-pointer ${
                  period === p.id
                    ? "border border-[#E7E5DE] bg-[#FAF9F5] font-semibold text-[#18181B] shadow-2xs"
                    : "text-[#71717A] hover:text-[#18181B]"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {period === "custom" && (
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setShowAllDates(false);
                  setFromDate(e.target.value);
                }}
                className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 font-mono text-base sm:text-xs text-[#18181B]"
              />
              <span className="font-mono text-xs text-[#71717A]">&mdash;</span>
              <input
                type="date"
                value={toDate}
                onChange={(e) => {
                  setShowAllDates(false);
                  setToDate(e.target.value);
                }}
                className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 font-mono text-base sm:text-xs text-[#18181B]"
              />
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void refresh()}
            title="Actualizar datos"
            className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] p-2.5 text-[#52525B] hover:text-[#18181B] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>

          <button
            type="button"
            onClick={handleExportWarehouseCsv}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-[#18181B] hover:bg-[#EFECE4] cursor-pointer"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            <span>Excel (.CSV)</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-white hover:bg-[#27272A] cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Reporte PDF</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-900 flex items-center gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Encabezado exclusivo al imprimir */}
      <div className="hidden print:block border-b-2 border-black pb-3">
        <h1 className="text-lg font-bold uppercase tracking-wider">
          LE CHIQUE &middot; INTELIGENCIA Y ANAL&Iacute;TICA DE ALMAC&Eacute;N
        </h1>
        <p className="font-mono text-xs text-neutral-600">
          Periodo: {showAllDates ? "Historial completo" : `${fromDate} a ${toDate}`} &middot;
          Presupuesto objetivo: ${WAREHOUSE_BUDGET_PER_PAX.toLocaleString("es-MX")} MXN / PAX
        </p>
      </div>

      {/* 4 Tarjetas Ejecutivas de Numeros Claros */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-2xs">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Surtido Real vs. Pedido SAP
          </p>
          <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#18181B]">
            {formatMoney(report.kpis.deliveredTotal)}
          </p>
          <p className="mt-1 text-xs text-[#52525B]">
            Pedido: <strong className="font-mono">{formatMoney(report.kpis.requestedTotal)}</strong>
            {report.kpis.unfulfilledTotal > 0 && (
              <span className="ml-1.5 text-rose-700 font-medium">
                (&minus;{formatCompactMoney(report.kpis.unfulfilledTotal)} no surtido)
              </span>
            )}
          </p>
        </div>

        <div
          className={`rounded-2xl border p-4 shadow-2xs ${
            budgetTone === "red"
              ? "border-rose-300 bg-rose-50/50"
              : budgetTone === "amber"
                ? "border-amber-300 bg-amber-50/50"
                : "border-emerald-200 bg-emerald-50/35"
          }`}
        >
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#52525B]">
            Presupuesto (${WAREHOUSE_BUDGET_PER_PAX.toLocaleString("es-MX")} &times;{" "}
            {report.kpis.periodPax} PAX)
          </p>
          <p
            className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${
              report.kpis.budgetVariance < 0 ? "text-rose-800" : "text-emerald-900"
            }`}
          >
            {report.kpis.budgetAllowed > 0
              ? `${report.kpis.budgetVariance >= 0 ? "+" : ""}${formatMoney(
                  report.kpis.budgetVariance
                )}`
              : "\u2014"}
          </p>
          <p className="mt-1 text-xs text-[#52525B]">
            Tope: <strong className="font-mono">{formatCompactMoney(report.kpis.budgetAllowed)}</strong>
            {report.kpis.costPerPax !== null && (
              <span>
                {" "}
                &middot; Real:{" "}
                <strong className="font-mono">
                  {formatCompactMoney(report.kpis.costPerPax)}/PAX
                </strong>
              </span>
            )}
          </p>
        </div>

        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-2xs">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Generado en Alimentos vs. Almac&eacute;n
          </p>
          {report.kpis.hasFinancialRows || isAdmin ? (
            <>
              <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#18181B]">
                {formatMoney(report.kpis.foodRevenueTotal)}
              </p>
              <p className="mt-1 text-xs text-[#52525B]">
                Costo / Alimentos:{" "}
                <strong
                  className={`font-mono ${
                    (report.kpis.foodCostPct ?? 0) > 35
                      ? "text-rose-700"
                      : "text-emerald-800"
                  }`}
                >
                  {report.kpis.foodCostPct !== null
                    ? `${report.kpis.foodCostPct}%`
                    : "Sin cierres"}
                </strong>
                {report.kpis.foodRevenueTotal > 0 && (
                  <span>
                    {" "}
                    &middot; Margen:{" "}
                    <strong className="font-mono">
                      {formatCompactMoney(report.kpis.grossFoodMargin)}
                    </strong>
                  </span>
                )}
              </p>
            </>
          ) : (
            <p className="mt-2 text-xs text-[#71717A]">
              Ventas consolidadas visibles para Administraci&oacute;n / Gerencia.
            </p>
          )}
        </div>

        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-2xs">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Nivel de Surtido &amp; Radar
          </p>
          <p className="mt-1.5 font-mono text-xl font-bold tabular-nums text-[#18181B]">
            {report.kpis.fillRatePct !== null
              ? `${report.kpis.fillRatePct}% surtido`
              : `${report.kpis.ordersCount} pedidos`}
          </p>
          <p className="mt-1 text-xs text-[#52525B]">
            <span className="text-emerald-800 font-semibold">
              {report.kpis.deliveredItems} OK
            </span>{" "}
            &middot;{" "}
            <span className="text-amber-800 font-semibold">
              {report.kpis.partialItems} parc.
            </span>{" "}
            &middot;{" "}
            <span className="text-rose-700 font-semibold">
              {report.kpis.stockoutItems} falt.
            </span>
          </p>
        </div>
      </div>

      {/* Sub-navegacion de las 4 vistas inteligentes */}
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto pb-1 print:hidden">
        {(
          [
            {
              id: "olvidos",
              label: `Radar de Olvidos (${report.forgottenAlerts.length})`,
            },
            {
              id: "cadencia",
              label: `Lo que m\u00e1s se pide (${report.cadenceRows.length})`,
            },
            {
              id: "finanzas",
              label: `Pedido vs. Generado (${report.dailyLedger.length}d)`,
            },
            {
              id: "pareto",
              label: `Top Gasto & Faltantes`,
            },
          ] as const
        ).map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`shrink-0 rounded-full border px-4 py-2 text-xs font-semibold transition cursor-pointer ${
                active
                  ? "border-[#E11D48] bg-[#E11D48] text-white shadow-2xs"
                  : "border-[#E7E5DE] bg-white text-[#18181B] hover:border-[#18181B]/40"
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* VISTA 1: RADAR INTELIGENTE DE OLVIDOS Y VIGILANCIA */}
      {subTab === "olvidos" && (
        <div className="space-y-4">
          <section className="rounded-2xl border border-[#E7E5DE] bg-white p-4 sm:p-5 space-y-4 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5DE] pb-3">
              <div>
                <h2 className="text-sm font-bold text-[#18181B]">
                  Detector Inteligente de Insumos Olvidados
                </h2>
                <p className="text-xs text-[#71717A]">
                  Cruza la frecuencia real de tus pedidos hist&oacute;ricos y tus insumos
                  vigilados contra el pedido activo del ciclo.
                </p>
              </div>
              <span className="rounded-full bg-[#F6F5F0] border border-[#E7E5DE] px-3 py-1 font-mono text-[10px] font-semibold text-[#52525B]">
                Hoy Canc&uacute;n: {today}
              </span>
            </div>

            {report.forgottenAlerts.length === 0 ? (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 text-center">
                <p className="text-sm font-semibold text-emerald-950">
                  Todo en orden &middot; No se detectan insumos habituales olvidados hoy
                </p>
                <p className="mt-1 text-xs text-emerald-800">
                  Agrega abajo insumos delicados (como Caviar, Trufa, Foie o Wagyu) para
                  que el sistema te avise siempre si pasan m&aacute;s d&iacute;as de su ciclo.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {report.forgottenAlerts.map((al) => (
                  <div
                    key={al.key}
                    className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${
                      al.severity === "critico"
                        ? "border-rose-300 bg-rose-50/55"
                        : "border-amber-300 bg-amber-50/55"
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                            al.severity === "critico"
                              ? "bg-[#E11D48] text-white"
                              : "bg-amber-500 text-white"
                          }`}
                        >
                          {al.isManualWatch ? "Vigilancia Activa" : "Frecuencia Habitual"}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-[#52525B]">
                          Ciclo: cada {al.expectedEveryDays}d
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-[#18181B]">
                        Oye, podr&iacute;a faltarte pedir:{" "}
                        <span className="underline decoration-[#E11D48] decoration-2">
                          {al.productName}
                        </span>
                      </h3>
                      <p className="text-xs leading-relaxed text-[#3F3F46]">
                        {al.message}
                      </p>
                    </div>

                    {canEdit && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            void persistWatchConfig((prev) => ({
                              ...prev,
                              snoozedUntil: {
                                ...prev.snoozedUntil,
                                [al.key]: today,
                              },
                            }))
                          }
                          className="touch-manipulation inline-flex items-center gap-1.5 rounded-full border border-[#18181B] bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#27272A] cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>Ya tengo stock (omitir hoy)</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {report.snoozedAlerts.length > 0 && (
              <div className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] p-3">
                <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[#71717A] mb-2">
                  Omitidos por stock hoy ({report.snoozedAlerts.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {report.snoozedAlerts.map((row) => (
                    <button
                      key={row.key}
                      type="button"
                      onClick={() =>
                        void persistWatchConfig((prev) => {
                          const next = { ...prev.snoozedUntil };
                          delete next[row.key];
                          return { ...prev, snoozedUntil: next };
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-[#E7E5DE] bg-white px-2.5 py-1 text-xs text-[#52525B] hover:text-[#18181B] cursor-pointer"
                    >
                      <span>{row.productName}</span>
                      <X className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Formulario para dar de alta vigilancia manual (ej. Caviar cada 4 dias) */}
          {canEdit && (
            <section className="rounded-2xl border border-[#E7E5DE] bg-white p-4 sm:p-5 space-y-3 shadow-2xs print:hidden">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                  + Vigilar insumo cr&iacute;tico (ej. Caviar, Trufa Negra, Foie, Wagyu)
                </h3>
                <p className="text-xs text-[#71717A]">
                  Fija cada cu&aacute;ntos d&iacute;as m&aacute;ximo debe pedirse un producto clave
                  para que nunca se pase en un cambio de ciclo.
                </p>
              </div>

              <form
                onSubmit={handleAddWatchRule}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-5 space-y-1">
                  <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                    Insumo a vigilar
                  </label>
                  <input
                    type="text"
                    list="warehouse-known-products"
                    required
                    value={watchName}
                    onChange={(e) => setWatchName(e.target.value)}
                    placeholder="Ej. Caviar Ossetra, Mantequilla..."
                    className="min-h-10 w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 text-base sm:text-xs text-[#18181B] focus:border-[#18181B] focus:bg-white focus:outline-none"
                  />
                  <datalist id="warehouse-known-products">
                    {report.cadenceRows.slice(0, 80).map((r) => (
                      <option key={r.key} value={r.productName} />
                    ))}
                  </datalist>
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                    Cada (d&iacute;as)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    required
                    value={watchDays}
                    onChange={(e) => setWatchDays(e.target.value)}
                    className="min-h-10 w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 font-mono text-base sm:text-xs text-[#18181B] focus:border-[#18181B] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2 space-y-1">
                  <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                    Cant. habitual
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={watchQty}
                    onChange={(e) => setWatchQty(e.target.value)}
                    placeholder="Opcional"
                    className="min-h-10 w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 font-mono text-base sm:text-xs text-[#18181B] focus:border-[#18181B] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-1 space-y-1">
                  <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                    Unidad
                  </label>
                  <input
                    type="text"
                    value={watchUnit}
                    onChange={(e) => setWatchUnit(e.target.value)}
                    placeholder="PZ/KG"
                    className="min-h-10 w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 font-mono text-base sm:text-xs uppercase text-[#18181B] focus:border-[#18181B] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    className="touch-manipulation inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 text-xs font-semibold text-white hover:bg-[#27272A] cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Activar alerta</span>
                  </button>
                </div>
              </form>
            </section>
          )}
        </div>
      )}

      {/* VISTA 2: LO QUE MAS SE PIDE CADA CIERTOS DIAS (CADENCIA) */}
      {subTab === "cadencia" && (
        <section className="rounded-2xl border border-[#E7E5DE] bg-white p-4 sm:p-5 space-y-4 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
              {(
                [
                  { id: "todos", label: "Todos" },
                  { id: "diario_ciclo", label: "Cada 1-2 d\u00edas" },
                  { id: "frecuente", label: "Cada 3-5 d\u00edas" },
                  { id: "semanal", label: "Semanal (~7d)" },
                  { id: "vigilados", label: "Vigilados" },
                  { id: "alza_precio", label: "Subieron de precio" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCadenceFilter(f.id)}
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium cursor-pointer ${
                    cadenceFilter === f.id
                      ? "border-[#18181B] bg-[#18181B] text-white"
                      : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B]"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#71717A]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar insumo o c\u00f3digo SAP..."
                className="min-h-9 w-full rounded-full border border-[#E7E5DE] bg-[#FAF9F5] pl-8 pr-3 text-base sm:text-xs text-[#18181B] focus:border-[#18181B] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  <th className="py-2.5 px-3">Insumo</th>
                  <th className="py-2.5 px-2.5 text-center">Pedidos</th>
                  <th className="py-2.5 px-2.5">Frecuencia Habitual</th>
                  <th className="py-2.5 px-2.5">&Uacute;ltimo Pedido</th>
                  <th className="py-2.5 px-2.5 text-right">Cant. Prom.</th>
                  <th className="py-2.5 px-2.5 text-right">&Uacute;ltimo Costo</th>
                  <th className="py-2.5 px-2.5 text-right">Gasto Surtido</th>
                  <th className="py-2.5 px-2.5 text-center print:hidden">Alerta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E5DE]">
                {filteredCadenceRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-[#71717A]">
                      No hay insumos que coincidan con este filtro.
                    </td>
                  </tr>
                ) : (
                  filteredCadenceRows.map((row) => (
                    <tr key={row.key} className="hover:bg-[#FAF9F5]/80">
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[#18181B]">
                            {row.productName}
                          </span>
                          {row.inActiveCycleOrder && (
                            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.2 font-mono text-[9px] font-semibold text-emerald-800">
                              En pedido actual
                            </span>
                          )}
                          {row.priceDeltaPct !== null && row.priceDeltaPct >= 5 && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.2 font-mono text-[9px] font-bold text-rose-700">
                              <TrendingUp className="h-2.5 w-2.5" />
                              +{row.priceDeltaPct}%
                            </span>
                          )}
                        </div>
                        {(row.materialCode || row.segment) && (
                          <p className="font-mono text-[10px] text-[#71717A]">
                            {[row.materialCode, row.segment]
                              .filter(Boolean)
                              .join(" \u00b7 ")}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-center font-mono font-bold">
                        {row.timesOrdered}
                      </td>
                      <td className="py-2.5 px-2.5">
                        <span className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#18181B]">
                          {row.cadenceLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 font-mono text-[11px]">
                        {row.lastOrderedDate ? (
                          <span>
                            {formatShortDateEs(row.lastOrderedDate)}{" "}
                            <span className="text-[#71717A]">
                              ({row.daysSinceLastOrder === 0
                                ? "hoy"
                                : `hace ${row.daysSinceLastOrder}d`})
                            </span>
                          </span>
                        ) : (
                          "\u2014"
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono">
                        {row.avgQty !== null
                          ? `${row.avgQty} ${row.unit}`
                          : "\u2014"}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono">
                        {formatMoney(row.latestUnitPrice)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                        {formatMoney(row.totalDeliveredSpend)}
                      </td>
                      <td className="py-2.5 px-2.5 text-center print:hidden">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => toggleRowWatch(row)}
                            title={
                              row.isWatched
                                ? `Vigilado cada ${row.watchMaxDays}d (clic para quitar)`
                                : "Activar alerta si se olvida pedir"
                            }
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[10px] font-semibold cursor-pointer ${
                              row.isWatched
                                ? "border-[#E11D48] bg-rose-50 text-[#BE123C]"
                                : "border-[#E7E5DE] bg-white text-[#52525B] hover:border-[#18181B]"
                            }`}
                          >
                            {row.isWatched ? (
                              <>
                                <Bell className="h-3 w-3" />
                                <span>{row.watchMaxDays}d</span>
                              </>
                            ) : (
                              <>
                                <BellOff className="h-3 w-3" />
                                <span>Vigilar</span>
                              </>
                            )}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* VISTA 3: HISTORICO PEDIDO VS GENERADO (POR CICLO Y POR DIA) */}
      {subTab === "finanzas" && (
        <div className="space-y-4">
          {/* Grafica comparativa diaria: Surtido Prorrateado vs Tope Presupuesto $1400xPAX */}
          <section className="rounded-2xl border border-[#E7E5DE] bg-white p-5 space-y-3 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-[#18181B]">
                <BarChart3 className="h-4 w-4 text-[#E11D48]" />
                <span>
                  Gasto Surtido Prorrateado vs. Presupuesto ($
                  {WAREHOUSE_BUDGET_PER_PAX.toLocaleString("es-MX")} &times; PAX)
                </span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[10px] text-[#52525B]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-xs bg-[#18181B]" /> Surtido
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-xs bg-emerald-300" /> Tope
                  $1,400&times;PAX
                </span>
              </div>
            </div>

            {report.dailyLedger.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#71717A]">
                Sin registros en este rango de fechas.
              </p>
            ) : (
              <div className="flex h-44 items-end gap-2.5 overflow-x-auto border-b border-[#E7E5DE] pt-6 pb-2">
                {report.dailyLedger.map((d) => {
                  const costH = Math.max(
                    4,
                    Math.round((d.deliveredProrated / maxChartValue) * 100)
                  );
                  const budH = Math.max(
                    4,
                    Math.round((d.budgetAllowed / maxChartValue) * 100)
                  );
                  const over =
                    d.budgetAllowed > 0 && d.deliveredProrated > d.budgetAllowed;
                  return (
                    <div
                      key={d.date}
                      className="flex min-w-[52px] flex-1 flex-col items-center gap-1"
                    >
                      <span className="font-mono text-[9px] text-[#52525B] tabular-nums">
                        {formatCompactMoney(d.deliveredProrated)}
                      </span>
                      <div className="flex h-28 w-full items-end justify-center gap-1">
                        <div
                          style={{ height: `${costH}%` }}
                          title={`Surtido: ${formatMoney(d.deliveredProrated)}`}
                          className={`w-3.5 rounded-t-md ${
                            over ? "bg-[#E11D48]" : "bg-[#18181B]"
                          }`}
                        />
                        <div
                          style={{ height: `${budH}%` }}
                          title={`Presupuesto (${d.pax} PAX): ${formatMoney(
                            d.budgetAllowed
                          )}`}
                          className="w-3.5 rounded-t-md bg-emerald-300/90"
                        />
                      </div>
                      <span className="font-mono text-[9px] text-[#71717A]">
                        {formatShortDateEs(d.date)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Tabla por Bloque / Ciclo de Cobertura (Lun-Mar, Mie-Jue, Vie-Sab, Dom) */}
          <section className="rounded-2xl border border-[#E7E5DE] bg-white overflow-x-auto shadow-2xs">
            <div className="border-b border-[#E7E5DE] px-4 py-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                Bloques de Pedido por Cobertura (Lo Pedido vs. Lo Generado en su Ciclo)
              </h3>
            </div>
            <table className="w-full min-w-[780px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  <th className="py-2.5 px-3">Surtido / Cobertura</th>
                  <th className="py-2.5 px-2.5 text-right">Pedido SAP</th>
                  <th className="py-2.5 px-2.5 text-right">Surtido Real</th>
                  <th className="py-2.5 px-2.5 text-center">PAX Bloque</th>
                  <th className="py-2.5 px-2.5 text-right">Presupuesto ($1,400)</th>
                  <th className="py-2.5 px-2.5 text-right">Saldo Bloque</th>
                  <th className="py-2.5 px-2.5 text-right">Alimentos Generados</th>
                  <th className="py-2.5 px-3 text-right">% Costo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E5DE]">
                {report.orderCycles.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-6 text-center text-[#71717A]">
                      Sin pedidos registrados en este periodo.
                    </td>
                  </tr>
                ) : (
                  report.orderCycles.map((cy) => (
                    <tr key={cy.orderId} className="hover:bg-[#FAF9F5]">
                      <td className="py-2.5 px-3">
                        <p className="font-mono font-semibold text-[#18181B]">
                          {formatShortDateEs(cy.deliveryDate)}
                          {cy.coverageDays > 1
                            ? ` \u2192 ${formatShortDateEs(cy.coverageEnd)}`
                            : ""}{" "}
                          <span className="text-[10px] text-[#71717A]">
                            ({cy.coverageDays}d)
                          </span>
                        </p>
                        <p className="text-[11px] text-[#71717A]">
                          {cy.itemsCount} insumos
                          {cy.stockoutItemsCount > 0
                            ? ` \u00b7 ${cy.stockoutItemsCount} sin exist.`
                            : ""}
                        </p>
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono">
                        {formatMoney(cy.requestedTotal)}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                        {formatMoney(cy.deliveredTotal)}
                      </td>
                      <td className="py-2.5 px-2.5 text-center font-mono">
                        {cy.blockPax}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono">
                        {formatMoney(cy.blockBudget)}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 text-right font-mono font-semibold ${
                          cy.blockBudget > 0 && cy.blockBudgetVariance < 0
                            ? "text-rose-700"
                            : "text-emerald-800"
                        }`}
                      >
                        {cy.blockBudget > 0
                          ? `${cy.blockBudgetVariance >= 0 ? "+" : ""}${formatMoney(
                              cy.blockBudgetVariance
                            )}`
                          : "\u2014"}
                      </td>
                      <td className="py-2.5 px-2.5 text-right font-mono">
                        {cy.blockFoodRevenue > 0
                          ? formatMoney(cy.blockFoodRevenue)
                          : "\u2014"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-bold">
                        {cy.blockFoodCostPct !== null
                          ? `${cy.blockFoodCostPct}%`
                          : "\u2014"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>

          {/* Tabla Diaria Prorrateada */}
          <section className="rounded-2xl border border-[#E7E5DE] bg-white overflow-x-auto shadow-2xs">
            <div className="border-b border-[#E7E5DE] px-4 py-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                Detalle Diario Prorrateado
              </h3>
            </div>
            <table className="w-full min-w-[760px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  <th className="py-2.5 px-3">Fecha</th>
                  <th className="py-2.5 px-2.5 text-center">PAX</th>
                  <th className="py-2.5 px-2.5 text-right">Surtido Asignado</th>
                  <th className="py-2.5 px-2.5 text-right">Tope ($1,400&times;PAX)</th>
                  <th className="py-2.5 px-2.5 text-right">Saldo D&iacute;a</th>
                  <th className="py-2.5 px-2.5 text-right">Costo / PAX</th>
                  <th className="py-2.5 px-2.5 text-right">Venta Alimentos</th>
                  <th className="py-2.5 px-3 text-right">% Costo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E5DE]">
                {report.dailyLedger.map((d) => (
                  <tr key={d.date} className="hover:bg-[#FAF9F5]">
                    <td className="py-2.5 px-3 font-mono">
                      <span className="font-semibold">{formatShortDateEs(d.date)}</span>{" "}
                      <span className="text-[10px] uppercase text-[#71717A]">
                        ({d.revenueSource === "comandas" ? "reserva" : d.revenueSource})
                      </span>
                    </td>
                    <td className="py-2.5 px-2.5 text-center font-mono">{d.pax}</td>
                    <td className="py-2.5 px-2.5 text-right font-mono font-semibold">
                      {formatMoney(d.deliveredProrated)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono">
                      {formatMoney(d.budgetAllowed)}
                    </td>
                    <td
                      className={`py-2.5 px-2.5 text-right font-mono font-semibold ${
                        d.budgetAllowed > 0 && d.budgetVariance < 0
                          ? "text-rose-700"
                          : "text-emerald-800"
                      }`}
                    >
                      {d.budgetAllowed > 0
                        ? `${d.budgetVariance >= 0 ? "+" : ""}${formatMoney(
                            d.budgetVariance
                          )}`
                        : "\u2014"}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono">
                      {d.costPerPax !== null ? formatMoney(d.costPerPax) : "\u2014"}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono">
                      {d.foodRevenue > 0 ? formatMoney(d.foodRevenue) : "\u2014"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-bold">
                      {d.foodCostPct !== null ? `${d.foodCostPct}%` : "\u2014"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* VISTA 4: PARETO DE GASTO E INSUMOS CON MAS FALTANTES */}
      {subTab === "pareto" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <section className="rounded-2xl border border-[#E7E5DE] bg-white p-4 sm:p-5 space-y-3 shadow-2xs">
            <div className="flex items-center gap-2 border-b border-[#E7E5DE] pb-2.5">
              <Package className="h-4 w-4 text-[#18181B]" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                Top Insumos por Impacto en Presupuesto
              </h3>
            </div>
            {report.topSpendRows.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#71717A]">
                A&uacute;n no hay importes por partida capturados en este rango.
              </p>
            ) : (
              <div className="space-y-2.5">
                {report.topSpendRows.slice(0, 12).map((row) => (
                  <div key={row.key} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#18181B] truncate">
                        {row.productName}
                      </span>
                      <span className="shrink-0 font-mono text-[#18181B]">
                        <strong>{formatMoney(row.totalDeliveredSpend)}</strong>{" "}
                        <span className="text-[10px] text-[#71717A]">
                          ({row.spendSharePct}%)
                        </span>
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#EFECE4]">
                      <div
                        style={{
                          width: `${Math.min(100, Math.max(4, row.spendSharePct))}%`,
                        }}
                        className="h-full rounded-full bg-[#18181B]"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-[#E7E5DE] bg-white p-4 sm:p-5 space-y-3 shadow-2xs">
            <div className="flex items-center gap-2 border-b border-[#E7E5DE] pb-2.5">
              <AlertTriangle className="h-4 w-4 text-[#E11D48]" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#18181B]">
                Insumos con Mayor Desabasto (Sin Existencia / Parcial)
              </h3>
            </div>
            {report.topStockoutRows.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#71717A]">
                Sin faltantes ni entregas parciales registradas.
              </p>
            ) : (
              <div className="divide-y divide-[#E7E5DE] text-xs">
                {report.topStockoutRows.map((row) => (
                  <div
                    key={row.key}
                    className="flex items-center justify-between gap-2 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#18181B] truncate">
                        {row.productName}
                      </p>
                      <p className="font-mono text-[10px] text-[#71717A]">
                        Surtido efectivo: {row.fillRatePct}% ({row.timesOrdered} pedidos)
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                      {row.stockoutCount > 0 && (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-800">
                          {row.stockoutCount} sin exist.
                        </span>
                      )}
                      {row.partialCount > 0 && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-bold text-amber-900">
                          {row.partialCount} parcial
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}