import assert from "node:assert/strict";
import test from "node:test";
import { isSundayInCancun } from "../src/lib/sundayOffDuty.ts";

test("uses the selected Cancun calendar date, independently of device timezone", () => {
  assert.equal(isSundayInCancun("2026-12-06"), true);
  assert.equal(isSundayInCancun("2026-12-05"), false);
  assert.equal(isSundayInCancun("2026-12-07"), false);
  assert.equal(isSundayInCancun("2026-02-30"), false);
  assert.equal(isSundayInCancun(""), false);
});
