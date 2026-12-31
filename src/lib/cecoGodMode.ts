"use client";

import { useCallback, useEffect, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";

export type CecoModuleId =
  | "comandas"
  | "postres"
  | "pedidos"
  | "caja"
  | "cierre"
  | "historico"
  | "menu"
  | "extras";

export interface CecoFeatureDef {
  key: string;
  label: string;
  hint: string;
}

export interface CecoModuleCatalogItem {
  id: CecoModuleId;
  label: string;
  zone: "Operaci\u00f3n en Vivo" | "Cierre & Finanzas" | "Admin & Transversales";
  features: CecoFeatureDef[];
}

export const CECO_MODULE_CATALOG: CecoModuleCatalogItem[] = [
  {
    id: "comandas",
    label: "Pase & Comandas",
    zone: "Operaci\u00f3n en Vivo",
    features: [
      { key: "pdf_opentable_ia", label: "Importar PDF OpenTable IA", hint: "Lectura autom\u00e1tica de reservas, alergias y notas" },
      { key: "manual_reservation", label: "Reserva manual", hint: "Alta r\u00e1pida de walk-ins y mesas manuales" },
      { key: "print_tickets_3x", label: "Impresi\u00f3n 3\u00d7 y en blanco", hint: "Tiraje f\u00edsico de comandas por hoja" },
      { key: "pre_briefing_sheet", label: "Hoja de Pre-Briefing", hint: "Resumen imprimible de alergias y VIPs del turno" },
      { key: "ai_allergy_resolver", label: "Motor IA de alergias", hint: "Sustituciones autom\u00e1ticas por comensal" },
      { key: "table_timers", label: "Cron\u00f3metros y marcha de tiempos", hint: "Control de tiempos desde Mezcal hasta Bombones" },
      { key: "dual_waiter_vip", label: "2 meseros en Mesa Chef / Privado", hint: "Selector doble en mesas especiales" },
    ],
  },
  {
    id: "postres",
    label: "Postres \u00b7 Reposter\u00eda",
    zone: "Operaci\u00f3n en Vivo",
    features: [
      { key: "live_board", label: "Comandero en vivo (Trabajando / Listo)", hint: "Sem\u00e1foro t\u00e1ctil por postre y opci\u00f3n Deshacer" },
      { key: "full_guest_names", label: "Nombres completos del hu\u00e9sped", hint: "Visualizaci\u00f3n completa sin recortar apellido" },
      { key: "celebration_cake", label: "Etiquetas y Pastel de celebraci\u00f3n", hint: "Inserci\u00f3n autom\u00e1tica en cumplea\u00f1os/aniversarios" },
      { key: "sweet_allergy_alerts", label: "Alertas de alergias dulces", hint: "Resaltado de l\u00e1cteos, gluten, nueces, cacao y huevo" },
      { key: "inline_table_pax_edit", label: "Edici\u00f3n r\u00e1pida de Mesa y PAX", hint: "Ajuste en l\u00ednea desde pasteler\u00eda" },
    ],
  },
  {
    id: "pedidos",
    label: "Pedidos de Almac\u00e9n",
    zone: "Operaci\u00f3n en Vivo",
    features: [
      { key: "sap_scanner_ia", label: "Carga y esc\u00e1ner de pedidos SAP", hint: "Extracci\u00f3n de insumos, c\u00f3digos y cobertura" },
      { key: "excel_reception_mode", label: "Recepci\u00f3n r\u00e1pida modo Excel", hint: "Botones Entregado, Parcial y Sin existencia" },
      { key: "repeat_stockout_alerts", label: "Alertas de 2\u00aa vez sin existencia", hint: "Detecci\u00f3n de reincidencias de almac\u00e9n" },
      { key: "pax_budget_analytics", label: "Anal\u00edtica y presupuesto por PAX", hint: "Control de costo real vs. meta por comensal" },
    ],
  },
  {
    id: "caja",
    label: "Caja del Turno",
    zone: "Cierre & Finanzas",
    features: [
      { key: "preload_from_comandas", label: "Auto-carga desde Comandas", hint: "Sincroniza mesas, habitaciones y PAX del turno" },
      { key: "category_rates_discounts", label: "Tarifas por categor\u00eda y descuentos", hint: "C\u00e1lculo autom\u00e1tico Hu\u00e9sped Xcaret / Preferente / MDC" },
      { key: "extra_beverages_breakdown", label: "Maridajes, Botellas y Barra Premium", hint: "Desglose detallado de ingresos de bebida" },
    ],
  },
  {
    id: "cierre",
    label: "Cierre Diario",
    zone: "Cierre & Finanzas",
    features: [
      { key: "cash_sync_validation", label: "Cuadre en vivo con Caja", hint: "Comparativa de alimentos, bebidas y PAX" },
      { key: "staff_brigade_capture", label: "Captura de brigada y responsables", hint: "Registro de cocineros A/B/C, chef y gerente" },
      { key: "shift_logbook", label: "Bit\u00e1cora operativa del turno", hint: "Notas ejecutivas e incidencias de cierre" },
      { key: "photo_evidence", label: "Galer\u00eda de evidencia fotogr\u00e1fica", hint: "Compresi\u00f3n y carga de fotos de cierre" },
      { key: "executive_pdf_export", label: "Reporte Ejecutivo PDF", hint: "Documento final listo para direcci\u00f3n" },
    ],
  },
  {
    id: "historico",
    label: "Anal\u00edtica & Hist\u00f3rico",
    zone: "Cierre & Finanzas",
    features: [
      { key: "revenue_pax_kpis", label: "KPIs acumulados de ventas y PAX", hint: "Tendencias por periodo y ticket promedio" },
      { key: "course_timing_metrics", label: "M\u00e9tricas de tiempos de servicio", hint: "Promedios Mezcal \u2192 Entrantes \u2192 Postres" },
    ],
  },
  {
    id: "menu",
    label: "Ingenier\u00eda de Men\u00fa (en Admin)",
    zone: "Admin & Transversales",
    features: [
      { key: "subrecipe_ai_detector", label: "Detector IA en sub-recetas ocultas", hint: "Infiere al\u00e9rgenos en bases, moles y fondos" },
      { key: "allergy_comanda_print", label: "Impresi\u00f3n de comandas de alergia", hint: "Selector individual o combinado de alergias" },
      { key: "event_menus", label: "Men\u00fas especiales de Evento", hint: "Activaci\u00f3n por fecha para grupos privados" },
    ],
  },
  {
    id: "extras",
    label: "Estudio & Transversales",
    zone: "Admin & Transversales",
    features: [
      { key: "team_calendar", label: "Calendario de Cocina (Vacaciones y Cumplea\u00f1os)", hint: "Visible en lectura para brigada; modificable solo por Admin" },
      { key: "papeleria_opalina", label: "Papeler\u00eda & Publisher Opalinas", hint: "Dise\u00f1o e impresi\u00f3n milim\u00e9trica de men\u00fas" },
      { key: "live_service_chat", label: "Chat de Servicio en vivo", hint: "Comunicaci\u00f3n sala-cocina en tiempo real" },
      { key: "ai_assistant_bot", label: "Bot Asistente Operativo IA", hint: "Consultas r\u00e1pidas del turno y PAX futuros" },
      { key: "monday_notes", label: "Notas Lunes (Junta de l\u00edderes)", hint: "Agenda colaborativa para liderazgo" },
      { key: "sunday_off_duty", label: "Modo Domingo (Dado Off-Duty)", hint: "Din\u00e1mica dominical para el equipo" },
    ],
  },
];

export interface CecoModuleState {
  enabled: boolean;
  features: Record<string, boolean>;
}

export interface CecoConfig {
  id: string;
  code: string;
  name: string;
  property: string;
  active: boolean;
  logoUrl: string;
  accentColor: string;
  loginHeadline: string;
  modules: Record<CecoModuleId, CecoModuleState>;
}

export interface GodModeLoginTheme {
  showCecoSelectorOnLogin: boolean;
  masterBrandTitle: string;
  masterBrandSubtitle: string;
  surfaceStyle: "editorial_light" | "obsidian_dark";
  defaultCecoId: string;
}

export interface GodModeCecosPayload {
  loginTheme: GodModeLoginTheme;
  cecos: CecoConfig[];
  updatedAt?: string;
}

export const GOD_MODE_SETTINGS_KEY = "god_mode_cecos_config";
export const GOD_MODE_CACHE_KEY = "lechique_god_mode_cache_v1";
export const ACTIVE_CECO_STORAGE_KEY = "lechique_active_ceco";

export function buildAllEnabledModules(enableAll = true): Record<CecoModuleId, CecoModuleState> {
  const out = {} as Record<CecoModuleId, CecoModuleState>;
  for (const mod of CECO_MODULE_CATALOG) {
    const featMap: Record<string, boolean> = {};
    for (const f of mod.features) {
      featMap[f.key] = enableAll;
    }
    out[mod.id] = {
      enabled: enableAll,
      features: featMap,
    };
  }
  return out;
}

export const DEFAULT_LE_CHIQUE_CECO: CecoConfig = {
  id: "le-chique",
  code: "CECO-LC01",
  name: "Le Chique",
  property: "Hotel Xcaret Arte",
  active: true,
  logoUrl: "/logos/lechique.png",
  accentColor: "#C41E3A",
  loginHeadline: "Acceso Operativo \u00b7 Estudio Culinario",
  modules: buildAllEnabledModules(true),
};

export const DEFAULT_GOD_MODE_CONFIG: GodModeCecosPayload = {
  loginTheme: {
    showCecoSelectorOnLogin: false,
    masterBrandTitle: "ML Culinary Operations",
    masterBrandSubtitle: "Selecciona tu Centro de Consumo para iniciar sesi\u00f3n",
    surfaceStyle: "editorial_light",
    defaultCecoId: "le-chique",
  },
  cecos: [DEFAULT_LE_CHIQUE_CECO],
};

export function normalizeGodModePayload(raw: unknown): GodModeCecosPayload {
  if (!raw || typeof raw !== "object") return DEFAULT_GOD_MODE_CONFIG;
  const obj = raw as Partial<GodModeCecosPayload>;
  const rawTheme = (obj.loginTheme ?? {}) as Partial<GodModeLoginTheme>;

  const rawList = Array.isArray(obj.cecos) ? obj.cecos : [];
  const normalizedCecos: CecoConfig[] = rawList
    .filter((item): item is CecoConfig => Boolean(item && typeof item === "object" && typeof item.id === "string"))
    .map((item) => {
      const baseModules = buildAllEnabledModules(true);
      const incomingMods = (item.modules ?? {}) as Partial<Record<CecoModuleId, Partial<CecoModuleState>>>;
      for (const mod of CECO_MODULE_CATALOG) {
        const inc = incomingMods[mod.id];
        if (!inc) continue;
        baseModules[mod.id].enabled = typeof inc.enabled === "boolean" ? inc.enabled : true;
        if (inc.features && typeof inc.features === "object") {
          for (const feat of mod.features) {
            if (typeof inc.features[feat.key] === "boolean") {
              baseModules[mod.id].features[feat.key] = Boolean(inc.features[feat.key]);
            }
          }
        }
      }
      return {
        id: item.id.trim().toLowerCase(),
        code: (item.code || `CECO-${item.id.slice(0, 4).toUpperCase()}`).trim(),
        name: (item.name || "Centro de Consumo").trim(),
        property: (item.property || "Grupo Xcaret").trim(),
        active: item.active !== false,
        logoUrl: (item.logoUrl || "/logos/ML.png").trim(),
        accentColor: /^#[0-9a-fA-F]{6}$/.test(item.accentColor || "") ? item.accentColor : "#141416",
        loginHeadline: (item.loginHeadline || `Operaci\u00f3n ${item.name || ""}`).trim(),
        modules: baseModules,
      };
    });

  if (!normalizedCecos.some((c) => c.id === "le-chique")) {
    normalizedCecos.unshift(DEFAULT_LE_CHIQUE_CECO);
  }

  const defaultId =
    typeof rawTheme.defaultCecoId === "string" &&
    normalizedCecos.some((c) => c.id === rawTheme.defaultCecoId)
      ? rawTheme.defaultCecoId
      : normalizedCecos[0].id;

  return {
    loginTheme: {
      showCecoSelectorOnLogin: Boolean(rawTheme.showCecoSelectorOnLogin),
      masterBrandTitle:
        typeof rawTheme.masterBrandTitle === "string" && rawTheme.masterBrandTitle.trim()
          ? rawTheme.masterBrandTitle.trim()
          : DEFAULT_GOD_MODE_CONFIG.loginTheme.masterBrandTitle,
      masterBrandSubtitle:
        typeof rawTheme.masterBrandSubtitle === "string" && rawTheme.masterBrandSubtitle.trim()
          ? rawTheme.masterBrandSubtitle.trim()
          : DEFAULT_GOD_MODE_CONFIG.loginTheme.masterBrandSubtitle,
      surfaceStyle:
        rawTheme.surfaceStyle === "obsidian_dark" ? "obsidian_dark" : "editorial_light",
      defaultCecoId: defaultId,
    },
    cecos: normalizedCecos,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : undefined,
  };
}

export function readCachedGodModeConfig(): GodModeCecosPayload {
  if (typeof window === "undefined") return DEFAULT_GOD_MODE_CONFIG;
  try {
    const raw = window.localStorage.getItem(GOD_MODE_CACHE_KEY);
    if (!raw) return DEFAULT_GOD_MODE_CONFIG;
    return normalizeGodModePayload(JSON.parse(raw));
  } catch {
    return DEFAULT_GOD_MODE_CONFIG;
  }
}

export function writeCachedGodModeConfig(payload: GodModeCecosPayload): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(GOD_MODE_CACHE_KEY, JSON.stringify(payload));
    window.dispatchEvent(new CustomEvent("lechique:ceco-config-updated"));
  } catch {
    // Ignorar quota de storage
  }
}

