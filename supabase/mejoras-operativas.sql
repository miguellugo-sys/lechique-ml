-- Aplicar después de auditoria-integridad-operativa.sql y unicidad-turnos-operativos.sql.
-- Repetible. La asignación actualiza el turno completo bajo bloqueo, sin sobrescribir mesas asignadas.
begin;
create or replace function public.assign_waiter_rotation(p_fecha date, p_reserva_id text, p_waiter text)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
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
    if v_index is null then raise exception 'El mesero ya no está activo; actualiza la pantalla'; end if;
  end if;
  select * into strict v_row from public.shift_comandas
    where fecha = p_fecha or service_date = p_fecha for update;
  v_now := greatest(clock_timestamp(), coalesce(v_row.updated_at, '-infinity'::timestamptz) + interval '1 millisecond');
  v_rows := case
    when jsonb_typeof(v_row.comandas) = 'array' then v_row.comandas
    when jsonb_typeof(v_row.comandas_data) = 'array' then v_row.comandas_data
    when jsonb_typeof(v_row.reservas) = 'array' then v_row.reservas
    else null end;
  if v_rows is null then raise exception 'El turno no contiene una lista de reservas válida'; end if;
  v_boards := case when jsonb_typeof(v_row.dessert_board) = 'object' then v_row.dessert_board else '{}'::jsonb end;
  select count(*) into v_count from jsonb_array_elements(v_rows) as e(value)
    where coalesce(nullif(value->>'reservation_id', ''), nullif(value->>'rowKey', ''), nullif(value->>'res_id', ''), value->>'id') = p_reserva_id;
  if v_count <> 1 then raise exception 'No se encontró una reserva única; vuelve a importar o actualizar el turno'; end if;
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
    elsif coalesce(nullif(btrim(v_entry.value->>'mesero'), ''), nullif(btrim(v_entry.value->>'waiter'), ''),
      nullif(btrim(v_entry.value->'payload'->>'mesero'), ''), nullif(btrim(v_entry.value->'payload'->>'waiter'), ''),
      nullif(btrim(v_boards->v_id->>'server_name'), ''), nullif(btrim(v_entry.value->'dessert_board'->>'server_name'), '')) is not null then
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
  update public.shift_comandas set comandas = v_rows, comandas_data = v_rows, reservas = v_rows,
    dessert_board = v_boards, updated_at = v_now where id = v_row.id;
end;
$$;
revoke all on function public.assign_waiter_rotation(date, text, text) from public, anon;
grant execute on function public.assign_waiter_rotation(date, text, text) to authenticated;

alter table public.warehouse_orders
  add column if not exists loaded_date date,
  add column if not exists delivery_date date;
update public.warehouse_orders set loaded_date = order_date where loaded_date is null;
alter table public.warehouse_orders alter column loaded_date set not null;

create or replace function public.protect_warehouse_order_identity()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.id is distinct from old.id or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at or new.photo_path is distinct from old.photo_path then
    raise exception 'No se puede cambiar la identidad del pedido';
  end if;
  if old.delivery_date is not null and new.delivery_date is null then
    raise exception 'No se puede eliminar una fecha de surtido confirmada';
  end if;
  if old.delivery_date is null and new.delivery_date is not null
    and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Solo administración puede confirmar la fecha de surtido de pedidos anteriores' using errcode = '42501';
  end if;
  if new.order_date is distinct from new.loaded_date then
    raise exception 'Las fechas de carga deben coincidir';
  end if;
  return new;
end;
$$;

