alter table public.warehouse_orders
  add column if not exists title text not null default '',
  add column if not exists area text not null default '',
  add column if not exists notes text not null default '';

-- Keep the database defaults aligned with the access matrix in the application.
create or replace function public.current_module_access_level(p_module text)
returns text
language plpgsql stable security definer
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
  if p_module = 'notas' and v_role not in ('gerente_capitan', 'sous_chef') then return 'none'; end if;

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
  select value into v_settings from public.app_settings where key = 'ops_access_delegation';
  v_role_level := v_settings #>> array['roles', v_role, p_module];
  if v_role_level is null or v_role_level not in ('none', 'read', 'edit') then v_role_level := v_default; end if;
  v_user_level := v_settings #>> array['users', auth.uid()::text, p_module];
  if v_user_level is null or v_user_level not in ('none', 'read', 'edit') then return v_role_level; end if;
  if v_user_level = 'none' or v_role_level = 'none' then return 'none'; end if;
  if v_user_level = 'read' or v_role_level = 'read' then return 'read'; end if;
  return 'edit';
end;
$$;

drop policy if exists "Delegated create warehouse orders" on public.warehouse_orders;
create policy "Delegated create warehouse orders" on public.warehouse_orders for insert to authenticated
  with check (public.has_module_access('pedidos', 'edit') and created_by = auth.uid());
create policy "Delegated update warehouse orders" on public.warehouse_orders for update to authenticated
  using (public.has_module_access('pedidos', 'edit')) with check (public.has_module_access('pedidos', 'edit'));
create policy "Delegated delete warehouse orders" on public.warehouse_orders for delete to authenticated
  using (public.has_module_access('pedidos', 'edit'));
create or replace function public.protect_warehouse_order_identity()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.id is distinct from old.id or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at or new.photo_path is distinct from old.photo_path then
    raise exception 'No se puede cambiar la identidad del pedido';
  end if;
  return new;
end;
$$;
create trigger protect_warehouse_order_identity before update on public.warehouse_orders
  for each row execute function public.protect_warehouse_order_identity();
drop policy if exists "Delegated insert warehouse items" on public.warehouse_order_items;
create policy "Delegated insert warehouse items" on public.warehouse_order_items for insert to authenticated
  with check (public.has_module_access('pedidos', 'edit'));
create policy "Delegated delete warehouse items" on public.warehouse_order_items for delete to authenticated
  using (public.has_module_access('pedidos', 'edit'));

create or replace function public.prepare_warehouse_item()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para modificar pedidos' using errcode = '42501';
  end if;
  select coalesce(nullif(nombre, ''), email) into v_name from public.profiles where id = auth.uid();
  if tg_op = 'INSERT' then
    if new.status <> 'PENDIENTE' then raise exception 'El ingrediente nuevo debe estar pendiente'; end if;
    new.checked_by_name := null;
    new.checked_at := null;
  else
    if new.order_id is distinct from old.order_id or new.id is distinct from old.id
      or new.created_at is distinct from old.created_at then
      raise exception 'No se puede cambiar la identidad del ingrediente';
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
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_item jsonb;
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'edit') then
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
      values (v_id, v_item->>'product_name', (v_item->>'requested_qty')::numeric, coalesce(v_item->>'unit', ''), '');
  end loop;
  return v_id;
end;
$$;

drop policy if exists "Managers upload delegated warehouse photos" on storage.objects;
create policy "Managers upload delegated warehouse photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'warehouse-orders' and public.has_module_access('pedidos', 'edit')
    and name like auth.uid()::text || '/%');
drop policy if exists "Managers remove own delegated warehouse photos" on storage.objects;
create policy "Managers remove own delegated warehouse photos" on storage.objects for delete to authenticated
  using (bucket_id = 'warehouse-orders' and owner_id = auth.uid()::text
    and public.has_module_access('pedidos', 'edit'));

