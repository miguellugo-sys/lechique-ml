import assert from "node:assert/strict";
import test from "node:test";
import { unpackShiftComandasRows } from "../src/lib/closureNormalizer.ts";

test("uses each reservation's aggregate dessert board instead of stale nested data", () => {
  const old = { dishes: [{ id: "dish", nombre: "Postre", estado: "pendiente" }] };
  const fresh = { dishes: [{ id: "dish", nombre: "Postre", estado: "listo" }], server_name: "Andrea" };
  const rows = unpackShiftComandasRows([{
    fecha: "2026-12-06",
    comandas: [
      { id: "a", huesped: "Primero", pax: 2, mesa: "1", dessert_board: old },
      { id: "b", huesped: "Segundo", pax: 2, mesa: "2", dessert_board: old },
    ],
    dessert_board: { a: fresh },
  }]);

  assert.deepEqual(rows.find((row) => row.id === "a")?.dessert_board, fresh);
  assert.deepEqual(rows.find((row) => row.id === "b")?.dessert_board, old);
});

test("does not revive the parent row when its aggregate reservation list is empty", () => {
  const rows = unpackShiftComandasRows([{
    fecha: "2026-12-09", comandas: [], huesped: "Turno operativo", mesa: "S/M", pax: 2,
  }]);
  assert.deepEqual(rows, []);
});
