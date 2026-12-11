export type WarehouseItemStatus =
  | "PENDIENTE"
  | "ENTREGADO"
  | "SIN_EXISTENCIA"
  | "PARCIAL";

export type WarehouseQuickFilter =
  | "todos"
  | "pendientes"
  | "no_llegaron"
  | "entregados";

export const STOCKOUT_SYNC_EVENT = "lechique:stockout-updated";

export const SIN_FECHA_TAB_KEY = "SIN_FECHA";

const MONTHS_SHORT_ES = [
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

export function notifyStockoutRealtimeRefresh(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(STOCKOUT_SYNC_EVENT));
  }
}

export function isWarehouseOrderArchived(
  order: { delivery_date: string | null; archived_at?: string | null },
  todayCancun: string
): boolean {
  if (order.archived_at !== null && order.archived_at !== undefined && String(order.archived_at).trim() !== "") {
    return true;
  }
  if (order.delivery_date !== null && order.delivery_date.slice(0, 10) < todayCancun) {
    return true;
  }
  return false;
}

export function formatShortSpanishDate(dateStr: string, todayCancun?: string): string {
  if (!dateStr || dateStr === SIN_FECHA_TAB_KEY) return "Sin fecha";
  const clean = dateStr.slice(0, 10);
  const parts = clean.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return clean;
  const [y, m, d] = parts;
  const monthLabel = MONTHS_SHORT_ES[(m || 1) - 1] ?? "";
  const refYear = todayCancun ? Number(todayCancun.slice(0, 4)) : y;
  const yearSuffix = refYear && y !== refYear ? ` '${String(y).slice(2)}` : "";
  const base = `${d} ${monthLabel}${yearSuffix}`;
  if (todayCancun && clean === todayCancun) {
    return `Hoy · ${base}`;
  }
  return base;
}

export interface WarehouseDateTabSummary {
  key: string;
  label: string;
  orderCount: number;
  itemCount: number;
  badgeCount: number;
  missingCount: number;
  pendingCount: number;
  deliveredCount: number;
  dotTone: "red" | "yellow" | "green" | "none";
}

export function buildWarehouseDateTabs<
  TOrder extends { id: string; delivery_date: string | null },
  TItem extends { order_id: string; status: WarehouseItemStatus }
>(
  orders: TOrder[],
  items: TItem[],
  todayCancun: string,
  isArchivedView: boolean
): WarehouseDateTabSummary[] {
  const itemsByOrder = new Map<string, TItem[]>();
  for (const item of items) {
    const bucket = itemsByOrder.get(item.order_id);
    if (bucket) bucket.push(item);
    else itemsByOrder.set(item.order_id, [item]);
  }

  const groups = new Map<string, TOrder[]>();
  for (const order of orders) {
    const key = order.delivery_date ? order.delivery_date.slice(0, 10) : SIN_FECHA_TAB_KEY;
    const list = groups.get(key);
    if (list) list.push(order);
    else groups.set(key, [order]);
  }

  const sortedKeys = [...groups.keys()].sort((a, b) => {
    if (a === SIN_FECHA_TAB_KEY) return 1;
    if (b === SIN_FECHA_TAB_KEY) return -1;
    return isArchivedView ? b.localeCompare(a) : a.localeCompare(b);
  });

  return sortedKeys.map((key) => {
    const dayOrders = groups.get(key) ?? [];
    let itemCount = 0;
    let missingCount = 0;
    let pendingCount = 0;
    let deliveredCount = 0;

    for (const ord of dayOrders) {
      const ordItems = itemsByOrder.get(ord.id) ?? [];
      for (const it of ordItems) {
        itemCount += 1;
        if (it.status === "SIN_EXISTENCIA") missingCount += 1;
        else if (it.status === "PENDIENTE" || it.status === "PARCIAL") pendingCount += 1;
        else if (it.status === "ENTREGADO") deliveredCount += 1;
      }
    }

    const dotTone: WarehouseDateTabSummary["dotTone"] =
      missingCount > 0
        ? "red"
        : pendingCount > 0
          ? "yellow"
          : itemCount > 0
            ? "green"
            : "none";

    return {
      key,
      label: formatShortSpanishDate(key, todayCancun),
      orderCount: dayOrders.length,
      itemCount,
      badgeCount: itemCount > 0 ? itemCount : dayOrders.length,
      missingCount,
      pendingCount,
      deliveredCount,
      dotTone,
    };
  });
}

function normalizeSearchText(value: string | null | undefined): string {
  return String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

export function normalizeStockoutKey(value: string): string {
  return normalizeSearchText(value)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b([a-z]+)ones\b/g, "$1on")
    .replace(/\b([a-z]*[aeiou])s\b/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export function filterWarehouseItems<
  TItem extends {
    product_name: string;
    material_code?: string | null;
    segment?: string | null;
    status_note?: string | null;
    status: WarehouseItemStatus;
  }
>(
  items: TItem[],
  quickFilter: WarehouseQuickFilter,
  searchQuery: string
): TItem[] {
  const q = normalizeSearchText(searchQuery);

  return items.filter((item) => {
    if (quickFilter === "pendientes" && item.status !== "PENDIENTE" && item.status !== "PARCIAL") {
      return false;
    }
    if (quickFilter === "no_llegaron" && item.status !== "SIN_EXISTENCIA") {
      return false;
    }
    if (quickFilter === "entregados" && item.status !== "ENTREGADO") {
      return false;
    }

    if (!q) return true;

    const haystack = [
      item.product_name,
      item.material_code,
      item.segment,
      item.status_note,
    ]
      .map(normalizeSearchText)
      .join(" ");

    return haystack.includes(q);
  });
}
