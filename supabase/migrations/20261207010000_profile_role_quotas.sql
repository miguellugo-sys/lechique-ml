create or replace function public.guard_profile_role_quota()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_quotas jsonb;
  v_quota_value jsonb;
  v_quota numeric;
  v_count integer;
begin
  if new.role is not distinct from old.role or new.role = 'pendiente' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('lechique.profile_role_quotas', 0));
  select value into v_quotas from public.app_settings where key = 'role_quotas';
  if v_quotas is not null and jsonb_typeof(v_quotas) <> 'object' then
    raise exception 'La configuración de cupos no es válida';
  end if;
  v_quota_value := v_quotas -> new.role;
  if v_quota_value is null then
    v_quota := case new.role
      when 'admin' then 1 when 'sous_chef' then 1 when 'gerente_capitan' then 3
      when 'hostess' then 2 when 'cocinero' then 15 when 'mesero' then 15
      when 'pasteleria' then 1 when 'chef_firma' then 1 else null end;
  elsif jsonb_typeof(v_quota_value) in ('number', 'string')
    and (v_quota_value #>> '{}') ~ '^[0-9]+([.][0-9]+)?$' then
    v_quota := round((v_quota_value #>> '{}')::numeric);
  else
    raise exception 'El cupo para % no es válido', new.role;
  end if;
  if v_quota is null then
    raise exception 'Rol no válido: %', new.role;
  end if;
  if new.role = 'admin' then v_quota := greatest(1, v_quota); end if;
  select count(*) into v_count from public.profiles
    where role = new.role and id <> new.id;
  if v_count >= v_quota then
    raise exception 'Cupo máximo alcanzado para % (%/%)', new.role, v_count, v_quota;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_role_quota on public.profiles;
create trigger guard_profile_role_quota before update of role on public.profiles
  for each row execute function public.guard_profile_role_quota();

create or replace function public.assign_profile_role(
  p_target_id uuid, p_expected_role text, p_new_role text
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception 'Solo administración puede asignar roles' using errcode = '42501';
  end if;
  if p_new_role is null or p_new_role not in (
    'gerente_capitan', 'sous_chef', 'hostess', 'cocinero',
    'mesero', 'pasteleria', 'chef_firma', 'pendiente'
  ) then
    raise exception 'Rol no válido: %', p_new_role;
  end if;
  update public.profiles
    set role = p_new_role, updated_at = clock_timestamp()
    where id = p_target_id and role = p_expected_role and role <> 'admin';
  if not found then
    raise exception 'El perfil cambió, no existe o es administrador. Actualiza la lista.';
  end if;
end;
$$;
revoke all on function public.assign_profile_role(uuid, text, text) from public, anon;
grant execute on function public.assign_profile_role(uuid, text, text) to authenticated;
