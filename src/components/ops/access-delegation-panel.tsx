"use client";

import { useMemo, useState } from "react";
import {
  ACCESS_MODULES,
  ACCESS_MODULE_LABELS,
  DEFAULT_ROLE_ACCESS,
  getAccessLevel,
  withRolePermission,
  withUserPermission,
  type AccessDelegationConfig,
  type AccessLevel,
  type AccessModule,
  type UserAccessLevel,
} from "@/lib/accessDelegation";
import { ROLE_META } from "@/lib/roles";
import { ACTIVE_ROLES, type ProfileRow } from "@/types/ops";
import { useAccessDelegation } from "@/components/ops/use-access-delegation";

const LEVEL_LABELS: Record<AccessLevel, string> = {
  none: "Sin acceso",
  read: "Lectura",
  edit: "Edición",
};

const USER_LEVEL_LABELS: Record<UserAccessLevel, string> = {
  inherit: "Heredar del rol",
  none: "Sin acceso",
  read: "Lectura",
  edit: "Edición",
};

const roleCanUseModule = (role: string, module: AccessModule) =>
  module !== "notas" || role === "admin" || role === "gerente_capitan" || role === "sous_chef";

export function AccessDelegationPanel({
  userId,
  profiles,
}: {
  userId: string;
  profiles: ProfileRow[];
}) {
  const { config, loaded, connected, error, updatedAt, save } = useAccessDelegation(userId, "admin");
  const [editedConfig, setEditedConfig] = useState<AccessDelegationConfig | null>(null);
  const [draftVersion, setDraftVersion] = useState<string | null>(null);
  const draft = editedConfig ?? config;
  const dirty = editedConfig !== null;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [selectedUser, setSelectedUser] = useState("");
  const people = useMemo(
    () => profiles.filter((profile) => profile.role !== "admin" && profile.role !== "pendiente"),
    [profiles]
  );
  const activeUserId = people.some((person) => person.id === selectedUser)
    ? selectedUser
    : people[0]?.id ?? "";

  const updateRole = (role: (typeof ACTIVE_ROLES)[number], module: AccessModule, level: AccessLevel) => {
    if (!dirty) setDraftVersion(updatedAt);
    setEditedConfig((current) => withRolePermission(current ?? config, role, module, level));
    setSaveError("");
  };

  const updateUser = (module: AccessModule, level: UserAccessLevel) => {
    if (!activeUserId) return;
    if (!dirty) setDraftVersion(updatedAt);
    setEditedConfig((current) => withUserPermission(current ?? config, activeUserId, module, level));
    setSaveError("");
  };

  async function handleSave() {
    setSaving(true);
    setSaveError("");
    try {
      await save(draft, draftVersion);
      setEditedConfig(null);
    } catch (saveErr) {
      setSaveError(saveErr instanceof Error ? saveErr.message : "No se pudo guardar la delegación.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mx-3 sm:mx-6 rounded-3xl border border-[#E7E5DE] bg-white p-4 sm:p-6 shadow-[0_2px_12px_rgba(20,20,20,0.04)] space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E7E5DE] pb-4">
        <div>
          <h2 className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-[#18181B]">
            Delegación de Accesos
          </h2>
          <p className="mt-1 max-w-3xl text-xs leading-relaxed text-[#71717A]">
            Configura el alcance por puesto y reduce permisos por persona. La regla individual nunca puede ampliar lo permitido al rol; los límites de Chef Firma, administración y privacidad de Notas Lunes no se delegan.
          </p>
        </div>
        <span className={`rounded-full px-2.5 py-1 font-mono text-[10px] uppercase ${connected ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
          {connected ? "En vivo" : loaded ? "Sin conexión en vivo" : "Conectando"}
        </span>
      </header>

      {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">No se pudo leer la configuración: {error}</p>}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-[#18181B]">Permisos predeterminados por puesto</h3>
        <p className="text-xs text-[#71717A]">Chef Firma permanece en solo lectura histórica; Admin conserva acceso completo.</p>
        <div className="overflow-x-auto rounded-2xl border border-[#E7E5DE]">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead className="bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              <tr>
                <th className="sticky left-0 z-10 bg-[#FAF9F5] px-3 py-3">Puesto</th>
                {ACCESS_MODULES.map((module) => <th key={module} className="px-2 py-3">{ACCESS_MODULE_LABELS[module]}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE]">
              {ACTIVE_ROLES.map((role) => {
                const locked = role === "admin" || role === "chef_firma";
                return (
                  <tr key={role}>
                    <th scope="row" className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-2.5 font-semibold text-[#18181B]">
                      {ROLE_META[role].label}
                    </th>
                    {ACCESS_MODULES.map((module) => {
                      const unsupported = !roleCanUseModule(role, module);
                      const level = draft.roles[role]?.[module] ?? DEFAULT_ROLE_ACCESS[role][module];
                      return (
                        <td key={module} className="px-2 py-2">
                          {unsupported ? (
                            <span className="text-[10px] text-[#A1A1AA]">No aplica</span>
                          ) : locked ? (
                            <span className="font-mono text-[10px] text-[#71717A]">{LEVEL_LABELS[DEFAULT_ROLE_ACCESS[role][module]]}</span>
                          ) : (
                            <select
                              value={level}
                              onChange={(event) => updateRole(role, module, event.target.value as AccessLevel)}
                              aria-label={`${ACCESS_MODULE_LABELS[module]} para ${ROLE_META[role].label}`}
                              className="min-h-10 rounded-lg border border-[#E7E5DE] bg-white px-2 text-base text-[#18181B] sm:text-xs"
                            >
                              {Object.entries(LEVEL_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-3 border-t border-[#E7E5DE] pt-4">
        <div>
          <h3 className="text-sm font-semibold text-[#18181B]">Restricciones por persona</h3>
          <p className="text-xs text-[#71717A]">“Heredar del rol” mantiene la configuración general; los demás valores solo pueden reducirla.</p>
        </div>
        <label className="block max-w-xl space-y-1">
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">Usuario</span>
          <select
            value={activeUserId}
            onChange={(event) => setSelectedUser(event.target.value)}
            disabled={!people.length}
            className="min-h-11 w-full rounded-xl border border-[#E7E5DE] bg-white px-3 text-base text-[#18181B] sm:text-sm"
          >
            {!people.length && <option value="">No hay usuarios activos</option>}
            {people.map((person) => <option key={person.id} value={person.id}>{person.nombre || person.email} · {ROLE_META[person.role as keyof typeof ROLE_META]?.label ?? person.role}</option>)}
          </select>
        </label>
        {activeUserId && (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {ACCESS_MODULES.map((module) => {
              const person = people.find((entry) => entry.id === activeUserId);
              if (!person || !roleCanUseModule(person.role, module)) return null;
              if (person.role === "chef_firma") return null;
              const roleLevel = draft.roles[person.role as (typeof ACTIVE_ROLES)[number]]?.[module]
                ?? DEFAULT_ROLE_ACCESS[person.role as (typeof ACTIVE_ROLES)[number]][module];
              const selectableLevels: UserAccessLevel[] = [
                "inherit",
                "none",
                ...(roleLevel === "edit" ? ["read" as const] : []),
              ];
              const storedValue = draft.users[activeUserId]?.[module] ?? "inherit";
              const userValue = selectableLevels.includes(storedValue) ? storedValue : "inherit";
              const effective = getAccessLevel(draft, person.role as (typeof ACTIVE_ROLES)[number], activeUserId, module);
              return (
                <label key={module} className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] p-3">
                  <span className="block text-xs font-semibold text-[#18181B]">{ACCESS_MODULE_LABELS[module]}</span>
                  <select
                    value={userValue}
                    onChange={(event) => updateUser(module, event.target.value as UserAccessLevel)}
                    className="mt-2 min-h-11 w-full rounded-lg border border-[#E7E5DE] bg-white px-2 text-base text-[#18181B] sm:text-sm"
                  >
                    {selectableLevels.map((value) => <option key={value} value={value}>{USER_LEVEL_LABELS[value]}</option>)}
                  </select>
                  <span className="mt-1 block font-mono text-[10px] text-[#71717A]">Acceso efectivo: {LEVEL_LABELS[effective]}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {(saveError || error) && <p role="alert" className="text-xs text-rose-700">{saveError || error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E7E5DE] pt-4">
        <span className="font-mono text-[10px] text-[#71717A]">{loaded ? "Cambios sincronizados entre sesiones" : "Cargando reglas..."}</span>
        <button type="button" onClick={() => void handleSave()} disabled={!dirty || saving || !loaded || Boolean(error)} className="min-h-11 rounded-xl bg-[#18181B] px-4 font-mono text-xs font-semibold uppercase tracking-wider text-white disabled:opacity-40">
          {saving ? "Guardando..." : "GUARDAR DELEGACIÓN"}
        </button>
      </div>
    </section>
  );
}
