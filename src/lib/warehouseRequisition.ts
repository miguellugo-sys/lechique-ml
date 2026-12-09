export type RequisitionRow = {
  material_code?: unknown;
  item_name?: unknown;
  unit?: unknown;
  unit_price?: unknown;
  segment?: unknown;
  requested_qty?: unknown;
  line_total?: unknown;
};

export type RequisitionItem = {
  material_code: string;
  product_name: string;
  unit: string;
  unit_price: string | null;
  segment: string;
  requested_qty: string | null;
  line_total: string | null;
};

function text(value: unknown, label: string): string {
  if (value == null) return "";
  if (typeof value !== "string" && typeof value !== "number") throw new Error(`${label} inválido.`);
  return String(value).trim();
}

function decimal(value: unknown, label: string, precision: number): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" && typeof value !== "number") throw new Error(`${label} inválido.`);
  let numeric = value;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) throw new Error(`${label} inválido.`);
    const rounded = Number(value.toFixed(precision));
    if (Math.abs(value - rounded) <= Number.EPSILON * Math.max(1, Math.abs(value)) * 8) numeric = rounded;
  }
  let raw = String(numeric).trim().replace(/\s/g, "").replace(/^(?:MXN)?\$/i, "").replace(/^MXN/i, "");
  if (!raw) return null;
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(raw)) raw = raw.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(raw)) raw = raw.replace(/,/g, "");
  else if (/^\d+,\d+$/.test(raw)) {
    if (/^\d{1,3},\d{3}$/.test(raw)) throw new Error(`${label}: separador ambiguo (${raw}).`);
    raw = raw.replace(",", ".");
  } else if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw) && typeof value === "string") {
    throw new Error(`${label}: separador ambiguo (${raw}).`);
  }
  if (!/^\d+(?:\.\d+)?$/.test(raw) || (raw.split(".")[1]?.length ?? 0) > precision) {
    throw new Error(`${label}: número inválido o con demasiados decimales (${raw}).`);
  }
  if (!Number.isSafeInteger(Number(raw.replace(".", "")))) throw new Error(`${label}: importe demasiado grande.`);
  return raw;
}

function cents(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
}

function multipliedCents(quantity: string, price: string): bigint {
  const [whole, fraction = ""] = quantity.split(".");
  const scale = BigInt(10) ** BigInt(fraction.length);
  const product = (BigInt(whole) * scale + BigInt(fraction || "0")) * cents(price);
  return (product * BigInt(2) + scale) / (BigInt(2) * scale);
}

export function normalizeRequisition(rows: RequisitionRow[], documentTotal: unknown): { items: RequisitionItem[]; totalValidated: boolean } {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 501) throw new Error("La requisición no contiene entre 1 y 500 insumos.");
  let total = decimal(documentTotal, "Total del documento", 2);
  const items: RequisitionItem[] = [];
  let sum = BigInt(0);
  let incomplete = false;
  let missingLineTotal = false;
  for (const [index, row] of rows.entries()) {
    if (!row || typeof row !== "object") throw new Error(`Fila ${index + 1} inválida.`);
    const name = text(row.item_name, `Nombre de la fila ${index + 1}`);
    if (/^total\s+del\s+gasto$/i.test(name)) {
      const summary = decimal(row.line_total, "TOTAL DEL GASTO", 2);
      if (!summary) throw new Error("No se pudo leer TOTAL DEL GASTO.");
      if (total && cents(total) !== cents(summary)) throw new Error("Los totales del documento no coinciden.");
      total = summary;
      continue;
    }
    if (!name) throw new Error(`Falta el nombre del insumo en la fila ${index + 1}.`);
    const price = decimal(row.unit_price, `Precio de ${name}`, 2);
    const qty = decimal(row.requested_qty, `Cantidad de ${name}`, 6);
    const sourceTotal = decimal(row.line_total, `Total de ${name}`, 2);
    if (sourceTotal === null) missingLineTotal = true;
    const calculated = price !== null && qty !== null ? multipliedCents(qty, price) : null;
    if (sourceTotal !== null && calculated !== null && cents(sourceTotal) !== calculated) {
      throw new Error(`El total de ${name} no coincide con cantidad × precio.`);
    }
    if (sourceTotal !== null && calculated === null) throw new Error(`Falta cantidad o precio para comprobar el total de ${name}.`);
    if (calculated === null) incomplete = true;
    else sum += calculated;
    items.push({
      material_code: text(row.material_code, "Material"), product_name: name,
      unit: text(row.unit, "Unidad"), segment: text(row.segment, "Segmento"),
      requested_qty: qty, unit_price: price, line_total: sourceTotal,
    });
  }
  if (!items.length || items.length > 500) throw new Error("La requisición no contiene entre 1 y 500 insumos.");
  if (total !== null && (incomplete || missingLineTotal || sum !== cents(total))) {
    throw new Error("TOTAL DEL GASTO no coincide con la suma de las partidas o faltan importes; revisa el documento.");
  }
  return { items, totalValidated: total !== null };
}
