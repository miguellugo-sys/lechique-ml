import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  convertPdfGeometryWithSummary,
  type RawPdfPageGeometry,
} from "@/lib/pdfMenuExtractor";

const ALLOWED_ROLES = new Set([
  "admin",
  "hostess",
  "gerente_capitan",
  "sous_chef",
]);

/**
 * Endpoint opcional ligero (< 20 KB JSON de coordenadas ya extraídas en el navegador;
 * nunca recibe binarios PDF pesados para evitar errores 413 en Vercel Serverless).
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase no está configurado." },
      { status: 500 }
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  }

  const { data: profileRow, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profileError || !profileRow?.role || !ALLOWED_ROLES.has(profileRow.role)) {
    return NextResponse.json(
      { error: "Tu rol no tiene acceso a Papelería & Menús." },
      { status: 403 }
    );
  }

  try {
    const body = (await request.json()) as {
      fileName?: string;
      rawPages?: RawPdfPageGeometry[];
    };

    if (!Array.isArray(body?.rawPages) || body.rawPages.length === 0) {
      return NextResponse.json(
        { error: "No se recibieron páginas de texto para estructurar." },
        { status: 400 }
      );
    }

    const summary = convertPdfGeometryWithSummary(body.rawPages);
    return NextResponse.json({
      fileName: body.fileName ?? "Menu.pdf",
      pageCount: summary.pages.length,
      pages: summary.pages,
      skippedGraphicPages: summary.skippedGraphicPages,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "No se pudo estructurar el contenido del PDF.",
      },
      { status: 500 }
    );
  }
}
