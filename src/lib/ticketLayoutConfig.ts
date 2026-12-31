"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";

export type TicketBlockId = "brand" | "guest" | "meta" | "courses" | "observations";
export type TicketFontFamily = "mono" | "sans" | "condensed" | "serif";
export type TicketPaperPreset = "letter" | "legal" | "a4" | "custom";
export type TicketFieldType =
  | "pax"
  | "waiter"
  | "table"
  | "room"
  | "hour"
  | "category"
  | "custom";
export type TicketGuestRightType = TicketFieldType | "hidden";

export interface TicketMetaFieldConfig {
  id: string;
  type: TicketFieldType;
  label: string;
  visible: boolean;
  row: 1 | 2 | 3;
  displayStyle: "box" | "underline" | "plain" | "inverted";
  valueSource: "system" | "blank";
  widthMode: "auto" | "flex" | "fixed";
  fixedWidthMm: number;
  valueFontPt: number;
}

export interface TicketCustomBlock {
  id: string;
  type: "text" | "pen_field" | "divider";
  position: "top" | "after_header" | "before_obs" | "bottom";
  label: string;
  fontSizePt: number;
  align: "left" | "center" | "right";
  bold: boolean;
  heightMm: number;
}

export interface SavedTicketPreset {
  id: string;
  name: string;
  updatedAt: string;
  config: TicketLayoutConfig;
}

export interface TicketLayoutConfig {
  // Propiedades base (100% retrocompatibles)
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

  // Hoja, calibración y guillotina
  paperPreset?: TicketPaperPreset;
  customPaperWidthMm?: number;
  customPaperHeightMm?: number;
  offsetXMm?: number;
  offsetYMm?: number;
  cutGuides?: "none" | "dashed";

  // Marco exterior y tipografías
  fontFamily?: TicketFontFamily;
  tableFontFamily?: TicketFontFamily;
  outerBorderPt?: number;
  outerBorderStyle?: "solid" | "double" | "dashed" | "none";
  borderRadiusMm?: number;
  ticketPaddingMm?: number;

  // Estructura de bloques
  blockOrder?: TicketBlockId[];
  hiddenBlocks?: TicketBlockId[];
  customBlocks?: TicketCustomBlock[];

  // Encabezado / Marca / Logo
  brandText?: string;
  brandFontPt?: number;
  brandAlign?: "left" | "center" | "right";
  brandInverted?: boolean;
  showSlotNumberOnBlank?: boolean;
  logoDataUrl?: string;
  logoWidthMm?: number;

  // Huésped y Campo Derecho (Mesa / Hora / Libre)
  guestNameMode?: "surname" | "full_name" | "blank_line";
  alwaysShowHonorificLabel?: boolean;
  honorificLabel?: string;
  hourMode?: "system" | "blank_line" | "hidden";
  hourLabel?: string;
  hourFontPt?: number;
  guestRightType?: TicketGuestRightType;
  guestRightLabel?: string;
  guestRightSource?: "system" | "blank";
  guestRightStyle?: "box" | "underline" | "plain" | "inverted";
  guestRightWidthMm?: number;
  guestAlign?: "space-between" | "left" | "center";

  // Constructor libre de campos (PAX / MESERO / MESA / HAB / HORA / Libres)
  metaFontPt?: number;
  paxBadgeFontPt?: number;
  metaFields?: TicketMetaFieldConfig[];

  // Tabla de tiempos y carriles
  courseHeaderLabel?: string;
  changeHeaderLabel?: string;
  trabHeaderLabel?: string;
  saleHeaderLabel?: string;
  extraLaneHeaderLabel?: string;
  showChangeColumn?: boolean;
  showTrabColumn?: boolean;
  showSaleColumn?: boolean;
  showExtraLaneColumn?: boolean;
  colDishPct?: number;
  colChangePct?: number;
  colTrabPct?: number;
  colSalePct?: number;
  colExtraPct?: number;
  tableHeaderFontPt?: number;
  changeFontPt?: number;
  lineHeight?: number;
  changePrefix?: "* " | "\u2022 " | "";
  highlightChangedRows?: boolean;
  showSectionHeaders?: boolean;
  sectionFullWidth?: boolean;
  sectionBgColor?: string;
  sectionTextColor?: string;
  sectionAlign?: "left" | "center" | "right";
  rowBorderPt?: number;
  laneBorderPt?: number;
  boxMarkerShape?: "square" | "circle";
  boxMarkerSizeMm?: number;

