import type { ShiftComanda } from "@/types/ops";
import type { TableTimer } from "@/components/ops/table-timers";

export interface TableTimingRow {
  reservation_id: string;
  huesped: string;
  mesa: string;
  pax: number;
  started_at: string | null;
  finished_at: string | null;
  total_minutes: number | null;
  dessert_timings: DessertTimingRow[];
  segments?: TimingSegments;
}

export interface TimingSegments {
  mezcal_to_mandarina_seconds: number | null;
  mandarina_to_postres_seconds: number | null;
  postres_to_bombones_seconds: number | null;
}

export interface DessertTimingRow {
  dish_id: string;
  dish_name: string;
  working_at: string;
  served_at: string | null;
  elapsed_seconds: number;
  is_working: boolean;
}

export interface TableTimingsSummary {
  rows: TableTimingRow[];
  average_minutes: number | null;
  fastest: TableTimingRow | null;
  longest: TableTimingRow | null;
  segment_averages: TimingSegments;
}

export function averageTimingSegments(rows: TableTimingRow[]): TimingSegments {
  const average = (key: keyof TimingSegments) => {
    const values = rows.flatMap((row) => {
      const value = row.segments?.[key];
      return typeof value === "number" && Number.isFinite(value) && value >= 0 ? [value] : [];
    });
    return values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null;
  };
  return {
    mezcal_to_mandarina_seconds: average("mezcal_to_mandarina_seconds"),
    mandarina_to_postres_seconds: average("mandarina_to_postres_seconds"),
    postres_to_bombones_seconds: average("postres_to_bombones_seconds"),
  };
}

function difference(start: unknown, end: unknown): number | null {
  return typeof start === "number" && Number.isFinite(start) && start >= 0
    && typeof end === "number" && Number.isFinite(end) && end >= start
    ? Math.floor(end - start) : null;
}

export function readTableTimingsSummary(value: unknown): TableTimingsSummary | null {
  if (!value || typeof value !== "object") return null;
  const summary = value as Partial<TableTimingsSummary>;
  if (!Array.isArray(summary.rows) || !summary.rows.every((row) =>
    row && typeof row === "object" && typeof row.reservation_id === "string" &&
    typeof row.huesped === "string" && typeof row.mesa === "string" &&
    typeof row.pax === "number" &&
    (row.started_at === null || typeof row.started_at === "string") &&
    (row.finished_at === null || typeof row.finished_at === "string") &&
    (row.total_minutes === null || (typeof row.total_minutes === "number" && Number.isFinite(row.total_minutes) && row.total_minutes >= 0)) &&
    (row.dessert_timings === undefined || (Array.isArray(row.dessert_timings) && row.dessert_timings.every((dessert) =>
      dessert && typeof dessert === "object" && typeof dessert.dish_id === "string" &&
      typeof dessert.dish_name === "string" && typeof dessert.working_at === "string" &&
      (dessert.served_at === null || typeof dessert.served_at === "string") &&
      typeof dessert.elapsed_seconds === "number" && Number.isFinite(dessert.elapsed_seconds) &&
      typeof dessert.is_working === "boolean"
    )))
  )) return null;
  const rows = summary.rows.map((row) => ({
    ...row,
    dessert_timings: Array.isArray(row.dessert_timings) ? row.dessert_timings : [],
  }));
  const completed = rows.filter((row) => row.total_minutes !== null)
    .sort((a, b) => (a.total_minutes ?? 0) - (b.total_minutes ?? 0));
  return {
    rows,
    average_minutes: completed.length
      ? Math.round(completed.reduce((sum, row) => sum + (row.total_minutes ?? 0), 0) / completed.length)
      : null,
    fastest: completed[0] ?? null,
    longest: completed[completed.length - 1] ?? null,
    segment_averages: averageTimingSegments(rows),
  };
}

export function summarizeTableTimings(
  comandas: ShiftComanda[],
  timers: Record<string, TableTimer>
): TableTimingsSummary {
  const rows = comandas.map((comanda): TableTimingRow => {
    const timer = timers[comanda.id];
    const now = Date.now();
    const dessertTimings = (comanda.dessert_board?.dishes ?? []).flatMap((dish) => {
      const stamp = timer?.dessert_timestamps?.[dish.id];
      if (!stamp?.working_at) return [];
      const workingAt = Date.parse(stamp.working_at);
      const servedAt = stamp.served_at ? Date.parse(stamp.served_at) : NaN;
      if (!Number.isFinite(workingAt)) return [];
      const isWorking = dish.estado === "en_preparacion" && !Number.isFinite(servedAt);
      const end = Number.isFinite(servedAt) ? servedAt : isWorking ? now : NaN;
      if (!Number.isFinite(end)) return [];
      return [{
        dish_id: dish.id,
        dish_name: dish.nombre,
        working_at: stamp.working_at!,
        served_at: Number.isFinite(servedAt) ? stamp.served_at! : null,
        elapsed_seconds: Math.max(0, Math.floor((end - workingAt) / 1000)),
        is_working: isWorking,
      }];
    });
    const minutes = timer?.status === "FINALIZADA" && typeof timer.total_minutes === "number"
      && Number.isFinite(timer.total_minutes) && timer.total_minutes >= 0
      ? timer.total_minutes : null;
    return {
      reservation_id: comanda.id,
      huesped: comanda.huesped,
      mesa: comanda.mesa,
      pax: comanda.pax,
      started_at: timer?.started_at ?? null,
      finished_at: timer?.finished_at ?? null,
      total_minutes: minutes,
      dessert_timings: dessertTimings,
      segments: {
        mezcal_to_mandarina_seconds: difference(timer?.mezcal_elapsed_seconds, timer?.mandarina_elapsed_seconds),
        mandarina_to_postres_seconds: difference(timer?.mandarina_elapsed_seconds, timer?.postres_elapsed_seconds),
        postres_to_bombones_seconds: difference(timer?.postres_elapsed_seconds,
          timer?.status === "FINALIZADA" ? timer.elapsed_seconds : null),
      },
    };
  });
  const completed = rows.filter((row): row is TableTimingRow & { total_minutes: number } =>
    row.total_minutes !== null
  ).sort((a, b) => a.total_minutes - b.total_minutes);
  return {
    rows,
    average_minutes: completed.length
      ? Math.round(completed.reduce((sum, row) => sum + row.total_minutes, 0) / completed.length)
      : null,
    fastest: completed[0] ?? null,
    longest: completed[completed.length - 1] ?? null,
    segment_averages: averageTimingSegments(rows),
  };
}

export function formatTableDuration(minutes: number | null): string {
  return minutes === null ? "—" : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function formatTableTime(timestamp: string | null): string {
  if (!timestamp) return "—";
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("es-MX", {
    timeZone: "America/Cancun", hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(date);
}
