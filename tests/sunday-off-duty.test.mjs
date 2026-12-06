import assert from "node:assert/strict";
import test from "node:test";
import { isSundayInCancun, pickDifferent, SUNDAY_FORTUNES, SUNDAY_MISSIONS } from "../src/lib/sundayOffDuty.ts";

test("uses the selected Cancun calendar date, independently of device timezone", () => {
  assert.equal(isSundayInCancun("2026-12-06"), true);
  assert.equal(isSundayInCancun("2026-12-05"), false);
  assert.equal(isSundayInCancun("2026-12-07"), false);
  assert.equal(isSundayInCancun("2026-02-30"), false);
  assert.equal(isSundayInCancun(""), false);
});

test("does not repeat the preceding result", () => {
  assert.equal(pickDifferent(["a", "b", "c"], "b", 0), "a");
  assert.equal(pickDifferent(["a", "b", "c"], "b", 0.99), "c");
  assert.throws(() => pickDifferent(["a"], "a", 0));
});

test("includes required Playa recommendations and a varied set of ideas", () => {
  assert.ok(SUNDAY_FORTUNES.length >= 16);
  assert.ok(SUNDAY_MISSIONS.length >= 18);
  for (const place of ["Pizca de Sal", "Bendita Costilla", "Sinónimo", "Tacos El Rey", "Mini Hotcakes Morita"]) {
    assert.ok(SUNDAY_MISSIONS.some((mission) => mission.includes(place)), place);
  }
});
