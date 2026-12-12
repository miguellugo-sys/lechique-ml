"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { LogOut, Shield, FileText, type LucideIcon } from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { OperationalRealtimeBadge, type ConnectionState } from "@/components/ops/operational-realtime";
import type { OpsSection, UserProfile } from "@/types/ops";

const STORAGE_KEY = "lechique_sidebar_collapsed";
const TABLET_QUERY = "(min-width: 768px) and (max-width: 1180px)";

function subscribeTablet(callback: () => void) {
  const query = window.matchMedia(TABLET_QUERY);
  query.addEventListener("change", callback);
  return () => query.removeEventListener("change", callback);
}

function subscribePreference(callback: () => void) {
  window.addEventListener("storage", callback);
  return () => window.removeEventListener("storage", callback);
}

function readPreference(): boolean | null {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "true" ? true : stored === "false" ? false : null;
  } catch (error) {
    console.warn("No se pudo leer la preferencia del panel lateral.", error);
    return null;
  }
}

export function NavigationSidebar({
  items, activeSection, onSelect, profile, realtimeState, presenceCount, onSignOut, onNotify,
}: {
  items: Array<{ id: OpsSection; label: string; icon: LucideIcon }>;
  activeSection: OpsSection;
  onSelect: (section: OpsSection) => void;
  profile: UserProfile;
  realtimeState: ConnectionState;
  presenceCount: number | null;
  onSignOut: () => Promise<void>;
  onNotify: (type: "error" | "info", message: string) => void;
}) {
  const tablet = useSyncExternalStore(subscribeTablet, () => window.matchMedia(TABLET_QUERY).matches, () => false);
  const saved = useSyncExternalStore(subscribePreference, readPreference, () => null);
  const [tabletPreference, setTabletPreference] = useState<boolean | null>(null);
  const [desktopPreference, setDesktopPreference] = useState<boolean | null>(null);
  const collapsed = tablet ? tabletPreference ?? true : desktopPreference ?? saved ?? false;
  const userName = profile.nombre || profile.email;

  function toggle() {
    const next = !collapsed;
    if (tablet) setTabletPreference(next);
    else setDesktopPreference(next);
    try {
      if (!tablet) window.localStorage.setItem(STORAGE_KEY, String(next));
    } catch (error) {
      console.warn("No se pudo guardar la preferencia del panel lateral.", error);
      onNotify("error", "No se pudo guardar la preferencia del panel lateral en este dispositivo.");
    }
  }

  return (
    <aside className={`h-screen shrink-0 border-r border-white/10 bg-[#141413] text-white flex flex-col justify-between overflow-y-auto print:hidden ${collapsed ? "w-16 p-2" : "w-[216px] p-3.5"}`}>
      <div className="space-y-4">
        {!collapsed && <div className="rounded-2xl border border-white/10 bg-white/5 px-3.5 py-3 shadow-lg">
          <BrandLogos variant="dark" size="sidebar" />
        </div>}
        <div className={`flex ${collapsed ? "justify-center" : "justify-end"}`}>
          <button
            type="button"
            onClick={toggle}
            aria-label={collapsed ? "Expandir panel lateral" : "Contraer panel lateral"}
            aria-expanded={!collapsed}
            aria-controls="desktop-navigation"
            title={collapsed ? "Expandir panel lateral" : "Contraer panel lateral"}
            className="touch-manipulation flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-white/10 text-xl font-bold text-white hover:bg-white/10"
          >
            {collapsed ? "»" : "«"}
          </button>
        </div>
        <nav id="desktop-navigation" aria-label="Navegación principal" className="space-y-1.5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                title={item.label}
                aria-label={item.label}
                aria-current={active ? "page" : undefined}
                className={`touch-manipulation flex min-h-11 w-full items-center rounded-xl text-xs font-medium tracking-tight transition-colors cursor-pointer ${collapsed ? "justify-center" : "gap-3 px-3.5"} ${
                  active ? "bg-[#E11D48] text-white shadow-md shadow-[#E11D48]/25" : "text-slate-300 hover:bg-white/10 hover:text-white"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                {!collapsed && <span>{item.label}</span>}
              </button>
            );
          })}
          {["admin", "hostess", "gerente_capitan", "sous_chef"].includes(profile.role) && (
            <Link href="/papeleria" title="Papelería & Menús" aria-label="Papelería & Menús"
              className={`touch-manipulation flex min-h-11 w-full items-center rounded-xl text-xs font-medium tracking-tight text-slate-300 hover:bg-white/10 hover:text-white transition-colors ${collapsed ? "justify-center" : "gap-3 px-3.5"}`}>
              <FileText className="h-5 w-5 shrink-0" />
              {!collapsed && <span>Papelería &amp; Menús</span>}
            </Link>
          )}
          {profile.role === "admin" && (
            <Link href="/admin" title="Equipo & Accesos" aria-label="Equipo & Accesos"
              className={`touch-manipulation flex min-h-11 w-full items-center rounded-xl text-xs font-medium tracking-tight text-slate-300 hover:bg-white/10 hover:text-white transition-colors ${collapsed ? "justify-center" : "gap-3 px-3.5"}`}>
              <Shield className="h-5 w-5 shrink-0" />
              {!collapsed && <span>Equipo &amp; Accesos</span>}
            </Link>
          )}
        </nav>
      </div>

      <div className="space-y-3 border-t border-white/10 pt-4">
        <div className={collapsed ? "flex justify-center" : "px-1"}>
          <OperationalRealtimeBadge state={realtimeState} dark compact={collapsed} />
        </div>
        {!collapsed && presenceCount !== null && (
          <div className="flex items-center gap-2 px-2 text-[11px] font-mono text-slate-300">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>{presenceCount} en vivo</span>
          </div>
        )}
        {collapsed ? (
          <div className="flex flex-col items-center gap-2">
            <span title={userName} aria-label={`Usuario: ${userName}`} className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-white/10 text-sm font-bold">
              {userName.trim().charAt(0).toLocaleUpperCase() || "?"}
            </span>
            <button type="button" onClick={() => void onSignOut()} title="Salir" aria-label="Salir"
              className="touch-manipulation flex min-h-11 min-w-11 items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white">
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <>
            <div className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">{userName}</p>
                <span className={`mt-1 inline-block rounded-full border px-2.5 py-0.5 font-mono text-xs uppercase tracking-wide ${
                  profile.role === "sous_chef" ? "border-indigo-400/30 bg-indigo-500/20 text-indigo-200" : "border-white/10 bg-white/10 text-slate-300"
                }`}>{profile.role === "sous_chef" ? "SOUS CHEF" : profile.role}</span>
              </div>
              <button type="button" onClick={() => void onSignOut()}
                className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 font-mono text-xs uppercase tracking-wide text-slate-300 transition-colors hover:bg-white/10 hover:text-white">
                <LogOut className="h-3.5 w-3.5" /> <span>Salir</span>
              </button>
            </div>
            <div className="flex items-center justify-between px-2 font-mono text-xs uppercase tracking-wide text-slate-400">
              <span>Le Chique</span><span className="font-semibold text-white">by ML</span>
            </div>
          </>
        )}
      </div>
    </aside>
  );
}
