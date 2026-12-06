create table if not exists public.warehouse_orders (
  id uuid primary key default gen_random_uuid(),
  order_date date not null default (now() at time zone 'America/Cancun')::date,
  photo_path text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.warehouse_order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.warehouse_orders(id) on delete cascade,
  product_name text not null check (length(trim(product_name)) > 0),
  normalized_name text not null,
  requested_qty numeric check (requested_qty >= 0),
  unit text not null default '',
  status text not null default 'PENDIENTE' check (status in ('PENDIENTE', 'ENTREGADO', 'SIN_EXISTENCIA')),
  checked_by_name text,
  checked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists warehouse_items_order_idx on public.warehouse_order_items(order_id);
create index if not exists warehouse_items_name_idx on public.warehouse_order_items(normalized_name);

create table if not exists public.admin_stockout_alerts (
  id uuid primary key default gen_random_uuid(),
  normalized_name text not null unique,
  product_name text not null,
  occurrences integer not null,
  missing_dates date[] not null,
  status text not null default 'ACTIVA' check (status in ('ACTIVA', 'ACLARADA')),
  updated_at timestamptz not null default now(),
  clarified_by uuid references auth.users(id),
  clarified_at timestamptz
);

create table if not exists public.warehouse_stockout_events (
  item_id uuid primary key references public.warehouse_order_items(id) on delete cascade,
  order_id uuid not null references public.warehouse_orders(id) on delete cascade,
  normalized_name text not null,
  order_date date not null,
  recorded_at timestamptz not null default now()
);

alter table public.warehouse_orders enable row level security;
alter table public.warehouse_order_items enable row level security;
alter table public.admin_stockout_alerts enable row level security;
alter table public.warehouse_stockout_events enable row level security;

drop policy if exists "Warehouse roles read orders" on public.warehouse_orders;
create policy "Warehouse roles read orders" on public.warehouse_orders for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid()
    and p.role in ('admin', 'sous_chef', 'cocinero')));
drop policy if exists "Warehouse roles read items" on public.warehouse_order_items;
create policy "Warehouse roles read items" on public.warehouse_order_items for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid()
    and p.role in ('admin', 'sous_chef', 'cocinero')));
drop policy if exists "Managers insert items" on public.warehouse_order_items;
create policy "Managers insert items" on public.warehouse_order_items for insert to authenticated
  with check (exists (select 1 from public.profiles p where p.id = auth.uid()
    and p.role in ('admin', 'sous_chef')));
drop policy if exists "Warehouse roles update items" on public.warehouse_order_items;
create policy "Warehouse roles update items" on public.warehouse_order_items for update to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid()
    and p.role in ('admin', 'sous_chef', 'cocinero')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid()
    and p.role in ('admin', 'sous_chef', 'cocinero')));
drop policy if exists "Admins read stockout alerts" on public.admin_stockout_alerts;
create policy "Admins read stockout alerts" on public.admin_stockout_alerts for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

create or replace function public.normalize_warehouse_name(value text) returns text
language sql immutable strict as $$
  select trim(regexp_replace(
    regexp_replace(
      regexp_replace(translate(lower(value), 'áéíóúüñ', 'aeiouun'), '[^a-z0-9]+', ' ', 'g'),
      '([a-z]+)ones\M', '\1on', 'g'),
    '([aeiou])s\M', '\1', 'g'));
$$;

create or replace function public.prepare_warehouse_item() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_role text; v_name text;
begin
  select role, coalesce(nullif(nombre, ''), email) into v_role, v_name
    from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in ('admin', 'sous_chef', 'cocinero') then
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
    if v_role = 'cocinero' and (new.product_name is distinct from old.product_name
      or new.requested_qty is distinct from old.requested_qty or new.unit is distinct from old.unit) then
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
drop trigger if exists prepare_warehouse_item on public.warehouse_order_items;
create trigger prepare_warehouse_item before insert or update on public.warehouse_order_items
  for each row execute function public.prepare_warehouse_item();

