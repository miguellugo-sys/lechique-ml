import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return {
        url: new URL(`${specifier.slice(2)}.ts`, new URL("../src/", import.meta.url)).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

const { buildDeterministicReservationId, unpackShiftComandasRows } = await import(
  "../src/lib/closureNormalizer.ts"
);

test("uses each reservation's aggregate dessert board and sanitizes legacy generic items", () => {
  const old = {
    dishes: [
      { id: "legacy", nombre: "Pre-postre", estado: "listo" },
      { id: "dish", nombre: "Cítricos Oxkutzcab", estado: "pendiente" },
    ],
  };
  const fresh = {
    dishes: [
      { id: "legacy-2", nombre: "Postre principal", estado: "listo" },
      { id: "dish", nombre: "Cítricos Oxkutzcab", estado: "listo", alergia_nota: "s/ miel" },
    ],
    server_name: "Andrea",
  };
  const rows = unpackShiftComandasRows([
    {
      fecha: "2026-12-06",
      comandas: [
        { id: "a", huesped: "Primero", pax: 2, mesa: "1", dessert_board: old },
        { id: "b", huesped: "Segundo", pax: 2, mesa: "2", dessert_board: old },
      ],
      dessert_board: { a: fresh },
    },
  ]);

  const boardA = rows.find((row) => row.id === "a")?.dessert_board;
  const boardB = rows.find((row) => row.id === "b")?.dessert_board;
  assert.equal(boardA?.server_name, "Andrea");
  assert.equal(boardA?.dishes[0]?.nombre, "Cítricos Oxkutzcab");
  assert.equal(boardA?.dishes[0]?.estado, "listo");
  assert.equal(boardA?.dishes[0]?.alergia_nota, "s/ miel");
  assert.equal(boardA?.dishes.length, 5);
  assert.equal(boardB?.dishes[0]?.estado, "pendiente");
  assert.equal(boardB?.dishes.length, 5);
});

test("generates deterministic non-empty reservation IDs from date + hour + table + surname when id is missing", () => {
  const id1 = buildDeterministicReservationId("2026-12-09", "18:30", "53", "Isaac Sanchez Cruz");
  const id2 = buildDeterministicReservationId("2026-12-09", "18:30", "Mesa 53", "Sr. Isaac Sanchez Cruz");
  assert.equal(id1, id2);
  assert.ok(id1.length > 0);
});

test("does not revive the parent row when its aggregate reservation list is empty", () => {
  const rows = unpackShiftComandasRows([
    {
      fecha: "2026-12-09",
      comandas: [],
      huesped: "Turno operativo",
      mesa: "S/M",
      pax: 2,
    },
  ]);
  assert.deepEqual(rows, []);
});
