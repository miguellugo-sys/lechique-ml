-- Blindaje producción Postres y Cronómetros de Mesa
-- Garantiza inicio (start/resume), pausa, reinicio y finalización (finish) en todas las mesas,
-- incluso cuando el reloj nunca fue iniciado manualmente en Sala.
begin;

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
      v_timer := (v_timer - 'running_since') || jsonb_build_object('status', 'PAUSADA', 'paused_at', v_now, 'elapsed_seconds', v_elapsed);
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

commit;
