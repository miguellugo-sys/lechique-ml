"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  DollarSign,
  FileUp,
  LogOut,
  Plus,
  Settings,
  Shield,
  Sparkles,
  UtensilsCrossed,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { CapturaCierreView } from "@/components/ops/captura-cierre-view";
import { DashboardHistoricoView } from "@/components/ops/dashboard-historico-view";
import { MenuAlergiasView } from "@/components/ops/menu-alergias-view";
import { ReporteCajaView } from "@/components/ops/reporte-caja-view";
import { hasFullComandasAccess, isRestrictedPaxRole } from "@/lib/roles";
import type {
  AllergyTemplate,
  EventMenu,
  MenuItem,
  ShiftComanda,
  UserProfile,
} from "@/types/ops";

type MobileTab = "servicio" | "historico" | "gestion";
type MobileFilter =
  | "todas"
  | "alergias"
  | "celebraciones"
  | "preferentes"
  | "proximos";
type GestionSubView = "menu_list" | "caja" | "cierre" | "menu_alergias";

interface MobileServiceViewProps {
  profile: UserProfile;
  fecha: string;
  initialDate: string;
  comandas: ShiftComanda[];
  upcomingComandas: ShiftComanda[];
  menuItems: MenuItem[];
  allergyTemplates: AllergyTemplate[];
  activeEventMenu: EventMenu | null;
  onFechaChange: (nextFecha: string) => void;
  onOpenAssistant: () => void;
  onOpenNewModal: () => void;
  onOpenPdfModal: () => void;
  onReloadMenuAndAllergies: () => Promise<void>;
  onReloadEventMenu: () => Promise<void>;
  onNotify: (type: "info" | "error", message: string) => void;
  onAudit: (
    action: string,
    entityId: string | null,
    details: Record<string, unknown>
  ) => Promise<void>;
  onSignOut: () => Promise<void>;
}

