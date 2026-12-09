import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeRequisition } from "../src/lib/warehouseRequisition.ts";

const rows = [
  { material_code: "X200042300", item_name: "ACEITE COMESTIBLE PATRONA BIDON 20 LT", unit: "PI", segment: "Abarrotes", requested_qty: "1", unit_price: "$ 1.965,60", line_total: "$ 1.965,60" },
  { material_code: "X2", item_name: "Insumo", unit: "KG", segment: "Lacteos", requested_qty: "2", unit_price: "$ 3.846,25", line_total: "$ 7.692,50" },
  { item_name: "TOTAL DEL GASTO", line_total: "$ 9.658,10" },
];

test("normaliza precios SAP y verifica el total sin guardar la fila resumen", () => {
  const parsed = normalizeRequisition(rows, null);
  assert.equal(parsed.totalValidated, true);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].material_code, "X200042300");
  assert.equal(parsed.items[0].unit_price, "1965.60");
  assert.equal(parsed.items[1].unit_price, "3846.25");
  assert.equal(parsed.items[1].segment, "Lacteos");
  assert.throws(() => normalizeRequisition(rows, "999.00"), /totales.*no coinciden/i);
  assert.throws(() => normalizeRequisition([{ ...rows[0], line_total: "10.00" }], null), /cantidad × precio/i);
  assert.throws(() => normalizeRequisition([{ ...rows[0], unit_price: "1.965" }], null), /ambiguo/i);
  assert.throws(() => normalizeRequisition([{ ...rows[0], unit_price: null }, rows[2]], null), /falta cantidad o precio/i);
  assert.equal(normalizeRequisition([{ item_name: "Manuscrito" }], null).totalValidated, false);
  assert.equal(normalizeRequisition([{ item_name: "Decimal", requested_qty: 1, unit_price: 0.1 + 0.2, line_total: 0.3 }], null).items[0].unit_price, "0.3");
});
