import type { DessertBoardDish, DessertBoardState } from "../types/ops";

const LEGACY_DEFAULTS = ["Pre-postre", "Postre Principal", "Petit Fours"];

export function orderDesserts(dishes: DessertBoardDish[]): DessertBoardDish[] {
  const firstPastel = dishes.findIndex(
    (dish) => /pastel/i.test(dish.nombre) && !/marquesita/i.test(dish.nombre)
  );
  if (firstPastel < 0) return dishes;

  const before = dishes.slice(0, firstPastel);
  const after = dishes.slice(firstPastel);
  const marquesitas = after.filter((dish) => /marquesita/i.test(dish.nombre));
  if (marquesitas.length === 0) return dishes;
  return [...before, ...marquesitas, ...after.filter((dish) => !/marquesita/i.test(dish.nombre))];
}

export function prepareDessertBoard(
  comandaId: string,
  existing: DessertBoardState | null | undefined,
  configuredDesserts: string[]
): { board: DessertBoardState; removedLegacyDefaults: boolean } {
  if (!existing || !Array.isArray(existing.dishes)) {
    return {
      board: {
        dishes: orderDesserts(configuredDesserts.map((nombre, idx) => ({
          id: `${comandaId}-d-${idx}`,
          nombre,
          estado: "pendiente",
          listo_hora: null,
          alergia_nota: null,
        }))),
        nota_postre: existing?.nota_postre ?? null,
        server_name: existing?.server_name ?? null,
        updated_at: existing?.updated_at ?? null,
      },
      removedLegacyDefaults: false,
    };
  }

  const hasLegacyTemplate = LEGACY_DEFAULTS.every((nombre, idx) =>
    existing.dishes.some((dish) => dish.id === `${comandaId}-d-${idx}` && dish.nombre === nombre)
  );
  const menuNames = new Set(configuredDesserts.map((name) => name.trim().toLocaleLowerCase("es")));
  const dishes = hasLegacyTemplate
    ? existing.dishes.filter((dish) => !LEGACY_DEFAULTS.some((nombre, idx) =>
        dish.id === `${comandaId}-d-${idx}` &&
        dish.nombre === nombre &&
        !menuNames.has(nombre.toLocaleLowerCase("es"))
      ))
    : existing.dishes;

  return {
    board: { ...existing, dishes: orderDesserts(dishes) },
    removedLegacyDefaults: dishes.length !== existing.dishes.length,
  };
}
