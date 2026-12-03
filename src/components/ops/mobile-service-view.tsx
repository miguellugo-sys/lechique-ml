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
    <div className="flex flex-col min-h-screen bg-[#0E1015] text-[#F4F1EA] md:hidden pb-20">
      {/* Cabecera móvil compacta */}
      <header className="bg-[#151820]/90 backdrop-blur-xl px-4 py-3 flex items-center justify-between gap-2 sticky top-0 z-30 border-b border-white/[0.06]">
        <div className="flex items-center gap-2 min-w-0">
          <BrandLogos variant="dark" />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-white/[0.04] border border-white/[0.08] rounded-full px-1.5 py-0.5">
            <button
              type="button"
              onClick={() => onFechaChange(addDays(fecha, -1))}
              disabled={restrictedPax && fecha <= initialDate}
              className="p-1 text-[#9CA3AF] disabled:opacity-30"
              aria-label="Día anterior"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onFechaChange(initialDate)}
              className="font-mono text-[10px] px-1.5 text-[#F4F1EA]"
            >
              {fecha === initialDate ? "Hoy" : fecha.slice(5)}
            </button>
            <button
              type="button"
              onClick={() => onFechaChange(addDays(fecha, 1))}
              className="p-1 text-[#9CA3AF]"
              aria-label="Día siguiente"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="rounded-full border border-white/[0.08] bg-[#191D26] p-2 text-[#9CA3AF]"
            aria-label="Salir"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Pill de Menú Evento activo */}
      {activeEventMenu && (
        <div className="mx-3.5 mt-3 rounded-2xl bg-[#D4AF37]/15 border border-[#D4AF37]/30 px-3.5 py-2 flex items-center justify-between text-[11px] font-mono">
          <span className="truncate text-[#E5C76B]">
            ✨ EVENTO: {activeEventMenu.event_name}
          </span>
          <span className="rounded-full bg-[#D4AF37] text-[#111317] px-2 py-0.5 text-[9px] font-semibold uppercase shrink-0 ml-2">
            ACTIVO
          </span>
        </div>
      )}

      {/* Contenido por Tab móvil */}
      <main className="flex-1 p-3.5 space-y-4">
        {tab === "servicio" && (
          <>
            {/* 4 KPIs en cuadrícula 2x2 */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl bg-[#191D26] border border-white/[0.07] p-4 shadow-xl shadow-black/25">
                <p className="font-mono text-[9px] uppercase tracking-widest text-[#9CA3AF]">
                  MESAS HOY
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-[#F4F1EA]">
                  {kpis.mesas}
                </p>
              </div>
              <div className="rounded-2xl bg-[#D4AF37]/15 border border-[#D4AF37]/30 p-4 shadow-xl shadow-black/25">
                <p className="font-mono text-[9px] uppercase tracking-widest text-[#E5C76B]">
                  PAX HOY
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-[#F4F1EA]">
                  {kpis.pax}
                </p>
              </div>
              <div className="rounded-2xl bg-[#191D26] border border-white/[0.07] p-4 shadow-xl shadow-black/25">
                <p className="font-mono text-[9px] uppercase tracking-widest text-amber-300">
                  ALERGIAS / DIETAS
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-[#F4F1EA]">
                  {kpis.alergias}
                </p>
              </div>
              <div className="rounded-2xl bg-[#191D26] border border-white/[0.07] p-4 shadow-xl shadow-black/25">
                <p className="font-mono text-[9px] uppercase tracking-widest text-emerald-300">
                  CELEBRACIONES
                </p>
                <p className="font-mono text-2xl font-bold tabular-nums mt-1 text-[#F4F1EA]">
                  {kpis.celebraciones}
                </p>
              </div>
            </div>

            {/* Filtros táctiles tipo píldora */}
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
                  className={`px-3.5 py-1.5 rounded-full font-mono text-[11px] whitespace-nowrap border transition-all ${
                    filter === pill.id
                      ? "bg-[#D4AF37] text-[#111317] border-[#D4AF37] font-semibold"
                      : "bg-[#191D26] text-[#CBD5E1] border-white/[0.08]"
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            {filter === "proximos" ? (
              <div className="space-y-2.5">
                {futureDaysSummary.length === 0 ? (
                  <div className="rounded-2xl bg-[#191D26] border border-white/[0.07] p-6 text-center text-xs text-[#9CA3AF]">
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
                      className="w-full rounded-2xl bg-[#191D26] border border-white/[0.07] p-4 flex items-center justify-between text-left shadow-lg shadow-black/20"
                    >
                      <div>
                        <p className="font-mono text-xs font-semibold text-[#F4F1EA]">
                          {d.fecha}
                        </p>
                        <p className="font-mono text-[10px] text-[#9CA3AF]">
                          {d.mesas} mesas
                        </p>
                      </div>
                      <span className="rounded-xl bg-[#D4AF37]/15 text-[#E5C76B] border border-[#D4AF37]/30 font-mono text-xs font-semibold px-3 py-1">
                        {d.pax} PAX
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : filteredComandas.length === 0 ? (
              <div className="rounded-2xl bg-[#191D26] border border-white/[0.07] p-8 text-center text-xs text-[#9CA3AF]">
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
                      className="rounded-2xl bg-[#191D26] border border-white/[0.07] shadow-xl shadow-black/25 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : c.id)}
                        className="w-full p-4 flex items-center justify-between gap-3 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="rounded-xl bg-[#D4AF37]/15 border border-[#D4AF37]/30 text-[#E5C76B] px-2.5 py-2 text-center min-w-[54px] shrink-0">
                            <p className="font-mono text-sm font-bold leading-none">
                              {c.mesa}
                            </p>
                            <p className="font-mono text-[9px] text-[#CBD5E1] mt-1">
                              {c.hora || "20:00"}
                            </p>
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <p className="text-sm font-bold text-[#F4F1EA] truncate">
                              {c.huesped}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                              <span className="rounded-full bg-white/[0.06] border border-white/[0.08] px-2 py-0.5 font-semibold text-[#F4F1EA]">
                                {c.pax} PAX
                              </span>
                              {c.categoria === "PREFERENTE" && (
                                <span className="rounded-full bg-[#D4AF37]/15 text-[#E5C76B] border border-[#D4AF37]/30 px-2 py-0.5">
                                  ⭐ PREFERENTE
                                </span>
                              )}
                              {celebrationText && (
                                <span className="rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/25 px-2 py-0.5">
                                  🥂 {celebrationText}
                                </span>
                              )}
                              {hasAllergy && (
                                <span className="rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25 px-2 py-0.5 inline-flex items-center gap-1">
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
                          <ChevronUp className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                        ) : (
                          <ChevronDown className="h-4 w-4 shrink-0 text-[#9CA3AF]" />
                        )}
                      </button>

                      {isOpen && (
                        <div className="border-t border-white/[0.06] bg-[#202531]/60 p-4 space-y-3 text-xs">
                          {c.notas && (
                            <p className="text-[#CBD5E1] rounded-xl bg-[#12151C] border border-white/[0.06] p-3">
                              <strong className="font-mono text-[10px] uppercase block text-[#9CA3AF] mb-1">
                                Notas / Alergias
                              </strong>
                              {c.notas}
                            </p>
                          )}

                          {standardPax > 0 && (
                            <div className="rounded-xl bg-[#191D26] border border-white/[0.07] p-3 font-mono text-[11px] font-semibold text-[#F4F1EA]">
                              {standardPax} PAX · Menú Degustación Estándar
                            </div>
                          )}

                          {guestProfiles.map((gp, idx) => (
                            <div
                              key={idx}
                              className="rounded-xl bg-[#191D26] border border-amber-400/25 p-3 space-y-1.5"
                            >
                              <p className="font-mono text-[11px] font-bold uppercase text-amber-300 border-b border-white/[0.08] pb-1.5">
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
                                    className="text-[11px] bg-amber-500/10 rounded-lg p-2"
                                  >
                                    <span className="font-mono text-[10px] text-[#9CA3AF] mr-1">
                                      #{dish.orden}
                                    </span>
                                    <span className="line-through text-neutral-500 mr-1.5">
                                      {dish.platillo}
                                    </span>
                                    <span className="font-bold text-[#E5C76B]">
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
          <div className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4 space-y-3 shadow-xl shadow-black/25">
            {restrictedPax ? (
              <>
                <h2 className="font-mono text-xs uppercase tracking-wider font-semibold text-[#E5C76B] border-b border-white/[0.08] pb-2">
                  PAX Futuros (Solo lectura)
                </h2>
                {futureDaysSummary.length === 0 ? (
                  <p className="text-xs text-[#9CA3AF]">
                    Sin fechas futuras registradas.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {futureDaysSummary.map((d) => (
                      <div
                        key={d.fecha}
                        className="rounded-xl border border-white/[0.07] bg-[#202531] p-3 flex items-center justify-between"
                      >
                        <div>
                          <p className="font-mono text-xs font-semibold text-[#F4F1EA]">
                            {d.fecha}
                          </p>
                          <p className="font-mono text-[10px] text-[#9CA3AF]">
                            {d.mesas} mesas
                          </p>
                        </div>
                        <span className="rounded-xl bg-[#D4AF37]/15 text-[#E5C76B] font-mono text-xs px-2.5 py-1">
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
                className="rounded-xl bg-[#191D26] border border-white/[0.08] px-3.5 py-2 font-mono text-[11px] uppercase text-[#F4F1EA]"
              >
                ← Volver a Gestión
              </button>
            )}

            {gestionView === "menu_list" && (
              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={onOpenPdfModal}
                  className="rounded-2xl bg-[#D4AF37] text-[#111317] p-4 flex items-center justify-between font-mono text-xs font-semibold uppercase shadow-lg shadow-black/25"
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
                  className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#F4F1EA]"
                >
                  <span className="flex items-center gap-2.5">
                    <Plus className="h-4 w-4 text-[#E5C76B]" />
                    Agregar Reserva Manual
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#9CA3AF]" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("caja")}
                  className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#F4F1EA]"
                >
                  <span className="flex items-center gap-2.5">
                    <DollarSign className="h-4 w-4 text-[#E5C76B]" />
                    Reporte de Caja
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#9CA3AF]" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("cierre")}
                  className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#F4F1EA]"
                >
                  <span className="flex items-center gap-2.5">
                    <ClipboardCheck className="h-4 w-4 text-[#E5C76B]" />
                    Captura de Cierre
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#9CA3AF]" />
                </button>

                <button
                  type="button"
                  onClick={() => setGestionView("menu_alergias")}
                  className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4 flex items-center justify-between font-mono text-xs uppercase text-[#F4F1EA]"
                >
                  <span className="flex items-center gap-2.5">
                    <BookOpen className="h-4 w-4 text-[#E5C76B]" />
                    Menú, Alergias y Evento
                  </span>
                  <ChevronRight className="h-4 w-4 text-[#9CA3AF]" />
                </button>

                {profile.role === "admin" && (
                  <Link
                    href="/admin"
                    className="rounded-2xl bg-[#202531] border border-[#D4AF37]/30 p-4 flex items-center justify-between font-mono text-xs uppercase text-[#E5C76B]"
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
              <div className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4">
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
              <div className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4">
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
              <div className="rounded-2xl bg-[#191D26] border border-white/[0.08] p-4">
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

      {/* Bottom Tab Bar fija tipo cápsula en móvil */}
      <nav className="fixed bottom-0 inset-x-0 z-40 bg-[#151820]/95 backdrop-blur-xl text-[#F4F1EA] border-t border-white/[0.08] grid grid-flow-col auto-cols-fr px-2 py-1">
        <button
          type="button"
          onClick={() => setTab("servicio")}
          className={`py-2 rounded-xl flex flex-col items-center gap-1 font-mono text-[10px] uppercase transition-colors ${
            tab === "servicio"
              ? "text-[#E5C76B] font-semibold"
              : "text-[#9CA3AF]"
          }`}
        >
          <UtensilsCrossed className="h-4 w-4" />
          <span>Servicio</span>
        </button>

        <button
          type="button"
          onClick={() => setTab("historico")}
          className={`py-2 rounded-xl flex flex-col items-center gap-1 font-mono text-[10px] uppercase transition-colors ${
            tab === "historico"
              ? "text-[#E5C76B] font-semibold"
              : "text-[#9CA3AF]"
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
          className="py-2 rounded-xl flex flex-col items-center gap-1 font-mono text-[10px] uppercase text-[#9CA3AF]"
        >
          <Sparkles className="h-4 w-4 text-[#E5C76B]" />
          <span>Asistente IA</span>
        </button>

        {fullAccess && (
          <button
            type="button"
            onClick={() => {
              setTab("gestion");
              setGestionView("menu_list");
            }}
            className={`py-2 rounded-xl flex flex-col items-center gap-1 font-mono text-[10px] uppercase transition-colors ${
              tab === "gestion"
                ? "text-[#E5C76B] font-semibold"
                : "text-[#9CA3AF]"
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
