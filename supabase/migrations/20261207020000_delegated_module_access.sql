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
  if auth.uid() is null or p_module not in
    ('comandas', 'postres', 'menu', 'caja', 'cierre', 'historico', 'pedidos', 'notas') then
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
    when v_role = 'hostess' and p_module in ('comandas', 'postres', 'caja', 'cierre') then 'edit'
    when v_role = 'hostess' and p_module in ('menu', 'historico') then 'read'
    when v_role = 'cocinero' and p_module in ('postres', 'pedidos') then 'edit'
    when v_role = 'cocinero' and p_module in ('comandas', 'menu') then 'read'
    when v_role in ('mesero', 'pasteleria') and p_module = 'postres' then 'edit'
    when v_role in ('mesero', 'pasteleria') and p_module in ('comandas', 'menu') then 'read'
    else 'none'
  end;

  select value into v_settings
    from public.app_settings
    where key = 'ops_access_delegation';

  v_role_level := v_settings #>> array['roles', v_role, p_module];
  if v_role_level not in ('none', 'read', 'edit') then v_role_level := v_default; end if;
  v_user_level := v_settings #>> array['users', auth.uid()::text, p_module];
  if v_user_level not in ('none', 'read', 'edit') then v_user_level := null; end if;

  if v_role_level is null then v_role_level := v_default; end if;
  if v_user_level is null then return v_role_level; end if;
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

do $$
declare
  v_policy record;
begin
  for v_policy in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'app_settings'
      and cmd in ('SELECT', 'ALL')
  loop
    execute format('drop policy %I on public.app_settings', v_policy.policyname);
  end loop;
end;
$$;

create policy "Lectura restringida de ajustes operativos"
  on public.app_settings for select
  to anon, authenticated
  using (
    key <> 'ops_access_delegation'
    or exists (
      select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'
    )
  );
create policy "Admin escribe app_settings"
  on public.app_settings for all to authenticated
  using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  )
  with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')
  );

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
  if auth.uid() is null then return jsonb_build_object('roles', '{}'::jsonb, 'users', '{}'::jsonb); end if;
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null then return jsonb_build_object('roles', '{}'::jsonb, 'users', '{}'::jsonb); end if;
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

do $$
declare
  v_policy record;
begin
  for v_policy in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = any (array[
        'shift_comandas', 'menu_items', 'allergy_templates', 'event_menus',
        'event_menu_items', 'daily_cash_reports', 'daily_closures',
        'warehouse_orders', 'warehouse_order_items', 'monday_meeting_notes'
      ])
  loop
    execute format('drop policy %I on %I.%I', v_policy.policyname, v_policy.schemaname, v_policy.tablename);
  end loop;
end;
$$;

create policy "Delegated read shift comandas"
  on public.shift_comandas for select to authenticated
  using (
    public.has_module_access('comandas', 'read')
    or public.has_module_access('postres', 'read')
  );
create policy "Delegated insert shift comandas"
  on public.shift_comandas for insert to authenticated
  with check (public.has_module_access('comandas', 'edit'));
create policy "Delegated update shift comandas"
  on public.shift_comandas for update to authenticated
  using (public.has_module_access('comandas', 'edit'))
  with check (public.has_module_access('comandas', 'edit'));
create policy "Delegated delete shift comandas"
  on public.shift_comandas for delete to authenticated
  using (
    public.has_module_access('comandas', 'edit')
    and exists (
      select 1 from public.profiles p where p.id = auth.uid()
        and p.role in ('admin', 'gerente_capitan', 'sous_chef')
    )
  );

do $$
declare
  v_table text;
begin
  foreach v_table in array array['menu_items', 'allergy_templates', 'event_menus', 'event_menu_items'] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_module_access(''menu'', ''read''))',
      'Delegated read ' || v_table, v_table
    );
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.has_module_access(''menu'', ''edit'')) with check (public.has_module_access(''menu'', ''edit''))',
      'Delegated edit ' || v_table, v_table
    );
  end loop;
end;
$$;

create policy "Delegated read daily cash reports"
  on public.daily_cash_reports for select to authenticated
  using (
    public.has_module_access('caja', 'read')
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

create policy "Delegated read warehouse orders"
  on public.warehouse_orders for select to authenticated
  using (public.has_module_access('pedidos', 'read'));
create policy "Delegated create warehouse orders"
  on public.warehouse_orders for insert to authenticated
  with check (
    public.has_module_access('pedidos', 'edit')
    and exists (select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'sous_chef'))
  );
create policy "Delegated read warehouse items"
  on public.warehouse_order_items for select to authenticated
  using (public.has_module_access('pedidos', 'read'));
create policy "Delegated insert warehouse items"
  on public.warehouse_order_items for insert to authenticated
  with check (
    public.has_module_access('pedidos', 'edit')
    and exists (select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'sous_chef'))
  );
