import assert from "node:assert/strict";
import test from "node:test";
import { summarizeTableTimings, formatTableDuration, formatTableTime } from "../src/lib/tableTimings.ts";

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
    dessert_board: { dishes: [{ id: "dish-a", nombre: "Petit fours", estado: "en_preparacion" }] },
  }], {
    "dessert-table": {
      status: "EN_CURSO",
      dessert_timestamps: { "dish-a": { working_at: workingAt } },
    },
  });
  assert.equal(result.rows[0].dessert_timings[0].dish_name, "Petit fours");
  assert.equal(result.rows[0].dessert_timings[0].is_working, true);
  assert.ok(result.rows[0].dessert_timings[0].elapsed_seconds >= 125);
});
