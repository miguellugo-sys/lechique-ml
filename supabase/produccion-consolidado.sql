-- =============================================================================
-- LE CHIQUE STUDIO (lechique-ops) · SCRIPT MAESTRO CONSOLIDADO DE PRODUCCIÓN
-- =============================================================================
-- 100% Idempotente: se puede ejecutar completo una o múltiples veces en el
-- SQL Editor de Supabase sin conflictos, sin perder datos y sin romper
-- dependencias de RLS sobre public.has_module_access.
-- =============================================================================

begin;

-- =============================================================================
-- 1. TABLAS BASE Y ASEGURAMIENTO IDEMPOTENTE DE COLUMNAS
-- =============================================================================

-- 1.1 Perfiles de usuario
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  nombre text,
  requested_role text,
  role text not null default 'pendiente',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists email text,
  add column if not exists nombre text,
  add column if not exists requested_role text,
  add column if not exists role text not null default 'pendiente',
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (
  role in (
    'admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero',
    'mesero', 'pasteleria', 'chef_firma', 'pendiente'
  )
);

-- 1.2 Registro de accesos e inicios de sesión (login_logs)
create table if not exists public.login_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  email text not null default '',
  full_name text,
  role text,
  event_type text not null default 'login' check (event_type in ('login', 'logout')),
  timezone text default 'America/Cancun',
  logged_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

alter table public.login_logs
  add column if not exists user_id uuid references auth.users (id) on delete set null,
  add column if not exists email text not null default '',
  add column if not exists full_name text,
  add column if not exists role text,
  add column if not exists event_type text not null default 'login',
  add column if not exists timezone text default 'America/Cancun',
  add column if not exists logged_at timestamptz not null default now(),
  add column if not exists created_at timestamptz not null default now();

create index if not exists login_logs_logged_at_idx on public.login_logs (logged_at desc);
create index if not exists login_logs_user_id_idx on public.login_logs (user_id);

-- 1.3 Configuración dinámica de la aplicación (app_settings)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings
  add column if not exists value jsonb not null default '{}'::jsonb,
  add column if not exists updated_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

insert into public.app_settings (key, value)
values (
  'role_quotas',
  '{"admin":1,"sous_chef":1,"gerente_capitan":3,"hostess":2,"cocinero":15,"mesero":15,"pasteleria":2,"chef_firma":1}'::jsonb
)
on conflict (key) do nothing;

-- 1.4 Bitácora de auditoría (audit_logs)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users (id) on delete set null,
  actor_email text not null default '',
  actor_role text not null default '',
  action text not null,
  entity text not null default 'shift_comandas',
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs
  add column if not exists actor_id uuid references auth.users (id) on delete set null,
  add column if not exists actor_email text not null default '',
  add column if not exists actor_role text not null default '',
  add column if not exists action text,
  add column if not exists entity text not null default 'shift_comandas',
  add column if not exists entity_id text,
  add column if not exists details jsonb not null default '{}'::jsonb,
  add column if not exists created_at timestamptz not null default now();

create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);

