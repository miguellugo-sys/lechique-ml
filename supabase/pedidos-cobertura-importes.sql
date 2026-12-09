-- Aplicar después de mejoras-operativas.sql. El archivo sigue dependiendo de delivery_date.
begin;

alter table public.warehouse_orders
  add column if not exists loaded_date date,
  add column if not exists delivery_date date,
  add column if not exists coverage_start date,
  add column if not exists coverage_end date,
  add column if not exists coverage_days integer default 2,
  add column if not exists order_total_amount numeric(12,2) default 0,
  add column if not exists delivered_total_amount numeric(12,2) default 0,
  add column if not exists archived_at timestamptz;

-- La ausencia histórica de precio no significa precio cero.
do $$
begin
  if not exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'warehouse_order_items' and column_name = 'unit_price') then
    alter table public.warehouse_order_items add column unit_price numeric(12,2);
  end if;
end;
$$;
alter table public.warehouse_order_items
  add column if not exists line_total numeric(12,2) default 0,
  add column if not exists received_qty text,
  add column if not exists status_note text;

alter table public.warehouse_orders alter column loaded_date set default ((now() at time zone 'America/Cancun')::date);
alter table public.warehouse_orders alter column coverage_days set default 2;
alter table public.warehouse_order_items alter column unit_price set default 0;

-- Las notas anteriores pueden contener texto libre; no se interpretan como cantidades.
alter table public.warehouse_order_items disable trigger prepare_warehouse_item;
update public.warehouse_order_items set
  status_note = coalesce(status_note, partial_note),
  line_total = case when requested_qty is null or unit_price is null then null
    else round(requested_qty * unit_price, 2) end;
alter table public.warehouse_order_items enable trigger prepare_warehouse_item;

create or replace function public.prepare_warehouse_order_amounts()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_requested numeric; v_delivered numeric; v_missing_requested bigint; v_missing_delivered bigint;
begin
  if new.coverage_days is null or new.coverage_days < 1 then
    raise exception 'La cobertura debe ser un número entero de días mayor que cero';
  end if;
  new.coverage_start := new.delivery_date;
  new.coverage_end := case when new.delivery_date is null then null
    else new.delivery_date + (new.coverage_days - 1) end;
  new.archived_at := case
    when new.delivery_date is not null and new.delivery_date < (now() at time zone 'America/Cancun')::date
      then (new.delivery_date + 1)::timestamp at time zone 'America/Cancun'
    else null end;
  select
    coalesce(sum(line_total), 0),
    count(*) filter (where line_total is null),
    coalesce(sum(case
      when status = 'ENTREGADO' then line_total
      when status = 'PARCIAL' and received_qty is not null and received_qty ~ '^[0-9]+([.][0-9]+)?$'
        and unit_price is not null then round(received_qty::numeric * unit_price, 2)
      else 0 end), 0),
    count(*) filter (where
      (status = 'ENTREGADO' and line_total is null)
      or (status = 'PARCIAL' and (received_qty is null or received_qty !~ '^[0-9]+([.][0-9]+)?$' or unit_price is null)))
    into v_requested, v_missing_requested, v_delivered, v_missing_delivered
    from public.warehouse_order_items where order_id = new.id;
  new.order_total_amount := case when v_missing_requested > 0 then null else v_requested end;
  new.delivered_total_amount := case when v_missing_delivered > 0 then null else v_delivered end;
  return new;
end;
$$;
revoke all on function public.prepare_warehouse_order_amounts() from public, anon, authenticated;
drop trigger if exists prepare_warehouse_order_amounts on public.warehouse_orders;
create trigger prepare_warehouse_order_amounts before insert or update on public.warehouse_orders
  for each row execute function public.prepare_warehouse_order_amounts();

update public.warehouse_orders set coverage_days = coalesce(coverage_days, 2);

create or replace function public.prepare_warehouse_item_amounts()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_order_id uuid;
begin
  v_order_id := case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  perform pg_advisory_xact_lock(hashtextextended('warehouse-amounts:' || v_order_id::text, 0));
  if tg_op = 'DELETE' then return old; end if;
  if new.unit_price is not null and new.unit_price < 0 then raise exception 'El precio unitario no puede ser negativo'; end if;
  if tg_op = 'UPDATE' and new.partial_note is distinct from old.partial_note
    and new.status_note is not distinct from old.status_note
    and new.received_qty is not distinct from old.received_qty then
    new.status_note := new.partial_note;
    new.received_qty := null;
  end if;
  new.received_qty := nullif(btrim(new.received_qty), '');
  if new.received_qty is not null and new.received_qty !~ '^[0-9]+([.][0-9]+)?$' then
    raise exception 'La cantidad recibida debe ser un número no negativo';
  end if;
  new.line_total := case when new.requested_qty is null or new.unit_price is null then null
    else round(new.requested_qty * new.unit_price, 2) end;
  return new;
end;
$$;
revoke all on function public.prepare_warehouse_item_amounts() from public, anon, authenticated;
drop trigger if exists prepare_warehouse_item_amounts on public.warehouse_order_items;
create trigger prepare_warehouse_item_amounts before insert or update or delete on public.warehouse_order_items
  for each row execute function public.prepare_warehouse_item_amounts();

create or replace function public.refresh_warehouse_order_amounts()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.warehouse_orders set order_total_amount = order_total_amount
    where id = case when tg_op = 'DELETE' then old.order_id else new.order_id end;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.refresh_warehouse_order_amounts() from public, anon, authenticated;
drop trigger if exists refresh_warehouse_order_amounts on public.warehouse_order_items;
create trigger refresh_warehouse_order_amounts after insert or update or delete on public.warehouse_order_items
  for each row execute function public.refresh_warehouse_order_amounts();

create or replace function public.archive_expired_warehouse_orders()
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'read') then
    raise exception 'Sin permiso para consultar pedidos' using errcode = '42501';
  end if;
  update public.warehouse_orders set archived_at = (delivery_date + 1)::timestamp at time zone 'America/Cancun'
    where delivery_date < (now() at time zone 'America/Cancun')::date and archived_at is null;
end;
$$;
revoke all on function public.archive_expired_warehouse_orders() from public, anon;
grant execute on function public.archive_expired_warehouse_orders() to authenticated;

create or replace function public.create_warehouse_order_v3(
  p_loaded date, p_delivery date, p_photo_path text, p_items jsonb, p_coverage_days integer
) returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_id uuid;
begin
  if p_coverage_days is null or p_coverage_days < 1 then raise exception 'La cobertura debe ser mayor que cero'; end if;
  v_id := public.create_warehouse_order_v2(p_loaded, p_delivery, p_photo_path, p_items);
  update public.warehouse_order_items set unit_price = null where order_id = v_id;
  update public.warehouse_orders set coverage_days = p_coverage_days where id = v_id;
  return v_id;
end;
$$;
revoke all on function public.create_warehouse_order_v3(date, date, text, jsonb, integer) from public, anon;
grant execute on function public.create_warehouse_order_v3(date, date, text, jsonb, integer) to authenticated;

notify pgrst, 'reload schema';
commit;
