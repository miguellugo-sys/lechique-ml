import { test } from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { normalizeRequisition } from "../src/lib/warehouseRequisition.ts";
import { readWarehouseExcel } from "../src/lib/warehouseExcel.ts";

const rows = [
  { material_code: "X200042300", item_name: "ACEITE COMESTIBLE PATRONA BIDON 20 LT", unit: "PI", segment: "Abarrotes", requested_qty: "1", unit_price: "$ 1.965,60", line_total: "$ 1.965,60" },
  { material_code: "X2", item_name: "Insumo", unit: "KG", segment: "Lacteos", requested_qty: "2", unit_price: "$ 3.846,25", line_total: "$ 7.692,50" },
  { item_name: "TOTAL DEL GASTO", line_total: "$ 9.658,10" },
];

test("normaliza precios SAP y verifica el total sin guardar la fila resumen", () => {
  const parsed = normalizeRequisition(rows, null);
  assert.equal(parsed.totalValidated, true);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[0].material_code, "X200042300");
  assert.equal(parsed.items[0].unit_price, "1965.60");
  assert.equal(parsed.items[1].unit_price, "3846.25");
  assert.equal(parsed.items[1].segment, "Lacteos");
  assert.throws(() => normalizeRequisition(rows, "999.00"), /totales.*no coinciden/i);
  assert.throws(() => normalizeRequisition([{ ...rows[0], line_total: "10.00" }], null), /cantidad × precio/i);
  assert.throws(() => normalizeRequisition([{ ...rows[0], unit_price: "1.965" }], null), /ambiguo/i);
  assert.throws(() => normalizeRequisition([{ ...rows[0], unit_price: null }, rows[2]], null), /falta cantidad o precio/i);
  assert.equal(normalizeRequisition([{ item_name: "Manuscrito" }], null).totalValidated, false);
  assert.equal(normalizeRequisition([{ item_name: "Decimal Excel", requested_qty: 1, unit_price: 0.1 + 0.2, line_total: 0.3 }], null).items[0].unit_price, "0.3");
});

function workbook(total = "1965.6") {
  const files = {
    "[Content_Types].xml": `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>`,
    "_rels/.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="SAP" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
      <row r="1">${["Material", "Texto breve de material", "UM", "Precio", "Segmentos", "Columna1", "Total"].map((x, i) => `<c r="${"ABCDEFG"[i]}1" t="inlineStr"><is><t>${x}</t></is></c>`).join("")}</row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>X200042300</t></is></c><c r="B2" t="inlineStr"><is><t>Aceite</t></is></c><c r="C2" t="inlineStr"><is><t>PI</t></is></c><c r="D2"><v>1965.6</v></c><c r="E2" t="inlineStr"><is><t>Abarrotes</t></is></c><c r="F2"><v>1</v></c><c r="G2"><v>1965.6</v></c></row>
      <row r="3"><c r="B3" t="inlineStr"><is><t>TOTAL DEL GASTO</t></is></c><c r="G3"><v>${total}</v></c></row>
      </sheetData></worksheet>`,
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, strToU8(value)]))));
}

test("lee un archivo XLSX real y valida su total", async () => {
  const parsed = normalizeRequisition(await readWarehouseExcel(workbook()), null);
  assert.equal(parsed.totalValidated, true);
  assert.equal(parsed.items[0].product_name, "Aceite");
  assert.equal(parsed.items[0].unit_price, "1965.6");
  assert.equal(parsed.items[0].material_code, "X200042300");
  assert.throws(() => normalizeRequisition([...parsed.items.map((item) => ({
    item_name: item.product_name, requested_qty: item.requested_qty, unit_price: item.unit_price, line_total: item.line_total,
  })), { item_name: "TOTAL DEL GASTO", line_total: "1.00" }], null), /TOTAL DEL GASTO/);
  await assert.rejects(async () => normalizeRequisition(await readWarehouseExcel(workbook("10")), null), /TOTAL DEL GASTO/);
});

test("rechaza archivos comprimidos que exceden el límite descomprimido", async () => {
  const zip = Buffer.from(zipSync({ "grande.xml": strToU8("x".repeat(21 * 1024 * 1024)) }));
  await assert.rejects(() => readWarehouseExcel(zip), /descomprimido excede 20 MB/);
});
