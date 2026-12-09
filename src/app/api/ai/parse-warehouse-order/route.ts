import { Type } from "@google/genai";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { formatGeminiErrorMessage, GeminiClientError, generateWithFallback } from "@/lib/geminiClient";
import { readWarehouseExcel } from "@/lib/warehouseExcel";
import { normalizeRequisition, type RequisitionRow } from "@/lib/warehouseRequisition";

export const maxDuration = 60;

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase no está configurado." }, { status: 500 });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  const { data: canEdit, error: accessError } = await supabase.rpc("has_module_access", { p_module: "pedidos", p_required: "edit" });
  if (accessError) return NextResponse.json({ error: accessError.message }, { status: 500 });
  if (!canEdit) {
    return NextResponse.json({ error: "Sin permiso para cargar pedidos." }, { status: 403 });
  }

  try {
    const form = await request.formData();
    const image = form.get("image");
    const loadedDate = form.get("loaded_date");
    const deliveryDate = form.get("delivery_date");
    const coverageDays = form.get("coverage_days") ?? "2";
    const isExcel = image instanceof File && /\.xlsx$/i.test(image.name)
      && ["", "application/octet-stream", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"].includes(image.type);
    if (!(image instanceof File) || (!isExcel && !["image/jpeg", "image/png", "image/webp"].includes(image.type))
      || image.size === 0 || image.size > 3 * 1024 * 1024) {
      return NextResponse.json({ error: "Selecciona una imagen JPEG, PNG o WebP o un Excel .xlsx de hasta 3 MB." }, { status: 400 });
    }
    const validDate = (value: FormDataEntryValue | null): value is string =>
      typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
      && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
    if (!validDate(loadedDate) || !validDate(deliveryDate)) {
      return NextResponse.json({ error: "Indica fechas válidas de carga y surtido." }, { status: 400 });
    }
    if (typeof coverageDays !== "string" || !/^[1-9]\d*$/.test(coverageDays)
      || !Number.isSafeInteger(Number(coverageDays)) || Number(coverageDays) > 2147483647) {
      return NextResponse.json({ error: "Indica un número entero de días de cobertura mayor que cero." }, { status: 400 });
    }
    const bytes = Buffer.from(await image.arrayBuffer());
    let parsedOrder;
    if (isExcel) {
      parsedOrder = normalizeRequisition(await readWarehouseExcel(bytes), null);
    } else {
      const response = await generateWithFallback({
      contents: [
        { inlineData: { mimeType: image.type, data: bytes.toString("base64") } },
        `Lee la requisición de almacén. En una tabla SAP extrae cada fila: material_code de Material, item_name de Texto breve de material,
unit de UM, unit_price de Precio, segment de Segmentos, requested_qty de Columna1 o Cantidad y line_total de Total.
Copia los números exactamente como aparecen, incluidos separadores y símbolo de moneda; no conviertas ni inventes valores.
La fila TOTAL DEL GASTO no es un insumo: coloca su importe en document_total. Si no es legible, omítelo.
Para una requisición no SAP también extrae los insumos legibles; omite valores ausentes. Devuelve solo JSON.`,
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  material_code: { type: Type.STRING },
                  item_name: { type: Type.STRING },
                  unit: { type: Type.STRING },
                  unit_price: { type: Type.STRING },
                  segment: { type: Type.STRING },
                  requested_qty: { type: Type.STRING },
                  line_total: { type: Type.STRING },
                },
                required: ["item_name"],
              },
            },
            document_total: { type: Type.STRING },
          },
          required: ["items"],
        },
      },
    });
      if (!response.text) throw new Error("Gemini no devolvió resultados.");
      const parsed: unknown = JSON.parse(response.text);
      if (!parsed || typeof parsed !== "object" || !("items" in parsed) || !Array.isArray(parsed.items)) {
        throw new Error("No se pudieron identificar ingredientes en la imagen.");
      }
      const rawRows: unknown[] = parsed.items;
      const rows = rawRows.map((entry): RequisitionRow => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("Gemini devolvió una fila inválida.");
        return entry as RequisitionRow;
      });
      parsedOrder = normalizeRequisition(rows, "document_total" in parsed ? parsed.document_total : null);
    }

    const schema = await supabase.from("warehouse_order_items").select("material_code,segment").limit(1);
    if (schema.error) throw new Error(schema.error.code === "42703" || schema.error.code === "PGRST204"
      ? "Falta aplicar supabase/pedidos-sap-cierre.sql." : schema.error.message);
    const extension = isExcel ? "xlsx" : image.type === "image/png" ? "png" : image.type === "image/webp" ? "webp" : "jpg";
    const contentType = isExcel ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : image.type;
    const path = `${user.id}/${crypto.randomUUID()}.${extension}`;
    const upload = await supabase.storage.from("warehouse-orders").upload(path, bytes, { contentType });
    if (upload.error) throw new Error(`No se pudo subir la foto: ${upload.error.message}`);
    const created = await supabase.rpc("create_warehouse_order_v3", {
      p_loaded: loadedDate, p_delivery: deliveryDate, p_photo_path: path, p_items: parsedOrder.items, p_coverage_days: Number(coverageDays),
    });
    if (created.error) {
      const cleanup = await supabase.storage.from("warehouse-orders").remove([path]);
      const message = created.error.code === "PGRST202" || created.error.code === "42883" || created.error.code === "42703"
        ? "Falta aplicar supabase/pedidos-sap-cierre.sql." : created.error.message;
      throw new Error(`No se pudo crear el pedido: ${message}${cleanup.error ? `; no se pudo retirar la foto: ${cleanup.error.message}` : ""}`);
    }
    return NextResponse.json({ order_id: created.data, items: parsedOrder.items, total_validated: parsedOrder.totalValidated });
  } catch (error) {
    console.error("Error en parse-warehouse-order:", error);
    const status = error instanceof GeminiClientError ? error.status : 500;
    return NextResponse.json({
      error: error instanceof GeminiClientError ? formatGeminiErrorMessage(error)
        : error instanceof Error ? error.message : "No se pudo procesar el pedido.",
    }, { status });
  }
}