create or replace function public.update_table_timer(p_fecha date, p_reserva_id text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_role text;
  v_name text;
  v_row public.shift_comandas%rowtype;
  v_timer jsonb;
  v_now timestamptz;
begin
  select role, coalesce(nullif(nombre, ''), email) into v_role, v_name
    from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in
    ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'pasteleria') then
    raise exception 'Sin permiso para modificar el cronómetro' using errcode = '42501';
  end if;
  if p_reserva_id is null or length(p_reserva_id) = 0 or length(p_reserva_id) > 250 then
    raise exception 'Reserva inválida';
  end if;
  select * into strict v_row from public.shift_comandas
    where fecha = p_fecha or service_date = p_fecha for update;
  v_now := clock_timestamp();
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  if p_action = 'start' then
    if v_timer->>'status' in ('EN_CURSO', 'PAUSADA', 'FINALIZADA') then
      raise exception 'La mesa ya tiene un cronómetro; actualiza la pantalla';
    end if;
    v_timer := v_timer || jsonb_build_object('status', 'EN_CURSO', 'started_at', v_now,
      'started_by', v_name, 'running_since', v_now, 'elapsed_seconds', 0);
  elsif p_action = 'reset' then
    v_timer := jsonb_build_object('status', 'EN_CURSO', 'started_at', v_now,
      'started_by', v_name, 'running_since', v_now, 'elapsed_seconds', 0,
      'dessert_timestamps', coalesce(v_timer->'dessert_timestamps', '{}'::jsonb));
  elsif p_action = 'resume' and v_timer->>'status' = 'PAUSADA' then
    v_timer := (v_timer - 'paused_at') || jsonb_build_object('status', 'EN_CURSO', 'running_since', v_now);
  else
    raise exception 'El cronómetro solo finaliza al servir Bombones & Ocultos';
  end if;
  update public.shift_comandas
    set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
        updated_at = v_now where id = v_row.id;
  return v_timer;
end;
$$;

-- Clean both current aggregate boards and legacy nested boards without dropping other fields.
create function pg_temp.clean_dessert_board(board jsonb) returns jsonb
language plpgsql as $$
declare cleaned jsonb;
begin
  if jsonb_typeof(board) is distinct from 'object' or jsonb_typeof(board->'dishes') is distinct from 'array' then
    return board;
  end if;
  select coalesce(jsonb_agg(dish order by position), '[]'::jsonb) into cleaned
    from jsonb_array_elements(board->'dishes') with ordinality as entries(dish, position)
    where coalesce(dish->>'nombre', '') !~* '(escamoles|chileatole|donita)'
      and not exists (select 1 from public.menu_items m
        where m.id::text = dish->>'menu_item_id' and m.platillo ~* '(escamoles|chileatole|donita)')
      and not exists (select 1 from public.event_menu_items m
        where m.id::text = dish->>'menu_item_id' and m.platillo ~* '(escamoles|chileatole|donita)');
  if cleaned = board->'dishes' then return board; end if;
  return jsonb_set(jsonb_set(board, '{dishes}', cleaned), '{updated_at}', to_jsonb(clock_timestamp()), true);
end;
$$;

update public.shift_comandas s
set dessert_board = (
  select coalesce(jsonb_object_agg(key, pg_temp.clean_dessert_board(value)), '{}'::jsonb)
  from jsonb_each(s.dessert_board)
)
where jsonb_typeof(s.dessert_board) = 'object'
  and exists (select 1 from jsonb_each(s.dessert_board) e
    where pg_temp.clean_dessert_board(e.value) is distinct from e.value);

create function pg_temp.clean_nested_dessert_boards(value jsonb) returns jsonb
language plpgsql as $$
declare result jsonb;
begin
  if jsonb_typeof(value) = 'object' then
    select coalesce(jsonb_object_agg(key,
      case when key = 'dessert_board' then pg_temp.clean_dessert_board(entry)
        else pg_temp.clean_nested_dessert_boards(entry) end), '{}'::jsonb) into result
      from jsonb_each(value) as fields(key, entry);
    return result;
  elsif jsonb_typeof(value) = 'array' then
    select coalesce(jsonb_agg(pg_temp.clean_nested_dessert_boards(entry) order by position), '[]'::jsonb) into result
      from jsonb_array_elements(value) with ordinality as entries(entry, position);
    return result;
  end if;
  return value;
end;
$$;

update public.shift_comandas s set
  comandas = pg_temp.clean_nested_dessert_boards(s.comandas),
  comandas_data = pg_temp.clean_nested_dessert_boards(s.comandas_data),
  reservas = pg_temp.clean_nested_dessert_boards(s.reservas),
  report_data = pg_temp.clean_nested_dessert_boards(s.report_data)