-- 1.5 Pase & Comandas / Postres / Cronómetros (shift_comandas)
create table if not exists public.shift_comandas (
  id uuid primary key default gen_random_uuid(),
  fecha date not null default current_date,
  service_date date,
  turno text not null default 'cena',
  folio text not null default 'TURNO',
  mesa text not null default 'S/M',
  huesped text not null default 'Turno operativo',
  hora text,
  categoria text default 'HUÉSPED XCARET',
  habitacion text,
  mesero text,
  descuento integer,
  bebida text,
  bebida_monto numeric(12, 2),
  barra text,
  vip_tags jsonb not null default '[]'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  comandas jsonb default '[]'::jsonb,
  comandas_data jsonb default '[]'::jsonb,
  reservas jsonb default '[]'::jsonb,
  items jsonb default '[]'::jsonb,
  reservations jsonb default '[]'::jsonb,
  data jsonb default '[]'::jsonb,
  report_data jsonb,
  cancelled_comandas jsonb not null default '[]'::jsonb,
  dessert_board jsonb default '{}'::jsonb,
  table_timers jsonb not null default '{}'::jsonb,
  celebraciones text,
  guest_profiles jsonb not null default '[]'::jsonb,
  alergias_limpias text[] default '{}',
  cambios_aplicados integer not null default 0,
  sustituciones jsonb not null default '{}'::jsonb,
  pax integer not null default 2,
  estado text not null default 'pendiente',
  origen text not null default 'manual',
  pdf_url text,
  pdf_path text,
  pdf_nombre text,
  notas text,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.shift_comandas
  add column if not exists fecha date default current_date,
  add column if not exists service_date date,
  add column if not exists shift_date date,
  add column if not exists turno text default 'cena',
  add column if not exists shift text,
  add column if not exists folio text default 'TURNO',
  add column if not exists mesa text default 'S/M',
  add column if not exists huesped text default 'Turno operativo',
  add column if not exists hora text,
  add column if not exists categoria text default 'HUÉSPED XCARET',
  add column if not exists habitacion text,
  add column if not exists mesero text,
  add column if not exists descuento integer,
  add column if not exists bebida text,
  add column if not exists bebida_monto numeric(12, 2),
  add column if not exists barra text,
  add column if not exists vip_tags jsonb not null default '[]'::jsonb,
  add column if not exists payload jsonb not null default '{}'::jsonb,
  add column if not exists comandas jsonb,
  add column if not exists comandas_data jsonb,
  add column if not exists reservas jsonb,
  add column if not exists items jsonb default '[]'::jsonb,
  add column if not exists reservations jsonb default '[]'::jsonb,
  add column if not exists data jsonb default '[]'::jsonb,
  add column if not exists report_data jsonb,
  add column if not exists cancelled_comandas jsonb not null default '[]'::jsonb,
  add column if not exists dessert_board jsonb,
  add column if not exists table_timers jsonb not null default '{}'::jsonb,
  add column if not exists celebraciones text,
  add column if not exists guest_profiles jsonb not null default '[]'::jsonb,
  add column if not exists alergias_limpias text[] default '{}',
  add column if not exists cambios_aplicados integer not null default 0,
  add column if not exists sustituciones jsonb not null default '{}'::jsonb,
  add column if not exists pax integer not null default 2,
  add column if not exists estado text not null default 'pendiente',
  add column if not exists origen text not null default 'manual',
  add column if not exists pdf_url text,
  add column if not exists pdf_path text,
  add column if not exists pdf_nombre text,
  add column if not exists notas text,
  add column if not exists created_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_by_name text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

alter table public.shift_comandas alter column turno set default 'cena';
alter table public.shift_comandas alter column folio set default 'TURNO';
alter table public.shift_comandas alter column mesa set default 'S/M';
alter table public.shift_comandas alter column huesped set default 'Turno operativo';

create index if not exists shift_comandas_fecha_turno_idx on public.shift_comandas (fecha, turno);
create index if not exists shift_comandas_service_date_turno_idx on public.shift_comandas (service_date, turno);

-- 1.6 Ingeniería de Menú, Alergias y Menús de Evento
create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  orden numeric not null default 1,
  seccion text not null default 'Degustación',
  platillo text not null,
  alergenos text,
  descripcion text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.menu_items
  add column if not exists orden numeric not null default 1,
  add column if not exists seccion text not null default 'Degustación',
  add column if not exists platillo text,
  add column if not exists alergenos text,
  add column if not exists descripcion text,
  add column if not exists activo boolean not null default true,
  add column if not exists created_at timestamptz not null default now();

create table if not exists public.allergy_templates (
  id uuid primary key default gen_random_uuid(),
  keyword text not null,
  alergia_limpia text not null default '',
  sustitucion_sugerida text not null default '',
  sustituciones_por_tiempo jsonb not null default '{}'::jsonb,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.allergy_templates
  add column if not exists keyword text,
  add column if not exists alergia_limpia text not null default '',
  add column if not exists sustitucion_sugerida text not null default '',
  add column if not exists sustituciones_por_tiempo jsonb not null default '{}'::jsonb,
  add column if not exists activo boolean not null default true,
  add column if not exists created_at timestamptz not null default now();

create table if not exists public.event_menus (
  id uuid primary key default gen_random_uuid(),
  event_date date not null unique,
  event_name text not null,
  guest_chef text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.event_menus
  add column if not exists event_date date,
  add column if not exists event_name text,
  add column if not exists guest_chef text not null default '',
  add column if not exists active boolean not null default true,
  add column if not exists created_at timestamptz not null default now();

create table if not exists public.event_menu_items (
  id uuid primary key default gen_random_uuid(),
  event_menu_id uuid not null references public.event_menus (id) on delete cascade,
  orden numeric not null default 1,
  seccion text not null default 'Degustación',
  platillo text not null,
  firma text not null default 'Le Chique',
  alergenos text
);

alter table public.event_menu_items
  add column if not exists event_menu_id uuid references public.event_menus (id) on delete cascade,
  add column if not exists orden numeric not null default 1,
  add column if not exists seccion text not null default 'Degustación',
  add column if not exists platillo text,
  add column if not exists firma text not null default 'Le Chique',
  add column if not exists alergenos text;

-- 1.7 Caja del Turno (daily_cash_reports)
create table if not exists public.daily_cash_reports (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  service_date date,
  shift_date date,
  fecha_cierre date,
  fecha_servicio date,
  turno text not null default 'cena',
  mesas_data jsonb not null default '[]'::jsonb,
  maridajes jsonb not null default '[]'::jsonb,
  botellas jsonb not null default '[]'::jsonb,
  bar_premium jsonb not null default '[]'::jsonb,
  cargos_extra jsonb not null default '{"privado": 0, "mesa_chef": 0, "no_show": 0}'::jsonb,
  cortesias jsonb not null default '[]'::jsonb,
  report_data jsonb,
  pax_total integer not null default 0,
  total_alimentos numeric not null default 0,
  total_bebidas numeric not null default 0,
  total_general numeric not null default 0,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (fecha, turno)
);

alter table public.daily_cash_reports
  add column if not exists fecha date,
  add column if not exists service_date date,
  add column if not exists shift_date date,
  add column if not exists fecha_cierre date,
  add column if not exists fecha_servicio date,
  add column if not exists turno text not null default 'cena',
  add column if not exists mesas_data jsonb not null default '[]'::jsonb,
  add column if not exists maridajes jsonb not null default '[]'::jsonb,
  add column if not exists botellas jsonb not null default '[]'::jsonb,
  add column if not exists bar_premium jsonb not null default '[]'::jsonb,
  add column if not exists cargos_extra jsonb not null default '{"privado": 0, "mesa_chef": 0, "no_show": 0}'::jsonb,
  add column if not exists cortesias jsonb not null default '[]'::jsonb,
  add column if not exists report_data jsonb,
  add column if not exists pax_total integer not null default 0,
  add column if not exists total_alimentos numeric not null default 0,
  add column if not exists total_bebidas numeric not null default 0,
  add column if not exists total_general numeric not null default 0,
  add column if not exists updated_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

-- 1.8 Cierre Diario (daily_closures)
create table if not exists public.daily_closures (
  id uuid primary key default gen_random_uuid(),
  fecha date not null unique,
  service_date date,
  shift_date date,
  fecha_cierre date,
  fecha_servicio date,
  comensales_pax integer not null default 0,
  venta_alimentos numeric not null default 0,
  venta_bebidas numeric not null default 0,
  no_shows integer not null default 0,
  ocupacion_pct numeric not null default 0,
  cocineros_a integer not null default 0,
  cocineros_b integer not null default 0,
  cocineros_c integer not null default 0,
  chef_turno text not null default '',
  gerente_turno text not null default '',
  bitacora text not null default '',
  evidencia_url text,
  evidence_photos jsonb default '[]'::jsonb,
  fotos_evidencia jsonb default '[]'::jsonb,
  table_timings_summary jsonb,
  report_data jsonb,
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.daily_closures
  add column if not exists fecha date,
  add column if not exists service_date date,
  add column if not exists shift_date date,
  add column if not exists fecha_cierre date,
  add column if not exists fecha_servicio date,
  add column if not exists comensales_pax integer not null default 0,
  add column if not exists venta_alimentos numeric not null default 0,
  add column if not exists venta_bebidas numeric not null default 0,
  add column if not exists no_shows integer not null default 0,
  add column if not exists ocupacion_pct numeric not null default 0,
  add column if not exists cocineros_a integer not null default 0,
  add column if not exists cocineros_b integer not null default 0,
  add column if not exists cocineros_c integer not null default 0,
  add column if not exists chef_turno text not null default '',
  add column if not exists gerente_turno text not null default '',
  add column if not exists bitacora text not null default '',
  add column if not exists evidencia_url text,
  add column if not exists evidence_photos jsonb default '[]'::jsonb,
  add column if not exists fotos_evidencia jsonb default '[]'::jsonb,
  add column if not exists table_timings_summary jsonb,
  add column if not exists report_data jsonb,
  add column if not exists created_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

-- 1.9 Notas de Junta de Lunes (monday_meeting_notes)
create table if not exists public.monday_meeting_notes (
  id uuid primary key default gen_random_uuid(),
  meeting_date date not null check (extract(isodow from meeting_date) = 1),
  author_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  detail text not null default '',
  priority text not null default 'normal' check (priority in ('normal', 'importante', 'urgente')),
  is_discussed boolean not null default false,
  moderator_followup text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists monday_meeting_notes_date_author_idx
  on public.monday_meeting_notes (meeting_date, author_id);

-- 1.10 Modo Domingo / Lucky Day (sunday_luck_catalog, sunday_luck_round, sunday_luck_draws)
create table if not exists public.sunday_luck_catalog (
  luck_key text primary key,
  luck_text text not null,
  luck_tag text not null check (luck_tag in ('suerte', 'mision'))
);

insert into public.sunday_luck_catalog (luck_key, luck_text, luck_tag)
select md5(lower(trim(idea.text))), idea.text, idea.tag
from (values
  ('suerte', 'Descansar también es parte de hacer las cosas bien.'),
  ('suerte', 'Hoy tu único pendiente puede ser disfrutar el momento.'),
  ('suerte', 'La pausa de hoy le dará aire a todo lo que viene.'),
  ('suerte', 'Te ganaste una mesa sin comandas y sin prisas.'),
  ('suerte', 'Tu energía merece el mismo cuidado que das a los demás.'),
  ('suerte', 'La semana salió adelante gracias a manos como las tuyas.'),
  ('suerte', 'Hoy el tiempo está de tu lado: úsalo a tu ritmo.'),
  ('suerte', 'Un buen descanso también es una forma de celebrar.'),
  ('suerte', 'Que hoy alguien más se encargue de los platos.'),
  ('suerte', 'Las mejores ideas también nacen cuando bajas el ritmo.'),
  ('suerte', 'No necesitas hacer más para merecer un día tranquilo.'),
  ('suerte', 'Tu próxima gran semana empieza con una buena pausa.'),
  ('suerte', 'Hay mucho que celebrar en todo lo que lograste.'),
  ('suerte', 'Hoy cambia el servicio por algo que te haga sonreír.'),
  ('suerte', 'Una tarde sin reloj puede ser el mejor plan.'),
  ('suerte', 'Respira: por hoy, los fuegos pueden esperar.'),
  ('mision', 'Ve sin prisa a Pizca de Sal, come rico y disfruta estar del otro lado de la mesa.'),
  ('mision', 'Visita Bendita Costilla en Playa del Carmen, come a gusto y brinda por la semana que salió adelante.'),
  ('mision', 'Date una escapada tranquila a Sinónimo en Playa y pide lo que más se te antoje de la carta.'),
  ('mision', 'Cura la semana intensa con una orden completa en Tacos El Rey, en Playa, sin mirar el reloj.'),
  ('mision', 'Cierra la tarde con un antojo dulce en Mini Hotcakes Morita, en Playa del Carmen.'),
  ('mision', 'Ve al restaurante que te recomendó un compañero durante la semana.'),
  ('mision', 'Mira esa película pendiente sin tocar el celular.'),
  ('mision', 'Duerme sin alarma y deja que tu cuerpo marque el ritmo.'),
  ('mision', 'Camina cerca del mar al atardecer en Playa del Carmen.'),
  ('mision', 'Invita un café o postre a alguien especial sin hablar de trabajo.'),
  ('mision', 'Prepara un desayuno largo con tu música favorita.'),
  ('mision', 'Lee unas páginas en un lugar tranquilo.'),
  ('mision', 'Pasa una tarde de juegos con alguien que quieres.'),
  ('mision', 'Descubre un parque o un rincón verde cerca de casa.'),
  ('mision', 'Escucha un disco completo sin hacer otra cosa.'),
  ('mision', 'Disfruta una siesta sin ponerle duración.'),
  ('mision', 'Elige un café nuevo y pide algo que nunca hayas probado.'),
  ('mision', 'Dedica una hora a ese pasatiempo que siempre queda para después.'),
  ('mision', 'Da un paseo sin destino y vuelve cuando te apetezca.')
) as idea(tag, text)
on conflict (luck_key) do nothing;

create table if not exists public.sunday_luck_round (
  singleton boolean primary key default true check (singleton),
  round_number bigint not null default 1 check (round_number > 0)
);
insert into public.sunday_luck_round (singleton) values (true) on conflict do nothing;

create table if not exists public.sunday_luck_draws (
  id uuid primary key default gen_random_uuid(),
  draw_date date not null check (extract(isodow from draw_date) = 7),
  luck_key text not null,
  luck_text text not null,
  luck_tag text not null check (luck_tag in ('suerte', 'mision')),
  drawn_by uuid not null references auth.users (id),
  drawn_by_name text not null,
  is_active boolean not null default true,
  round_number bigint not null,
  created_at timestamptz not null default now()
);
create unique index if not exists sunday_luck_active_user_idx
  on public.sunday_luck_draws (draw_date, drawn_by) where is_active;
create unique index if not exists sunday_luck_active_key_idx
  on public.sunday_luck_draws (draw_date, luck_key) where is_active;
create index if not exists sunday_luck_round_key_idx
  on public.sunday_luck_draws (round_number, luck_key);

-- 1.11 Pedidos de Almacén, Cobertura, Importes SAP y Alertas de Desabasto
create table if not exists public.warehouse_orders (
  id uuid primary key default gen_random_uuid(),
  order_date date not null default (now() at time zone 'America/Cancun')::date,
  loaded_date date not null default (now() at time zone 'America/Cancun')::date,
  delivery_date date,
  coverage_start date,
  coverage_end date,
  coverage_days integer default 2,
  order_total_amount numeric(12, 2),
  delivered_total_amount numeric(12, 2),
  archived_at timestamptz,
  photo_path text not null,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  title text not null default '',
  area text not null default '',
  notes text not null default ''
);

alter table public.warehouse_orders
  add column if not exists order_date date default (now() at time zone 'America/Cancun')::date,
  add column if not exists loaded_date date,
  add column if not exists delivery_date date,
  add column if not exists coverage_start date,
  add column if not exists coverage_end date,
  add column if not exists coverage_days integer default 2,
  add column if not exists order_total_amount numeric(12, 2),
  add column if not exists delivered_total_amount numeric(12, 2),
  add column if not exists archived_at timestamptz,
  add column if not exists photo_path text,
  add column if not exists created_by uuid references auth.users (id),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists title text not null default '',
  add column if not exists area text not null default '',
  add column if not exists notes text not null default '';

alter table public.warehouse_orders
  alter column loaded_date set default ((now() at time zone 'America/Cancun')::date),
  alter column coverage_days set default 2;

create table if not exists public.warehouse_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.warehouse_orders (id) on delete cascade,
  product_name text not null,
  item_name text,
  name text,
  normalized_name text not null default '',
  requested_qty numeric check (requested_qty >= 0),
  unit text not null default '',
  status text not null default 'PENDIENTE',
  partial_note text,
  status_note text,
  received_qty text,
  unit_price numeric(12, 2),
  line_total numeric(12, 2),
  material_code text,
  segment text,
  checked_by_name text,
  checked_at timestamptz,
  created_at timestamptz not null default now()
);

-- La ausencia histórica de unit_price se conserva como NULL (no cero) antes de fijar default
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'warehouse_order_items'
      and column_name = 'unit_price'
  ) then
    alter table public.warehouse_order_items add column unit_price numeric(12, 2);
  end if;
end;
$$;

alter table public.warehouse_order_items
  add column if not exists product_name text,
  add column if not exists item_name text,
  add column if not exists name text,
  add column if not exists normalized_name text not null default '',
  add column if not exists requested_qty numeric,
  add column if not exists unit text not null default '',
  add column if not exists status text not null default 'PENDIENTE',
  add column if not exists partial_note text,
  add column if not exists status_note text,
  add column if not exists received_qty text,
  add column if not exists line_total numeric(12, 2),
  add column if not exists material_code text,
  add column if not exists segment text,
  add column if not exists checked_by_name text,
  add column if not exists checked_at timestamptz,
  add column if not exists created_at timestamptz not null default now();

alter table public.warehouse_order_items alter column unit_price set default 0;
alter table public.warehouse_order_items alter column normalized_name set default '';
alter table public.warehouse_order_items alter column unit set default '';
alter table public.warehouse_order_items alter column status set default 'PENDIENTE';

alter table public.warehouse_order_items
  drop constraint if exists warehouse_order_items_status_check;
alter table public.warehouse_order_items
  add constraint warehouse_order_items_status_check
  check (status in ('PENDIENTE', 'ENTREGADO', 'SIN_EXISTENCIA', 'PARCIAL'));

create index if not exists warehouse_items_order_idx on public.warehouse_order_items (order_id);
create index if not exists warehouse_items_name_idx on public.warehouse_order_items (normalized_name);

create table if not exists public.admin_stockout_alerts (
  id uuid primary key default gen_random_uuid(),
  normalized_name text not null unique,
  product_name text not null,
  occurrences integer not null,
  missing_dates date[] not null,
  status text not null default 'ACTIVA' check (status in ('ACTIVA', 'ACLARADA')),
  updated_at timestamptz not null default now(),
  clarified_by uuid references auth.users (id),
  clarified_at timestamptz
);

create table if not exists public.warehouse_stockout_events (
  item_id uuid primary key references public.warehouse_order_items (id) on delete cascade,
  order_id uuid not null references public.warehouse_orders (id) on delete cascade,
  normalized_name text not null,
  order_date date not null,
  recorded_at timestamptz not null default now()
);

-- =============================================================================
-- 2. FUNCIONES NÚCLEO DE PERMISOS DELEGADOS (SIN DROP PARA CUIDAR DEPENDENCIAS)
-- =============================================================================

create or replace function public.current_module_access_level(p_module text)
returns text
language plpgsql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
declare
  v_role text;
  v_settings jsonb;
  v_default text := 'none';
  v_role_level text;
  v_user_level text;
begin
  if auth.uid() is null or p_module not in (
    'comandas', 'postres', 'menu', 'caja', 'cierre', 'historico', 'pedidos', 'notas'
  ) then
    return 'none';
  end if;

  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null then return 'none'; end if;
  if v_role = 'admin' then return 'edit'; end if;
  if v_role = 'chef_firma' then
    return case when p_module = 'historico' then 'read' else 'none' end;
  end if;
  if p_module = 'notas' and v_role not in ('gerente_capitan', 'sous_chef') then
    return 'none';
  end if;

  v_default := case
    when v_role in ('gerente_capitan', 'sous_chef') and p_module in
      ('comandas', 'postres', 'menu', 'caja', 'cierre', 'notas') then 'edit'
    when v_role in ('gerente_capitan', 'sous_chef') and p_module = 'historico' then 'read'
    when v_role = 'sous_chef' and p_module = 'pedidos' then 'edit'
    when v_role = 'hostess' and p_module in ('comandas', 'postres', 'caja', 'cierre') then 'edit'
    when v_role = 'hostess' and p_module in ('menu', 'historico') then 'read'
    when v_role = 'cocinero' and p_module in ('postres', 'pedidos') then 'edit'
    when v_role = 'cocinero' and p_module in ('comandas', 'menu') then 'read'
    when v_role = 'pasteleria' and p_module = 'pedidos' then 'edit'
    when v_role in ('mesero', 'pasteleria') and p_module = 'postres' then 'edit'
    when v_role in ('mesero', 'pasteleria') and p_module in ('comandas', 'menu') then 'read'
    else 'none'
  end;

  select value into v_settings
    from public.app_settings
    where key = 'ops_access_delegation';

  v_role_level := v_settings #>> array['roles', v_role, p_module];
  if v_role_level is null or v_role_level not in ('none', 'read', 'edit') then
    v_role_level := v_default;
  end if;

  v_user_level := v_settings #>> array['users', auth.uid()::text, p_module];
  if v_user_level is null or v_user_level not in ('none', 'read', 'edit') then
    return v_role_level;
  end if;

  if v_user_level = 'none' or v_role_level = 'none' then return 'none'; end if;
  if v_user_level = 'read' or v_role_level = 'read' then return 'read'; end if;
  return 'edit';
end;
$$;

create or replace function public.has_module_access(p_module text, p_required text default 'read')
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select case p_required
    when 'read' then public.current_module_access_level(p_module) in ('read', 'edit')
    when 'edit' then public.current_module_access_level(p_module) = 'edit'
    else false
  end;
$$;

revoke all on function public.current_module_access_level(text) from public;
revoke all on function public.has_module_access(text, text) from public;
grant execute on function public.current_module_access_level(text) to authenticated;
grant execute on function public.has_module_access(text, text) to authenticated;

create or replace function public.get_ops_access_delegation()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
declare
  v_role text;
  v_value jsonb := '{}'::jsonb;
  v_updated_at timestamptz;
begin
  if auth.uid() is null then
    return jsonb_build_object('roles', '{}'::jsonb, 'users', '{}'::jsonb);
  end if;
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null then
    return jsonb_build_object('roles', '{}'::jsonb, 'users', '{}'::jsonb);
  end if;
  select value, updated_at into v_value, v_updated_at
    from public.app_settings where key = 'ops_access_delegation';
  v_value := coalesce(v_value, '{}'::jsonb);

  if v_role <> 'admin' then
    v_value := jsonb_build_object(
      'roles', coalesce(v_value->'roles', '{}'::jsonb),
      'users', case
        when v_value->'users' ? auth.uid()::text
          then jsonb_build_object(auth.uid()::text, v_value->'users'->auth.uid()::text)
        else '{}'::jsonb
      end
    );
  end if;
  return v_value || jsonb_build_object('updated_at', v_updated_at);
end;
$$;

revoke all on function public.get_ops_access_delegation() from public, anon;
grant execute on function public.get_ops_access_delegation() to authenticated;

create or replace function public.normalize_warehouse_name(value text)
returns text
language sql
immutable
strict
as $$
  select trim(regexp_replace(
    regexp_replace(
      regexp_replace(translate(lower(value), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', ' ', 'g'),
      '([a-z]+)ones\M', '\1on', 'g'),
    '([aeiou])s\M', '\1', 'g'));
$$;

-- Validador canónico de los 6 tiempos oficiales de Pastelería Le Chique
create or replace function public.is_official_lechique_dessert(p_name text, p_menu_item_id text default null)
returns boolean
language sql
stable
set search_path = pg_catalog, public
as $$
  with norm as (
    select trim(regexp_replace(
      translate(lower(coalesce(p_name, '')), 'áéíóúüñ', 'aeiouun'),
      '\s+', ' ', 'g'
    )) as txt
  )
  select
    not exists (
      select 1 from public.menu_items m
      where p_menu_item_id is not null
        and m.id::text = p_menu_item_id
        and (
          m.seccion ~* '\m(botanas?|entrantes?|salad[oa]s?|entradas?|mar|principales?|platos?\s+fuertes?|tierra)\M'
          or m.platillo ~* '(escamoles|chileatole|donita)'
        )
    )
    and not exists (
      select 1 from public.event_menu_items em
      where p_menu_item_id is not null
        and em.id::text = p_menu_item_id
        and (
          em.seccion ~* '\m(botanas?|entrantes?|salad[oa]s?|entradas?|mar|principales?|platos?\s+fuertes?|tierra)\M'
          or em.platillo ~* '(escamoles|chileatole|donita)'
        )
    )
    and exists (
      select 1 from norm
      where (txt like '%citrico%' and txt like '%oxkutzcab%')
         or (txt like '%marquesita%')
         or (txt like '%pastel%' and (txt like '%celebracion%' or txt like '%cumpleanos%' or txt like '%aniversario%' or txt like '%luna de miel%'))
         or (txt in ('bunuelo', 'bunuelos'))
         or (txt like '%platano%' and txt like '%cacao%' and txt like '%tonka%')
         or (txt like '%bombones%' and txt like '%ocultos%')
    );
$$;

create or replace function public.sanitize_dessert_board_json(p_board jsonb)
returns jsonb
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_cleaned jsonb;
begin
  if jsonb_typeof(p_board) is distinct from 'object'
    or jsonb_typeof(p_board->'dishes') is distinct from 'array' then
    return p_board;
  end if;

  select coalesce(jsonb_agg(dish order by pos), '[]'::jsonb)
    into v_cleaned
    from jsonb_array_elements(p_board->'dishes') with ordinality as entries(dish, pos)
    where public.is_official_lechique_dessert(dish->>'nombre', nullif(dish->>'menu_item_id', ''));

  if v_cleaned = p_board->'dishes' then
    return p_board;
  end if;

  return jsonb_set(p_board, '{dishes}', v_cleaned, true);
end;
$$;

-- =============================================================================
-- 3. MIGRACIÓN Y SANEAMIENTO DE DATOS (DESHABILITANDO TRIGGERS DE USUARIO)
-- =============================================================================

-- 3.1 Saneamiento de warehouse_orders y warehouse_order_items (sincronizando product_name, item_name, name)
alter table public.warehouse_orders disable trigger user;
alter table public.warehouse_order_items disable trigger user;

update public.warehouse_orders
set
  order_date = coalesce(order_date, loaded_date, (now() at time zone 'America/Cancun')::date),
  loaded_date = coalesce(order_date, loaded_date, (now() at time zone 'America/Cancun')::date),
  coverage_days = greatest(1, coalesce(coverage_days, 2))
where order_date is null
   or loaded_date is null
   or order_date is distinct from loaded_date
   or coverage_days is null
   or coverage_days < 1;

alter table public.warehouse_orders alter column loaded_date set not null;

update public.warehouse_order_items
set
  product_name = coalesce(nullif(btrim(product_name), ''), nullif(btrim(item_name), ''), nullif(btrim(name), ''), 'Insumo'),
  item_name = coalesce(nullif(btrim(product_name), ''), nullif(btrim(item_name), ''), nullif(btrim(name), ''), 'Insumo'),
  name = coalesce(nullif(btrim(product_name), ''), nullif(btrim(item_name), ''), nullif(btrim(name), ''), 'Insumo'),
  normalized_name = coalesce(
    nullif(public.normalize_warehouse_name(coalesce(nullif(btrim(product_name), ''), nullif(btrim(item_name), ''), nullif(btrim(name), ''), 'Insumo')), ''),
    'insumo'
  ),
  status_note = coalesce(status_note, partial_note),
  line_total = case
    when requested_qty is null or unit_price is null then null
    else round(requested_qty * unit_price, 2)
  end
where product_name is null
   or item_name is distinct from product_name
   or name is distinct from product_name
   or coalesce(normalized_name, '') = ''
   or (status_note is null and partial_note is not null)
   or (
     line_total is distinct from (
       case when requested_qty is null or unit_price is null then null
            else round(requested_qty * unit_price, 2) end
     )
   );

alter table public.warehouse_order_items alter column product_name set not null;

alter table public.warehouse_order_items enable trigger user;
alter table public.warehouse_orders enable trigger user;

-- 3.2 Saneamiento de shift_comandas: unicidad por fecha y limpieza de Pre-postre/Postre/Donita/Escamoles
alter table public.shift_comandas disable trigger user;

update public.shift_comandas
set
  fecha = coalesce(fecha, service_date, current_date),
  service_date = coalesce(fecha, service_date, current_date)
where fecha is null
   or service_date is null
   or service_date is distinct from fecha;

-- Limpieza de tableros agregados en shift_comandas.dessert_board
update public.shift_comandas s
set dessert_board = (
  select coalesce(jsonb_object_agg(k, public.sanitize_dessert_board_json(v)), '{}'::jsonb)
  from jsonb_each(s.dessert_board) as e(k, v)
)
where jsonb_typeof(s.dessert_board) = 'object'
  and exists (
    select 1 from jsonb_each(s.dessert_board) as e(k, v)
    where public.sanitize_dessert_board_json(v) is distinct from v
  );

-- Consolidar duplicados residuales por fecha si existieran antes de asegurar constraint UNIQUE (fecha)
do $$
declare
  v_dup record;
  v_keep_id uuid;
  v_merged_comandas jsonb;
  v_merged_boards jsonb;
  v_merged_timers jsonb;
begin
  for v_dup in
    select fecha from public.shift_comandas group by fecha having count(*) > 1
  loop
    select id into v_keep_id
    from public.shift_comandas
    where fecha = v_dup.fecha
    order by
      case when jsonb_typeof(comandas) = 'array' then jsonb_array_length(comandas) else 0 end desc,
      updated_at desc nulls last,
      created_at desc nulls last,
      id desc
    limit 1;

    select coalesce(jsonb_agg(elem), '[]'::jsonb)
      into v_merged_comandas
      from (
        select distinct on (coalesce(elem->>'id', elem->>'huesped', md5(elem::text))) elem
        from public.shift_comandas sc,
             lateral jsonb_array_elements(
               case
                 when jsonb_typeof(sc.comandas) = 'array' then sc.comandas
                 when jsonb_typeof(sc.comandas_data) = 'array' then sc.comandas_data
                 when jsonb_typeof(sc.reservas) = 'array' then sc.reservas
                 else '[]'::jsonb
               end
             ) as elem
        where sc.fecha = v_dup.fecha
      ) sub;

    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
      into v_merged_boards
      from (
        select k, v
        from public.shift_comandas sc,
             lateral jsonb_each(case when jsonb_typeof(sc.dessert_board) = 'object' then sc.dessert_board else '{}'::jsonb end) as b(k, v)
        where sc.fecha = v_dup.fecha
      ) sub;

    select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
      into v_merged_timers
      from (
        select k, v
        from public.shift_comandas sc,
             lateral jsonb_each(case when jsonb_typeof(sc.table_timers) = 'object' then sc.table_timers else '{}'::jsonb end) as t(k, v)
        where sc.fecha = v_dup.fecha
      ) sub;

    update public.shift_comandas
    set
      comandas = v_merged_comandas,
      comandas_data = v_merged_comandas,
      reservas = v_merged_comandas,
      dessert_board = v_merged_boards,
      table_timers = v_merged_timers
    where id = v_keep_id;

    delete from public.shift_comandas
    where fecha = v_dup.fecha and id <> v_keep_id;
  end loop;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.shift_comandas'::regclass
      and conname = 'shift_comandas_fecha_unica_operativa'
  ) then
    alter table public.shift_comandas
      add constraint shift_comandas_fecha_unica_operativa unique (fecha);
  end if;

  alter table public.shift_comandas
    drop constraint if exists shift_comandas_fechas_consistentes_operativas;
  alter table public.shift_comandas
    add constraint shift_comandas_fechas_consistentes_operativas
    check (fecha is not null and (service_date is null or service_date = fecha));
end;
$$;

alter table public.shift_comandas enable trigger user;

-- =============================================================================
-- 4. TRIGGERS Y FUNCIONES DE INTEGRIDAD / CÁLCULO AUTOMÁTICO
-- =============================================================================

-- 4.1 Creación automática de perfil al registrarse en auth.users
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, nombre, requested_role, role)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'nombre', ''),
    new.raw_user_meta_data->>'requested_role',
    'pendiente'
  )
  on conflict (id) do update
  set
    email = excluded.email,
    nombre = coalesce(nullif(excluded.nombre, ''), public.profiles.nombre),
    requested_role = coalesce(excluded.requested_role, public.profiles.requested_role);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 4.2 Control de cupos por rol y asignación segura de roles
create or replace function public.guard_profile_role_quota()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_quotas jsonb;
  v_quota_value jsonb;
  v_quota numeric;
  v_count integer;
begin
  if new.role is not distinct from old.role or new.role = 'pendiente' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('lechique.profile_role_quotas', 0));
  select value into v_quotas from public.app_settings where key = 'role_quotas';
  if v_quotas is not null and jsonb_typeof(v_quotas) <> 'object' then
    raise exception 'La configuración de cupos no es válida';
  end if;
  v_quota_value := v_quotas -> new.role;
  if v_quota_value is null then
    v_quota := case new.role
      when 'admin' then 1 when 'sous_chef' then 1 when 'gerente_capitan' then 3
      when 'hostess' then 2 when 'cocinero' then 15 when 'mesero' then 15
      when 'pasteleria' then 2 when 'chef_firma' then 1 else null end;
  elsif jsonb_typeof(v_quota_value) in ('number', 'string')
    and (v_quota_value #>> '{}') ~ '^[0-9]+([.][0-9]+)?$' then
    v_quota := round((v_quota_value #>> '{}')::numeric);
  else
    raise exception 'El cupo para % no es válido', new.role;
  end if;
  if v_quota is null then
    raise exception 'Rol no válido: %', new.role;
  end if;
  if new.role = 'admin' then v_quota := greatest(1, v_quota); end if;
  select count(*) into v_count from public.profiles
    where role = new.role and id <> new.id;
  if v_count >= v_quota then
    raise exception 'Cupo máximo alcanzado para % (%/%)', new.role, v_count, v_quota;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_role_quota on public.profiles;
create trigger guard_profile_role_quota
  before update of role on public.profiles
  for each row execute function public.guard_profile_role_quota();

create or replace function public.assign_profile_role(
  p_target_id uuid, p_expected_role text, p_new_role text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception 'Solo administración puede asignar roles' using errcode = '42501';
  end if;
  if p_new_role is null or p_new_role not in (
    'gerente_capitan', 'sous_chef', 'hostess', 'cocinero',
    'mesero', 'pasteleria', 'chef_firma', 'pendiente'
  ) then
    raise exception 'Rol no válido: %', p_new_role;
  end if;
  update public.profiles
    set role = p_new_role, updated_at = clock_timestamp()
    where id = p_target_id and role = p_expected_role and role <> 'admin';
  if not found then
    raise exception 'El perfil cambió, no existe o es administrador. Actualiza la lista.';
  end if;
end;
$$;

revoke all on function public.assign_profile_role(uuid, text, text) from public, anon;
grant execute on function public.assign_profile_role(uuid, text, text) to authenticated;

-- 4.3 Broadcast de cambios de delegación en app_settings
create or replace function public.broadcast_ops_access_delegation_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.key = 'ops_access_delegation' then
    perform realtime.send(
      jsonb_build_object('updated_at', new.updated_at),
      'ops_access_delegation_changed',
      'ops-access-delegation',
      false
    );
  end if;
  return new;
end;
$$;

drop trigger if exists broadcast_ops_access_delegation_change on public.app_settings;
create trigger broadcast_ops_access_delegation_change
  after insert or update on public.app_settings
  for each row execute function public.broadcast_ops_access_delegation_change();

-- 4.4 Notas de Junta de Lunes (trigger + arrastre)
create or replace function public.guard_monday_meeting_note()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  actor_role text;
  carry_forward boolean := coalesce(current_setting('app.monday_carry_forward', true), '') = 'on';
begin
  select role into actor_role from public.profiles where id = auth.uid();
  if tg_op = 'INSERT' then
    if new.is_discussed or new.moderator_followup <> '' then
      raise exception 'Solo el moderador puede registrar acuerdos';
    end if;
  else
    if new.author_id is distinct from old.author_id
      or new.id is distinct from old.id
      or new.created_at is distinct from old.created_at then
      raise exception 'No se puede cambiar el autor ni la identidad de la nota';
    end if;
    if actor_role <> 'admin' and
      (new.is_discussed is distinct from old.is_discussed or
       new.moderator_followup is distinct from old.moderator_followup) then
      raise exception 'Solo el moderador puede registrar acuerdos';
    end if;
    if new.meeting_date is distinct from old.meeting_date and
      (actor_role <> 'admin' or not carry_forward or
       new.meeting_date is distinct from old.meeting_date + 7 or old.is_discussed or new.is_discussed) then
      raise exception 'Solo administración puede arrastrar pendientes al lunes siguiente';
    end if;
    if old.author_id <> auth.uid() and
      (new.title is distinct from old.title or
       new.detail is distinct from old.detail or
       new.priority is distinct from old.priority) then
      raise exception 'Solo el autor puede editar su nota';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists guard_monday_meeting_note on public.monday_meeting_notes;
create trigger guard_monday_meeting_note
  before insert or update on public.monday_meeting_notes
  for each row execute function public.guard_monday_meeting_note();

create or replace function public.carry_forward_unhandled_monday_notes(p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  moved_count integer;
begin
  if not exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  ) then
    raise exception 'Solo administración puede mover pendientes' using errcode = '42501';
  end if;
  if p_from is null or p_to is distinct from p_from + 7
    or extract(isodow from p_from) <> 1
    or extract(isodow from p_to) <> 1 then
    raise exception 'Selecciona un lunes y su lunes siguiente';
  end if;
  perform set_config('app.monday_carry_forward', 'on', true);
  update public.monday_meeting_notes
    set meeting_date = p_to
    where meeting_date = p_from and is_discussed = false;
  get diagnostics moved_count = row_count;
  return moved_count;
end;
$$;

revoke all on function public.carry_forward_unhandled_monday_notes(date, date) from public, anon;
grant execute on function public.carry_forward_unhandled_monday_notes(date, date) to authenticated;

-- 4.5 Visibilidad, triggers, sincronización product_name/item_name/name e importes SAP en Pedidos
create or replace function public.warehouse_order_visible(p_order_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
  select auth.uid() is not null
    and public.has_module_access('pedidos', 'read')
    and exists (
      select 1 from public.warehouse_orders o
      where o.id = p_order_id
        and (
          o.delivery_date is null
          or o.delivery_date >= (now() at time zone 'America/Cancun')::date
          or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
        )
    );
$$;

create or replace function public.warehouse_photo_visible(p_path text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
  select auth.uid() is not null and (
    (
      exists (select 1 from public.warehouse_orders o where o.photo_path = p_path and public.warehouse_order_visible(o.id))
      and not exists (select 1 from public.warehouse_orders o where o.photo_path = p_path and not public.warehouse_order_visible(o.id))
    )
    or (
      not exists (select 1 from public.warehouse_orders o where o.photo_path = p_path)
      and p_path like auth.uid()::text || '/%'
      and public.has_module_access('pedidos', 'edit')
    )
  );
$$;

revoke all on function public.warehouse_order_visible(uuid) from public, anon;
revoke all on function public.warehouse_photo_visible(text) from public, anon;
grant execute on function public.warehouse_order_visible(uuid) to authenticated;
grant execute on function public.warehouse_photo_visible(text) to authenticated;

create or replace function public.protect_warehouse_order_identity()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.id is distinct from old.id
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
    or new.photo_path is distinct from old.photo_path then
    raise exception 'No se puede cambiar la identidad del pedido';
  end if;
  if old.delivery_date is not null and new.delivery_date is null then
    raise exception 'No se puede eliminar una fecha de surtido confirmada';
  end if;
  if old.delivery_date is null and new.delivery_date is not null
    and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Solo administración puede confirmar la fecha de surtido de pedidos anteriores' using errcode = '42501';
  end if;
  if new.loaded_date is null then
    new.loaded_date := new.order_date;
  end if;
  if new.order_date is distinct from new.loaded_date then
    raise exception 'Las fechas de carga deben coincidir';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_warehouse_order_identity on public.warehouse_orders;
create trigger protect_warehouse_order_identity
  before update on public.warehouse_orders
  for each row execute function public.protect_warehouse_order_identity();

create or replace function public.prepare_warehouse_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_requested numeric;
  v_delivered numeric;
  v_missing_requested bigint;
  v_missing_delivered bigint;
begin
  if new.loaded_date is null then
    new.loaded_date := coalesce(new.order_date, (now() at time zone 'America/Cancun')::date);
  end if;
  if new.order_date is null then
    new.order_date := new.loaded_date;
  end if;
  if new.coverage_days is null then
    new.coverage_days := 2;
  end if;
  if new.coverage_days < 1 then
    raise exception 'La cobertura debe ser un número entero de días mayor que cero';
  end if;
  new.coverage_start := new.delivery_date;
  new.coverage_end := case
    when new.delivery_date is null then null
    else new.delivery_date + (new.coverage_days - 1)
  end;
  new.archived_at := case
    when new.delivery_date is not null and new.delivery_date < (now() at time zone 'America/Cancun')::date
      then (new.delivery_date + 1)::timestamp at time zone 'America/Cancun'
    else null
  end;

  select
    coalesce(sum(line_total), 0),
    count(*) filter (where line_total is null),
    coalesce(sum(case
      when status = 'ENTREGADO' then line_total
      when status = 'PARCIAL' and received_qty is not null and received_qty ~ '^[0-9]+([.][0-9]+)?$'
        and unit_price is not null then round(received_qty::numeric * unit_price, 2)
      else 0 end), 0),
    count(*) filter (where
      (status = 'ENTREGADO' and line_total is null)
      or (status = 'PARCIAL' and (received_qty is null or received_qty !~ '^[0-9]+([.][0-9]+)?$' or unit_price is null)))
    into v_requested, v_missing_requested, v_delivered, v_missing_delivered
    from public.warehouse_order_items
    where order_id = new.id;

  new.order_total_amount := case when v_missing_requested > 0 then null else v_requested end;
  new.delivered_total_amount := case when v_missing_delivered > 0 then null else v_delivered end;
  return new;
end;
$$;

revoke all on function public.prepare_warehouse_order_amounts() from public, anon, authenticated;
drop trigger if exists prepare_warehouse_order_amounts on public.warehouse_orders;
create trigger prepare_warehouse_order_amounts
  before insert or update on public.warehouse_orders
  for each row execute function public.prepare_warehouse_order_amounts();

create or replace function public.broadcast_warehouse_archive_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.delivery_date is distinct from old.delivery_date then
    perform realtime.send('{}'::jsonb, 'warehouse_archive_changed', 'warehouse-archive-changes', false);
  end if;
  return new;
end;
$$;

revoke all on function public.broadcast_warehouse_archive_change() from public, anon, authenticated;
drop trigger if exists broadcast_warehouse_archive_change on public.warehouse_orders;
create trigger broadcast_warehouse_archive_change
  after update on public.warehouse_orders
  for each row execute function public.broadcast_warehouse_archive_change();

create or replace function public.broadcast_warehouse_closure_cost()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform realtime.send('{}'::jsonb, 'warehouse_cost_changed', 'warehouse-closure-cost', false);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.broadcast_warehouse_closure_cost() from public, anon, authenticated;
drop trigger if exists broadcast_warehouse_closure_cost on public.warehouse_orders;
create trigger broadcast_warehouse_closure_cost
  after insert or update or delete on public.warehouse_orders
  for each row execute function public.broadcast_warehouse_closure_cost();

-- Trigger de insumos: sincroniza product_name, item_name y name y delega permisos vía has_module_access('pedidos', 'edit')
-- permitiendo a pasteleria, cocinero, sous_chef, admin o roles delegados confirmar/negar insumos sin bloqueo.
create or replace function public.prepare_warehouse_item()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_name text;
  v_canonical_name text;
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para modificar pedidos' using errcode = '42501';
  end if;

  select coalesce(nullif(nombre, ''), email) into v_name
    from public.profiles where id = auth.uid();

  if tg_op = 'INSERT' then
    v_canonical_name := coalesce(
      nullif(btrim(new.product_name), ''),
      nullif(btrim(new.item_name), ''),
      nullif(btrim(new.name), '')
    );
    if new.status is null then
      new.status := 'PENDIENTE';
    end if;
    if new.status <> 'PENDIENTE' then
      raise exception 'El ingrediente nuevo debe estar pendiente';
    end if;
    new.checked_by_name := null;
    new.checked_at := null;
  else
    if new.order_id is distinct from old.order_id
      or new.id is distinct from old.id
      or new.created_at is distinct from old.created_at then
      raise exception 'No se puede cambiar la identidad del ingrediente';
    end if;

    if new.product_name is distinct from old.product_name and nullif(btrim(new.product_name), '') is not null then
      v_canonical_name := btrim(new.product_name);
    elsif new.item_name is distinct from old.item_name and nullif(btrim(new.item_name), '') is not null then
      v_canonical_name := btrim(new.item_name);
    elsif new.name is distinct from old.name and nullif(btrim(new.name), '') is not null then
      v_canonical_name := btrim(new.name);
    else
      v_canonical_name := coalesce(
        nullif(btrim(new.product_name), ''),
        nullif(btrim(new.item_name), ''),
        nullif(btrim(new.name), '')
      );
    end if;

    if new.status is distinct from old.status then
      if new.status = 'SIN_EXISTENCIA' and v_canonical_name is not null then
        perform pg_advisory_xact_lock(hashtextextended(public.normalize_warehouse_name(v_canonical_name), 0));
      end if;
      new.checked_by_name := v_name;
      new.checked_at := clock_timestamp();
    else
      new.checked_by_name := old.checked_by_name;
      new.checked_at := old.checked_at;
    end if;
  end if;

  if v_canonical_name is null or v_canonical_name = '' then
    raise exception 'Nombre de ingrediente inválido';
  end if;

  new.product_name := v_canonical_name;
  new.item_name := v_canonical_name;
  new.name := v_canonical_name;
  new.normalized_name := public.normalize_warehouse_name(v_canonical_name);
  if new.normalized_name = '' then
    raise exception 'Nombre de ingrediente inválido';
  end if;

  return new;
end;
$$;

drop trigger if exists prepare_warehouse_item on public.warehouse_order_items;
create trigger prepare_warehouse_item
  before insert or update on public.warehouse_order_items
  for each row execute function public.prepare_warehouse_item();

create or replace function public.prepare_warehouse_item_amounts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_order_id uuid;
begin
  v_order_id := case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  perform pg_advisory_xact_lock(hashtextextended('warehouse-amounts:' || v_order_id::text, 0));
  if tg_op = 'DELETE' then return old; end if;

  if new.unit_price is not null and new.unit_price < 0 then
    raise exception 'El precio unitario no puede ser negativo';
  end if;
  if tg_op = 'UPDATE'
    and new.partial_note is distinct from old.partial_note
    and new.status_note is not distinct from old.status_note
    and new.received_qty is not distinct from old.received_qty then
    new.status_note := new.partial_note;
    new.received_qty := null;
  end if;
  new.received_qty := nullif(btrim(new.received_qty), '');
  if new.received_qty is not null and new.received_qty !~ '^[0-9]+([.][0-9]+)?$' then
    raise exception 'La cantidad recibida debe ser un número no negativo';
  end if;
  new.line_total := case
    when new.requested_qty is null or new.unit_price is null then null
    else round(new.requested_qty * new.unit_price, 2)
  end;
  return new;
end;
$$;

revoke all on function public.prepare_warehouse_item_amounts() from public, anon, authenticated;
drop trigger if exists prepare_warehouse_item_amounts on public.warehouse_order_items;
create trigger prepare_warehouse_item_amounts
  before insert or update or delete on public.warehouse_order_items
  for each row execute function public.prepare_warehouse_item_amounts();

create or replace function public.refresh_warehouse_order_amounts()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.warehouse_orders
    set order_total_amount = order_total_amount
    where id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

revoke all on function public.refresh_warehouse_order_amounts() from public, anon, authenticated;
drop trigger if exists refresh_warehouse_order_amounts on public.warehouse_order_items;
create trigger refresh_warehouse_order_amounts
  after insert or update or delete on public.warehouse_order_items
  for each row execute function public.refresh_warehouse_order_amounts();

create or replace function public.record_warehouse_stockout()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date;
  v_count integer;
  v_dates date[];
begin
  if tg_op = 'UPDATE' and old.status = 'SIN_EXISTENCIA' and new.status <> 'SIN_EXISTENCIA' then
    delete from public.warehouse_stockout_events where item_id = new.id;
    select count(distinct order_id), array_agg(distinct order_date order by order_date)
      into v_count, v_dates
      from public.warehouse_stockout_events
      where normalized_name = new.normalized_name;

    if coalesce(v_count, 0) = 0 then
      update public.admin_stockout_alerts
        set status = 'ACLARADA',
            clarified_at = clock_timestamp(),
            clarified_by = auth.uid(),
            updated_at = clock_timestamp()
        where normalized_name = new.normalized_name and status = 'ACTIVA';
    else
      update public.admin_stockout_alerts
        set occurrences = v_count,
            missing_dates = v_dates,
            updated_at = clock_timestamp()
        where normalized_name = new.normalized_name;
    end if;
    return new;
  end if;

  if new.status <> 'SIN_EXISTENCIA' or (tg_op = 'UPDATE' and old.status = 'SIN_EXISTENCIA') then
    return new;
  end if;

  select coalesce(delivery_date, order_date) into strict v_date
    from public.warehouse_orders
    where id = new.order_id;

  insert into public.warehouse_stockout_events (item_id, order_id, normalized_name, order_date)
    values (new.id, new.order_id, new.normalized_name, v_date)
    on conflict (item_id) do update
      set order_date = excluded.order_date,
          normalized_name = excluded.normalized_name;

  select count(distinct order_id), array_agg(distinct order_date order by order_date)
    into v_count, v_dates
    from public.warehouse_stockout_events
    where normalized_name = new.normalized_name;

  if coalesce(v_count, 0) >= 1 then
    insert into public.admin_stockout_alerts (normalized_name, product_name, occurrences, missing_dates, status)
      values (new.normalized_name, new.product_name, v_count, v_dates, 'ACTIVA')
    on conflict (normalized_name) do update
      set product_name = excluded.product_name,
          occurrences = excluded.occurrences,
          missing_dates = excluded.missing_dates,
          updated_at = clock_timestamp(),
          status = 'ACTIVA',
          clarified_at = null,
          clarified_by = null;
  end if;
  return new;
end;
$$;

drop trigger if exists record_warehouse_stockout on public.warehouse_order_items;
create trigger record_warehouse_stockout
  after insert or update on public.warehouse_order_items
  for each row execute function public.record_warehouse_stockout();

-- Sincronizar faltantes existentes (1 o más ocurrencias) hacia admin_stockout_alerts
insert into public.warehouse_stockout_events (item_id, order_id, normalized_name, order_date)
select
  i.id,
  i.order_id,
  i.normalized_name,
  coalesce(o.delivery_date, o.order_date)
from public.warehouse_order_items i
join public.warehouse_orders o on o.id = i.order_id
where i.status = 'SIN_EXISTENCIA' and i.normalized_name <> ''
on conflict (item_id) do nothing;

insert into public.admin_stockout_alerts (normalized_name, product_name, occurrences, missing_dates, status)
select
  e.normalized_name,
  max(i.product_name),
  count(distinct e.order_id)::integer,
  array_agg(distinct e.order_date order by e.order_date),
  'ACTIVA'
from public.warehouse_stockout_events e
join public.warehouse_order_items i on i.id = e.item_id
where i.status = 'SIN_EXISTENCIA'
group by e.normalized_name
on conflict (normalized_name) do update
  set occurrences = excluded.occurrences,
      missing_dates = excluded.missing_dates,
      updated_at = clock_timestamp();

-- Recalcular totales/cobertura en órdenes existentes con los triggers ya activos
update public.warehouse_orders set coverage_days = coalesce(coverage_days, 2);

-- =============================================================================
-- 5. RPCs OPERATIVOS (TURNOS, MESEROS, CRONÓMETROS, POSTRES, DOMINGO Y SAP)
-- =============================================================================

-- 5.1 Creación única de turno operativo (create_shift_comandas)
create or replace function public.create_shift_comandas(p_fecha date, p_payload jsonb)
returns uuid
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null or not public.has_module_access('comandas', 'edit') then
    raise exception 'Sin permiso para crear el turno' using errcode = '42501';
  end if;
  if p_fecha is null or jsonb_typeof(p_payload) is distinct from 'object'
    or jsonb_typeof(p_payload->'comandas') is distinct from 'array' then
    raise exception 'Turno inválido';
  end if;

  insert into public.shift_comandas (
    fecha, service_date, turno, folio, mesa, huesped, comandas, comandas_data,
    reservas, cancelled_comandas, dessert_board, created_by, updated_by,
    updated_by_name, updated_at
  ) values (
    p_fecha,
    p_fecha,
    coalesce(nullif(p_payload->>'turno', ''), 'cena'),
    'TURNO-' || to_char(p_fecha, 'YYYYMMDD'),
    'S/M',
    'Turno operativo',
    p_payload->'comandas',
    p_payload->'comandas',
    p_payload->'comandas',
    coalesce(p_payload->'cancelled_comandas', '[]'::jsonb),
    coalesce(p_payload->'dessert_board', '{}'::jsonb),
    auth.uid(),
    auth.uid(),
    p_payload->>'updated_by_name',
    clock_timestamp()
  ) returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.create_shift_comandas(date, jsonb) from public, anon;
grant execute on function public.create_shift_comandas(date, jsonb) to authenticated;

-- 5.2 Asignación de rotación de meseros (assign_waiter_rotation)
create or replace function public.assign_waiter_rotation(p_fecha date, p_reserva_id text, p_waiter text)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.shift_comandas%rowtype;
  v_rotation jsonb;
  v_rows jsonb;
  v_boards jsonb;
  v_waiters text[];
  v_index integer;
  v_selected boolean := false;
  v_count integer := 0;
  v_entry record;
  v_name text;
  v_id text;
  v_value jsonb;
  v_now timestamptz;
begin
  if auth.uid() is null or not (public.has_module_access('comandas', 'edit') or public.has_module_access('postres', 'edit')) then
    raise exception 'Sin permiso para asignar meseros' using errcode = '42501';
  end if;
  if p_fecha is null or nullif(btrim(p_reserva_id), '') is null or length(p_reserva_id) > 250 then
    raise exception 'Reserva inválida';
  end if;
  select value into v_rotation from public.app_settings where key = 'waiters_rotation' for share;
  if jsonb_typeof(v_rotation) is distinct from 'array' then
    raise exception 'Configura la rotación de meseros en Administración';
  end if;
  select array_agg(btrim(entry->>'name') order by position) into v_waiters
    from jsonb_array_elements(v_rotation) with ordinality as r(entry, position)
    where entry->'active' = 'true'::jsonb and nullif(btrim(entry->>'name'), '') is not null;
  p_waiter := nullif(btrim(p_waiter), '');
  if p_waiter is not null then
    v_index := array_position(v_waiters, p_waiter);
    if v_index is null then
      raise exception 'El mesero ya no está activo; actualiza la pantalla';
    end if;
  end if;
  select * into strict v_row from public.shift_comandas
    where fecha = p_fecha or service_date = p_fecha for update;
  v_now := greatest(clock_timestamp(), coalesce(v_row.updated_at, '-infinity'::timestamptz) + interval '1 millisecond');
  v_rows := case
    when jsonb_typeof(v_row.comandas) = 'array' then v_row.comandas
    when jsonb_typeof(v_row.comandas_data) = 'array' then v_row.comandas_data
    when jsonb_typeof(v_row.reservas) = 'array' then v_row.reservas
    else null end;
  if v_rows is null then
    raise exception 'El turno no contiene una lista de reservas válida';
  end if;
  v_boards := case when jsonb_typeof(v_row.dessert_board) = 'object' then v_row.dessert_board else '{}'::jsonb end;
  select count(*) into v_count from jsonb_array_elements(v_rows) as e(value)
    where coalesce(nullif(value->>'reservation_id', ''), nullif(value->>'rowKey', ''), nullif(value->>'res_id', ''), value->>'id') = p_reserva_id;
  if v_count <> 1 then
    raise exception 'No se encontró una reserva única; vuelve a importar o actualizar el turno';
  end if;

  for v_entry in
    select value, ordinality - 1 as idx
    from jsonb_array_elements(v_rows) with ordinality as a(value, ordinality)
    order by case when coalesce(value->>'hora', value->>'time', '') ~ '^\d{1,2}:\d{2}'
        then lpad(split_part(coalesce(value->>'hora', value->>'time'), ':', 1), 2, '0')
          || ':' || substring(split_part(coalesce(value->>'hora', value->>'time'), ':', 2) from 1 for 2)
        else '18:00' end,
      case when btrim(regexp_replace(coalesce(nullif(value->>'mesa', ''), nullif(value->>'table_number', ''), ''), '^mesa\s*', '', 'i')) ~ '^[0-9]+$'
        then btrim(regexp_replace(coalesce(nullif(value->>'mesa', ''), nullif(value->>'table_number', ''), ''), '^mesa\s*', '', 'i'))::numeric
        else null end nulls last,
      coalesce(nullif(value->>'mesa', ''), nullif(value->>'table_number', ''), ''), ordinality
  loop
    v_id := coalesce(nullif(v_entry.value->>'reservation_id', ''), nullif(v_entry.value->>'rowKey', ''), nullif(v_entry.value->>'res_id', ''), v_entry.value->>'id');
    if v_id = p_reserva_id then
      v_selected := true;
      v_name := p_waiter;
    elsif not v_selected or p_waiter is null then
      continue;
    elsif coalesce(
      nullif(btrim(v_entry.value->>'mesero'), ''),
      nullif(btrim(v_entry.value->>'waiter'), ''),
      nullif(btrim(v_entry.value->'payload'->>'mesero'), ''),
      nullif(btrim(v_entry.value->'payload'->>'waiter'), ''),
      nullif(btrim(v_boards->v_id->>'server_name'), ''),
      nullif(btrim(v_entry.value->'dessert_board'->>'server_name'), '')
    ) is not null then
      continue;
    else
      v_index := (v_index % array_length(v_waiters, 1)) + 1;
      v_name := v_waiters[v_index];
    end if;

    v_value := v_entry.value || jsonb_build_object('mesero', v_name, 'waiter', v_name);
    if jsonb_typeof(v_value->'payload') = 'object' then
      v_value := jsonb_set(v_value, '{payload}', (v_value->'payload') || jsonb_build_object('mesero', v_name, 'waiter', v_name));
    end if;
    if jsonb_typeof(v_value->'dessert_board') = 'object' then
      v_value := jsonb_set(v_value, '{dessert_board,server_name}', coalesce(to_jsonb(v_name), 'null'::jsonb), true);
      v_value := jsonb_set(v_value, '{dessert_board,updated_at}', to_jsonb(v_now), true);
      if v_id is not null and jsonb_typeof(v_boards->v_id) is distinct from 'object' then
        v_boards := jsonb_set(v_boards, array[v_id], v_value->'dessert_board', true);
      end if;
    end if;
    v_rows := jsonb_set(v_rows, array[v_entry.idx::text], v_value);
    if v_id is not null and jsonb_typeof(v_boards->v_id) = 'object' then
      v_boards := jsonb_set(v_boards, array[v_id, 'server_name'], coalesce(to_jsonb(v_name), 'null'::jsonb), true);
      v_boards := jsonb_set(v_boards, array[v_id, 'updated_at'], to_jsonb(v_now), true);
    end if;
  end loop;

  update public.shift_comandas
  set comandas = v_rows,
      comandas_data = v_rows,
      reservas = v_rows,
      dessert_board = v_boards,
      updated_at = v_now
  where id = v_row.id;
end;
$$;

revoke all on function public.assign_waiter_rotation(date, text, text) from public, anon;
grant execute on function public.assign_waiter_rotation(date, text, text) to authenticated;

-- 5.3 Cronómetro operativo por mesa (start, pause, resume, finish, reset garantizados)
create or replace function public.update_table_timer(p_fecha date, p_reserva_id text, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
  v_row public.shift_comandas%rowtype;
  v_timer jsonb;
  v_now timestamptz;
  v_elapsed numeric;
begin
  select role, coalesce(nullif(nombre, ''), email) into v_role, v_name
    from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in (
    'admin', 'gerente_capitan', 'sous_chef', 'hostess', 'pasteleria', 'mesero', 'cocinero'
  ) or not (public.has_module_access('comandas', 'edit') or public.has_module_access('postres', 'edit')) then
    raise exception 'Sin permiso para modificar el cronómetro' using errcode = '42501';
  end if;
  if p_reserva_id is null or length(p_reserva_id) = 0 or length(p_reserva_id) > 250 then
    raise exception 'Reserva inválida';
  end if;

  select * into strict v_row from public.shift_comandas
    where fecha = p_fecha or service_date = p_fecha for update;
  v_now := greatest(clock_timestamp(), coalesce(v_row.updated_at, '-infinity'::timestamptz) + interval '1 millisecond');
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);

  if p_action = 'start' then
    if v_timer->>'status' = 'EN_CURSO' then
      v_timer := v_timer || jsonb_build_object('mezcal_at', coalesce((v_timer->>'mezcal_at')::timestamptz, v_now));
    else
      v_timer := (v_timer - 'paused_at' - 'finished_at') || jsonb_build_object(
        'status', 'EN_CURSO',
        'started_at', coalesce((v_timer->>'started_at')::timestamptz, v_now),
        'mezcal_at', coalesce((v_timer->>'mezcal_at')::timestamptz, v_now),
        'mezcal_elapsed_seconds', coalesce((v_timer->>'mezcal_elapsed_seconds')::numeric, 0),
        'started_by', coalesce(nullif(v_timer->>'started_by', ''), v_name),
        'running_since', v_now,
        'elapsed_seconds', coalesce((v_timer->>'elapsed_seconds')::numeric, 0)
      );
    end if;
  elsif p_action = 'pause' then
    if v_timer->>'status' = 'EN_CURSO' then
      v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0)
        + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
      v_timer := (v_timer - 'running_since') || jsonb_build_object(
        'status', 'PAUSADA',
        'paused_at', v_now,
        'elapsed_seconds', v_elapsed
      );
    end if;
  elsif p_action = 'reset' then
    v_timer := jsonb_build_object(
      'status', 'EN_CURSO',
      'started_at', v_now,
      'mezcal_at', v_now,
      'mezcal_elapsed_seconds', 0,
      'started_by', v_name,
      'running_since', v_now,
      'elapsed_seconds', 0,
      'dessert_timestamps', coalesce(v_timer->'dessert_timestamps', '{}'::jsonb)
    );
  elsif p_action = 'resume' then
    v_timer := (v_timer - 'paused_at' - 'finished_at') || jsonb_build_object(
      'status', 'EN_CURSO',
      'started_at', coalesce((v_timer->>'started_at')::timestamptz, v_now),
      'mezcal_at', coalesce((v_timer->>'mezcal_at')::timestamptz, v_now),
      'started_by', coalesce(nullif(v_timer->>'started_by', ''), v_name),
      'running_since', v_now,
      'elapsed_seconds', coalesce((v_timer->>'elapsed_seconds')::numeric, 0)
    );
  elsif p_action = 'finish' then
    if v_timer->>'status' is distinct from 'FINALIZADA' then
      v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
      if v_timer->>'status' = 'EN_CURSO' and v_timer->>'running_since' is not null then
        v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
      end if;
      v_timer := (v_timer - 'running_since' - 'paused_at') || jsonb_build_object(
        'status', 'FINALIZADA',
        'started_at', coalesce((v_timer->>'started_at')::timestamptz, v_now),
        'finished_at', v_now,
        'elapsed_seconds', v_elapsed,
        'total_minutes', floor(v_elapsed / 60)
      );
    end if;
  else
    raise exception 'Acción de cronómetro inválida: %', p_action;
  end if;

  update public.shift_comandas
  set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
      updated_at = v_now
  where id = v_row.id;

  return v_timer;
end;
$$;

revoke all on function public.update_table_timer(date, text, text) from public, anon;
grant execute on function public.update_table_timer(date, text, text) to authenticated;

-- 5.4 Marcado de tiempos salados del menú (mark_menu_course)
create or replace function public.mark_menu_course(p_fecha date, p_reserva_id text, p_dish_id text)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.shift_comandas%rowtype;
  v_timer jsonb;
  v_progress jsonb;
  v_name text;
  v_now timestamptz;
  v_elapsed numeric;
begin
  if auth.uid() is null or not public.has_module_access('comandas', 'edit') then
    raise exception 'Sin permiso para marcar el menú' using errcode = '42501';
  end if;
  if nullif(p_reserva_id, '') is null or nullif(p_dish_id, '') is null
    or length(p_reserva_id) > 250 or length(p_dish_id) > 250 then
    raise exception 'Tiempo inválido';
  end if;
  select platillo into v_name from (
    select platillo from public.menu_items where id::text = p_dish_id and activo
    union all select platillo from public.event_menu_items where id::text = p_dish_id
  ) as dishes limit 1;
  if v_name is null then
    raise exception 'El tiempo ya no está disponible en el menú';
  end if;

  select * into strict v_row from public.shift_comandas
    where fecha = p_fecha or service_date = p_fecha for update;
  v_now := greatest(clock_timestamp(), coalesce(v_row.updated_at, '-infinity'::timestamptz) + interval '1 millisecond');
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  if coalesce(v_timer->>'status', '') not in ('EN_CURSO', 'PAUSADA') then
    raise exception 'Inicia la mesa antes de marcar tiempos';
  end if;
  v_progress := coalesce(v_timer->'menu_progress', '{}'::jsonb);
  if v_progress ? p_dish_id then
    raise exception 'Este tiempo ya está marcado';
  end if;
  if v_timer->>'mandarina_at' is null and lower(v_name) not like '%mandarina%' then
    raise exception 'Marca Mandarina antes de los siguientes tiempos';
  end if;
  v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
  if v_timer->>'status' = 'EN_CURSO' and v_timer->>'running_since' is not null then
    v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
  end if;
  v_progress := jsonb_set(v_progress, array[p_dish_id], jsonb_build_object('name', v_name, 'at', v_now, 'elapsed_seconds', v_elapsed), true);
  v_timer := v_timer || jsonb_build_object('menu_progress', v_progress);
  if v_timer->>'mandarina_at' is null and lower(v_name) like '%mandarina%' then
    v_timer := v_timer || jsonb_build_object('mandarina_at', v_now, 'mandarina_elapsed_seconds', v_elapsed);
  end if;
  update public.shift_comandas
    set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
        updated_at = v_now
    where id = v_row.id;
  return v_timer;
end;
$$;

revoke all on function public.mark_menu_course(date, text, text) from public, anon;
grant execute on function public.mark_menu_course(date, text, text) to authenticated;

-- 5.5 Comandero de Postres (save_dessert_board y save_dessert_board_v2 sin Pre-postre/Postre y con inicio/cierre garantizado)
drop function if exists public.save_dessert_board(date, text, jsonb, text);
drop function if exists public.save_dessert_board_before_milestones(date, text, jsonb, text, text);

create or replace function public.save_dessert_board(
  p_fecha date,
  p_reserva_id text,
  p_board jsonb,
  p_expected_updated_at text,
  p_finish_dish_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.shift_comandas%rowtype;
  v_previous jsonb;
  v_clean_input jsonb;
  v_board jsonb;
  v_dish jsonb;
  v_old_dish jsonb;
  v_timer jsonb;
  v_stamps jsonb;
  v_stamp jsonb;
  v_name text;
  v_now timestamptz;
  v_elapsed numeric;
  v_finish boolean := false;
  v_any_active boolean := false;
begin
  if auth.uid() is null or not public.has_module_access('postres', 'edit') then
    raise exception 'Sin permiso para modificar postres' using errcode = '42501';
  end if;
  if p_reserva_id is null or length(p_reserva_id) = 0 or length(p_reserva_id) > 250
    or jsonb_typeof(p_board) is distinct from 'object'
    or jsonb_typeof(p_board->'dishes') is distinct from 'array' then
    raise exception 'Tablero de postres inválido';
  end if;

  select * into strict v_row from public.shift_comandas
    where fecha = p_fecha or service_date = p_fecha for update;
  v_now := greatest(clock_timestamp(), coalesce(v_row.updated_at, '-infinity'::timestamptz) + interval '1 millisecond');
  v_previous := coalesce(v_row.dessert_board, '{}'::jsonb)->p_reserva_id;
  if v_previous is not null and v_previous->>'updated_at' is distinct from p_expected_updated_at then
    raise exception 'El tablero cambió en otro dispositivo. Actualiza e intenta de nuevo.' using errcode = '40001';
  end if;
  if v_previous is null and jsonb_typeof(v_row.comandas) = 'array' then
    select item->'dessert_board' into v_previous
      from jsonb_array_elements(v_row.comandas) item
      where item->>'id' = p_reserva_id limit 1;
  end if;

  -- Descartar estrictamente cualquier ítem ajeno a los 6 tiempos oficiales de Pastelería
  v_clean_input := public.sanitize_dessert_board_json(p_board);

  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  v_stamps := coalesce(v_timer->'dessert_timestamps', '{}'::jsonb);

  for v_dish in select value from jsonb_array_elements(v_clean_input->'dishes') loop
    if coalesce(v_dish->>'id', '') = '' then
      raise exception 'Platillo sin identificador';
    end if;
    if v_dish->>'estado' in ('en_preparacion', 'listo') then
      v_any_active := true;
    end if;

    select value into v_old_dish
      from jsonb_array_elements(case when jsonb_typeof(v_previous->'dishes') = 'array'
        then v_previous->'dishes' else '[]'::jsonb end)
      where value->>'id' = v_dish->>'id'
        or (coalesce(v_dish->>'menu_item_id', '') <> '' and value->>'menu_item_id' = v_dish->>'menu_item_id')
        or lower(value->>'nombre') = lower(v_dish->>'nombre')
      order by case when value->>'id' = v_dish->>'id' then 0
        when value->>'menu_item_id' = v_dish->>'menu_item_id' then 1 else 2 end
      limit 1;

    v_name := translate(lower(coalesce(v_dish->>'nombre', '')), 'áéíóú', 'aeiou');
    if v_dish->>'estado' = 'listo' and v_name like '%bombones%' and v_name like '%ocultos%'
      and (p_finish_dish_id is not null or coalesce(v_old_dish->>'estado', 'pendiente') <> 'listo') then
      v_finish := true;
    end if;

    if coalesce(v_old_dish->>'estado', 'pendiente') is distinct from v_dish->>'estado' then
      v_stamp := coalesce(v_stamps->(v_dish->>'id'), '{}'::jsonb);
      if v_dish->>'estado' = 'en_preparacion' then
        v_stamp := v_stamp || jsonb_build_object('working_at', v_now);
      elsif v_dish->>'estado' = 'listo' then
        v_stamp := v_stamp || jsonb_build_object('served_at', v_now);
        if v_name like '%platano%' and v_name like '%cacao%' and v_name like '%tonka%' then
          v_timer := v_timer || jsonb_build_object('last_plated_at', v_now);
        end if;
      end if;
      v_stamps := jsonb_set(v_stamps, array[v_dish->>'id'], v_stamp, true);
    end if;
  end loop;

  v_timer := v_timer || jsonb_build_object('dessert_timestamps', v_stamps);

  -- Finalización garantizada en todas las mesas (incluso si nunca se inició manualmente en Sala)
  if v_finish and coalesce(v_timer->>'status', 'SIN_INICIAR') <> 'FINALIZADA' then
    v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
    if v_timer->>'status' = 'EN_CURSO' and v_timer->>'running_since' is not null then
      v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
    end if;
    v_timer := (v_timer - 'running_since' - 'paused_at') || jsonb_build_object(
      'status', 'FINALIZADA',
      'started_at', coalesce((v_timer->>'started_at')::timestamptz, v_now),
      'finished_at', v_now,
      'elapsed_seconds', v_elapsed,
      'total_minutes', floor(v_elapsed / 60)
    );
  elsif v_any_active and coalesce(v_timer->>'status', 'SIN_INICIAR') = 'SIN_INICIAR' then
    -- Auto-inicio garantizado al activar el primer postre en Postres
    v_timer := v_timer || jsonb_build_object(
      'status', 'EN_CURSO',
      'started_at', v_now,
      'mezcal_at', v_now,
      'mezcal_elapsed_seconds', 0,
      'running_since', v_now,
      'elapsed_seconds', 0
    );
  end if;

  v_board := jsonb_set(v_clean_input, '{updated_at}', to_jsonb(v_now), true);
  update public.shift_comandas
  set dessert_board = jsonb_set(coalesce(dessert_board, '{}'::jsonb), array[p_reserva_id], v_board, true),
      table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
      updated_at = v_now
  where id = v_row.id;

  return v_board;
end;
$$;

revoke all on function public.save_dessert_board(date, text, jsonb, text, text) from public, anon;
grant execute on function public.save_dessert_board(date, text, jsonb, text, text) to authenticated;

create or replace function public.save_dessert_board_v2(
  p_fecha date,
  p_reserva_id text,
  p_board jsonb,
  p_expected_updated_at text,
  p_finish_dish_id text,
  p_mark_served boolean
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row public.shift_comandas%rowtype;
  v_before jsonb;
  v_result jsonb;
  v_timer jsonb;
  v_dish jsonb;
  v_old jsonb;
  v_served boolean := false;
  v_elapsed numeric;
  v_now timestamptz;
begin
  if auth.uid() is null or not public.has_module_access('postres', 'edit') then
    raise exception 'Sin permiso para modificar postres' using errcode = '42501';
  end if;

  select * into strict v_row from public.shift_comandas
    where fecha = p_fecha or service_date = p_fecha for update;
  v_before := v_row.dessert_board->p_reserva_id;
  if v_before is null and jsonb_typeof(v_row.comandas) = 'array' then
    select item->'dessert_board' into v_before
      from jsonb_array_elements(v_row.comandas) item
      where item->>'id' = p_reserva_id limit 1;
  end if;

  if p_mark_served and jsonb_typeof(p_board->'dishes') = 'array' then
    for v_dish in select value from jsonb_array_elements(p_board->'dishes') where value->>'estado' = 'listo' loop
      select value into v_old
        from jsonb_array_elements(case when jsonb_typeof(v_before->'dishes') = 'array'
          then v_before->'dishes' else '[]'::jsonb end)
        where value->>'id' = v_dish->>'id'
          or (coalesce(v_dish->>'menu_item_id', '') <> '' and value->>'menu_item_id' = v_dish->>'menu_item_id')
          or lower(value->>'nombre') = lower(v_dish->>'nombre')
        limit 1;
      if coalesce(v_old->>'estado', 'pendiente') <> 'listo' then
        v_served := true;
        exit;
      end if;
    end loop;
  end if;

  v_result := public.save_dessert_board(p_fecha, p_reserva_id, p_board, p_expected_updated_at, p_finish_dish_id);

  select * into strict v_row from public.shift_comandas where id = v_row.id;
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  if v_served and v_timer->>'postres_at' is null then
    v_now := greatest(clock_timestamp(), v_row.updated_at + interval '1 millisecond');
    v_timer := v_timer || jsonb_build_object('postres_at', v_now);
    if v_timer->>'status' in ('EN_CURSO', 'PAUSADA', 'FINALIZADA') then
      v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
      if v_timer->>'status' = 'EN_CURSO' and v_timer->>'running_since' is not null then
        v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
      end if;
      v_timer := v_timer || jsonb_build_object('postres_elapsed_seconds', v_elapsed);
    end if;
    update public.shift_comandas
      set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
          updated_at = v_now
      where id = v_row.id;
  end if;

  return v_result;
end;
$$;

revoke all on function public.save_dessert_board_v2(date, text, jsonb, text, text, boolean) from public, anon;
grant execute on function public.save_dessert_board_v2(date, text, jsonb, text, text, boolean) to authenticated;

-- 5.6 Modo Domingo (draw_sunday_luck_unchecked y draw_sunday_luck idempotentes sin rename)
create or replace function public.draw_sunday_luck_unchecked(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
  v_today date := (now() at time zone 'America/Cancun')::date;
  v_round bigint;
  v_previous text;
  v_settings jsonb;
  v_choice record;
  v_draw public.sunday_luck_draws%rowtype;
  v_new_round boolean := false;
  v_attempt integer;
begin
  select role, coalesce(nullif(trim(nombre), ''), email) into v_role, v_name
    from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in (
    'admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pasteleria'
  ) then
    raise exception 'Sin permiso para tirar el dado' using errcode = '42501';
  end if;
  if p_date is distinct from v_today or extract(isodow from v_today) <> 7 then
    raise exception 'El dado solo está disponible el domingo actual en Cancún';
  end if;

  select round_number into strict v_round from public.sunday_luck_round where singleton for update;
  select luck_key into v_previous from public.sunday_luck_draws
    where draw_date = v_today and drawn_by = auth.uid() and is_active;
  select value into v_settings from public.app_settings where key = 'sunday_off_duty';
  v_settings := coalesce(v_settings, '{}'::jsonb);
  if jsonb_typeof(v_settings) <> 'object'
    or (v_settings ? 'fortunes' and jsonb_typeof(v_settings->'fortunes') <> 'array')
    or (v_settings ? 'missions' and jsonb_typeof(v_settings->'missions') <> 'array') then
    raise exception 'La configuración de Modo Domingo no tiene un formato válido';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_settings->'fortunes', '[]'::jsonb) ||
      coalesce(v_settings->'missions', '[]'::jsonb)) entry
    where jsonb_typeof(entry) <> 'string' or trim(entry #>> '{}') = ''
  ) then
    raise exception 'Las ideas adicionales de Modo Domingo no son válidas';
  end if;

  for v_attempt in 1..2 loop
    with ideas as (
      select luck_key, luck_text, luck_tag, 0 as priority from public.sunday_luck_catalog
      union all
      select md5(lower(trim(value))), trim(value), 'suerte', 1
        from jsonb_array_elements_text(coalesce(v_settings->'fortunes', '[]'::jsonb))
      union all
      select md5(lower(trim(value))), trim(value), 'mision', 1
        from jsonb_array_elements_text(coalesce(v_settings->'missions', '[]'::jsonb))
    ), unique_ideas as (
      select distinct on (luck_key) luck_key, luck_text, luck_tag
      from ideas order by luck_key, priority, luck_tag
    )
    select i.luck_key, i.luck_text, i.luck_tag into v_choice
    from unique_ideas i
    where i.luck_key is distinct from v_previous
      and not exists (
        select 1 from public.sunday_luck_draws d
        where d.luck_key = i.luck_key and d.draw_date = v_today and d.is_active
      )
      and (v_new_round or not exists (
        select 1 from public.sunday_luck_draws d
        where d.luck_key = i.luck_key and d.round_number = v_round
      ))
    order by random() limit 1;
    if found then exit; end if;
    if v_attempt = 1 then
      v_round := v_round + 1;
      v_new_round := true;
    end if;
  end loop;
  if v_choice.luck_key is null then
    raise exception 'No hay suertes libres; pide al administrador que agregue nuevas ideas';
  end if;

  if v_new_round then
    update public.sunday_luck_round set round_number = v_round where singleton;
  end if;
  update public.sunday_luck_draws set is_active = false
    where draw_date = v_today and drawn_by = auth.uid() and is_active;
  insert into public.sunday_luck_draws
    (draw_date, luck_key, luck_text, luck_tag, drawn_by, drawn_by_name, round_number)
  values
    (v_today, v_choice.luck_key, v_choice.luck_text, v_choice.luck_tag, auth.uid(), v_name, v_round)
  returning * into v_draw;
  return jsonb_build_object('draw', to_jsonb(v_draw), 'new_round', v_new_round);
end;
$$;

revoke all on function public.draw_sunday_luck_unchecked(date) from public, anon, authenticated;

create or replace function public.draw_sunday_luck(p_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_today date := (now() at time zone 'America/Cancun')::date;
  v_draw public.sunday_luck_draws%rowtype;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in (
    'admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pasteleria'
  ) then
    raise exception 'Sin permiso para tirar el dado' using errcode = '42501';
  end if;
  if p_date is distinct from v_today or extract(isodow from v_today) <> 7 then
    raise exception 'El dado solo está disponible el domingo actual en Cancún';
  end if;

  perform 1 from public.sunday_luck_round where singleton for update;
  if not found then
    raise exception 'No se encontró la ronda del dado';
  end if;
  select * into v_draw from public.sunday_luck_draws
    where draw_date = v_today and drawn_by = auth.uid()
    order by is_active desc, created_at desc, id desc limit 1;
  if found then
    return jsonb_build_object('draw', to_jsonb(v_draw), 'new_round', false);
  end if;
  return public.draw_sunday_luck_unchecked(p_date);
end;
$$;

revoke all on function public.draw_sunday_luck(date) from public, anon;
grant execute on function public.draw_sunday_luck(date) to authenticated;

-- 5.7 RPCs de Pedidos de Almacén, SAP y Costo de Cierre (pedidos-sap-cierre.sql + cobertura)
create or replace function public.create_warehouse_order(p_date date, p_photo_path text, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_item jsonb;
  v_item_name text;
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para crear pedidos' using errcode = '42501';
  end if;
  if p_date is null or p_photo_path is null or p_photo_path not like auth.uid()::text || '/%'
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Pedido inválido';
  end if;
  insert into public.warehouse_orders (order_date, loaded_date, photo_path, created_by)
    values (p_date, p_date, p_photo_path, auth.uid()) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_item_name := coalesce(nullif(btrim(v_item->>'product_name'), ''), nullif(btrim(v_item->>'item_name'), ''), nullif(btrim(v_item->>'name'), ''));
    insert into public.warehouse_order_items (order_id, product_name, item_name, name, requested_qty, unit, normalized_name)
      values (v_id, v_item_name, v_item_name, v_item_name, (v_item->>'requested_qty')::numeric, coalesce(v_item->>'unit', ''), '');
  end loop;
  return v_id;
end;
$$;

revoke all on function public.create_warehouse_order(date, text, jsonb) from public, anon, authenticated;

create or replace function public.create_warehouse_order_v2(p_loaded date, p_delivery date, p_photo_path text, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_item jsonb;
  v_item_name text;
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para crear pedidos' using errcode = '42501';
  end if;
  if p_loaded is null or p_delivery is null or p_photo_path is null or p_photo_path not like auth.uid()::text || '/%'
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Pedido inválido';
  end if;
  if p_delivery < (now() at time zone 'America/Cancun')::date
    and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Solo administración puede crear pedidos archivados' using errcode = '42501';
  end if;
  insert into public.warehouse_orders (order_date, loaded_date, delivery_date, photo_path, created_by)
    values (p_loaded, p_loaded, p_delivery, p_photo_path, auth.uid()) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_item_name := coalesce(nullif(btrim(v_item->>'product_name'), ''), nullif(btrim(v_item->>'item_name'), ''), nullif(btrim(v_item->>'name'), ''));
    insert into public.warehouse_order_items (order_id, product_name, item_name, name, requested_qty, unit, normalized_name)
      values (v_id, v_item_name, v_item_name, v_item_name, (v_item->>'requested_qty')::numeric, coalesce(v_item->>'unit', ''), '');
  end loop;
  return v_id;
end;
$$;

revoke all on function public.create_warehouse_order_v2(date, date, text, jsonb) from public, anon;
grant execute on function public.create_warehouse_order_v2(date, date, text, jsonb) to authenticated;

create or replace function public.create_warehouse_order_v3(
  p_loaded date, p_delivery date, p_photo_path text, p_items jsonb, p_coverage_days integer
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_item jsonb;
  v_item_name text;
  v_price numeric;
  v_qty numeric;
  v_total numeric;
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para crear pedidos' using errcode = '42501';
  end if;
  if p_loaded is null or p_delivery is null or p_photo_path is null or p_photo_path not like auth.uid()::text || '/%'
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 500
    or p_coverage_days is null or p_coverage_days < 1 then
    raise exception 'Pedido inválido';
  end if;
  if p_delivery < (now() at time zone 'America/Cancun')::date
    and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Solo administración puede crear pedidos archivados' using errcode = '42501';
  end if;

  insert into public.warehouse_orders (order_date, loaded_date, delivery_date, photo_path, created_by, coverage_days)
    values (p_loaded, p_loaded, p_delivery, p_photo_path, auth.uid(), p_coverage_days) returning id into v_id;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_item_name := coalesce(
      nullif(btrim(v_item->>'product_name'), ''),
      nullif(btrim(v_item->>'item_name'), ''),
      nullif(btrim(v_item->>'name'), '')
    );
    if v_item_name is null or v_item_name ~* '^total\s+del\s+gasto$' then
      raise exception 'Insumo inválido';
    end if;
    v_qty := nullif(v_item->>'requested_qty', '')::numeric;
    v_price := nullif(v_item->>'unit_price', '')::numeric;
    v_total := nullif(v_item->>'line_total', '')::numeric;
    if (v_qty is not null and (v_qty < 0 or v_qty::text in ('NaN', 'Infinity', '-Infinity')))
      or (v_price is not null and (v_price < 0 or v_price::text in ('NaN', 'Infinity', '-Infinity') or v_price <> round(v_price, 2)))
      or (v_total is not null and (v_qty is null or v_price is null or v_total <> round(v_qty * v_price, 2))) then
      raise exception 'Cantidad, precio o importe inválido para %', v_item_name;
    end if;

    insert into public.warehouse_order_items (
      order_id, product_name, item_name, name, requested_qty, unit, normalized_name, unit_price, material_code, segment
    ) values (
      v_id, v_item_name, v_item_name, v_item_name, v_qty, coalesce(v_item->>'unit', ''), '',
      v_price, nullif(btrim(v_item->>'material_code'), ''), nullif(btrim(v_item->>'segment'), '')
    );
  end loop;

  return v_id;
end;
$$;

revoke all on function public.create_warehouse_order_v3(date, date, text, jsonb, integer) from public, anon;
grant execute on function public.create_warehouse_order_v3(date, date, text, jsonb, integer) to authenticated;

create or replace function public.archive_expired_warehouse_orders()
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'read') then
    raise exception 'Sin permiso para consultar pedidos' using errcode = '42501';
  end if;
  update public.warehouse_orders
    set archived_at = (delivery_date + 1)::timestamp at time zone 'America/Cancun'
    where delivery_date < (now() at time zone 'America/Cancun')::date and archived_at is null;
end;
$$;

revoke all on function public.archive_expired_warehouse_orders() from public, anon;
grant execute on function public.archive_expired_warehouse_orders() to authenticated;

create or replace function public.clarify_warehouse_alert(p_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or not (
    public.has_module_access('pedidos', 'edit')
    or exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
  ) then
    raise exception 'Sin permiso para aclarar alertas de faltantes' using errcode = '42501';
  end if;
  update public.admin_stockout_alerts
    set status = 'ACLARADA',
        clarified_at = clock_timestamp(),
        clarified_by = auth.uid(),
        updated_at = clock_timestamp()
    where id = p_id and status = 'ACTIVA';
  if not found then
    raise exception 'La alerta ya fue aclarada o no existe';
  end if;
end;
$$;

revoke all on function public.clarify_warehouse_alert(uuid) from public, anon;
grant execute on function public.clarify_warehouse_alert(uuid) to authenticated;

create or replace function public.get_warehouse_closure_cost(p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
set row_security = off
as $$
declare
  v_count bigint;
  v_missing bigint;
  v_amount numeric;
begin
  if auth.uid() is null or not (public.has_module_access('cierre', 'read') or public.has_module_access('historico', 'read')) then
    raise exception 'Sin permiso para consultar costos de cierre' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Fecha de cierre requerida';
  end if;
  select
    count(*),
    count(*) filter (where delivered_total_amount is null),
    coalesce(sum(floor(delivered_total_amount * 100 / coverage_days)
      + case when p_date - coverage_start < mod(delivered_total_amount * 100, coverage_days) then 1 else 0 end), 0) / 100
    into v_count, v_missing, v_amount
    from public.warehouse_orders
    where p_date between coverage_start and coverage_end;

  return jsonb_build_object(
    'order_count', v_count,
    'incomplete_count', v_missing,
    'amount', case when v_missing > 0 then null else v_amount end
  );
end;
$$;

revoke all on function public.get_warehouse_closure_cost(date) from public, anon;
grant execute on function public.get_warehouse_closure_cost(date) to authenticated;

create or replace function public.upsert_allergy_template(
  p_id uuid,
  p_keyword text,
  p_alergia_limpia text default '',
  p_sustitucion_sugerida text default '',
  p_sustituciones_por_tiempo jsonb default '{}'::jsonb,
  p_activo boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_id uuid;
  v_kw text := btrim(coalesce(p_keyword, ''));
  v_label text := coalesce(nullif(btrim(p_alergia_limpia), ''), v_kw);
  v_rule text := btrim(coalesce(p_sustitucion_sugerida, ''));
  v_subs jsonb := case
    when jsonb_typeof(p_sustituciones_por_tiempo) = 'object' then p_sustituciones_por_tiempo
    else '{}'::jsonb
  end;
begin
  if auth.uid() is null or not (
    public.has_module_access('menu', 'edit')
    or public.has_module_access('comandas', 'edit')
  ) then
    raise exception 'Sin permiso para guardar plantillas de alergias' using errcode = '42501';
  end if;

  if v_kw = '' then
    raise exception 'La palabra clave de la plantilla es obligatoria';
  end if;

  select id into v_id
    from public.allergy_templates
    where id = p_id
       or lower(btrim(keyword)) = lower(v_kw)
    order by case when id = p_id then 0 else 1 end
    limit 1;

  if v_id is not null then
    update public.allergy_templates
      set keyword = v_kw,
          alergia_limpia = v_label,
          sustitucion_sugerida = v_rule,
          sustituciones_por_tiempo = v_subs,
          activo = coalesce(p_activo, true)
      where id = v_id;
  else
    v_id := coalesce(p_id, gen_random_uuid());
    insert into public.allergy_templates (
      id, keyword, alergia_limpia, sustitucion_sugerida, sustituciones_por_tiempo, activo
    ) values (
      v_id, v_kw, v_label, v_rule, v_subs, coalesce(p_activo, true)
    );
  end if;

  return v_id;
end;
$$;

revoke all on function public.upsert_allergy_template(uuid, text, text, text, jsonb, boolean) from public, anon;
grant execute on function public.upsert_allergy_template(uuid, text, text, text, jsonb, boolean) to authenticated;

-- =============================================================================
-- 6. ROW LEVEL SECURITY (RLS) CONSOLIDADA E IDEMPOTENTE
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.login_logs enable row level security;
alter table public.app_settings enable row level security;
alter table public.audit_logs enable row level security;
alter table public.shift_comandas enable row level security;
alter table public.menu_items enable row level security;
alter table public.allergy_templates enable row level security;
alter table public.event_menus enable row level security;
alter table public.event_menu_items enable row level security;
alter table public.daily_cash_reports enable row level security;
alter table public.daily_closures enable row level security;
alter table public.monday_meeting_notes enable row level security;
alter table public.sunday_luck_catalog enable row level security;
alter table public.sunday_luck_round enable row level security;
alter table public.sunday_luck_draws enable row level security;
alter table public.warehouse_orders enable row level security;
alter table public.warehouse_order_items enable row level security;
alter table public.admin_stockout_alerts enable row level security;
alter table public.warehouse_stockout_events enable row level security;

revoke all on public.sunday_luck_catalog, public.sunday_luck_round, public.sunday_luck_draws from anon, authenticated;
grant select on public.sunday_luck_draws to authenticated;

-- Limpieza limpia de políticas previas en tablas públicas para evitar conflictos o duplicados
do $$
declare
  v_pol record;
begin
  for v_pol in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = any (array[
        'profiles', 'login_logs', 'app_settings', 'audit_logs',
        'shift_comandas', 'menu_items', 'allergy_templates',
        'event_menus', 'event_menu_items', 'daily_cash_reports',
        'daily_closures', 'monday_meeting_notes', 'sunday_luck_draws',
        'warehouse_orders', 'warehouse_order_items', 'admin_stockout_alerts'
      ])
  loop
    execute format('drop policy if exists %I on %I.%I', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  end loop;
end;
$$;

-- 6.1 profiles
create policy "Usuarios autenticados pueden ver perfiles"
  on public.profiles for select to authenticated
  using (true);

create policy "Admins pueden gestionar perfiles"
  on public.profiles for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- 6.2 login_logs
create policy "Admin lee login_logs"
  on public.login_logs for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

create policy "Usuarios registran su propio acceso"
  on public.login_logs for insert to authenticated
  with check (user_id is null or user_id = auth.uid());

-- 6.3 app_settings
create policy "Lectura restringida de ajustes operativos"
  on public.app_settings for select to anon, authenticated
  using (
    key <> 'ops_access_delegation'
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

create policy "Admin escribe app_settings"
  on public.app_settings for all to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- 6.4 audit_logs
create policy "Roles operativos leen audit_logs"
  on public.audit_logs for select to authenticated
  using (exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
  ));

create policy "Roles operativos insertan audit_logs"
  on public.audit_logs for insert to authenticated
  with check (auth.uid() = actor_id);

-- 6.5 shift_comandas
create policy "Delegated read shift comandas"
  on public.shift_comandas for select to authenticated
  using (
    public.has_module_access('comandas', 'read')
    or public.has_module_access('postres', 'read')
    or public.has_module_access('caja', 'read')
    or public.has_module_access('cierre', 'read')
    or public.has_module_access('historico', 'read')
  );

create policy "Delegated insert shift comandas"
  on public.shift_comandas for insert to authenticated
  with check (public.has_module_access('comandas', 'edit'));

create policy "Delegated update shift comandas"
  on public.shift_comandas for update to authenticated
  using (
    public.has_module_access('comandas', 'edit')
    or public.has_module_access('postres', 'edit')
    or public.has_module_access('caja', 'edit')
    or public.has_module_access('cierre', 'edit')
  )
  with check (
    public.has_module_access('comandas', 'edit')
    or public.has_module_access('postres', 'edit')
    or public.has_module_access('caja', 'edit')
    or public.has_module_access('cierre', 'edit')
  );

create policy "Delegated delete shift comandas"
  on public.shift_comandas for delete to authenticated
  using (
    public.has_module_access('comandas', 'edit')
    and exists (
      select 1 from public.profiles p where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef')
    )
  );

-- 6.6 menu_items, allergy_templates, event_menus, event_menu_items
do $$
declare
  v_table text;
begin
  foreach v_table in array array['menu_items', 'allergy_templates', 'event_menus', 'event_menu_items'] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_module_access(''menu'', ''read'') or public.has_module_access(''comandas'', ''read'') or public.has_module_access(''postres'', ''read''))',
      'Delegated read ' || v_table, v_table
    );
    if v_table = 'allergy_templates' then
      execute format(
        'create policy %I on public.%I for all to authenticated using (public.has_module_access(''menu'', ''edit'') or public.has_module_access(''comandas'', ''edit'')) with check (public.has_module_access(''menu'', ''edit'') or public.has_module_access(''comandas'', ''edit''))',
        'Delegated edit ' || v_table, v_table
      );
    else
      execute format(
        'create policy %I on public.%I for all to authenticated using (public.has_module_access(''menu'', ''edit'')) with check (public.has_module_access(''menu'', ''edit''))',
        'Delegated edit ' || v_table, v_table
      );
    end if;
  end loop;
end;
$$;

-- 6.7 daily_cash_reports
create policy "Delegated read daily cash reports"
  on public.daily_cash_reports for select to authenticated
  using (
    public.has_module_access('caja', 'read')
    or public.has_module_access('cierre', 'read')
    or public.has_module_access('historico', 'read')
  );

create policy "Delegated insert daily cash reports"
  on public.daily_cash_reports for insert to authenticated
  with check (public.has_module_access('caja', 'edit'));

create policy "Delegated update daily cash reports"
  on public.daily_cash_reports for update to authenticated
  using (public.has_module_access('caja', 'edit'))
  with check (public.has_module_access('caja', 'edit'));

create policy "Delegated delete daily cash reports"
  on public.daily_cash_reports for delete to authenticated
  using (public.has_module_access('caja', 'edit'));

-- 6.8 daily_closures
create policy "Delegated read daily closures"
  on public.daily_closures for select to authenticated
  using (
    public.has_module_access('cierre', 'read')
    or public.has_module_access('historico', 'read')
  );

create policy "Delegated insert daily closures"
  on public.daily_closures for insert to authenticated
  with check (public.has_module_access('cierre', 'edit'));

create policy "Delegated update daily closures"
  on public.daily_closures for update to authenticated
  using (public.has_module_access('cierre', 'edit'))
  with check (public.has_module_access('cierre', 'edit'));

create policy "Delegated delete daily closures"
  on public.daily_closures for delete to authenticated
  using (public.has_module_access('cierre', 'edit'));

-- 6.9 monday_meeting_notes
create policy "Leaders read delegated own notes and admins read all"
  on public.monday_meeting_notes for select to authenticated
  using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
    or (
      author_id = auth.uid()
      and public.has_module_access('notas', 'read')
      and exists (select 1 from public.profiles p where p.id = auth.uid()
        and p.role in ('gerente_capitan', 'sous_chef'))
    )
  );

create policy "Leaders insert delegated own notes"
  on public.monday_meeting_notes for insert to authenticated
  with check (
    author_id = auth.uid()
    and public.has_module_access('notas', 'edit')
    and exists (select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'gerente_capitan', 'sous_chef'))
  );

create policy "Authors and admins update delegated notes"
  on public.monday_meeting_notes for update to authenticated
  using (
    (author_id = auth.uid() and public.has_module_access('notas', 'edit'))
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  )
  with check (
    (author_id = auth.uid() and public.has_module_access('notas', 'edit'))
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

create policy "Authors delete delegated own notes"
  on public.monday_meeting_notes for delete to authenticated
  using (
    author_id = auth.uid()
    and public.has_module_access('notas', 'edit')
    and exists (select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'gerente_capitan', 'sous_chef'))
  );

-- 6.10 sunday_luck_draws
create policy "Operational roles read sunday draws"
  on public.sunday_luck_draws for select to authenticated
  using (exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pasteleria')
  ));

-- 6.11 warehouse_orders, warehouse_order_items y admin_stockout_alerts
-- Permisivas delegadas (pasteleria incluida vía has_module_access('pedidos', 'edit'))
create policy "Delegated read warehouse orders"
  on public.warehouse_orders for select to authenticated
  using (public.has_module_access('pedidos', 'read'));

create policy "Delegated create warehouse orders"
  on public.warehouse_orders for insert to authenticated
  with check (public.has_module_access('pedidos', 'edit') and created_by = auth.uid());

create policy "Delegated update warehouse orders"
  on public.warehouse_orders for update to authenticated
  using (public.has_module_access('pedidos', 'edit'))
  with check (public.has_module_access('pedidos', 'edit'));

create policy "Delegated delete warehouse orders"
  on public.warehouse_orders for delete to authenticated
  using (public.has_module_access('pedidos', 'edit'));

-- Restrictivas de archivo en warehouse_orders
create policy "Warehouse archive select"
  on public.warehouse_orders as restrictive for select to authenticated
  using (public.warehouse_order_visible(id));

create policy "Warehouse archive insert"
  on public.warehouse_orders as restrictive for insert to authenticated
  with check (
    delivery_date is not null and (
      delivery_date >= (now() at time zone 'America/Cancun')::date
      or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
    )
  );

create policy "Warehouse archive update"
  on public.warehouse_orders as restrictive for update to authenticated
  using (public.warehouse_order_visible(id))
  with check (
    delivery_date is null
    or delivery_date >= (now() at time zone 'America/Cancun')::date
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

create policy "Warehouse archive delete"
  on public.warehouse_orders as restrictive for delete to authenticated
  using (public.warehouse_order_visible(id));

-- Permisivas delegadas en warehouse_order_items (permite a pasteleria confirmar/negar insumos según has_module_access('pedidos', 'edit'))
create policy "Delegated read warehouse items"
  on public.warehouse_order_items for select to authenticated
  using (public.has_module_access('pedidos', 'read'));

create policy "Delegated insert warehouse items"
  on public.warehouse_order_items for insert to authenticated
  with check (public.has_module_access('pedidos', 'edit'));

create policy "Delegated update warehouse items"
  on public.warehouse_order_items for update to authenticated
  using (public.has_module_access('pedidos', 'edit'))
  with check (public.has_module_access('pedidos', 'edit'));

create policy "Delegated delete warehouse items"
  on public.warehouse_order_items for delete to authenticated
  using (public.has_module_access('pedidos', 'edit'));

-- Restrictivas de archivo en warehouse_order_items
create policy "Warehouse item archive select"
  on public.warehouse_order_items as restrictive for select to authenticated
  using (public.warehouse_order_visible(order_id));

create policy "Warehouse item archive insert"
  on public.warehouse_order_items as restrictive for insert to authenticated
  with check (public.warehouse_order_visible(order_id));

create policy "Warehouse item archive update"
  on public.warehouse_order_items as restrictive for update to authenticated
  using (public.warehouse_order_visible(order_id))
  with check (public.warehouse_order_visible(order_id));

create policy "Warehouse item archive delete"
  on public.warehouse_order_items as restrictive for delete to authenticated
  using (public.warehouse_order_visible(order_id));

create policy "Admins read stockout alerts"
  on public.admin_stockout_alerts for select to authenticated
  using (
    public.has_module_access('pedidos', 'read')
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

-- =============================================================================
-- 7. STORAGE BUCKETS Y POLÍTICAS DE OBJETOS (comandas-pdfs, warehouse-orders, brand-logos)
-- =============================================================================

insert into storage.buckets (id, name, public)
values ('comandas-pdfs', 'comandas-pdfs', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('warehouse-orders', 'warehouse-orders', false)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('brand-logos', 'brand-logos', true)
on conflict (id) do update set public = true;

drop policy if exists "Roles operativos leen PDFs" on storage.objects;
drop policy if exists "Roles operativos suben PDFs" on storage.objects;
drop policy if exists "Delegated roles read comandas PDFs" on storage.objects;
drop policy if exists "Delegated roles upload comandas PDFs" on storage.objects;
drop policy if exists "Delegated roles update comandas PDFs" on storage.objects;
drop policy if exists "Warehouse roles read photos" on storage.objects;
drop policy if exists "Managers upload warehouse photos" on storage.objects;
drop policy if exists "Managers remove own warehouse photos" on storage.objects;
drop policy if exists "Delegated roles read warehouse photos" on storage.objects;
drop policy if exists "Managers upload delegated warehouse photos" on storage.objects;
drop policy if exists "Managers remove own delegated warehouse photos" on storage.objects;
drop policy if exists "Warehouse photo archive select" on storage.objects;
drop policy if exists "Warehouse photo archive delete" on storage.objects;
drop policy if exists "Public read brand logos" on storage.objects;
drop policy if exists "Admin upload brand logos" on storage.objects;
drop policy if exists "Admin update brand logos" on storage.objects;
drop policy if exists "Admin delete brand logos" on storage.objects;

create policy "Delegated roles read comandas PDFs"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'comandas-pdfs'
    and (
      public.has_module_access('comandas', 'read')
      or public.has_module_access('cierre', 'read')
      or public.has_module_access('caja', 'read')
      or public.has_module_access('historico', 'read')
    )
  );

create policy "Delegated roles upload comandas PDFs"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'comandas-pdfs'
    and (
      public.has_module_access('comandas', 'edit')
      or public.has_module_access('cierre', 'edit')
      or public.has_module_access('caja', 'edit')
    )
  );

create policy "Delegated roles update comandas PDFs"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'comandas-pdfs'
    and (
      public.has_module_access('comandas', 'edit')
      or public.has_module_access('cierre', 'edit')
      or public.has_module_access('caja', 'edit')
    )
  )
  with check (
    bucket_id = 'comandas-pdfs'
    and (
      public.has_module_access('comandas', 'edit')
      or public.has_module_access('cierre', 'edit')
      or public.has_module_access('caja', 'edit')
    )
  );

create policy "Delegated roles read warehouse photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'warehouse-orders'
    and public.has_module_access('pedidos', 'read')
  );

create policy "Managers upload delegated warehouse photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'warehouse-orders'
    and public.has_module_access('pedidos', 'edit')
    and name like auth.uid()::text || '/%'
  );

create policy "Managers remove own delegated warehouse photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'warehouse-orders'
    and owner_id = auth.uid()::text
    and public.has_module_access('pedidos', 'edit')
  );

create policy "Warehouse photo archive select"
  on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'warehouse-orders' or public.warehouse_photo_visible(name));

create policy "Warehouse photo archive delete"
  on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'warehouse-orders' or public.warehouse_photo_visible(name));

create policy "Public read brand logos"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'brand-logos');

create policy "Admin upload brand logos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'brand-logos'
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

create policy "Admin update brand logos"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'brand-logos'
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  )
  with check (
    bucket_id = 'brand-logos'
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

create policy "Admin delete brand logos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'brand-logos'
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

-- =============================================================================
-- 8. PUBLICACIÓN SUPABASE REALTIME IDEMPOTENTE
-- =============================================================================

do $$
declare
  v_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array array[
      'shift_comandas', 'audit_logs', 'warehouse_orders', 'warehouse_order_items',
      'admin_stockout_alerts', 'monday_meeting_notes', 'daily_cash_reports',
      'daily_closures', 'app_settings', 'profiles', 'menu_items',
      'allergy_templates', 'event_menus', 'event_menu_items', 'sunday_luck_draws'
    ] loop
      if to_regclass('public.' || v_table) is not null and not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end;
$$;

commit;

NOTIFY pgrst, 'reload config';
NOTIFY pgrst, 'reload schema';
