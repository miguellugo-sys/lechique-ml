begin;

create table if not exists public.print_studio_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  is_master boolean not null default false,
  parent_template_id uuid references public.print_studio_templates(id) on delete restrict,
  content jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (not is_master or parent_template_id is null),
  check (id <> parent_template_id)
);

create unique index if not exists print_studio_master_name_key
  on public.print_studio_templates (name) where is_master;

create or replace function public.print_studio_validate_template()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'UPDATE' then
    if new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
      raise exception 'La autoría no se puede modificar';
    end if;
    new.updated_at := clock_timestamp();
  end if;
  if new.parent_template_id is not null and not exists (
    select 1 from public.print_studio_templates t where t.id = new.parent_template_id and t.is_master
  ) then
    raise exception 'La plantilla de origen debe ser una maestra';
  end if;
  return new;
end;
$$;

drop trigger if exists print_studio_validate_template on public.print_studio_templates;
create trigger print_studio_validate_template before insert or update on public.print_studio_templates
  for each row execute function public.print_studio_validate_template();

alter table public.print_studio_templates enable row level security;
grant select, insert, update, delete on public.print_studio_templates to authenticated;

drop policy if exists "Papeleria lectura" on public.print_studio_templates;
create policy "Papeleria lectura" on public.print_studio_templates for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid()
    and p.role in ('admin', 'hostess', 'gerente_capitan', 'sous_chef')));
drop policy if exists "Papeleria insertar" on public.print_studio_templates;
create policy "Papeleria insertar" on public.print_studio_templates for insert to authenticated
  with check (created_by = auth.uid() and exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and (p.role = 'admin' or (not is_master and p.role in ('hostess', 'gerente_capitan', 'sous_chef')))
  ));
drop policy if exists "Papeleria actualizar" on public.print_studio_templates;
create policy "Papeleria actualizar" on public.print_studio_templates for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid()
    and (p.role = 'admin' or (not is_master and p.role in ('hostess', 'gerente_capitan', 'sous_chef')))))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid()
    and (p.role = 'admin' or (not is_master and p.role in ('hostess', 'gerente_capitan', 'sous_chef')))));
drop policy if exists "Papeleria eliminar" on public.print_studio_templates;
create policy "Papeleria eliminar" on public.print_studio_templates for delete to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid()
    and (p.role = 'admin' or (not is_master and p.role in ('hostess', 'gerente_capitan', 'sous_chef')))));

insert into public.print_studio_templates (name, is_master, content)
select name, true, jsonb_build_object(
  'title', '', 'sections', '[]'::jsonb,
  'paper', jsonb_build_object(
    'widthMm', width_mm, 'heightMm', height_mm, 'marginTopMm', 15, 'marginBottomMm', 15,
    'marginLeftMm', 10, 'marginRightMm', 10, 'offsetXmm', 0, 'offsetYmm', 0,
    'titlePt', 18, 'sectionPt', 11, 'itemPt', 10, 'lineHeight', 1.25, 'duplicateStrips', false
  )
)
from (values
  ('Yaxk''in 2026 ES', 140, 216), ('Yaxk''in 2026 EN', 140, 216),
  ('Maridaje Saasil', 105, 216), ('Maridaje Mexicano ES', 105, 216),
  ('Mexican Pairing EN', 105, 216), ('Wellness ES', 105, 216),
  ('Wellness EN', 105, 216), ('Inserto Beverages', 105, 140)
) as seed(name, width_mm, height_mm)
on conflict (name) where is_master do nothing;

commit;
