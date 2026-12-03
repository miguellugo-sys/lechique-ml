export const ACTIVE_ROLES = [
  "admin",
  "gerente_capitan",
  "hostess",
  "cocinero",
  "mesero",
] as const;

export const REQUESTABLE_ROLES = [
  "hostess",
  "cocinero",
  "gerente_capitan",
  "mesero",
] as const;

export const APP_ROLES = [...ACTIVE_ROLES, "pendiente"] as const;

export type ActiveRole = (typeof ACTIVE_ROLES)[number];
export type RequestableRole = (typeof REQUESTABLE_ROLES)[number];
export type AppRole = (typeof APP_ROLES)[number];

export const TURNOS = ["comida", "cena", "evento_privado"] as const;
export type Turno = (typeof TURNOS)[number];

export const COMANDA_ESTADOS = [
  "pendiente",
  "en_preparacion",
  "servida",
  "cerrada",
] as const;
export type ComandaEstado = (typeof COMANDA_ESTADOS)[number];

export interface UserProfile {
  id: string;
  email: string;
  nombre: string | null;
  role: ActiveRole;
}

export interface ProfileRow {
  id: string;
  email: string;
  nombre: string | null;
  requested_role: string | null;
  role: AppRole;
  created_at: string;
}

export interface ShiftComanda {
  id: string;
  fecha: string;
  turno: Turno;
  folio: string;
  mesa: string;
  huesped: string;
  pax: number;
  estado: ComandaEstado;
  origen: "manual" | "pdf_import";
  pdf_url?: string | null;
  pdf_path?: string | null;
  pdf_nombre: string | null;
  notas: string | null;
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditLog {
  id: string;
  actor_id: string | null;
  actor_email: string;
  actor_role: AppRole;
  action: string;
  entity: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface PresenceUser {
  user_id: string;
  email: string;
  nombre: string | null;
  role: ActiveRole;
  online_at: string;
  current_filter?: string;
}
