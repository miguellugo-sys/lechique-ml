import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { PGlite } from "@electric-sql/pglite";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return { url: new URL(`${specifier.slice(2)}.ts`, new URL("../src/", import.meta.url)).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { DEFAULT_PAPER, buildPublisherPrintHtml, validatePublisherDocument } = await import("../src/lib/menuPublisher.ts");
const { DEFAULT_TICKET_LAYOUT, validateTicketLayout } = await import("../src/lib/ticketLayoutConfig.ts");
const { computeAdaptivePrintSpec, buildAdaptivePrintCss, formatTicketTime } = await import("../src/lib/printTickets.ts");

test("diseño oficial valida medidas y propaga estilos de impresión", () => {
  const portrait = validateTicketLayout({ ...DEFAULT_TICKET_LAYOUT, orientation: "portrait", checkColumnStyle: "boxes", dishFontPt: 9, obsMinHeightMm: 40 });
  const spec = computeAdaptivePrintSpec({ mode: portrait.orientation, totalCourses: 2, sectionCount: 1, ticketCount: 4, layout: portrait });
  assert.equal(spec.columnsCount, 3);
  assert.equal(spec.ticketWidthMm, 60);
  assert.equal(spec.fontSizePt, 9);
  assert.match(buildAdaptivePrintCss(spec), /\.chk-sq/);
  assert.match(buildAdaptivePrintCss(spec), /min-height:\s*40mm/);
  assert.equal(formatTicketTime("20:30", "12h"), "8:30 PM");
  assert.equal(formatTicketTime("8:30 PM", "24h"), "20:30");
  assert.throws(() => validateTicketLayout({ ...portrait, ticketWidthMm: 100 }), /no caben/);
  assert.throws(() => validateTicketLayout({ ...portrait, pageMarginMm: NaN }), /inválido/);
});

test("impresión en opalina valida dimensiones y escapa contenido", () => {
  const doc = {
    title: "<script>alert(1)</script>",
    sections: [{ id: "s", name: "EL MAR", items: [{ id: "i", main: "Camarón & limón", secondary: "Bodega <Norte>" }] }],
    paper: { ...DEFAULT_PAPER },
  };
  const html = buildPublisherPrintHtml(doc);
  assert.match(html, /@page \{ size: 140mm 216mm; margin: 0; \}/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /Camarón &amp; limón/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  const doubled = buildPublisherPrintHtml({ ...doc, paper: { ...doc.paper, widthMm: 216, heightMm: 279, duplicateStrips: true } });
  assert.equal((doubled.match(/class="strip"/g) ?? []).length, 2);
  assert.match(doubled, /flex: 0 0 108mm/);
  assert.throws(() => validatePublisherDocument({ ...doc, paper: { ...doc.paper, duplicateStrips: true } }), /Carta/);
  assert.throws(() => validatePublisherDocument({ ...doc, paper: { ...doc.paper, offsetXmm: 20 } }), /fuera del papel/);
});

test("RLS protege maestras y permite copias a los roles autorizados", async () => {
  const db = new PGlite();
  const admin = "00000000-0000-0000-0000-000000000001";
  const hostess = "00000000-0000-0000-0000-000000000002";
  const cook = "00000000-0000-0000-0000-000000000003";
  const captain = "00000000-0000-0000-0000-000000000004";
  const sous = "00000000-0000-0000-0000-000000000005";
  try {
    await db.exec(`
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
      $$;
      create table public.profiles(id uuid primary key, role text);
      grant usage on schema auth to authenticated;
      grant select on public.profiles to authenticated;
      insert into auth.users values ('${admin}'), ('${hostess}'), ('${cook}'), ('${captain}'), ('${sous}');
      insert into public.profiles values ('${admin}', 'admin'), ('${hostess}', 'hostess'), ('${cook}', 'cocinero'), ('${captain}', 'gerente_capitan'), ('${sous}', 'sous_chef');
    `);
    const migration = await readFile(new URL("../supabase/migrations/20261211200000_print_studio.sql", import.meta.url), "utf8");
    await db.exec(migration); await db.exec(migration);
    assert.equal(Number((await db.query("select count(*) as n from public.print_studio_templates where is_master")).rows[0].n), 8);
    assert.equal(Number((await db.query("select count(*) as n from public.print_studio_templates where is_master and (content->>'title' <> '' or jsonb_array_length(content->'sections') <> 0)")).rows[0].n), 0);
    await db.exec(`set request.jwt.claim.sub = '${hostess}'; set role authenticated`);
    const master = (await db.query("select id from public.print_studio_templates where is_master limit 1")).rows[0].id;
    assert.equal((await db.query("update public.print_studio_templates set name='alterada' where id=$1 returning id", [master])).rows.length, 0);
    assert.equal((await db.query("delete from public.print_studio_templates where id=$1 returning id", [master])).rows.length, 0);
    await assert.rejects(() => db.query("insert into public.print_studio_templates(name,is_master,created_by) values('falsa',true,$1)", [hostess]), /row-level security/);
    const copy = (await db.query("insert into public.print_studio_templates(name,parent_template_id,created_by) values('copia',$1,$2) returning id", [master, hostess])).rows[0].id;
    assert.equal((await db.query("update public.print_studio_templates set name='modificada' where id=$1 returning id", [copy])).rows.length, 1);
    await assert.rejects(() => db.query("update public.print_studio_templates set is_master=true,parent_template_id=null where id=$1", [copy]), /row-level security/);
    await assert.rejects(() => db.query("insert into public.print_studio_templates(name,parent_template_id,created_by) values('cadena',$1,$2)", [copy, hostess]), /plantilla de origen debe ser una maestra/i);
    for (const id of [captain, sous]) {
      await db.exec(`reset role; set request.jwt.claim.sub = '${id}'; set role authenticated`);
      assert.equal((await db.query("update public.print_studio_templates set name='compartida' where id=$1 returning id", [copy])).rows.length, 1);
      assert.equal((await db.query("update public.print_studio_templates set name='alterada' where id=$1 returning id", [master])).rows.length, 0);
    }
    await db.exec(`reset role; set request.jwt.claim.sub = '${cook}'; set role authenticated`);
    assert.equal((await db.query("select id from public.print_studio_templates")).rows.length, 0);
    await assert.rejects(() => db.query("insert into public.print_studio_templates(name,created_by) values('no',$1)", [cook]), /row-level security/);
    await db.exec(`reset role; set request.jwt.claim.sub = '${admin}'; set role authenticated`);
    assert.equal((await db.query("update public.print_studio_templates set is_master=true,parent_template_id=null where id=$1 returning id", [copy])).rows.length, 1);
    assert.equal((await db.query("update public.print_studio_templates set content='{}' where id=$1 returning id", [master])).rows.length, 1);
  } finally { await db.close(); }
});
