-- Esquema completo para lechique-ops (Supabase)
-- Ejecutar en el SQL Editor de tu proyecto Supabase.

-- 1. Perfiles de usuario, puesto solicitado y rol activo
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  nombre text,
  requested_role text,
  role text not null default 'pendiente' check (
    role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pendiente')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "Usuarios autenticados pueden ver perfiles"
  on public.profiles for select
  to authenticated
  using (true);

create policy "Admins pueden gestionar perfiles"
  on public.profiles for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

-- Trigger para crear perfil automáticamente en auth.signUp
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
    new.email,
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
  for each row execute procedure public.handle_new_user();

-- 2. shift_comandas (gestión manual y PDF, sin extensión ni RPC de OpenTable)
create table if not exists public.shift_comandas (
  id uuid primary key default gen_random_uuid(),
  fecha date not null default current_date,
  service_date date,
  turno text not null check (turno in ('comida', 'cena', 'evento_privado')),
  folio text not null,
  mesa text not null,
  huesped text not null,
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
  cancelled_comandas jsonb not null default '[]'::jsonb,
  celebraciones text,
  guest_profiles jsonb not null default '[]'::jsonb,
  alergias_limpias text[] default '{}',
  cambios_aplicados integer not null default 0,
  sustituciones jsonb not null default '{}'::jsonb,
  pax integer not null default 2 check (pax > 0),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'en_preparacion', 'servida', 'cerrada')),
  origen text not null default 'manual' check (origen in ('manual', 'pdf_import')),
  pdf_url text,
  pdf_nombre text,
  notas text,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shift_comandas_fecha_turno_idx on public.shift_comandas (fecha, turno);
create index if not exists shift_comandas_service_date_turno_idx on public.shift_comandas (service_date, turno);

alter table public.shift_comandas enable row level security;

create policy "Roles activos leen shift_comandas"
  on public.shift_comandas for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero')
    )
  );

create policy "Roles operativos insertan shift_comandas"
  on public.shift_comandas for insert
  to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

create policy "Roles operativos actualizan shift_comandas"
  on public.shift_comandas for update
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

create policy "Admin y gerente_capitan eliminan shift_comandas"
  on public.shift_comandas for delete
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef')
    )
  );

-- 3. Bitácora de auditoría (audit_logs)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users (id) on delete set null,
  actor_email text not null,
  actor_role text not null,
  action text not null,
  entity text not null default 'shift_comandas',
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);

alter table public.audit_logs enable row level security;

create policy "Roles operativos leen audit_logs"
  on public.audit_logs for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

create policy "Roles operativos insertan audit_logs"
  on public.audit_logs for insert
  to authenticated
  with check (auth.uid() = actor_id);

-- 4. Menú de Comandas (menu_items) y Plantillas de Alergias (allergy_templates)
create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  orden numeric not null default 1,
  seccion text not null,
  platillo text not null,
  alergenos text,
  descripcion text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.menu_items enable row level security;

create policy "Roles activos leen menu_items"
  on public.menu_items for select
  to authenticated
  using (true);

create policy "Roles operativos gestionan menu_items"
  on public.menu_items for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

create table if not exists public.allergy_templates (
  id uuid primary key default gen_random_uuid(),
  keyword text not null,
  alergia_limpia text not null,
  sustitucion_sugerida text not null,
  sustituciones_por_tiempo jsonb not null default '{}'::jsonb,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.allergy_templates enable row level security;

create policy "Roles activos leen allergy_templates"
  on public.allergy_templates for select
  to authenticated
  using (true);

create policy "Roles operativos gestionan allergy_templates"
  on public.allergy_templates for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

-- 4b. Menús de Evento Especial (event_menus y event_menu_items)
create table if not exists public.event_menus (
  id uuid primary key default gen_random_uuid(),
  event_date date not null unique,
  event_name text not null,
  guest_chef text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.event_menus enable row level security;

create policy "Roles activos leen event_menus"
  on public.event_menus for select
  to authenticated
  using (true);

create policy "Roles operativos gestionan event_menus"
  on public.event_menus for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

create table if not exists public.event_menu_items (
  id uuid primary key default gen_random_uuid(),
  event_menu_id uuid not null references public.event_menus (id) on delete cascade,
  orden numeric not null default 1,
  seccion text not null default 'Degustación',
  platillo text not null,
  firma text not null default 'Le Chique',
  alergenos text
);

alter table public.event_menu_items enable row level security;

create policy "Roles activos leen event_menu_items"
  on public.event_menu_items for select
  to authenticated
  using (true);

create policy "Roles operativos gestionan event_menu_items"
  on public.event_menu_items for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

-- 5. Reporte de Caja Diario (daily_cash_reports)
create table if not exists public.daily_cash_reports (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  turno text not null default 'cena',
  mesas_data jsonb not null default '[]'::jsonb,
  maridajes jsonb not null default '[]'::jsonb,
  botellas jsonb not null default '[]'::jsonb,
  bar_premium jsonb not null default '[]'::jsonb,
  cargos_extra jsonb not null default '{"privado": 0, "mesa_chef": 0, "no_show": 0}'::jsonb,
  cortesias jsonb not null default '[]'::jsonb,
  pax_total integer not null default 0,
  total_alimentos numeric not null default 0,
  total_bebidas numeric not null default 0,
  total_general numeric not null default 0,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (fecha, turno)
);

alter table public.daily_cash_reports enable row level security;

create policy "Roles operativos gestionan daily_cash_reports"
  on public.daily_cash_reports for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

-- 6. Captura de Cierre Diario (daily_closures)
create table if not exists public.daily_closures (
  id uuid primary key default gen_random_uuid(),
  fecha date not null unique,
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
  created_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.daily_closures enable row level security;

create policy "Roles operativos gestionan daily_closures"
  on public.daily_closures for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

-- 7. Realtime
alter publication supabase_realtime add table public.shift_comandas;
alter publication supabase_realtime add table public.audit_logs;

-- 8. Bucket de Storage para PDFs y Evidencia (comandas-pdfs)
insert into storage.buckets (id, name, public)
values ('comandas-pdfs', 'comandas-pdfs', false)
on conflict (id) do nothing;

create policy "Roles operativos leen PDFs"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'comandas-pdfs'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

create policy "Roles operativos suben PDFs"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'comandas-pdfs'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess')
    )
  );

-- 9. Configuración dinámica de la app (cupos por rol, etc.)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

create policy "Lectura pública de app_settings"
  on public.app_settings for select
  to anon, authenticated
  using (true);

create policy "Admin escribe app_settings"
  on public.app_settings for all
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role = 'admin'
    )
  );

insert into public.app_settings (key, value)
values (
  'role_quotas',
  '{"admin":1,"sous_chef":1,"gerente_capitan":3,"hostess":2,"cocinero":15,"mesero":15}'::jsonb
)
on conflict (key) do nothing;
