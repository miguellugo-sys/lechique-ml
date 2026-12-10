import assert from "node:assert/strict";
import test from "node:test";
import {
  OFFICIAL_DESSERT_COURSES,
  getFinishedDessertId,
  getMenuDesserts,
  prepareDessertBoard,
  sanitizeOfficialDessertBoard,
} from "../src/lib/dessertBoard.ts";
import { getRecordedDessertChanges } from "../src/lib/allergyResolver.ts";

const dish = (id, nombre, estado = "pendiente", extra = {}) => ({ id, nombre, estado, ...extra });
const menu = [
  { id: "salado", orden: 1, seccion: "Tiempos", platillo: "Buñuelo + Escamoles + Chileatole", activo: true },
  { id: "citricos", orden: 2, seccion: "Tiempos", platillo: "Cítricos Oxkutzcab", activo: true },
  { id: "marquesita", orden: 3, seccion: "Postres", platillo: "Marquesita + Trufa Negra", activo: true },
  { id: "cake", orden: 4, seccion: "Postres", platillo: "Pastel de celebración", activo: true },
  { id: "salado-2", orden: 5, seccion: "Entrada", platillo: "Buñuelo", activo: true },
  { id: "bunuelo", orden: 6, seccion: "Postres", platillo: "Buñuelo", activo: true },
  { id: "platano", orden: 7, seccion: "Postres", platillo: "Plátano + cacao + tonka", activo: true },
  { id: "donita", orden: 8, seccion: "Postres", platillo: "Donita", activo: true },
  { id: "bombones", orden: 9, seccion: "Postres", platillo: "Bombones & Ocultos", activo: true },
];
const names = ["Cítricos Oxkutzcab", "Marquesita + Trufa Negra", "Buñuelo", "Plátano + cacao + tonka", "Bombones & Ocultos"];

test("signals timer completion only when the final course is explicitly marked ready", () => {
  const finalDish = dish("final", "Bombones & Ocultos", "en_preparacion");
  assert.equal(getFinishedDessertId(finalDish, "listo"), "final");
  assert.equal(getFinishedDessertId(finalDish, "en_preparacion"), null);
  assert.equal(getFinishedDessertId(dish("final", "Bombones & Ocultos", "listo"), "listo"), null);
  assert.equal(getFinishedDessertId(dish("other", "Buñuelo"), "listo"), null);
});

test("cleans stored savory dishes, Donita and extras while preserving course states and notes", () => {
  const existing = {
    dishes: [
      dish("savory", "Buñuelo + Escamoles + Chileatole", "listo"),
      dish("savory-renamed", "Buñuelo", "listo", { menu_item_id: "salado-2" }),
      dish("donita", "Donita", "listo"),
      dish("citrus", "Cítricos Oxkutzcab", "listo"),
      dish("bunuelo-old", "Buñuelo", "en_preparacion", { alergia_nota: "s/ canela" }),
      dish("extra", "Postre especial"),
    ],
    server_name: "Andrea", nota_postre: "Nota", updated_at: "2026-12-07",
  };
  const result = prepareDessertBoard("mesa", existing, menu, false);
  assert.deepEqual(result.board.dishes.map((item) => item.nombre), names);
  assert.equal(result.board.dishes[0].estado, "listo");
  assert.equal(result.board.dishes[2].id, "bunuelo-old");
  assert.equal(result.board.dishes[2].menu_item_id, "bunuelo");
  assert.equal(result.board.dishes[2].estado, "en_preparacion");
  assert.equal(result.board.dishes[2].alergia_nota, "s/ canela");
  assert.equal(result.board.server_name, "Andrea");
  assert.equal(result.board.nota_postre, "Nota");
  assert.equal(result.needsMigration, true);
  assert.equal(prepareDessertBoard("mesa", result.board, menu, false).needsMigration, false);
});

