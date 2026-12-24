export interface PlannerOrderInput {
  id: string;
  order_date: string;
  delivery_date: string | null;
}

export interface PlannerOrderItemInput {
  id: string;
  order_id: string;
  product_name: string;
  requested_qty: number | null;
  unit: string;
  status: string;
  unit_price: number | null;
  material_code: string | null;
  segment: string | null;
}

export interface PlannerRequisitionInput {
  id: string;
  target_delivery_date: string;
  status: "ABIERTA" | "CAPTURADA";
}

export interface PlannerRequisitionItemInput {
  id: string;
  requisition_id: string;
  product_name: string;
  material_code: string | null;
  requested_qty: number;
  unit: string;
  status: string;
}

export interface PlannerCatalogInput {
  id: string;
  normalized_name: string;
  product_name: string;
  material_code: string | null;
  unit: string;
  segment: string | null;
  times_ordered: number;
  last_ordered_at: string | null;
}

export interface PlannerInTransitInput {
  itemId: string;
  orderId: string;
  deliveryDate: string | null;
  productName: string;
  materialCode: string | null;
  requestedQty: number | null;
  receivedQty: string | null;
  unit: string;
  status: "PENDIENTE" | "PARCIAL";
}

export interface PlannerWatchRuleInput {
  key: string;
  label: string;
  maxDays: number;
  expectedQty?: number | null;
  unit?: string;
}

export interface PlannerWatchConfigInput {
  rules: Record<string, PlannerWatchRuleInput>;
  snoozedUntil: Record<string, string>;
}

export type PlannerSuggestionCategory =
  | "weekday_habitual"
  | "cycle_staple"
  | "general_frequent"
  | "recent_stockout"
  | "watch_due"
  | "cadence_overdue"
  | "dormant_catalog";

export interface PlannerSuggestionItem {
  key: string;
  catalogId: string | null;
  productName: string;
  normalizedName: string;
  materialCode: string | null;
  segment: string | null;
  unit: string;
  suggestedQty: number;
  latestUnitPrice: number | null;
  estimatedLineTotal: number | null;
  timesOrdered: number;
  weekdayHits: number;
  totalWeekdayOrders: number;
  typicalIntervalDays: number | null;
  lastOrderedDate: string | null;
  daysUntilTarget: number | null;
  category: PlannerSuggestionCategory;
  badgeLabel: string;
  reasonText: string;
  priorityTone: "rose" | "amber" | "emerald" | "neutral";
  alreadyInOrder: boolean;
  existingOrderQty: number | null;
  inTransitSummary: string | null;
  recentIssue: "SIN_EXISTENCIA" | "PARCIAL" | null;
}

export interface WarehouseOrderPlanResult {
  targetDate: string;
  weekdayIndex: number;
  weekdayNameEs: string;
  weekdayPluralEs: string;
  totalWeekdayOrders: number;
  habitualForDay: PlannerSuggestionItem[];
  possiblyNeeded: PlannerSuggestionItem[];
  priceByKey: Record<string, number>;
}

const WEEKDAY_NAMES_ES = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
] as const;

const WEEKDAY_PLURALS_ES = [
  "domingos",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábados",
] as const;

const SHORT_MONTHS_ES = [
  "Ene",
  "Feb",
  "Mar",
  "Abr",
  "May",
  "Jun",
  "Jul",
  "Ago",
  "Sep",
  "Oct",
  "Nov",
  "Dic",
] as const;

export function normalizePlannerProductName(raw: string): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCatalogExactName(raw: string): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

