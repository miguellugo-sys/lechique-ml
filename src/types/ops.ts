export const ACTIVE_ROLES = [
  "admin",
  "gerente_capitan",
  "sous_chef",
  "hostess",
  "cocinero",
  "mesero",
  "pasteleria",
  "chef_firma",
] as const;

export const REQUESTABLE_ROLES = [
  "hostess",
  "cocinero",
  "gerente_capitan",
  "sous_chef",
  "mesero",
  "pasteleria",
  "chef_firma",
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

export type OpsSection =
  | "comandas"
  | "postres"
  | "caja"
  | "cierre"
  | "historico"
  | "pedidos"
  | "menu";

export type DessertItemStatus = "pendiente" | "en_preparacion" | "listo";

export interface DessertBoardDish {
  id: string;
  menu_item_id?: string;
  nombre: string;
  estado: DessertItemStatus;
  listo_hora?: string | null;
  alergia_nota?: string | null;
}

export interface DessertBoardState {
  dishes: DessertBoardDish[];
  has_celebration?: boolean;
  nota_postre?: string | null;
  server_name?: string | null;
  updated_at?: string | null;
}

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

export interface GuestMenuChange {
  sort_order: number;
  original_dish: string;
  replacement_dish: string;
}

export interface GuestProfile {
  guest_label: string;
  allergy: string;
  changes: GuestMenuChange[];
}

export interface CancelledComanda {
  id: string;
  nombre: string;
  apellido: string;
  pax: number;
  hora: string;
  mesa: string;
  habitacion: string;
  categoria: string;
  motivo: "Baja en PDF OpenTable";
  cancelled_at: string;
}

export interface ShiftComanda {
  id: string;
  fecha: string;
  service_date?: string | null;
  turno: Turno;
  folio: string;
  mesa: string;
  huesped: string;
  hora?: string | null;
  categoria?: string | null;
  habitacion?: string | null;
  mesero?: string | null;
  descuento?: number | null;
  bebida?: string | null;
  bebida_monto?: number | null;
  barra?: string | null;
  vip_tags?: string[] | null;
  celebraciones?: string | null;
  guest_profiles?: GuestProfile[] | null;
  alergias_limpias?: string[] | null;
  cambios_aplicados?: number | null;
  sustituciones?: Record<string, string> | null;
  dessert_board?: DessertBoardState | null;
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
  isManual?: boolean;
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

export interface MenuItem {
  id: string;
  orden: number;
  seccion: string;
  platillo: string;
  alergenos?: string | null;
  descripcion: string | null;
  activo: boolean;
}

export interface AllergyTemplate {
  id: string;
  keyword: string;
  alergia_limpia: string;
  sustitucion_sugerida: string;
  sustituciones_por_tiempo?: Record<string, string> | null;
  activo: boolean;
}

export interface EventMenu {
  id: string;
  event_date: string;
  event_name: string;
  guest_chef: string;
  active: boolean;
}

export interface EventMenuItem {
  id: string;
  event_menu_id: string;
  orden: number;
  seccion: string;
  platillo: string;
  firma: string;
  alergenos?: string | null;
}

export type CashCategoria =
  | "HUESPED XCARET"
  | "PREFERENTE"
  | "EXTERNO"
  | "CASA DE LA PLAYA"
  | "CORTESIA"
  | "EVENTO";

export interface CashMesaRow {
  id: string;
  categoria: CashCategoria;
  nombre_huesped: string;
  hab: string;
  mesa: string;
  pax: number;
  discount_percent?: number;
  precio_manual: number;
  total_vino: number;
  concepto_bebida: string;
  mesero: string;
  needs_review?: boolean;
  estado?: "SENTADA" | "CANCELADA" | "NO_SHOW";
}

export interface CashExtraItem {
  id: string;
  huesped_mesa: string;
  concepto: string;
  monto: number;
}

export interface DailyCashReport {
  id?: string;
  fecha: string;
  turno: Turno;
  mesas_data: CashMesaRow[];
  maridajes: CashExtraItem[];
  botellas: CashExtraItem[];
  bar_premium: CashExtraItem[];
  cargos_extra: {
    privado: number;
    mesa_chef: number;
    no_show: number;
    cancelaciones?: number;
  };
  cortesias: CashExtraItem[];
  pax_total: number;
  total_alimentos: number;
  total_bebidas: number;
  total_general: number;
  updated_by?: string | null;
  updated_at?: string;
}

export interface DailyClosure {
  id?: string;
  fecha: string;
  comensales_pax: number;
  venta_alimentos: number;
  venta_bebidas: number;
  no_shows: number;
  ocupacion_pct: number;
  cocineros_a: number;
  cocineros_b: number;
  cocineros_c: number;
  chef_turno: string;
  gerente_turno: string;
  bitacora: string;
  table_timings_summary?: unknown;
  evidencia_url: string | null;
  evidence_photos?: string[] | null;
  created_by?: string | null;
  updated_at?: string;
}
