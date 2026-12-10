import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTableTimings, readTableTimingsSummary, averageTimingSegments, formatTableDuration, formatTableTime } from "../src/lib/tableTimings.ts";

test("averages only completed tables and preserves missing and running tables", () => {
  const rows = [
    { id: "a", huesped: "A", mesa: "1", pax: 2 },
    { id: "b", huesped: "B", mesa: "2", pax: 3 },
    { id: "c", huesped: "C", mesa: "3", pax: 1 },
  ];
  const result = summarizeTableTimings(rows, {
    a: { status: "FINALIZADA", total_minutes: 120 },
    b: { status: "FINALIZADA", total_minutes: 160 },
    c: { status: "EN_CURSO", elapsed_seconds: 900 },
  });
  assert.equal(result.average_minutes, 140);
  assert.equal(result.fastest.mesa, "1");
  assert.equal(result.longest.mesa, "2");
  assert.equal(result.rows[2].total_minutes, null);
  assert.equal(formatTableDuration(result.average_minutes), "2h 20m");
});

test("formats service timestamps in Cancun and handles no completed tables", () => {
  assert.equal(formatTableTime("2026-12-06T05:30:00Z"), "00:30");
  assert.equal(summarizeTableTimings([], {}).average_minutes, null);
});

test("includes per-dessert work duration in table timing snapshots", () => {
  const workingAt = new Date(Date.now() - 125_000).toISOString();
  const result = summarizeTableTimings([{
    id: "dessert-table", huesped: "Guest", mesa: "4", pax: 2,
    dessert_board: { dishes: [{ id: "dish-a", nombre: "Bombones & Ocultos", estado: "en_preparacion" }] },
  }], {
    "dessert-table": {
      status: "EN_CURSO",
      dessert_timestamps: { "dish-a": { working_at: workingAt } },
    },
  });
  assert.equal(result.rows[0].dessert_timings[0].dish_name, "Bombones & Ocultos");
  assert.equal(result.rows[0].dessert_timings[0].is_working, true);
  assert.ok(result.rows[0].dessert_timings[0].elapsed_seconds >= 125);
});

test("averages only valid recorded segments using elapsed time, excluding pauses", () => {
  const rows = [
    { id: "a", huesped: "A", mesa: "1", pax: 2 },
    { id: "b", huesped: "B", mesa: "2", pax: 2 },
    { id: "c", huesped: "C", mesa: "3", pax: 2 },
  ];
  const result = summarizeTableTimings(rows, {
    a: { status: "FINALIZADA", total_minutes: 3, elapsed_seconds: 210, mezcal_elapsed_seconds: 0, mandarina_elapsed_seconds: 60, postres_elapsed_seconds: 120 },
    b: { status: "FINALIZADA", total_minutes: 4, elapsed_seconds: 260, mezcal_elapsed_seconds: 0, mandarina_elapsed_seconds: 100, postres_elapsed_seconds: 160 },
    c: { status: "EN_CURSO", mezcal_elapsed_seconds: 0, mandarina_elapsed_seconds: 60, postres_elapsed_seconds: 40 },
  });
  assert.deepEqual(result.segment_averages, {
    mezcal_to_mandarina_seconds: 73,
    mandarina_to_postres_seconds: 60,
    postres_to_bombones_seconds: 95,
  });
  assert.equal(result.rows[2].segments.mandarina_to_postres_seconds, null);
  assert.equal(result.rows[2].segments.postres_to_bombones_seconds, null);
  assert.deepEqual(readTableTimingsSummary(result).segment_averages, result.segment_averages);
});

test("older snapshots and invalid segment values do not create invented averages", () => {
  const old = { rows: [{ reservation_id: "x", huesped: "X", mesa: "1", pax: 1, started_at: null, finished_at: null, total_minutes: null }] };
  assert.deepEqual(readTableTimingsSummary(old).segment_averages, averageTimingSegments([]));
  assert.equal(averageTimingSegments([{ segments: { mezcal_to_mandarina_seconds: -1 } }]).mezcal_to_mandarina_seconds, null);
});
