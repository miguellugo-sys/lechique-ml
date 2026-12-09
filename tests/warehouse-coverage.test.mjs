import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("cobertura e importes se mantienen al modificar pedidos e insumos", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
      create function public.has_module_access(text, text) returns boolean language sql as $$ select true $$;
      create table warehouse_orders (
        id uuid primary key default gen_random_uuid(), order_date date not null, loaded_date date not null,
        delivery_date date, photo_path text not null, created_by uuid
      );
      create table warehouse_order_items (
        id uuid primary key default gen_random_uuid(), order_id uuid not null references warehouse_orders(id) on delete cascade,
        product_name text not null, requested_qty numeric, unit text not null default '', normalized_name text not null default '',
        status text not null default 'PENDIENTE', partial_note text
      );
      create function prepare_warehouse_item() returns trigger language plpgsql as $$ begin return new; end $$;
      create trigger prepare_warehouse_item before insert or update on warehouse_order_items for each row execute function prepare_warehouse_item();
      create function create_warehouse_order_v2(p_loaded date, p_delivery date, p_photo_path text, p_items jsonb)
      returns uuid language plpgsql as $$ declare v_id uuid; v_item jsonb; begin
        insert into warehouse_orders(order_date, loaded_date, delivery_date, photo_path)
          values(p_loaded,p_loaded,p_delivery,p_photo_path) returning id into v_id;
        for v_item in select value from jsonb_array_elements(p_items) loop
          insert into warehouse_order_items(order_id, product_name, requested_qty)
            values(v_id,v_item->>'product_name',(v_item->>'requested_qty')::numeric);
        end loop;
        return v_id;
      end $$;
      insert into warehouse_orders(id,order_date,loaded_date,photo_path)
        values('10000000-0000-0000-0000-000000000001','2020-01-01','2020-01-01','legacy');
      insert into warehouse_order_items(order_id,product_name,requested_qty,status,partial_note)
        values('10000000-0000-0000-0000-000000000001','Histórico',4,'PARCIAL','2 cajas o sustitución');
    `);
    const migration = await readFile(new URL("../supabase/pedidos-cobertura-importes.sql", import.meta.url), "utf8");
    await db.exec(migration);
    await db.exec(migration);
    const first = async (sql, params = []) => (await db.query(sql, params)).rows[0];
    const legacy = await first("select status_note, received_qty, unit_price, line_total from warehouse_order_items where product_name = 'Histórico'");
    assert.deepEqual(legacy, { status_note: "2 cajas o sustitución", received_qty: null, unit_price: null, line_total: null });
    const oldOrder = await first("select order_total_amount,delivered_total_amount,coverage_start,coverage_end from warehouse_orders where photo_path='legacy'");
    assert.deepEqual(oldOrder, { order_total_amount: null, delivered_total_amount: null, coverage_start: null, coverage_end: null });

    const { id } = await first(`select create_warehouse_order_v3('2027-12-30','2027-12-31','photo','[{"product_name":"A","requested_qty":4}]',2) as id`);
    const order = async () => first("select coverage_start::text,coverage_end::text,order_total_amount,delivered_total_amount from warehouse_orders where id=$1", [id]);
    let result = await order();
    assert.equal(result.coverage_start, "2027-12-31");
    assert.equal(result.coverage_end, "2028-01-01");
    assert.equal(result.order_total_amount, null);
    assert.equal(Number(result.delivered_total_amount), 0);
    await db.query("update warehouse_order_items set unit_price=12.50 where order_id=$1", [id]);
    result = await order();
    assert.equal(Number(result.order_total_amount), 50);
    await db.query("update warehouse_order_items set status='PARCIAL',received_qty='1.5',status_note='nota',partial_note='nota' where order_id=$1", [id]);
    assert.equal(Number((await order()).delivered_total_amount), 18.75);
    await db.query("update warehouse_order_items set received_qty=null where order_id=$1", [id]);
    assert.equal((await order()).delivered_total_amount, null);
    await assert.rejects(() => db.query("update warehouse_order_items set received_qty='dos' where order_id=$1", [id]));
    await assert.rejects(() => db.query("update warehouse_order_items set unit_price=-1 where order_id=$1", [id]));
    await db.query("update warehouse_order_items set partial_note='nota anterior' where order_id=$1", [id]);
    const updatedLegacyNote = await first("select status_note,received_qty from warehouse_order_items where order_id=$1", [id]);
    assert.deepEqual(updatedLegacyNote, { status_note: "nota anterior", received_qty: null });
    await db.query("update warehouse_order_items set status='ENTREGADO' where order_id=$1", [id]);
    assert.equal(Number((await order()).delivered_total_amount), 50);
    await db.query("update warehouse_order_items set status='SIN_EXISTENCIA' where order_id=$1", [id]);
    assert.equal(Number((await order()).delivered_total_amount), 0);
    await db.query("insert into warehouse_order_items(order_id,product_name,requested_qty,unit_price) values($1,'B',2,3)", [id]);
    assert.equal(Number((await order()).order_total_amount), 56);
    await db.query("delete from warehouse_order_items where order_id=$1 and product_name='B'", [id]);
    assert.equal(Number((await order()).order_total_amount), 50);
    await db.query("update warehouse_orders set delivery_date=(now() at time zone 'America/Cancun')::date - 1 where id=$1", [id]);
    assert.notEqual((await first("select archived_at from warehouse_orders where id=$1", [id])).archived_at, null);
    await db.exec("alter table warehouse_orders disable trigger prepare_warehouse_order_amounts");
    await db.query("update warehouse_orders set archived_at=null where id=$1", [id]);
    await db.exec("alter table warehouse_orders enable trigger prepare_warehouse_order_amounts");
    await db.exec("select archive_expired_warehouse_orders()");
    assert.notEqual((await first("select archived_at from warehouse_orders where id=$1", [id])).archived_at, null);
    await db.query("update warehouse_orders set delivery_date=(now() at time zone 'America/Cancun')::date + 1 where id=$1", [id]);
    assert.equal((await first("select archived_at from warehouse_orders where id=$1", [id])).archived_at, null);
    await assert.rejects(() => db.query("update warehouse_orders set coverage_days=0 where id=$1", [id]));
  } finally {
    await db.close();
  }
});
