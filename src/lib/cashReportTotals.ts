import type { DailyCashReport } from "@/types/ops";

export function calculateCashTotals(report: DailyCashReport) {
  const paxTotal = report.mesas_data.reduce((sum, r) => sum + (Number(r.pax) || 0), 0);
  const totalAlimentos = report.mesas_data.reduce((sum, r) => sum + (Number(r.precio_manual) || 0), 0);
  const extrasTotal =
    (report.cargos_extra.privado || 0) * 500 +
    (report.cargos_extra.mesa_chef || 0) * 600 +
    (report.cargos_extra.no_show || 0) * 3900;
  const vinoMesas = report.mesas_data.reduce((sum, r) => sum + (Number(r.total_vino) || 0), 0);
  const breakdownItems = [...report.maridajes, ...report.botellas, ...report.bar_premium];
  const allBreakdownSum = breakdownItems.reduce((sum, i) => sum + (Number(i.monto) || 0), 0);
  const looseBreakdownSum = breakdownItems
    .filter((i) => !(i.huesped_mesa ?? "").trim())
    .reduce((sum, i) => sum + (Number(i.monto) || 0), 0);
  const totalBebidas = vinoMesas > 0 ? vinoMesas + looseBreakdownSum : allBreakdownSum;
  return {
    paxTotal,
    cancelaciones: Number(report.cargos_extra.cancelaciones ?? 0),
    totalAlimentos,
    totalBebidas,
    extrasTotal,
    totalGeneral: totalAlimentos + totalBebidas + extrasTotal,
  };
}
