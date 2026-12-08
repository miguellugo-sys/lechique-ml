import assert from "node:assert/strict";
import test from "node:test";
import { orderDesserts, prepareDessertBoard } from "../src/lib/dessertBoard.ts";

const dish = (id, nombre, estado = "pendiente") => ({ id, nombre, estado });

test("uses only configured desserts for new boards and preserves empty saved boards", () => {
  assert.deepEqual(prepareDessertBoard("mesa", null, []).board.dishes, []);
  const saved = { dishes: [], server_name: "Andrea", updated_at: "2026-12-07" };
  assert.deepEqual(prepareDessertBoard("mesa", saved, ["Pastel"]).board, saved);
  assert.deepEqual(
    prepareDessertBoard("mesa", null, ["Pastel de cielo", "Marquesita especial"]).board.dishes.map((item) => item.nombre),
    ["Marquesita especial", "Pastel de cielo"]
  );
});

test("removes only the exact old generated template not present in the menu", () => {
  const board = {
    dishes: [
      dish("mesa-d-0", "Pre-postre", "listo"),
      dish("mesa-d-1", "Postre Principal"),
      dish("mesa-d-2", "Petit Fours"),
      dish("custom", "Dulce Final", "en_preparacion"),
    ],
    server_name: "Andrea",
    updated_at: "2026-12-07",
  };
  const result = prepareDessertBoard("mesa", board, ["Petit Fours"]);
  assert.equal(result.removedLegacyDefaults, true);
  assert.deepEqual(result.board.dishes, board.dishes.slice(2));
  assert.equal(result.board.updated_at, board.updated_at);
  assert.equal(result.board.server_name, board.server_name);
  assert.equal(board.dishes.length, 4);

  const custom = { dishes: [dish("custom", "Pre-postre"), dish("mesa-d-1", "Postre Principal")] };
  assert.deepEqual(prepareDessertBoard("mesa", custom, []).board, custom);
});

test("places every Marquesita before every Pastel without changing other dish order", () => {
  const dishes = [
    dish("1", "Cítricos Oaxaqueños"),
    dish("2", "Pastel de cielo", "listo"),
    dish("3", "Bufumío"),
    dish("4", "Marquesita de chocolate", "en_preparacion"),
    dish("5", "pastel especial"),
    dish("6", "MARQUESITA de cacao"),
  ];
  assert.deepEqual(orderDesserts(dishes).map((item) => item.id), ["1", "4", "6", "2", "3", "5"]);
  assert.equal(dishes[1].estado, "listo");
  assert.equal(orderDesserts(dishes)[1], dishes[3]);
  const alreadyOrdered = [dish("a", "Marquesita"), dish("b", "Pastel")];
  assert.equal(orderDesserts(alreadyOrdered), alreadyOrdered);
  assert.equal(orderDesserts([dish("a", "Pastel")])[0].nombre, "Pastel");
});