test("adds the celebration cake only for celebrating tables and supplies deterministic missing courses", () => {
  const first = prepareDessertBoard("mesa", null, [], true).board.dishes;
  assert.deepEqual(first.map((item) => item.nombre), [...names.slice(0, 2), "Pastel de celebración", ...names.slice(2)]);
  assert.deepEqual(first.map((item) => item.id), prepareDessertBoard("mesa", null, [], true).board.dishes.map((item) => item.id));
  assert.equal(new Set(first.map((item) => item.id)).size, first.length);
  assert.deepEqual(prepareDessertBoard("mesa", { dishes: first }, [], false).board.dishes.map((item) => item.nombre), names);
  assert.equal(getMenuDesserts(menu).find((item) => item.platillo === "Buñuelo").id, "bunuelo");
});

test("provides stable canonical courses without migrating an incomplete menu", () => {
  const previous = { dishes: [dish("a", "Donita"), dish("b", "Escamoles"), dish("c", "Buñuelo", "listo")] };
  const result = prepareDessertBoard("mesa", previous, [], false, false);
  assert.deepEqual(result.board.dishes.map((item) => item.nombre), names);
  assert.equal(result.board.dishes[2].id, "c");
  assert.ok(result.board.dishes.every((item) => item.id));
  assert.equal(result.needsMigration, false);
});

test("repairs missing and duplicate ids and applies recorded allergy substitutions", () => {
  const existing = { dishes: [dish("", "Cítricos Oxkutzcab"), dish("same", "Marquesita"), dish("same", "Buñuelo")] };
  const result = prepareDessertBoard("mesa", existing, menu, false).board.dishes;
  assert.equal(new Set(result.map((item) => item.id)).size, result.length);
  assert.ok(result.every((item) => item.id));
  assert.deepEqual(getRecordedDessertChanges({
    guest_profiles: [{ guest_label: "Comensal 1", allergy: "canela", changes: [
      { original_dish: "Buñuelo", sort_order: 6, replacement_dish: "s/ canela" },
    ] }],
  }, getMenuDesserts(menu)), { bunuelo: "Comensal 1: * s/ canela" });
});

test("sanitizeOfficialDessertBoard eradicates generic legacy courses and keeps exact 6-course sequence", () => {
  assert.deepEqual(OFFICIAL_DESSERT_COURSES, [
    "Cítricos Oxkutzcab",
    "Marquesita + Trufa Negra",
    "Pastel de celebración",
    "Buñuelo",
    "Plátano + cacao + tonka",
    "Bombones & Ocultos",
  ]);
  const dirty = {
    dishes: [
      dish("1", "Pre-postre", "listo"),
      dish("2", "Pre postre", "listo"),
      dish("3", "Prepostre", "listo"),
      dish("4", "Postre 1", "listo"),
      dish("5", "Postre 2", "listo"),
      dish("6", "Postre principal", "listo"),
      dish("7", "Marquesita + Trufa Negra", "en_preparacion", { alergia_nota: "sin lacteos" }),
      dish("8", "Bombones & Ocultos", "listo", { listo_hora: "22:15" }),
    ],
    updated_at: "2026-12-09T22:15:00.000Z",
  };
  const cleanNoCeleb = sanitizeOfficialDessertBoard(dirty, false, { comandaId: "m53" });
  assert.deepEqual(cleanNoCeleb.dishes.map((d) => d.nombre), names);
  assert.equal(cleanNoCeleb.dishes[1].estado, "en_preparacion");
  assert.equal(cleanNoCeleb.dishes[1].alergia_nota, "sin lacteos");
  assert.equal(cleanNoCeleb.dishes[4].estado, "listo");
  assert.equal(cleanNoCeleb.dishes[4].listo_hora, "22:15");

  const cleanWithCeleb = sanitizeOfficialDessertBoard(dirty, true, { comandaId: "m53" });
  assert.deepEqual(cleanWithCeleb.dishes.map((d) => d.nombre), [...OFFICIAL_DESSERT_COURSES]);
});
