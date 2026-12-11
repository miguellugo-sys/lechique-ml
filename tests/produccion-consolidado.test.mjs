import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("supabase/produccion-consolidado.sql es 100% idempotente, sincroniza warehouse_order_items para pasteleria y blinda Postres/SAP", async () => {
  const db = new PGlite();
  try {
    // 1. Simular entorno Supabase existente con tablas parciales y políticas que ya dependen de has_module_access
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create schema storage;
      create schema realtime;

      create table auth.users (
        id uuid primary key,
        email text,
        raw_user_meta_data jsonb default '{}'::jsonb
      );

      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('test.uid', true), '')::uuid
      $$;

      create function realtime.send(jsonb, text, text, boolean) returns void language sql as $$
        select
      $$;

      create table storage.buckets (
        id text primary key,
        name text not null,
        public boolean not null default false
      );

      create table storage.objects (
        id uuid primary key default gen_random_uuid(),
        bucket_id text not null references storage.buckets(id),
        name text not null,
        owner_id text
      );
      alter table storage.objects enable row level security;

      create publication supabase_realtime;

      insert into auth.users (id, email) values
        ('00000000-0000-0000-0000-000000000001', 'admin@lechique.ml'),
        ('00000000-0000-0000-0000-000000000002', 'pasteleria@lechique.ml');

      -- Simular tabla warehouse_order_items previa con columna legada item_name/name y tablero con Pre-postre
      create table public.warehouse_orders (
        id uuid primary key default gen_random_uuid(),
        order_date date not null,
        photo_path text not null,
        created_by uuid not null references auth.users(id),
        created_at timestamptz not null default now()
      );

      create table public.warehouse_order_items (
        id uuid primary key default gen_random_uuid(),
        order_id uuid not null references public.warehouse_orders(id) on delete cascade,
        product_name text,
        item_name text,
        name text,
        requested_qty numeric,
        status text not null default 'PENDIENTE',
        partial_note text
      );

      insert into public.warehouse_orders (id, order_date, photo_path, created_by)
      values ('10000000-0000-0000-0000-000000000001', (now() at time zone 'America/Cancun')::date, '00000000-0000-0000-0000-000000000001/ord.jpg', '00000000-0000-0000-0000-000000000001');

      insert into public.warehouse_order_items (id, order_id, product_name, item_name, name, requested_qty, status, partial_note)
      values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', null, 'Vainilla Papantla', null, 3, 'PARCIAL', '1 vaina');
    `);

    const masterSql = await readFile(
      new URL("../supabase/produccion-consolidado.sql", import.meta.url),
      "utf8"
    );

    // Ejecutar 2 veces seguidas para demostrar idempotencia total sin conflictos
    await db.exec(masterSql);
    await db.exec(masterSql);

    await db.exec(`
      insert into public.profiles (id, email, nombre, role) values
        ('00000000-0000-0000-0000-000000000001', 'admin@lechique.ml', 'Admin', 'admin'),
        ('00000000-0000-0000-0000-000000000002', 'pasteleria@lechique.ml', 'Chef Pastelería', 'pasteleria')
      on conflict (id) do update set role = excluded.role;
    `);

    const first = async (sql, params = []) => (await db.query(sql, params)).rows[0];

    // Verificar sincronización de product_name, item_name y name en fila histórica
    const syncedLegacy = await first(
      "select product_name, item_name, name, status_note from public.warehouse_order_items where id = '20000000-0000-0000-0000-000000000001'"
    );
    assert.deepEqual(syncedLegacy, {
      product_name: "Vainilla Papantla",
      item_name: "Vainilla Papantla",
      name: "Vainilla Papantla",
      status_note: "1 vaina",
    });

    // Verificar que pasteleria puede confirmar/negar insumos según has_module_access('pedidos', 'edit')
    await db.exec("select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false)");
    const canPastryEdit = await first("select public.has_module_access('pedidos', 'edit') as ok");
    assert.equal(canPastryEdit.ok, true);

    await db.query(
      "update public.warehouse_order_items set status = 'ENTREGADO' where id = '20000000-0000-0000-0000-000000000001'"
    );
    const confirmedByPastry = await first(
      "select status, checked_by_name from public.warehouse_order_items where id = '20000000-0000-0000-0000-000000000001'"
    );
    assert.equal(confirmedByPastry.status, "ENTREGADO");
    assert.equal(confirmedByPastry.checked_by_name, "Chef Pastelería");

    // Verificar pedido SAP + costo de cierre
    const sap = await first(`
      select public.create_warehouse_order_v3(
        '2027-12-30',
        '2027-12-31',
        '00000000-0000-0000-0000-000000000002/sap.jpg',
        '[{"item_name":"Chocolate Cacao","material_code":"SAP100","segment":"Repostería","requested_qty":"2","unit_price":"150.00","line_total":"300.00","unit":"KG"}]'::jsonb,
        2
      ) as id
    `);
    const sapRow = await first(
      "select product_name, item_name, name, material_code, line_total from public.warehouse_order_items where order_id = $1",
      [sap.id]
    );
    assert.equal(sapRow.product_name, "Chocolate Cacao");
    assert.equal(sapRow.item_name, "Chocolate Cacao");
    assert.equal(sapRow.name, "Chocolate Cacao");
    assert.equal(Number(sapRow.line_total), 300);

    await db.query("update public.warehouse_order_items set status = 'ENTREGADO' where order_id = $1", [sap.id]);
    await db.exec("select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false)");
    const closureCost = await first("select public.get_warehouse_closure_cost('2027-12-31') as cost");
    assert.equal(Number(closureCost.cost.amount), 150);

    // Verificar save_dessert_board_v2: descarta Pre-postre/Postre, auto-inicia mesa SIN_INICIAR y garantiza FINALIZADA
    await db.exec(`
      select public.create_shift_comandas(
        '2026-12-09',
        '{"turno":"cena","comandas":[{"id":"res_m53","huesped":"Perez","mesa":"53","pax":2}]}'::jsonb
      );
    `);

    await db.exec("select set_config('test.uid', '00000000-0000-0000-0000-000000000002', false)");
    const savedBoard1 = await first(`
      select public.save_dessert_board_v2(
        '2026-12-09',
        'res_m53',
        '{"dishes":[
          {"id":"d0","nombre":"Pre-postre","estado":"listo"},
          {"id":"d1","nombre":"Postre","estado":"listo"},
          {"id":"d2","nombre":"Cítricos Oxkutzcab","estado":"en_preparacion"},
          {"id":"d6","nombre":"Bombones & Ocultos","estado":"pendiente"}
        ]}'::jsonb,
        null,
        null,
        false
      ) as board
    `);
    assert.deepEqual(
      savedBoard1.board.dishes.map((d) => d.nombre),
      ["Cítricos Oxkutzcab", "Bombones & Ocultos"]
    );

    const timerAfterFirstDessert = await first(
      "select table_timers->'res_m53'->>'status' as status from public.shift_comandas where fecha = '2026-12-09'"
    );
    assert.equal(timerAfterFirstDessert.status, "EN_CURSO");

    // Mesa nueva que pasa directo a Bombones & Ocultos = listo sin haber iniciado reloj en Sala -> FINALIZADA garantizada
    const savedBoard2 = await first(`
      select public.save_dessert_board_v2(
        '2026-12-09',
        'res_m21_unstarted',
        '{"dishes":[
          {"id":"b1","nombre":"Bombones & Ocultos","estado":"listo"}
        ]}'::jsonb,
        null,
        'b1',
        true
      ) as board
    `);
    assert.equal(savedBoard2.board.dishes.length, 1);
    const timerAfterFinishUnstarted = await first(
      "select table_timers->'res_m21_unstarted'->>'status' as status from public.shift_comandas where fecha = '2026-12-09'"
    );
    assert.equal(timerAfterFinishUnstarted.status, "FINALIZADA");

    // Verificar alertas persistentes de faltantes (1ª ocurrencia activa, sobrevive archivado y solo cierra con palomita clarify_warehouse_alert)
    await db.query("update public.warehouse_order_items set status = 'SIN_EXISTENCIA' where order_id = $1", [sap.id]);
    const activeAlert = await first(
      "select id, product_name, occurrences, status from public.admin_stockout_alerts where product_name = 'Chocolate Cacao'"
    );
    assert.equal(activeAlert.status, "ACTIVA");
    assert.equal(Number(activeAlert.occurrences), 1);

    await db.exec("select public.archive_expired_warehouse_orders()");
    const stillActiveAfterArchive = await first(
      "select status from public.admin_stockout_alerts where id = $1",
      [activeAlert.id]
    );
    assert.equal(stillActiveAfterArchive.status, "ACTIVA");

    await db.query("select public.clarify_warehouse_alert($1)", [activeAlert.id]);
    const afterCheckmark = await first(
      "select status, clarified_at is not null as has_ts from public.admin_stockout_alerts where id = $1",
      [activeAlert.id]
    );
    assert.equal(afterCheckmark.status, "ACLARADA");
    assert.equal(afterCheckmark.has_ts, true);

    // Verificar RPC upsert_allergy_template: bloquea rol sin menu/comandas edit y permite admin / comandas edit
    await assert.rejects(() =>
      db.exec(`
        select public.upsert_allergy_template(
          gen_random_uuid(),
          'sin aguacate',
          'Sin aguacate',
          'Omitir aguacate',
          '{"dish_2":"* sin aguacate"}'::jsonb,
          true
        )
      `)
    );

    await db.exec("select set_config('test.uid', '00000000-0000-0000-0000-000000000001', false)");
    const tplId = await first(`
      select public.upsert_allergy_template(
        gen_random_uuid(),
        'sin aguacate',
        'Sin aguacate',
        'Omitir aguacate',
        '{"dish_2":"* sin aguacate"}'::jsonb,
        true
      ) as id
    `);
    const savedTpl = await first(
      "select keyword, alergia_limpia, sustituciones_por_tiempo->>'dish_2' as sub, activo from public.allergy_templates where id = $1",
      [tplId.id]
    );
    assert.deepEqual(savedTpl, {
      keyword: "sin aguacate",
      alergia_limpia: "Sin aguacate",
      sub: "* sin aguacate",
      activo: true,
    });
  } finally {
    await db.close();
  }
});
