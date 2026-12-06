create table if not exists public.sunday_luck_catalog (
  luck_key text primary key,
  luck_text text not null,
  luck_tag text not null check (luck_tag in ('suerte', 'mision'))
);

insert into public.sunday_luck_catalog (luck_key, luck_text, luck_tag)
select md5(lower(trim(idea.text))), idea.text, idea.tag
from (values
  ('suerte', 'Descansar también es parte de hacer las cosas bien.'),
  ('suerte', 'Hoy tu único pendiente puede ser disfrutar el momento.'),
  ('suerte', 'La pausa de hoy le dará aire a todo lo que viene.'),
  ('suerte', 'Te ganaste una mesa sin comandas y sin prisas.'),
  ('suerte', 'Tu energía merece el mismo cuidado que das a los demás.'),
  ('suerte', 'La semana salió adelante gracias a manos como las tuyas.'),
  ('suerte', 'Hoy el tiempo está de tu lado: úsalo a tu ritmo.'),
  ('suerte', 'Un buen descanso también es una forma de celebrar.'),
  ('suerte', 'Que hoy alguien más se encargue de los platos.'),
  ('suerte', 'Las mejores ideas también nacen cuando bajas el ritmo.'),
  ('suerte', 'No necesitas hacer más para merecer un día tranquilo.'),
  ('suerte', 'Tu próxima gran semana empieza con una buena pausa.'),
  ('suerte', 'Hay mucho que celebrar en todo lo que lograste.'),
  ('suerte', 'Hoy cambia el servicio por algo que te haga sonreír.'),
  ('suerte', 'Una tarde sin reloj puede ser el mejor plan.'),
  ('suerte', 'Respira: por hoy, los fuegos pueden esperar.'),
  ('mision', 'Ve sin prisa a Pizca de Sal, come rico y disfruta estar del otro lado de la mesa.'),
  ('mision', 'Visita Bendita Costilla en Playa del Carmen, come a gusto y brinda por la semana que salió adelante.'),
  ('mision', 'Date una escapada tranquila a Sinónimo en Playa y pide lo que más se te antoje de la carta.'),
  ('mision', 'Cura la semana intensa con una orden completa en Tacos El Rey, en Playa, sin mirar el reloj.'),
  ('mision', 'Cierra la tarde con un antojo dulce en Mini Hotcakes Morita, en Playa del Carmen.'),
  ('mision', 'Ve al restaurante que te recomendó un compañero durante la semana.'),
  ('mision', 'Mira esa película pendiente sin tocar el celular.'),
  ('mision', 'Duerme sin alarma y deja que tu cuerpo marque el ritmo.'),
  ('mision', 'Camina cerca del mar al atardecer en Playa del Carmen.'),
  ('mision', 'Invita un café o postre a alguien especial sin hablar de trabajo.'),
  ('mision', 'Prepara un desayuno largo con tu música favorita.'),
  ('mision', 'Lee unas páginas en un lugar tranquilo.'),
  ('mision', 'Pasa una tarde de juegos con alguien que quieres.'),
  ('mision', 'Descubre un parque o un rincón verde cerca de casa.'),
  ('mision', 'Escucha un disco completo sin hacer otra cosa.'),
  ('mision', 'Disfruta una siesta sin ponerle duración.'),
  ('mision', 'Elige un café nuevo y pide algo que nunca hayas probado.'),
  ('mision', 'Dedica una hora a ese pasatiempo que siempre queda para después.'),
  ('mision', 'Da un paseo sin destino y vuelve cuando te apetezca.')
) as idea(tag, text)
on conflict (luck_key) do nothing;

create table if not exists public.sunday_luck_round (
  singleton boolean primary key default true check (singleton),
  round_number bigint not null default 1 check (round_number > 0)
);
insert into public.sunday_luck_round(singleton) values (true) on conflict do nothing;

create table if not exists public.sunday_luck_draws (
  id uuid primary key default gen_random_uuid(),
  draw_date date not null check (extract(isodow from draw_date) = 7),
  luck_key text not null,
  luck_text text not null,
  luck_tag text not null check (luck_tag in ('suerte', 'mision')),
  drawn_by uuid not null references auth.users(id),
  drawn_by_name text not null,
  is_active boolean not null default true,
  round_number bigint not null,
  created_at timestamptz not null default now()
);
create unique index if not exists sunday_luck_active_user_idx
  on public.sunday_luck_draws(draw_date, drawn_by) where is_active;
create unique index if not exists sunday_luck_active_key_idx
  on public.sunday_luck_draws(draw_date, luck_key) where is_active;
create index if not exists sunday_luck_round_key_idx
  on public.sunday_luck_draws(round_number, luck_key);