function addDays(isoDate: string, delta: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function MobileServiceView({
  profile,
  fecha,
  initialDate,
  comandas,
  upcomingComandas,
  menuItems,
  allergyTemplates,
  activeEventMenu,
  onFechaChange,
  onOpenAssistant,
  onOpenNewModal,
  onOpenPdfModal,
  onReloadMenuAndAllergies,
  onReloadEventMenu,
  onNotify,
  onAudit,
  onSignOut,
}: MobileServiceViewProps) {
  const restrictedPax = isRestrictedPaxRole(profile.role);
  const fullAccess = hasFullComandasAccess(profile.role);

  const [tab, setTab] = useState<MobileTab>("servicio");
  const [filter, setFilter] = useState<MobileFilter>("todas");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [gestionView, setGestionView] = useState<GestionSubView>("menu_list");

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
      const gpCount = (c.guest_profiles ?? []).length;
      if (gpCount > 0) return s + gpCount;
      const hasNote =
        (c.alergias_limpias ?? []).length > 0 ||
        Boolean(
          c.notas && /alerg|sin |vegan|celiac|marisco|gluten/i.test(c.notas)
        );
      return s + (hasNote ? 1 : 0);
    }, 0);
    const celebraciones = comandas.filter(
      (c) =>
        Boolean(c.celebraciones?.trim()) ||
        Boolean(
          c.notas &&
            /luna de miel|aniversario|cumple|vip|celebr/i.test(c.notas)
        )
    ).length;
    return { mesas, pax, alergias, celebraciones };
  }, [comandas]);

  const filteredComandas = useMemo(() => {
    return comandas.filter((c) => {
      if (filter === "alergias") {
        return (
          (c.guest_profiles ?? []).length > 0 ||
          (c.alergias_limpias ?? []).length > 0 ||
          Boolean(
            c.notas && /alerg|sin |vegan|celiac|marisco|gluten/i.test(c.notas)
          )
        );
      }
      if (filter === "celebraciones") {
        return (
          Boolean(c.celebraciones?.trim()) ||
          Boolean(
            c.notas &&
              /luna de miel|aniversario|cumple|vip|celebr/i.test(c.notas)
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
    <div className="flex flex-col min-h-screen bg-neutral-100 text-black md:hidden pb-16">
      {/* Cabecera móvil compacta */}
      <header className="bg-[#1C2127] text-white px-3.5 py-2.5 flex items-center justify-between gap-2 sticky top-0 z-30 border-b border-black">
        <div className="flex items-center gap-2 min-w-0">
          <BrandLogos variant="dark" />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-[#14181D] border border-neutral-700 rounded-sm px-1 py-0.5">
            <button
              type="button"
              onClick={() => onFechaChange(addDays(fecha, -1))}
              disabled={restrictedPax && fecha <= initialDate}
              className="p-1 text-neutral-300 disabled:opacity-30"
              aria-label="Día anterior"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onFechaChange(initialDate)}
              className="font-mono text-[10px] px-1.5"
            >
              {fecha === initialDate ? "Hoy" : fecha.slice(5)}
            </button>
            <button
              type="button"
              onClick={() => onFechaChange(addDays(fecha, 1))}
              className="p-1 text-neutral-300"
              aria-label="Día siguiente"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="border border-neutral-700 p-1.5 rounded-sm text-neutral-300"
            aria-label="Salir"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Pill de Menú Evento activo */}
      {activeEventMenu && (
        <div className="bg-black text-white px-3.5 py-2 flex items-center justify-between text-[11px] font-mono">
          <span className="truncate">
            ✨ EVENTO: {activeEventMenu.event_name}
          </span>
          <span className="border border-white px-1.5 py-0.5 text-[9px] uppercase shrink-0 ml-2">
            ACTIVO
          </span>
        </div>
      )}

      {/* Contenido por Tab móvil */}
      <main className="flex-1 p-3.5 space-y-4">
        {tab === "servicio" && (
          <>
            {/* 4 KPIs en cuadrícula 2x2 */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white border border-neutral-200 rounded-sm p-3">
                <p className="font-mono text-[9px] uppercase tracking-wider text-neutral-500">
                  MESAS HOY
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-0.5">
                  {kpis.mesas}
                </p>
              </div>
              <div className="bg-[#1C2127] text-white rounded-sm p-3">
                <p className="font-mono text-[9px] uppercase tracking-wider text-neutral-400">
                  PAX HOY
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-0.5">
                  {kpis.pax}
                </p>
              </div>
              <div className="bg-white border border-neutral-200 rounded-sm p-3">
                <p className="font-mono text-[9px] uppercase tracking-wider text-neutral-500">
                  ALERGIAS / DIETAS
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-0.5">
                  {kpis.alergias}
                </p>
              </div>
              <div className="bg-white border border-neutral-200 rounded-sm p-3">
                <p className="font-mono text-[9px] uppercase tracking-wider text-neutral-500">
                  CELEBRACIONES
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-0.5">
                  {kpis.celebraciones}
                </p>
              </div>
            </div>

            {/* Filtros táctiles tipo píldora (scroll horizontal) */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
              {(
                [
                  { id: "todas", label: "Todas" },
                  { id: "alergias", label: "⚠️ Con Alergias" },
                  { id: "celebraciones", label: "🥂 Celebraciones" },
                  { id: "preferentes", label: "⭐ Preferentes" },
                  { id: "proximos", label: "📅 Próximos Días" },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setFilter(pill.id)}
                  className={`px-3 py-1.5 rounded-full font-mono text-[11px] whitespace-nowrap border transition-colors ${
                    filter === pill.id
                      ? "bg-[#1C2127] text-white border-[#1C2127] font-semibold"
                      : "bg-white text-black border-neutral-300"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {/* Lista de Próximos Días o Tarjetas de Mesa */}
            {filter === "proximos" ? (
              <div className="space-y-2">
                {futureDaysSummary.length === 0 ? (
                  <div className="bg-white border border-neutral-200 rounded-sm p-6 text-center text-xs text-neutral-500">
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
                      className="w-full bg-white border border-neutral-200 rounded-sm p-3.5 flex items-center justify-between text-left"
                    >
                      <div>
                        <p className="font-mono text-xs font-semibold">
                          {d.fecha}
                        </p>
                        <p className="font-mono text-[10px] text-neutral-500">
                          {d.mesas} mesas
                        </p>
                      </div>
                      <span className="bg-[#1C2127] text-white font-mono text-xs font-semibold px-3 py-1 rounded-sm">
                        {d.pax} PAX
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : filteredComandas.length === 0 ? (
              <div className="bg-white border border-neutral-200 rounded-sm p-8 text-center text-xs text-neutral-500">
                No hay mesas para este filtro en {fecha}.
              </div>
            ) : (
              <div className="space-y-2.5">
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
                    /luna de miel|aniversario|cumple|vip|celebr/i.test(c.notas)
                      ? "Celebración"
                      : "");
                  const hasAllergy =
                    guestProfiles.length > 0 ||
                    (c.alergias_limpias ?? []).length > 0 ||
                    Boolean(
                      c.notas &&
                        /alerg|sin |vegan|celiac|marisco|gluten/i.test(c.notas)
                    );

                  return (
                    <div
                      key={c.id}
                      className="bg-white border border-neutral-300 rounded-sm overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : c.id)}
                        className="w-full p-3.5 flex items-center justify-between gap-3 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="bg-[#1C2127] text-white rounded-sm px-2.5 py-2 text-center min-w-[52px] shrink-0">
                            <p className="font-mono text-sm font-bold leading-none">
                              {c.mesa}
                            </p>
                            <p className="font-mono text-[9px] text-neutral-300 mt-1">
                              {c.hora || "20:00"}
                            </p>
                          </div>

                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-bold truncate">
                              {c.huesped}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                              <span className="bg-neutral-100 border border-neutral-300 px-1.5 py-0.5 font-semibold">
                                {c.pax} PAX
                              </span>
                              {c.categoria === "PREFERENTE" && (
                                <span className="border border-black px-1.5 py-0.5">
                                  ⭐ PREFERENTE
                                </span>
                              )}
                              {celebrationText && (
                                <span className="border border-black px-1.5 py-0.5">
                                  🥂 {celebrationText}
                                </span>
                              )}
                              {hasAllergy && (
                                <span className="bg-black text-white px-1.5 py-0.5 inline-flex items-center gap-1">
                                  <AlertTriangle className="h-2.5 w-2.5" />
                                  <span>
                                    {guestProfiles.length > 0
                                      ? `${guestProfiles.length} alergias`
                                      : "Alergia"}
                                  </span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {isOpen ? (
                          <ChevronUp className="h-4 w-4 shrink-0 text-neutral-500" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-neutral-500" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="border-t border-neutral-200 bg-neutral-50 p-3.5 space-y-3 text-xs">
                          {c.notas && (
                            <p className="text-neutral-700 bg-white border border-neutral-200 p-2.5">
                              <strong className="font-mono text-[10px] uppercase block text-neutral-500 mb-0.5">
                                Notas / Alergias
                              </strong>
                              {c.notas}
                            </p>
                          )}

                          {standardPax > 0 && (
                            <div className="bg-white border border-neutral-300 p-2.5 font-mono text-[11px] font-semibold">
                              {standardPax} PAX · Menú Degustación Estándar
                            </div>
                          )}

                          {guestProfiles.map((gp, idx) => (
                            <div
                              key={idx}
                              className="bg-white border border-black p-2.5 space-y-1.5"
                            >
                              <p className="font-mono text-[11px] font-bold uppercase border-b border-black pb-1">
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
                                    className="text-[11px] bg-neutral-100 p-1.5"
                                  >
                                    <span className="font-mono text-[10px] text-neutral-500 mr-1">
                                      #{dish.orden}
                                    </span>
                                    <span className="line-through text-neutral-500 mr-1.5">
                                      {dish.platillo}
                                    </span>
                                    <span className="font-bold text-black">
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
          </>
        )}

        {tab === "historico" && (
          <div className="bg-white border border-neutral-200 rounded-sm p-3.5 space-y-3">
            {restrictedPax ? (
              <>
                <h2 className="font-mono text-xs uppercase tracking-wider font-semibold border-b border-black pb-2">
                  PAX Futuros (Solo lectura)
                </h2>
                {futureDaysSummary.length === 0 ? (
                  <p className="text-xs text-neutral-500">
                    Sin fechas futuras registradas.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {futureDaysSummary.map((d) => (
                      <div
                        key={d.fecha}
                        className="border border-neutral-200 p-3 flex items-center justify-between"
                      >
                        <div>
                          <p className="font-mono text-xs font-semibold">
                            {d.fecha}
                          </p>
                          <p className="font-mono text-[10px] text-neutral-500">
                            {d.mesas} mesas
                          </p>
                        </div>
                        <span className="bg-[#1C2127] text-white font-mono text-xs px-2.5 py-1 rounded-sm">
                          {d.pax} PAX
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <DashboardHistoricoView initialDate={fecha} />
            )}
          </div>
        )}

        {tab === "gestion" && fullAccess && (
          <div className="space-y-3">
            {gestionView !== "menu_list" && (
              <button
                type="button"
                onClick={() => setGestionView("menu_list")}
                className="bg-white border border-black px-3 py-1.5 font-mono text-[11px] uppercase rounded-sm"
              >
                ← Volver a Gestión
              </button>
            )}

            {gestionView === "menu_list" && (
              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={onOpenPdfModal}
                  className="bg-[#1C2127] text-white p-4 rounded-sm flex items-center justify-between font-mono text-xs uppercase"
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
                  className="bg-white border border-black p-4 rounded-sm flex items-center justify-between font-mono text-xs uppercase"
                >
                  <span className="flex items-center gap-2.5">
                    <Plus className="h-4 w-4" />
                    Agregar Reserva Manual
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("caja")}
                  className="bg-white border border-neutral-300 p-4 rounded-sm flex items-center justify-between font-mono text-xs uppercase"
                >
                  <span className="flex items-center gap-2.5">
                    <DollarSign className="h-4 w-4" />
                    Reporte de Caja
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("cierre")}
                  className="bg-white border border-neutral-300 p-4 rounded-sm flex items-center justify-between font-mono text-xs uppercase"
                >
                  <span className="flex items-center gap-2.5">
                    <ClipboardCheck className="h-4 w-4" />
                    Captura de Cierre
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("menu_alergias")}
                  className="bg-white border border-neutral-300 p-4 rounded-sm flex items-center justify-between font-mono text-xs uppercase"
                >
                  <span className="flex items-center gap-2.5">
                    <BookOpen className="h-4 w-4" />
                    Menú, Alergias y Evento
                  </span>
                  <ChevronRight className="h-4 w-4" />
                </button>

                {profile.role === "admin" && (
                  <Link
                    href="/admin"
                    className="bg-black text-white p-4 rounded-sm flex items-center justify-between font-mono text-xs uppercase"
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
              <div className="bg-white border border-neutral-200 rounded-sm p-3.5">
                <ReporteCajaView
                  profile={profile}
                  fecha={fecha}
                  comandas={comandas}
                  onNotify={onNotify}
                  onAudit={onAudit}
                />
              </div>
            )}

            {gestionView === "cierre" && (
              <div className="bg-white border border-neutral-200 rounded-sm p-3.5">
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
              <div className="bg-white border border-neutral-200 rounded-sm p-3.5">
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
        )}
      </main>

      {/* Bottom Tab Bar fija en móvil */}
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-[#14181D] text-white border-t border-neutral-800 grid grid-flow-col auto-cols-fr">
        <button
          type="button"
          onClick={() => setTab("servicio")}
          className={`py-2.5 flex flex-col items-center gap-1 font-mono text-[10px] uppercase ${
            tab === "servicio" ? "text-white font-semibold" : "text-neutral-400"
          }`}
        >
          <UtensilsCrossed className="h-4 w-4" />
          <span>Servicio</span>
        </button>

        <button
          type="button"
          onClick={() => setTab("historico")}
          className={`py-2.5 flex flex-col items-center gap-1 font-mono text-[10px] uppercase ${
            tab === "historico"
              ? "text-white font-semibold"
              : "text-neutral-400"
          }`}
        >
          {restrictedPax ? (
            <Calendar className="h-4 w-4" />
          ) : (
            <BarChart3 className="h-4 w-4" />
          )}
          <span>{restrictedPax ? "PAX Futuros" : "Histórico"}</span>
        </button>

        <button
          type="button"
          onClick={onOpenAssistant}
          className="py-2.5 flex flex-col items-center gap-1 font-mono text-[10px] uppercase text-neutral-300"
        >
          <Sparkles className="h-4 w-4" />
          <span>Asistente IA</span>
        </button>

        {fullAccess && (
          <button
            type="button"
            onClick={() => {
              setTab("gestion");
              setGestionView("menu_list");
            }}
            className={`py-2.5 flex flex-col items-center gap-1 font-mono text-[10px] uppercase ${
              tab === "gestion"
                ? "text-white font-semibold"
                : "text-neutral-400"
            }`}
          >
            <Settings className="h-4 w-4" />
            <span>Gestión</span>
          </button>
        )}
      </nav>
    </div>
  );
}
