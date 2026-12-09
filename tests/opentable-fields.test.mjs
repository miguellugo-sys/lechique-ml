import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { cleanRoomValue, firstAssignedTable, firstRoomValue, normalizeComandaItem, selectComandasSnapshot } from "../src/lib/closureNormalizer.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return { url: new URL(`${specifier.slice(2)}.ts`, new URL("../src/", import.meta.url)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { parseOpenTableReservationsDeterministic } = await import("../src/lib/openTableParser.ts");

test("uses a local backup only when the remote query fails", () => {
  const cached = [{ id: "old" }];
  const remote = [{ id: "current" }];
  let reads = 0;
  const readBackup = () => { reads++; return cached; };
  assert.deepEqual(selectComandasSnapshot([], false, readBackup), []);
  assert.deepEqual(selectComandasSnapshot(remote, false, readBackup), remote);
  assert.equal(reads, 0);
  assert.deepEqual(selectComandasSnapshot([], true, readBackup), cached);
  assert.equal(reads, 1);
});

test("chooses an assigned table over placeholders, including numeric values", () => {
  for (const table of ["52", "50", "51", "Chef", "14", "11", "30", "41", "20", "40", "21", "53", "Priv"]) {
    assert.equal(firstAssignedTable("S/N", "", table), table);
  }
  assert.equal(firstAssignedTable("S/M", 52), "52");
  assert.equal(firstAssignedTable(null, "S/M", "S/N"), "S/N");
  assert.equal(firstAssignedTable("Mesa 52"), "52");
});

test("normalizes stored reservations without allowing placeholders to hide assigned tables", () => {
  const reservation = normalizeComandaItem({
    id: "1", fecha: "2026-12-06", huesped: "Invitado", pax: 2,
    table: "S/N", mesa: "S/M", table_number: 52,
    room: "RESERVÓ:", habitacion: "4460",
  });
  assert.equal(reservation.mesa, "52");
  assert.equal(reservation.habitacion, "4460");
});

test("removes a reservation label without discarding real room values", () => {
  assert.equal(cleanRoomValue("RESERVÓ:"), "");
  assert.equal(cleanRoomValue("HAB RESERVÓ:"), "");
  assert.equal(cleanRoomValue("Reservó: Ana"), "");
  assert.equal(cleanRoomValue("4460 Reservó: Ana"), "4460");
  assert.equal(firstRoomValue("Reservó:", "4460"), "4460");
  assert.equal(cleanRoomValue("externos"), "externos");
});

test("extracts assigned tables and does not mistake the next label for a room", () => {
  const tables = ["52", "50", "51", "Chef", "14", "11", "30", "41", "20", "40", "21", "53", "Priv"];
  const text = tables.map((table, i) =>
    `6:00 p.m. 2 Invitado ${String.fromCharCode(65 + i)} ${table} Reservado\nHAB:\nRESERVÓ: Nadie`
  ).join("\n");
  const { reservations } = parseOpenTableReservationsDeterministic([text]);
  assert.deepEqual(reservations.map((reservation) => reservation.table_number), tables);
  assert.ok(reservations.every((reservation) => reservation.room_number === ""));
  const split = parseOpenTableReservationsDeterministic([
    "7:00 p.m. 3 Persona Dos\nChef Confirmado\nHAB: 4460 RESERVÓ: Otro"
  ]).reservations[0];
  assert.equal(split.table_number, "Chef");
  assert.equal(split.room_number, "4460");
});