create or replace function public.record_warehouse_stockout() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_date date; v_added uuid; v_count integer; v_dates date[];
begin
  if new.status <> 'SIN_EXISTENCIA' or old.status = 'SIN_EXISTENCIA' then return new; end if;
  select order_date into strict v_date from public.warehouse_orders where id = new.order_id;
  insert into public.warehouse_stockout_events(item_id, order_id, normalized_name, order_date)
    values (new.id, new.order_id, new.normalized_name, v_date)
    on conflict (item_id) do nothing returning item_id into v_added;
  if v_added is null then return new; end if;
  select count(distinct order_id), array_agg(distinct order_date order by order_date)
    into v_count, v_dates from public.warehouse_stockout_events where normalized_name = new.normalized_name;
  if v_count >= 2 then
    insert into public.admin_stockout_alerts(normalized_name, product_name, occurrences, missing_dates)
      values (new.normalized_name, new.product_name, v_count, v_dates)
    on conflict (normalized_name) do update
      set product_name = excluded.product_name, occurrences = excluded.occurrences,
          missing_dates = excluded.missing_dates, updated_at = clock_timestamp(),
          status = case when excluded.occurrences > admin_stockout_alerts.occurrences then 'ACTIVA'
                        else admin_stockout_alerts.status end,
          clarified_at = case when excluded.occurrences > admin_stockout_alerts.occurrences then null
                              else admin_stockout_alerts.clarified_at end,
          clarified_by = case when excluded.occurrences > admin_stockout_alerts.occurrences then null
                              else admin_stockout_alerts.clarified_by end;
  end if;
  return new;
end;
$$;
drop trigger if exists record_warehouse_stockout on public.warehouse_order_items;
create trigger record_warehouse_stockout after update on public.warehouse_order_items
  for each row execute function public.record_warehouse_stockout();

create or replace function public.create_warehouse_order(p_date date, p_photo_path text, p_items jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_role text; v_id uuid; v_item jsonb;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if auth.uid() is null or v_role is null or v_role not in ('admin', 'sous_chef') then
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

create or replace function public.clarify_warehouse_alert(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') then
    raise exception 'Solo administración puede aclarar alertas' using errcode = '42501';
  end if;
  update public.admin_stockout_alerts
    set status = 'ACLARADA', clarified_at = clock_timestamp(), clarified_by = auth.uid(),
        updated_at = clock_timestamp()
    where id = p_id and status = 'ACTIVA';
  if not found then raise exception 'La alerta ya fue aclarada o no existe'; end if;
end;
$$;
revoke all on function public.clarify_warehouse_alert(uuid) from public;
grant execute on function public.clarify_warehouse_alert(uuid) to authenticated;

insert into storage.buckets(id, name, public) values ('warehouse-orders', 'warehouse-orders', false)
  on conflict (id) do nothing;
drop policy if exists "Warehouse roles read photos" on storage.objects;
create policy "Warehouse roles read photos" on storage.objects for select to authenticated
  using (bucket_id = 'warehouse-orders' and exists (select 1 from public.profiles p
    where p.id = auth.uid() and p.role in ('admin', 'sous_chef', 'cocinero')));
drop policy if exists "Managers upload warehouse photos" on storage.objects;
create policy "Managers upload warehouse photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'warehouse-orders' and (storage.foldername(name))[1] = auth.uid()::text
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'sous_chef')));
drop policy if exists "Managers remove own warehouse photos" on storage.objects;
create policy "Managers remove own warehouse photos" on storage.objects for delete to authenticated
  using (bucket_id = 'warehouse-orders' and (storage.foldername(name))[1] = auth.uid()::text
    and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin', 'sous_chef')));

do $$
declare t text;
begin
  foreach t in array array['warehouse_orders', 'warehouse_order_items', 'admin_stockout_alerts'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;