create or replace function public.warehouse_order_visible(p_order_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public set row_security = off as $$
  select auth.uid() is not null and public.has_module_access('pedidos', 'read')
    and exists (
      select 1 from public.warehouse_orders o where o.id = p_order_id
        and (o.delivery_date is null or o.delivery_date >= (now() at time zone 'America/Cancun')::date
          or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
    );
$$;
create or replace function public.warehouse_photo_visible(p_path text)
returns boolean language sql stable security definer set search_path = pg_catalog, public set row_security = off as $$
  select auth.uid() is not null and (
    (exists (select 1 from public.warehouse_orders o where o.photo_path = p_path and public.warehouse_order_visible(o.id))
      and not exists (select 1 from public.warehouse_orders o where o.photo_path = p_path and not public.warehouse_order_visible(o.id)))
    or (not exists (select 1 from public.warehouse_orders o where o.photo_path = p_path)
      and p_path like auth.uid()::text || '/%' and public.has_module_access('pedidos', 'edit'))
  );
$$;
revoke all on function public.warehouse_order_visible(uuid) from public, anon;
revoke all on function public.warehouse_photo_visible(text) from public, anon;
grant execute on function public.warehouse_order_visible(uuid) to authenticated;
grant execute on function public.warehouse_photo_visible(text) to authenticated;

create or replace function public.broadcast_warehouse_archive_change()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.delivery_date is distinct from old.delivery_date then
    perform realtime.send('{}'::jsonb, 'warehouse_archive_changed', 'warehouse-archive-changes', false);
  end if;
  return new;
end;
$$;
revoke all on function public.broadcast_warehouse_archive_change() from public, anon, authenticated;
drop trigger if exists broadcast_warehouse_archive_change on public.warehouse_orders;
create trigger broadcast_warehouse_archive_change after update on public.warehouse_orders
  for each row execute function public.broadcast_warehouse_archive_change();

drop policy if exists "Warehouse archive select" on public.warehouse_orders;
create policy "Warehouse archive select" on public.warehouse_orders as restrictive for select to authenticated
  using (public.warehouse_order_visible(id));
drop policy if exists "Warehouse archive insert" on public.warehouse_orders;
create policy "Warehouse archive insert" on public.warehouse_orders as restrictive for insert to authenticated
  with check (delivery_date is not null and (delivery_date >= (now() at time zone 'America/Cancun')::date
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin')));
drop policy if exists "Warehouse archive update" on public.warehouse_orders;
create policy "Warehouse archive update" on public.warehouse_orders as restrictive for update to authenticated
  using (public.warehouse_order_visible(id))
  with check (delivery_date is null or delivery_date >= (now() at time zone 'America/Cancun')::date
    or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));
drop policy if exists "Warehouse archive delete" on public.warehouse_orders;
create policy "Warehouse archive delete" on public.warehouse_orders as restrictive for delete to authenticated
  using (public.warehouse_order_visible(id));

drop policy if exists "Warehouse item archive select" on public.warehouse_order_items;
create policy "Warehouse item archive select" on public.warehouse_order_items as restrictive for select to authenticated
  using (public.warehouse_order_visible(order_id));
drop policy if exists "Warehouse item archive insert" on public.warehouse_order_items;
create policy "Warehouse item archive insert" on public.warehouse_order_items as restrictive for insert to authenticated
  with check (public.warehouse_order_visible(order_id));
drop policy if exists "Warehouse item archive update" on public.warehouse_order_items;
create policy "Warehouse item archive update" on public.warehouse_order_items as restrictive for update to authenticated
  using (public.warehouse_order_visible(order_id)) with check (public.warehouse_order_visible(order_id));
drop policy if exists "Warehouse item archive delete" on public.warehouse_order_items;
create policy "Warehouse item archive delete" on public.warehouse_order_items as restrictive for delete to authenticated
  using (public.warehouse_order_visible(order_id));
drop policy if exists "Warehouse photo archive select" on storage.objects;
create policy "Warehouse photo archive select" on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'warehouse-orders' or public.warehouse_photo_visible(name));
drop policy if exists "Warehouse photo archive delete" on storage.objects;
create policy "Warehouse photo archive delete" on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'warehouse-orders' or public.warehouse_photo_visible(name));

create or replace function public.create_warehouse_order_v2(p_loaded date, p_delivery date, p_photo_path text, p_items jsonb)
returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_id uuid; v_item jsonb;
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
  insert into public.warehouse_orders(order_date, loaded_date, delivery_date, photo_path, created_by)
    values (p_loaded, p_loaded, p_delivery, p_photo_path, auth.uid()) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    insert into public.warehouse_order_items(order_id, product_name, requested_qty, unit, normalized_name)
      values (v_id, v_item->>'product_name', (v_item->>'requested_qty')::numeric, coalesce(v_item->>'unit', ''), '');
  end loop;
  return v_id;
end;
$$;
revoke all on function public.create_warehouse_order_v2(date, date, text, jsonb) from public, anon;
grant execute on function public.create_warehouse_order_v2(date, date, text, jsonb) to authenticated;
revoke execute on function public.create_warehouse_order(date, text, jsonb) from public, anon, authenticated;

create or replace function public.update_table_timer(p_fecha date, p_reserva_id text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_role text; v_name text; v_row public.shift_comandas%rowtype;
  v_timer jsonb; v_now timestamptz; v_elapsed numeric;
begin
  select role, coalesce(nullif(nombre, ''), email) into v_role, v_name from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in
    ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'pasteleria', 'mesero')
    or not (public.has_module_access('comandas', 'edit') or public.has_module_access('postres', 'edit')) then
    raise exception 'Sin permiso para modificar el cronómetro' using errcode = '42501';
  end if;
  if p_reserva_id is null or length(p_reserva_id) = 0 or length(p_reserva_id) > 250 then raise exception 'Reserva inválida'; end if;
  select * into strict v_row from public.shift_comandas where fecha = p_fecha or service_date = p_fecha for update;
  v_now := greatest(clock_timestamp(), coalesce(v_row.updated_at, '-infinity'::timestamptz) + interval '1 millisecond');
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  if p_action = 'start' then
    if v_timer->>'status' = 'EN_CURSO' then
      v_timer := v_timer || jsonb_build_object('mezcal_at', coalesce((v_timer->>'mezcal_at')::timestamptz, v_now));
    else
      v_timer := (v_timer - 'paused_at' - 'finished_at') || jsonb_build_object('status', 'EN_CURSO',
        'started_at', coalesce((v_timer->>'started_at')::timestamptz, v_now),
        'mezcal_at', coalesce((v_timer->>'mezcal_at')::timestamptz, v_now),
        'mezcal_elapsed_seconds', coalesce((v_timer->>'mezcal_elapsed_seconds')::numeric, 0),
        'started_by', coalesce(nullif(v_timer->>'started_by', ''), v_name),
        'running_since', v_now, 'elapsed_seconds', coalesce((v_timer->>'elapsed_seconds')::numeric, 0));
    end if;
  elsif p_action = 'pause' then
    if v_timer->>'status' = 'EN_CURSO' then
      v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0)
        + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
      v_timer := (v_timer - 'running_since') || jsonb_build_object('status', 'PAUSADA', 'paused_at', v_now, 'elapsed_seconds', v_elapsed);
    end if;
  elsif p_action = 'reset' then
    v_timer := jsonb_build_object('status', 'EN_CURSO', 'started_at', v_now, 'mezcal_at', v_now,
      'mezcal_elapsed_seconds', 0, 'started_by', v_name, 'running_since', v_now, 'elapsed_seconds', 0,
      'dessert_timestamps', coalesce(v_timer->'dessert_timestamps', '{}'::jsonb));
  elsif p_action = 'resume' then
    v_timer := (v_timer - 'paused_at' - 'finished_at') || jsonb_build_object('status', 'EN_CURSO',
      'started_at', coalesce((v_timer->>'started_at')::timestamptz, v_now),
      'mezcal_at', coalesce((v_timer->>'mezcal_at')::timestamptz, v_now),
      'started_by', coalesce(nullif(v_timer->>'started_by', ''), v_name),
      'running_since', v_now, 'elapsed_seconds', coalesce((v_timer->>'elapsed_seconds')::numeric, 0));
  elsif p_action = 'finish' then
    if v_timer->>'status' is distinct from 'FINALIZADA' then
      v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
      if v_timer->>'status' = 'EN_CURSO' and v_timer->>'running_since' is not null then
        v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
      end if;
      v_timer := (v_timer - 'running_since' - 'paused_at') || jsonb_build_object('status', 'FINALIZADA',
        'started_at', coalesce((v_timer->>'started_at')::timestamptz, v_now),
        'finished_at', v_now, 'elapsed_seconds', v_elapsed, 'total_minutes', floor(v_elapsed / 60));
    end if;
  else
    raise exception 'Acción de cronómetro inválida: %', p_action;
  end if;
  update public.shift_comandas set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
    updated_at = v_now where id = v_row.id;
  return v_timer;