export function readSelectedCecoId(fallback = "le-chique"): string {
  if (typeof window === "undefined") return fallback;
  try {
    return window.localStorage.getItem(ACTIVE_CECO_STORAGE_KEY)?.trim() || fallback;
  } catch {
    return fallback;
  }
}

export function writeSelectedCecoId(cecoId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACTIVE_CECO_STORAGE_KEY, cecoId);
    window.dispatchEvent(new CustomEvent("lechique:ceco-config-updated"));
  } catch {
    // Ignorar quota de storage
  }
}

export function useActiveCecoConfig() {
  const [config, setConfig] = useState<GodModeCecosPayload>(() => readCachedGodModeConfig());
  const [selectedId, setSelectedId] = useState<string>(() =>
    readSelectedCecoId(DEFAULT_GOD_MODE_CONFIG.loginTheme.defaultCecoId)
  );

  useEffect(() => {
    let active = true;

    async function syncFromCloud() {
      if (!isSupabaseConfigured) return;
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", GOD_MODE_SETTINGS_KEY)
        .maybeSingle();
      if (!active || error || !data?.value) return;
      const normalized = normalizeGodModePayload(data.value);
      setConfig(normalized);
      try {
        window.localStorage.setItem(GOD_MODE_CACHE_KEY, JSON.stringify(normalized));
      } catch {
        // Ignorar
      }
    }

    const onLocalUpdate = () => {
      if (!active) return;
      const next = readCachedGodModeConfig();
      setConfig(next);
      setSelectedId(readSelectedCecoId(next.loginTheme.defaultCecoId));
    };

    void syncFromCloud();
    window.addEventListener("lechique:ceco-config-updated", onLocalUpdate);
    window.addEventListener("storage", onLocalUpdate);
    return () => {
      active = false;
      window.removeEventListener("lechique:ceco-config-updated", onLocalUpdate);
      window.removeEventListener("storage", onLocalUpdate);
    };
  }, []);

  const activeCeco =
    config.cecos.find((c) => c.id === selectedId && c.active) ??
    config.cecos.find((c) => c.id === config.loginTheme.defaultCecoId) ??
    config.cecos[0] ??
    DEFAULT_LE_CHIQUE_CECO;

  const isModuleEnabled = useCallback(
    (moduleId: CecoModuleId): boolean => {
      return activeCeco.modules[moduleId]?.enabled !== false;
    },
    [activeCeco]
  );

  const isFeatureEnabled = useCallback(
    (moduleId: CecoModuleId, featureKey: string): boolean => {
      const mod = activeCeco.modules[moduleId];
      if (!mod || !mod.enabled) return false;
      return mod.features[featureKey] !== false;
    },
    [activeCeco]
  );

  return {
    config,
    activeCeco,
    multiCecoActive: config.loginTheme.showCecoSelectorOnLogin || config.cecos.filter((c) => c.active).length > 1,
    isModuleEnabled,
    isFeatureEnabled,
  };
}