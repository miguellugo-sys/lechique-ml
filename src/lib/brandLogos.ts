"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";

export type BrandLogoSlot =
  | "ml_main"
  | "ml_dark"
  | "lechique_logo"
  | "michelin_logo"
  | "bot_avatar"
  | "pwa_icon";

export const DEFAULT_BRAND_LOGOS: Record<BrandLogoSlot, string> = {
  ml_main: "/logos/ML.png",
  ml_dark: "/logos/ML.png",
  lechique_logo: "/logos/lechique.png",
  michelin_logo: "/logos/michelin.png",
  bot_avatar: "/logos/avatar-robot-chef.png",
  pwa_icon: "/icons/icon-512x512.png",
};

export interface BrandLogoSlotMeta {
  slot: BrandLogoSlot;
  title: string;
  description: string;
  previewBg: "dark" | "light";
}

export const BRAND_LOGO_SLOTS: BrandLogoSlotMeta[] = [
  {
    slot: "ml_main",
    title: "Logo ML Principal",
    description: "Usado en login, splash e identidad ML (fondo oscuro).",
    previewBg: "dark",
  },
  {
    slot: "ml_dark",
    title: "Logo ML Oscuro / Fondo Claro",
    description: "Usado en cabeceras, pies y tarjetas con fondo claro.",
    previewBg: "light",
  },
  {
    slot: "lechique_logo",
    title: "Logo Le Chique",
    description: "Cabeceras, reportes oficiales y barras de navegación.",
    previewBg: "dark",
  },
  {
    slot: "michelin_logo",
    title: "Emblema Michelin",
    description: "Insignia lateral, login y encabezados.",
    previewBg: "dark",
  },
  {
    slot: "bot_avatar",
    title: "Avatar Asistente IA",
    description: "Ícono flotante y burbujas del asistente en chat.",
    previewBg: "dark",
  },
  {
    slot: "pwa_icon",
    title: "Ícono App Móvil / PWA",
    description: "Ícono de acceso directo para celular.",
    previewBg: "dark",
  },
];

const CACHE_KEY = "lechique_brand_logos_cache";
const UPDATED_EVENT = "lechique:brand-logos-updated";

export function getCachedBrandLogos(): Partial<Record<BrandLogoSlot, string>> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Partial<Record<BrandLogoSlot, string>> = {};
    for (const key of Object.keys(DEFAULT_BRAND_LOGOS) as BrandLogoSlot[]) {
      const val = parsed[key];
      if (typeof val === "string" && val.trim()) {
        clean[key] = val.trim();
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveCachedBrandLogos(
  logos: Partial<Record<BrandLogoSlot, string>>
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(logos));
    window.dispatchEvent(new CustomEvent(UPDATED_EVENT, { detail: logos }));
  } catch {
    // Ignorar errores de cuota
  }
}

export function getBrandLogoUrl(
  slot: BrandLogoSlot,
  fallbackPath?: string,
  overrides?: Partial<Record<BrandLogoSlot, string>>
): string {
  const cached = overrides ?? getCachedBrandLogos();
  const custom = cached[slot];
  if (typeof custom === "string" && custom.trim()) {
    return custom.trim();
  }
  return fallbackPath || DEFAULT_BRAND_LOGOS[slot];
}

export async function fetchBrandLogosFromSupabase(
  supabase: SupabaseClient
): Promise<Record<BrandLogoSlot, string>> {
  const merged: Record<BrandLogoSlot, string> = {
    ...DEFAULT_BRAND_LOGOS,
    ...getCachedBrandLogos(),
  };

  try {
    const { data, error } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "brand_logos")
      .maybeSingle();

    if (error) console.warn("No se pudieron cargar los logos; se usará la caché local.", error.message);
    if (!error && data?.value && typeof data.value === "object") {
      const val = data.value as Record<string, unknown>;
      for (const slot of Object.keys(DEFAULT_BRAND_LOGOS) as BrandLogoSlot[]) {
        const url = val[slot];
        if (typeof url === "string" && url.trim()) {
          merged[slot] = url.trim();
        }
      }
      saveCachedBrandLogos(merged);
    }
  } catch (error) {
    console.warn("No se pudieron cargar los logos; se usará la caché local.", error);
  }

  return merged;
}

export function useBrandLogos(): Record<BrandLogoSlot, string> {
  const [logos, setLogos] = useState<Record<BrandLogoSlot, string>>(() => ({
    ...DEFAULT_BRAND_LOGOS,
    ...getCachedBrandLogos(),
  }));

  useEffect(() => {
    let active = true;

    const handleUpdate = (e: Event) => {
      const detail = (e as CustomEvent<Partial<Record<BrandLogoSlot, string>>>)
        .detail;
      if (detail && active) {
        setLogos({ ...DEFAULT_BRAND_LOGOS, ...detail });
      }
    };

    window.addEventListener(UPDATED_EVENT, handleUpdate);

    if (isSupabaseConfigured) {
      const supabase = getSupabaseClient();
      void fetchBrandLogosFromSupabase(supabase).then((fresh) => {
        if (active) setLogos(fresh);
      });
    }

    return () => {
      active = false;
      window.removeEventListener(UPDATED_EVENT, handleUpdate);
    };
  }, []);

  return logos;
}
