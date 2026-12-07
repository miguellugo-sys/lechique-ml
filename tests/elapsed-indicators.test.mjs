import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_DESSERT_TIMER_THRESHOLDS,
  DEFAULT_TABLE_TIMER_THRESHOLDS,
  formatElapsed,
  getElapsedTone,
} from "../src/lib/elapsedIndicators.ts";

test("classifies elapsed service and dessert work against adjustable thresholds", () => {
  assert.equal(getElapsedTone(30, DEFAULT_TABLE_TIMER_THRESHOLDS.attentionSeconds, DEFAULT_TABLE_TIMER_THRESHOLDS.delayedSeconds), "normal");
  assert.equal(getElapsedTone(10 * 60, DEFAULT_DESSERT_TIMER_THRESHOLDS.attentionSeconds, DEFAULT_DESSERT_TIMER_THRESHOLDS.delayedSeconds), "attention");
  assert.equal(getElapsedTone(3 * 60 * 60, 60, 120), "delayed");
});

test("formats short and long elapsed durations", () => {
  assert.equal(formatElapsed(89), "1:29");
  assert.equal(formatElapsed(3661), "1:01:01");
});