  // Observaciones
  obsEnabled?: boolean;
  obsAllergiesPlacement?: "inside" | "outside";
  obsTitle?: string;
  obsTitleFontPt?: number;
  obsTextFontPt?: number;
  obsIncludeAllergies?: boolean;
  obsIncludeCelebrations?: boolean;
  obsIncludeNotes?: boolean;
  obsGuideLines?: number;
  obsInnerFrame?: boolean;
}

export const DEFAULT_META_FIELDS: TicketMetaFieldConfig[] = [
  {
    id: "pax",
    type: "pax",
    label: "PAX:",
    visible: true,
    row: 1,
    displayStyle: "plain",
    valueSource: "system",
    widthMode: "auto",
    fixedWidthMm: 9,
    valueFontPt: 12.5,
  },
  {
    id: "waiter",
    type: "waiter",
    label: "MESERO:",
    visible: true,
    row: 1,
    displayStyle: "underline",
    valueSource: "system",
    widthMode: "flex",
    fixedWidthMm: 22,
    valueFontPt: 7.2,
  },
  {
    id: "hour_res",
    type: "hour",
    label: "HORA:",
    visible: true,
    row: 2,
    displayStyle: "plain",
    valueSource: "system",
    widthMode: "auto",
    fixedWidthMm: 14,
    valueFontPt: 7.5,
  },
  {
    id: "hour_arrival",
    type: "hour",
    label: "HORA:",
    visible: true,
    row: 2,
    displayStyle: "underline",
    valueSource: "blank",
    widthMode: "fixed",
    fixedWidthMm: 11,
    valueFontPt: 7.5,
  },
];

export const DEFAULT_BLOCK_ORDER: TicketBlockId[] = [
  "brand",
  "guest",
  "meta",
  "courses",
  "observations",
];

export const DEFAULT_TICKET_LAYOUT: TicketLayoutConfig = {
  ticketWidthMm: 60,
  orientation: "landscape",
  columnsPerPage: 4,
  pageMarginMm: 6,
  columnGapMm: 0,
  innerBoxes: true,
  timeFormat: "12h",
  wrapDishNames: true,
  checkColumnStyle: "open_lanes",
  obsMinHeightMm: 26,
  headerFontPt: 11,
  dishFontPt: 6.7,
  sectionFontPt: 6.1,
  rowPaddingPx: 2.0,
  showHonorific: false,

  paperPreset: "letter",
  customPaperWidthMm: 279.4,
  customPaperHeightMm: 215.9,
  offsetXMm: 0,
  offsetYMm: 0,
  cutGuides: "dashed",

  fontFamily: "mono",
  tableFontFamily: "sans",
  outerBorderPt: 0.9,
  outerBorderStyle: "solid",
  borderRadiusMm: 1,
  ticketPaddingMm: 1.6,

  blockOrder: DEFAULT_BLOCK_ORDER,
  hiddenBlocks: [],
  customBlocks: [],

  brandText: "",
  brandFontPt: 7.2,
  brandAlign: "center",
  brandInverted: false,
  showSlotNumberOnBlank: true,
  logoDataUrl: "",
  logoWidthMm: 18,

  guestNameMode: "surname",
  alwaysShowHonorificLabel: false,
  honorificLabel: "SR./SRA.:",
  hourMode: "hidden",
  hourLabel: "HORA:",
  hourFontPt: 7.9,
  guestRightType: "table",
  guestRightLabel: "MESA:",
  guestRightSource: "blank",
  guestRightStyle: "underline",
  guestRightWidthMm: 9,
  guestAlign: "space-between",

  metaFontPt: 6.8,
  paxBadgeFontPt: 12.5,
  metaFields: DEFAULT_META_FIELDS,

  courseHeaderLabel: "CURSO",
  changeHeaderLabel: "CAMBIO",
  trabHeaderLabel: "TRAB",
  saleHeaderLabel: "SALE",
  extraLaneHeaderLabel: "FIRMA",
  showChangeColumn: true,
  showTrabColumn: true,
  showSaleColumn: true,
  showExtraLaneColumn: false,
  colDishPct: 46,
  colChangePct: 30,
  colTrabPct: 12,
  colSalePct: 12,
  colExtraPct: 10,
  tableHeaderFontPt: 5.8,
  changeFontPt: 6.6,
  lineHeight: 1.15,
  changePrefix: "* ",
  highlightChangedRows: true,
  showSectionHeaders: true,
  sectionFullWidth: true,
  sectionBgColor: "#18181b",
  sectionTextColor: "#ffffff",
  sectionAlign: "center",
  rowBorderPt: 0.45,
  laneBorderPt: 0.6,
  boxMarkerShape: "square",
  boxMarkerSizeMm: 2.8,

  obsEnabled: true,
  obsAllergiesPlacement: "inside",
  obsTitle: "",
  obsTitleFontPt: 6.8,
  obsTextFontPt: 7.7,
  obsIncludeAllergies: true,
  obsIncludeCelebrations: true,
  obsIncludeNotes: true,
  obsGuideLines: 0,
  obsInnerFrame: true,
};

