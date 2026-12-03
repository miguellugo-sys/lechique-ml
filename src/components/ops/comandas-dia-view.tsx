"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  canDeleteComanda,
  ESTADO_LABELS,
  hasFullComandasAccess,
  isRestrictedPaxRole,
  TURNO_LABELS,
} from "@/lib/roles";
import {
  COMANDA_ESTADOS,
  TURNOS,
  type AllergyTemplate,
  type ComandaEstado,
  type MenuItem,
  type ShiftComanda,
  type Turno,
  type UserProfile,
} from "@/types/ops";

interface ComandasDiaViewProps {
  profile: UserProfile;
  fecha: string;
  initialDate: string;
  turno: Turno | "todos";
  comandas: ShiftComanda[];
  upcomingComandas: ShiftComanda[];
  menuItems: MenuItem[];
  allergyTemplates: AllergyTemplate[];
  loadingData: boolean;
  onFechaChange: (nextFecha: string) => void;
  onTurnoChange: (nextTurno: Turno | "todos") => void;
  onRefresh: () => void;
  onOpenNewModal: () => void;
  onUpdateComanda: (
    id: string,
    patch: Partial<ShiftComanda>,
    auditAction?: string
  ) => Promise<void>;
  onDeleteComanda: (comanda: ShiftComanda) => Promise<void>;
  onClearAll: () => Promise<void>;
  onOpenPdf: (comanda: ShiftComanda) => Promise<void>;
  onRecalculateAllergies: () => Promise<void>;
}