export function shiftPlannerIsoDate(isoDate: string, deltaDays: number): string {
  const clean = String(isoDate ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return isoDate;
  const [y, m, d] = clean.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays, 12, 0, 0));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function daysBetweenPlannerDates(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T12:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export function getIsoWeekdayUtc(isoDate: string): number {
  const clean = String(isoDate ?? "").trim().slice(0, 10);
  const parsed = Date.parse(`${clean}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return 1;
  return new Date(parsed).getUTCDay();
}

function formatShortDateInline(isoDate: string): string {
  const clean = String(isoDate ?? "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const [, m, d] = clean.split("-").map(Number);
  return `${d} ${SHORT_MONTHS_ES[(m || 1) - 1] ?? ""}`.trim();
}

function roundQty(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  return Math.round(value * 100) / 100;
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100) / 100;
}

function computeMedianNumber(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function buildWarehouseOrderPlan({
  targetDate,
  today,
  orders,
  orderItems,
  requisitions = [],
  requisitionItems = [],
  catalog = [],
  inTransitEntries = [],
  watchConfig = { rules: {}, snoozedUntil: {} },
  activeOrderItems = [],
  includeLongDormant = false,
}: {
  targetDate: string;
  today: string;
  orders: PlannerOrderInput[];
  orderItems: PlannerOrderItemInput[];
  requisitions?: PlannerRequisitionInput[];
  requisitionItems?: PlannerRequisitionItemInput[];
  catalog?: PlannerCatalogInput[];
  inTransitEntries?: PlannerInTransitInput[];
  watchConfig?: PlannerWatchConfigInput;
  activeOrderItems?: Array<{
    product_name: string;
    material_code: string | null;
    requested_qty: number;
  }>;
  includeLongDormant?: boolean;
}): WarehouseOrderPlanResult {
  const cleanTarget = targetDate.slice(0, 10);
  const weekdayIndex = getIsoWeekdayUtc(cleanTarget);
  const weekdayNameEs = WEEKDAY_NAMES_ES[weekdayIndex] ?? "Día";
  const weekdayPluralEs = WEEKDAY_PLURALS_ES[weekdayIndex] ?? "días";

  const codeToKey = new Map<string, string>();
  const nameToKey = new Map<string, string>();

  function resolveCanonicalKey(
    rawName: string,
    rawCode?: string | null
  ): string {
    const cleanCode = (rawCode ?? "").trim().toUpperCase();
    const normName = normalizePlannerProductName(rawName);

    if (cleanCode.length >= 3 && codeToKey.has(cleanCode)) {
      const existing = codeToKey.get(cleanCode)!;
      if (normName) nameToKey.set(normName, existing);
      return existing;
    }
    if (normName && nameToKey.has(normName)) {
      const existing = nameToKey.get(normName)!;
      if (cleanCode.length >= 3) codeToKey.set(cleanCode, existing);
      return existing;
    }

    const nextKey =
      cleanCode.length >= 3 ? `sap_${cleanCode}` : normName || "insumo";
    if (cleanCode.length >= 3) codeToKey.set(cleanCode, nextKey);
    if (normName) nameToKey.set(normName, nextKey);
    return nextKey;
  }

  // Pre-seed canonical keys from catalog first so catalog IDs, codes and names unify cleanly
  const catalogByKey = new Map<string, PlannerCatalogInput>();
  for (const cat of catalog) {
    const key = resolveCanonicalKey(cat.product_name, cat.material_code);
    if (!catalogByKey.has(key)) {
      catalogByKey.set(key, cat);
    }
  }

  // Active target order lookup
  const activeOrderQtyByKey = new Map<string, number>();
  for (const act of activeOrderItems) {
    const k = resolveCanonicalKey(act.product_name, act.material_code);
    activeOrderQtyByKey.set(
      k,
      roundQty((activeOrderQtyByKey.get(k) ?? 0) + (Number(act.requested_qty) || 0))
    );
  }

  // In-transit lookup
  const transitByKey = new Map<string, PlannerInTransitInput[]>();
  for (const tr of inTransitEntries) {
    const k = resolveCanonicalKey(tr.productName, tr.materialCode);
    const list = transitByKey.get(k) ?? [];
    list.push(tr);
    transitByKey.set(k, list);
  }

  interface ProductStats {
    key: string;
    catalogId: string | null;
    productName: string;
    normalizedName: string;
    materialCode: string | null;
    segment: string | null;
    unit: string;
    datesSet: Set<string>;
    weekdayDates: Map<number, Set<string>>;
    weekdayQtys: Map<number, number[]>;
    allQtys: number[];
    priceRecords: Array<{ date: string; price: number }>;
    statusRecords: Array<{ date: string; status: string }>;
    catalogTimesOrdered: number;
    catalogLastDate: string | null;
  }

  const statsMap = new Map<string, ProductStats>();
  const weekdayOrderDates = new Map<number, Set<string>>();

  function ensureStats(
    rawName: string,
    rawCode?: string | null,
    rawUnit?: string | null,
    rawSegment?: string | null
  ): ProductStats {
    const key = resolveCanonicalKey(rawName, rawCode);
    const cat = catalogByKey.get(key) ?? null;
    const existing = statsMap.get(key);
    const cleanCode = (rawCode ?? "").trim().toUpperCase() || null;
    const cleanUnit = (rawUnit ?? "").trim().toUpperCase();
    const cleanSeg = (rawSegment ?? "").trim() || null;

    if (existing) {
      if (rawName.trim() && existing.productName === "Insumo") {
        existing.productName = rawName.trim();
        existing.normalizedName = normalizeCatalogExactName(rawName);
      }
      if (cleanCode && !existing.materialCode) existing.materialCode = cleanCode;
      if (cleanUnit && !existing.unit) existing.unit = cleanUnit;
      if (cleanSeg && !existing.segment) existing.segment = cleanSeg;
      if (cat && !existing.catalogId) existing.catalogId = cat.id;
      return existing;
    }

    const displayName = (cat?.product_name || rawName || "Insumo").trim();
    const created: ProductStats = {
      key,
      catalogId: cat?.id ?? null,
      productName: displayName,
      normalizedName: normalizeCatalogExactName(displayName),
      materialCode: cleanCode ?? cat?.material_code ?? null,
      segment: cleanSeg ?? cat?.segment ?? null,
      unit: cleanUnit || (cat?.unit ?? "").trim().toUpperCase(),
      datesSet: new Set<string>(),
      weekdayDates: new Map<number, Set<string>>(),
      weekdayQtys: new Map<number, number[]>(),
      allQtys: [],
      priceRecords: [],
      statusRecords: [],
      catalogTimesOrdered: Number(cat?.times_ordered) || 0,
      catalogLastDate: cat?.last_ordered_at
        ? String(cat.last_ordered_at).slice(0, 10)
        : null,
    };
    statsMap.set(key, created);
    return created;
  }

  // 1. Process SAP historical orders
  const orderDateById = new Map<string, string>();
  const sapDatesSet = new Set<string>();

  for (const ord of orders) {
    const effectiveDate = (ord.delivery_date || ord.order_date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) continue;
    orderDateById.set(ord.id, effectiveDate);
    sapDatesSet.add(effectiveDate);
    const dow = getIsoWeekdayUtc(effectiveDate);
    const setForDow = weekdayOrderDates.get(dow) ?? new Set<string>();
    setForDow.add(effectiveDate);
    weekdayOrderDates.set(dow, setForDow);
  }

  for (const it of orderItems) {
    const ordDate = orderDateById.get(it.order_id);
    if (!ordDate || !it.product_name?.trim()) continue;
    const st = ensureStats(
      it.product_name,
      it.material_code,
      it.unit,
      it.segment
    );
    st.datesSet.add(ordDate);
    const dow = getIsoWeekdayUtc(ordDate);
    const dowDates = st.weekdayDates.get(dow) ?? new Set<string>();
    dowDates.add(ordDate);
    st.weekdayDates.set(dow, dowDates);

    if (it.requested_qty !== null && Number(it.requested_qty) > 0) {
      const q = Number(it.requested_qty);
      st.allQtys.push(q);
      const wq = st.weekdayQtys.get(dow) ?? [];
      wq.push(q);
      st.weekdayQtys.set(dow, wq);
    }

    if (it.unit_price !== null && Number(it.unit_price) > 0) {
      st.priceRecords.push({ date: ordDate, price: Number(it.unit_price) });
    }

    if (it.status) {
      st.statusRecords.push({ date: ordDate, status: it.status });
    }
  }

  // 2. Complement with past kitchen requisitions for dates that had no SAP upload
  const reqDateById = new Map<string, string>();
  for (const req of requisitions) {
    const d = (req.target_delivery_date ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    if (d === cleanTarget) continue;
    if (sapDatesSet.has(d)) continue;
    reqDateById.set(req.id, d);
    const dow = getIsoWeekdayUtc(d);
    const setForDow = weekdayOrderDates.get(dow) ?? new Set<string>();
    setForDow.add(d);
    weekdayOrderDates.set(dow, setForDow);
  }

  for (const rit of requisitionItems) {
    if (rit.status === "DESCARTADO") continue;
    const rDate = reqDateById.get(rit.requisition_id);
    if (!rDate || !rit.product_name?.trim()) continue;
    const st = ensureStats(rit.product_name, rit.material_code, rit.unit, null);
    st.datesSet.add(rDate);
    const dow = getIsoWeekdayUtc(rDate);
    const dowDates = st.weekdayDates.get(dow) ?? new Set<string>();
    dowDates.add(rDate);
    st.weekdayDates.set(dow, dowDates);

    if (Number(rit.requested_qty) > 0) {
      const q = Number(rit.requested_qty);
      st.allQtys.push(q);
      const wq = st.weekdayQtys.get(dow) ?? [];
      wq.push(q);
      st.weekdayQtys.set(dow, wq);
    }
  }

  // 3. Ensure all catalog entries and manual watch rules exist in statsMap
  for (const cat of catalog) {
    if (!cat.product_name?.trim()) continue;
    ensureStats(cat.product_name, cat.material_code, cat.unit, cat.segment);
  }

  const watchRuleLookup = new Map<string, PlannerWatchRuleInput>();
  for (const [rawKey, rule] of Object.entries(watchConfig.rules ?? {})) {
    if (!rule?.label?.trim()) continue;
    const st = ensureStats(rule.label, null, rule.unit ?? "", null);
    if (st.allQtys.length === 0 && rule.expectedQty && rule.expectedQty > 0) {
      st.allQtys.push(Number(rule.expectedQty));
    }
    watchRuleLookup.set(rawKey, rule);
    watchRuleLookup.set(st.key, rule);
    const normLabel = normalizePlannerProductName(rule.label);
    if (normLabel) watchRuleLookup.set(normLabel, rule);
  }

  const totalWeekdayOrders = weekdayOrderDates.get(weekdayIndex)?.size ?? 0;
  const habitualForDay: PlannerSuggestionItem[] = [];
  const frequentFallbackPool: PlannerSuggestionItem[] = [];
  const possiblyNeeded: PlannerSuggestionItem[] = [];
  const priceByKey: Record<string, number> = {};

  for (const st of statsMap.values()) {
    const sortedDates = [...st.datesSet].sort((a, b) => a.localeCompare(b));
    const intervals: number[] = [];
    for (let i = 1; i < sortedDates.length; i += 1) {
      const diff = daysBetweenPlannerDates(sortedDates[i - 1], sortedDates[i]);
      if (diff >= 1) intervals.push(diff);
    }

    const plainNorm = normalizePlannerProductName(st.productName);
    const watchRule =
      watchRuleLookup.get(st.key) ?? watchRuleLookup.get(plainNorm) ?? null;
    const snoozeDate =
      watchConfig.snoozedUntil[st.key] ??
      watchConfig.snoozedUntil[plainNorm] ??
      "";
    const isSnoozed = Boolean(
      snoozeDate && (snoozeDate >= cleanTarget || snoozeDate >= today)
    );

    const medianInterval = computeMedianNumber(intervals);
    const typicalIntervalDays = watchRule
      ? Math.max(1, Math.min(60, Math.round(Number(watchRule.maxDays) || 4)))
      : medianInterval !== null
        ? Math.max(1, Math.min(45, Math.round(medianInterval)))
        : null;

    const lastOrderedDate =
      sortedDates.length > 0
        ? sortedDates[sortedDates.length - 1]
        : st.catalogLastDate && /^\d{4}-\d{2}-\d{2}$/.test(st.catalogLastDate)
          ? st.catalogLastDate
          : null;

    const daysUntilTarget =
      lastOrderedDate !== null
        ? daysBetweenPlannerDates(lastOrderedDate, cleanTarget)
        : null;

    const timesOrdered = Math.max(sortedDates.length, st.catalogTimesOrdered);
    const weekdayHits = st.weekdayDates.get(weekdayIndex)?.size ?? 0;

    const weekdayMedianQty = computeMedianNumber(
      st.weekdayQtys.get(weekdayIndex) ?? []
    );
    const overallMedianQty = computeMedianNumber(st.allQtys);
    const suggestedQty = roundQty(
      weekdayMedianQty ?? overallMedianQty ?? watchRule?.expectedQty ?? 1
    );

    const sortedPrices = [...st.priceRecords].sort((a, b) =>
      a.date.localeCompare(b.date)
    );
    const latestUnitPrice =
      sortedPrices.length > 0
        ? sortedPrices[sortedPrices.length - 1].price
        : null;
    if (latestUnitPrice !== null && latestUnitPrice > 0) {
      priceByKey[st.key] = latestUnitPrice;
    }

    const estimatedLineTotal =
      latestUnitPrice !== null
        ? roundMoney(suggestedQty * latestUnitPrice)
        : null;

    // Check most recent SAP delivery status
    let recentIssue: "SIN_EXISTENCIA" | "PARCIAL" | null = null;
    let recentIssueDate: string | null = null;
    if (st.statusRecords.length > 0) {
      const sortedStatuses = [...st.statusRecords].sort((a, b) =>
        a.date.localeCompare(b.date)
      );
      const lastSt = sortedStatuses[sortedStatuses.length - 1];
      const ageDays = daysBetweenPlannerDates(lastSt.date, cleanTarget);
      if (
        ageDays >= 0 &&
        ageDays <= 18 &&
        (lastSt.status === "SIN_EXISTENCIA" || lastSt.status === "PARCIAL")
      ) {
        recentIssue = lastSt.status;
        recentIssueDate = lastSt.date;
      }
    }

    const transitMatches = transitByKey.get(st.key) ?? [];
    const inTransitSummary =
      transitMatches.length > 0
        ? transitMatches
            .map((m) => {
              const qTxt = m.requestedQty !== null ? `${m.requestedQty}` : "?";
              const uTxt = m.unit ? ` ${m.unit}` : "";
              const dTxt = m.deliveryDate
                ? formatShortDateInline(m.deliveryDate)
                : "próx. entrega";
              return `${qTxt}${uTxt} · llega ${dTxt}`;
            })
            .join(" | ")
        : null;

    const existingOrderQty = activeOrderQtyByKey.get(st.key) ?? null;
    const alreadyInOrder = existingOrderQty !== null;

    const baseItem = {
      key: st.key,
      catalogId: st.catalogId,
      productName: st.productName,
      normalizedName: st.normalizedName,
      materialCode: st.materialCode,
      segment: st.segment,
      unit: st.unit,
      suggestedQty,
      latestUnitPrice,
      estimatedLineTotal,
      timesOrdered,
      weekdayHits,
      totalWeekdayOrders,
      typicalIntervalDays,
      lastOrderedDate,
      daysUntilTarget,
      alreadyInOrder,
      existingOrderQty,
      inTransitSummary,
      recentIssue,
    };

    // --- Evaluate Habitual for Target Weekday ---
    const weekdayRate =
      totalWeekdayOrders > 0 ? weekdayHits / totalWeekdayOrders : 0;
    const isStrongWeekdayHabitual =
      weekdayHits >= 2 ||
      (totalWeekdayOrders >= 1 &&
        weekdayHits >= 1 &&
        weekdayRate >= 0.5 &&
        timesOrdered >= 2) ||
      (totalWeekdayOrders === 1 && weekdayHits === 1 && timesOrdered >= 1);

    const isCycleStaple =
      !isStrongWeekdayHabitual &&
      typicalIntervalDays !== null &&
      typicalIntervalDays <= 2 &&
      timesOrdered >= 3;

    let addedToHabitual = false;

    if (isStrongWeekdayHabitual) {
      const qtyTxt = `${suggestedQty}${st.unit ? ` ${st.unit}` : ""}`;
      const issueSuffix =
        recentIssue === "SIN_EXISTENCIA"
          ? " · No llegó en último pedido"
          : recentIssue === "PARCIAL"
            ? " · Llegó parcial en último pedido"
            : "";

      habitualForDay.push({
        ...baseItem,
        category: "weekday_habitual",
        badgeLabel:
          recentIssue !== null
            ? "Habitual + Faltante"
            : `Habitual de ${weekdayNameEs.toLowerCase()}`,
        reasonText:
          totalWeekdayOrders >= 2
            ? `Pedido en ${weekdayHits} de ${totalWeekdayOrders} ${weekdayPluralEs} · habitual ${qtyTxt}${issueSuffix}`
            : `Pedido en ${weekdayNameEs.toLowerCase()} previo · habitual ${qtyTxt}${issueSuffix}`,
        priorityTone: recentIssue !== null ? "rose" : "emerald",
      });
      addedToHabitual = true;
    } else if (isCycleStaple) {
      habitualForDay.push({
        ...baseItem,
        category: "cycle_staple",
        badgeLabel: "Básico de cada ciclo",
        reasonText: `Se pide cada ~${typicalIntervalDays} días (${timesOrdered} pedidos registrados)`,
        priorityTone: recentIssue !== null ? "rose" : "emerald",
      });
      addedToHabitual = true;
    } else if (timesOrdered >= 1) {
      frequentFallbackPool.push({
        ...baseItem,
        category: "general_frequent",
        badgeLabel: "Frecuente general",
        reasonText: `Pedido ${timesOrdered} ${timesOrdered === 1 ? "vez" : "veces"} en historial`,
        priorityTone: "neutral",
      });
    }

    // --- Evaluate Possibly Needed / Not Ordered Recently ---
    if (isSnoozed) continue;

    // 1. Recent Stockout or Partial not yet re-ordered
    if (recentIssue !== null && recentIssueDate !== null) {
      possiblyNeeded.push({
        ...baseItem,
        category: "recent_stockout",
        badgeLabel:
          recentIssue === "SIN_EXISTENCIA"
            ? "No llegó (Faltante)"
            : "Llegó incompleto",
        reasonText:
          recentIssue === "SIN_EXISTENCIA"
            ? `Marcado sin existencia el ${formatShortDateInline(recentIssueDate)}; conviene reprogramarlo.`
            : `Llegó parcial el ${formatShortDateInline(recentIssueDate)}; revisa si falta completar stock.`,
        priorityTone: "rose",
      });
      continue;
    }

    // 2. Manual Watch Rule due on or before targetDate
    if (watchRule) {
      const due =
        daysUntilTarget === null || daysUntilTarget >= watchRule.maxDays;
      if (due) {
        possiblyNeeded.push({
          ...baseItem,
          category: "watch_due",
          badgeLabel: `Vigilado (cada ${watchRule.maxDays}d)`,
          reasonText:
            daysUntilTarget === null
              ? `Insumo crítico vigilado sin pedido previo registrado.`
              : `Para el ${formatShortDateInline(cleanTarget)} cumplirá ${daysUntilTarget} días sin pedirse (regla: máx. ${watchRule.maxDays}d).`,
          priorityTone: "rose",
        });
        continue;
      }
    }

    // Skip items already shown as weekday habitual unless they had an issue/watch above
    if (addedToHabitual) continue;

    // 3. Historical Cadence due/overdue by targetDate
    const enoughHistoryForCadence =
      sortedDates.length >= 3 ||
      (sortedDates.length >= 2 &&
        typicalIntervalDays !== null &&
        typicalIntervalDays <= 10);
    const maxActiveAge = includeLongDormant ? 365 : 60;

    if (
      enoughHistoryForCadence &&
      typicalIntervalDays !== null &&
      daysUntilTarget !== null &&
      daysUntilTarget >= typicalIntervalDays &&
      daysUntilTarget <= maxActiveAge
    ) {
      possiblyNeeded.push({
        ...baseItem,
        category: "cadence_overdue",
        badgeLabel: `Ciclo ~${typicalIntervalDays}d cumplido`,
        reasonText: `Sueles pedirlo cada ~${typicalIntervalDays} días y para esta fecha llevará ${daysUntilTarget} días sin pedirse (último: ${formatShortDateInline(lastOrderedDate!)}).`,
        priorityTone:
          daysUntilTarget >= typicalIntervalDays + 2 ? "amber" : "neutral",
      });
      continue;
    }

    // 4. Products in catalog / history not ordered recently (or never ordered yet in catalog)
    const isUnorderedCatalogItem =
      lastOrderedDate === null && st.catalogId !== null;
    const isDormantNeeded =
      daysUntilTarget !== null &&
      daysUntilTarget >= 7 &&
      daysUntilTarget <= maxActiveAge &&
      timesOrdered >= 1;

    if (isUnorderedCatalogItem || isDormantNeeded) {
      possiblyNeeded.push({
        ...baseItem,
        category: "dormant_catalog",
        badgeLabel: isUnorderedCatalogItem
          ? "En catálogo · Sin pedir"
          : `${daysUntilTarget}d sin pedir`,
        reasonText: isUnorderedCatalogItem
          ? "Registrado en el catálogo de almacén pero sin pedidos recientes."
          : `No lo has pedido en ${daysUntilTarget} días (última vez: ${formatShortDateInline(lastOrderedDate!)} · pedido ${timesOrdered} ${timesOrdered === 1 ? "vez" : "veces"}).`,
        priorityTone: "neutral",
      });
    }
  }

  // If history on this specific weekday is still sparse, supplement habitual list cleanly
  if (habitualForDay.length < 5 && frequentFallbackPool.length > 0) {
    frequentFallbackPool.sort((a, b) => b.timesOrdered - a.timesOrdered);
    const needed = 8 - habitualForDay.length;
    const possiblyKeys = new Set(possiblyNeeded.map((p) => p.key));
    for (const candidate of frequentFallbackPool.slice(0, needed)) {
      habitualForDay.push(candidate);
      if (
        possiblyKeys.has(candidate.key) &&
        candidate.recentIssue === null
      ) {
        const idx = possiblyNeeded.findIndex((p) => p.key === candidate.key);
        if (idx >= 0 && possiblyNeeded[idx].category === "dormant_catalog") {
          possiblyNeeded.splice(idx, 1);
        }
      }
    }
  }

  // Sort habitualForDay: not-yet-in-order first, then weekday hits desc, then timesOrdered desc
  habitualForDay.sort((a, b) => {
    if (a.alreadyInOrder !== b.alreadyInOrder) {
      return a.alreadyInOrder ? 1 : -1;
    }
    const catRank = (c: PlannerSuggestionCategory) =>
      c === "weekday_habitual" ? 0 : c === "cycle_staple" ? 1 : 2;
    if (catRank(a.category) !== catRank(b.category)) {
      return catRank(a.category) - catRank(b.category);
    }
    if (b.weekdayHits !== a.weekdayHits) return b.weekdayHits - a.weekdayHits;
    if (b.timesOrdered !== a.timesOrdered) return b.timesOrdered - a.timesOrdered;
    return a.productName.localeCompare(b.productName, "es");
  });

  // Sort possiblyNeeded: priority category (stockouts > watch_due > cadence_overdue > dormant), then days without ordering
  const neededRank = (c: PlannerSuggestionCategory) =>
    c === "recent_stockout"
      ? 0
      : c === "watch_due"
        ? 1
        : c === "cadence_overdue"
          ? 2
          : 3;

  possiblyNeeded.sort((a, b) => {
    if (a.alreadyInOrder !== b.alreadyInOrder) {
      return a.alreadyInOrder ? 1 : -1;
    }
    if (neededRank(a.category) !== neededRank(b.category)) {
      return neededRank(a.category) - neededRank(b.category);
    }
    if (b.timesOrdered !== a.timesOrdered) return b.timesOrdered - a.timesOrdered;
    return (b.daysUntilTarget ?? 0) - (a.daysUntilTarget ?? 0);
  });

  return {
    targetDate: cleanTarget,
    weekdayIndex,
    weekdayNameEs,
    weekdayPluralEs,
    totalWeekdayOrders,
    habitualForDay,
    possiblyNeeded,
    priceByKey,
  };
}