where pg_temp.clean_nested_dessert_boards(s.comandas) is distinct from s.comandas
  or pg_temp.clean_nested_dessert_boards(s.comandas_data) is distinct from s.comandas_data
  or pg_temp.clean_nested_dessert_boards(s.reservas) is distinct from s.reservas
  or pg_temp.clean_nested_dessert_boards(s.report_data) is distinct from s.report_data;

-- Only an explicit transition of the final course can finish a table timer.
drop function public.save_dessert_board(date, text, jsonb, text);
create or replace function public.save_dessert_board(
  p_fecha date, p_reserva_id text, p_board jsonb, p_expected_updated_at text,
  p_finish_dish_id text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_row public.shift_comandas%rowtype;
  v_previous jsonb;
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
  v_now := clock_timestamp();
  v_previous := coalesce(v_row.dessert_board, '{}'::jsonb)->p_reserva_id;
  if v_previous is not null and v_previous->>'updated_at' is distinct from p_expected_updated_at then
    raise exception 'El tablero cambió en otro dispositivo. Actualiza e intenta de nuevo.' using errcode = '40001';
  end if;
  if v_previous is null and jsonb_typeof(v_row.comandas) = 'array' then
    select item->'dessert_board' into v_previous from jsonb_array_elements(v_row.comandas) item
      where item->>'id' = p_reserva_id limit 1;
  end if;
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  v_stamps := coalesce(v_timer->'dessert_timestamps', '{}'::jsonb);
  for v_dish in select value from jsonb_array_elements(p_board->'dishes') loop
    if coalesce(v_dish->>'id', '') = '' then raise exception 'Platillo sin identificador'; end if;
    select value into v_old_dish
      from jsonb_array_elements(case when jsonb_typeof(v_previous->'dishes') = 'array'
        then v_previous->'dishes' else '[]'::jsonb end)
      where value->>'id' = v_dish->>'id'
        or (coalesce(v_dish->>'menu_item_id', '') <> '' and value->>'menu_item_id' = v_dish->>'menu_item_id')
        or lower(value->>'nombre') = lower(v_dish->>'nombre')
      order by case when value->>'id' = v_dish->>'id' then 0
        when value->>'menu_item_id' = v_dish->>'menu_item_id' then 1 else 2 end
      limit 1;
    if coalesce(v_old_dish->>'estado', 'pendiente') is distinct from v_dish->>'estado' then
      v_stamp := coalesce(v_stamps->(v_dish->>'id'), '{}'::jsonb);
      if v_dish->>'estado' = 'en_preparacion' then
        v_stamp := v_stamp || jsonb_build_object('working_at', v_now);
      elsif v_dish->>'estado' = 'listo' then
        v_stamp := v_stamp || jsonb_build_object('served_at', v_now);
        v_name := translate(lower(coalesce(v_dish->>'nombre', '')), 'áéíóú', 'aeiou');
        if v_name = 'bombones & ocultos' and v_dish->>'id' = p_finish_dish_id then
          v_finish := true;
        elsif v_name like '%platano%' and v_name like '%cacao%' and v_name like '%tonka%' then
          v_timer := v_timer || jsonb_build_object('last_plated_at', v_now);
        end if;
      end if;
      v_stamps := jsonb_set(v_stamps, array[v_dish->>'id'], v_stamp, true);
    end if;
  end loop;
  v_timer := v_timer || jsonb_build_object('dessert_timestamps', v_stamps);
  if v_finish and v_timer->>'status' in ('EN_CURSO', 'PAUSADA') then
    v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
    if v_timer->>'status' = 'EN_CURSO' then
      v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
    end if;
    v_timer := v_timer || jsonb_build_object('status', 'FINALIZADA', 'finished_at', v_now,
      'elapsed_seconds', v_elapsed, 'total_minutes', floor(v_elapsed / 60));
  end if;
  v_board := jsonb_set(p_board, '{updated_at}', to_jsonb(v_now), true);
  update public.shift_comandas set
    dessert_board = jsonb_set(coalesce(dessert_board, '{}'::jsonb), array[p_reserva_id], v_board, true),
    table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
    updated_at = v_now where id = v_row.id;
  return v_board;
end;
$$;
revoke all on function public.save_dessert_board(date, text, jsonb, text, text) from public;
grant execute on function public.save_dessert_board(date, text, jsonb, text, text) to authenticated;
