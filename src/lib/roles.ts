import { APP_ROLES, type AppRole, type ComandaEstado, type Turno } from "@/types/ops";

export const ROLE_META: Record<
  AppRole,
  {
    label: string;
    description: string;
  }
> = {
  admin: {
    label: "Admin",
    description: "Control total de operación, comandas, PDFs y auditoría.",
  },
  gerencia: {
    label: "Gerencia",
    description: "Supervisión de turnos, edición y eliminación de comandas.",
  },
  hostess_caja: {
    label: "Hostess / Caja",
    description: "Carga manual de comandas, importación de PDF y cierre.",
  },
  cocina: {
    label: "Cocina",
    description: "Actualización de estados de preparación y pase.",
  },
  lectura: {
    label: "Lectura",
    description: "Consulta en tiempo real de comandas y bitácora.",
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

export function normalizeRole(value: unknown): AppRole {
  if (typeof value === "string" && (APP_ROLES as readonly string[]).includes(value)) {
    return value as AppRole;
  }
  return "lectura";
}

export function canCreateComanda(role: AppRole): boolean {
  return role === "admin" || role === "gerencia" || role === "hostess_caja";
}

export function canUploadPdf(role: AppRole): boolean {
  return role === "admin" || role === "gerencia" || role === "hostess_caja";
}

export function canUpdateEstado(role: AppRole): boolean {
  return (
    role === "admin" ||
    role === "gerencia" ||
    role === "hostess_caja" ||
    role === "cocina"
  );
}

export function canDeleteComanda(role: AppRole): boolean {
  return role === "admin" || role === "gerencia";
}
