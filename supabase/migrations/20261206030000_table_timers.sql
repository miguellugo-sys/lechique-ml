alter table public.shift_comandas
  add column if not exists table_timers jsonb not null default '{}'::jsonb;
alter table public.daily_closures
  add column if not exists table_timings_summary jsonb;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
    and schemaname = 'public' and tablename = 'shift_comandas') then
    alter publication supabase_realtime add table public.shift_comandas;
  end if;
end;
$$;

create or replace function public.update_table_timer(
  p_fecha date, p_reserva_id text, p_action text
) returns jsonb
language plpgsql security definer set search_path = public as $$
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
    v_timer := v_timer || jsonb_build_object(
      'status', 'EN_CURSO', 'started_at', v_now, 'started_by', v_name,
      'running_since', v_now, 'elapsed_seconds', 0);
  elsif p_action = 'reset' then
    v_timer := jsonb_build_object(
      'status', 'EN_CURSO', 'started_at', v_now, 'started_by', v_name,
      'running_since', v_now, 'elapsed_seconds', 0,
      'dessert_timestamps', coalesce(v_timer->'dessert_timestamps', '{}'::jsonb));
  elsif p_action = 'pause' and v_timer->>'status' = 'EN_CURSO' then
    v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0)
      + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
    v_timer := v_timer || jsonb_build_object('status', 'PAUSADA', 'elapsed_seconds', v_elapsed, 'paused_at', v_now);
  elsif p_action = 'resume' and v_timer->>'status' = 'PAUSADA' then
    v_timer := (v_timer - 'paused_at') || jsonb_build_object('status', 'EN_CURSO', 'running_since', v_now);
  elsif p_action = 'finish' and v_timer->>'status' in ('EN_CURSO', 'PAUSADA') then
    v_elapsed := coalesce((v_timer->>'elapsed_seconds')::numeric, 0);
    if v_timer->>'status' = 'EN_CURSO' then
      v_elapsed := v_elapsed + greatest(0, extract(epoch from (v_now - (v_timer->>'running_since')::timestamptz)));
    end if;
    v_timer := v_timer || jsonb_build_object(
      'status', 'FINALIZADA', 'finished_at', v_now,
      'elapsed_seconds', v_elapsed, 'total_minutes', floor(v_elapsed / 60));
  else
    raise exception 'La transición del cronómetro no es válida';
  end if;
  update public.shift_comandas
    set table_timers = jsonb_set(coalesce(table_timers, '{}'::jsonb), array[p_reserva_id], v_timer, true),
        updated_at = v_now where id = v_row.id;
  return v_timer;
end;
$$;
revoke all on function public.update_table_timer(date, text, text) from public;
grant execute on function public.update_table_timer(date, text, text) to authenticated;

-- Se reemplaza la función de la migración anterior para guardar el tablero y
-- las marcas de tiempo bajo el mismo bloqueo de fila.
create or replace function public.save_dessert_board(
  p_fecha date, p_reserva_id text, p_board jsonb, p_expected_updated_at text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text;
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
  select role into v_role from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in
    ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pasteleria') then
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
    raise exception 'El tablero cambió en otro dispositivo. Actualiza e intenta de nuevo.'
      using errcode = '40001';
  end if;
  if v_previous is null and jsonb_typeof(v_row.comandas) = 'array' then
    select item->'dessert_board' into v_previous
      from jsonb_array_elements(v_row.comandas) item
      where item->>'id' = p_reserva_id limit 1;
  end if;
  v_timer := coalesce(v_row.table_timers->p_reserva_id, '{}'::jsonb);
  v_stamps := coalesce(v_timer->'dessert_timestamps', '{}'::jsonb);
  for v_dish in select value from jsonb_array_elements(p_board->'dishes') loop
    if coalesce(v_dish->>'id', '') = '' then
      raise exception 'Platillo sin identificador';
    end if;
    select value into v_old_dish
      from jsonb_array_elements(case when jsonb_typeof(v_previous->'dishes') = 'array'
        then v_previous->'dishes' else '[]'::jsonb end)
      where value->>'id' = v_dish->>'id' limit 1;
    if coalesce(v_old_dish->>'estado', 'pendiente') is distinct from v_dish->>'estado' then
      v_stamp := coalesce(v_stamps->(v_dish->>'id'), '{}'::jsonb);
      if v_dish->>'estado' = 'en_preparacion' then
        v_stamp := v_stamp || jsonb_build_object('working_at', v_now);
      elsif v_dish->>'estado' = 'listo' then
        v_stamp := v_stamp || jsonb_build_object('served_at', v_now);
        v_name := translate(lower(coalesce(v_dish->>'nombre', '')), 'áéíóú', 'aeiou');
        if v_name like '%bombones%' and v_name like '%ocultos%' then
          v_finish := true;
        elsif v_name like '%platano%' and v_name like '%cacao%' and v_name like '%tonka%' then
          v_timer := v_timer || jsonb_build_object('last_plated_at', v_now);
          if not exists (select 1 from jsonb_array_elements(p_board->'dishes') d
                         where d->>'estado' is distinct from 'listo') then
            v_finish := true;
          end if;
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
