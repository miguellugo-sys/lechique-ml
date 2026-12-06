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
}

export interface TableTimingsSummary {
  rows: TableTimingRow[];
  average_minutes: number | null;
  fastest: TableTimingRow | null;
  longest: TableTimingRow | null;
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
    (row.total_minutes === null || (typeof row.total_minutes === "number" && Number.isFinite(row.total_minutes) && row.total_minutes >= 0))
  )) return null;
  const completed = summary.rows.filter((row) => row.total_minutes !== null)
    .sort((a, b) => (a.total_minutes ?? 0) - (b.total_minutes ?? 0));
  return {
    rows: summary.rows,
    average_minutes: completed.length
      ? Math.round(completed.reduce((sum, row) => sum + (row.total_minutes ?? 0), 0) / completed.length)
      : null,
    fastest: completed[0] ?? null,
    longest: completed[completed.length - 1] ?? null,
  };
}

export function summarizeTableTimings(
  comandas: ShiftComanda[],
  timers: Record<string, TableTimer>
): TableTimingsSummary {
  const rows = comandas.map((comanda): TableTimingRow => {
    const timer = timers[comanda.id];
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