export const CLASSIC_LEFT_PLUMON_PRESET: TicketLayoutConfig = {
  ...DEFAULT_TICKET_LAYOUT,
  ticketWidthMm: 61,
  columnsPerPage: 4,
  brandText: "Le Chique ({{fecha}})",
  brandAlign: "center",
  brandFontPt: 8.2,
  alwaysShowHonorificLabel: true,
  honorificLabel: "SR./SRA.:",
  headerFontPt: 11.5,
  hourMode: "hidden",
  guestRightType: "hidden",
  sectionFullWidth: true,
  checkColumnStyle: "open_lanes",
  obsMinHeightMm: 26,
  obsInnerFrame: true,
  metaFields: [
    {
      id: "pax",
      type: "pax",
      label: "PAX:",
      visible: true,
      row: 1,
      displayStyle: "box",
      valueSource: "system",
      widthMode: "auto",
      fixedWidthMm: 10,
      valueFontPt: 11.5,
    },
    {
      id: "table",
      type: "table",
      label: "MESA:",
      visible: true,
      row: 1,
      displayStyle: "underline",
      valueSource: "blank",
      widthMode: "flex",
      fixedWidthMm: 14,
      valueFontPt: 8,
    },
    {
      id: "hour",
      type: "hour",
      label: "HORA:",
      visible: true,
      row: 1,
      displayStyle: "underline",
      valueSource: "system",
      widthMode: "auto",
      fixedWidthMm: 14,
      valueFontPt: 7.8,
    },
    {
      id: "waiter",
      type: "waiter",
      label: "MESERO:",
      visible: true,
      row: 2,
      displayStyle: "underline",
      valueSource: "system",
      widthMode: "flex",
      fixedWidthMm: 30,
      valueFontPt: 8.2,
    },
  ],
};

export function resolveGuestRightSlot(cfg?: TicketLayoutConfig): {
  type: TicketGuestRightType;
  label: string;
  valueSource: "system" | "blank";
  displayStyle: "box" | "underline" | "plain" | "inverted";
  widthMm: number;
  fontPt: number;
} {
  const c = cfg ?? DEFAULT_TICKET_LAYOUT;
  const fontPt = Number(c.hourFontPt) || 7.9;
  const widthMm = Math.max(4, Math.min(35, Number(c.guestRightWidthMm) || 9));

  if (c.guestRightType) {
    const defaultLabel =
      c.guestRightType === "table"
        ? "MESA:"
        : c.guestRightType === "hour"
          ? "HORA:"
          : c.guestRightType === "room"
            ? "HAB:"
            : c.guestRightType === "waiter"
              ? "MESERO:"
              : c.guestRightType === "pax"
                ? "PAX:"
                : c.guestRightType === "category"
                  ? "CAT:"
                  : "";
    return {
      type: c.guestRightType,
      label: c.guestRightLabel !== undefined ? c.guestRightLabel : defaultLabel,
      valueSource: c.guestRightSource ?? "blank",
      displayStyle: c.guestRightStyle ?? "underline",
      widthMm,
      fontPt,
    };
  }

  const legacyMode = c.hourMode ?? "hidden";
  if (legacyMode === "hidden") {
    return {
      type: "hidden",
      label: c.hourLabel ?? "HORA:",
      valueSource: "blank",
      displayStyle: "underline",
      widthMm,
      fontPt,
    };
  }
  if (legacyMode === "blank_line") {
    return {
      type: "hour",
      label: c.hourLabel ?? "HORA:",
      valueSource: "blank",
      displayStyle: "underline",
      widthMm,
      fontPt,
    };
  }
  return {
    type: "hour",
    label: "",
    valueSource: "system",
    displayStyle: "plain",
    widthMm,
    fontPt,
  };
}

