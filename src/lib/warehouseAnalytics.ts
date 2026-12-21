import {
  normalizeCashReportRow,
  normalizeClosureRow,
  unpackShiftComandasRows,
} from "@/lib/closureNormalizer";
import { shiftISODate } from "@/lib/timezone";

export const WAREHOUSE_BUDGET_PER_PAX = 1400;

export interface AnalyticsOrderInput {
  id: string;
  order_date: string;
  loaded_date: string | null;
  delivery_date: string | null;
  coverage_start: string | null;
  coverage_end: string | null;
  coverage_days: number | null;
  order_total_amount: number | null;
  delivered_total_amount: number | null;
  title: string;
  area: string;
}

export interface AnalyticsItemInput {
  id: string;
  order_id: string;
  product_name: string;
  requested_qty: number | null;
  unit: string;
  status: string;
  unit_price: number | null;
  line_total: number | null;
  material_code: string | null;
  segment: string | null;
  received_qty: string | null;
  status_note: string | null;
}

export interface WarehouseWatchRule {
  key: string;
  label: string;
  maxDays: number;
  expectedQty?: number | null;
  unit?: string;
}

export interface WarehouseWatchConfig {
  rules: Record<string, WarehouseWatchRule>;
  snoozedUntil: Record<string, string>;
}

export interface ProductCadenceRow {
  key: string;
  productName: string;
  materialCode: string | null;
  segment: string | null;
  unit: string;
  timesOrdered: number;
  typicalIntervalDays: number | null;
  cadenceBucket: "diario_ciclo" | "frecuente" | "semanal" | "ocasional";
  cadenceLabel: string;
  lastOrderedDate: string | null;
  daysSinceLastOrder: number | null;
  avgQty: number | null;
  totalRequestedQty: number;
  latestUnitPrice: number | null;
  previousUnitPrice: number | null;
  priceDeltaPct: number | null;
  totalRequestedSpend: number;
  totalDeliveredSpend: number;
  lostStockoutSpend: number;
  deliveredCount: number;
  partialCount: number;
  stockoutCount: number;
  fillRatePct: number;
  inActiveCycleOrder: boolean;
  isWatched: boolean;
  watchMaxDays: number | null;
  isSnoozedToday: boolean;
}

export interface ForgottenItemAlert {
  key: string;
  productName: string;
  severity: "critico" | "atencion";
  isManualWatch: boolean;
  expectedEveryDays: number;
  daysSinceLastOrder: number | null;
  lastOrderedDate: string | null;
  avgQty: number | null;
  unit: string;
  missingFromActiveOrder: boolean;
  message: string;
}

export interface DailyWarehouseLedgerRow {
  date: string;
  pax: number;
  revenueSource: "cierre" | "caja" | "comandas" | "sin_registro";
  foodRevenue: number;
  totalRevenue: number;
  budgetAllowed: number;
  requestedProrated: number;
  deliveredProrated: number;
  budgetVariance: number;
  budgetUsagePct: number | null;
  costPerPax: number | null;
  foodCostPct: number | null;
  grossFoodMargin: number | null;
  coveringOrdersCount: number;
}

export interface OrderCycleLedgerRow {
  orderId: string;
  title: string;
  loadedDate: string;
  deliveryDate: string;
  coverageEnd: string;
  coverageDays: number;
  coveredDates: string[];
  itemsCount: number;
  stockoutItemsCount: number;
  partialItemsCount: number;
  requestedTotal: number;
  deliveredTotal: number;
  unfulfilledAmount: number;
  blockPax: number;
  blockClosedDays: number;
  blockBudget: number;
  blockBudgetVariance: number;
  blockFoodRevenue: number;
  blockFoodCostPct: number | null;
}

