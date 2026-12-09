import type { ActiveRole } from "@/types/ops";

const ACCESS_ROLES: readonly ActiveRole[] = [
  "admin", "gerente_capitan", "sous_chef", "hostess",
  "cocinero", "mesero", "pasteleria", "chef_firma",
];

export type AccessLevel = "none" | "read" | "edit";
export type UserAccessLevel = AccessLevel | "inherit";
export const ACCESS_MODULES = [
  "comandas", "postres", "menu", "caja", "cierre", "historico", "pedidos", "notas",
] as const;
export type AccessModule = (typeof ACCESS_MODULES)[number];
export type ModulePermissions = Record<AccessModule, AccessLevel>;
export type RolePermissions = Partial<Record<ActiveRole, Partial<ModulePermissions>>>;
export type UserPermissions = Record<string, Partial<Record<AccessModule, AccessLevel>>>;
export interface AccessDelegationConfig {
  roles: RolePermissions;
  users: UserPermissions;
}

export const ACCESS_MODULE_LABELS: Record<AccessModule, string> = {
  comandas: "Pase & Comandas",
  postres: "Postres",
  menu: "Ingeniería de Menú",
  caja: "Caja del Turno",
  cierre: "Cierre Diario",
  historico: "Analítica & Histórico",
  pedidos: "Pedidos",
  notas: "Notas Lunes",
};

const EMPTY: ModulePermissions = {
  comandas: "none", postres: "none", menu: "none", caja: "none",
  cierre: "none", historico: "none", pedidos: "none", notas: "none",
};

export const DEFAULT_ROLE_ACCESS: Record<ActiveRole, ModulePermissions> = {
  admin: { ...EMPTY, comandas: "edit", postres: "edit", menu: "edit", caja: "edit", cierre: "edit", historico: "edit", pedidos: "edit", notas: "edit" },
  gerente_capitan: { ...EMPTY, comandas: "edit", postres: "edit", menu: "edit", caja: "edit", cierre: "edit", historico: "read", notas: "edit" },
  sous_chef: { ...EMPTY, comandas: "edit", postres: "edit", menu: "edit", caja: "edit", cierre: "edit", historico: "read", pedidos: "edit", notas: "edit" },
  hostess: { ...EMPTY, comandas: "edit", postres: "edit", menu: "read", caja: "edit", cierre: "edit", historico: "read" },
  cocinero: { ...EMPTY, comandas: "read", postres: "edit", menu: "read", pedidos: "edit" },
  mesero: { ...EMPTY, comandas: "read", postres: "edit", menu: "read" },
  pasteleria: { ...EMPTY, comandas: "read", postres: "edit", menu: "read", pedidos: "edit" },
  chef_firma: { ...EMPTY, historico: "read" },
};

export const EMPTY_ACCESS_DELEGATION: AccessDelegationConfig = { roles: {}, users: {} };

function isAccessLevel(value: unknown): value is AccessLevel {
  return value === "none" || value === "read" || value === "edit";
}

export function parseAccessDelegation(value: unknown): AccessDelegationConfig {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("La configuración de delegación de accesos no es válida.");
  }
  const raw = value as Record<string, unknown>;
  if ((raw.roles !== undefined && (!raw.roles || typeof raw.roles !== "object" || Array.isArray(raw.roles))) ||
      (raw.users !== undefined && (!raw.users || typeof raw.users !== "object" || Array.isArray(raw.users)))) {
    throw new Error("Las reglas por rol o persona tienen un formato inválido.");
  }
  const roles: RolePermissions = {};
  for (const role of ACCESS_ROLES) {
    const rawRole = (raw.roles as Record<string, unknown> | undefined)?.[role];
    if (rawRole === undefined) continue;
    if (!rawRole || typeof rawRole !== "object" || Array.isArray(rawRole)) {
      throw new Error(`Las reglas del rol ${role} no son válidas.`);
    }
    const permissions: Partial<ModulePermissions> = {};
    for (const moduleKey of ACCESS_MODULES) {
      const level = (rawRole as Record<string, unknown>)[moduleKey];
      if (level !== undefined) {
        if (!isAccessLevel(level)) throw new Error(`Permiso inválido para ${role} · ${moduleKey}.`);
        permissions[moduleKey] = level;
      }
    }
    roles[role] = permissions;
  }
  const users: UserPermissions = {};
  for (const [userId, rawUser] of Object.entries((raw.users ?? {}) as Record<string, unknown>)) {
    if (!rawUser || typeof rawUser !== "object" || Array.isArray(rawUser)) {
      throw new Error(`Las reglas individuales de ${userId} no son válidas.`);
    }
    const permissions: Partial<ModulePermissions> = {};
    for (const moduleKey of ACCESS_MODULES) {
      const level = (rawUser as Record<string, unknown>)[moduleKey];
      if (level !== undefined) {
        if (!isAccessLevel(level)) throw new Error(`Permiso individual inválido para ${moduleKey}.`);
        permissions[moduleKey] = level;
      }
    }
    users[userId] = permissions;
  }
  return { roles, users };
}

const RANK: Record<AccessLevel, number> = { none: 0, read: 1, edit: 2 };

export function getAccessLevel(
  config: AccessDelegationConfig,
  role: ActiveRole,
  userId: string,
  module: AccessModule
): AccessLevel {
  if (role === "admin") return "edit";
  if (role === "chef_firma") return module === "historico" ? "read" : "none";
  if (module === "notas" && !["gerente_capitan", "sous_chef"].includes(role)) return "none";
  const roleLevel = config.roles[role]?.[module] ?? DEFAULT_ROLE_ACCESS[role][module];
  const userLevel = config.users[userId]?.[module];
  if (!userLevel) return roleLevel;
  return RANK[userLevel] < RANK[roleLevel] ? userLevel : roleLevel;
}

export function getWorkspaceAccess(
  config: AccessDelegationConfig,
  role: ActiveRole,
  userId: string,
  delegationAvailable: boolean
): ModulePermissions {
  return Object.fromEntries(ACCESS_MODULES.map((module) => [
    module, delegationAvailable ? getAccessLevel(config, role, userId, module) : "none",
  ])) as ModulePermissions;
}

export function withRolePermission(
  config: AccessDelegationConfig,
  role: ActiveRole,
  module: AccessModule,
  level: AccessLevel
): AccessDelegationConfig {
  if (role === "admin" || role === "chef_firma" || (module === "notas" && !["gerente_capitan", "sous_chef"].includes(role))) return config;
  return { ...config, roles: { ...config.roles, [role]: { ...config.roles[role], [module]: level } } };
}

export function withUserPermission(
  config: AccessDelegationConfig,
  userId: string,
  module: AccessModule,
  level: UserAccessLevel
): AccessDelegationConfig {
  const current = { ...config.users[userId] };
  if (level === "inherit") delete current[module];
  else current[module] = level;
  const users = { ...config.users };
  if (Object.keys(current).length) users[userId] = current;
  else delete users[userId];
  return { ...config, users };
}
