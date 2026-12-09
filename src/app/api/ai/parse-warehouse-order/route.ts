import { Type } from "@google/genai";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { formatGeminiErrorMessage, GeminiClientError, generateWithFallback } from "@/lib/geminiClient";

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
    if (!(image instanceof File) || !["image/jpeg", "image/png", "image/webp"].includes(image.type)
      || image.size === 0 || image.size > 3 * 1024 * 1024) {
      return NextResponse.json({ error: "Selecciona una imagen JPEG, PNG o WebP de hasta 3 MB." }, { status: 400 });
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
    const response = await generateWithFallback({
      contents: [
        { inlineData: { mimeType: image.type, data: bytes.toString("base64") } },
        "Lee esta requisición de almacén manuscrita o impresa. Extrae cada ingrediente solicitado con product_name, requested_qty numérico cuando sea legible y unit. No inventes renglones ni cantidades. Devuelve únicamente JSON.",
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
                  product_name: { type: Type.STRING },
                  requested_qty: { type: Type.NUMBER },
                  unit: { type: Type.STRING },
                },
                required: ["product_name"],
              },
            },
          },
          required: ["items"],
        },
      },
    });
    if (!response.text) throw new Error("Gemini no devolvió resultados.");
    const parsed: unknown = JSON.parse(response.text);
    if (!parsed || typeof parsed !== "object" || !("items" in parsed) || !Array.isArray(parsed.items)
      || parsed.items.length === 0 || parsed.items.length > 500) {
      throw new Error("No se pudieron identificar ingredientes en la imagen.");
    }
    const items = parsed.items.map((entry: unknown) => {
      if (!entry || typeof entry !== "object" || !("product_name" in entry)
        || typeof entry.product_name !== "string" || !entry.product_name.trim()) {
        throw new Error("Gemini devolvió un ingrediente inválido.");
      }
      const item = entry as { product_name: string; requested_qty?: unknown; unit?: unknown };
      if (item.requested_qty != null && (typeof item.requested_qty !== "number"
        || !Number.isFinite(item.requested_qty) || item.requested_qty < 0)) {
        throw new Error(`Cantidad inválida para ${item.product_name}.`);
      }
      if (item.unit != null && typeof item.unit !== "string") throw new Error("Unidad inválida.");
      return {
        product_name: item.product_name.trim(), requested_qty: item.requested_qty ?? null,
        unit: typeof item.unit === "string" ? item.unit.trim() : "",
      };
    });

    const extension = image.type === "image/png" ? "png" : image.type === "image/webp" ? "webp" : "jpg";
    const path = `${user.id}/${crypto.randomUUID()}.${extension}`;
    const upload = await supabase.storage.from("warehouse-orders").upload(path, bytes, { contentType: image.type });
    if (upload.error) throw new Error(`No se pudo subir la foto: ${upload.error.message}`);
    const created = await supabase.rpc("create_warehouse_order_v3", {
      p_loaded: loadedDate, p_delivery: deliveryDate, p_photo_path: path, p_items: items, p_coverage_days: Number(coverageDays),
    });
    if (created.error) {
      const cleanup = await supabase.storage.from("warehouse-orders").remove([path]);
      const message = created.error.code === "PGRST202" || created.error.code === "42883"
        ? "Falta aplicar supabase/pedidos-cobertura-importes.sql." : created.error.message;
      throw new Error(`No se pudo crear el pedido: ${message}${cleanup.error ? `; no se pudo retirar la foto: ${cleanup.error.message}` : ""}`);
    }
    return NextResponse.json({ order_id: created.data, items });
  } catch (error) {
    console.error("Error en parse-warehouse-order:", error);
    const status = error instanceof GeminiClientError ? error.status : 500;
    return NextResponse.json({
      error: error instanceof GeminiClientError ? formatGeminiErrorMessage(error)
        : error instanceof Error ? error.message : "No se pudo procesar el pedido.",
    }, { status });
  }
}
