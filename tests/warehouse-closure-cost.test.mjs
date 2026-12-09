import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWarehouseClosureCost, warehouseCostBudget } from "../src/lib/warehouseClosureCost.ts";

test("compara el importe recibido contra el presupuesto y conserva pendientes", async () => {
  const supabase = { rpc: async () => ({ data: { order_count: 2, incomplete_count: 0, amount: "1965.60" }, error: null }) };
  const cost = await fetchWarehouseClosureCost(supabase, "2026-12-09");
  assert.equal(warehouseCostBudget(cost, 2).budget, 2800);
  assert.equal(warehouseCostBudget(cost, 2).balance, 834.4);
  assert.equal(warehouseCostBudget({ orderCount: 1, incompleteCount: 1, amount: null }, 2).balance, null);
  await assert.rejects(() => fetchWarehouseClosureCost({ rpc: async () => ({ data: { order_count: null, incomplete_count: 0, amount: 0 } }) }, "2026-12-09"), /inválida/);
  await assert.rejects(() => fetchWarehouseClosureCost({ rpc: async () => ({ data: null, error: { code: "PGRST202", message: "RPC no disponible en caché" } }) }, "2026-12-09"), /RPC no disponible en caché/);
});
