"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Boxes,
  CakeSlice,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  DollarSign,
  FileUp,
  LogOut,
  Menu,
  Plus,
  MessageSquare,
  RefreshCw,
  Settings,
  Shield,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { OpenTableDatePicker } from "@/components/ops/opentable-date-picker";
import {
  sanitizeAllergyList,
  sanitizeAllergyText,
} from "@/lib/allergyResolver";
import { ModuleSkeleton } from "@/components/ui/module-skeleton";
import { ReadOnlyComandasTimers, TableTimerControls } from "@/components/ops/table-timers";

const CapturaCierreView = dynamic(
  () => import("@/components/ops/captura-cierre-view").then((m) => m.CapturaCierreView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Cierre Diario..." /> }
);
const DashboardHistoricoView = dynamic(
  () => import("@/components/ops/dashboard-historico-view").then((m) => m.DashboardHistoricoView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Histórico..." /> }
);
const MenuAlergiasView = dynamic(
  () => import("@/components/ops/menu-alergias-view").then((m) => m.MenuAlergiasView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Menú y Alergias..." /> }
);
const PostresView = dynamic(
  () => import("@/components/ops/postres-view").then((m) => m.PostresView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Postres..." /> }
);
const ReporteCajaView = dynamic(
  () => import("@/components/ops/reporte-caja-view").then((m) => m.ReporteCajaView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Reporte de Caja..." /> }
);
const WarehouseOrdersView = dynamic(
  () => import("@/components/ops/warehouse-orders-view").then((m) => m.WarehouseOrdersView),
  { ssr: false, loading: () => <ModuleSkeleton label="Cargando Pedidos..." /> }
);
import { OperationalRealtimeBadge, type ConnectionState } from "@/components/ops/operational-realtime";
import { isRestrictedPaxRole } from "@/lib/roles";
import type { AccessLevel, AccessModule } from "@/lib/accessDelegation";
import type {
  AllergyTemplate,
  EventMenu,
  MenuItem,
  ShiftComanda,
  Turno,
  UserProfile,
} from "@/types/ops";

type MobileTab = "servicio" | "postres" | "caja" | "cierre" | "historico" | "gestion" | "pedidos";
type MobileFilter =
  | "todas"
  | "alergias"
  | "celebraciones"
  | "preferentes"
  | "proximos";
type GestionSubView = "menu_list" | "caja" | "cierre" | "menu_alergias";
const MOBILE_ACCESS_MODULE: Record<MobileTab, AccessModule> = {
  servicio: "comandas", postres: "postres", caja: "caja", cierre: "cierre",
  historico: "historico", gestion: "menu", pedidos: "pedidos",
};

interface MobileServiceViewProps {
  profile: UserProfile;
  moduleAccess: Record<AccessModule, AccessLevel>;
  realtimeState: ConnectionState;
  fecha: string;
  turno: Turno | "todos";
  initialDate: string;
  comandas: ShiftComanda[];
  upcomingComandas: ShiftComanda[];
  menuItems: MenuItem[];
  postresMenuItems: MenuItem[];
  menuReady: boolean;
  allergyTemplates: AllergyTemplate[];
  activeEventMenu: EventMenu | null;
  onFechaChange: (nextFecha: string) => void;
  onTurnoChange: (nextTurno: Turno | "todos") => void;
  onOpenAssistant: () => void;
  onOpenNewModal: () => void;
  onOpenPdfModal: () => void;
  onReloadMenuAndAllergies: () => Promise<void>;
  onReloadEventMenu: () => Promise<void>;
  onNotify: (type: "info" | "error", message: string) => void;
  onUpdateComanda: (
    id: string,
    patch: Partial<ShiftComanda>,
    auditAction?: string
  ) => Promise<boolean>;
  onAudit: (
    action: string,
    entityId: string | null,
    details: Record<string, unknown>
  ) => Promise<void>;
  onSignOut: () => Promise<void>;
  onOpenSunday?: () => void;
  onForceSync?: () => void;
  syncing?: boolean;
  onOpenChat?: () => void;
  chatUnreadCount?: number;
}

function addDays(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dateObj = new Date(y, m - 1, d + delta);
  return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(
    2,
    "0"
  )}-${String(dateObj.getDate()).padStart(2, "0")}`;
}

export function MobileServiceView({
  profile,
  moduleAccess,
  realtimeState,
  fecha,
  turno,
  initialDate,
  comandas,
  upcomingComandas,
  menuItems,
  postresMenuItems,
  menuReady,
  allergyTemplates,
  activeEventMenu,
  onFechaChange,
  onTurnoChange,
  onOpenAssistant,
  onOpenNewModal,
  onOpenPdfModal,
  onReloadMenuAndAllergies,
  onReloadEventMenu,
  onNotify,
  onUpdateComanda,
  onAudit,
  onSignOut,
  onOpenSunday,
  onForceSync,
  syncing = false,
  onOpenChat,
  chatUnreadCount = 0,
}: MobileServiceViewProps) {
  const restrictedPax = isRestrictedPaxRole(profile.role) && moduleAccess.comandas !== "edit";

  const [tab, setTab] = useState<MobileTab>("servicio");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  const [filter, setFilter] = useState<MobileFilter>("todas");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [gestionView, setGestionView] = useState<GestionSubView>("menu_list");
  const effectiveTab = moduleAccess[MOBILE_ACCESS_MODULE[tab]] !== "none"
    ? tab
    : (Object.keys(MOBILE_ACCESS_MODULE) as MobileTab[])
      .find((candidate) => moduleAccess[MOBILE_ACCESS_MODULE[candidate]] !== "none") ?? tab;

  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.activeElement;
    drawerRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setDrawerOpen(false);
      if (event.key !== "Tab" || !drawerRef.current) return;
      const controls = drawerRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]");
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === drawerRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [drawerOpen]);

  const activeMenu = useMemo(
    () =>
      [...menuItems]
        .filter((m) => m.activo)
        .sort((a, b) => a.orden - b.orden),
    [menuItems]
  );

  const kpis = useMemo(() => {
    const mesas = comandas.length;
    const pax = comandas.reduce((s, c) => s + (c.pax || 0), 0);
    const alergias = comandas.reduce((s, c) => {
      const gps = (c.guest_profiles ?? []).filter(
        (gp) => sanitizeAllergyText(gp.allergy).length > 0
      );
      if (gps.length > 0) return s + gps.length;
      const cleanList = sanitizeAllergyList(c.alergias_limpias);
      return s + (cleanList.length > 0 ? 1 : 0);
    }, 0);
    const celebraciones = comandas.filter(
      (c) =>
        Boolean(c.celebraciones?.trim()) ||
        Boolean(
          c.notas &&
            /\b(luna de miel|honeymoon|aniversario|anniversary|cumplea|birthday)\b/i.test(c.notas)
        )
    ).length;
    return { mesas, pax, alergias, celebraciones };
  }, [comandas]);

  const filteredComandas = useMemo(() => {
    return comandas.filter((c) => {
      if (filter === "alergias") {
        return (
          (c.guest_profiles ?? []).some(
            (gp) => sanitizeAllergyText(gp.allergy).length > 0
          ) || sanitizeAllergyList(c.alergias_limpias).length > 0
        );
      }
      if (filter === "celebraciones") {
        return (
          Boolean(c.celebraciones?.trim()) ||
          Boolean(
            c.notas &&
              /\b(luna de miel|honeymoon|aniversario|anniversary|cumplea|birthday)\b/i.test(c.notas)
          )
        );
      }
      if (filter === "preferentes") {
        return c.categoria === "PREFERENTE";
      }
      return true;
    });
  }, [comandas, filter]);

  const futureDaysSummary = useMemo(() => {
    const map = new Map<string, { fecha: string; pax: number; mesas: number }>();
    for (const c of upcomingComandas) {
      if (c.fecha < initialDate) continue;
      const cur = map.get(c.fecha) ?? { fecha: c.fecha, pax: 0, mesas: 0 };
      cur.pax += c.pax || 0;
      cur.mesas += 1;
      map.set(c.fecha, cur);
    }
    return Array.from(map.values());
  }, [initialDate, upcomingComandas]);

  return (
    <div className="flex flex-col min-h-screen max-w-full overflow-x-hidden bg-[#F6F5F0] text-[#18181B] md:hidden pb-[calc(68px+env(safe-area-inset-bottom))]">
      {/* Cabecera móvil compacta en 2 filas (~96px) */}
      <header
        className="sticky top-0 z-30 bg-[#FAF9F5]/95 backdrop-blur-xl border-b border-line"
        style={{ paddingTop: "env(safe-area-inset-top)" }}
      >
        {/* Fila 1: Menú, Logo compacto, Chat, Sync, Estado */}
        <div className="flex items-center justify-between gap-1.5 px-2.5 pr-14 py-1.5">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="touch-manipulation flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-white"
            aria-label="Abrir menú"
            aria-expanded={drawerOpen}
            aria-controls="mobile-navigation"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <BrandLogos variant="dark" />
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenChat && (
              <button
                type="button"
                onClick={onOpenChat}
                aria-label="Abrir chat de servicio"
                title="Chat de servicio en vivo"
                className="touch-manipulation relative inline-flex h-9 shrink-0 items-center gap-1 rounded-full border border-line bg-white px-2.5 text-xs font-semibold text-ink shadow-2xs"
              >
                <MessageSquare className="h-3.5 w-3.5 text-accent" />
                <span>Chat</span>
                {chatUnreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-bright px-1 font-mono text-[9px] font-bold text-white">
                    {chatUnreadCount > 9 ? "9+" : chatUnreadCount}
                  </span>
                )}
              </button>
            )}
            {onForceSync && (
              <button
                type="button"
                onClick={onForceSync}
                disabled={syncing}
                aria-label="Sincronizar ahora"
                title="Sincronizar ahora"
                className="touch-manipulation flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-white text-ink disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin text-accent-bright" : ""}`} />
              </button>
            )}
            <OperationalRealtimeBadge state={realtimeState} compact />
          </div>
        </div>

        {/* Fila 2: Fecha < Hoy > + Turno compacto + Botón (+) Bottom Sheet */}
        <div className="flex items-center gap-1.5 px-2.5 pb-2">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <button
              type="button"
              onClick={() => onFechaChange(addDays(fecha, -1))}
              disabled={restrictedPax && fecha <= initialDate}
              className="touch-manipulation flex h-10 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink disabled:opacity-35"
              aria-label="Día anterior"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="min-w-0 flex-1">
              <OpenTableDatePicker fecha={fecha} minDate={restrictedPax ? initialDate : undefined} onChange={onFechaChange} compact />
            </div>
            <button
              type="button"
              onClick={() => onFechaChange(addDays(fecha, 1))}
              className="touch-manipulation flex h-10 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-ink"
              aria-label="Día siguiente"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <select
            aria-label="Turno activo"
            value={turno}
            onChange={(e) => onTurnoChange(e.target.value as Turno | "todos")}
            className="touch-manipulation h-10 shrink-0 rounded-xl border border-line bg-white px-2 font-mono text-[11px] font-semibold uppercase text-ink"
          >
            <option value="todos">Todos</option>
            <option value="comida">Comida</option>
            <option value="cena">Cena</option>
            <option value="evento_privado">Evento</option>
          </select>

          <button
            type="button"
            onClick={() => setActionsOpen(true)}
            aria-label="Acciones rápidas"
            aria-expanded={actionsOpen}
            className="touch-manipulation flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink text-white shadow-xs"
          >
            <Plus className="h-4.5 w-4.5" />
          </button>
        </div>
      </header>

      {/* Bottom Sheet de acciones rápidas (+): Subir PDF, + Reserva, Asistente, Modo Domingo */}
      {actionsOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden flex items-end bg-black/40 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Acciones rápidas"
          onClick={() => setActionsOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-line bg-[#FAF9F5] p-4 space-y-2.5 shadow-2xl"
            style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto h-1 w-10 rounded-full bg-line" />
            <div className="flex items-center justify-between pb-1">
              <p className="label-mono font-semibold">Acciones rápidas</p>
              <button
                type="button"
                onClick={() => setActionsOpen(false)}
                aria-label="Cerrar acciones"
                className="touch-manipulation flex h-9 w-9 items-center justify-center rounded-full border border-line bg-white text-ink-2"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setActionsOpen(false);
                onOpenPdfModal();
              }}
              className="touch-manipulation flex min-h-12 w-full items-center justify-between rounded-2xl bg-accent-bright px-4 text-xs font-semibold uppercase tracking-wider text-white font-mono shadow-xs"
            >
              <span className="inline-flex items-center gap-2.5">
                <FileUp className="h-4 w-4" />
                <span>Subir PDF OpenTable</span>
              </span>
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActionsOpen(false);
                onOpenNewModal();
              }}
              className="touch-manipulation flex min-h-12 w-full items-center justify-between rounded-2xl border border-line bg-white px-4 text-xs font-semibold uppercase tracking-wider text-ink font-mono"
            >
              <span className="inline-flex items-center gap-2.5">
                <Plus className="h-4 w-4" />
                <span>Nueva Reserva Manual</span>
              </span>
              <ChevronRight className="h-4 w-4 text-muted" />
            </button>
            <button
              type="button"
              onClick={() => {
                setActionsOpen(false);
                onOpenAssistant();
              }}
              className="touch-manipulation flex min-h-12 w-full items-center justify-between rounded-2xl border border-line bg-white px-4 text-xs font-semibold uppercase tracking-wider text-ink font-mono"
            >
              <span className="inline-flex items-center gap-2.5">
                <MessageSquare className="h-4 w-4 text-accent" />
                <span>Bot · Asistente IA</span>
              </span>
              <ChevronRight className="h-4 w-4 text-muted" />
            </button>
            {onOpenSunday && (
              <button
                type="button"
                onClick={() => {
                  setActionsOpen(false);
                  onOpenSunday();
                }}
                className="touch-manipulation flex min-h-12 w-full items-center justify-between rounded-2xl border border-accent-bright/30 bg-rose-50 px-4 text-xs font-semibold text-rose-900"
              >
                <span>🎲 Modo Domingo</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

        <div aria-hidden={!drawerOpen} inert={!drawerOpen}
          className={`fixed inset-0 z-50 md:hidden ${drawerOpen ? "" : "pointer-events-none"}`}>
          <button
            type="button"
            aria-label="Cerrar menú"
            onClick={() => setDrawerOpen(false)}
            className={`absolute inset-0 bg-black/35 transition-opacity duration-200 ${drawerOpen ? "opacity-100" : "opacity-0"}`}
          />
          <aside
            id="mobile-navigation"
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navegación principal"
            tabIndex={-1}
            className={`fixed inset-y-0 left-0 z-50 w-[82%] max-w-[320px] overflow-y-auto bg-[#141413] p-4 text-white transition-transform duration-200 motion-reduce:transition-none ${drawerOpen ? "translate-x-0" : "-translate-x-full"}`}
            style={{ paddingTop: "calc(env(safe-area-inset-top) + 16px)", paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)" }}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <BrandLogos variant="dark" />
              <button type="button" onClick={() => setDrawerOpen(false)} aria-label="Cerrar menú" className="touch-manipulation flex h-11 w-11 items-center justify-center rounded-xl border border-white/10">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="mt-4 space-y-2">
              {["admin", "hostess", "gerente_capitan", "sous_chef"].includes(profile.role) && <Link href="/papeleria" className="touch-manipulation flex h-12 w-full items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 text-sm font-semibold">Papelería &amp; Menús</Link>}
              {[
                { id: "servicio" as MobileTab, label: "Pase & Comandas", icon: UtensilsCrossed },
                { id: "postres" as MobileTab, label: "Postres", icon: CakeSlice },
                { id: "caja" as MobileTab, label: "Caja", icon: DollarSign },
                { id: "cierre" as MobileTab, label: "Cierre", icon: ClipboardCheck },
                { id: "historico" as MobileTab, label: "Histórico", icon: BarChart3 },
                { id: "gestion" as MobileTab, label: "Ingeniería de Menú", icon: Settings },
                { id: "pedidos" as MobileTab, label: "Pedidos", icon: Boxes },
              ].filter((item) => moduleAccess[MOBILE_ACCESS_MODULE[item.id]] !== "none").map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTab(item.id);
                      if (item.id === "gestion") setGestionView("menu_alergias");
                      setDrawerOpen(false);
                    }}
                    aria-current={effectiveTab === item.id ? "page" : undefined}
                    className="touch-manipulation flex h-12 w-full items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 text-left text-sm font-semibold"
                  >
                    <Icon className="h-5 w-5" />
                    {item.label}
                  </button>
                );
              })}
              {profile.role === "admin" && (
                <Link href="/admin" onClick={() => setDrawerOpen(false)} className="touch-manipulation flex h-12 w-full items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 text-sm font-semibold">
                  <Shield className="h-5 w-5" /> Equipo & Accesos
                </Link>
              )}
            </nav>
            <button type="button" onClick={() => void onSignOut()} className="touch-manipulation mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 font-mono text-xs uppercase">
              <LogOut className="h-4 w-4" /> SALIR
            </button>
          </aside>
        </div>

      {/* Pill de Menú Evento activo */}
      {activeEventMenu && (
        <div className="mx-3.5 mt-3 rounded-2xl bg-[#F6F5F0] border border-[#E7E5DE] px-3.5 py-2 flex items-center justify-between text-[11px] font-mono">
          <span className="truncate text-[#18181B]">
            ✨ EVENTO: {activeEventMenu.event_name}
          </span>
          <span className="rounded-full bg-[#18181B] text-white px-2 py-0.5 text-[9px] font-semibold uppercase shrink-0 ml-2">
            ACTIVO
          </span>
        </div>
      )}

      {/* Contenido por Tab móvil */}
      <main className="flex-1 min-w-0 p-3.5 space-y-4">
        {effectiveTab === "pedidos" && moduleAccess.pedidos !== "none" && (
          <div className="min-w-0">
            <WarehouseOrdersView canEdit={moduleAccess.pedidos === "edit"} isAdmin={profile.role === "admin"} />
          </div>
        )}
        {effectiveTab === "postres" && moduleAccess.postres !== "none" && (
          <fieldset disabled={moduleAccess.postres !== "edit"} className="min-w-0 border-0 p-0">
          <PostresView
            fecha={fecha}
            turno={turno}
            comandas={comandas}
            menuItems={postresMenuItems}
            canEditModule={moduleAccess.postres === "edit"}
            menuReady={menuReady}
            onOpenPdfUpload={onOpenPdfModal}
            onUpdateComanda={onUpdateComanda}
            onNotify={onNotify}
          />
          </fieldset>
        )}
        {effectiveTab === "caja" && moduleAccess.caja !== "none" && (
          <fieldset disabled={moduleAccess.caja !== "edit"} className="min-w-0 border-0 p-0">
          <div className="overflow-hidden rounded-2xl border border-[#E7E5DE] bg-white">
            <ReporteCajaView
              profile={profile}
              canEditModule={moduleAccess.caja === "edit"}
              fecha={fecha}
              turno={turno}
              comandas={comandas}
              onFechaChange={onFechaChange}
              onNotify={onNotify}
              onAudit={onAudit}
            />
          </div>
          </fieldset>
        )}
        {effectiveTab === "cierre" && moduleAccess.cierre !== "none" && (
          <fieldset disabled={moduleAccess.cierre !== "edit"} className="min-w-0 border-0 p-0">
          <div className="overflow-hidden rounded-2xl border border-[#E7E5DE] bg-white">
            <CapturaCierreView
              profile={profile}
              initialDate={fecha}
              comandas={comandas}
              onFechaChange={onFechaChange}
              onNotify={onNotify}
              onAudit={onAudit}
            />
          </div>
          </fieldset>
        )}
        {effectiveTab === "servicio" && moduleAccess.comandas !== "none" && (
          <>
          {moduleAccess.comandas !== "edit" && moduleAccess.postres === "edit" && <ReadOnlyComandasTimers comandas={filteredComandas} />}
          <fieldset disabled={moduleAccess.comandas !== "edit"} className="min-w-0 border-0 p-0">
            {/* 4 KPIs en cuadrícula 2x2 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
                <p className="font-mono text-[9px] uppercase tracking-widest text-[#71717A]">
                  MESAS HOY
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-[#18181B]">
                  {kpis.mesas}
                </p>
              </div>
              <div className="rounded-2xl bg-[#F6F5F0] border border-[#E7E5DE] p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
                <p className="font-mono text-[9px] uppercase tracking-widest text-[#18181B]">
                  PAX HOY
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-[#18181B]">
                  {kpis.pax}
                </p>
              </div>
              <div className="card-studio p-3.5">
                <p className="label-mono font-semibold text-rose-800">
                  ALERGIAS / DIETAS
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-ink">
                  {kpis.alergias}
                </p>
              </div>
              <div className="card-studio p-3.5">
                <p className="label-mono font-semibold text-amber-900">
                  CELEBRACIONES
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-ink">
                  {kpis.celebraciones}
                </p>
              </div>
            </div>

            {/* Filtros táctiles tipo píldora */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
              {(
                [
                  { id: "todas", label: "Todas" },
                  { id: "alergias", label: "Con Alergias" },
                  { id: "celebraciones", label: "Celebraciones" },
                  { id: "preferentes", label: "Preferentes" },
                  { id: "proximos", label: "📅 Próximos Días" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilter(pill.id)}
                  className={`px-3.5 py-1.5 rounded-full font-mono text-[11px] whitespace-nowrap border transition-all ${
                    filter === pill.id
                      ? "bg-[#18181B] text-white border-[#D4AF37] font-semibold"
                      : "bg-white text-[#52525B] border-[#E7E5DE]"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {filter === "proximos" ? (
              <div className="space-y-2.5">
                {futureDaysSummary.length === 0 ? (
                  <div className="rounded-2xl bg-white border border-[#E7E5DE] p-6 text-center text-xs text-[#71717A]">
                    Sin fechas próximas registradas.
                  </div>
                ) : (
                  futureDaysSummary.map((d) => (
                    <button
                      key={d.fecha}
                      type="button"
                      onClick={() => {
                        onFechaChange(d.fecha);
                        setFilter("todas");
                      }}
                      className="w-full rounded-2xl bg-white border border-[#E7E5DE] p-4 flex items-center justify-between text-left shadow-lg shadow-black/20"
                    >
                      <div>
                        <p className="font-mono text-xs font-semibold text-[#18181B]">
                          {d.fecha}
                        </p>
                        <p className="font-mono text-[10px] text-[#71717A]">
                          {d.mesas} mesas
                        </p>
                      </div>
                      <span className="rounded-xl bg-[#F6F5F0] text-[#18181B] border border-[#E7E5DE] font-mono text-xs font-semibold px-3 py-1">
                        {d.pax} PAX
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : filteredComandas.length === 0 ? (
              <div className="rounded-2xl bg-white border border-[#E7E5DE] p-8 text-center text-xs text-[#71717A]">
                No hay mesas para este filtro en {fecha}.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredComandas.map((c) => {
                  const isOpen = expandedId === c.id;
                  const guestProfiles = c.guest_profiles ?? [];
                  const standardPax = Math.max(
                    0,
                    (c.pax || 0) - guestProfiles.length
                  );
                  const celebrationText =
                    c.celebraciones?.trim() ||
                    (c.notas &&
                    /\b(luna de miel|honeymoon|aniversario|anniversary|cumplea|birthday)\b/i.test(c.notas)
                      ? "Celebración"
                      : "");

                  return (
                    <div
                      key={c.id}
                      className="rounded-2xl bg-white border border-[#E7E5DE] shadow-[0_2px_12px_rgba(20,20,20,0.04)] overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : c.id)}
                        className="w-full p-4 flex items-center justify-between gap-3 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="rounded-xl bg-[#F6F5F0] border border-[#E7E5DE] text-[#18181B] px-2.5 py-2 text-center min-w-[54px] shrink-0">
                            <p className="font-mono text-sm font-bold leading-none">
                              {c.mesa}
                            </p>
                            <p className="font-mono text-[9px] text-[#52525B] mt-1">
                              {c.hora || "20:00"}
                            </p>
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <p className="text-sm font-bold text-[#18181B] truncate">
                              {c.huesped}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                              <span className="rounded-full bg-[#EFECE4] border border-[#E7E5DE] px-2 py-0.5 font-semibold text-[#18181B]">
                                {c.pax} PAX
                              </span>
                              {c.categoria === "PREFERENTE" && (
                                <span className="rounded-full bg-[#F6F5F0] text-[#18181B] border border-[#E7E5DE] px-2 py-0.5">
                                  PREFERENTE
                                </span>
                              )}
                              {celebrationText && (
                                <span className="rounded-full bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] px-2 py-0.5">
                                  {celebrationText}
                                </span>
                              )}
                              {(sanitizeAllergyList(c.alergias_limpias).length > 0 ||
                                guestProfiles.some(
                                  (g) => sanitizeAllergyText(g.allergy).length > 0
                                )) && (
                                <span className="rounded-full chip-allergy px-2 py-0.5 font-semibold inline-flex items-center gap-1">
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  <span>
                                    {sanitizeAllergyList(
                                      c.alergias_limpias
                                    ).join(", ") ||
                                      guestProfiles
                                        .map((g) =>
                                          sanitizeAllergyText(g.allergy)
                                        )
                                        .filter(Boolean)
                                        .join(", ")}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {isOpen ? (
                          <ChevronUp className="h-4 w-4 shrink-0 text-[#71717A]" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-[#71717A]" />
                        )}
                      </button>

                      <div className="px-4 pb-3"><TableTimerControls reservationId={c.id} readOnly={moduleAccess.comandas !== "edit"} /></div>

                      {isOpen && (
                        <div className="border-t border-[#E7E5DE] bg-[#FAF9F5] p-4 space-y-3 text-xs">
                          {c.notas && (
                            <p className="text-[#52525B] rounded-xl bg-[#FAF9F5] border border-[#E7E5DE] p-3">
                              <strong className="font-mono text-[10px] uppercase block text-[#71717A] mb-1">
                                Notas / Alergias
                              </strong>
                              {c.notas}
                            </p>
                          )}

                          {standardPax > 0 && (
                            <div className="rounded-xl bg-white border border-[#E7E5DE] p-3 font-mono text-[11px] font-semibold text-[#18181B]">
                              {standardPax} PAX · Menú Degustación Estándar
                            </div>
                          )}

                          {guestProfiles.map((gp, idx) => (
                            <div
                              key={idx}
                              className="rounded-xl bg-white border border-rose-200/80 p-3 space-y-1.5"
                            >
                              <p className="font-mono text-[11px] font-bold uppercase text-rose-900 border-b border-line pb-1.5">
                                {gp.guest_label} · {gp.allergy}
                              </p>
                              {activeMenu.map((dish) => {
                                const ch = gp.changes.find(
                                  (x) =>
                                    Number(x.sort_order) ===
                                      Number(dish.orden) ||
                                    x.original_dish.toLowerCase() ===
                                      dish.platillo.toLowerCase()
                                );
                                if (!ch) return null;
                                return (
                                  <div
                                    key={dish.id}
                                    className="text-[11px] bg-rose-50/70 border border-rose-100 rounded-lg p-2"
                                  >
                                    <span className="font-mono text-[10px] text-[#71717A] mr-1">
                                      #{dish.orden}
                                    </span>
                                    <span className="line-through text-neutral-500 mr-1.5">
                                      {dish.platillo}
                                    </span>
                                    <span className="font-bold text-[#18181B]">
                                      → {ch.replacement_dish}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </fieldset>
          </>
        )}

        {effectiveTab === "historico" && moduleAccess.historico !== "none" && (
          <fieldset disabled={moduleAccess.historico !== "edit"} className="min-w-0 border-0 p-0">
            <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4 space-y-3 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
              <DashboardHistoricoView initialDate={fecha} />
            </div>
          </fieldset>
        )}

        {effectiveTab === "gestion" && moduleAccess.menu !== "none" && (
          <fieldset disabled={moduleAccess.menu !== "edit"} className="min-w-0 border-0 p-0">
          <div className="space-y-3">
            {gestionView !== "menu_list" && (
              <button
                type="button"
                onClick={() => setGestionView("menu_list")}
                className="rounded-xl bg-white border border-[#E7E5DE] px-3.5 py-2 font-mono text-[11px] uppercase text-[#18181B]"
              >
                ← Volver a Gestión
              </button>
            )}

            {gestionView === "menu_list" && (
              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={onOpenPdfModal}
                  className="rounded-2xl bg-[#18181B] text-white p-4 flex items-center justify-between font-mono text-xs font-semibold uppercase shadow-lg shadow-black/25"
                >
                  <span className="flex items-center gap-2.5">
                    <FileUp className="h-4 w-4" />
                    Subir PDF OpenTable (IA)
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={onOpenNewModal}
                  className="rounded-2xl bg-white border border-[#E7E5DE] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#18181B]"
                >
                  <span className="flex items-center gap-2.5">
                    <Plus className="h-4 w-4 text-[#18181B]" />
                    Agregar Reserva Manual
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#71717A]" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("caja")}
                  className="rounded-2xl bg-white border border-[#E7E5DE] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#18181B]"
                >
                  <span className="flex items-center gap-2.5">
                    <DollarSign className="h-4 w-4 text-[#18181B]" />
                    Reporte de Caja
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#71717A]" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("cierre")}
                  className="rounded-2xl bg-white border border-[#E7E5DE] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#18181B]"
                >
                  <span className="flex items-center gap-2.5">
                    <ClipboardCheck className="h-4 w-4 text-[#18181B]" />
                    Captura de Cierre
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#71717A]" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("menu_alergias")}
                  className="rounded-2xl bg-white border border-[#E7E5DE] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#18181B]"
                >
                  <span className="flex items-center gap-2.5">
                    <BookOpen className="h-4 w-4 text-[#18181B]" />
                    Menú, Alergias y Evento
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#71717A]" />
                </button>

                {profile.role === "admin" && (
                  <Link
                    href="/admin"
                    className="rounded-2xl bg-[#FAF9F5] border border-[#E7E5DE] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#18181B]"
                  >
                    <span className="flex items-center gap-2.5">
                      <Shield className="h-4 w-4" />
                      Panel Admin
                    </span>
                    <ChevronRight className="h-4 w-4" />
                  </Link>
                )}
              </div>
            )}

            {gestionView === "caja" && (
              <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4">
                <ReporteCajaView
                  profile={profile}
                  canEditModule={moduleAccess.caja === "edit"}
                  fecha={fecha}
                  comandas={comandas}
                  onNotify={onNotify}
                  onAudit={onAudit}
                />
              </div>
            )}

            {gestionView === "cierre" && (
              <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4">
                <CapturaCierreView
                  profile={profile}
                  initialDate={fecha}
                  comandas={comandas}
                  onNotify={onNotify}
                  onAudit={onAudit}
                />
              </div>
            )}

            {gestionView === "menu_alergias" && (
              <div className="rounded-2xl bg-white border border-[#E7E5DE] p-4">
                <MenuAlergiasView
                  fecha={fecha}
                  menuItems={menuItems}
                  allergyTemplates={allergyTemplates}
                  onReloadMenuAndAllergies={onReloadMenuAndAllergies}
                  onReloadEventMenu={onReloadEventMenu}
                  onNotify={onNotify}
                  onAudit={onAudit}
                />
              </div>
            )}
          </div>
          </fieldset>
        )}
      </main>

      {/* Bottom Tab Bar fija con indicador activo claro */}
      <nav
        aria-label="Navegación inferior"
        className="fixed bottom-0 inset-x-0 z-40 flex border-t border-line bg-white/95 px-1.5 pt-1 backdrop-blur-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {[
          { id: "servicio" as MobileTab, label: "Comandas", icon: UtensilsCrossed },
          { id: "postres" as MobileTab, label: "Postres", icon: CakeSlice },
          { id: "caja" as MobileTab, label: "Caja", icon: DollarSign },
          { id: "cierre" as MobileTab, label: "Cierre", icon: ClipboardCheck },
          { id: "gestion" as MobileTab, label: "Más", icon: Settings },
          { id: "pedidos" as MobileTab, label: "Pedidos", icon: Boxes },
        ].filter((item) => moduleAccess[MOBILE_ACCESS_MODULE[item.id]] !== "none").map((item) => {
          const Icon = item.icon;
          const active = effectiveTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => setTab(item.id)}
              className={`transition-studio touch-manipulation relative flex h-[54px] min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl font-mono text-[9px] uppercase ${
                active
                  ? "bg-track font-bold text-ink"
                  : "text-muted hover:text-ink-2"
              }`}
            >
              {active && (
                <span className="absolute top-0.5 h-0.5 w-6 rounded-full bg-accent" />
              )}
              <Icon className={`h-4 w-4 ${active ? "text-ink" : ""}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
