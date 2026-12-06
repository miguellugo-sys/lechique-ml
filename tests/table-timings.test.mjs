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