alter table public.sunday_luck_catalog enable row level security;
alter table public.sunday_luck_round enable row level security;
alter table public.sunday_luck_draws enable row level security;
revoke all on public.sunday_luck_catalog, public.sunday_luck_round, public.sunday_luck_draws from anon, authenticated;
grant select on public.sunday_luck_draws to authenticated;

drop policy if exists "Operational roles read sunday draws" on public.sunday_luck_draws;
create policy "Operational roles read sunday draws" on public.sunday_luck_draws
  for select to authenticated using (exists (
    select 1 from public.profiles p where p.id = auth.uid()
      and p.role in ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pasteleria')
  ));

create or replace function public.draw_sunday_luck(p_date date)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_role text;
  v_name text;
  v_today date := (now() at time zone 'America/Cancun')::date;
  v_round bigint;
  v_previous text;
  v_settings jsonb;
  v_choice record;
  v_draw public.sunday_luck_draws%rowtype;
  v_new_round boolean := false;
  v_attempt integer;
begin
  select role, coalesce(nullif(trim(nombre), ''), email) into v_role, v_name
    from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in
    ('admin', 'gerente_capitan', 'sous_chef', 'hostess', 'cocinero', 'mesero', 'pasteleria') then
    raise exception 'Sin permiso para tirar el dado' using errcode = '42501';
  end if;
  if p_date is distinct from v_today or extract(isodow from v_today) <> 7 then
    raise exception 'El dado solo está disponible el domingo actual en Cancún';
  end if;

  select round_number into strict v_round from public.sunday_luck_round where singleton for update;
  select luck_key into v_previous from public.sunday_luck_draws
    where draw_date = v_today and drawn_by = auth.uid() and is_active;
  select value into v_settings from public.app_settings where key = 'sunday_off_duty';
  v_settings := coalesce(v_settings, '{}'::jsonb);
  if jsonb_typeof(v_settings) <> 'object'
    or (v_settings ? 'fortunes' and jsonb_typeof(v_settings->'fortunes') <> 'array')
    or (v_settings ? 'missions' and jsonb_typeof(v_settings->'missions') <> 'array') then
    raise exception 'La configuración de Modo Domingo no tiene un formato válido';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_settings->'fortunes', '[]'::jsonb) ||
      coalesce(v_settings->'missions', '[]'::jsonb)) entry
    where jsonb_typeof(entry) <> 'string' or trim(entry #>> '{}') = ''
  ) then
    raise exception 'Las ideas adicionales de Modo Domingo no son válidas';
  end if;

  for v_attempt in 1..2 loop
    with ideas as (
      select luck_key, luck_text, luck_tag, 0 as priority from public.sunday_luck_catalog
      union all
      select md5(lower(trim(value))), trim(value), 'suerte', 1
        from jsonb_array_elements_text(coalesce(v_settings->'fortunes', '[]'::jsonb))
      union all
      select md5(lower(trim(value))), trim(value), 'mision', 1
        from jsonb_array_elements_text(coalesce(v_settings->'missions', '[]'::jsonb))
    ), unique_ideas as (
      select distinct on (luck_key) luck_key, luck_text, luck_tag
      from ideas order by luck_key, priority, luck_tag
    )
    select i.luck_key, i.luck_text, i.luck_tag into v_choice
    from unique_ideas i
    where i.luck_key is distinct from v_previous
      and not exists (
        select 1 from public.sunday_luck_draws d
        where d.luck_key = i.luck_key and d.draw_date = v_today and d.is_active
      )
      and (v_new_round or not exists (
        select 1 from public.sunday_luck_draws d
        where d.luck_key = i.luck_key and d.round_number = v_round
      ))
    order by random() limit 1;
    if found then exit; end if;
    if v_attempt = 1 then
      v_round := v_round + 1;
      v_new_round := true;
    end if;
  end loop;
  if v_choice.luck_key is null then
    raise exception 'No hay suertes libres; pide al administrador que agregue nuevas ideas';
  end if;

  if v_new_round then
    update public.sunday_luck_round set round_number = v_round where singleton;
  end if;
  update public.sunday_luck_draws set is_active = false
    where draw_date = v_today and drawn_by = auth.uid() and is_active;
  insert into public.sunday_luck_draws
    (draw_date, luck_key, luck_text, luck_tag, drawn_by, drawn_by_name, round_number)
  values
    (v_today, v_choice.luck_key, v_choice.luck_text, v_choice.luck_tag, auth.uid(), v_name, v_round)
  returning * into v_draw;
  return jsonb_build_object('draw', to_jsonb(v_draw), 'new_round', v_new_round);
end;
$$;
revoke all on function public.draw_sunday_luck(date) from public;
grant execute on function public.draw_sunday_luck(date) to authenticated;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
    and schemaname = 'public' and tablename = 'sunday_luck_draws') then
    alter publication supabase_realtime add table public.sunday_luck_draws;
  end if;
end;
$$;