create policy "Delegated update warehouse items"
  on public.warehouse_order_items for update to authenticated
  using (public.has_module_access('pedidos', 'edit'))
  with check (public.has_module_access('pedidos', 'edit'));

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
      and p.role in ('gerente_capitan', 'sous_chef'))
  );

drop policy if exists "Roles operativos leen PDFs" on storage.objects;
drop policy if exists "Roles operativos suben PDFs" on storage.objects;
create policy "Delegated roles read comandas PDFs"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'comandas-pdfs'
    and public.has_module_access('comandas', 'read')
  );
create policy "Delegated roles upload comandas PDFs"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'comandas-pdfs'
    and public.has_module_access('comandas', 'edit')
  );

create or replace function public.save_dessert_board(
  p_fecha date,
  p_reserva_id text,
  p_board jsonb,
  p_expected_updated_at text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.shift_comandas%rowtype;
  v_previous jsonb;
  v_board jsonb;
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
  v_previous := coalesce(v_row.dessert_board, '{}'::jsonb)->p_reserva_id;
  if v_previous is not null and v_previous->>'updated_at' is distinct from p_expected_updated_at then
    raise exception 'El tablero cambió en otro dispositivo. Actualiza e intenta de nuevo.'
      using errcode = '40001';
  end if;

  v_board := jsonb_set(p_board, '{updated_at}', to_jsonb(clock_timestamp()), true);
  update public.shift_comandas
    set dessert_board = jsonb_set(coalesce(dessert_board, '{}'::jsonb), array[p_reserva_id], v_board, true),
        updated_at = clock_timestamp()
    where id = v_row.id;
  return v_board;
end;
$$;

create or replace function public.prepare_warehouse_item()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
begin
  select role, coalesce(nullif(nombre, ''), email) into v_role, v_name
    from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para modificar pedidos' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if v_role not in ('admin', 'sous_chef') or new.status <> 'PENDIENTE' then
      raise exception 'Solo administración o sous chef pueden agregar ingredientes pendientes';
    end if;
    new.checked_by_name := null;
    new.checked_at := null;
  else
    if new.order_id is distinct from old.order_id or new.id is distinct from old.id
      or new.created_at is distinct from old.created_at then
      raise exception 'No se puede cambiar la identidad del ingrediente';
    end if;
    if v_role not in ('admin', 'sous_chef') and (
      new.product_name is distinct from old.product_name
      or new.requested_qty is distinct from old.requested_qty
      or new.unit is distinct from old.unit
    ) then
      raise exception 'Solo administración o sous chef pueden editar ingredientes';
    end if;
    if new.status is distinct from old.status then
      if new.status = 'SIN_EXISTENCIA' then
        perform pg_advisory_xact_lock(hashtextextended(public.normalize_warehouse_name(new.product_name), 0));
      end if;
      new.checked_by_name := v_name;
      new.checked_at := clock_timestamp();
    else
      new.checked_by_name := old.checked_by_name;
      new.checked_at := old.checked_at;
    end if;
  end if;

  new.normalized_name := public.normalize_warehouse_name(new.product_name);
  if new.normalized_name = '' then raise exception 'Nombre de ingrediente inválido'; end if;
  return new;
end;
$$;

create or replace function public.create_warehouse_order(p_date date, p_photo_path text, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_id uuid;
  v_item jsonb;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in ('admin', 'sous_chef')
    or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para crear pedidos' using errcode = '42501';
  end if;
  if p_date is null or p_photo_path is null or p_photo_path not like auth.uid()::text || '/%'
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Pedido inválido';
  end if;
  insert into public.warehouse_orders(order_date, photo_path, created_by)
    values (p_date, p_photo_path, auth.uid()) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    insert into public.warehouse_order_items(order_id, product_name, requested_qty, unit, normalized_name)
      values (v_id, v_item->>'product_name', (v_item->>'requested_qty')::numeric,
        coalesce(v_item->>'unit', ''), '');
  end loop;
  return v_id;
end;
$$;

revoke all on function public.create_warehouse_order(date, text, jsonb) from public;
grant execute on function public.create_warehouse_order(date, text, jsonb) to authenticated;

drop policy if exists "Warehouse roles read photos" on storage.objects;
drop policy if exists "Managers upload warehouse photos" on storage.objects;
drop policy if exists "Managers remove own warehouse photos" on storage.objects;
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
    and exists (select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'sous_chef'))
    and name like auth.uid()::text || '/%'
  );
create policy "Managers remove own delegated warehouse photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'warehouse-orders'
    and owner_id = auth.uid()::text
    and public.has_module_access('pedidos', 'edit')
    and exists (select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'sous_chef'))
  );

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'shift_comandas', 'warehouse_orders', 'warehouse_order_items',
    'admin_stockout_alerts', 'monday_meeting_notes', 'daily_cash_reports',
    'daily_closures', 'app_settings', 'profiles', 'menu_items', 'allergy_templates',
    'event_menus', 'event_menu_items', 'sunday_luck_draws'
  ] loop
    if to_regclass('public.' || v_table) is not null and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', v_table);
    end if;
  end loop;
end;
$$;
