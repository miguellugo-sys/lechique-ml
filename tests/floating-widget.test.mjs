import assert from "node:assert/strict";
import test from "node:test";
import { clampWidgetPosition } from "../src/lib/floatingWidget.ts";

test("keeps all edges within the viewport while allowing free movement", () => {
  const viewport = { width: 390, height: 844 };
  const size = { width: 200, height: 300 };
  assert.deepEqual(clampWidgetPosition({ x: 80, y: 120 }, viewport, size), { x: 80, y: 120 });
  assert.deepEqual(clampWidgetPosition({ x: -20, y: -50 }, viewport, size), { x: 12, y: 12 });
  assert.deepEqual(clampWidgetPosition({ x: 1000, y: 1000 }, viewport, size), { x: 178, y: 532 });
  assert.deepEqual(clampWidgetPosition({ x: 150, y: 500 }, { width: 360, height: 600 }, size), { x: 148, y: 288 });
});
