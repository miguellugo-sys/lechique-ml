import type {
  DessertBoardDish,
  DessertBoardState,
  DessertItemStatus,
  MenuItem,
} from "../types/ops";

export const OFFICIAL_DESSERT_COURSES = [
  "Cítricos Oxkutzcab",
  "Marquesita + Trufa Negra",
  "Pastel de celebración",
  "Buñuelo",
  "Plátano + cacao + tonka",
  "Bombones & Ocultos",
] as const;

export type OfficialDessertCourseName =
  (typeof OFFICIAL_DESSERT_COURSES)[number];

const COURSE_KEYS: Record<OfficialDessertCourseName, string> = {
  "Cítricos Oxkutzcab": "citricos",
  "Marquesita + Trufa Negra": "marquesita",
  "Pastel de celebración": "celebracion",
  "Buñuelo": "bunuelo",
  "Plátano + cacao + tonka": "platano",
  "Bombones & Ocultos": "bombones",
};

function normalizeCourseText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/["'’`“”]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isSavorySection(section: string): boolean {
  return /\b(botanas?|entrantes?|salad[oa]s?|entradas?|mar\b|principales?|platos?\s+fuertes?|tiempos?\s+salad[oa]s?|tierra)\b/i.test(
    section
  );
}

export function matchOfficialDessertCourse(
  rawName: string | null | undefined
): OfficialDessertCourseName | null {
  if (!rawName || typeof rawName !== "string") return null;
  const norm = normalizeCourseText(rawName);
  if (!norm) return null;

  if (norm.includes("citrico") && norm.includes("oxkutzcab")) {
    return "Cítricos Oxkutzcab";
  }
  if (norm.includes("marquesita")) {
    return "Marquesita + Trufa Negra";
  }
  if (
    norm.includes("pastel") &&
    (norm.includes("celebracion") ||
      norm.includes("cumpleanos") ||
      norm.includes("aniversario") ||
      norm.includes("luna de miel"))
  ) {
    return "Pastel de celebración";
  }
  // Buñuelo dulce oficial únicamente (jamás mezclar con tiempos salados compuestos)
  if (
    (norm === "bunuelo" || norm === "bunuelos") &&
    !norm.includes("+") &&
    !norm.includes("chileatole")
  ) {
    return "Buñuelo";
  }
  if (
    norm.includes("platano") &&
    norm.includes("cacao") &&
    norm.includes("tonka")
  ) {
    return "Plátano + cacao + tonka";
  }
  if (norm.includes("bombones") && norm.includes("ocultos")) {
    return "Bombones & Ocultos";
  }

  return null;
}

export function isOfficialDessertCourse(
  rawName: string | null | undefined
): boolean {
  return matchOfficialDessertCourse(rawName) !== null;
}

export function isBombonesCourse(
  rawName: string | null | undefined
): boolean {
  return matchOfficialDessertCourse(rawName) === "Bombones & Ocultos";
}

export function getFinishedDessertId(
  dish: DessertBoardDish,
  nextStatus: DessertItemStatus
): string | null {
  return isBombonesCourse(dish.nombre) &&
    nextStatus === "listo" &&
    dish.estado !== "listo"
    ? dish.id
    : null;
}

export function getMenuDesserts(menuItems: MenuItem[]): MenuItem[] {
  const active = (menuItems ?? [])
    .filter(
      (item) =>
        item &&
        item.activo !== false &&
        !isSavorySection(item.seccion ?? "") &&
        matchOfficialDessertCourse(item.platillo) !== null
    )
    .sort((a, b) => a.orden - b.orden);

  return OFFICIAL_DESSERT_COURSES.map((courseName) => {
    const key = COURSE_KEYS[courseName];
    const item = active.find(
      (candidate) => matchOfficialDessertCourse(candidate.platillo) === courseName
    );
    return {
      ...(item ?? {
        id: `__dessert_${key}`,
        descripcion: null,
        activo: true,
      }),
      orden: item?.orden ?? Number.MAX_SAFE_INTEGER,
      seccion: item?.seccion ?? "Postres",
      platillo: courseName,
    };
  });
}

function sanitizeStatus(raw: unknown): DessertItemStatus {
  if (raw === "en_preparacion" || raw === "listo" || raw === "pendiente") {
    return raw;
  }
  return "pendiente";
}

export interface SanitizeDessertBoardOptions {
  comandaId?: string;
  menuItems?: MenuItem[];
  recordedChanges?: Record<string, string>;
  defaultServerName?: string | null;
}

/**
 * Sanitizador obligatorio de Pastelería Le Chique.
 * Descarta cualquier ítem cuyo nombre no pertenezca a los 6 tiempos oficiales
 * y conserva estados, notas de alergia y marcas de tiempo de los tiempos válidos.
 */
