-- El rol ejecutivo puede leer históricos, pero no modificarlos.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (
  role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero',
           'mesero', 'pasteleria', 'chef_firma', 'pendiente')
);

drop policy if exists "Chef Firma lee cierres" on public.daily_closures;
create policy "Chef Firma lee cierres"
  on public.daily_closures for select to authenticated
  using (exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'chef_firma'
  ));

drop policy if exists "Chef Firma lee caja" on public.daily_cash_reports;
create policy "Chef Firma lee caja"
  on public.daily_cash_reports for select to authenticated
  using (exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'chef_firma'
  ));

do $$
declare table_name text;
begin
  foreach table_name in array array['daily_closures', 'daily_cash_reports'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public'
        and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end;
$$;
