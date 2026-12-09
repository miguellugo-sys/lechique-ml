import { createClient } from "@/lib/supabase/server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  if (!supabase) return new Response("Supabase no está configurado.", { status: 500 });
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return new Response("Sesión requerida.", { status: 401 });
  const { id } = await params;
  const order = await supabase.from("warehouse_orders").select("photo_path").eq("id", id).maybeSingle();
  if (order.error) return new Response("No se pudo consultar la foto.", { status: 500 });
  if (!order.data) return new Response("Foto no disponible.", { status: 404 });
  const photo = await supabase.storage.from("warehouse-orders").download(order.data.photo_path);
  if (photo.error) return new Response("No se pudo cargar la foto.", { status: 404 });
  const headers: Record<string, string> = { "Content-Type": photo.data.type || "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (order.data.photo_path.endsWith(".xlsx")) headers["Content-Disposition"] = 'attachment; filename="requisicion.xlsx"';
  return new Response(photo.data, { headers });
}