export interface WarehouseIntelligenceReport {
  kpis: {
    ordersCount: number;
    requestedTotal: number;
    deliveredTotal: number;
    unfulfilledTotal: number;
    periodPax: number;
    budgetAllowed: number;
    budgetVariance: number;
    budgetUsagePct: number | null;
    costPerPax: number | null;
    foodRevenueTotal: number;
    totalRevenue: number;
    deliveredOnClosedRevenueDays: number;
    foodCostPct: number | null;
    grossFoodMargin: number;
    totalLineItems: number;
    deliveredItems: number;
    partialItems: number;
    stockoutItems: number;
    pendingItems: number;
    fillRatePct: number | null;
    hasFinancialRows: boolean;
  };
  forgottenAlerts: ForgottenItemAlert[];
  snoozedAlerts: ProductCadenceRow[];
  cadenceRows: ProductCadenceRow[];
  topSpendRows: Array<ProductCadenceRow & { spendSharePct: number }>;
  topStockoutRows: ProductCadenceRow[];
  dailyLedger: DailyWarehouseLedgerRow[];
  orderCycles: OrderCycleLedgerRow[];
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function normalizeWarehouseProductKey(
  rawName: string,
  materialCode?: string | null
): string {
  const cleanCode = (materialCode ?? "").trim().toUpperCase();
  const cleanName = (rawName ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (cleanCode && cleanCode.length >= 3) {
    return `sap_${cleanCode}`;
  }
  return cleanName || "insumo";
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T12:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
}

function inferCoverageDays(startIso: string, explicitDays: number | null): number {
  if (explicitDays && Number.isFinite(explicitDays) && explicitDays >= 1) {
    return Math.min(14, Math.round(explicitDays));
  }
  const parsed = Date.parse(`${startIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return 2;
  const dow = new Date(parsed).getUTCDay();
  return dow === 0 ? 1 : 2;
}

function computeItemMoney(item: AnalyticsItemInput): {
  requested: number;
  delivered: number;
} {
  const reqQty =
    item.requested_qty !== null && Number.isFinite(Number(item.requested_qty))
      ? Math.max(0, Number(item.requested_qty))
      : null;
  const unitPrice =
    item.unit_price !== null && Number.isFinite(Number(item.unit_price))
      ? Math.max(0, Number(item.unit_price))
      : null;
  const lineTotal =
    item.line_total !== null && Number.isFinite(Number(item.line_total))
      ? Math.max(0, Number(item.line_total))
      : null;

  const requested =
    lineTotal !== null && lineTotal > 0
      ? lineTotal
      : reqQty !== null && unitPrice !== null
        ? round2(reqQty * unitPrice)
        : 0;

  if (item.status === "SIN_EXISTENCIA") {
    return { requested, delivered: 0 };
  }

  if (item.status === "PARCIAL") {
    const recNum =
      item.received_qty && /^\d+(\.\d+)?$/.test(item.received_qty.trim())
        ? Number(item.received_qty.trim())
        : null;
    if (recNum !== null && unitPrice !== null) {
      return { requested, delivered: round2(recNum * unitPrice) };
    }
    if (recNum !== null && reqQty !== null && reqQty > 0 && requested > 0) {
      return {
        requested,
        delivered: round2(Math.min(1, recNum / reqQty) * requested),
      };
    }
    return { requested, delivered: requested };
  }

  return { requested, delivered: requested };
}

export function parseWatchConfig(raw: unknown): WarehouseWatchConfig {
  const empty: WarehouseWatchConfig = { rules: {}, snoozedUntil: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  const rec = raw as Record<string, unknown>;

  const rules: Record<string, WarehouseWatchRule> = {};
  if (rec.rules && typeof rec.rules === "object" && !Array.isArray(rec.rules)) {
    for (const [k, v] of Object.entries(rec.rules as Record<string, unknown>)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) continue;
      const r = v as Record<string, unknown>;
      const label = typeof r.label === "string" ? r.label.trim() : "";
      const maxDays = Math.max(1, Math.min(60, Math.round(Number(r.maxDays) || 4)));
      if (!label) continue;
      rules[k] = {
        key: k,
        label,
        maxDays,
        expectedQty:
          r.expectedQty !== null && r.expectedQty !== undefined && Number(r.expectedQty) > 0
            ? Number(r.expectedQty)
            : null,
        unit: typeof r.unit === "string" ? r.unit : "",
      };
    }
  }

  const snoozedUntil: Record<string, string> = {};
  if (
    rec.snoozedUntil &&
    typeof rec.snoozedUntil === "object" &&
    !Array.isArray(rec.snoozedUntil)
  ) {
    for (const [k, v] of Object.entries(
      rec.snoozedUntil as Record<string, unknown>
    )) {
      if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        snoozedUntil[k] = v;
      }
    }
  }

  return { rules, snoozedUntil };
}

export function computeWarehouseIntelligence({
  orders,
  items,
  closureRows,
  cashReportRows,
  shiftComandaRows,
  watchConfig,
  today,
  fromDate,
  toDate,
  showAllDates,
}: {
  orders: AnalyticsOrderInput[];
  items: AnalyticsItemInput[];
  closureRows: Array<Record<string, unknown>>;
  cashReportRows: Array<Record<string, unknown>>;
  shiftComandaRows: Array<Record<string, unknown>>;
  watchConfig: WarehouseWatchConfig;
  today: string;
  fromDate: string;
  toDate: string;
  showAllDates: boolean;
}): WarehouseIntelligenceReport {
  const itemsByOrder = new Map<string, AnalyticsItemInput[]>();
  for (const it of items) {
    const list = itemsByOrder.get(it.order_id) ?? [];
    list.push(it);
    itemsByOrder.set(it.order_id, list);
  }

  // 1. Consolidar ingresos y PAX por fecha (Cierre Diario > Caja > Comandas abiertas)
  const closuresByDate = new Map<
    string,
    { pax: number; alimentos: number; total: number; updatedAt: string }
  >();
  for (const raw of closureRows) {
    const norm = normalizeClosureRow(raw);
    if (norm.date.length !== 10) continue;
    const prev = closuresByDate.get(norm.date);
    if (
      !prev ||
      (norm.total > 0 && prev.total === 0) ||
      norm.updated_at > prev.updatedAt
    ) {
      closuresByDate.set(norm.date, {
        pax: norm.pax,
        alimentos: norm.alimentos,
        total: norm.total,
        updatedAt: norm.updated_at,
      });
    }
  }

  const cashByDateTurno = new Map<
    string,
    { date: string; pax: number; alimentos: number; total: number }
  >();
  for (const raw of cashReportRows) {
    const norm = normalizeCashReportRow(raw);
    if (norm.date.length !== 10) continue;
    const key = `${norm.date}|${norm.turno}`;
    cashByDateTurno.set(key, {
      date: norm.date,
      pax: norm.pax_total,
      alimentos: norm.total_alimentos,
      total: norm.total_general,
    });
  }
  const cashByDate = new Map<
    string,
    { pax: number; alimentos: number; total: number }
  >();
  for (const entry of cashByDateTurno.values()) {
    const cur = cashByDate.get(entry.date) ?? { pax: 0, alimentos: 0, total: 0 };
    cur.pax += entry.pax;
    cur.alimentos += entry.alimentos;
    cur.total += entry.total;
    cashByDate.set(entry.date, cur);
  }

  const unpackedComandas = unpackShiftComandasRows(shiftComandaRows, today);
  const comandasPaxByDate = new Map<string, number>();
  for (const c of unpackedComandas) {
    const d = (c.fecha || c.service_date || "").slice(0, 10);
    if (d.length !== 10) continue;
    comandasPaxByDate.set(d, (comandasPaxByDate.get(d) ?? 0) + (Number(c.pax) || 0));
  }

  const getDayGenerated = (date: string) => {
    const cl = closuresByDate.get(date);
    if (cl && (cl.total > 0 || cl.pax > 0 || cl.alimentos > 0)) {
      return {
        pax: cl.pax,
        foodRevenue: cl.alimentos,
        totalRevenue: cl.total,
        source: "cierre" as const,
      };
    }
    const ca = cashByDate.get(date);
    if (ca && (ca.total > 0 || ca.pax > 0 || ca.alimentos > 0)) {
      return {
        pax: ca.pax,
        foodRevenue: ca.alimentos,
        totalRevenue: ca.total,
        source: "caja" as const,
      };
    }
    const cp = comandasPaxByDate.get(date);
    if (cp && cp > 0) {
      return {
        pax: cp,
        foodRevenue: 0,
        totalRevenue: 0,
        source: "comandas" as const,
      };
    }
    return {
      pax: 0,
      foodRevenue: 0,
      totalRevenue: 0,
      source: "sin_registro" as const,
    };
  };

  // 2. Calcular cobertura y montos de cada pedido
  interface EnrichedOrder {
    order: AnalyticsOrderInput;
    orderItems: AnalyticsItemInput[];
    anchorDate: string;
    loadedDate: string;
    coverageEnd: string;
    coverageDays: number;
    coveredDates: string[];
    requestedTotal: number;
    deliveredTotal: number;
    stockoutCount: number;
    partialCount: number;
  }

  const enrichedOrders: EnrichedOrder[] = orders
    .map((order) => {
      const orderItems = itemsByOrder.get(order.id) ?? [];
      const anchorDate = (
        order.coverage_start ||
        order.delivery_date ||
        order.order_date ||
        order.loaded_date ||
        today
      ).slice(0, 10);
      const loadedDate = (order.loaded_date || order.order_date || anchorDate).slice(
        0,
        10
      );
      const explicitSpan =
        order.coverage_start &&
        order.coverage_end &&
        order.coverage_end >= order.coverage_start
          ? daysBetweenIso(order.coverage_start, order.coverage_end) + 1
          : null;
      const coverageDays = inferCoverageDays(
        anchorDate,
        order.coverage_days ?? explicitSpan
      );
      const coveredDates: string[] = [];
      for (let d = 0; d < coverageDays; d += 1) {
        coveredDates.push(shiftISODate(anchorDate, d));
      }
      const coverageEnd = coveredDates[coveredDates.length - 1] ?? anchorDate;

      let itemsReqSum = 0;
      let itemsDelSum = 0;
      let stockoutCount = 0;
      let partialCount = 0;
      let deliveredOrPendingUnits = 0;

      for (const it of orderItems) {
        const m = computeItemMoney(it);
        itemsReqSum += m.requested;
        itemsDelSum += m.delivered;
        if (it.status === "SIN_EXISTENCIA") {
          stockoutCount += 1;
        } else if (it.status === "PARCIAL") {
          partialCount += 1;
          deliveredOrPendingUnits += 0.5;
        } else {
          deliveredOrPendingUnits += 1;
        }
      }

      const headerReq =
        order.order_total_amount !== null && Number(order.order_total_amount) > 0
          ? Number(order.order_total_amount)
          : 0;
      const headerDel =
        order.delivered_total_amount !== null &&
        Number(order.delivered_total_amount) > 0
          ? Number(order.delivered_total_amount)
          : 0;

      const requestedTotal = round2(headerReq > 0 ? headerReq : itemsReqSum);
      let deliveredTotal = 0;
      if (headerDel > 0) {
        deliveredTotal = round2(headerDel);
      } else if (itemsReqSum > 0) {
        deliveredTotal = round2(itemsDelSum);
      } else if (headerReq > 0) {
        const ratio =
          orderItems.length > 0 ? deliveredOrPendingUnits / orderItems.length : 1;
        deliveredTotal = round2(headerReq * ratio);
      }

      return {
        order,
        orderItems,
        anchorDate,
        loadedDate,
        coverageEnd,
        coverageDays,
        coveredDates,
        requestedTotal,
        deliveredTotal,
        stockoutCount,
        partialCount,
      };
    })
    .sort((a, b) => a.anchorDate.localeCompare(b.anchorDate));

  // 3. Motor de Cadencia e Inteligencia de Olvidos (usa TODO el historial)
  const activeCycleOrders = enrichedOrders.filter(
    (eo) => eo.coverageEnd >= today || eo.loadedDate === today || eo.anchorDate >= today
  );
  const hasAnyActiveCycleOrder = activeCycleOrders.length > 0;
  const activeCycleProductKeys = new Set<string>();
  for (const eo of activeCycleOrders) {
    for (const it of eo.orderItems) {
      activeCycleProductKeys.add(
        normalizeWarehouseProductKey(it.product_name, it.material_code)
      );
    }
  }

  interface ProductAccumulator {
    key: string;
    productName: string;
    materialCode: string | null;
    segment: string | null;
    unit: string;
    datesSet: Set<string>;
    qtyValues: number[];
    totalQty: number;
    priceHistory: Array<{ date: string; price: number }>;
    totalReqSpend: number;
    totalDelSpend: number;
    deliveredCount: number;
    partialCount: number;
    stockoutCount: number;
    totalInstances: number;
  }

  const productMap = new Map<string, ProductAccumulator>();
  const nameToKeyLookup = new Map<string, string>();

  for (const eo of enrichedOrders) {
    for (const it of eo.orderItems) {
      const key = normalizeWarehouseProductKey(it.product_name, it.material_code);
      const plainNorm = normalizeWarehouseProductKey(it.product_name, null);
      nameToKeyLookup.set(plainNorm, key);

      const cur: ProductAccumulator = productMap.get(key) ?? {
        key,
        productName: it.product_name.trim() || "Insumo",
        materialCode: it.material_code ?? null,
        segment: it.segment ?? null,
        unit: (it.unit ?? "").trim(),
        datesSet: new Set<string>(),
        qtyValues: [],
        totalQty: 0,
        priceHistory: [],
        totalReqSpend: 0,
        totalDelSpend: 0,
        deliveredCount: 0,
        partialCount: 0,
        stockoutCount: 0,
        totalInstances: 0,
      };

      if (it.product_name.trim()) cur.productName = it.product_name.trim();
      if (it.material_code) cur.materialCode = it.material_code;
      if (it.segment) cur.segment = it.segment;
      if (it.unit?.trim()) cur.unit = it.unit.trim();

      cur.datesSet.add(eo.anchorDate);
      cur.totalInstances += 1;

      if (it.requested_qty !== null && Number(it.requested_qty) > 0) {
        const q = Number(it.requested_qty);
        cur.qtyValues.push(q);
        cur.totalQty = round2(cur.totalQty + q);
      }

      if (it.unit_price !== null && Number(it.unit_price) > 0) {
        cur.priceHistory.push({
          date: eo.anchorDate,
          price: Number(it.unit_price),
        });
      }

      const money = computeItemMoney(it);
      cur.totalReqSpend = round2(cur.totalReqSpend + money.requested);
      cur.totalDelSpend = round2(cur.totalDelSpend + money.delivered);

      if (it.status === "ENTREGADO") cur.deliveredCount += 1;
      else if (it.status === "PARCIAL") cur.partialCount += 1;
      else if (it.status === "SIN_EXISTENCIA") cur.stockoutCount += 1;

      productMap.set(key, cur);
    }
  }

  // Asegurar que reglas de vigilancia manual aparezcan aunque aun no tengan pedidos previos
  for (const rule of Object.values(watchConfig.rules)) {
    const matchedKey =
      productMap.has(rule.key)
        ? rule.key
        : nameToKeyLookup.get(normalizeWarehouseProductKey(rule.label, null)) ??
          rule.key;
    if (!productMap.has(matchedKey)) {
      productMap.set(matchedKey, {
        key: matchedKey,
        productName: rule.label,
        materialCode: null,
        segment: null,
        unit: rule.unit ?? "",
        datesSet: new Set<string>(),
        qtyValues: rule.expectedQty ? [rule.expectedQty] : [],
        totalQty: 0,
        priceHistory: [],
        totalReqSpend: 0,
        totalDelSpend: 0,
        deliveredCount: 0,
        partialCount: 0,
        stockoutCount: 0,
        totalInstances: 0,
      });
    }
  }

  const cadenceRows: ProductCadenceRow[] = [];
  const forgottenAlerts: ForgottenItemAlert[] = [];
  const snoozedAlerts: ProductCadenceRow[] = [];

  for (const acc of productMap.values()) {
    const sortedDates = [...acc.datesSet].sort((a, b) => a.localeCompare(b));
    const intervals: number[] = [];
    for (let i = 1; i < sortedDates.length; i += 1) {
      const diff = daysBetweenIso(sortedDates[i - 1], sortedDates[i]);
      if (diff >= 1) intervals.push(diff);
    }

    const plainKey = normalizeWarehouseProductKey(acc.productName, null);
    const watchRule =
      watchConfig.rules[acc.key] ?? watchConfig.rules[plainKey] ?? null;
    const snoozeDate =
      watchConfig.snoozedUntil[acc.key] ??
      watchConfig.snoozedUntil[plainKey] ??
      "";
    const isSnoozedToday = Boolean(snoozeDate && snoozeDate >= today);

    const medianDays = computeMedian(intervals);
    const typicalIntervalDays = watchRule
      ? watchRule.maxDays
      : medianDays !== null
        ? Math.max(1, Math.min(30, Math.round(medianDays)))
        : null;

    let cadenceBucket: ProductCadenceRow["cadenceBucket"] = "ocasional";
    let cadenceLabel = "Pedido puntual";
    if (typicalIntervalDays !== null) {
      if (typicalIntervalDays <= 2) {
        cadenceBucket = "diario_ciclo";
        cadenceLabel =
          typicalIntervalDays === 1 ? "Diario (cada 1d)" : "Cada ciclo (~2d)";
      } else if (typicalIntervalDays <= 5) {
        cadenceBucket = "frecuente";
        cadenceLabel = `Cada ~${typicalIntervalDays} d\u00edas`;
      } else if (typicalIntervalDays <= 9) {
        cadenceBucket = "semanal";
        cadenceLabel = `Semanal (~${typicalIntervalDays}d)`;
      } else {
        cadenceBucket = "ocasional";
        cadenceLabel = `Cada ~${typicalIntervalDays} d\u00edas`;
      }
    }

    const lastOrderedDate =
      sortedDates.length > 0 ? sortedDates[sortedDates.length - 1] : null;
    const daysSinceLastOrder =
      lastOrderedDate !== null
        ? Math.max(0, daysBetweenIso(lastOrderedDate, today))
        : null;

    const avgQty =
      acc.qtyValues.length > 0
        ? Math.round(
            (acc.qtyValues.reduce((s, v) => s + v, 0) / acc.qtyValues.length) *
              100
          ) / 100
        : watchRule?.expectedQty ?? null;

    const sortedPrices = [...acc.priceHistory].sort((a, b) =>
      a.date.localeCompare(b.date)
    );
    const latestUnitPrice =
      sortedPrices.length > 0
        ? sortedPrices[sortedPrices.length - 1].price
        : null;
    const previousUnitPrice =
      sortedPrices.length >= 2
        ? sortedPrices[sortedPrices.length - 2].price
        : null;
    const priceDeltaPct =
      latestUnitPrice !== null &&
      previousUnitPrice !== null &&
      previousUnitPrice > 0 &&
      latestUnitPrice !== previousUnitPrice
        ? Math.round(
            ((latestUnitPrice - previousUnitPrice) / previousUnitPrice) * 1000
          ) / 10
        : null;

    const evaluatedInstances =
      acc.deliveredCount + acc.partialCount + acc.stockoutCount;
    const fillRatePct =
      evaluatedInstances > 0
        ? Math.round(
            ((acc.deliveredCount + acc.partialCount * 0.5) /
              evaluatedInstances) *
              100
          )
        : 100;

    const inActiveCycleOrder =
      activeCycleProductKeys.has(acc.key) ||
      activeCycleProductKeys.has(plainKey);

    const row: ProductCadenceRow = {
      key: acc.key,
      productName: acc.productName,
      materialCode: acc.materialCode,
      segment: acc.segment,
      unit: acc.unit,
      timesOrdered: sortedDates.length,
      typicalIntervalDays,
      cadenceBucket,
      cadenceLabel,
      lastOrderedDate,
      daysSinceLastOrder,
      avgQty,
      totalRequestedQty: acc.totalQty,
      latestUnitPrice,
      previousUnitPrice,
      priceDeltaPct,
      totalRequestedSpend: acc.totalReqSpend,
      totalDeliveredSpend: acc.totalDelSpend,
      lostStockoutSpend: round2(
        Math.max(0, acc.totalReqSpend - acc.totalDelSpend)
      ),
      deliveredCount: acc.deliveredCount,
      partialCount: acc.partialCount,
      stockoutCount: acc.stockoutCount,
      fillRatePct,
      inActiveCycleOrder,
      isWatched: Boolean(watchRule),
      watchMaxDays: watchRule?.maxDays ?? null,
      isSnoozedToday,
    };
    cadenceRows.push(row);

    // Evaluar si debe disparar alerta de "Oye, se te puede estar olvidando pedir..."
    if (!inActiveCycleOrder && typicalIntervalDays !== null) {
      const isManual = Boolean(watchRule);
      const enoughAutoHistory =
        sortedDates.length >= 3 ||
        (sortedDates.length >= 2 && typicalIntervalDays <= 5);
      const notRetired =
        isManual ||
        (daysSinceLastOrder !== null &&
          daysSinceLastOrder <= Math.max(24, typicalIntervalDays * 4));

      const overdueThreshold = isManual
        ? typicalIntervalDays
        : hasAnyActiveCycleOrder
          ? typicalIntervalDays
          : Math.max(typicalIntervalDays + 1, Math.ceil(typicalIntervalDays * 1.25));

      const isOverdue =
        (isManual && lastOrderedDate === null) ||
        (daysSinceLastOrder !== null && daysSinceLastOrder >= overdueThreshold);

      if ((isManual || enoughAutoHistory) && notRetired && isOverdue) {
        if (isSnoozedToday) {
          snoozedAlerts.push(row);
        } else {
          const qtyHint =
            avgQty !== null
              ? ` (habitual: ${avgQty}${acc.unit ? ` ${acc.unit}` : ""})`
              : "";
          const severity: ForgottenItemAlert["severity"] =
            isManual ||
            (hasAnyActiveCycleOrder &&
              daysSinceLastOrder !== null &&
              daysSinceLastOrder >= typicalIntervalDays + 1)
              ? "critico"
              : "atencion";

          const message =
            lastOrderedDate === null
              ? `Insumo vigilado sin pedido registrado a\u00fan (regla: cada ${typicalIntervalDays} d\u00edas)${qtyHint}.`
              : hasAnyActiveCycleOrder
                ? `Suele pedirse cada ${typicalIntervalDays} d\u00edas${qtyHint}, lleva ${daysSinceLastOrder} d\u00edas sin pedirse y no viene en el pedido activo.`
                : `Suele pedirse cada ${typicalIntervalDays} d\u00edas${qtyHint} y lleva ${daysSinceLastOrder} d\u00edas desde el \u00faltimo pedido (${lastOrderedDate}).`;

          forgottenAlerts.push({
            key: acc.key,
            productName: acc.productName,
            severity,
            isManualWatch: isManual,
            expectedEveryDays: typicalIntervalDays,
            daysSinceLastOrder,
            lastOrderedDate,
            avgQty,
            unit: acc.unit,
            missingFromActiveOrder: hasAnyActiveCycleOrder,
            message,
          });
        }
      }
    }
  }

  forgottenAlerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "critico" ? -1 : 1;
    if (a.isManualWatch !== b.isManualWatch) return a.isManualWatch ? -1 : 1;
    return (b.daysSinceLastOrder ?? 999) - (a.daysSinceLastOrder ?? 999);
  });

  cadenceRows.sort((a, b) => {
    if (a.isWatched !== b.isWatched) return a.isWatched ? -1 : 1;
    if (b.timesOrdered !== a.timesOrdered) return b.timesOrdered - a.timesOrdered;
    return b.totalRequestedSpend - a.totalRequestedSpend;
  });

  // 4. Construir Libro Diario Prorrateado y Libro por Ciclos en el rango seleccionado
  const inRange = (d: string) =>
    showAllDates || (d >= fromDate && d <= toDate);

  const dailyProratedMap = new Map<
    string,
    { requested: number; delivered: number; ordersCount: number }
  >();

  for (const eo of enrichedOrders) {
    const reqShare = eo.requestedTotal / eo.coverageDays;
    const delShare = eo.deliveredTotal / eo.coverageDays;
    for (const d of eo.coveredDates) {
      const cur = dailyProratedMap.get(d) ?? {
        requested: 0,
        delivered: 0,
        ordersCount: 0,
      };
      cur.requested = round2(cur.requested + reqShare);
      cur.delivered = round2(cur.delivered + delShare);
      cur.ordersCount += 1;
      dailyProratedMap.set(d, cur);
    }
  }

  const candidateDates = new Set<string>();
  for (const d of dailyProratedMap.keys()) {
    if (inRange(d)) candidateDates.add(d);
  }
  for (const d of closuresByDate.keys()) {
    if (inRange(d)) candidateDates.add(d);
  }
  for (const d of cashByDate.keys()) {
    if (inRange(d)) candidateDates.add(d);
  }
  if (!showAllDates) {
    let cursor = fromDate;
    let guard = 0;
    while (cursor <= toDate && guard < 120) {
      const gen = getDayGenerated(cursor);
      if (dailyProratedMap.has(cursor) || gen.pax > 0 || gen.foodRevenue > 0) {
        candidateDates.add(cursor);
      }
      cursor = shiftISODate(cursor, 1);
      guard += 1;
    }
  }

  const dailyLedger: DailyWarehouseLedgerRow[] = [...candidateDates]
    .sort((a, b) => a.localeCompare(b))
    .map((date) => {
      const gen = getDayGenerated(date);
      const pro = dailyProratedMap.get(date) ?? {
        requested: 0,
        delivered: 0,
        ordersCount: 0,
      };
      const budgetAllowed = round2(gen.pax * WAREHOUSE_BUDGET_PER_PAX);
      const budgetVariance = round2(budgetAllowed - pro.delivered);
      const budgetUsagePct =
        budgetAllowed > 0
          ? Math.round((pro.delivered / budgetAllowed) * 1000) / 10
          : null;
      const costPerPax =
        gen.pax > 0 ? round2(pro.delivered / gen.pax) : null;
      const foodCostPct =
        gen.foodRevenue > 0
          ? Math.round((pro.delivered / gen.foodRevenue) * 1000) / 10
          : null;
      const grossFoodMargin =
        gen.foodRevenue > 0 ? round2(gen.foodRevenue - pro.delivered) : null;

      return {
        date,
        pax: gen.pax,
        revenueSource: gen.source,
        foodRevenue: round2(gen.foodRevenue),
        totalRevenue: round2(gen.totalRevenue),
        budgetAllowed,
        requestedProrated: pro.requested,
        deliveredProrated: pro.delivered,
        budgetVariance,
        budgetUsagePct,
        costPerPax,
        foodCostPct,
        grossFoodMargin,
        coveringOrdersCount: pro.ordersCount,
      };
    });

  const scopedOrders = enrichedOrders.filter(
    (eo) => eo.coveredDates.some((d) => inRange(d)) || inRange(eo.loadedDate)
  );

  const orderCycles: OrderCycleLedgerRow[] = scopedOrders
    .map((eo) => {
      let blockPax = 0;
      let blockFoodRevenue = 0;
      let blockClosedDays = 0;
      for (const d of eo.coveredDates) {
        const gen = getDayGenerated(d);
        blockPax += gen.pax;
        blockFoodRevenue += gen.foodRevenue;
        if (gen.source === "cierre" || gen.source === "caja") {
          blockClosedDays += 1;
        }
      }
      const blockBudget = round2(blockPax * WAREHOUSE_BUDGET_PER_PAX);
      const blockBudgetVariance = round2(blockBudget - eo.deliveredTotal);
      const blockFoodCostPct =
        blockFoodRevenue > 0
          ? Math.round((eo.deliveredTotal / blockFoodRevenue) * 1000) / 10
          : null;

      return {
        orderId: eo.order.id,
        title: eo.order.title || eo.order.area || "Pedido SAP",
        loadedDate: eo.loadedDate,
        deliveryDate: eo.anchorDate,
        coverageEnd: eo.coverageEnd,
        coverageDays: eo.coverageDays,
        coveredDates: eo.coveredDates,
        itemsCount: eo.orderItems.length,
        stockoutItemsCount: eo.stockoutCount,
        partialItemsCount: eo.partialCount,
        requestedTotal: eo.requestedTotal,
        deliveredTotal: eo.deliveredTotal,
        unfulfilledAmount: round2(
          Math.max(0, eo.requestedTotal - eo.deliveredTotal)
        ),
        blockPax,
        blockClosedDays,
        blockBudget,
        blockBudgetVariance,
        blockFoodRevenue: round2(blockFoodRevenue),
        blockFoodCostPct,
      };
    })
    .sort((a, b) => b.deliveryDate.localeCompare(a.deliveryDate));

  // 5. KPIs consolidados del rango seleccionado
  let deliveredItems = 0;
  let partialItems = 0;
  let stockoutItems = 0;
  let pendingItems = 0;
  let totalLineItems = 0;

  const scopedOrderIdSet = new Set(scopedOrders.map((o) => o.order.id));
  const scopedSpendByKey = new Map<string, number>();

  for (const eo of scopedOrders) {
    for (const it of eo.orderItems) {
      totalLineItems += 1;
      if (it.status === "ENTREGADO") deliveredItems += 1;
      else if (it.status === "PARCIAL") partialItems += 1;
      else if (it.status === "SIN_EXISTENCIA") stockoutItems += 1;
      else pendingItems += 1;

      const k = normalizeWarehouseProductKey(it.product_name, it.material_code);
      const m = computeItemMoney(it);
      scopedSpendByKey.set(k, round2((scopedSpendByKey.get(k) ?? 0) + m.delivered));
    }
  }

  const requestedTotal = round2(
    dailyLedger.reduce((s, d) => s + d.requestedProrated, 0) ||
      scopedOrders.reduce((s, o) => s + o.requestedTotal, 0)
  );
  const deliveredTotal = round2(
    dailyLedger.reduce((s, d) => s + d.deliveredProrated, 0) ||
      scopedOrders.reduce((s, o) => s + o.deliveredTotal, 0)
  );
  const unfulfilledTotal = round2(Math.max(0, requestedTotal - deliveredTotal));

  const periodPax = dailyLedger.reduce((s, d) => s + d.pax, 0);
  const budgetAllowed = round2(periodPax * WAREHOUSE_BUDGET_PER_PAX);
  const budgetVariance = round2(budgetAllowed - deliveredTotal);
  const budgetUsagePct =
    budgetAllowed > 0
      ? Math.round((deliveredTotal / budgetAllowed) * 1000) / 10
      : null;
  const costPerPax = periodPax > 0 ? round2(deliveredTotal / periodPax) : null;

  const foodRevenueTotal = round2(
    dailyLedger.reduce((s, d) => s + d.foodRevenue, 0)
  );
  const totalRevenue = round2(
    dailyLedger.reduce((s, d) => s + d.totalRevenue, 0)
  );
  const deliveredOnClosedRevenueDays = round2(
    dailyLedger
      .filter((d) => d.foodRevenue > 0)
      .reduce((s, d) => s + d.deliveredProrated, 0)
  );
  const effectiveCostForFoodPct =
    deliveredOnClosedRevenueDays > 0
      ? deliveredOnClosedRevenueDays
      : deliveredTotal;
  const foodCostPct =
    foodRevenueTotal > 0
      ? Math.round((effectiveCostForFoodPct / foodRevenueTotal) * 1000) / 10
      : null;
  const grossFoodMargin = round2(foodRevenueTotal - effectiveCostForFoodPct);

  const checkedItems = deliveredItems + partialItems + stockoutItems;
  const fillRatePct =
    checkedItems > 0
      ? Math.round(((deliveredItems + partialItems * 0.5) / checkedItems) * 1000) /
        10
      : null;

  const totalItemDeliveredSpend = [...scopedSpendByKey.values()].reduce(
    (s, v) => s + v,
    0
  );
  const topSpendRows = cadenceRows
    .map((row) => {
      const periodSpend =
        scopedOrderIdSet.size > 0
          ? scopedSpendByKey.get(row.key) ?? 0
          : row.totalDeliveredSpend;
      const denom = totalItemDeliveredSpend > 0 ? totalItemDeliveredSpend : 1;
      return {
        ...row,
        totalDeliveredSpend: periodSpend,
        spendSharePct:
          totalItemDeliveredSpend > 0
            ? Math.round((periodSpend / denom) * 1000) / 10
            : 0,
      };
    })
    .filter((r) => r.totalDeliveredSpend > 0 || r.totalRequestedSpend > 0)
    .sort(
      (a, b) =>
        b.totalDeliveredSpend - a.totalDeliveredSpend ||
        b.totalRequestedSpend - a.totalRequestedSpend
    )
    .slice(0, 25);

  const topStockoutRows = [...cadenceRows]
    .filter((r) => r.stockoutCount > 0 || r.partialCount > 0)
    .sort(
      (a, b) =>
        b.stockoutCount * 2 +
        b.partialCount -
        (a.stockoutCount * 2 + a.partialCount) ||
        b.lostStockoutSpend - a.lostStockoutSpend
    )
    .slice(0, 20);

  return {
    kpis: {
      ordersCount: scopedOrders.length,
      requestedTotal,
      deliveredTotal,
      unfulfilledTotal,
      periodPax,
      budgetAllowed,
      budgetVariance,
      budgetUsagePct,
      costPerPax,
      foodRevenueTotal,
      totalRevenue,
      deliveredOnClosedRevenueDays,
      foodCostPct,
      grossFoodMargin,
      totalLineItems,
      deliveredItems,
      partialItems,
      stockoutItems,
      pendingItems,
      fillRatePct,
      hasFinancialRows:
        closuresByDate.size > 0 || cashByDate.size > 0 || foodRevenueTotal > 0,
    },
    forgottenAlerts,
    snoozedAlerts,
    cadenceRows,
    topSpendRows,
    topStockoutRows,
    dailyLedger,
    orderCycles,
  };
}