export function getPaperDimensionsMm(config: TicketLayoutConfig): { widthMm: number; heightMm: number } {
  const preset = config.paperPreset ?? "letter";
  if (preset === "custom") {
    return {
      widthMm: Math.max(60, Math.min(500, Number(config.customPaperWidthMm) || 279.4)),
      heightMm: Math.max(80, Math.min(600, Number(config.customPaperHeightMm) || 215.9)),
    };
  }
  const base =
    preset === "legal"
      ? { short: 215.9, long: 355.6 }
      : preset === "a4"
        ? { short: 210, long: 297 }
        : { short: 215.9, long: 279.4 };

  return config.orientation === "landscape"
    ? { widthMm: base.long, heightMm: base.short }
    : { widthMm: base.short, heightMm: base.long };
}

export function resolveFontStack(family?: TicketFontFamily): string {
  switch (family) {
    case "sans":
      return '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    case "condensed":
      return '"Arial Narrow", "Roboto Condensed", "Helvetica Neue", Arial, sans-serif';
    case "serif":
      return 'Georgia, "Times New Roman", Times, serif';
    case "mono":
    default:
      return 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';
  }
}

export function computeNormalizedColumnWidths(layout?: TicketLayoutConfig): {
  dish: number;
  change: number;
  trab: number;
  sale: number;
  extra: number;
  visibleCount: number;
} {
  const c = { ...DEFAULT_TICKET_LAYOUT, ...(layout ?? {}) };
  const rawDish = Math.max(15, Number(c.colDishPct) || 46);
  const rawChange = c.showChangeColumn === false ? 0 : Math.max(8, Number(c.colChangePct) || 30);
  const rawTrab = c.showTrabColumn === false ? 0 : Math.max(6, Number(c.colTrabPct) || 12);
  const rawSale = c.showSaleColumn === false ? 0 : Math.max(6, Number(c.colSalePct) || 12);
  const rawExtra = c.showExtraLaneColumn ? Math.max(6, Number(c.colExtraPct) || 10) : 0;

  const sum = rawDish + rawChange + rawTrab + rawSale + rawExtra || 100;
  const norm = (v: number) => Number(((v / sum) * 100).toFixed(2));
  const visibleCount =
    1 +
    (rawChange > 0 ? 1 : 0) +
    (rawTrab > 0 ? 1 : 0) +
    (rawSale > 0 ? 1 : 0) +
    (rawExtra > 0 ? 1 : 0);

  return {
    dish: norm(rawDish),
    change: norm(rawChange),
    trab: norm(rawTrab),
    sale: norm(rawSale),
    extra: norm(rawExtra),
    visibleCount,
  };
}

export function validateTicketLayout(value: unknown): TicketLayoutConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("El dise\u00f1o de comanda no es v\u00e1lido.");
  }
  const raw = value as Partial<TicketLayoutConfig>;

  // Preservar compatibilidad con presets antiguos que solo guardaban hourMode
  const guestRightPatch: Partial<TicketLayoutConfig> = raw.guestRightType
    ? {}
    : raw.hourMode === "hidden"
      ? { guestRightType: "hidden" }
      : raw.hourMode === "blank_line"
        ? {
            guestRightType: "hour",
            guestRightLabel: raw.hourLabel ?? "HORA:",
            guestRightSource: "blank",
            guestRightStyle: "underline",
          }
        : raw.hourMode === "system"
          ? {
              guestRightType: "hour",
              guestRightLabel: "",
              guestRightSource: "system",
              guestRightStyle: "plain",
            }
          : {};

  const c: TicketLayoutConfig = {
    ...DEFAULT_TICKET_LAYOUT,
    ...raw,
    ...guestRightPatch,
    blockOrder:
      Array.isArray(raw.blockOrder) && raw.blockOrder.length > 0
        ? raw.blockOrder.filter((b): b is TicketBlockId =>
            DEFAULT_BLOCK_ORDER.includes(b as TicketBlockId)
          )
        : [...DEFAULT_BLOCK_ORDER],
    hiddenBlocks: Array.isArray(raw.hiddenBlocks)
      ? raw.hiddenBlocks.filter((b): b is TicketBlockId =>
          DEFAULT_BLOCK_ORDER.includes(b as TicketBlockId)
        )
      : [],
    metaFields:
      Array.isArray(raw.metaFields) && raw.metaFields.length > 0
        ? raw.metaFields
        : DEFAULT_META_FIELDS,
    customBlocks: Array.isArray(raw.customBlocks) ? raw.customBlocks : [],
  };

  for (const b of DEFAULT_BLOCK_ORDER) {
    if (!c.blockOrder!.includes(b)) {
      c.blockOrder!.push(b);
    }
  }

  const ranges: Array<[keyof TicketLayoutConfig, number, number]> = [
    ["ticketWidthMm", 40, 100],
    ["columnsPerPage", 1, 5],
    ["pageMarginMm", 0, 25],
    ["columnGapMm", 0, 20],
    ["obsMinHeightMm", 10, 100],
    ["headerFontPt", 6, 24],
    ["dishFontPt", 5, 14],
    ["sectionFontPt", 5, 14],
    ["rowPaddingPx", 0, 10],
  ];

  for (const [key, min, max] of ranges) {
    const n = c[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) {
      throw new Error(`Valor inv\u00e1lido: ${key}.`);
    }
  }

  if (
    !Number.isInteger(c.columnsPerPage) ||
    !["portrait", "landscape"].includes(c.orientation) ||
    !["12h", "24h"].includes(c.timeFormat) ||
    !["open_lanes", "boxes"].includes(c.checkColumnStyle) ||
    typeof c.innerBoxes !== "boolean" ||
    typeof c.wrapDishNames !== "boolean" ||
    typeof c.showHonorific !== "boolean"
  ) {
    throw new Error("El dise\u00f1o de comanda contiene opciones inv\u00e1lidas.");
  }

  const { widthMm: paperW } = getPaperDimensionsMm(c);
  const maxPortraitCols = (c.paperPreset ?? "letter") === "custom" ? c.columnsPerPage : 3;
  const columns =
    c.orientation === "portrait"
      ? Math.min(c.columnsPerPage, maxPortraitCols)
      : c.columnsPerPage;

  if (columns * c.ticketWidthMm + (columns - 1) * c.columnGapMm + 2 * c.pageMarginMm > paperW + 0.2) {
    throw new Error("Las comandas no caben en el ancho de la hoja carta.");
  }

  return c;
}

