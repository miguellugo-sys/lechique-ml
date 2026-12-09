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
const { modifyShiftComandasInCloud, saveShiftComandasToCloud } = await import("../src/lib/supabaseSafeWrite.ts");
const { syncWaitersToShiftComandas } = await import("../src/lib/waiterSync.ts");

const fecha = "2026-12-09";
const row = (id, turno, mesa) => ({
  id, fecha, service_date: fecha, turno, mesa, hora: "18:00",
  huesped: `Invitado ${id}`, pax: 2, estado: "pendiente",
});

function database(initialRows, onFirstUpdate) {
  let state = initialRows === null ? null : {
    id: "turno", fecha, service_date: fecha, updated_at: "2026-12-09T12:00:00.000Z",
    comandas: initialRows, cancelled_comandas: [], dessert_board: {},
  };
  let updates = 0;
  const client = {
    async rpc(name, { p_fecha, p_payload }) {
      assert.equal(name, "create_shift_comandas");
      await new Promise((resolve) => setImmediate(resolve));
      if (state) return { data: null, error: { code: "23505", message: "duplicate key" } };
      state = { id: "turno", ...structuredClone(p_payload), fecha: p_fecha };
      return { data: state.id, error: null };
    },
    from() {
      return {
        select() {
          return { or() { return { async maybeSingle() { return { data: structuredClone(state), error: null }; } }; } };
        },
        update(payload) {
          const filters = {};
          const query = {
            eq(key, value) { filters[key] = value; return query; },
            select() { return query; },
            async maybeSingle() {
              updates++;
              if (updates === 1 && onFirstUpdate) onFirstUpdate(state);
              if (state.id !== filters.id || (filters.updated_at && state.updated_at !== filters.updated_at)) {
                return { data: null, error: null };
              }
              state = { ...state, ...structuredClone(payload) };
              return { data: { id: state.id }, error: null };
            },
          };
          return query;
        },
      };
    },
  };
  return { client, getState: () => state, getUpdates: () => updates };
}

test("retries an edit after a concurrent change without losing the other shift", async () => {
  const db = database([row("lunch", "comida", "1"), row("dinner", "cena", "2")], (state) => {
    state.comandas[1].mesa = "22";
    state.updated_at = "2026-12-09T12:00:01.000Z";
  });
  const result = await modifyShiftComandasInCloud(db.client, fecha,
    { kind: "update", id: "lunch", patch: { mesa: "11" } }, "user", "Usuario");
  assert.equal(result.error, null);
  assert.equal(db.getUpdates(), 2);
  assert.deepEqual(db.getState().comandas.map(({ id, mesa }) => [id, mesa]), [["lunch", "11"], ["dinner", "22"]]);
});

test("adding and deleting a reservation preserve reservations in other shifts", async () => {
  const db = database([row("lunch", "comida", "1"), row("dinner", "cena", "2")]);
  const added = await modifyShiftComandasInCloud(db.client, fecha,
    { kind: "add", rows: [row("new", "comida", "3")] }, "user", "Usuario");
  assert.equal(added.error, null);
  const removed = await modifyShiftComandasInCloud(db.client, fecha,
    { kind: "delete", id: "lunch" }, "user", "Usuario");
  assert.equal(removed.error, null);
  assert.deepEqual(db.getState().comandas.map(({ id }) => id), ["dinner", "new"]);
  const missing = await modifyShiftComandasInCloud(db.client, fecha,
    { kind: "update", id: "lunch", patch: { mesa: "4" } }, "user", "Usuario");
  assert.match(missing.error, /ya no existe/);
});

test("reports query errors instead of writing a partial or empty turn", async () => {
  const client = {
    from() {
      return {
        select() {
          return { or() { return { async maybeSingle() { return { data: null, error: { message: "Sin conexión" } }; } }; } };
        },
      };
    },
  };
  const result = await modifyShiftComandasInCloud(client, fecha,
    { kind: "delete", id: "lunch" }, "user", "Usuario");
  assert.equal(result.error, "Sin conexión");
});

test("adds the first reservation when no turn exists", async () => {
  const db = database(null);
  const result = await modifyShiftComandasInCloud(db.client, fecha,
    { kind: "add", rows: [row("new", "cena", "3")] }, "user", "Usuario");
  assert.equal(result.error, null);
  assert.deepEqual(db.getState().comandas.map(({ id }) => id), ["new"]);
});

test("retries simultaneous first reservations after a unique-date conflict", async () => {
  const db = database(null);
  const results = await Promise.all([
    modifyShiftComandasInCloud(db.client, fecha, { kind: "add", rows: [row("first", "comida", "1")] }, "u1", "Uno"),
    modifyShiftComandasInCloud(db.client, fecha, { kind: "add", rows: [row("second", "cena", "2")] }, "u2", "Dos"),
  ]);
  assert.deepEqual(results.map((result) => result.error), [null, null]);
  assert.deepEqual(db.getState().comandas.map(({ id }) => id), ["first", "second"]);
});

test("reports a missing creation RPC instead of inserting without the uniqueness safeguard", async () => {
  const db = database(null);
  db.client.rpc = async () => ({ data: null, error: { code: "PGRST202", message: "Función no disponible" } });
  const result = await modifyShiftComandasInCloud(db.client, fecha,
    { kind: "add", rows: [row("new", "cena", "3")] }, "user", "Usuario");
  assert.match(result.error, /unicidad-turnos-operativos\.sql/);
  assert.equal(db.getState(), null);
});

test("refuses a stale full-turn snapshot rather than overwriting newer reservations", async () => {
  const db = database([row("lunch", "comida", "1")]);
  const result = await saveShiftComandasToCloud(db.client, fecha, [row("old", "cena", "2")],
    { expectedVersion: "2026-12-09T11:00:00.000Z" });
  assert.equal(result.conflict, true);
  assert.deepEqual(db.getState().comandas.map(({ id }) => id), ["lunch"]);
  assert.equal(db.getUpdates(), 0);
});

test("waiter synchronization reports a concurrent change without overwriting it", async () => {
  const db = database([row("lunch", "comida", "1")], (state) => {
    state.comandas.push(row("dinner", "cena", "2"));
    state.updated_at = "2026-12-09T12:00:01.000Z";
  });
  const result = await syncWaitersToShiftComandas(db.client, fecha, [
    { table_number: "1", waiter: "Andrea" },
  ]);
  assert.equal(result.updated, 0);
  assert.match(result.error, /cambió|permiso/);
  assert.deepEqual(db.getState().comandas.map(({ id }) => id), ["lunch", "dinner"]);
});

test("waiter synchronization updates the targeted reservation and preserves the other shift", async () => {
  const db = database([row("lunch", "comida", "1"), row("dinner", "cena", "2")]);
  const result = await syncWaitersToShiftComandas(db.client, fecha, [{ table_number: "1", waiter: "andrea" }]);
  assert.deepEqual(result, { updated: 1, error: null });
  assert.deepEqual(db.getState().comandas.map(({ id, mesero }) => [id, mesero]), [
    ["lunch", "Andrea"], ["dinner", null],
  ]);
});

test("waiter synchronization reports read errors", async () => {
  const client = {
    from() {
      return {
        select() {
          return { or() { return { async maybeSingle() { return { data: null, error: { message: "Sin conexión" } }; } }; } };
        },
      };
    },
  };
  const result = await syncWaitersToShiftComandas(client, fecha, [{ table_number: "1", waiter: "Andrea" }]);
  assert.equal(result.updated, 0);
  assert.equal(result.error, "Sin conexión");
});
