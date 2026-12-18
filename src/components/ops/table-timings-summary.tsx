"use client";

import { formatElapsed } from "@/lib/elapsedIndicators";
import { formatTableDuration, formatTableTime, type TableTimingsSummary } from "@/lib/tableTimings";
import { getSingleSurname } from "@/lib/printTickets";

export function TableTimingsSummaryView({ summary, showDetails = true }: { summary: TableTimingsSummary; showDetails?: boolean }) {
  return <section className="space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-4">
    <h2 className="font-bold">Tiempos de Experiencia por Mesa</h2>
    <div className="grid gap-2 text-sm sm:grid-cols-3">
      <p>Promedio: <strong>{formatTableDuration(summary.average_minutes)}</strong></p>
      {showDetails && <p>Más rápida: <strong>{summary.fastest ? `${summary.fastest.mesa} · ${formatTableDuration(summary.fastest.total_minutes)}` : "—"}</strong></p>}
      {showDetails && <p>Más larga: <strong>{summary.longest ? `${summary.longest.mesa} · ${formatTableDuration(summary.longest.total_minutes)}` : "—"}</strong></p>}
    </div>
    {showDetails && <div className="grid gap-2 text-sm sm:grid-cols-3">
      <p>Mezcal &rarr; Entrantes: <strong>{summary.segment_averages.mezcal_to_mandarina_seconds === null ? "—" : formatElapsed(summary.segment_averages.mezcal_to_mandarina_seconds)}</strong></p>
      <p>Entrantes &rarr; Postres: <strong>{summary.segment_averages.mandarina_to_postres_seconds === null ? "—" : formatElapsed(summary.segment_averages.mandarina_to_postres_seconds)}</strong></p>
      <p>Postres → Bombones &amp; Ocultos: <strong>{summary.segment_averages.postres_to_bombones_seconds === null ? "—" : formatElapsed(summary.segment_averages.postres_to_bombones_seconds)}</strong></p>
    </div>}
    {summary.rows.length === 0 && <p className="text-sm text-[#71717A]">Sin mesas registradas.</p>}
    <div className="grid gap-2 md:grid-cols-2">
      {summary.rows.map((row) => <div key={row.reservation_id} className="rounded-xl border border-[#E7E5DE] p-3 text-sm">
        <p className="font-semibold">{getSingleSurname(row.huesped) || row.huesped} · Mesa {row.mesa} · {row.pax} PAX</p>
        <p>{showDetails && <>Inicio {formatTableTime(row.started_at)} · Fin {formatTableTime(row.finished_at)} · </>}{formatTableDuration(row.total_minutes)}</p>
        {showDetails && row.dessert_timings.length > 0 && <ul className="mt-1 space-y-0.5 border-t border-[#E7E5DE] pt-1 text-xs text-[#52525B]">
          {row.dessert_timings.map((dessert) => <li key={dessert.dish_id}>
            {dessert.dish_name}: {formatElapsed(dessert.elapsed_seconds)}{dessert.is_working ? " · En preparación" : ""}
          </li>)}
        </ul>}
      </div>)}
    </div>
  </section>;
}
