"use client";

import Link from "next/link";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  BookOpen,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  LogOut,
  Radio,
  Shield,
  X,
  type LucideIcon,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import {
  OperationalRealtimeBadge,
  type ConnectionState,
} from "@/components/ops/operational-realtime";
import type { OpsSection, UserProfile } from "@/types/ops";

const STORAGE_KEY = "lechique_sidebar_collapsed";
const TABLET_QUERY = "(min-width: 768px) and (max-width: 1180px)";
export type WorkspaceNavSection = OpsSection | "calendario";
const LIVE_OPS_SECTIONS: readonly WorkspaceNavSection[] = ["comandas", "postres", "pedidos", "calendario"];
const FINANCE_SECTIONS: readonly WorkspaceNavSection[] = ["caja", "cierre", "historico"];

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
  items,
  activeSection,
  onSelect,
  profile,
  canOpenMenuAdmin = false,
  canOpenPapeleriaOverride = true,
  activeCecoName,
  realtimeState,
  presenceCount,
  onSignOut,
  onNotify,
}: {
  items: Array<{ id: WorkspaceNavSection; label: string; icon: LucideIcon }>;
  activeSection: WorkspaceNavSection;
  onSelect: (section: WorkspaceNavSection) => void;
  profile: UserProfile;
  canOpenMenuAdmin?: boolean;
  canOpenPapeleriaOverride?: boolean;
  activeCecoName?: string;
  realtimeState: ConnectionState;
  presenceCount: number | null;
  onSignOut: () => Promise<void>;
  onNotify: (type: "error" | "info", message: string) => void;
}) {
  const tablet = useSyncExternalStore(
    subscribeTablet,
    () => window.matchMedia(TABLET_QUERY).matches,
    () => false
  );
  const saved = useSyncExternalStore(
    subscribePreference,
    readPreference,
    () => null
  );
  const [tabletPreference, setTabletPreference] = useState<boolean | null>(null);
  const [desktopPreference, setDesktopPreference] = useState<boolean | null>(null);
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false);

  const collapsed = tablet
    ? (tabletPreference ?? true)
    : (desktopPreference ?? saved ?? false);
  const userName = profile.nombre || profile.email;
  const userInitial = userName.trim().charAt(0).toLocaleUpperCase() || "?";
  const canOpenPapeleria =
    canOpenPapeleriaOverride &&
    ["admin", "hostess", "gerente_capitan", "sous_chef"].includes(profile.role);
  const showMenuAdminLink = profile.role === "admin" || canOpenMenuAdmin;

  const liveItems = items.filter((i) => LIVE_OPS_SECTIONS.includes(i.id));
  const financeItems = items.filter((i) => FINANCE_SECTIONS.includes(i.id));

  const activeItemLabel =
    items.find((i) => i.id === activeSection)?.label ?? (activeCecoName || "Le Chique");

  const indicatorRef = useRef<HTMLDivElement | null>(null);
  const navBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useLayoutEffect(() => {
    if (collapsed) return;
    const el = navBtnRefs.current[activeSection];
    const indicator = indicatorRef.current;
    if (!el || !indicator) return;
    indicator.style.transform = `translateY(${el.offsetTop}px)`;
    indicator.style.height = `${el.offsetHeight}px`;
    indicator.style.opacity = "1";
  }, [activeSection, collapsed, liveItems.length, financeItems.length]);

  function toggle() {
    const next = !collapsed;
    setStatusPopoverOpen(false);
    if (tablet) setTabletPreference(next);
    else setDesktopPreference(next);
    try {
      if (!tablet) window.localStorage.setItem(STORAGE_KEY, String(next));
    } catch (error) {
      console.warn("No se pudo guardar la preferencia del panel lateral.", error);
      onNotify(
        "error",
        "No se pudo guardar la preferencia del panel lateral en este dispositivo."
      );
    }
  }

  return (
    <aside
      data-state={collapsed ? "collapsed" : "expanded"}
      className={`glass-sidebar-wrap relative z-40 h-screen shrink-0 p-2.5 print:hidden ${
        collapsed ? "w-[84px]" : "w-[276px]"
      }`}
    >
      <div
        className={`glass-sidebar-shell relative flex h-full w-full overflow-hidden text-white ${
          collapsed ? "rounded-[34px] flex-col" : "rounded-[28px] flex-row"
        }`}
      >
        {collapsed ? (
          <div className="flex h-full w-full flex-col items-center justify-between py-3.5 px-2 overflow-y-auto no-scrollbar">
            <div className="flex flex-col items-center gap-2.5 w-full">
              <button
                type="button"
                onClick={toggle}
                aria-label="Expandir panel lateral"
                aria-expanded={false}
                aria-controls="desktop-navigation"
                title="Expandir panel lateral"
                className="touch-manipulation flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white border border-white/20 shadow-inner transition-all hover:bg-white/25 hover:scale-105 cursor-pointer"
              >
                <ChevronsRight className="h-4 w-4" />
              </button>

              <div className="h-px w-7 bg-white/15" />

              <nav
                id="desktop-navigation"
                aria-label="Navegaci\u00f3n principal"
                className="flex flex-col items-center gap-1.5 w-full"
              >
                {liveItems.map((item) => {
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
                      className={`touch-manipulation flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 cursor-pointer ${
                        active
                          ? "bg-white text-[#11131A] shadow-md scale-105"
                          : "text-white/75 hover:bg-white/12 hover:text-white"
                      }`}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                    </button>
                  );
                })}

                {liveItems.length > 0 && financeItems.length > 0 && (
                  <div className="my-0.5 h-px w-6 bg-white/15" />
                )}

                {financeItems.map((item) => {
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
                      className={`touch-manipulation flex h-10 w-10 items-center justify-center rounded-full transition-all duration-200 cursor-pointer ${
                        active
                          ? "bg-white text-[#11131A] shadow-md scale-105"
                          : "text-white/75 hover:bg-white/12 hover:text-white"
                      }`}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                    </button>
                  );
                })}

                {(canOpenPapeleria || showMenuAdminLink || profile.role === "admin") && (
                  <div className="my-0.5 h-px w-6 bg-white/15" />
                )}

                {canOpenPapeleria && (
                  <Link
                    href="/papeleria"
                    title="Papeler\u00eda & Men\u00fas"
                    aria-label="Papeler\u00eda & Men\u00fas"
                    className="touch-manipulation flex h-10 w-10 items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/12 hover:text-white"
                  >
                    <FileText className="h-[18px] w-[18px] shrink-0" />
                  </Link>
                )}

                {showMenuAdminLink && (
                  <Link
                    href="/admin?tab=menu"
                    title="Ingenier\u00eda de Men\u00fa"
                    aria-label="Ingenier\u00eda de Men\u00fa"
                    className="touch-manipulation flex h-10 w-10 items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/12 hover:text-white"
                  >
                    <BookOpen className="h-[18px] w-[18px] shrink-0" />
                  </Link>
                )}

                {profile.role === "admin" && (
                  <Link
                    href="/admin"
                    title="Consola Admin \u00b7 ML"
                    aria-label="Consola Admin \u00b7 ML"
                    className="touch-manipulation flex h-10 w-10 items-center justify-center rounded-full text-white/75 transition-all hover:bg-white/12 hover:text-white"
                  >
                    <Shield className="h-[18px] w-[18px] shrink-0" />
                  </Link>
                )}
              </nav>
            </div>

            <div className="flex flex-col items-center gap-2.5 pt-3 border-t border-white/12 w-full">
              <button
                type="button"
                onClick={() => setStatusPopoverOpen((v) => !v)}
                title="Estado en vivo"
                aria-label="Estado en vivo"
                className="relative flex h-9 w-9 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 transition-colors cursor-pointer"
              >
                <Radio className="h-4 w-4 text-emerald-300" />
                <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              </button>

              <span
                title={userName}
                aria-label={`Usuario: ${userName}`}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/15 text-xs font-bold text-white shadow-sm"
              >
                {userInitial}
              </span>

              <button
                type="button"
                onClick={() => void onSignOut()}
                title="Salir"
                aria-label="Salir"
                className="touch-manipulation flex h-9 w-9 items-center justify-center rounded-full text-white/70 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-1 min-w-0 flex-col justify-between py-4 pl-3.5 pr-0 overflow-y-auto no-scrollbar">
              <div className="space-y-4">
                <div className="pr-3.5 space-y-1.5">
                  <div className="rounded-2xl border border-white/15 bg-white/[0.07] px-3 py-2.5 shadow-inner">
                    <BrandLogos variant="dark" size="sidebar" />
                  </div>
                  {activeCecoName && (
                    <div className="px-2 flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-white/60">
                      <span>CeCo activo</span>
                      <span className="font-bold text-white">{activeCecoName}</span>
                    </div>
                  )}
                </div>

                <nav
                  id="desktop-navigation"
                  aria-label="Navegaci\u00f3n principal"
                  className="relative space-y-0.5 pr-0"
                >
                  <div
                    ref={indicatorRef}
                    aria-hidden="true"
                    className="glass-active-tab pointer-events-none absolute left-0 right-0 top-0 z-0 opacity-0"
                  />

                  {liveItems.length > 0 && (
                    <p className="px-3 pt-0.5 pb-1 font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-white/45">
                      Operaci&oacute;n en Vivo
                    </p>
                  )}
                  {liveItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          navBtnRefs.current[item.id] = el;
                        }}
                        type="button"
                        onClick={() => onSelect(item.id)}
                        title={item.label}
                        aria-label={item.label}
                        aria-current={active ? "page" : undefined}
                        className={`touch-manipulation relative z-10 flex min-h-[41px] w-full items-center gap-2.5 rounded-l-2xl pl-3 pr-3 text-xs font-medium tracking-tight transition-colors duration-200 cursor-pointer ${
                          active
                            ? "text-[#11131A] font-semibold"
                            : "text-white/75 hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        <Icon
                          className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                            active ? "text-[var(--glass-accent)]" : ""
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}

                  {financeItems.length > 0 && (
                    <p className="px-3 pt-3 pb-1 font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-white/45">
                      Cierre &amp; Finanzas
                    </p>
                  )}
                  {financeItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        ref={(el) => {
                          navBtnRefs.current[item.id] = el;
                        }}
                        type="button"
                        onClick={() => onSelect(item.id)}
                        title={item.label}
                        aria-label={item.label}
                        aria-current={active ? "page" : undefined}
                        className={`touch-manipulation relative z-10 flex min-h-[41px] w-full items-center gap-2.5 rounded-l-2xl pl-3 pr-3 text-xs font-medium tracking-tight transition-colors duration-200 cursor-pointer ${
                          active
                            ? "text-[#11131A] font-semibold"
                            : "text-white/75 hover:bg-white/[0.08] hover:text-white"
                        }`}
                      >
                        <Icon
                          className={`h-[17px] w-[17px] shrink-0 transition-colors ${
                            active ? "text-[var(--glass-accent)]" : ""
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </nav>

                {(canOpenPapeleria || showMenuAdminLink || profile.role === "admin") && (
                  <div className="space-y-0.5 pr-3 pt-1 border-t border-white/10">
                    <p className="px-3 pt-1.5 pb-1 font-mono text-[9px] font-semibold uppercase tracking-[0.18em] text-white/45">
                      Estudio &amp; Admin
                    </p>
                    {canOpenPapeleria && (
                      <Link
                        href="/papeleria"
                        className="touch-manipulation flex min-h-[37px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        <FileText className="h-4 w-4 shrink-0" />
                        <span className="truncate">Papeler&iacute;a &amp; Men&uacute;s</span>
                      </Link>
                    )}
                    {showMenuAdminLink && (
                      <Link
                        href="/admin?tab=menu"
                        className="touch-manipulation flex min-h-[37px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-medium text-white/75 transition-colors hover:bg-white/10 hover:text-white"
                      >
                        <BookOpen className="h-4 w-4 shrink-0" />
                        <span className="truncate">Ingenier&iacute;a de Men&uacute;</span>
                      </Link>
                    )}
                    {profile.role === "admin" && (
                      <Link
                        href="/admin"
                        className="touch-manipulation flex min-h-[37px] w-full items-center gap-2.5 rounded-xl px-3 text-xs font-medium text-white/85 transition-colors hover:bg-white/12 hover:text-white"
                      >
                        <Shield className="h-4 w-4 shrink-0 text-emerald-300" />
                        <span className="truncate">Consola Admin &middot; ML</span>
                      </Link>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-4 space-y-2.5 border-t border-white/12 pt-3 pr-3">
                <div className="flex items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.07] p-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15 border border-white/20 text-xs font-bold text-white">
                    {userInitial}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">
                      {userName}
                    </p>
                    <p className="font-mono text-[9px] uppercase tracking-wider text-white/60">
                      {profile.role === "sous_chef" ? "SOUS CHEF" : profile.role}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between px-1.5 font-mono text-[10px] uppercase tracking-wider text-white/45">
                  <span>{activeCecoName || "Le Chique"}</span>
                  <span className="font-semibold text-white/80">by ML</span>
                </div>
              </div>
            </div>

            <div className="flex w-11 shrink-0 flex-col items-center justify-between bg-white py-3 text-slate-600">
              <div className="flex flex-col items-center gap-2.5">
                <button
                  type="button"
                  onClick={toggle}
                  aria-label="Contraer panel lateral"
                  aria-expanded={true}
                  aria-controls="desktop-navigation"
                  title="Contraer panel lateral"
                  className="touch-manipulation flex h-8 w-8 items-center justify-center rounded-full bg-[var(--glass-accent)] text-white shadow-md shadow-[#E11D48]/30 transition-transform hover:scale-105 cursor-pointer"
                >
                  <ChevronsLeft className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setStatusPopoverOpen((v) => !v)}
                  title="Estado en vivo y conectados"
                  aria-label="Estado en vivo y conectados"
                  className={`relative flex h-8 w-8 items-center justify-center rounded-full transition-colors cursor-pointer ${
                    statusPopoverOpen
                      ? "bg-slate-900 text-white"
                      : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <Radio className="h-4 w-4" />
                  <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white" />
                </button>

                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  title="Cerrar sesi\u00f3n"
                  aria-label="Cerrar sesi\u00f3n"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>

              <span className="glass-rail-label select-none font-mono text-[9px] font-bold uppercase tracking-[0.2em] text-slate-400">
                {activeItemLabel}
              </span>
            </div>
          </>
        )}
      </div>

      {statusPopoverOpen && (
        <div className="glass-popover absolute left-[calc(100%+10px)] top-4 z-50 w-60 rounded-2xl p-3.5 text-white shadow-2xl">
          <div className="flex items-center justify-between border-b border-white/15 pb-2 mb-2.5">
            <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-white/80">
              Estado Operativo
            </span>
            <button
              type="button"
              onClick={() => setStatusPopoverOpen(false)}
              className="rounded-full p-1 text-white/60 hover:bg-white/10 hover:text-white cursor-pointer"
              aria-label="Cerrar panel de estado"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="space-y-2.5">
            <OperationalRealtimeBadge state={realtimeState} dark />
            {presenceCount !== null && (
              <div className="flex items-center gap-2 rounded-xl bg-white/10 px-2.5 py-2 text-xs font-mono text-white/90">
                <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>{presenceCount} conectados en vivo</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/12 py-2 font-mono text-[11px] uppercase tracking-wider text-white hover:bg-white/20 transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Cerrar sesi&oacute;n</span>
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}