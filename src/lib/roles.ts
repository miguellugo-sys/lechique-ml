import {
  ACTIVE_ROLES,
  APP_ROLES,
  type ActiveRole,
  type AppRole,
  type ComandaEstado,
  type Turno,
} from "@/types/ops";

export type RoleQuotas = Record<ActiveRole, number>;

export const DEFAULT_ROLE_QUOTAS: RoleQuotas = {
  admin: 1,
  sous_chef: 1,
  gerente_capitan: 3,
  hostess: 2,
  cocinero: 15,
  mesero: 15,
  pasteleria: 1,
  chef_firma: 1,
};

export function mergeRoleQuotas(
  raw?: Partial<Record<string, unknown>> | null
): RoleQuotas {
  const next: RoleQuotas = { ...DEFAULT_ROLE_QUOTAS };
  if (!raw || typeof raw !== "object") return next;

  for (const role of ACTIVE_ROLES) {
    const val = Number(raw[role]);
    if (Number.isFinite(val) && val >= 0) {
      next[role] = role === "admin" ? Math.max(1, Math.round(val)) : Math.round(val);
    }
  }
  return next;
}

export const ROLE_META: Record<
  AppRole,
  {
    label: string;
    description: string;
  }
> = {
  admin: {
    label: "Admin",
    description:
      "Acceso total a /comandas, gestión de equipo en /admin y auditoría.",
  },
  gerente_capitan: {
    label: "Gerente / Capitán",
    description:
      "Acceso completo a /comandas, edición, PDFs y bitácora operativa.",
  },
  sous_chef: {
    label: "Sous Chef",
    description:
      "Acceso completo a /comandas, edición, PDFs y bitácora operativa.",
  },
  hostess: {
    label: "Hostess",
    description:
      "Acceso completo a /comandas, carga manual, PDFs y control de mesas.",
  },
  cocinero: {
    label: "Cocinero",
    description:
      "Vista de solo lectura para PAX del día actual y PAX futuros.",
  },
  mesero: {
    label: "Mesero",
    description:
      "Vista de solo lectura para PAX del día actual y PAX futuros.",
  },
  pasteleria: {
    label: "Pastelería",
    description:
      "Comandero virtual de repostería (Postres) y vista operativa de PAX.",
  },
  chef_firma: {
    label: "Chef Firma",
    description: "Consulta ejecutiva de Analítica e Histórico, sin edición.",
  },
  pendiente: {
    label: "Pendiente",
    description: "Cuenta registrada en espera de aprobación por Administración.",
  },
};

export const TURNO_LABELS: Record<Turno, string> = {
  comida: "Comida",
  cena: "Cena",
  evento_privado: "Evento privado",
};

export const ESTADO_LABELS: Record<ComandaEstado, string> = {
  pendiente: "Pendiente",
  en_preparacion: "En preparación",
  servida: "Servida",
  cerrada: "Cerrada",
};

export function isActiveRole(value: unknown): value is ActiveRole {
  return (
    typeof value === "string" &&
    (ACTIVE_ROLES as readonly string[]).includes(value)
  );
}

export function isAppRole(value: unknown): value is AppRole {
  return (
    typeof value === "string" &&
    (APP_ROLES as readonly string[]).includes(value)
  );
}

export function isAdminRole(role: ActiveRole): boolean {
  return role === "admin";
}

export function isLeadershipRole(role: ActiveRole): boolean {
  if (role === "admin") return true;
  return role === "gerente_capitan" || role === "sous_chef";
}

export function canAccessWarehouse(role: ActiveRole): boolean {
  return role === "admin" || role === "sous_chef" || role === "cocinero";
}

export function isRestrictedPaxRole(role: ActiveRole): boolean {
  if (role === "admin") return false;
  return role === "cocinero" || role === "mesero" || role === "pasteleria";
}

export function canAccessPostres(role: ActiveRole): boolean {
  return (
    role === "admin" ||
    role === "sous_chef" ||
    role === "gerente_capitan" ||
    role === "cocinero" ||
    role === "hostess" ||
    role === "mesero" ||
    role === "pasteleria"
  );
}

export function hasFullComandasAccess(role: ActiveRole): boolean {
  if (role === "admin") return true;
  return isLeadershipRole(role) || role === "hostess";
}

export function canDeleteComanda(role: ActiveRole): boolean {
  if (role === "admin") return true;
  return isLeadershipRole(role);
}

export function canManageQuotas(role: ActiveRole): boolean {
  if (role === "admin") return true;
  return false;
}
