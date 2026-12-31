"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  Cake,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Palmtree,
  Pencil,
  Plus,
  Sparkles,
  Star,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import {
  buildMonthGrid,
  CALENDAR_AREAS,
  CATEGORY_META,
  detectMonthConflicts,
  eventOccursOnDate,
  type CalendarCategory,
  type CalendarImpactLevel,
  type DayOperationalPulse,
  type OpsCalendarEvent,
} from "@/lib/calendarIntelligence";
import { useActiveCecoConfig } from "@/lib/cecoGodMode";
import { unpackShiftComandasRows } from "@/lib/closureNormalizer";
import { getSupabaseClient } from "@/lib/supabase";
import { getTodayInTimeZone, shiftISODate } from "@/lib/timezone";
import type { ProfileRow, UserProfile } from "@/types/ops";

const MONTH_NAMES_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const WEEKDAYS_SHORT = ["Lun", "Mar", "Mi\u00e9", "Jue", "Vie", "S\u00e1b", "Dom"];

interface AiMonthAudit {
  executive_summary: string;
  coverage_risks: string[];
  best_vacation_windows: string[];
  key_reminders: string[];
}

function sanitizeCategory(raw: unknown): CalendarCategory {
  if (
    raw === "vacaciones" ||
    raw === "cumpleanos" ||
    raw === "restaurante" ||
    raw === "operacion"
  ) {
    return raw;
  }
  return "restaurante";
}

function sanitizeImpact(raw: unknown): CalendarImpactLevel {
  if (raw === "alta_demanda" || raw === "critico" || raw === "normal") {
    return raw;
  }
  return "normal";
}

