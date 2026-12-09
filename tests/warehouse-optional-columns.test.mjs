import assert from "node:assert/strict";
import test from "node:test";
import { createOptionalColumnSelector, missingOptionalColumn } from "../src/lib/warehouseOptionalColumns.ts";

test("reintenta únicamente sin las columnas opcionales ausentes y conserva el diagnóstico", async () => {
  const selector = createOptionalColumnSelector(["id", "delivery_date"], ["material_code", "segment"]);
  const calls = [];
  const query = async (columns) => {
    calls.push(columns);
    if (columns.includes("material_code")) return { data: null, error: { code: "42703", message: "column warehouse_order_items.material_code does not exist" } };
    if (columns.includes("segment")) return { data: null, error: { code: "PGRST204", message: "Could not find the 'segment' column of 'warehouse_order_items' in the schema cache" } };
    return { data: [{ id: "1", delivery_date: "2026-12-09" }], error: null };
  };
  assert.deepEqual(await selector.read(query), [{ id: "1", delivery_date: "2026-12-09" }]);
  assert.deepEqual(calls, ["id,delivery_date,material_code,segment", "id,delivery_date,segment", "id,delivery_date"]);
  assert.equal(selector.warnings.size, 2);
  await selector.read(query);
  assert.equal(calls.at(-1), "id,delivery_date");
});

test("no oculta fallos de permisos, red ni columnas obligatorias", async () => {
  for (const error of [
    { code: "42501", message: "permission denied for column material_code" },
    { code: "FETCH_ERROR", message: "network unavailable" },
    { code: "42703", message: "column warehouse_orders.delivery_date does not exist" },
  ]) {
    const selector = createOptionalColumnSelector(["id", "delivery_date"], ["material_code"]);
    let attempts = 0;
    await assert.rejects(selector.read(async () => { attempts++; return { data: null, error }; }), { message: error.message });
    assert.equal(attempts, 1);
  }
  assert.equal(missingOptionalColumn({ code: "42703", message: 'column "segment" does not exist' }, ["segment"]), "segment");
});
