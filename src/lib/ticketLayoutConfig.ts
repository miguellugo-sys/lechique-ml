"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";

export interface TicketLayoutConfig {
  ticketWidthMm: number;
  orientation: "landscape" | "portrait";
  columnsPerPage: number;
  pageMarginMm: number;
  columnGapMm: number;
  innerBoxes: boolean;
  timeFormat: "12h" | "24h";
  wrapDishNames: boolean;
  checkColumnStyle: "open_lanes" | "boxes";
  obsMinHeightMm: number;
  headerFontPt: number;
  dishFontPt: number;
  sectionFontPt: number;
  rowPaddingPx: number;
  showHonorific: boolean;
}

export const DEFAULT_TICKET_LAYOUT: TicketLayoutConfig = {
  ticketWidthMm: 60, orientation: "landscape", columnsPerPage: 4,
  pageMarginMm: 6, columnGapMm: 4.5, innerBoxes: true, timeFormat: "12h",
  wrapDishNames: true, checkColumnStyle: "open_lanes", obsMinHeightMm: 34,
  headerFontPt: 10, dishFontPt: 6.7, sectionFontPt: 6.1, rowPaddingPx: 1.8,
  showHonorific: false,
};

export function validateTicketLayout(value: unknown): TicketLayoutConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("El diseño de comanda no es válido.");
  const c = { ...DEFAULT_TICKET_LAYOUT, ...value } as TicketLayoutConfig;
  const ranges: Array<[keyof TicketLayoutConfig, number, number]> = [
    ["ticketWidthMm", 40, 100], ["columnsPerPage", 1, 5], ["pageMarginMm", 0, 25],
    ["columnGapMm", 0, 20], ["obsMinHeightMm", 10, 100], ["headerFontPt", 6, 20],
    ["dishFontPt", 5, 14], ["sectionFontPt", 5, 14], ["rowPaddingPx", 0, 10],
  ];
  for (const [key, min, max] of ranges) {
    const n = c[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) throw new Error(`Valor inválido: ${key}.`);
  }
  if (!Number.isInteger(c.columnsPerPage) || !["portrait", "landscape"].includes(c.orientation) ||
      !["12h", "24h"].includes(c.timeFormat) || !["open_lanes", "boxes"].includes(c.checkColumnStyle) ||
      typeof c.innerBoxes !== "boolean" || typeof c.wrapDishNames !== "boolean" || typeof c.showHonorific !== "boolean") {
    throw new Error("El diseño de comanda contiene opciones inválidas.");
  }
  const columns = c.orientation === "portrait" ? Math.min(c.columnsPerPage, 3) : c.columnsPerPage;
  if (columns * c.ticketWidthMm + (columns - 1) * c.columnGapMm + 2 * c.pageMarginMm > (c.orientation === "landscape" ? 279.4 : 215.9)) {
    throw new Error("Las comandas no caben en el ancho de la hoja carta.");
  }
  return c;
}

export function useTicketLayoutConfig() {
  const [config, setConfig] = useState(DEFAULT_TICKET_LAYOUT);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const { data, error: queryError } = await getSupabaseClient()
        .from("app_settings").select("value").eq("key", "ticket_layout_config").maybeSingle();
      if (queryError) throw queryError;
      const current = data ? validateTicketLayout(data.value) : DEFAULT_TICKET_LAYOUT;
      setConfig(current);
      setError("");
      return current;
    } catch (cause) {
      setError(cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string"
        ? cause.message : "No se pudo cargar el diseño de comanda.");
      return null;
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    if (!isSupabaseConfigured) return () => window.clearTimeout(timer);
    const client = getSupabaseClient();
    const channel = client.channel(`ticket-layout-${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "app_settings", filter: "key=eq.ticket_layout_config" }, () => { void refresh(); })
      .subscribe();
    return () => { window.clearTimeout(timer); void client.removeChannel(channel); };
  }, [refresh]);

  const save = useCallback(async (next: TicketLayoutConfig) => {
    const valid = validateTicketLayout(next);
    const { error: saveError } = await getSupabaseClient().from("app_settings")
      .upsert({ key: "ticket_layout_config", value: valid }, { onConflict: "key" });
    if (saveError) throw new Error(saveError.message);
    setConfig(valid);
    setError("");
  }, []);
  return { config, loaded, error, refresh, save };
}
