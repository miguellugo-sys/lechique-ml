-- Un cambio de una mesa no debe sobrescribir el tablero de otra mesa.
drop policy if exists "Pastelería lee comandas" on public.shift_comandas;
create policy "Pastelería lee comandas"
  on public.shift_comandas for select to authenticated
  using (exists (
    select 1 from public.profiles p where p.id = auth.uid() and p.role = 'pasteleria'
  ));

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
  v_role text;
  v_row public.shift_comandas%rowtype;
  v_previous jsonb;
  v_board jsonb;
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

revoke all on function public.save_dessert_board(date, text, jsonb, text) from public;
grant execute on function public.save_dessert_board(date, text, jsonb, text) to authenticated;
