import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      return { url: new URL(`${specifier.slice(2)}.ts`, new URL("../src/", import.meta.url)).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const {
  cleanRoomValue,
  cleanWaiterValue,
  firstAssignedTable,
  firstRoomValue,
  normalizeComandaItem,
  sanitizeOpenTablePax,
  selectComandasSnapshot,
} = await import("../src/lib/closureNormalizer.ts");
const { getSingleSurname } = await import("../src/lib/printTickets.ts");
const {
  resolveDishChangesForReservation,
  sanitizeAllergyText,
  sanitizeCelebrationText,
} = await import("../src/lib/allergyResolver.ts");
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

test("getSingleSurname cleans prefixes/suffixes/noise and handles compound particles, Anglo middle names, and Hispanic double surnames", () => {
  assert.equal(getSingleSurname("María De La Cruz"), "DE LA CRUZ");
  assert.equal(getSingleSurname("Cesar Omar De La Cruz Morales"), "DE LA CRUZ");
  assert.equal(getSingleSurname("Sr. Juan Del Río Jr. 51 Confirmado Notas generales"), "DEL RÍO");
  assert.equal(getSingleSurname("Dra. Ana María De Los Santos Hab 28114 MDC 25%"), "DE LOS SANTOS");
  assert.equal(getSingleSurname("Marco Di Stefano"), "DI STEFANO");
  assert.equal(getSingleSurname("Ana Da Silva"), "DA SILVA");
  assert.equal(getSingleSurname("Ludwig Van Beethoven"), "VAN BEETHOVEN");
  assert.equal(getSingleSurname("Luis San Martín"), "SAN MARTÍN");
  assert.equal(getSingleSurname("Connor Mc David"), "MC DAVID");
  assert.equal(getSingleSurname("Ashley Lynn Liburdi"), "LIBURDI");
  assert.equal(getSingleSurname("Cesar Omar Perez Morales"), "PEREZ");
  assert.equal(getSingleSurname("Javier Nieto Avila"), "NIETO");
  assert.equal(getSingleSurname("María Del Carmen López"), "LÓPEZ");
  assert.equal(getSingleSurname("Mr. Robert Downey Jr. Priv LP. AUT PMS"), "DOWNEY");
  assert.equal(getSingleSurname("VIP Chef Madonna Terraza Solicitudes del cliente"), "MADONNA");
  assert.equal(getSingleSurname("Reserva"), "RESERVA");
});

test("OpenTable parser keeps empty Mesero clean before Bebida/Barra, protects PAX from table/room, and blocks admin noise", () => {
  const sample = [
    "6:30 p.m. 2 María De La Cruz 51 Confirmado",
    "Notas generales",
    "Hab: 28114",
    "Mesero:",
    "Bebida: 2 Maridajes Mexicanos",
    "Barra: 2 Cocktails",
    "Alergias: LP. AUT, Waiver ok, Pendiente waiver, MDC 25%, PMS, Hab 28114, Huésped Xcaret, Confirmado, Sin alergias, No menciona",
    "Celebración: Celebran: NA / Ninguna / LP. AUT / Waiver ok",
  ].join("\n");

  const parsed = parseOpenTableReservationsDeterministic([sample]).reservations[0];
  assert.equal(parsed.pax, 2);
  assert.equal(parsed.table_number, "51");
  assert.equal(parsed.room_number, "28114");
  assert.equal(parsed.waiter, "");
  assert.equal(parsed.allergies, "");
  assert.equal(parsed.celebrations, "");

  assert.equal(cleanWaiterValue("Bebida: 2 copas"), "");
  assert.equal(cleanWaiterValue("Bebidas: 2 copas"), "");
  assert.equal(cleanWaiterValue("Barra: 1 mezcal"), "");
  assert.equal(cleanWaiterValue("Enrique Bebida: 2 copas"), "Enrique");
  assert.equal(sanitizeOpenTablePax(51, "51", "28114", 2), 2);
  assert.equal(sanitizeOpenTablePax(28114, "51", "28114", 4), 4);
  assert.equal(
    sanitizeAllergyText("LP. AUT, Waiver ok, Pendiente waiver, MDC 25%, PMS, Hab 28114, Huésped Xcaret, Confirmado, Sin alergias, No menciona"),
    ""
  );
  assert.equal(
    sanitizeCelebrationText("Celebran: NA / Ninguna / LP. AUT / Waiver ok / MDC 25% / Hab 28114 / Confirmado"),
    ""
  );
  assert.equal(sanitizeCelebrationText("Celebran: Aniversario"), "Aniversario");
});

test("resolves multiple Spanish and English allergies on the same table into per-course CAMBIO substitutions", () => {
  const menu = [
    { id: "m1", orden: 1, seccion: "1 BOTANAS", platillo: "Guacamaya + Acocil", descripcion: null, activo: true },
    { id: "m2", orden: 2, seccion: "ENTRANTES", platillo: "Ensalada Caesar's", descripcion: null, activo: true },
    { id: "m3", orden: 3, seccion: "MAR & SU BRUMA", platillo: "Camarón + Ceviche + Kakigori", descripcion: null, activo: true },
    { id: "m4", orden: 4, seccion: "PRINCIPALES", platillo: "Cerdo + Pulpo + Chirmol", descripcion: null, activo: true },
  ];

  const esResolved = resolveDishChangesForReservation(
    { alergias: "1 no cerdo, 1 alergia a camarón crudo" },
    [],
    menu
  );
  assert.equal(esResolved.byDishId.m1, "* 1 s/ castacan / 1 s/ acocil");
  assert.equal(esResolved.byDishId.m3, "* 1 pescado");
  assert.equal(esResolved.byDishId.m4, "* 1 solo pulpo");

  const enResolved = resolveDishChangesForReservation(
    { alergias: "1 gluten free, 1 no shellfish" },
    [],
    menu
  );
  assert.equal(enResolved.byDishId.m2, "* 1 s/ croutones");
  assert.equal(enResolved.byDishId.m3, "* 1 vegetal");
});