export function AdminCalendarPanel({
  adminProfile,
  profiles = [],
  canEdit,
  onNotify,
}: {
  adminProfile: UserProfile;
  profiles?: ProfileRow[];
  canEdit?: boolean;
  onNotify: (type: "info" | "error", message: string) => void;
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const { config: godConfig, activeCeco } = useActiveCecoConfig();
  const allowEdit = (canEdit ?? adminProfile.role === "admin") && adminProfile.role === "admin";
  const today = useMemo(() => getTodayInTimeZone(), []);

  const [selectedOutlet, setSelectedOutlet] = useState<string>(
    activeCeco?.id || "le-chique"
  );
  const [cursorYear, setCursorYear] = useState<number>(() =>
    Number(today.slice(0, 4))
  );
  const [cursorMonth, setCursorMonth] = useState<number>(
    () => Number(today.slice(5, 7)) - 1
  );
  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [categoryFilter, setCategoryFilter] = useState<
    "todas" | CalendarCategory
  >("todas");

  const [events, setEvents] = useState<OpsCalendarEvent[]>([]);
  const [fetchedStaffNames, setFetchedStaffNames] = useState<string[]>([]);
  const [pulseByDate, setPulseByDate] = useState<
    Record<string, DayOperationalPulse>
  >({});
  const [loading, setLoading] = useState(true);
  const [schemaMissing, setSchemaMissing] = useState(false);

  // Captura rapida IA (solo Admin)
  const [quickText, setQuickText] = useState("");
  const [parsingAi, setParsingAi] = useState(false);

  // Auditoria IA del mes (solo Admin)
  const [auditingAi, setAuditingAi] = useState(false);
  const [aiAudit, setAiAudit] = useState<AiMonthAudit | null>(null);

  // Modal crear / editar evento (solo Admin)
  const [showForm, setShowForm] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [formCategory, setFormCategory] =
    useState<CalendarCategory>("vacaciones");
  const [formTitle, setFormTitle] = useState("");
  const [formPerson, setFormPerson] = useState("");
  const [formArea, setFormArea] = useState<string>("Cocina Caliente");
  const [formStart, setFormStart] = useState(today);
  const [formEnd, setFormEnd] = useState(today);
  const [formRecurring, setFormRecurring] = useState(false);
  const [formImpact, setFormImpact] = useState<CalendarImpactLevel>("normal");
  const [formNotes, setFormNotes] = useState("");

  const effectiveOutlet = allowEdit
    ? selectedOutlet
    : activeCeco?.id || "le-chique";

  const grid = useMemo(
    () => buildMonthGrid(cursorYear, cursorMonth),
    [cursorMonth, cursorYear]
  );

  useEffect(() => {
    if (!allowEdit || profiles.length > 0) return;
    let active = true;
    void Promise.resolve().then(async () => {
      const { data } = await supabase
        .from("profiles")
        .select("nombre, role")
        .neq("role", "pendiente");
      if (!active || !data) return;
      const names = (data as Array<{ nombre?: string | null }>)
        .map((r) => (r.nombre || "").trim())
        .filter(Boolean);
      setFetchedStaffNames(
        [...new Set(names)].sort((a, b) => a.localeCompare(b, "es"))
      );
    });
    return () => {
      active = false;
    };
  }, [allowEdit, profiles.length, supabase]);

  const staffNames = useMemo(() => {
    if (profiles.length > 0) {
      const names = profiles
        .filter((p) => p.role !== "pendiente")
        .map((p) => (p.nombre || "").trim())
        .filter(Boolean);
      return [...new Set(names)].sort((a, b) => a.localeCompare(b, "es"));
    }
    return fetchedStaffNames;
  }, [fetchedStaffNames, profiles]);

  const loadMonthData = useCallback(async () => {
    try {
      const firstGridDate = grid.cells[0]?.date ?? grid.monthStart;
      const lastGridDate =
        grid.cells[grid.cells.length - 1]?.date ?? grid.monthEnd;

      const [calRes, shiftRes, evMenuRes, whRes] = await Promise.all([
        supabase
          .from("ops_calendar_events")
          .select("*")
          .eq("outlet_id", effectiveOutlet)
          .or(
            `recurring_yearly.eq.true,and(start_date.lte.${lastGridDate},end_date.gte.${firstGridDate})`
          )
          .order("start_date", { ascending: true }),
        supabase
          .from("shift_comandas")
          .select("id, fecha, service_date, pax, comandas")
          .gte("fecha", firstGridDate)
          .lte("fecha", lastGridDate)
          .limit(60),
        supabase
          .from("event_menus")
          .select("event_date, event_name, active")
          .eq("active", true)
          .gte("event_date", firstGridDate)
          .lte("event_date", lastGridDate),
        supabase
          .from("warehouse_orders")
          .select("id, delivery_date")
          .gte("delivery_date", firstGridDate)
          .lte("delivery_date", lastGridDate),
      ]);

      if (calRes.error) {
        if (
          calRes.error.code === "42P01" ||
          calRes.error.message.includes("ops_calendar_events")
        ) {
          setSchemaMissing(true);
          setEvents([]);
        } else {
          onNotify("error", calRes.error.message);
        }
      } else {
        setSchemaMissing(false);
        const rows = ((calRes.data as Array<Record<string, unknown>>) ?? []).map(
          (r): OpsCalendarEvent => ({
            id: String(r.id ?? ""),
            outlet_id: String(r.outlet_id ?? effectiveOutlet),
            category: sanitizeCategory(r.category),
            title: String(r.title ?? ""),
            person_name:
              typeof r.person_name === "string" && r.person_name.trim()
                ? r.person_name.trim()
                : null,
            area:
              typeof r.area === "string" && r.area.trim()
                ? r.area.trim()
                : null,
            start_date: String(r.start_date ?? "").slice(0, 10),
            end_date: String(r.end_date ?? r.start_date ?? "").slice(0, 10),
            recurring_yearly: Boolean(r.recurring_yearly),
            impact_level: sanitizeImpact(r.impact_level),
            notes:
              typeof r.notes === "string" && r.notes.trim()
                ? r.notes.trim()
                : null,
          })
        );
        setEvents(rows);
      }

      const nextPulse: Record<string, DayOperationalPulse> = {};
      const ensurePulse = (d: string): DayOperationalPulse => {
        if (!nextPulse[d]) {
          nextPulse[d] = {
            date: d,
            pax: 0,
            tables: 0,
            eventMenuName: null,
            warehouseDeliveries: 0,
          };
        }
        return nextPulse[d];
      };

      if (!shiftRes.error && shiftRes.data) {
        const unpacked = unpackShiftComandasRows(
          shiftRes.data as Array<Record<string, unknown>>
        );
        for (const c of unpacked) {
          const d = (c.fecha || c.service_date || "").slice(0, 10);
          if (!d) continue;
          const entry = ensurePulse(d);
          entry.pax += Number(c.pax) || 0;
          entry.tables += 1;
        }
      }

      if (!evMenuRes.error && evMenuRes.data) {
        for (const em of evMenuRes.data as Array<{
          event_date?: string;
          event_name?: string;
        }>) {
          const d = (em.event_date ?? "").slice(0, 10);
          if (!d) continue;
          ensurePulse(d).eventMenuName = em.event_name || "Men\u00fa Evento";
        }
      }

      if (!whRes.error && whRes.data) {
        for (const wo of whRes.data as Array<{ delivery_date?: string | null }>) {
          const d = (wo.delivery_date ?? "").slice(0, 10);
          if (!d) continue;
          ensurePulse(d).warehouseDeliveries += 1;
        }
      }

      setPulseByDate(nextPulse);
    } finally {
      setLoading(false);
    }
  }, [effectiveOutlet, grid, onNotify, supabase]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) return loadMonthData();
    });
    return () => {
      active = false;
    };
  }, [loadMonthData]);

  function shiftMonth(delta: number) {
    setLoading(true);
    const next = new Date(cursorYear, cursorMonth + delta, 1);
    setCursorYear(next.getFullYear());
    setCursorMonth(next.getMonth());
    setAiAudit(null);
    setSelectedDate(
      `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-01`
    );
  }

  function openNewEventForDate(targetDate: string, presetCat?: CalendarCategory) {
    if (!allowEdit) return;
    const cat = presetCat ?? "vacaciones";
    setEditingEventId(null);
    setFormCategory(cat);
    setFormStart(targetDate);
    setFormEnd(targetDate);
    setFormRecurring(cat === "cumpleanos");
    setFormTitle("");
    setFormPerson("");
    setFormArea("Cocina Caliente");
    setFormImpact(cat === "restaurante" ? "alta_demanda" : "normal");
    setFormNotes("");
    setShowForm(true);
  }

  function openEditEvent(ev: OpsCalendarEvent) {
    if (!allowEdit) return;
    setEditingEventId(ev.id);
    setFormCategory(ev.category);
    setFormTitle(ev.title);
    setFormPerson(ev.person_name || "");
    setFormArea(ev.area || "General");
    setFormStart(ev.start_date);
    setFormEnd(ev.end_date);
    setFormRecurring(ev.recurring_yearly);
    setFormImpact(ev.impact_level);
    setFormNotes(ev.notes || "");
    setShowForm(true);
  }

  const filteredEvents = useMemo(
    () =>
      categoryFilter === "todas"
        ? events
        : events.filter((e) => e.category === categoryFilter),
    [categoryFilter, events]
  );

  const inMonthDates = useMemo(
    () => grid.cells.filter((c) => c.inMonth).map((c) => c.date),
    [grid.cells]
  );

  const monthConflicts = useMemo(
    () => detectMonthConflicts(inMonthDates, events, pulseByDate),
    [events, inMonthDates, pulseByDate]
  );

  const upcomingRadar = useMemo(() => {
    const next7: Array<{ date: string; event: OpsCalendarEvent }> = [];
    for (let i = 0; i <= 7; i += 1) {
      const d = shiftISODate(today, i);
      for (const ev of events) {
        if (eventOccursOnDate(ev, d)) {
          next7.push({ date: d, event: ev });
        }
      }
    }
    return next7.slice(0, 8);
  }, [events, today]);

  const selectedDayEvents = useMemo(
    () => filteredEvents.filter((ev) => eventOccursOnDate(ev, selectedDate)),
    [filteredEvents, selectedDate]
  );

  const selectedDayPulse = pulseByDate[selectedDate];

  async function handleSaveManualEvent(e: FormEvent) {
    e.preventDefault();
    if (!allowEdit) return;

    const cleanTitle =
      formTitle.trim() ||
      (formCategory === "vacaciones" && formPerson.trim()
        ? `Vacaciones \u00b7 ${formPerson.trim()}`
        : formCategory === "cumpleanos" && formPerson.trim()
          ? `Cumplea\u00f1os \u00b7 ${formPerson.trim()}`
          : "");

    if (!cleanTitle) {
      onNotify("error", "Indica un t\u00edtulo o selecciona a la persona.");
      return;
    }

    const safeEnd = formEnd >= formStart ? formEnd : formStart;
    setSavingForm(true);
    try {
      const payload = {
        outlet_id: effectiveOutlet,
        category: formCategory,
        title: cleanTitle,
        person_name: formPerson.trim() || null,
        area: formArea || null,
        start_date: formStart,
        end_date: formCategory === "cumpleanos" ? formStart : safeEnd,
        recurring_yearly:
          formCategory === "cumpleanos" ? true : formRecurring,
        impact_level: formImpact,
        notes: formNotes.trim() || null,
        updated_at: new Date().toISOString(),
      };

      const { error } = editingEventId
        ? await supabase
            .from("ops_calendar_events")
            .update(payload)
            .eq("id", editingEventId)
        : await supabase
            .from("ops_calendar_events")
            .insert({ ...payload, created_by: adminProfile.id });

      if (error) {
        onNotify("error", error.message);
        return;
      }

      setShowForm(false);
      setEditingEventId(null);
      await loadMonthData();
      onNotify(
        "info",
        editingEventId
          ? `Evento "${cleanTitle}" actualizado.`
          : `Evento "${cleanTitle}" registrado en el calendario.`
      );
    } finally {
      setSavingForm(false);
    }
  }

  async function handleDeleteEvent(id: string) {
    if (!allowEdit) return;
    const { error } = await supabase
      .from("ops_calendar_events")
      .delete()
      .eq("id", id);
    if (error) {
      onNotify("error", error.message);
      return;
    }
    setEvents((prev) => prev.filter((e) => e.id !== id));
    onNotify("info", "Registro eliminado del calendario.");
  }

  async function handleQuickCaptureAi() {
    if (!allowEdit) return;
    const text = quickText.trim();
    if (!text) return;
    setParsingAi(true);
    try {
      const res = await fetch("/api/ai/calendar-intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "parse",
          text,
          referenceYear: cursorYear,
          staffNames,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        events?: Array<{
          category?: string;
          title?: string;
          person_name?: string;
          area?: string;
          start_date?: string;
          end_date?: string;
          recurring_yearly?: boolean;
          impact_level?: string;
          notes?: string;
        }>;
      };

      if (!res.ok) {
        onNotify("error", json.error || "No se pudo interpretar el texto con IA.");
        return;
      }

      const extracted = (json.events ?? []).filter(
        (item) =>
          item.title &&
          /^\d{4}-\d{2}-\d{2}$/.test(item.start_date ?? "")
      );
      if (extracted.length === 0) {
        onNotify(
          "error",
          "No se detectaron fechas v\u00e1lidas. Ejemplo: 'Vacaciones Priscila del 12 al 18 de enero Pasteler\u00eda'."
        );
        return;
      }

      const rowsToInsert = extracted.map((ev) => {
        const start = ev.start_date!.slice(0, 10);
        const rawEnd =
          ev.end_date && /^\d{4}-\d{2}-\d{2}$/.test(ev.end_date)
            ? ev.end_date.slice(0, 10)
            : start;
        const cat = sanitizeCategory(ev.category);
        return {
          outlet_id: effectiveOutlet,
          category: cat,
          title: ev.title!.trim(),
          person_name: ev.person_name?.trim() || null,
          area: ev.area?.trim() || "General",
          start_date: start,
          end_date: rawEnd >= start ? rawEnd : start,
          recurring_yearly:
            cat === "cumpleanos" ? true : Boolean(ev.recurring_yearly),
          impact_level: sanitizeImpact(ev.impact_level),
          notes: ev.notes?.trim() || null,
          created_by: adminProfile.id,
        };
      });

      const { error } = await supabase
        .from("ops_calendar_events")
        .insert(rowsToInsert);
      if (error) {
        onNotify("error", error.message);
        return;
      }

      setQuickText("");
      const firstDate = rowsToInsert[0].start_date;
      setCursorYear(Number(firstDate.slice(0, 4)));
      setCursorMonth(Number(firstDate.slice(5, 7)) - 1);
      setSelectedDate(firstDate);
      await loadMonthData();
      onNotify(
        "info",
        `IA registr\u00f3 ${rowsToInsert.length} evento(s) en el calendario.`
      );
    } finally {
      setParsingAi(false);
    }
  }

  async function handleRunMonthAuditAi() {
    if (!allowEdit) return;
    setAuditingAi(true);
    try {
      const monthLabel = `${MONTH_NAMES_ES[cursorMonth]} ${cursorYear}`;
      const res = await fetch("/api/ai/calendar-intelligence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "audit",
          monthLabel,
          eventsSummary: events.map((e) => ({
            category: e.category,
            title: e.title,
            person: e.person_name,
            area: e.area,
            start: e.start_date,
            end: e.end_date,
            impact: e.impact_level,
          })),
          pulseSummary: Object.values(pulseByDate),
          conflictsSummary: monthConflicts,
        }),
      });
      const json = (await res.json()) as AiMonthAudit & { error?: string };
      if (!res.ok || json.error) {
        onNotify("error", json.error || "No se pudo auditar el mes con IA.");
        return;
      }
      setAiAudit(json);
    } finally {
      setAuditingAi(false);
    }
  }

  return (
    <section className="mx-auto max-w-screen-2xl space-y-4">
      {schemaMissing && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <strong>Falta activar la tabla en Supabase:</strong> ejecuta el script SQL de{" "}
          <code className="font-mono font-bold">public.ops_calendar_events</code> en el SQL Editor de{" "}
          <code className="font-mono">lechique-ops</code> y recarga esta pesta&ntilde;a.
        </div>
      )}

      {/* Barra superior exclusiva de Admin: Captura IA + Auditoria + Nuevo */}
      {allowEdit ? (
        <div className="card-studio p-3.5 flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Centro de Consumo del calendario"
              value={selectedOutlet}
              onChange={(e) => {
                setLoading(true);
                setSelectedOutlet(e.target.value);
              }}
              className="h-9 rounded-lg border border-line bg-surface-2 px-2.5 font-mono text-xs font-semibold uppercase text-ink"
            >
              {godConfig.cecos.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && quickText.trim()) {
                  e.preventDefault();
                  void handleQuickCaptureAi();
                }
              }}
              placeholder={
                "Captura r\u00e1pida IA: ej. 'Vacaciones Priscila del 14 al 20 de enero Pasteler\u00eda y cumplea\u00f1os Fernando 18 marzo'"
              }
              className="h-9 flex-1 rounded-lg border border-line bg-surface-2/60 px-3 text-xs text-ink placeholder:text-muted focus:bg-white focus:border-ink focus:outline-none"
            />
            <button
              type="button"
              disabled={parsingAi || !quickText.trim()}
              onClick={() => void handleQuickCaptureAi()}
              className="transition-studio h-9 shrink-0 rounded-lg bg-ink text-white hover:bg-zinc-800 disabled:opacity-45 px-3.5 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {parsingAi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-accent-bright" />
              )}
              <span>Capturar con IA</span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={auditingAi}
              onClick={() => void handleRunMonthAuditAi()}
              className="transition-studio h-9 rounded-lg border border-line bg-white hover:bg-surface-2 px-3 text-xs font-semibold text-ink inline-flex items-center gap-1.5 cursor-pointer"
            >
              {auditingAi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-amber-600" />
              )}
              <span>Auditar Mes IA</span>
            </button>

            <button
              type="button"
              onClick={() => openNewEventForDate(selectedDate)}
              className="transition-studio h-9 rounded-lg bg-accent-bright hover:bg-[#BE123C] text-white px-3.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Nuevo</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="card-studio px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-ink-2 font-medium">
            Vacaciones de brigada, cumplea&ntilde;os y fechas importantes del restaurante.
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase text-muted">
            <Eye className="h-3 w-3" />
            <span>Solo lectura &middot; Cocina</span>
          </span>
        </div>
      )}

      {/* Resultado de Auditoria IA del Mes (exclusivo Admin) */}
      {allowEdit && aiAudit && (
        <div className="card-studio p-4 border-l-4 border-l-ink space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="label-mono font-bold text-ink flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-accent-bright" />
                <span>
                  Diagn&oacute;stico Operativo IA &middot;{" "}
                  {MONTH_NAMES_ES[cursorMonth]} {cursorYear}
                </span>
              </p>
              <p className="text-xs text-ink mt-1 font-medium">
                {aiAudit.executive_summary}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAiAudit(null)}
              className="p-1 text-muted hover:text-ink cursor-pointer"
              aria-label={"Cerrar diagn\u00f3stico"}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-line bg-surface-2/60 p-3 space-y-1.5">
              <p className="label-mono font-bold text-rose-800">
                Riesgos de Cobertura
              </p>
              <ul className="space-y-1 text-ink-2">
                {(aiAudit.coverage_risks ?? []).map((item, i) => (
                  <li key={i}>&bull; {item}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-line bg-surface-2/60 p-3 space-y-1.5">
              <p className="label-mono font-bold text-emerald-800">
                Mejores Ventanas para Descanso / Mant.
              </p>
              <ul className="space-y-1 text-ink-2">
                {(aiAudit.best_vacation_windows ?? []).map((item, i) => (
                  <li key={i}>&bull; {item}</li>
                ))}
              </ul>
            </div>

            <div className="rounded-xl border border-line bg-surface-2/60 p-3 space-y-1.5">
              <p className="label-mono font-bold text-amber-900">
                Recordatorios Clave
              </p>
              <ul className="space-y-1 text-ink-2">
                {(aiAudit.key_reminders ?? []).map((item, i) => (
                  <li key={i}>&bull; {item}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Semaforo preventivo de choques (exclusivo Admin) */}
      {allowEdit && monthConflicts.length > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 space-y-1.5">
          <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-rose-900 flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              {monthConflicts.length} alerta(s) de cruce operativo en{" "}
              {MONTH_NAMES_ES[cursorMonth]}
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {monthConflicts.slice(0, 4).map((al) => (
              <button
                key={al.id}
                type="button"
                onClick={() => setSelectedDate(al.date)}
                className="rounded-lg border border-rose-200 bg-white px-2.5 py-1 text-left text-[11px] text-rose-950 hover:border-rose-400 cursor-pointer"
              >
                <strong>{al.title}:</strong> {al.detail}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Layout principal: Cuadricula Mensual + Panel Lateral del Dia y Proximos 7 Dias */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
        <div className="card-studio overflow-hidden">
          <div className="border-b border-line px-3.5 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                className="h-8 w-8 rounded-lg border border-line bg-white hover:bg-surface-2 flex items-center justify-center cursor-pointer"
                aria-label="Mes anterior"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <h2 className="min-w-[140px] sm:min-w-[160px] text-center text-sm font-bold text-ink">
                {MONTH_NAMES_ES[cursorMonth]} {cursorYear}
              </h2>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                className="h-8 w-8 rounded-lg border border-line bg-white hover:bg-surface-2 flex items-center justify-center cursor-pointer"
                aria-label="Mes siguiente"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCursorYear(Number(today.slice(0, 4)));
                  setCursorMonth(Number(today.slice(5, 7)) - 1);
                  setSelectedDate(today);
                }}
                className="h-8 rounded-lg border border-line bg-surface-2 px-2.5 font-mono text-[10px] font-semibold uppercase text-ink hover:bg-white cursor-pointer"
              >
                Hoy
              </button>
            </div>

            <div className="no-scrollbar flex items-center gap-1 overflow-x-auto">
              {(
                [
                  { id: "todas", label: "Todo" },
                  { id: "vacaciones", label: "Vacaciones" },
                  { id: "cumpleanos", label: "Cumplea\u00f1os" },
                  { id: "restaurante", label: "Fechas Clave" },
                  { id: "operacion", label: "Operaci\u00f3n" },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCategoryFilter(f.id)}
                  className={`h-8 shrink-0 rounded-lg px-2.5 text-xs font-medium cursor-pointer ${
                    categoryFilter === f.id
                      ? "bg-ink text-white font-semibold"
                      : "text-ink-2 hover:bg-surface-2"
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-7 border-b border-line bg-surface-2">
            {WEEKDAYS_SHORT.map((wd) => (
              <div
                key={wd}
                className="py-2 text-center font-mono text-[10px] font-semibold uppercase tracking-wider text-muted"
              >
                {wd}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-line">
            {grid.cells.map((cell) => {
              const dayEvents = filteredEvents.filter((ev) =>
                eventOccursOnDate(ev, cell.date)
              );
              const pulse = pulseByDate[cell.date];
              const isToday = cell.date === today;
              const isSelected = cell.date === selectedDate;
              const hasConflict =
                allowEdit && monthConflicts.some((c) => c.date === cell.date);

              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => setSelectedDate(cell.date)}
                  onDoubleClick={
                    allowEdit ? () => openNewEventForDate(cell.date) : undefined
                  }
                  className={`min-h-[82px] sm:min-h-[104px] p-1.5 sm:p-2 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-amber-50/50 ring-2 ring-inset ring-ink"
                      : cell.inMonth
                        ? "bg-white hover:bg-surface-2/50"
                        : "bg-surface-2/35 text-muted"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span
                      className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 font-mono text-xs font-bold ${
                        isToday
                          ? "bg-accent-bright text-white"
                          : cell.inMonth
                            ? "text-ink"
                            : "text-muted"
                      }`}
                    >
                      {cell.dayNumber}
                    </span>

                    <div className="flex items-center gap-1">
                      {hasConflict && (
                        <span
                          title="Cruce operativo detectado"
                          className="h-2 w-2 rounded-full bg-accent-bright"
                        />
                      )}
                      {pulse && pulse.pax > 0 && (
                        <span className="hidden sm:inline-block rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-ink-2">
                          {pulse.pax}p
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-1 space-y-1 w-full overflow-hidden">
                    {pulse?.eventMenuName && (
                      <div className="truncate rounded border border-purple-200 bg-purple-50 px-1 sm:px-1.5 py-0.5 font-mono text-[9px] font-semibold text-purple-900">
                        {"\u2728"} {pulse.eventMenuName}
                      </div>
                    )}

                    {dayEvents.slice(0, 3).map((ev) => (
                      <div
                        key={ev.id}
                        className={`truncate rounded border px-1 sm:px-1.5 py-0.5 text-[9px] sm:text-[10px] font-semibold ${
                          CATEGORY_META[ev.category].badgeClass
                        }`}
                      >
                        {ev.category === "cumpleanos"
                          ? "\ud83c\udf82 "
                          : ev.category === "vacaciones"
                            ? "\ud83c\udfdd "
                            : ""}
                        {ev.person_name || ev.title}
                      </div>
                    ))}

                    {dayEvents.length > 3 && (
                      <p className="font-mono text-[9px] text-muted pl-1">
                        +{dayEvents.length - 3} m&aacute;s
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Panel derecho: Detalle del Dia Seleccionado + Radar 7 dias */}
        <div className="space-y-4">
          <div className="card-studio p-4 space-y-3.5">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <p className="label-mono text-muted">D&iacute;a seleccionado</p>
                <h3 className="font-mono text-sm font-bold text-ink mt-0.5">
                  {selectedDate}
                </h3>
              </div>

              {allowEdit && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      openNewEventForDate(selectedDate, "vacaciones")
                    }
                    title="Registrar vacaciones"
                    className="h-8 rounded-lg border border-line bg-surface-2 hover:bg-white px-2.5 text-[11px] font-semibold text-ink inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Palmtree className="h-3.5 w-3.5 text-sky-700" />
                    <span>Vacaciones</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openNewEventForDate(selectedDate, "cumpleanos")
                    }
                    title={"Registrar cumplea\u00f1os"}
                    className="h-8 rounded-lg border border-line bg-surface-2 hover:bg-white px-2.5 text-[11px] font-semibold text-ink inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Cake className="h-3.5 w-3.5 text-amber-600" />
                    <span>Cumple</span>
                  </button>
                </div>
              )}
            </div>

            {selectedDayPulse &&
              (selectedDayPulse.pax > 0 ||
                selectedDayPulse.eventMenuName ||
                selectedDayPulse.warehouseDeliveries > 0) && (
                <div className="rounded-xl border border-line bg-surface-2/60 p-3 space-y-1 text-xs">
                  <p className="label-mono text-muted">
                    Pulso Operativo Autom&aacute;tico
                  </p>
                  {selectedDayPulse.pax > 0 && (
                    <p className="font-semibold text-ink">
                      &bull; {selectedDayPulse.pax} PAX confirmados (
                      {selectedDayPulse.tables} mesas)
                    </p>
                  )}
                  {selectedDayPulse.eventMenuName && (
                    <p className="font-semibold text-purple-900">
                      &bull; Men&uacute; Evento: {selectedDayPulse.eventMenuName}
                    </p>
                  )}
                  {selectedDayPulse.warehouseDeliveries > 0 && (
                    <p className="text-ink-2">
                      &bull; {selectedDayPulse.warehouseDeliveries} entrega(s) SAP
                      programada(s)
                    </p>
                  )}
                </div>
              )}

            {loading ? (
              <p className="text-xs text-muted py-4 text-center">
                Cargando calendario...
              </p>
            ) : selectedDayEvents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line p-5 text-center space-y-2">
                <CalendarDays className="h-5 w-5 text-muted mx-auto" />
                <p className="text-xs text-muted">
                  Sin vacaciones, cumplea&ntilde;os ni eventos registrados en esta fecha.
                </p>
                {allowEdit && (
                  <button
                    type="button"
                    onClick={() =>
                      openNewEventForDate(selectedDate, "restaurante")
                    }
                    className="h-8 rounded-lg border border-line bg-white px-3 text-xs font-semibold text-ink hover:bg-surface-2 cursor-pointer"
                  >
                    + Agregar fecha importante
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {selectedDayEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-xl border border-line bg-white p-3 flex items-start justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[9px] font-bold uppercase ${
                            CATEGORY_META[ev.category].badgeClass
                          }`}
                        >
                          {CATEGORY_META[ev.category].label}
                        </span>
                        {ev.area && (
                          <span className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] text-ink-2">
                            {ev.area}
                          </span>
                        )}
                        {ev.impact_level !== "normal" && (
                          <span className="rounded-md bg-rose-100 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-rose-900">
                            {ev.impact_level === "critico"
                              ? "Cr\u00edtico"
                              : "Alta demanda"}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-ink">{ev.title}</p>
                      {ev.start_date !== ev.end_date && (
                        <p className="font-mono text-[10px] text-muted">
                          Del {ev.start_date} al {ev.end_date}
                        </p>
                      )}
                      {ev.notes && (
                        <p className="text-[11px] text-ink-2">{ev.notes}</p>
                      )}
                    </div>

                    {allowEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditEvent(ev)}
                          className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-surface-2 cursor-pointer"
                          title="Editar"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteEvent(ev.id)}
                          className="p-1.5 rounded-lg text-muted hover:text-rose-700 hover:bg-rose-50 cursor-pointer"
                          title="Eliminar"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card-studio p-4 space-y-2.5">
            <p className="label-mono font-bold text-ink">
              Radar Pr&oacute;ximos 7 D&iacute;as
            </p>
            {upcomingRadar.length === 0 ? (
              <p className="text-xs text-muted">
                Sin eventos pr&oacute;ximos en los siguientes 7 d&iacute;as.
              </p>
            ) : (
              <div className="space-y-1.5">
                {upcomingRadar.map(({ date, event }, idx) => (
                  <button
                    key={`${event.id}-${date}-${idx}`}
                    type="button"
                    onClick={() => setSelectedDate(date)}
                    className="w-full rounded-lg border border-line bg-surface-2/50 hover:bg-white px-2.5 py-2 text-left flex items-center justify-between gap-2 text-xs cursor-pointer"
                  >
                    <span className="truncate font-medium text-ink">
                      {event.category === "cumpleanos"
                        ? "\ud83c\udf82 "
                        : event.category === "vacaciones"
                          ? "\ud83c\udfdd "
                          : ""}
                      {event.person_name || event.title}
                    </span>
                    <span className="font-mono text-[10px] text-muted shrink-0">
                      {date.slice(5)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal limpio de alta y edicion (exclusivo Admin) */}
      {allowEdit && showForm && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-sm font-bold text-ink">
                {editingEventId
                  ? "Editar Evento del Calendario"
                  : "Registrar en Calendario"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setEditingEventId(null);
                }}
                className="p-1 text-muted hover:text-ink cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveManualEvent(e)}
              className="space-y-3"
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    { id: "vacaciones", label: "Vacaciones", icon: Palmtree },
                    { id: "cumpleanos", label: "Cumplea\u00f1os", icon: Cake },
                    { id: "restaurante", label: "Fecha Clave", icon: Star },
                    { id: "operacion", label: "Operaci\u00f3n", icon: Wrench },
                  ] as const
                ).map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setFormCategory(id);
                      if (id === "cumpleanos") setFormRecurring(true);
                    }}
                    className={`h-9 rounded-lg border px-2 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                      formCategory === id
                        ? "border-ink bg-ink text-white"
                        : "border-line bg-surface-2 text-ink-2"
                    }`}
                  >
                    <Icon className="h-3 w-3 shrink-0" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>

              {(formCategory === "vacaciones" ||
                formCategory === "cumpleanos") && (
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block label-mono">Integrante</label>
                    <input
                      type="text"
                      list="admin-calendar-staff"
                      value={formPerson}
                      onChange={(e) => setFormPerson(e.target.value)}
                      placeholder="Nombre o elige..."
                      className="h-9 w-full rounded-lg border border-line bg-white px-2.5 text-xs text-ink"
                    />
                    <datalist id="admin-calendar-staff">
                      {staffNames.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </div>

                  <div className="space-y-1">
                    <label className="block label-mono">
                      Partida / &Aacute;rea
                    </label>
                    <select
                      value={formArea}
                      onChange={(e) => setFormArea(e.target.value)}
                      className="h-9 w-full rounded-lg border border-line bg-white px-2 text-xs text-ink"
                    >
                      {CALENDAR_AREAS.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="block label-mono">
                  T&iacute;tulo / Concepto
                </label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder={
                    formCategory === "vacaciones" ||
                    formCategory === "cumpleanos"
                      ? "Opcional si ya elegiste integrante"
                      : "Ej. Cena 4 Manos / Inspecci\u00f3n Michelin"
                  }
                  className="h-9 w-full rounded-lg border border-line bg-white px-3 text-xs text-ink"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block label-mono">Fecha inicio</label>
                  <input
                    type="date"
                    required
                    value={formStart}
                    onChange={(e) => {
                      setFormStart(e.target.value);
                      if (formEnd < e.target.value) setFormEnd(e.target.value);
                    }}
                    className="h-9 w-full rounded-lg border border-line bg-white px-2.5 font-mono text-xs text-ink"
                  />
                </div>

                {formCategory !== "cumpleanos" && (
                  <div className="space-y-1">
                    <label className="block label-mono">Fecha fin</label>
                    <input
                      type="date"
                      required
                      min={formStart}
                      value={formEnd}
                      onChange={(e) => setFormEnd(e.target.value)}
                      className="h-9 w-full rounded-lg border border-line bg-white px-2.5 font-mono text-xs text-ink"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 items-center">
                <div className="space-y-1">
                  <label className="block label-mono">Impacto Operativo</label>
                  <select
                    value={formImpact}
                    onChange={(e) =>
                      setFormImpact(sanitizeImpact(e.target.value))
                    }
                    className="h-9 w-full rounded-lg border border-line bg-white px-2.5 text-xs text-ink"
                  >
                    <option value="normal">Normal</option>
                    <option value="alta_demanda">Alta demanda</option>
                    <option value="critico">Cr&iacute;tico / VIP</option>
                  </select>
                </div>

                <label className="mt-4 flex items-center gap-2 text-xs text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      formCategory === "cumpleanos" ? true : formRecurring
                    }
                    disabled={formCategory === "cumpleanos"}
                    onChange={(e) => setFormRecurring(e.target.checked)}
                    className="h-4 w-4 accent-[#141416]"
                  />
                  <span>Repetir cada a&ntilde;o</span>
                </label>
              </div>

              <div className="space-y-1">
                <label className="block label-mono">Notas internas</label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder={"Detalles de cobertura, relevo o log\u00edstica..."}
                  className="w-full rounded-lg border border-line bg-white p-2.5 text-xs text-ink"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingEventId(null);
                  }}
                  className="h-9 rounded-lg border border-line px-3.5 text-xs font-medium text-ink-2 hover:text-ink cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="h-9 rounded-lg bg-ink text-white px-4 text-xs font-semibold hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
                >
                  {savingForm
                    ? "Guardando..."
                    : editingEventId
                      ? "Guardar Cambios"
                      : "Guardar en Calendario"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}