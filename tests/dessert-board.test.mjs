import assert from "node:assert/strict";
import test from "node:test";
import { getMenuDesserts, orderDesserts, prepareDessertBoard } from "../src/lib/dessertBoard.ts";
import { getRecordedDessertChanges } from "../src/lib/allergyResolver.ts";

const dish = (id, nombre, estado = "pendiente") => ({ id, nombre, estado });
const menu = [
  { id: "salado", orden: 1, seccion: "Entrada", platillo: "Entrada", activo: true },
  { id: "citricos", orden: 2, seccion: "Tiempos", platillo: "Cítricos Oxkutzcab", activo: true },
  { id: "pastel", orden: 3, seccion: "Tiempos", platillo: "Pastel de cielo", activo: true },
  { id: "marquesita", orden: 4, seccion: "Tiempos", platillo: "Marquesita + Trufa Negra", activo: true },
  { id: "cake", orden: 5, seccion: "Tiempos", platillo: "Pastel de celebración", activo: true },
  { id: "bufumio", orden: 6, seccion: "Tiempos", platillo: "Bufumío", activo: true },
  { id: "platano", orden: 7, seccion: "Tiempos", platillo: "Plátano + cacao + tonka", activo: true },
  { id: "bombones", orden: 8, seccion: "Tiempos", platillo: "Bombones & Ocultos", activo: true },
];

test("hydrates absent, empty and legacy-only boards from the active menu", () => {
  const expected = ["citricos", "marquesita", "pastel", "bufumio", "platano", "bombones"];
  assert.deepEqual(getMenuDesserts(menu).map((item) => item.id), menu.slice(1).map((item) => item.id));
  for (const existing of [
    null,
    { dishes: [], server_name: "Andrea", nota_postre: "Nota", updated_at: "2026-12-07" },
    { dishes: ["Pre-postre", "Postre Principal", "Petit Fours", "Dulce Final"].map((name, i) => dish(`old-${i}`, name)), server_name: "Andrea" },
  ]) {
    const result = prepareDessertBoard("mesa", existing, menu, false);
    assert.equal(result.needsMigration, true);
    assert.deepEqual(result.board.dishes.map((item) => item.menu_item_id), expected);
    assert.equal(result.board.server_name, existing?.server_name);
    assert.equal(result.board.nota_postre, existing?.nota_postre);
  }
  assert.equal(prepareDessertBoard("mesa", null, menu, true).board.dishes.some((item) => item.menu_item_id === "cake"), true);
});

test("preserves saved status, custom dishes and notes when adding missing menu courses", () => {
  const existing = {
    dishes: [dish("old-citrus", "Cítricos Oxkutzcab", "listo"), dish("custom", "Postre especial", "en_preparacion")],
    server_name: "Andrea", nota_postre: "Nota", updated_at: "2026-12-07",
  };
  const result = prepareDessertBoard("mesa", existing, menu, false);
  assert.equal(result.board.dishes[0].id, "old-citrus");
  assert.equal(result.board.dishes[0].estado, "listo");
  assert.deepEqual(result.board.dishes.find((item) => item.id === "custom"), existing.dishes[1]);
  assert.equal(result.board.dishes.at(-1).nombre, "Bombones & Ocultos");
  assert.equal(result.board.updated_at, existing.updated_at);
  assert.equal(prepareDessertBoard("mesa", result.board, menu, false).needsMigration, false);
  assert.equal(existing.dishes.length, 2);
});

test("does not erase saved boards while the active menu is unavailable", () => {
  const existing = { dishes: [dish("custom", "Pre-postre")], server_name: "Andrea" };
  assert.deepEqual(prepareDessertBoard("mesa", existing, [], false), { board: existing, needsMigration: false });
  assert.deepEqual(prepareDessertBoard("mesa", null, [], false).board.dishes, []);
});

