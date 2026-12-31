export type CalendarCategory =
  | "vacaciones"
  | "cumpleanos"
  | "restaurante"
  | "operacion";

export type CalendarImpactLevel = "normal" | "alta_demanda" | "critico";

export interface OpsCalendarEvent {
  id: string;
  outlet_id: string;
  category: CalendarCategory;
  title: string;
  person_name: string | null;
  area: string | null;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  recurring_yearly: boolean;
  impact_level: CalendarImpactLevel;
  notes: string | null;
  created_at?: string;
}

export interface DayOperationalPulse {
  date: string;
  pax: number;
  tables: number;
  eventMenuName: string | null;
  warehouseDeliveries: number;
}

export interface CalendarConflictAlert {
  id: string;
  date: string;
  severity: "critico" | "aviso";
  title: string;
  detail: string;
}

export const CALENDAR_AREAS = [
  "Cocina Caliente",
  "Cuarto Fr\u00edo",
  "Pasteler\u00eda",
  "Sala / Servicio",
  "Hostess",
  "Sommelier / Barra",
  "Gerencia",
  "General",
] as const;

export const CATEGORY_META: Record<
  CalendarCategory,
  { label: string; badgeClass: string; dotClass: string }
> = {
  vacaciones: {
    label: "Vacaciones",
    badgeClass: "border-sky-200 bg-sky-50 text-sky-900",
    dotClass: "bg-sky-600",
  },
  cumpleanos: {
    label: "Cumplea\u00f1os",
    badgeClass: "border-amber-200 bg-amber-50 text-amber-900",
    dotClass: "bg-amber-500",
  },
  restaurante: {
    label: "Fecha Clave",
    badgeClass: "border-rose-200 bg-rose-50 text-rose-900",
    dotClass: "bg-[#C41E3A]",
  },
  operacion: {
    label: "Operaci\u00f3n / Mant.",
    badgeClass: "border-zinc-300 bg-zinc-100 text-zinc-800",
    dotClass: "bg-zinc-700",
  },
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function buildMonthGrid(year: number, monthIndex0: number): {
  monthStart: string;
  monthEnd: string;
  cells: Array<{ date: string; dayNumber: number; inMonth: boolean }>;
} {
  const firstDay = new Date(year, monthIndex0, 1);
  const lastDay = new Date(year, monthIndex0 + 1, 0);
  const daysInMonth = lastDay.getDate();

  // Lunes = 0 ... Domingo = 6
  const startWeekday = (firstDay.getDay() + 6) % 7;
  const cells: Array<{ date: string; dayNumber: number; inMonth: boolean }> = [];

  for (let i = startWeekday - 1; i >= 0; i -= 1) {
    const d = new Date(year, monthIndex0, -i);
    cells.push({
      date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
      dayNumber: d.getDate(),
      inMonth: false,
    });
  }

  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      date: `${year}-${pad2(monthIndex0 + 1)}-${pad2(day)}`,
      dayNumber: day,
      inMonth: true,
    });
  }

  while (cells.length % 7 !== 0) {
    const extraIdx = cells.length - (startWeekday + daysInMonth) + 1;
    const d = new Date(year, monthIndex0 + 1, extraIdx);
    cells.push({
      date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
      dayNumber: d.getDate(),
      inMonth: false,
    });
  }

  return {
    monthStart: `${year}-${pad2(monthIndex0 + 1)}-01`,
    monthEnd: `${year}-${pad2(monthIndex0 + 1)}-${pad2(daysInMonth)}`,
    cells,
  };
}

/**
 * Determina si un evento cae en una fecha YYYY-MM-DD (respetando recurrencia anual en cumpleanos/aniversarios).
 */
export function eventOccursOnDate(ev: OpsCalendarEvent, isoDate: string): boolean {
  if (!ev.recurring_yearly) {
    return isoDate >= ev.start_date && isoDate <= ev.end_date;
  }
  const targetMmDd = isoDate.slice(5, 10);
  const startMmDd = ev.start_date.slice(5, 10);
  const endMmDd = ev.end_date.slice(5, 10);
  if (startMmDd <= endMmDd) {
    return targetMmDd >= startMmDd && targetMmDd <= endMmDd;
  }
  return targetMmDd >= startMmDd || targetMmDd <= endMmDd;
}

/**
 * Detecta choques entre vacaciones, empalmes de la misma partida y dias de alta demanda / eventos.
 */
export function detectMonthConflicts(
  monthDates: string[],
  events: OpsCalendarEvent[],
  pulseByDate: Record<string, DayOperationalPulse>
): CalendarConflictAlert[] {
  const alerts: CalendarConflictAlert[] = [];

  for (const date of monthDates) {
    const dayEvents = events.filter((ev) => eventOccursOnDate(ev, date));
    const vacations = dayEvents.filter((ev) => ev.category === "vacaciones");
    if (vacations.length === 0) continue;

    const pulse = pulseByDate[date];
    const criticalRestEvent = dayEvents.find(
      (ev) =>
        ev.category === "restaurante" &&
        (ev.impact_level === "critico" || ev.impact_level === "alta_demanda")
    );

    // 1. Empalme de 2+ personas de la misma area/partida de vacaciones
    const byArea = new Map<string, string[]>();
    for (const v of vacations) {
      const areaKey = (v.area || "General").trim();
      const list = byArea.get(areaKey) ?? [];
      list.push(v.person_name || v.title);
      byArea.set(areaKey, list);
    }

    for (const [area, people] of byArea.entries()) {
      if (area !== "General" && people.length >= 2) {
        alerts.push({
          id: `overlap-${date}-${area}`,
          date,
          severity: "critico",
          title: `Empalme en ${area} (${date})`,
          detail: `${people.join(" y ")} coinciden de vacaciones en la misma partida.`,
        });
      }
    }

    // 2. Choque de vacaciones contra Menu de Evento, PAX altos o Fecha Critica
    if (criticalRestEvent || pulse?.eventMenuName || (pulse?.pax ?? 0) >= 32) {
      const names = vacations.map((v) => v.person_name || v.title).join(", ");
      const reason = criticalRestEvent
        ? criticalRestEvent.title
        : pulse?.eventMenuName
          ? `Evento: ${pulse.eventMenuName}`
          : `${pulse?.pax} PAX confirmados`;

      alerts.push({
        id: `demand-${date}`,
        date,
        severity: criticalRestEvent?.impact_level === "critico" ? "critico" : "aviso",
        title: `Vacaciones en d\u00eda clave (${date})`,
        detail: `${names} fuera durante "${reason}".`,
      });
    }
  }

  return alerts;
}