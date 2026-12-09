import type { DessertBoardDish, DessertBoardState, DessertItemStatus, MenuItem } from "../types/ops";

const COURSES = [
  { key: "citricos", name: "Cítricos Oxkutzcab", pattern: /c[ií]tricos.*oxkutzcab/i },
  { key: "marquesita", name: "Marquesita + Trufa Negra", pattern: /marquesita/i },
  { key: "celebracion", name: "Pastel de celebración", pattern: /pastel.*(celebraci[oó]n|cumplea[nñ]os|aniversario)/i },
  { key: "bunuelo", name: "Buñuelo", pattern: /bu[ñn]uelo/i },
  { key: "platano", name: "Plátano + cacao + tonka", pattern: /pl[aá]tano.*cacao.*tonka/i },
  { key: "bombones", name: "Bombones & Ocultos", pattern: /bombones.*ocultos/i },
] as const;

function excluded(name: string): boolean {
  return /escamoles|chileatole|donita/i.test(name);
}

function savorySection(section: string): boolean {
  return /\b(salad[oa]s?|entradas?|platos? fuertes?|tiempos? salad[oa]s?)\b/i.test(section);
}

export function getFinishedDessertId(dish: DessertBoardDish, nextStatus: DessertItemStatus): string | null {
  return dish.nombre === "Bombones & Ocultos" && nextStatus === "listo" && dish.estado !== "listo"
    ? dish.id : null;
}

export function getMenuDesserts(menuItems: MenuItem[]): MenuItem[] {
  const active = menuItems.filter((item) =>
    item.activo !== false && !excluded(item.platillo) && !savorySection(item.seccion ?? "")
  ).sort((a, b) => a.orden - b.orden);

  return COURSES.map((course) => {
    const item = active.find((candidate) => course.pattern.test(candidate.platillo));
    return {
      ...(item ?? { id: `__dessert_${course.key}`, descripcion: null, activo: true }),
      orden: item?.orden ?? Number.MAX_SAFE_INTEGER,
      seccion: item?.seccion ?? "Postres",
      platillo: course.name,
    };
  });
}

export function prepareDessertBoard(
  comandaId: string,
  existing: DessertBoardState | null | undefined,
  menuItems: MenuItem[],
  hasCelebration: boolean,
  menuReady = true
): { board: DessertBoardState; needsMigration: boolean } {
  const previous = Array.isArray(existing?.dishes) ? existing.dishes : [];
  const menu = getMenuDesserts(menuItems);
  const excludedIds = new Set(menuItems.filter((item) =>
    excluded(item.platillo) || savorySection(item.seccion ?? "")
  ).map((item) => item.id));
  const used = new Set<DessertBoardDish>();
  const eligible = (dish: DessertBoardDish) =>
    !used.has(dish) && !excluded(dish.nombre) && (!dish.menu_item_id || !excludedIds.has(dish.menu_item_id));
  const ids = new Set<string>();
  const dishes = menu.flatMap((item, index) => {
    const course = COURSES[index];
    if (course.key === "celebracion" && !hasCelebration) return [];
    const saved = previous.find((dish) =>
      eligible(dish) && dish.menu_item_id === item.id
    ) ?? previous.find((dish) =>
      eligible(dish) && course.pattern.test(dish.nombre)
    );
    if (saved) used.add(saved);
    const savedId = typeof saved?.id === "string" ? saved.id.trim() : "";
    let id = savedId && !ids.has(savedId) ? savedId : `${comandaId}-dessert-${course.key}`;
    while (ids.has(id)) id += "-course";
    ids.add(id);
    return [{
      ...saved,
      id,
      menu_item_id: item.id,
      nombre: course.name,
      estado: saved?.estado ?? "pendiente",
      listo_hora: saved?.listo_hora ?? null,
      alergia_nota: saved?.alergia_nota ?? null,
    }];
  });
  return {
    board: { ...existing, dishes },
    needsMigration: menuReady && (JSON.stringify(previous) !== JSON.stringify(dishes) || !existing),
  };
}