test("adds the final course when it is missing, keeps its status and moves it last", () => {
  const withoutFinal = menu.filter((item) => item.id !== "bombones");
  const existing = { dishes: [
    dish("final", "Bombones & Ocultos", "listo"),
    dish("custom", "Especial"),
    dish("old", "Dulce Final"),
  ], server_name: "Andrea" };
  const result = prepareDessertBoard("mesa", existing, withoutFinal, false);
  assert.equal(result.board.dishes.at(-1).id, "final");
  assert.equal(result.board.dishes.at(-1).estado, "listo");
  assert.equal(result.board.dishes.some((item) => item.nombre === "Dulce Final"), false);
  assert.equal(result.board.dishes.filter((item) => /bombones.*ocultos/i.test(item.nombre)).length, 1);
  assert.equal(result.board.server_name, "Andrea");
  assert.equal(prepareDessertBoard("mesa", result.board, withoutFinal, false).needsMigration, false);
  const updatedMenu = prepareDessertBoard("mesa", result.board, menu, false).board.dishes;
  assert.equal(updatedMenu.at(-1).id, "final");
  assert.equal(updatedMenu.at(-1).menu_item_id, "bombones");
  assert.equal(updatedMenu.at(-1).estado, "listo");
  const renamedMenu = menu.map((item) => item.id === "bombones" ? { ...item, platillo: "Bombones y Ocultos" } : item);
  const renamed = prepareDessertBoard("mesa", result.board, renamedMenu, false).board.dishes;
  assert.equal(renamed.filter((item) => /bombones.*ocultos/i.test(item.nombre)).length, 1);
  assert.equal(renamed.at(-1).estado, "listo");
});

test("keeps a real Petit Fours in the menu and removes old placeholders beside custom dishes", () => {
  const existing = { dishes: [
    dish("mesa-d-0", "Pre-postre"), dish("mesa-d-1", "Postre Principal"),
    dish("mesa-d-2", "Petit Fours", "listo"), dish("custom", "Especial"),
  ] };
  const withPetit = [...menu, { id: "petit", orden: 9, seccion: "Postres", platillo: "Petit Fours", activo: true }];
  const result = prepareDessertBoard("mesa", existing, withPetit, false);
  assert.equal(result.board.dishes.find((item) => item.menu_item_id === "petit").estado, "listo");
  assert.equal(result.board.dishes.some((item) => item.nombre === "Pre-postre"), false);
  assert.equal(result.board.dishes.some((item) => item.id === "custom"), true);
  const legacyOnly = { dishes: [dish("old-a", "Pre-postre"), dish("old-b", "Petit Fours", "listo")] };
  const hydrated = prepareDessertBoard("mesa", legacyOnly, withPetit, false).board.dishes;
  assert.equal(hydrated.some((item) => item.nombre === "Pre-postre"), false);
  assert.equal(hydrated.find((item) => item.menu_item_id === "petit").estado, "listo");
});

test("applies only recorded guest changes and prioritizes consolidated substitutions", () => {
  const guests = [
    { guest_label: "Comensal 1", allergy: "gluten", changes: [{ original_dish: "Marquesita + Trufa Negra", sort_order: 4, replacement_dish: "sin gluten" }] },
    { guest_label: "Comensal 2", allergy: "lácteos", changes: [{ original_dish: "Marquesita + Trufa Negra", sort_order: 4, replacement_dish: "sin leche" }] },
  ];
  assert.deepEqual(getRecordedDessertChanges({ guest_profiles: guests }, menu), {
    marquesita: "Comensal 1: * sin gluten · Comensal 2: * sin leche",
  });
  assert.deepEqual(getRecordedDessertChanges({ guest_profiles: guests, sustituciones: { marquesita: "1 sin gluten / 1 sin leche" } }, menu), {
    marquesita: "* 1 sin gluten / 1 sin leche",
  });
  assert.deepEqual(getRecordedDessertChanges({ alergias_limpias: ["gluten"] }, menu), {});
});

test("places every Marquesita before every Pastel without changing other dish order", () => {
  const dishes = [
    dish("1", "Cítricos Oaxaqueños"), dish("2", "Pastel de cielo", "listo"),
    dish("3", "Bufumío"), dish("4", "Marquesita de chocolate", "en_preparacion"),
    dish("5", "pastel especial"), dish("6", "MARQUESITA de cacao"),
  ];
  assert.deepEqual(orderDesserts(dishes).map((item) => item.id), ["1", "4", "6", "2", "3", "5"]);
  assert.equal(orderDesserts(dishes)[1], dishes[3]);
});
