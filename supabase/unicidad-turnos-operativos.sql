-- Aplicar después de las migraciones y de auditoria-integridad-operativa.sql.
-- No elimina ni combina registros. Si hay conflictos, detiene toda la transacción.
begin;

lock table public.shift_comandas in access exclusive mode;

do $$
begin
  if exists (
    select 1 from public.shift_comandas
    where fecha is null or (service_date is not null and service_date <> fecha)
  ) then
    raise exception 'Hay turnos con fecha y service_date inconsistentes. Revísalos antes de aplicar la unicidad.';
  end if;
  if exists (
    select 1 from public.shift_comandas group by fecha having count(*) > 1
  ) then
    raise exception 'Hay varias filas de turno para una fecha. Revísalas y consolídalas manualmente antes de aplicar la unicidad.';
  end if;

  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.shift_comandas'::regclass
      and conname = 'shift_comandas_fecha_unica_operativa'
      and (contype <> 'u' or conkey <> array[
        (select attnum from pg_attribute where attrelid = 'public.shift_comandas'::regclass and attname = 'fecha')
      ]::smallint[])
  ) then
    raise exception 'La restricción shift_comandas_fecha_unica_operativa existe con una definición inesperada.';
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.shift_comandas'::regclass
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

create or replace function public.create_shift_comandas(p_fecha date, p_payload jsonb)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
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
    p_fecha, p_fecha, p_payload->>'turno', 'TURNO-' || to_char(p_fecha, 'YYYYMMDD'),
    'S/M', 'Turno operativo', p_payload->'comandas', p_payload->'comandas',
    p_payload->'comandas', coalesce(p_payload->'cancelled_comandas', '[]'::jsonb),
    coalesce(p_payload->'dessert_board', '{}'::jsonb), auth.uid(), auth.uid(),
    p_payload->>'updated_by_name', clock_timestamp()
  ) returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.create_shift_comandas(date, jsonb) from public, anon;
grant execute on function public.create_shift_comandas(date, jsonb) to authenticated;

commit;