export function useTicketLayoutConfig() {
  const [config, setConfig] = useState<TicketLayoutConfig>(DEFAULT_TICKET_LAYOUT);
  const [presets, setPresets] = useState<SavedTicketPreset[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      const client = getSupabaseClient();
      const [mainRes, presetsRes] = await Promise.all([
        client
          .from("app_settings")
          .select("value")
          .eq("key", "ticket_layout_config")
          .maybeSingle(),
        client
          .from("app_settings")
          .select("value")
          .eq("key", "ticket_layout_presets")
          .maybeSingle(),
      ]);

      if (mainRes.error) throw mainRes.error;
      const current = mainRes.data
        ? validateTicketLayout(mainRes.data.value)
        : DEFAULT_TICKET_LAYOUT;
      setConfig(current);

      if (!presetsRes.error && presetsRes.data && Array.isArray(presetsRes.data.value)) {
        const validList: SavedTicketPreset[] = [];
        for (const item of presetsRes.data.value as SavedTicketPreset[]) {
          try {
            if (item && typeof item.name === "string" && item.config) {
              validList.push({
                id: String(item.id || crypto.randomUUID()),
                name: item.name,
                updatedAt: String(item.updatedAt || new Date().toISOString()),
                config: validateTicketLayout(item.config),
              });
            }
          } catch {
            // Ignorar preset corrupto
          }
        }
        setPresets(validList);
      }

      setError("");
      return current;
    } catch (cause) {
      setError(
        cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string"
          ? cause.message
          : "No se pudo cargar el dise\u00f1o de comanda."
      );
      return null;
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh();
    }, 0);
    if (!isSupabaseConfigured) return () => window.clearTimeout(timer);
    const client = getSupabaseClient();
    const channel = client
      .channel(`ticket-layout-${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "app_settings",
          filter: "key=eq.ticket_layout_config",
        },
        () => {
          void refresh();
        }
      )
      .subscribe();
    return () => {
      window.clearTimeout(timer);
      void client.removeChannel(channel);
    };
  }, [refresh]);

  const save = useCallback(async (next: TicketLayoutConfig) => {
    const valid = validateTicketLayout(next);
    const { error: saveError } = await getSupabaseClient()
      .from("app_settings")
      .upsert({ key: "ticket_layout_config", value: valid }, { onConflict: "key" });
    if (saveError) throw new Error(saveError.message);
    setConfig(valid);
    setError("");
  }, []);

  const savePresets = useCallback(async (nextList: SavedTicketPreset[]) => {
    const { error: saveError } = await getSupabaseClient()
      .from("app_settings")
      .upsert({ key: "ticket_layout_presets", value: nextList }, { onConflict: "key" });
    if (saveError) throw new Error(saveError.message);
    setPresets(nextList);
  }, []);

  return { config, presets, loaded, error, refresh, save, savePresets };
}