"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, Check, Copy, X } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import {
  formatShortSpanishDate,
  normalizeStockoutKey,
  STOCKOUT_SYNC_EVENT,
} from "@/lib/warehouseUiHelpers";

type DbAlertRow = {
  id: string;
  normalized_name?: string;
  product_name: string;
  occurrences: number;
  missing_dates: string[];
  status?: "ACTIVA" | "ACLARADA";
  updated_at?: string;
  clarified_at?: string | null;
};

type MissingItemJoinRow = {
  id: string;
  order_id: string;
  product_name: string;
  checked_at: string | null;
  created_at?: string | null;
  warehouse_orders?:
    | { order_date?: string | null; delivery_date?: string | null }
    | Array<{ order_date?: string | null; delivery_date?: string | null }>
    | null;
};

export type ActiveStockoutAlert = {
  id: string;
  normalizedKey: string;
  product_name: string;
  occurrences: number;
  missing_dates: string[];
  source: "db" | "fallback";
};

const FALLBACK_STORAGE_KEY = "lechique_clarified_stockout_fallbacks_v1";
const FALLBACK_SETTINGS_KEY = "clarified_stockout_fallbacks";

function readLocalClarifiedFallbacks(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function writeLocalClarifiedFallbacks(map: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FALLBACK_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function StockoutAlerts({
  canClarify = true,
  placement = "floating",
}: {
  canClarify?: boolean;
  /** `inline` integra la campana en el topbar (escritorio); `floating` conserva el anclaje fijo (móvil). */
  placement?: "floating" | "inline";
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [alerts, setAlerts] = useState<ActiveStockoutAlert[]>([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [resolvingIds, setResolvingIds] = useState<Record<string, boolean>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestId.current;

    // 1. Fuente principal: admin_stockout_alerts en Supabase (persiste aunque el pedido cambie de día o se archive)
    const dbRes = await supabase
      .from("admin_stockout_alerts")
      .select(
        "id,normalized_name,product_name,occurrences,missing_dates,status,updated_at,clarified_at"
      )
      .order("updated_at", { ascending: false });

    if (request !== requestId.current) return;

    if (dbRes.error && dbRes.error.code !== "42501") {
      // Fallback si alguna columna opcional como normalized_name no estuviera expuesta
      const minimalRes = await supabase
        .from("admin_stockout_alerts")
        .select("id,product_name,occurrences,missing_dates")
        .eq("status", "ACTIVA")
        .order("updated_at", { ascending: false });
      if (request !== requestId.current) return;
      if (minimalRes.error) {
        setError(minimalRes.error.message);
        return;
      }
      const mappedMinimal: ActiveStockoutAlert[] = (
        (minimalRes.data ?? []) as DbAlertRow[]
      ).map((row) => ({
        id: row.id,
        normalizedKey: normalizeStockoutKey(row.product_name),
        product_name: row.product_name,
        occurrences: Math.max(1, Number(row.occurrences) || 1),
        missing_dates: Array.isArray(row.missing_dates)
          ? row.missing_dates
          : [],
        source: "db",
      }));
      setAlerts(mappedMinimal);
      setError("");
      return;
    }

    const allDbRows = ((dbRes.data ?? []) as DbAlertRow[]) || [];
    const dbByKey = new Map<string, DbAlertRow>();
    const nextAlerts: ActiveStockoutAlert[] = [];

    for (const row of allDbRows) {
      const key =
        row.normalized_name?.trim() || normalizeStockoutKey(row.product_name);
      if (key) dbByKey.set(key, row);
      if ((row.status ?? "ACTIVA") === "ACTIVA") {
        nextAlerts.push({
          id: row.id,
          normalizedKey: key,
          product_name: row.product_name,
          occurrences: Math.max(1, Number(row.occurrences) || 1),
          missing_dates: Array.isArray(row.missing_dates)
            ? row.missing_dates
            : [],
          source: "db",
        });
      }
    }

    // 2. Respaldo en vivo para insumos marcados ✕ por primera vez si la BD aún tuviera el trigger anterior (>= 2)
    const [missingItemsRes, settingsRes] = await Promise.all([
      supabase
        .from("warehouse_order_items")
        .select(
          "id,order_id,product_name,checked_at,created_at,warehouse_orders(order_date,delivery_date)"
        )
        .eq("status", "SIN_EXISTENCIA"),
      supabase
        .from("app_settings")
        .select("value")
        .eq("key", FALLBACK_SETTINGS_KEY)
        .maybeSingle(),
    ]);

    if (request !== requestId.current) return;

    const remoteClarified =
      settingsRes.data?.value &&
      typeof settingsRes.data.value === "object" &&
      !Array.isArray(settingsRes.data.value)
        ? (settingsRes.data.value as Record<string, string>)
        : {};
    const clarifiedMap: Record<string, string> = {
      ...readLocalClarifiedFallbacks(),
      ...remoteClarified,
    };

    if (!missingItemsRes.error && Array.isArray(missingItemsRes.data)) {
      const grouped = new Map<
        string,
        {
          product_name: string;
          orderIds: Set<string>;
          dates: Set<string>;
          latestTs: string;
        }
      >();

      for (const raw of missingItemsRes.data as MissingItemJoinRow[]) {
        const key = normalizeStockoutKey(raw.product_name);
        if (!key) continue;
        // Si ya existe registro en admin_stockout_alerts (ACTIVA o ACLARADA), admin_stockout_alerts manda
        const existingDb = dbByKey.get(key);
        const itemTs = raw.checked_at || raw.created_at || "";
        if (existingDb) {
          if ((existingDb.status ?? "ACTIVA") === "ACTIVA") {
            continue;
          }
          if (
            existingDb.clarified_at &&
            (!itemTs || itemTs <= existingDb.clarified_at)
          ) {
            continue;
          }
        }

        const ordRel = Array.isArray(raw.warehouse_orders)
          ? raw.warehouse_orders[0]
          : raw.warehouse_orders;
        const dateStr = (
          ordRel?.delivery_date ||
          ordRel?.order_date ||
          ""
        ).slice(0, 10);

        const bucket = grouped.get(key) ?? {
          product_name: raw.product_name,
          orderIds: new Set<string>(),
          dates: new Set<string>(),
          latestTs: "",
        };
        bucket.product_name = raw.product_name;
        bucket.orderIds.add(raw.order_id);
        if (dateStr) bucket.dates.add(dateStr);
        if (itemTs > bucket.latestTs) bucket.latestTs = itemTs;
        grouped.set(key, bucket);
      }

      for (const [key, info] of grouped.entries()) {
        const clarifiedAt = clarifiedMap[key];
        if (clarifiedAt && (!info.latestTs || info.latestTs <= clarifiedAt)) {
          continue;
        }
        if (nextAlerts.some((a) => a.normalizedKey === key)) {
          continue;
        }
        nextAlerts.push({
          id: `fallback:${key}`,
          normalizedKey: key,
          product_name: info.product_name,
          occurrences: Math.max(1, info.orderIds.size),
          missing_dates: [...info.dates].sort(),
          source: "fallback",
        });
      }
    }

    setAlerts(nextAlerts);
    setError("");
  }, [supabase]);

  useEffect(() => {
    let active = true;
    let delayedTimer: number | null = null;

    const triggerImmediateAndVerify = () => {
      if (!active) return;
      void refresh();
      if (delayedTimer !== null) window.clearTimeout(delayedTimer);
      delayedTimer = window.setTimeout(() => {
        if (active) void refresh();
      }, 400);
    };

    window.addEventListener(STOCKOUT_SYNC_EVENT, triggerImmediateAndVerify);

    const channel = supabase
      .channel("lechique-ops:stockout-alerts")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "admin_stockout_alerts" },
        triggerImmediateAndVerify
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "warehouse_order_items" },
        triggerImmediateAndVerify
      )
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setError("");
          void refresh();
        }
        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          setError("Sin conexión en vivo a alertas.");
        }
      });

    void Promise.resolve().then(() => {
      if (active) return refresh();
    });

    return () => {
      active = false;
      requestId.current += 1;
      window.removeEventListener(
        STOCKOUT_SYNC_EVENT,
        triggerImmediateAndVerify
      );
      if (delayedTimer !== null) window.clearTimeout(delayedTimer);
      void supabase.removeChannel(channel);
    };
  }, [refresh, supabase]);

  // Cerrar el popover al hacer clic afuera NUNCA borra ni descarta ninguna alerta
  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  async function clarify(alert: ActiveStockoutAlert) {
    if (!canClarify) return;
    setResolvingIds((prev) => ({ ...prev, [alert.id]: true }));
    setError("");

    const previousAlerts = alerts;
    setAlerts((curr) => curr.filter((a) => a.id !== alert.id));

    try {
      if (alert.source === "db") {
        const result = await supabase.rpc("clarify_warehouse_alert", {
          p_id: alert.id,
        });
        if (result.error) {
          setAlerts(previousAlerts);
          setError(result.error.message);
          return;
        }
      }

      // Guardar también marca temporal de aclaración para respaldo local/nube
      const nowIso = new Date().toISOString();
      const currentMap = readLocalClarifiedFallbacks();
      const updatedMap = {
        ...currentMap,
        [alert.normalizedKey]: nowIso,
      };
      writeLocalClarifiedFallbacks(updatedMap);

      const existingSetting = await supabase
        .from("app_settings")
        .select("id,value")
        .eq("key", FALLBACK_SETTINGS_KEY)
        .maybeSingle();

      const mergedCloudMap = {
        ...(existingSetting.data?.value &&
        typeof existingSetting.data.value === "object" &&
        !Array.isArray(existingSetting.data.value)
          ? (existingSetting.data.value as Record<string, string>)
          : {}),
        ...updatedMap,
      };

      if (existingSetting.data?.id) {
        await safeSupabaseWrite(supabase, {
          table: "app_settings",
          operation: "update",
          matchColumn: "id",
          matchValue: existingSetting.data.id,
          payload: {
            key: FALLBACK_SETTINGS_KEY,
            value: mergedCloudMap,
            updated_at: nowIso,
          },
        });
      } else {
        await safeSupabaseWrite(supabase, {
          table: "app_settings",
          operation: "insert",
          payload: {
            key: FALLBACK_SETTINGS_KEY,
            value: mergedCloudMap,
            updated_at: nowIso,
          },
        });
      }

      await refresh();
    } catch (err) {
      setAlerts(previousAlerts);
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo confirmar la alerta de faltante."
      );
    } finally {
      setResolvingIds((prev) => {
        const next = { ...prev };
        delete next[alert.id];
        return next;
      });
    }
  }

  async function copyReport() {
    const report = alerts
      .map((alert) => {
        const datesLabel =
          alert.missing_dates.length > 0
            ? alert.missing_dates.join(", ")
            : "Fecha pendiente";
        const countLabel =
          alert.occurrences > 1 ? ` (${alert.occurrences} veces)` : "";
        return `• ${alert.product_name}${countLabel} · Pedido: ${datesLabel}`;
      })
      .join("\n");
    try {
      await navigator.clipboard.writeText(
        `FALTANTES PENDIENTES DE ALMACÉN · LE CHIQUE\n${report}`
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo copiar el reporte."
      );
    }
  }

  return (
    <div
      ref={containerRef}
      className={
        placement === "inline"
          ? "relative z-40 print:hidden"
          : "fixed right-3.5 top-3 z-[70] print:hidden"
      }
    >
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label={`Faltantes de almacén: ${alerts.length}`}
          aria-expanded={open}
          onClick={() => setOpen((curr) => !curr)}
          className={`relative flex h-10 w-10 items-center justify-center rounded-full border transition-studio cursor-pointer ${
            alerts.length > 0
              ? "border-yellow-400 bg-yellow-50 text-slate-950 ring-2 ring-yellow-300/60 hover:bg-yellow-100"
              : "border-line bg-white text-ink-2 hover:bg-surface-2"
          } ${placement === "inline" ? "" : "shadow-sm"}`}
        >
          <Bell className="h-4.5 w-4.5" />
          {(alerts.length > 0 || error) && (
            <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#E11D48] px-1 font-mono text-[11px] font-bold text-white shadow-xs">
              {error ? "!" : alerts.length}
            </span>
          )}
        </button>
      </div>

      {open && (
        <div className="absolute right-0 top-12 w-[min(92vw,410px)] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-[#FAF9F5] px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Faltantes de Almacén
                </h2>
                {alerts.length > 0 && (
                  <span className="rounded-full bg-yellow-200 px-2 py-0.5 font-mono text-[10px] font-bold text-slate-950">
                    {alerts.length} {alerts.length === 1 ? "activo" : "activos"}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                Fijos hasta marcar resuelto con palomita (✓)
              </p>
            </div>

            <div className="flex items-center gap-1">
              {alerts.length > 0 && (
                <button
                  type="button"
                  onClick={() => void copyReport()}
                  title="Copiar lista para Almacén"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  <Copy className="h-3 w-3" />
                  <span>{copied ? "Copiado" : "Copiar"}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar panel de notificaciones"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {error && (
            <p
              role="alert"
              className="border-b border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700"
            >
              {error}
            </p>
          )}

          <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100">
            {alerts.length === 0 ? (
              <div className="px-4 py-7 text-center">
                <p className="text-xs font-medium text-slate-500">
                  Sin productos faltantes pendientes por aclarar.
                </p>
              </div>
            ) : (
              alerts.map((alert) => {
                const isResolving = Boolean(resolvingIds[alert.id]);
                const formattedDates =
                  alert.missing_dates.length > 0
                    ? alert.missing_dates
                        .map((d) => formatShortSpanishDate(d))
                        .join(", ")
                    : "Sin fecha";

                return (
                  <div
                    key={alert.id}
                    className="flex items-center justify-between gap-3 bg-yellow-50/40 px-4 py-2.5 hover:bg-yellow-50/80 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="bg-yellow-100/90 underline decoration-yellow-500 decoration-[2.5px] underline-offset-4 font-bold text-slate-950 text-xs px-1.5 py-0.5 rounded break-words">
                          {alert.product_name}
                        </span>
                        {alert.occurrences > 1 && (
                          <span className="rounded-full bg-[#E11D48] px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                            Faltó {alert.occurrences} veces
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[11px] text-slate-600">
                        Pedido: <strong>{formattedDates}</strong>
                      </p>
                    </div>

                    {canClarify && (
                      <button
                        type="button"
                        disabled={isResolving}
                        aria-label={`Resolver faltante: ${alert.product_name}`}
                        title="Confirmar resuelto / recibido (✓)"
                        onClick={() => void clarify(alert)}
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-300 bg-emerald-50 text-emerald-700 shadow-2xs hover:border-emerald-600 hover:bg-emerald-600 hover:text-white transition-all cursor-pointer disabled:opacity-50"
                      >
                        <Check className="h-4 w-4 stroke-[2.8]" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
