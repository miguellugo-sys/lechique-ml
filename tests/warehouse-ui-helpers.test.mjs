import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWarehouseDateTabs,
  filterWarehouseItems,
  formatShortSpanishDate,
  isWarehouseOrderArchived,
  normalizeStockoutKey,
} from "../src/lib/warehouseUiHelpers.ts";

test("clasifica pedidos en Activos y Archivados automáticamente según delivery_date y archived_at en Cancún", () => {
  const today = "2026-12-11";
  assert.equal(
    isWarehouseOrderArchived({ delivery_date: "2026-12-11", archived_at: null }, today),
    false
  );
  assert.equal(
    isWarehouseOrderArchived({ delivery_date: "2026-12-12", archived_at: null }, today),
    false
  );
  assert.equal(
    isWarehouseOrderArchived({ delivery_date: "2026-12-10", archived_at: null }, today),
    true
  );
  assert.equal(
    isWarehouseOrderArchived({ delivery_date: "2026-12-12", archived_at: "2026-12-11T10:00:00Z" }, today),
    true
  );
});

test("agrupa pedidos por pestañas de fecha de surtido con conteo e indicador rojo/amarillo/verde", () => {
  const today = "2026-12-11";
  const orders = [
    { id: "o2", delivery_date: "2026-12-12" },
    { id: "o1", delivery_date: "2026-12-11" },
    { id: "o3", delivery_date: "2026-12-14" },
  ];
  const items = [
    { order_id: "o1", status: "ENTREGADO" },
    { order_id: "o1", status: "SIN_EXISTENCIA" },
    { order_id: "o2", status: "PENDIENTE" },
    { order_id: "o2", status: "ENTREGADO" },
    { order_id: "o3", status: "ENTREGADO" },
  ];

  const tabs = buildWarehouseDateTabs(orders, items, today, false);
  assert.deepEqual(
    tabs.map((t) => ({ key: t.key, label: t.label, badge: t.badgeCount, dot: t.dotTone })),
    [
      { key: "2026-12-11", label: "Hoy · 11 Dic", badge: 2, dot: "red" },
      { key: "2026-12-12", label: "12 Dic", badge: 2, dot: "yellow" },
      { key: "2026-12-14", label: "14 Dic", badge: 1, dot: "green" },
    ]
  );

  assert.equal(formatShortSpanishDate("2026-12-11", "2026-12-11"), "Hoy · 11 Dic");
  assert.equal(formatShortSpanishDate("2026-12-14", "2026-12-11"), "14 Dic");
});

test("filtra insumos por estado rápido y buscador de nombre/código SAP", () => {
  const items = [
    { product_name: "CREMA LINCOTT", material_code: "X200010", segment: "Lácteos", status: "SIN_EXISTENCIA" },
    { product_name: "ACEITE PATRONA", material_code: "X200042", segment: "Abarrotes", status: "ENTREGADO" },
    { product_name: "MANTEQUILLA GLORIA", material_code: "X200099", segment: "Lácteos", status: "PARCIAL" },
  ];

  assert.equal(filterWarehouseItems(items, "no_llegaron", "").length, 1);
  assert.equal(filterWarehouseItems(items, "pendientes", "").length, 1);
  assert.equal(filterWarehouseItems(items, "entregados", "").length, 1);
  assert.equal(filterWarehouseItems(items, "todos", "X200042")[0].product_name, "ACEITE PATRONA");
  assert.equal(filterWarehouseItems(items, "todos", "lacteos").length, 2);
  assert.equal(normalizeStockoutKey("Limones Verdes"), "limon verde");
});
