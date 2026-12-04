import {
  ACTIVE_ROLES,
  APP_ROLES,
  type ActiveRole,
  type AppRole,
  type ComandaEstado,
  type Turno,
} from "@/types/ops";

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

export function isLeadershipRole(role: ActiveRole): boolean {
  return (
    role === "admin" || role === "gerente_capitan" || role === "sous_chef"
  );
}

export function isRestrictedPaxRole(role: ActiveRole): boolean {
  return role === "cocinero" || role === "mesero";
}

export function hasFullComandasAccess(role: ActiveRole): boolean {
  return isLeadershipRole(role) || role === "hostess";
}

export function canDeleteComanda(role: ActiveRole): boolean {
  return isLeadershipRole(role);
}
