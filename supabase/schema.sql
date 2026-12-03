-- Esquema base para lechique-ops (Supabase)
-- Ejecutar en el SQL Editor de tu proyecto Supabase si aún no existen las tablas.

-- 1. Tipos enumerados
do $$ begin
  create type public.app_role as enum (
    'admin',
    'gerencia',
    'hostess_caja',
    'cocina',
    'lectura'
  );
exception
  when duplicate_object then null;
end $$;

-- 2. Perfiles de usuario y rol
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  full_name text,
  role public.app_role not null default 'lectura',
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

-- 3. shift_comandas (gestión manual y PDF, sin extensión ni RPC de OpenTable)
create table if not exists public.shift_comandas (
  id uuid primary key default gen_random_uuid(),
  fecha date not null default current_date,
  turno text not null check (turno in ('comida', 'cena', 'evento_privado')),
  folio text not null,
  mesa text not null,
  huesped text not null,
  pax integer not null default 2 check (pax > 0),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'en_preparacion', 'servida', 'cerrada')),
  origen text not null default 'manual' check (origen in ('manual', 'pdf_import')),
  pdf_path text,
  pdf_nombre text,
  notas text,
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shift_comandas_fecha_turno_idx on public.shift_comandas (fecha, turno);

alter table public.shift_comandas enable row level security;

create policy "Usuarios autenticados leen shift_comandas"
  on public.shift_comandas for select
  to authenticated
  using (true);

create policy "Roles operativos insertan shift_comandas"
  on public.shift_comandas for insert
  to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerencia', 'hostess_caja')
    )
  );

create policy "Roles operativos y cocina actualizan shift_comandas"
  on public.shift_comandas for update
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerencia', 'hostess_caja', 'cocina')
    )
  );

create policy "Admin y gerencia eliminan shift_comandas"
  on public.shift_comandas for delete
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerencia')
    )
  );

-- 4. Bitácora de auditoría (audit_logs)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users (id) on delete set null,
  actor_email text not null,
  actor_role public.app_role not null,
  action text not null,
  entity text not null default 'shift_comandas',
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists audit_logs_created_at_idx on public.audit_logs (created_at desc);

alter table public.audit_logs enable row level security;

create policy "Usuarios autenticados leen audit_logs"
  on public.audit_logs for select
  to authenticated
  using (true);

create policy "Usuarios autenticados insertan audit_logs"
  on public.audit_logs for insert
  to authenticated
  with check (auth.uid() = actor_id);

-- 5. Realtime para shift_comandas y audit_logs
alter publication supabase_realtime add table public.shift_comandas;
alter publication supabase_realtime add table public.audit_logs;

-- 6. Bucket de Storage para PDFs (comandas-pdfs)
insert into storage.buckets (id, name, public)
values ('comandas-pdfs', 'comandas-pdfs', false)
on conflict (id) do nothing;

create policy "Usuarios autenticados leen PDFs"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'comandas-pdfs');

create policy "Roles operativos suben PDFs"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'comandas-pdfs'
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.role in ('admin', 'gerencia', 'hostess_caja')
    )
  );
