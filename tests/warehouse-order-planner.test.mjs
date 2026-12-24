import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWarehouseOrderPlan,
  shiftPlannerIsoDate,
} from "../src/lib/warehouseOrderPlanner.ts";

test("sugiere productos habituales del mismo día de la semana con su cantidad típica", () => {
  // 2026-12-12, 2026-12-19 y 2026-12-26 son sábados
  const orders = [
    { id: "o1", order_date: "2026-12-12", delivery_date: "2026-12-12" },
    { id: "o2", order_date: "2026-12-19", delivery_date: "2026-12-19" },
    { id: "o3", order_date: "2026-12-16", delivery_date: "2026-12-16" }, // miércoles
  ];
  const orderItems = [
    {
      id: "i1",
      order_id: "o1",
      product_name: "MANTEQUILLA GLORIA",
      requested_qty: 6,
      unit: "KG",
      status: "ENTREGADO",
      unit_price: 220,
      material_code: "X1001",
      segment: "Lácteos",
    },
    {
      id: "i2",
      order_id: "o2",
      product_name: "MANTEQUILLA GLORIA",
      requested_qty: 8,
      unit: "KG",
      status: "ENTREGADO",
      unit_price: 230,
      material_code: "X1001",
      segment: "Lácteos",
    },
    {
      id: "i3",
      order_id: "o3",
      product_name: "HARINA FUERZA",
      requested_qty: 10,
      unit: "KG",
      status: "ENTREGADO",
      unit_price: 35,
      material_code: "X2002",
      segment: "Secos",
    },
  ];

  const plan = buildWarehouseOrderPlan({
    targetDate: "2026-12-26",
    today: "2026-12-24",
    orders,
    orderItems,
  });

  assert.equal(plan.weekdayNameEs, "Sábado");
  assert.equal(plan.totalWeekdayOrders, 2);
  const mantequilla = plan.habitualForDay.find((x) => x.materialCode === "X1001");
  assert.ok(mantequilla);
  assert.equal(mantequilla.category, "weekday_habitual");
  assert.equal(mantequilla.suggestedQty, 7);
  assert.equal(mantequilla.latestUnitPrice, 230);
  assert.equal(mantequilla.estimatedLineTotal, 1610);
});

test("detecta productos no pedidos recientemente, faltantes recientes y vigilados para la fecha objetivo", () => {
  const orders = [
    { id: "o1", order_date: "2026-12-10", delivery_date: "2026-12-10" },
    { id: "o2", order_date: "2026-12-15", delivery_date: "2026-12-15" },
    { id: "o3", order_date: "2026-12-20", delivery_date: "2026-12-20" },
    { id: "o4", order_date: "2026-12-23", delivery_date: "2026-12-23" },
  ];
  const orderItems = [
    // Se pide cada 5 días (10, 15, 20) -> para el 26 dic lleva 6 días (ciclo vencido)
    {
      id: "a1",
      order_id: "o1",
      product_name: "ACEITE DE TRUFA",
      requested_qty: 2,
      unit: "PZ",
      status: "ENTREGADO",
      unit_price: 650,
      material_code: "X3001",
      segment: "Gourmet",
    },
    {
      id: "a2",
      order_id: "o2",
      product_name: "ACEITE DE TRUFA",
      requested_qty: 2,
      unit: "PZ",
      status: "ENTREGADO",
      unit_price: 650,
      material_code: "X3001",
      segment: "Gourmet",
    },
    {
      id: "a3",
      order_id: "o3",
      product_name: "ACEITE DE TRUFA",
      requested_qty: 2,
      unit: "PZ",
      status: "ENTREGADO",
      unit_price: 650,
      material_code: "X3001",
      segment: "Gourmet",
    },
    // No llegó el 23 dic -> prioridad máxima por faltante reciente
    {
      id: "b1",
      order_id: "o4",
      product_name: "CREMA LINCOTT",
      requested_qty: 12,
      unit: "LT",
      status: "SIN_EXISTENCIA",
      unit_price: 92,
      material_code: "X4001",
      segment: "Lácteos",
    },
  ];

  const catalog = [
    {
      id: "cat-99",
      normalized_name: "sal maldon",
      product_name: "SAL MALDON",
      material_code: "X9009",
      unit: "CAJA",
      segment: "Secos",
      times_ordered: 0,
      last_ordered_at: null,
    },
  ];

  const watchConfig = {
    rules: {
      caviar_ossetra: {
        key: "caviar_ossetra",
        label: "Caviar Ossetra",
        maxDays: 4,
        expectedQty: 3,
        unit: "LATA",
      },
    },
    snoozedUntil: {},
  };

  const target = shiftPlannerIsoDate("2026-12-24", 2); // 2026-12-26
  const plan = buildWarehouseOrderPlan({
    targetDate: target,
    today: "2026-12-24",
    orders,
    orderItems,
    catalog,
    watchConfig,
  });

  const categoriesByName = new Map(
    plan.possiblyNeeded.map((item) => [item.productName, item.category])
  );

  assert.equal(categoriesByName.get("CREMA LINCOTT"), "recent_stockout");
  assert.equal(categoriesByName.get("Caviar Ossetra"), "watch_due");
  assert.equal(categoriesByName.get("ACEITE DE TRUFA"), "cadence_overdue");
  assert.equal(categoriesByName.get("SAL MALDON"), "dormant_catalog");
  assert.equal(plan.possiblyNeeded[0].productName, "CREMA LINCOTT");
});
