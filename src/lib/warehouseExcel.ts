import readXlsxFile from "read-excel-file/node";
import { Readable } from "node:stream";
import { Parse, type Entry } from "unzipper-esm";
import type { RequisitionRow } from "./warehouseRequisition";

const headerKey = (value: unknown) => typeof value === "string"
  ? value.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ")
  : "";

export async function readWarehouseExcel(bytes: Buffer) {
  const zip = Readable.from([bytes]).pipe(Parse({ forceStream: true }));
  let entries = 0;
  let expanded = 0;
  try {
    for await (const value of zip) {
      const entry: Entry = value;
      entries += 1;
      if (entries > 500) throw new Error("El archivo Excel contiene demasiadas entradas.");
      if (entry.vars.flags & 1) throw new Error("No se admiten archivos Excel cifrados.");
      for await (const chunk of entry) {
        expanded += Buffer.byteLength(chunk);
        if (expanded > 20 * 1024 * 1024) throw new Error("El archivo Excel descomprimido excede 20 MB.");
      }
    }
  } finally {
    zip.destroy();
  }
  const sheets = await readXlsxFile(bytes);
  const matches: { data: (string | number | boolean | Date | null)[][]; rowIndex: number; columns: Record<string, number> }[] = [];
  for (const sheet of sheets) {
    if (sheet.data.length > 10000 || sheet.data.some((row) => row.length > 200)) throw new Error("El archivo Excel es demasiado grande.");
    sheet.data.forEach((row, rowIndex) => {
      const headers = row.map(headerKey);
      const columns = {
        material: headers.indexOf("material"),
        name: headers.indexOf("texto breve de material"),
        unit: headers.indexOf("um"),
        price: headers.indexOf("precio"),
        segment: headers.indexOf("segmentos"),
        qty: headers.includes("columna1") ? headers.indexOf("columna1") : headers.indexOf("cantidad"),
        total: headers.indexOf("total"),
      };
      if (Object.values(columns).every((index) => index >= 0)) matches.push({ data: sheet.data, rowIndex, columns });
    });
  }
  if (matches.length !== 1) throw new Error(matches.length
    ? "El archivo contiene varias tablas SAP; carga una requisición por archivo."
    : "No se encontró la tabla SAP con Material, Texto breve de material, UM, Precio, Segmentos, Columna1/Cantidad y Total.");
  const { data, rowIndex, columns } = matches[0];
  const rows: RequisitionRow[] = [];
  for (const row of data.slice(rowIndex + 1)) {
    if (row.some((cell) => /^total\s+del\s+gasto$/i.test(String(cell ?? "").trim()))) {
      rows.push({ item_name: "TOTAL DEL GASTO", line_total: row[columns.total] });
      break;
    }
    const name = row[columns.name];
    if (name == null || String(name).trim() === "") {
      if ([columns.material, columns.qty, columns.price, columns.total].some((column) => row[column] != null && row[column] !== "")) {
        throw new Error("Hay una fila con datos pero sin nombre de insumo en el archivo Excel.");
      }
      continue;
    }
    if (row[columns.qty] == null || row[columns.price] == null || row[columns.total] == null) {
      throw new Error(`Falta cantidad, precio o total para ${String(name)}.`);
    }
    if (typeof row[columns.material] === "number") {
      throw new Error(`El material de ${String(name)} debe estar como texto para conservar ceros iniciales.`);
    }
    rows.push({
      material_code: row[columns.material], item_name: name, unit: row[columns.unit],
      unit_price: row[columns.price], segment: row[columns.segment],
      requested_qty: row[columns.qty], line_total: row[columns.total],
    });
  }
  return rows;
}
