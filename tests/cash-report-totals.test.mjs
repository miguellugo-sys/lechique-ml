import assert from "node:assert/strict";
import test from "node:test";
import { calculateCashTotals } from "../src/lib/cashReportTotals.ts";

test("calculates each saved snapshot independently without double-counting table drinks", () => {
  const original = {
    mesas_data: [{ pax: 2, precio_manual: 1000, total_vino: 300 }],
    maridajes: [{ monto: 300, huesped_mesa: "Mesa 1" }, { monto: 50, huesped_mesa: "" }],
    botellas: [], bar_premium: [],
    cargos_extra: { privado: 1, mesa_chef: 0, no_show: 0, cancelaciones: 1 },
  };
  const changed = { ...original, mesas_data: [{ pax: 3, precio_manual: 2000, total_vino: 0 }] };
  assert.deepEqual(calculateCashTotals(original), {
    paxTotal: 2, cancelaciones: 1, totalAlimentos: 1000,
    totalBebidas: 350, extrasTotal: 500, totalGeneral: 1850,
  });
  assert.equal(calculateCashTotals(changed).totalGeneral, 2850);
});
