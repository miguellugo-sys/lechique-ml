import type { DessertBoardDish, DessertBoardState, MenuItem } from "../types/ops";

const LEGACY_DEFAULTS = ["pre-postre", "postre principal", "petit fours", "dulce final"];

function isCelebrationCake(name: string): boolean {
  return /pastel.*(celebraci[oó]n|cumplea[nñ]os|aniversario)/i.test(name);
}

export function getMenuDesserts(menuItems: MenuItem[]): MenuItem[] {
  const active = menuItems.filter((item) => item.activo !== false && item.platillo.trim())
    .sort((a, b) => a.orden - b.orden);
  const start = active.findIndex((item) => /c[ií]tricos.*oxkutzcab/i.test(item.platillo));
  const end = active.findIndex((item) => /bombones.*ocultos/i.test(item.platillo));
  const desserts = active.filter((item, index) =>
    (start >= 0 && end >= start && index >= start && index <= end) ||
    /postre|dulce|reposter|petit|pastel/i.test(item.seccion ?? "") ||
    /c[ií]tricos.*oxkutzcab|marquesita|pastel de cielo|pastel.*celebraci[oó]n|bu[ñn]uelo|bufum[ií]o|pl[aá]tano.*cacao.*tonka|bombones.*ocultos/i.test(item.platillo)
  );
  if (desserts.length > 0 && !desserts.some((item) => /bombones.*ocultos/i.test(item.platillo))) {
    desserts.push({
      id: "__bombones_ocultos",
      orden: Number.MAX_SAFE_INTEGER,
      seccion: "Postres",
      platillo: "Bombones & Ocultos",
      descripcion: null,
      activo: true,
    });
  }
  return desserts;
}

export function orderDesserts(dishes: DessertBoardDish[]): DessertBoardDish[] {
  const citrus = dishes.findIndex((dish) => /c[ií]tricos.*oxkutzcab/i.test(dish.nombre));
  const ordered = citrus > 0
    ? [dishes[citrus], ...dishes.slice(0, citrus), ...dishes.slice(citrus + 1)]
    : dishes;
  const firstPastel = ordered.findIndex(
    (dish) => /pastel/i.test(dish.nombre) && !/marquesita/i.test(dish.nombre)
  );
  const before = firstPastel < 0 ? ordered : ordered.slice(0, firstPastel);
  const after = firstPastel < 0 ? [] : ordered.slice(firstPastel);
  const marquesitas = after.filter((dish) => /marquesita/i.test(dish.nombre));
  const arranged = [...before, ...marquesitas, ...after.filter((dish) => !/marquesita/i.test(dish.nombre))];
  return [
    ...arranged.filter((dish) => !/bombones.*ocultos/i.test(dish.nombre)),
    ...arranged.filter((dish) => /bombones.*ocultos/i.test(dish.nombre)),
  ];
}

export function prepareDessertBoard(
  comandaId: string,
  existing: DessertBoardState | null | undefined,
  menuItems: MenuItem[],
  hasCelebration: boolean
): { board: DessertBoardState; needsMigration: boolean } {
  const previous = Array.isArray(existing?.dishes) ? existing.dishes : [];
  const menu = getMenuDesserts(menuItems);
  if (menu.length === 0) {
    return {
      board: { ...existing, dishes: orderDesserts(previous) },
      needsMigration: false,
    };
  }

  const selected = menu.filter((item) => hasCelebration || !isCelebrationCake(item.platillo));
  const menuNames = new Set(menu.map((item) => item.platillo.trim().toLocaleLowerCase("es")));
  const used = new Set<DessertBoardDish>();
  const dishes = selected.map((item) => {
    const saved = previous.find((dish) => !used.has(dish) && dish.menu_item_id === item.id)
      ?? previous.find((dish) => !used.has(dish) &&
        (!dish.menu_item_id || !menu.some((entry) => entry.id === dish.menu_item_id)) &&
        (dish.nombre.trim().toLocaleLowerCase("es") === item.platillo.trim().toLocaleLowerCase("es") ||
          (/bombones.*ocultos/i.test(dish.nombre) && /bombones.*ocultos/i.test(item.platillo))));
    if (saved) {
      used.add(saved);
      return { ...saved, menu_item_id: item.id, nombre: item.platillo.trim() };
    }
    return {
      id: `${comandaId}-menu-${item.id}`,
      menu_item_id: item.id,
      nombre: item.platillo.trim(),
      estado: "pendiente" as const,
      listo_hora: null,
      alergia_nota: null,
    };
  });
  const extras = previous.filter((dish) => {
    if (used.has(dish) || (!hasCelebration && isCelebrationCake(dish.nombre))) return false;
    const name = dish.nombre.trim().toLocaleLowerCase("es");
    return !LEGACY_DEFAULTS.includes(name) || menuNames.has(name);
  });
  const nextDishes = orderDesserts([...dishes, ...extras]);
  return {
    board: { ...existing, dishes: nextDishes },
    needsMigration: JSON.stringify(previous) !== JSON.stringify(nextDishes) || !existing,
  };
}