export function ComandasDiaView({
  profile,
  fecha,
  initialDate,
  turno,
  comandas,
  upcomingComandas,
  menuItems,
  allergyTemplates,
  loadingData,
  onFechaChange,
  onTurnoChange,
  onRefresh,
  onOpenNewModal,
  onUpdateComanda,
  onDeleteComanda,
  onClearAll,
  onOpenPdf,
  onRecalculateAllergies,
}: ComandasDiaViewProps) {
  const restrictedPax = isRestrictedPaxRole(profile.role);
  const fullAccess = hasFullComandasAccess(profile.role);
  const allowDelete = canDeleteComanda(profile.role);

  const [search, setSearch] = useState("");
  const [onlyAllergies, setOnlyAllergies] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [draftEdits, setDraftEdits] = useState<
    Record<string, Partial<ShiftComanda>>
  >({});
  const [showBriefingModal, setShowBriefingModal] = useState(false);
  const [showBlank3Modal, setShowBlank3Modal] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const activeMenu = useMemo(
    () =>
      [...menuItems]
        .filter((m) => m.activo)
        .sort((a, b) => a.orden - b.orden),
    [menuItems]
  );

  const filteredComandas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return comandas.filter((item) => {
      const allergies = item.alergias_limpias ?? [];
      const changes = item.cambios_aplicados ?? 0;
      const hasAlert =
        allergies.length > 0 ||
        changes > 0 ||
        Boolean(item.notas && /alerg|sin |vegan|celiac|no /i.test(item.notas));

      if (onlyAllergies && !hasAlert) return false;
      if (!q) return true;

      return (
        item.huesped.toLowerCase().includes(q) ||
        item.mesa.toLowerCase().includes(q) ||
        (item.hora ?? "").toLowerCase().includes(q) ||
        item.folio.toLowerCase().includes(q) ||
        (item.notas ?? "").toLowerCase().includes(q) ||
        allergies.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [comandas, onlyAllergies, search]);

  const paxSummary = useMemo(() => {
    const paxHoy = upcomingComandas
      .filter((c) => c.fecha === initialDate)
      .reduce((acc, c) => acc + (c.pax || 0), 0);

    const paxFuturosTotal = upcomingComandas
      .filter((c) => c.fecha > initialDate)
      .reduce((acc, c) => acc + (c.pax || 0), 0);

    const byDateMap = new Map<
      string,
      {
        fecha: string;
        pax: number;
        comandas: number;
        byTurno: Record<Turno, number>;
      }
    >();
    for (const row of upcomingComandas) {
      if (row.fecha <= initialDate) continue;
      const existing = byDateMap.get(row.fecha) ?? {
        fecha: row.fecha,
        pax: 0,
        comandas: 0,
        byTurno: { comida: 0, cena: 0, evento_privado: 0 },
      };
      existing.pax += row.pax || 0;
      existing.comandas += 1;
      existing.byTurno[row.turno] =
        (existing.byTurno[row.turno] ?? 0) + (row.pax || 0);
      byDateMap.set(row.fecha, existing);
    }

    return {
      paxHoy,
      paxFuturosTotal,
      futureDays: Array.from(byDateMap.values()),
    };
  }, [initialDate, upcomingComandas]);

  const totalPaxSelected = useMemo(
    () => comandas.reduce((acc, c) => acc + (c.pax || 0), 0),
    [comandas]
  );

  const quickStats = useMemo(() => {
    const conAlergias = comandas.filter(
      (c) =>
        (c.alergias_limpias ?? []).length > 0 ||
        Boolean(c.notas && /alerg|sin |vegan|celiac|no /i.test(c.notas))
    ).length;
    const cambiosAplicados = comandas.reduce(
      (sum, c) => sum + (c.cambios_aplicados ?? 0),
      0
    );
    return {
      mesas: comandas.length,
      paxTotal: totalPaxSelected,
      conAlergias,
      cambiosAplicados,
    };
  }, [comandas, totalPaxSelected]);

  function toggleExpand(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function getDraft(comanda: ShiftComanda): ShiftComanda {
    return { ...comanda, ...(draftEdits[comanda.id] ?? {}) };
  }

  function updateDraft(id: string, patch: Partial<ShiftComanda>) {
    setDraftEdits((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? {}), ...patch },
    }));
  }

  async function handleSaveAccordion(comanda: ShiftComanda) {
    const draft = getDraft(comanda);
    const subs = draft.sustituciones ?? {};
    const appliedCount = Object.values(subs).filter(
      (v) => typeof v === "string" && v.trim().length > 0
    ).length;

    await onUpdateComanda(
      comanda.id,
      {
        mesa: draft.mesa,
        hora: draft.hora ?? null,
        categoria: draft.categoria ?? "HUÉSPED XCARET",
        habitacion: draft.habitacion ?? null,
        mesero: draft.mesero ?? null,
        estado: draft.estado,
        notas: draft.notas ?? null,
        sustituciones: subs,
        cambios_aplicados: appliedCount,
      },
      "shift_comanda.updated"
    );

    setDraftEdits((prev) => {
      const copy = { ...prev };
      delete copy[comanda.id];
      return copy;
    });
  }

  async function handleRecalculate() {
    setRecalculating(true);
    try {
      await onRecalculateAllergies();
    } finally {
      setRecalculating(false);
    }
  }

  // Vista restringida para cocinero / mesero
  if (restrictedPax) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center border border-neutral-300 bg-white">
              <span className="px-2.5 text-neutral-500">
                <Calendar className="h-3.5 w-3.5" />
              </span>
              <input
                type="date"
                value={fecha}
                min={initialDate}
                onChange={(e) => onFechaChange(e.target.value)}
                aria-label="Filtrar por fecha"
                className="py-2 pr-2.5 text-xs font-mono focus:outline-none bg-transparent"
              />
              <button
                type="button"
                onClick={() => onFechaChange(initialDate)}
                className="border-l border-neutral-200 px-2.5 py-2 font-mono text-[10px] uppercase tracking-wider hover:bg-black hover:text-white transition-colors cursor-pointer"
              >
                Hoy
              </button>
            </div>

            <div className="flex items-center border border-neutral-300 bg-white divide-x divide-neutral-200">
              <button
                type="button"
                onClick={() => onTurnoChange("todos")}
                className={`px-3 py-2 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
                  turno === "todos"
                    ? "bg-black text-white"
                    : "bg-white text-black hover:bg-neutral-100"
                }`}
              >
                Todos
              </button>
              {TURNOS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => onTurnoChange(t)}
                  className={`px-3 py-2 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
                    turno === t
                      ? "bg-black text-white"
                      : "bg-white text-black hover:bg-neutral-100"
                  }`}
                >
                  {TURNO_LABELS[t]}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            className="border border-neutral-300 bg-white px-3 py-2 font-mono text-[11px] uppercase tracking-wider hover:border-black flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`}
            />
            <span>Actualizar</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="border border-black bg-black text-white px-4 py-3 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em]">
              PAX del día ({initialDate})
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {paxSummary.paxHoy}
            </span>
          </div>
          <div className="border border-neutral-300 bg-white px-4 py-3 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
              PAX futuros (&gt; hoy)
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {paxSummary.paxFuturosTotal}
            </span>
          </div>
          <div className="border border-neutral-300 bg-white px-4 py-3 flex items-baseline justify-between">
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
              PAX fecha ({fecha})
            </span>
            <span className="font-mono text-2xl font-semibold tabular-nums">
              {totalPaxSelected}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 border border-neutral-200 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
                  <th className="py-2.5 px-3">Hora / Folio</th>
                  <th className="py-2.5 px-3">Mesa</th>
                  <th className="py-2.5 px-3">Turno</th>
                  <th className="py-2.5 px-3">Huésped / Alergias</th>
                  <th className="py-2.5 px-3 text-right">PAX</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 text-xs">
                {filteredComandas.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-10 px-4 text-center text-neutral-500"
                    >
                      No hay PAX registrados para {fecha}.
                    </td>
                  </tr>
                ) : (
                  filteredComandas.map((c) => (
                    <tr key={c.id}>
                      <td className="py-3 px-3 font-mono text-[11px] font-semibold">
                        {c.hora || c.folio}
                      </td>
                      <td className="py-3 px-3 font-mono">{c.mesa}</td>
                      <td className="py-3 px-3 font-mono text-[11px] uppercase text-neutral-600">
                        {TURNO_LABELS[c.turno]}
                      </td>
                      <td className="py-3 px-3">
                        <p className="font-medium">{c.huesped}</p>
                        {c.notas && (
                          <p className="text-[11px] text-neutral-600 mt-0.5">
                            {c.notas}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums">
                        {c.pax}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-4 space-y-2">
            <h3 className="font-mono text-[11px] uppercase tracking-[0.16em] font-semibold border-b border-black pb-2">
              Proyección PAX Futuros
            </h3>
            {paxSummary.futureDays.length === 0 ? (
              <p className="text-xs text-neutral-500 py-2">
                Sin fechas futuras registradas.
              </p>
            ) : (
              paxSummary.futureDays.map((day) => (
                <button
                  key={day.fecha}
                  type="button"
                  onClick={() => onFechaChange(day.fecha)}
                  className={`w-full border px-3.5 py-2.5 text-left transition-colors cursor-pointer space-y-1 ${
                    fecha === day.fecha
                      ? "border-black bg-black text-white"
                      : "border-neutral-200 bg-white hover:border-black"
                  }`}
                >
                  <div className="flex items-center justify-between font-mono text-xs font-semibold">
                    <span>{day.fecha}</span>
                    <span>{day.pax} PAX</span>
                  </div>
                  <div
                    className={`flex gap-2 font-mono text-[10px] uppercase ${
                      fecha === day.fecha
                        ? "text-neutral-300"
                        : "text-neutral-500"
                    }`}
                  >
                    <span>Comida: {day.byTurno.comida}</span>
                    <span>· Cena: {day.byTurno.cena}</span>
                    <span>· Privado: {day.byTurno.evento_privado}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    );
  }

  // Vista completa estilo OpenTable GuestCenter
  return (
    <div className="space-y-5">
      {/* Barra de controles GuestCenter */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center border border-neutral-300 bg-white">
            <span className="px-2.5 text-neutral-500">
              <Calendar className="h-3.5 w-3.5" />
            </span>
            <input
              type="date"
              value={fecha}
              onChange={(e) => onFechaChange(e.target.value)}
              aria-label="Fecha de servicio"
              className="py-1.5 pr-2 text-xs font-mono focus:outline-none bg-transparent"
            />
            <button
              type="button"
              onClick={() => onFechaChange(initialDate)}
              className="border-l border-neutral-200 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-wider hover:bg-black hover:text-white cursor-pointer"
            >
              Hoy
            </button>
          </div>

          <div className="flex items-center border border-neutral-300 bg-white divide-x divide-neutral-200">
            <button
              type="button"
              onClick={() => onTurnoChange("todos")}
              className={`px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
                turno === "todos"
                  ? "bg-black text-white"
                  : "bg-white text-black hover:bg-neutral-100"
              }`}
            >
              Todos
            </button>
            {TURNOS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onTurnoChange(t)}
                className={`px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
                  turno === t
                    ? "bg-black text-white"
                    : "bg-white text-black hover:bg-neutral-100"
                }`}
              >
                {TURNO_LABELS[t]}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenNewModal}
            className="bg-black text-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>+ Agregar Manual</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBriefingModal(true)}
            className="border border-black bg-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-100 flex items-center gap-1.5 cursor-pointer"
          >
            <ClipboardList className="h-3.5 w-3.5" />
            <span>Pre-Briefing</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBlank3Modal(true)}
            className="border border-neutral-300 bg-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:border-black flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>3 en Blanco (PDF)</span>
          </button>

          {allowDelete && comandas.length > 0 && (
            <button
              type="button"
              onClick={() => void onClearAll()}
              className="border border-neutral-300 bg-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:border-black hover:bg-black hover:text-white transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Limpiar Todas</span>
            </button>
          )}
        </div>
      </div>

      {/* Barra de métricas rápidas */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="border border-neutral-300 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
            Mesas
          </span>
          <span className="font-mono text-lg font-semibold tabular-nums">
            {quickStats.mesas}
          </span>
        </div>
        <div className="border border-black bg-black text-white px-3.5 py-2.5 flex items-baseline justify-between">
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-400">
            PAX Total
          </span>
          <span className="font-mono text-lg font-semibold tabular-nums">
            {quickStats.paxTotal}
          </span>
        </div>
        <div className="border border-neutral-300 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
            Con Alergias
          </span>
          <span className="font-mono text-lg font-semibold tabular-nums">
            {quickStats.conAlergias}
          </span>
        </div>
        <div className="border border-neutral-300 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
          <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
            Cambios Aplicados
          </span>
          <span className="font-mono text-lg font-semibold tabular-nums">
            {quickStats.cambiosAplicados}
          </span>
        </div>
      </div>

      {/* Buscador + Filtros de alergias */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-neutral-50 border border-neutral-200 p-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar apellido, mesa, hora o alergia..."
              className="w-full border border-neutral-300 bg-white pl-8 pr-3 py-1.5 text-xs focus:border-black focus:outline-none"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-wider cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyAllergies}
              onChange={(e) => setOnlyAllergies(e.target.checked)}
              className="accent-black h-3.5 w-3.5"
            />
            <span>Solo con alergias/cambios</span>
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={recalculating || comandas.length === 0}
            onClick={() => void handleRecalculate()}
            className="border border-black bg-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider hover:bg-black hover:text-white disabled:opacity-40 transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>
              {recalculating
                ? "RE-ANALIZANDO..."
                : "RE-ANALIZAR OBSERVACIONES CON IA"}
            </span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            className="border border-neutral-300 bg-white p-1.5 hover:border-black cursor-pointer"
            title="Actualizar lista"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`}
            />
          </button>
        </div>
      </div>

      {/* Acordeones estilo OpenTable GuestCenter */}
      <div className="space-y-2.5">
        {filteredComandas.length === 0 ? (
          <div className="border border-dashed border-neutral-300 p-10 text-center space-y-2">
            <p className="text-sm font-medium">
              No hay reservas en Comandas del Día para {fecha}.
            </p>
            <p className="text-xs text-neutral-500">
              Usa &quot;+ Agregar Manual&quot; o sube el PDF de OpenTable desde
              la barra lateral.
            </p>
          </div>
        ) : (
          filteredComandas.map((comanda) => {
            const isOpen = Boolean(expandedIds[comanda.id]);
            const draft = getDraft(comanda);
            const allergies = comanda.alergias_limpias ?? [];
            const hasAllergyAlert =
              allergies.length > 0 ||
              Boolean(
                comanda.notas &&
                  /alerg|sin |vegan|celiac|marisco|gluten|nueces/i.test(
                    comanda.notas
                  )
              );
            const appliedChanges = comanda.cambios_aplicados ?? 0;

            return (
              <div
                key={comanda.id}
                className="border border-neutral-300 bg-white transition-colors"
              >
                {/* Cabecera del acordeón */}
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => toggleExpand(comanda.id)}
                    className="flex flex-wrap items-center gap-2.5 text-left flex-1 min-w-0 cursor-pointer"
                  >
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 shrink-0" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0" />
                    )}

                    <span className="font-semibold text-sm tracking-tight">
                      {comanda.huesped}
                    </span>
                    <span className="font-mono text-xs text-neutral-600">
                      · {comanda.hora || "20:00"} ({comanda.pax} PAX)
                    </span>
                    <span className="font-mono text-[11px] border border-black px-2 py-0.5">
                      Mesa {comanda.mesa}
                    </span>
                    <span className="font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                      {TURNO_LABELS[comanda.turno]}
                    </span>

                    {hasAllergyAlert && (
                      <span className="inline-flex items-center gap-1 bg-black text-white px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider">
                        <AlertTriangle className="h-3 w-3" />
                        <span>
                          {allergies.length > 0
                            ? allergies.join(", ")
                            : "Alergia"}
                        </span>
                      </span>
                    )}

                    {appliedChanges > 0 && (
                      <span className="inline-flex items-center gap-1 border border-black bg-neutral-100 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>{appliedChanges} cambios aplicados</span>
                      </span>
                    )}
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    {(comanda.pdf_url || comanda.pdf_path) && (
                      <button
                        type="button"
                        onClick={() => void onOpenPdf(comanda)}
                        className="border border-neutral-300 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider hover:border-black inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileText className="h-3 w-3" />
                        <span>VER PDF</span>
                      </button>
                    )}

                    <select
                      value={comanda.estado}
                      onChange={(e) =>
                        void onUpdateComanda(
                          comanda.id,
                          { estado: e.target.value as ComandaEstado },
                          "shift_comanda.status_updated"
                        )
                      }
                      aria-label={`Estado de ${comanda.huesped}`}
                      className="border border-black bg-white px-2 py-1 font-mono text-[10px] uppercase tracking-wider focus:outline-none"
                    >
                      {COMANDA_ESTADOS.map((est) => (
                        <option key={est} value={est}>
                          {ESTADO_LABELS[est]}
                        </option>
                      ))}
                    </select>

                    {allowDelete && (
                      <button
                        type="button"
                        onClick={() => void onDeleteComanda(comanda)}
                        className="border border-neutral-300 p-1 text-neutral-600 hover:border-black hover:text-black cursor-pointer"
                        title="Eliminar reserva"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Cuerpo desplegable: edición + menú degustación */}
                {isOpen && (
                  <div className="border-t border-neutral-200 bg-neutral-50 p-4 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                      <div className="space-y-1">
                        <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                          Mesa
                        </label>
                        <input
                          type="text"
                          value={draft.mesa}
                          onChange={(e) =>
                            updateDraft(comanda.id, { mesa: e.target.value })
                          }
                          className="w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-black focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                          Hora
                        </label>
                        <input
                          type="text"
                          value={draft.hora ?? "20:00"}
                          onChange={(e) =>
                            updateDraft(comanda.id, { hora: e.target.value })
                          }
                          className="w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-black focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                          Categoría
                        </label>
                        <select
                          value={draft.categoria ?? "HUÉSPED XCARET"}
                          onChange={(e) =>
                            updateDraft(comanda.id, {
                              categoria: e.target.value,
                            })
                          }
                          className="w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-black focus:outline-none"
                        >
                          <option value="HUÉSPED XCARET">HUÉSPED XCARET</option>
                          <option value="PREFERENTE">PREFERENTE</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                          Habitación
                        </label>
                        <input
                          type="text"
                          value={draft.habitacion ?? ""}
                          onChange={(e) =>
                            updateDraft(comanda.id, {
                              habitacion: e.target.value,
                            })
                          }
                          placeholder="Ej. 4120"
                          className="w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-mono focus:border-black focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                          Mesero
                        </label>
                        <input
                          type="text"
                          value={draft.mesero ?? ""}
                          onChange={(e) =>
                            updateDraft(comanda.id, { mesero: e.target.value })
                          }
                          placeholder="Asignado"
                          className="w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-black focus:outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                          Notas / Alergias
                        </label>
                        <input
                          type="text"
                          value={draft.notas ?? ""}
                          onChange={(e) =>
                            updateDraft(comanda.id, { notas: e.target.value })
                          }
                          placeholder="Sin mariscos, alergia..."
                          className="w-full border border-neutral-300 bg-white px-2.5 py-1.5 text-xs focus:border-black focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Tiempos del menú degustación */}
                    <div className="space-y-2">
                      <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold text-neutral-700">
                        Menú Degustación &amp; Sustituciones por Tiempo (
                        {activeMenu.length} tiempos)
                      </p>

                      {activeMenu.length === 0 ? (
                        <p className="text-xs text-neutral-500 border border-dashed border-neutral-300 bg-white p-3">
                          No hay platillos cargados en{" "}
                          <code className="font-mono">menu_items</code>.
                          Agrégalos en la pestaña &quot;Menú y Alergias&quot;.
                        </p>
                      ) : (
                        <div className="border border-neutral-200 bg-white divide-y divide-neutral-200">
                          {activeMenu.map((item) => {
                            const subVal =
                              (draft.sustituciones ?? {})[item.id] ?? "";
                            return (
                              <div
                                key={item.id}
                                className="p-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-center text-xs"
                              >
                                <div className="md:col-span-1 font-mono text-[11px] text-neutral-500">
                                  #{item.orden}
                                </div>
                                <div className="md:col-span-5">
                                  <span className="font-mono text-[10px] uppercase text-neutral-500 mr-1.5">
                                    [{item.seccion}]
                                  </span>
                                  <span className="font-medium">
                                    {item.platillo}
                                  </span>
                                </div>
                                <div className="md:col-span-6">
                                  <input
                                    type="text"
                                    value={subVal}
                                    onChange={(e) =>
                                      updateDraft(comanda.id, {
                                        sustituciones: {
                                          ...(draft.sustituciones ?? {}),
                                          [item.id]: e.target.value,
                                        },
                                      })
                                    }
                                    placeholder="Sustitución o ajuste para este tiempo..."
                                    className="w-full border border-neutral-200 px-2.5 py-1 text-xs focus:border-black focus:outline-none"
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => void handleSaveAccordion(comanda)}
                        className="bg-black text-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 cursor-pointer"
                      >
                        Guardar Cambios en Comanda
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Modal: Pre-Briefing consolidado */}
      {fullAccess && showBriefingModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-black w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-black pb-3">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  PRE-BRIEFING DE SERVICIO · {fecha}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  {comandas.length} mesas · {totalPaxSelected} PAX ·{" "}
                  {allergyTemplates.length} plantillas activas
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="bg-black text-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="h-3 w-3" />
                  <span>Imprimir</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBriefingModal(false)}
                  className="p-1 hover:bg-neutral-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="divide-y divide-neutral-200 border border-neutral-200 text-xs">
              {comandas.map((c) => (
                <div key={c.id} className="p-3 space-y-1">
                  <div className="flex items-center justify-between font-mono">
                    <span className="font-semibold">
                      Mesa {c.mesa} · {c.huesped} ({c.pax} PAX)
                    </span>
                    <span className="text-[11px] uppercase">
                      {c.hora || "20:00"} · {TURNO_LABELS[c.turno]}
                    </span>
                  </div>
                  <p className="text-neutral-700">
                    <strong>Alergias / Notas:</strong>{" "}
                    {(c.alergias_limpias ?? []).length > 0
                      ? c.alergias_limpias?.join(", ")
                      : c.notas || "Sin observaciones"}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal: 3 en Blanco (PDF) */}
      {fullAccess && showBlank3Modal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-black w-full max-w-4xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-black pb-3">
              <div>
                <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  HOJA IMPRIMIBLE: 3 COMANDAS EN BLANCO · {fecha}
                </h2>
                <p className="font-mono text-[10px] text-neutral-500">
                  Generada con {activeMenu.length} tiempos actuales de menu_items
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="bg-black text-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="h-3 w-3" />
                  <span>Imprimir / Guardar PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBlank3Modal(false)}
                  className="p-1 hover:bg-neutral-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {[1, 2, 3].map((slot) => (
                <div
                  key={slot}
                  className="border border-black p-3 space-y-2 text-[11px]"
                >
                  <div className="border-b border-black pb-2 font-mono space-y-1">
                    <div className="flex justify-between font-semibold">
                      <span>LE CHIQUE // COMANDA #{slot}</span>
                      <span>{fecha}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[10px] text-neutral-600 pt-1">
                      <span>MESA: _________</span>
                      <span>PAX: _____</span>
                      <span>HORA: _________</span>
                      <span>MESERO: ______</span>
                    </div>
                    <div className="text-[10px] text-neutral-600">
                      HUÉSPED: _______________________
                    </div>
                    <div className="text-[10px] text-neutral-600">
                      ALERGIAS: ______________________
                    </div>
                  </div>

                  <div className="space-y-1">
                    {activeMenu.length === 0 ? (
                      <p className="text-[10px] text-neutral-500">
                        Sin tiempos en menu_items.
                      </p>
                    ) : (
                      activeMenu.map((item) => (
                        <div
                          key={item.id}
                          className="flex justify-between border-b border-neutral-200 py-0.5 text-[10px]"
                        >
                          <span className="truncate pr-2">
                            {item.orden}. {item.platillo}
                          </span>
                          <span className="text-neutral-400 shrink-0">
                            [___]
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
