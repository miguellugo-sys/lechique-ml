-- Keep the existing selection algorithm private; the public entry point
-- serializes requests and returns an existing draw rather than replacing it.
alter function public.draw_sunday_luck(date) rename to draw_sunday_luck_unchecked;
revoke all on function public.draw_sunday_luck_unchecked(date) from public, anon, authenticated;

create function public.draw_sunday_luck(p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_role text;
  v_today date := (now() at time zone 'America/Cancun')::date;
  v_draw public.sunday_luck_draws%rowtype;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in
    ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pasteleria') then
    raise exception 'Sin permiso para tirar el dado' using errcode = '42501';
  end if;
  if p_date is distinct from v_today or extract(isodow from v_today) <> 7 then
    raise exception 'El dado solo está disponible el domingo actual en Cancún';
  end if;

  perform 1 from public.sunday_luck_round where singleton for update;
  if not found then
    raise exception 'No se encontró la ronda del dado';
  end if;
  select * into v_draw from public.sunday_luck_draws
    where draw_date = v_today and drawn_by = auth.uid()
    order by is_active desc, created_at desc, id desc limit 1;
  if found then
    return jsonb_build_object('draw', to_jsonb(v_draw), 'new_round', false);
  end if;
  return public.draw_sunday_luck_unchecked(p_date);
end;
$$;
revoke all on function public.draw_sunday_luck(date) from public, anon;
grant execute on function public.draw_sunday_luck(date) to authenticated;