end;
$$;
revoke all on function public.update_table_timer(date, text, text) from public, anon;
grant execute on function public.update_table_timer(date, text, text) to authenticated;

create or replace function public.mark_menu_course(p_fecha date, p_reserva_id text, p_dish_id text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_row public.shift_comandas%rowtype; v_timer jsonb; v_progress jsonb;
  v_name text; v_now timestamptz; v_elapsed numeric;
begin
  if auth.uid() is null or not public.has_module_access('comandas', 'edit') then
    raise exception 'Sin permiso para marcar el menú' using errcode = '42501';
  end if;
  if nullif(p_reserva_id, '') is null or nullif(p_dish_id, '') is null
    or length(p_reserva_id) > 250 or length(p_dish_id) > 250 then raise exception 'Tiempo inválido'; end if;
  select platillo into v_name from (
    select platillo from public.menu_items where id::text = p_dish_id and activo
    union all select platillo from public.event_menu_items where id::text = p_dish_id
  ) as dishes limit 1;
  if v_name is null then raise exception 'El tiempo ya no está disponible en el menú'; end if;
  select * into strict v_row from public.shift_comandas where fecha = p_fecha or service_date = p_fecha for update;
  v_now := greatest(clock_timestamp(), coalesce(v_row.updated_at, '-infinity'::timestamptz) + interval '1 millisecond');
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  if coalesce(v_timer->>'status', '') not in ('EN_CURSO', 'PAUSADA') then raise exception 'Inicia la mesa antes de marcar tiempos'; end if;
  v_progress := coalesce(v_timer->'menu_progress', '{}'::jsonb);
  if v_progress ? p_dish_id then raise exception 'Este tiempo ya está marcado'; end if;
  if v_timer->>'mandarina_at' is null and lower(v_name) not like '%mandarina%' then
    raise exception 'Marca Mandarina antes de los siguientes tiempos';
  end if;
  v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
  if v_timer->>'status' = 'EN_CURSO' then
    v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
  end if;
  v_progress := jsonb_set(v_progress, array[p_dish_id], jsonb_build_object('name', v_name, 'at', v_now, 'elapsed_seconds', v_elapsed), true);
  v_timer := v_timer || jsonb_build_object('menu_progress', v_progress);
  if v_timer->>'mandarina_at' is null and lower(v_name) like '%mandarina%' then
    v_timer := v_timer || jsonb_build_object('mandarina_at', v_now, 'mandarina_elapsed_seconds', v_elapsed);
  end if;
  update public.shift_comandas set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
    updated_at = v_now where id = v_row.id;
  return v_timer;
end;
$$;
revoke all on function public.mark_menu_course(date, text, text) from public, anon;
grant execute on function public.mark_menu_course(date, text, text) to authenticated;

-- Conserva la implementación vigente como función interna para no duplicar su lógica de conflictos.
do $$
begin
  if to_regprocedure('public.save_dessert_board_before_milestones(date,text,jsonb,text,text)') is null then
    alter function public.save_dessert_board(date, text, jsonb, text, text) rename to save_dessert_board_before_milestones;
  end if;
end;
$$;
revoke all on function public.save_dessert_board_before_milestones(date, text, jsonb, text, text) from public, anon, authenticated;
create or replace function public.save_dessert_board_v2(p_fecha date, p_reserva_id text, p_board jsonb,
  p_expected_updated_at text, p_finish_dish_id text, p_mark_served boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_row public.shift_comandas%rowtype; v_before jsonb; v_result jsonb; v_timer jsonb;
  v_dish jsonb; v_old jsonb; v_served boolean := false; v_elapsed numeric; v_now timestamptz;
begin
  if auth.uid() is null or not public.has_module_access('postres', 'edit') then
    raise exception 'Sin permiso para modificar postres' using errcode = '42501';
  end if;
  select * into strict v_row from public.shift_comandas where fecha = p_fecha or service_date = p_fecha for update;
  v_before := v_row.dessert_board->p_reserva_id;
  if v_before is null and jsonb_typeof(v_row.comandas) = 'array' then
    select item->'dessert_board' into v_before from jsonb_array_elements(v_row.comandas) item where item->>'id' = p_reserva_id limit 1;
  end if;
  if p_mark_served and jsonb_typeof(p_board->'dishes') = 'array' then
    for v_dish in select value from jsonb_array_elements(p_board->'dishes') where value->>'estado' = 'listo' loop
      select value into v_old from jsonb_array_elements(case when jsonb_typeof(v_before->'dishes') = 'array'
        then v_before->'dishes' else '[]'::jsonb end)
        where value->>'id' = v_dish->>'id' or
          (coalesce(v_dish->>'menu_item_id', '') <> '' and value->>'menu_item_id' = v_dish->>'menu_item_id')
          or lower(value->>'nombre') = lower(v_dish->>'nombre') limit 1;
      if coalesce(v_old->>'estado', 'pendiente') <> 'listo' then v_served := true; exit; end if;
    end loop;
  end if;
  v_result := public.save_dessert_board_before_milestones(p_fecha, p_reserva_id, p_board, p_expected_updated_at, p_finish_dish_id);
  select * into strict v_row from public.shift_comandas where id = v_row.id;
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  v_now := greatest(clock_timestamp(), v_row.updated_at + interval '1 millisecond');
  if p_finish_dish_id is not null and coalesce(v_timer->>'status', 'SIN_INICIAR') <> 'FINALIZADA' then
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
    update public.shift_comandas set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
      updated_at = v_now where id = v_row.id;
  elsif coalesce(v_timer->>'status', 'SIN_INICIAR') = 'SIN_INICIAR'
    and exists (select 1 from jsonb_array_elements(coalesce(p_board->'dishes', '[]'::jsonb)) d where d->>'estado' in ('en_preparacion', 'listo')) then
    v_timer := v_timer || jsonb_build_object(
      'status', 'EN_CURSO',
      'started_at', v_now,
      'mezcal_at', v_now,
      'mezcal_elapsed_seconds', 0,
      'running_since', v_now,
      'elapsed_seconds', 0
    );
    update public.shift_comandas set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
      updated_at = v_now where id = v_row.id;
  end if;
  if v_served and v_timer->>'postres_at' is null then
    v_timer := v_timer || jsonb_build_object('postres_at', v_now);
    if v_timer->>'status' in ('EN_CURSO', 'PAUSADA', 'FINALIZADA') then
      v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
      if v_timer->>'status' = 'EN_CURSO' then
        v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
      end if;
      v_timer := v_timer || jsonb_build_object('postres_elapsed_seconds', v_elapsed);
    end if;
    update public.shift_comandas set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
      updated_at = v_now where id = v_row.id;
  end if;
  return v_result;
end;
$$;
revoke all on function public.save_dessert_board_v2(date, text, jsonb, text, text, boolean) from public, anon;
grant execute on function public.save_dessert_board_v2(date, text, jsonb, text, text, boolean) to authenticated;
commit;
