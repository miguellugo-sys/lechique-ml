import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_ACCESS_DELEGATION,
  getAccessLevel,
  getWorkspaceAccess,
  parseAccessDelegation,
} from "../src/lib/accessDelegation.ts";

test("workspace access fails closed until delegation loads successfully", () => {
  const unavailable = getWorkspaceAccess(EMPTY_ACCESS_DELEGATION, "admin", "admin-id", false);
  assert.ok(Object.values(unavailable).every((level) => level === "none"));
  const available = getWorkspaceAccess(EMPTY_ACCESS_DELEGATION, "admin", "admin-id", true);
  assert.equal(available.comandas, "edit");
});

test("role permissions can grant modules while user overrides only restrict", () => {
  const config = parseAccessDelegation({
    roles: { hostess: { pedidos: "edit", comandas: "edit" } },
    users: { "hostess-id": { pedidos: "read", comandas: "none" } },
  });

  assert.equal(getAccessLevel(config, "hostess", "other-id", "pedidos"), "edit");
  assert.equal(getAccessLevel(config, "hostess", "hostess-id", "pedidos"), "read");
  assert.equal(getAccessLevel(config, "hostess", "hostess-id", "comandas"), "none");
});

test("admin, Chef Firma, and private Monday Notes protections cannot be delegated away", () => {
  const config = parseAccessDelegation({
    roles: {
      chef_firma: { historico: "edit", comandas: "edit", notas: "edit" },
      cocinero: { notas: "edit" },
    },
    users: { "chef-id": { historico: "none" } },
  });

  assert.equal(getAccessLevel(config, "admin", "admin-id", "pedidos"), "edit");
  assert.equal(getAccessLevel(config, "chef_firma", "chef-id", "historico"), "read");
  assert.equal(getAccessLevel(config, "chef_firma", "chef-id", "comandas"), "none");
  assert.equal(getAccessLevel(config, "cocinero", "cook-id", "notas"), "none");
  assert.equal(getAccessLevel(EMPTY_ACCESS_DELEGATION, "gerente_capitan", "leader-id", "notas"), "edit");
});

test("malformed persisted permission levels are rejected", () => {
  assert.throws(
    () => parseAccessDelegation({ roles: { cocinero: { pedidos: "admin" } } }),
    /Permiso inválido/
  );
});

test("pastelería can edit orders by default and individual access cannot exceed its role", () => {
  assert.equal(getAccessLevel(EMPTY_ACCESS_DELEGATION, "pasteleria", "p", "pedidos"), "edit");
  const config = parseAccessDelegation({
    roles: { pasteleria: { pedidos: "read" } },
    users: { p: { pedidos: "edit" } },
  });
  assert.equal(getAccessLevel(config, "pasteleria", "p", "pedidos"), "read");
});