export function sanitizeOfficialDessertBoard(
  board: DessertBoardState | null | undefined,
  hasCelebration: boolean,
  options?: SanitizeDessertBoardOptions
): DessertBoardState {
  const comandaPrefix = (options?.comandaId ?? "").trim() || "board";
  const allMenuItems = options?.menuItems ?? [];
  const menuDesserts = getMenuDesserts(allMenuItems);
  const recordedChanges = options?.recordedChanges ?? {};

  const savoryMenuIds = new Set(
    allMenuItems
      .filter(
        (item) =>
          isSavorySection(item.seccion ?? "") ||
          matchOfficialDessertCourse(item.platillo) === null
      )
      .map((item) => item.id)
  );

  const rawDishes = Array.isArray(board?.dishes) ? board.dishes : [];
  const usedDishes = new Set<DessertBoardDish>();
  const usedIds = new Set<string>();

  const targetCourses = OFFICIAL_DESSERT_COURSES.filter(
    (course) => course !== "Pastel de celebración" || hasCelebration
  );

  const dishes: DessertBoardDish[] = targetCourses.map((courseName) => {
    const key = COURSE_KEYS[courseName];
    const menuEntry = menuDesserts.find((m) => m.platillo === courseName)!;
    const isEligible = (dish: DessertBoardDish) =>
      Boolean(dish && typeof dish === "object") &&
      !usedDishes.has(dish) &&
      (!dish.menu_item_id || !savoryMenuIds.has(dish.menu_item_id)) &&
      matchOfficialDessertCourse(dish.nombre) === courseName;

    const saved =
      rawDishes.find(
        (dish) => isEligible(dish) && dish.menu_item_id === menuEntry.id
      ) ?? rawDishes.find((dish) => isEligible(dish));

    if (saved) usedDishes.add(saved);

    const savedId = typeof saved?.id === "string" ? saved.id.trim() : "";
    let dishId =
      savedId && !usedIds.has(savedId)
        ? savedId
        : `${comandaPrefix}-dessert-${key}`;
    while (usedIds.has(dishId)) {
      dishId = `${dishId}-course`;
    }
    usedIds.add(dishId);

    const estado = sanitizeStatus(saved?.estado);
    const recordedNote =
      recordedChanges[menuEntry.id] || recordedChanges[courseName] || "";
    const rawSavedNote = saved?.alergia_nota;
    const finalNote =
      typeof rawSavedNote === "string" && rawSavedNote.trim().length > 0
        ? rawSavedNote
        : recordedNote
          ? recordedNote
          : rawSavedNote === null
            ? null
            : undefined;

    const cleanDish: DessertBoardDish = {
      ...(saved ?? {}),
      id: dishId,
      menu_item_id: menuEntry.id,
      nombre: courseName,
      estado,
      listo_hora:
        estado === "listo" && typeof saved?.listo_hora === "string"
          ? saved.listo_hora
          : null,
      alergia_nota: finalNote ?? null,
    };
    return cleanDish;
  });

  const serverName =
    typeof board?.server_name === "string" && board.server_name.trim()
      ? board.server_name.trim()
      : options?.defaultServerName?.trim() || undefined;

  const result: DessertBoardState = {
    ...(board ?? {}),
    dishes,
    has_celebration: hasCelebration,
  };
  if (serverName !== undefined) {
    result.server_name = serverName;
  }
  return result;
}

export function prepareDessertBoard(
  comandaId: string,
  existing: DessertBoardState | null | undefined,
  menuItems: MenuItem[],
  hasCelebration: boolean,
  menuReady = true,
  recordedChanges?: Record<string, string>
): { board: DessertBoardState; needsMigration: boolean } {
  const previous = Array.isArray(existing?.dishes) ? existing.dishes : [];
  const sanitized = sanitizeOfficialDessertBoard(existing, hasCelebration, {
    comandaId,
    menuItems,
    recordedChanges,
  });
  const needsMigration =
    menuReady &&
    (!existing ||
      existing.has_celebration !== hasCelebration ||
      JSON.stringify(previous) !== JSON.stringify(sanitized.dishes));
  return {
    board: sanitized,
    needsMigration,
  };
}

export function buildDessertDishes(
  comandaId: string,
  menuItems: MenuItem[],
  recordedChanges: Record<string, string>,
  hasCelebration: boolean,
  previous?: DessertBoardDish[]
): DessertBoardDish[] {
  return sanitizeOfficialDessertBoard(
    previous ? { dishes: previous, has_celebration: hasCelebration } : null,
    hasCelebration,
    {
      comandaId,
      menuItems,
      recordedChanges,
    }
  ).dishes;
}
