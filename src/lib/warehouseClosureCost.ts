import type { SupabaseClient } from "@supabase/supabase-js";

export type WarehouseClosureCost = { orderCount: number; incompleteCount: number; amount: number | null };

export async function fetchWarehouseClosureCost(supabase: SupabaseClient, date: string): Promise<WarehouseClosureCost> {
  const { data, error } = await supabase.rpc("get_warehouse_closure_cost", { p_date: date });
  if (error) throw new Error(error.code === "PGRST202" || error.code === "42883"
    ? "Falta aplicar supabase/pedidos-sap-cierre.sql." : `No se pudo consultar el costo de pedidos: ${error.message}`);
  if (!data || typeof data !== "object" || data.order_count == null || data.incomplete_count == null || data.amount === undefined) {
    throw new Error("Respuesta inválida del costo de pedidos.");
  }
  const orderCount = Number(data.order_count);
  const incompleteCount = Number(data.incomplete_count);
  const amount = data.amount === null ? null : Number(data.amount);
  if (!Number.isSafeInteger(orderCount) || orderCount < 0 || !Number.isSafeInteger(incompleteCount)
    || incompleteCount < 0 || incompleteCount > orderCount
    || (amount !== null && (!Number.isFinite(amount) || amount < 0))
    || (amount === null) !== (incompleteCount > 0)) throw new Error("Respuesta inválida del costo de pedidos.");
  return { orderCount, incompleteCount, amount };
}

export function warehouseCostBudget(cost: WarehouseClosureCost, pax: number) {
  const budget = Math.max(0, pax) * 1400;
  return { budget, balance: cost.amount === null ? null : (Math.round(budget * 100) - Math.round(cost.amount * 100)) / 100 };
}
