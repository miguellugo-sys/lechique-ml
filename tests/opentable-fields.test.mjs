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
const {
  buildAdaptivePrintCss,
  chunkTicketsByColumns,
  computeAdaptivePrintSpec,
  formatTime12h,
  getSingleSurname,
  printAdaptiveBlankTickets,
  printAdaptiveTurnoTickets,
  resolveCleanTicketSurname,
} = await import("../src/lib/printTickets.ts");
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

test("printed blank and shift tickets preserve open lanes and long dish names", () => {
  let html = "";
  const previousWindow = globalThis.window;
  globalThis.window = {
    open: () => ({ document: { open() {}, write(value) { html = value; }, close() {} } }),
  };
  try {
    const groupedSections = [["EL MAR", [{ id: "dish", platillo: "Camarón + Ceviche + Kakigori" }]]];
    printAdaptiveBlankTickets({ groupedSections, headerTitle: "Le Chique" });
    for (const printed of [html, (() => {
      printAdaptiveTurnoTickets({
        groupedSections,
        headerTitle: "Le Chique",
        comandas: [{ huesped: "Ana Pérez", hora: "20:30", pax: 2 }],
        getDishChangeLabel: () => null,
        getObservationsText: () => [],
      });
      return html;
    })()]) {
      assert.match(printed, /Camarón \+ Ceviche \+ Kakigori/);
      assert.match(printed, />TRAB<\/th>/);
      assert.match(printed, />SALE<\/th>/);
      assert.doesNotMatch(printed, /chk-sq|obs-freebox|☐/);
      assert.match(printed, /<td class="col-box"><\/td>/);
    }
    assert.match(html, /8:30 PM/);
  } finally {
    globalThis.window = previousWindow;
  }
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

test("adaptive ticket print spec uses marker-friendly dimensions and open lanes", () => {
  const autoNormal = computeAdaptivePrintSpec({
    mode: "auto",
    totalCourses: 26,
    sectionCount: 7,
    ticketCount: 11,
    maxDishChanges: 2,
    maxWrappedChangeLines: 1,
    maxObsChars: 24,
  });
  assert.equal(autoNormal.isLandscape, true);
  assert.equal(autoNormal.columnsCount, 4);
  assert.equal(autoNormal.ticketWidthMm, 60);
  assert.ok(autoNormal.fontSizePt >= 6.5);
  assert.ok(autoNormal.rowPadPx >= 1.8 && autoNormal.rowPadPx <= 2.2);
  assert.ok(autoNormal.lineHeight >= 1.15 && autoNormal.lineHeight <= 1.18);
  assert.equal(autoNormal.obsBoxHeightMm, 34);
  assert.equal(autoNormal.gapMm, 4.5);

  const auto4Cols = computeAdaptivePrintSpec({
    mode: "auto",
    totalCourses: 26,
    sectionCount: 7,
    ticketCount: 8,
    maxDishChanges: 3,
    maxWrappedChangeLines: 1,
    maxObsChars: 20,
  });
  assert.equal(auto4Cols.isLandscape, true);
  assert.equal(auto4Cols.columnsCount, 4);
  assert.equal(auto4Cols.ticketWidthMm, 60);

  const autoHeavy = computeAdaptivePrintSpec({
    mode: "auto",
    totalCourses: 26,
    sectionCount: 7,
    ticketCount: 11,
    maxDishChanges: 6,
    maxWrappedChangeLines: 5,
    maxObsChars: 90,
  });
  assert.equal(autoHeavy.isLandscape, false);
  assert.equal(autoHeavy.columnsCount, 3);
  assert.equal(autoHeavy.ticketWidthMm, 60);
  assert.equal(autoHeavy.obsBoxHeightMm, 34);

  const portrait4 = computeAdaptivePrintSpec({
    mode: "portrait",
    totalCourses: 26,
    sectionCount: 7,
    ticketCount: 8,
    maxDishChanges: 1,
  });
  assert.equal(portrait4.isLandscape, false);
  assert.equal(portrait4.columnsCount, 3);
  assert.equal(portrait4.ticketWidthMm, 60);

  const cssLandscape = buildAdaptivePrintCss(autoNormal);
  assert.match(cssLandscape, /size:\s*letter landscape;/);
  assert.match(cssLandscape, /margin:\s*6mm;/);
  assert.match(cssLandscape, /align-items:\s*start;/);
  assert.match(cssLandscape, /height:\s*auto;/);
  assert.match(cssLandscape, /min-height:\s*34mm;/);
  assert.doesNotMatch(cssLandscape, /\.chk-sq|\.obs-freebox/);
  assert.match(cssLandscape, /td\.col-dish\s*\{[^}]*white-space:\s*normal/s);
  assert.match(cssLandscape, /td\.col-box\s*\{[^}]*border-left:/s);
  const ticketRule = cssLandscape.match(/\.ticket\s*\{[^}]+\}/)?.[0] ?? "";
  assert.match(ticketRule, /height:\s*auto;/);
  assert.match(ticketRule, /justify-content:\s*flex-start;/);
  assert.doesNotMatch(ticketRule, /justify-content:\s*space-between/);
  assert.doesNotMatch(cssLandscape, /256mm|264mm/);

  const cssPortrait = buildAdaptivePrintCss(autoHeavy);
  assert.match(cssPortrait, /size:\s*letter portrait;/);
  assert.match(cssPortrait, /margin:\s*6mm;/);
  assert.match(cssPortrait, /min-height:\s*34mm;/);

  assert.equal(formatTime12h("18:00"), "6:00 PM");
  assert.equal(formatTime12h("18:30"), "6:30 PM");
  assert.equal(formatTime12h("19:00"), "7:00 PM");
  assert.equal(formatTime12h("20:15"), "8:15 PM");
  assert.equal(formatTime12h("20:30"), "8:30 PM");
  assert.equal(formatTime12h("6:00 p.m."), "6:00 PM");
  assert.equal(formatTime12h("6:30 a.m."), "6:30 AM");
  assert.equal(formatTime12h(""), "8:00 PM");
  assert.equal(formatTime12h(null), "8:00 PM");

  assert.equal(resolveCleanTicketSurname("Juan Perez 12"), "PEREZ");
  assert.equal(chunkTicketsByColumns([1, 2, 3, 4, 5, 6], 5).length, 2);
});
