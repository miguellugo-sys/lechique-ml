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
const {
  DEFAULT_PAPER,
  buildPublisherPrintHtml,
  hydrateTemplatePublisherDocument,
  validatePublisherDocument,
} = await import("../src/lib/menuPublisher.ts");
const {
  convertPdfGeometryToPublisherPages,
  convertPdfGeometryWithSummary,
} = await import("../src/lib/pdfMenuExtractor.ts");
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

test("retrocompatibilidad con filas existentes, hidratación Yaxk'in 2 columnas y conversión geométrica de PDF (2 col, espejo y 1 col)", () => {
  // 1. Documento legado sin columns, column ni subtitle valida con valores por defecto sin error
  const legacyRaw = {
    title: "MENÚ DEGUSTACIÓN YAXK'IN 2026",
    sections: [
      { id: "s1", name: "BIENVENIDA", items: [{ id: "i1", main: "Mezcal Express", secondary: "" }] },
      { id: "s2", name: "BOTANAS", items: [{ id: "i2", main: "Guacamaya + Acocil", secondary: "" }] },
      { id: "s3", name: "ENTRANTES", items: [{ id: "i3", main: "Ensalada Caesar's", secondary: "" }] },
      { id: "s4", name: "EL MAR", items: [{ id: "i4", main: "Camarón + Ceviche", secondary: "" }] },
      { id: "s5", name: "PRINCIPALES", items: [{ id: "i5", main: "Wagyu + Tuétano", secondary: "" }] },
      { id: "s6", name: "MUNDO DULCE por MAO MONTIEL", items: [{ id: "i6", main: "Cítricos Oxkutzcab", secondary: "" }] },
    ],
    paper: {
      widthMm: 140,
      heightMm: 216,
      marginTopMm: 15,
      marginBottomMm: 15,
      marginLeftMm: 10,
      marginRightMm: 10,
      offsetXmm: 0,
      offsetYmm: 0,
      titlePt: 18,
      sectionPt: 11,
      itemPt: 10,
      lineHeight: 1.25,
      duplicateStrips: false,
    },
  };

  const validatedLegacy = validatePublisherDocument(legacyRaw);
  assert.equal(validatedLegacy.paper.columns, 1);
  assert.equal(validatedLegacy.sections[0].subtitle, "");

  const hydratedYaxkin = hydrateTemplatePublisherDocument(
    "Menú Degustación Yaxk'in 2026 (Español)",
    legacyRaw
  );
  assert.equal(hydratedYaxkin.paper.columns, 2);
  assert.deepEqual(
    hydratedYaxkin.sections.map((s) => ({ name: s.name, subtitle: s.subtitle, col: s.column })),
    [
      { name: "BIENVENIDA", subtitle: "", col: 1 },
      { name: "BOTANAS", subtitle: "", col: 1 },
      { name: "ENTRANTES", subtitle: "", col: 1 },
      { name: "EL MAR", subtitle: "", col: 2 },
      { name: "PRINCIPALES", subtitle: "", col: 2 },
      { name: "MUNDO DULCE", subtitle: "por MAO MONTIEL", col: 2 },
    ]
  );

  const print2Col = buildPublisherPrintHtml(hydratedYaxkin);
  assert.match(print2Col, /class="columns-grid"/);
  assert.match(print2Col, /por MAO MONTIEL/);
  assert.doesNotMatch(print2Col, /alert\(/);

  // 2. Conversor geométrico PDF -> Publisher: Página 1 (2 columnas Yaxk'in), Página 2 (tiras gemelas espejo Saasil), Página 3 (1 columna Mexicano)
  const imported = convertPdfGeometryToPublisherPages([
    {
      pageNumber: 1,
      widthPt: 396.85, // 140mm
      heightPt: 612.28, // 216mm
      tokens: [
        { str: "YAXK'IN 2026", x: 150, y: 560, width: 100, fontSizePt: 16 },
        // Columna izquierda
        { str: "BIENVENIDA", x: 40, y: 500, width: 80, fontSizePt: 11 },
        { str: "Mezcal Express", x: 40, y: 482, width: 90, fontSizePt: 9 },
        { str: "BOTANAS", x: 40, y: 450, width: 70, fontSizePt: 11 },
        { str: "Guacamaya", x: 40, y: 432, width: 70, fontSizePt: 9 },
        // Columna derecha
        { str: "EL MAR", x: 235, y: 500, width: 60, fontSizePt: 11 },
        { str: "Camarón + Ceviche", x: 235, y: 482, width: 100, fontSizePt: 9 },
        { str: "MUNDO DULCE por MAO MONTIEL", x: 235, y: 450, width: 130, fontSizePt: 11 },
        { str: "Marquesita + Trufa", x: 235, y: 432, width: 100, fontSizePt: 9 },
      ],
    },
    {
      pageNumber: 2,
      widthPt: 612, // 215.9mm -> Carta 216mm
      heightPt: 792, // 279.4mm -> Carta 279mm
      tokens: [
        // Mitad izquierda (Saasil)
        { str: "MARIDAJE SAASIL", x: 60, y: 720, width: 120, fontSizePt: 14 },
        { str: "Champagne Brut", x: 60, y: 670, width: 100, fontSizePt: 10 },
        { str: "Reims, Francia", x: 60, y: 656, width: 90, fontSizePt: 8 },
        { str: "Albariño Rías Baixas", x: 60, y: 620, width: 110, fontSizePt: 10 },
        { str: "Galicia, España", x: 60, y: 606, width: 90, fontSizePt: 8 },
        // Mitad derecha espejo idéntica para guillotina
        { str: "MARIDAJE SAASIL", x: 366, y: 720, width: 120, fontSizePt: 14 },
        { str: "Champagne Brut", x: 366, y: 670, width: 100, fontSizePt: 10 },
        { str: "Reims, Francia", x: 366, y: 656, width: 90, fontSizePt: 8 },
        { str: "Albariño Rías Baixas", x: 366, y: 620, width: 110, fontSizePt: 10 },
        { str: "Galicia, España", x: 366, y: 606, width: 90, fontSizePt: 8 },
      ],
    },
    {
      pageNumber: 3,
      widthPt: 297.64, // 105mm
      heightPt: 612.28, // 216mm
      tokens: [
        { str: "MARIDAJE MEXICANO", x: 80, y: 560, width: 135, fontSizePt: 15 },
        { str: "Casa Madero Chenin Blanc", x: 75, y: 500, width: 145, fontSizePt: 10 },
        { str: "Valle de Parras, Coahuila", x: 80, y: 486, width: 135, fontSizePt: 8 },
      ],
    },
  ]);

  assert.equal(imported.length, 3);
  assert.equal(imported[0].layoutKind, "two-columns");
  assert.equal(imported[0].document.paper.columns, 2);
  assert.equal(imported[0].document.sections.filter((s) => s.column === 1).length, 2);
  assert.equal(imported[0].document.sections.filter((s) => s.column === 2).length, 2);

  assert.equal(imported[1].layoutKind, "twin-strips");
  assert.equal(imported[1].document.paper.duplicateStrips, true);
  // Extraído una sola vez (2 vinos, no 4 duplicados)
  const saasilItems = imported[1].document.sections.flatMap((s) => s.items);
  assert.equal(saasilItems.length, 2);
  assert.equal(saasilItems[0].main, "Champagne Brut");
  assert.equal(saasilItems[0].secondary, "Reims, Francia");

  assert.equal(imported[2].layoutKind, "single-column");
  assert.equal(imported[2].document.paper.columns, 1);
  assert.equal(imported[2].document.paper.duplicateStrips, false);

  // 3. Página 9 con solo sellos / logotipos vectoriales ("50 BEST", "Five Diamond", o 0 texto) se omite limpiamente sin romper la carga
  const withSealsPage = convertPdfGeometryWithSummary([
    {
      pageNumber: 1,
      widthPt: 297.64,
      heightPt: 612.28,
      tokens: [
        { str: "MARIDAJE MEXICANO", x: 80, y: 560, width: 135, fontSizePt: 15 },
        { str: "Casa Madero Chenin Blanc", x: 75, y: 500, width: 145, fontSizePt: 10 },
      ],
    },
    {
      pageNumber: 9,
      widthPt: 612,
      heightPt: 792,
      tokens: [
        { str: "50 BEST", x: 120, y: 400, width: 50, fontSizePt: 10 },
        { str: "FIVE DIAMOND", x: 300, y: 400, width: 80, fontSizePt: 10 },
        { str: "AAA", x: 320, y: 380, width: 30, fontSizePt: 9 },
      ],
    },
  ]);
  assert.equal(withSealsPage.pages.length, 1);
  assert.deepEqual(withSealsPage.skippedGraphicPages, [9]);
});

const {
  buildExactImportedPdfPage,
  buildExactTextBoxesFromSpans,
  mapPdfFontToPublisherFont,
} = await import("../src/lib/pdfExactExtractor.ts");

const PX = 25.4 / 72;
function span(str, xPt, yPt, sizePt, font = "ABCDEF+CormorantGaramond-Regular", widthPt) {
  return {
    str,
    xMm: xPt * PX,
    baselineYMm: yPt * PX,
    topYMm: (yPt - sizePt * 0.8) * PX,
    widthMm: (widthPt ?? str.length * sizePt * 0.5) * PX,
    fontSizePt: sizePt,
    rawFontName: font,
    ascentRatio: 0.8,
    color: "#000000",
    charSpacingPt: 0,
  };
}

test("exact_pdf: mapea fuentes PostScript a Google Fonts editoriales", () => {
  assert.match(mapPdfFontToPublisherFont("ABCDEF+Cinzel-Bold").fontFamily, /Cinzel/);
  assert.equal(mapPdfFontToPublisherFont("ABCDEF+Cinzel-Bold").fontWeight, "700");
  assert.equal(mapPdfFontToPublisherFont("Garamond-Italic").fontStyle, "italic");
  assert.match(mapPdfFontToPublisherFont("Montserrat-Light").fontFamily, /Montserrat/);
  assert.equal(mapPdfFontToPublisherFont("Montserrat-Light").fontWeight, "300");
  assert.match(mapPdfFontToPublisherFont("Helvetica").fontFamily, /Lato/);
});

test("exact_pdf: colapsa encabezados espaciados y no fusiona columnas", () => {
  const letters = "BIENVENIDA".split("").map((ch, i) => span(ch, 100 + i * 12, 80, 10, "Cinzel", 7));
  const boxes = buildExactTextBoxesFromSpans(
    [...letters, span("EL MAR", 500, 80, 10, "Cinzel")],
    279.4,
    215.9
  );
  const texts = boxes.map((b) => b.text);
  assert.ok(texts.includes("BIENVENIDA"));
  assert.ok(texts.includes("EL MAR"));
  const heading = boxes.find((b) => b.text === "BIENVENIDA");
  assert.ok(heading.letterSpacingEm > 0);
});

test("exact_pdf: fusiona platillo envuelto pero no encabezados", () => {
  const boxes = buildExactTextBoxesFromSpans(
    [
      span("PRINCIPALES", 120, 100, 11, "Cinzel"),
      span("Mandarina + Espuma +", 110, 130, 10),
      span("Polvo Helado de Foie Gras", 97.5, 142, 10),
      span("Pescado del día", 115, 170, 10),
    ],
    215.9,
    279.4
  );
  const texts = boxes.map((b) => b.text);
  assert.ok(texts.includes("PRINCIPALES"));
  assert.ok(texts.includes("Mandarina + Espuma +\nPolvo Helado de Foie Gras"));
  assert.ok(texts.includes("Pescado del día"));
});

test("exact_pdf: página de solo logotipos se conserva y se imprime en tamaño exacto", () => {
  const bg = "data:image/webp;base64,UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
  const page = buildExactImportedPdfPage({ pageNumber: 9, widthPt: 792, heightPt: 612, spans: [], backgroundDataUrl: bg });
  assert.equal(page.pageNumber, 9);
  assert.equal(page.isGraphicOnly, true);
  assert.match(page.tabLabel, /Pág 9/);
  assert.equal(page.document.mode, "exact_pdf");
  assert.equal(page.document.paper.widthMm, 279.4);
  const html = buildPublisherPrintHtml(page.document);
  assert.match(html, /@page \{ size: 279\.4mm 215\.9mm; margin: 0; \}/);
  assert.match(html, /exact-bg/);
});

test("exact_pdf: valida cajas y rechaza fondos que no son imagen", () => {
  const doc = {
    title: "Yaxk'in",
    sections: [],
    paper: { ...DEFAULT_PAPER, widthMm: 215.9, heightMm: 279.4, marginTopMm: 0, marginBottomMm: 0, marginLeftMm: 0, marginRightMm: 0 },
    mode: "exact_pdf",
    textBoxes: [{ id: "a", xMm: 10, yMm: 10, widthMm: 50, text: "<b>Hola</b>", fontSizePt: 12, fontFamily: "'Cinzel', serif", fontWeight: "700", fontStyle: "normal", letterSpacingEm: 0.1, color: "#111111", align: "center", lineHeight: 1.2 }],
  };
  const valid = validatePublisherDocument(doc);
  assert.equal(valid.textBoxes.length, 1);
  const html = buildPublisherPrintHtml(valid);
  assert.match(html, /&lt;b&gt;Hola&lt;\/b&gt;/);
  assert.throws(() => validatePublisherDocument({ ...doc, backgroundDataUrl: "javascript:alert(1)" }));
  // Documentos flow previos siguen igual (sin modo)
  assert.equal(validatePublisherDocument({ title: "x", sections: [], paper: DEFAULT_PAPER }).mode, undefined);
});
