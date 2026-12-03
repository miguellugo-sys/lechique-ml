export const APP_ROLES = [
  "admin",
  "gerencia",
  "hostess_caja",
  "cocina",
  "lectura",
] as const;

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
  full_name: string | null;
  role: AppRole;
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
  pdf_path: string | null;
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
  full_name: string | null;
  role: AppRole;
  online_at: string;
  current_filter?: string;
}
