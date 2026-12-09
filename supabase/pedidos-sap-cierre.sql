-- Aplicar después de pedidos-cobertura-importes.sql.
begin;

alter table public.warehouse_order_items
  add column if not exists material_code text,
  add column if not exists segment text;

create or replace function public.create_warehouse_order_v3(
  p_loaded date, p_delivery date, p_photo_path text, p_items jsonb, p_coverage_days integer
) returns uuid language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_id uuid; v_item jsonb; v_price numeric; v_qty numeric; v_total numeric;
begin
  if auth.uid() is null or not public.has_module_access('pedidos', 'edit') then
    raise exception 'Sin permiso para crear pedidos' using errcode = '42501';
  end if;
  if p_loaded is null or p_delivery is null or p_photo_path is null or p_photo_path not like auth.uid()::text || '/%'
    or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 500
    or p_coverage_days is null or p_coverage_days < 1 then
    raise exception 'Pedido inválido';
  end if;
  if p_delivery < (now() at time zone 'America/Cancun')::date
    and not exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin') then
    raise exception 'Solo administración puede crear pedidos archivados' using errcode = '42501';
  end if;
  insert into public.warehouse_orders(order_date, loaded_date, delivery_date, photo_path, created_by, coverage_days)
    values (p_loaded, p_loaded, p_delivery, p_photo_path, auth.uid(), p_coverage_days) returning id into v_id;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if nullif(btrim(v_item->>'product_name'), '') is null
      or btrim(v_item->>'product_name') ~* '^total\s+del\s+gasto$' then
      raise exception 'Insumo inválido';
    end if;
    v_qty := nullif(v_item->>'requested_qty', '')::numeric;
    v_price := nullif(v_item->>'unit_price', '')::numeric;
    v_total := nullif(v_item->>'line_total', '')::numeric;
    if (v_qty is not null and (v_qty < 0 or v_qty::text in ('NaN', 'Infinity', '-Infinity')))
      or (v_price is not null and (v_price < 0 or v_price::text in ('NaN', 'Infinity', '-Infinity') or v_price <> round(v_price, 2)))
      or (v_total is not null and (v_qty is null or v_price is null or v_total <> round(v_qty * v_price, 2))) then
      raise exception 'Cantidad, precio o importe inválido para %', v_item->>'product_name';
    end if;
    insert into public.warehouse_order_items(order_id, product_name, requested_qty, unit, normalized_name, unit_price, material_code, segment)
      values (v_id, btrim(v_item->>'product_name'), v_qty, coalesce(v_item->>'unit', ''), '', v_price,
        nullif(btrim(v_item->>'material_code'), ''), nullif(btrim(v_item->>'segment'), ''));
  end loop;
  return v_id;
end;
$$;
revoke all on function public.create_warehouse_order_v3(date, date, text, jsonb, integer) from public, anon;
grant execute on function public.create_warehouse_order_v3(date, date, text, jsonb, integer) to authenticated;

create or replace function public.get_warehouse_closure_cost(p_date date)
returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, public set row_security = off as $$
declare v_count bigint; v_missing bigint; v_amount numeric;
begin
  if auth.uid() is null or not (public.has_module_access('cierre', 'read') or public.has_module_access('historico', 'read')) then
    raise exception 'Sin permiso para consultar costos de cierre' using errcode = '42501';
  end if;
  if p_date is null then raise exception 'Fecha de cierre requerida'; end if;
  select count(*), count(*) filter (where delivered_total_amount is null),
    coalesce(sum(floor(delivered_total_amount * 100 / coverage_days)
      + case when p_date - coverage_start < mod(delivered_total_amount * 100, coverage_days) then 1 else 0 end), 0) / 100
    into v_count, v_missing, v_amount
    from public.warehouse_orders
    where p_date between coverage_start and coverage_end;
  return jsonb_build_object('order_count', v_count, 'incomplete_count', v_missing,
    'amount', case when v_missing > 0 then null else v_amount end);
end;
$$;
revoke all on function public.get_warehouse_closure_cost(date) from public, anon;
grant execute on function public.get_warehouse_closure_cost(date) to authenticated;

create or replace function public.broadcast_warehouse_closure_cost()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  perform realtime.send('{}'::jsonb, 'warehouse_cost_changed', 'warehouse-closure-cost', false);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.broadcast_warehouse_closure_cost() from public, anon, authenticated;
drop trigger if exists broadcast_warehouse_closure_cost on public.warehouse_orders;
create trigger broadcast_warehouse_closure_cost after insert or update or delete on public.warehouse_orders
  for each row execute function public.broadcast_warehouse_closure_cost();

notify pgrst, 'reload schema';
commit;
