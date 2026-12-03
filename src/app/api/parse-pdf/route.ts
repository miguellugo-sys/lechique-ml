import path from "node:path";
import { pathToFileURL } from "node:url";
import { NextResponse } from "next/server";
import {
  parseOpenTableText,
  type ParsedComanda,
  type ParserAllergyTemplate,
  type ParserMenuItem,
} from "@/lib/opentable-parser";
import { hasFullComandasAccess, isActiveRole } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import type { AllergyTemplate, MenuItem, Turno } from "@/types/ops";

function detectTurnoFromText(text: string): Turno {
  const lower = text.toLowerCase();
  if (lower.includes("privado") || lower.includes("evento")) {
    return "evento_privado";
  }
  if (
    lower.includes("comida") ||
    lower.includes("lunch") ||
    lower.includes("almuerzo")
  ) {
    return "comida";
  }
  return "cena";
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    if (!supabase) {
      return NextResponse.json(
        { error: "Supabase no está configurado en el servidor." },
        { status: 500 }
      );
    }

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "No autenticado." }, { status: 401 });
    }

    const { data: profileRow, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (
      profileError ||
      !profileRow?.role ||
      !isActiveRole(profileRow.role) ||
      !hasFullComandasAccess(profileRow.role)
    ) {
      return NextResponse.json(
        { error: "Permisos insuficientes para procesar PDFs." },
        { status: 403 }
      );
    }

    let fileBytes: Uint8Array | null = null;
    let fileName = "documento.pdf";

    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!(file instanceof File)) {
        return NextResponse.json(
          { error: "No se recibió archivo PDF en formData ('file')." },
          { status: 400 }
        );
      }
      fileName = file.name || fileName;
      fileBytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const body = (await request.json()) as {
        pdf_path?: string;
        pdf_nombre?: string;
      };
      if (!body.pdf_path) {
        return NextResponse.json(
          { error: "Se requiere 'file' o 'pdf_path'." },
          { status: 400 }
        );
      }
      fileName = body.pdf_nombre || path.basename(body.pdf_path);
      const { data: downloaded, error: downloadError } = await supabase.storage
        .from("comandas-pdfs")
        .download(body.pdf_path);

      if (downloadError || !downloaded) {
        return NextResponse.json(
          {
            error:
              downloadError?.message ??
              "No se pudo descargar el PDF desde comandas-pdfs.",
          },
          { status: 400 }
        );
      }
      fileBytes = new Uint8Array(await downloaded.arrayBuffer());
    }

    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
      path.join(
        process.cwd(),
        "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"
      )
    ).href;

    const loadingTask = pdfjs.getDocument({
      data: fileBytes,
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;

    const pageTexts: string[] = [];
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
      const page = await pdfDoc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const strings = textContent.items
        .map((item) => ("str" in item ? item.str : ""))
        .filter(Boolean);
      pageTexts.push(strings.join("\n"));
    }

    const rawText = pageTexts.join("\n").trim();

    // Cargar menu_items y allergy_templates para cruzar alergias automáticamente
    const [menuRes, allergyRes] = await Promise.all([
      supabase
        .from("menu_items")
        .select("*")
        .order("orden", { ascending: true }),
      supabase.from("allergy_templates").select("*"),
    ]);

    const parserMenu: ParserMenuItem[] = (
      (menuRes.data as MenuItem[]) ?? []
    ).map((m) => ({
      id: m.id,
      sort_order: Number(m.orden) || 1,
      section: m.seccion,
      dish_name: m.platillo,
      active: m.activo,
    }));

    const parserAllergies: ParserAllergyTemplate[] = (
      (allergyRes.data as AllergyTemplate[]) ?? []
    )
      .filter((a) => a.activo)
      .map((a) => ({
        id: a.id,
        keyword: a.keyword,
        replacement_rule: a.sustitucion_sugerida,
      }));

    const parsedComandas: ParsedComanda[] = parseOpenTableText(
      rawText,
      parserAllergies,
      parserMenu
    );

    const turno = detectTurnoFromText(rawText);
    const first = parsedComandas[0];

    return NextResponse.json({
      fileName,
      pageCount: pdfDoc.numPages,
      rawTextPreview: rawText.slice(0, 1500),
      parsedComandas,
      detectedComandas: parsedComandas.map((p) => ({
        folio: p.folio,
        hora: p.reservation_time,
        mesa: p.table_number || "PDF",
        huesped: p.guest_name,
        pax: p.pax,
        turno,
        categoria: p.category,
        allergies: p.allergies,
        notas: p.notes,
        menu_changes: p.menu_changes,
      })),
      suggested: {
        mesa: first?.table_number || "PDF",
        huesped: first?.guest_name || fileName.replace(/\.pdf$/i, ""),
        pax: first?.pax || 2,
        turno,
        notas: first?.notes || rawText.split(/\r?\n/).slice(0, 2).join(" · ").slice(0, 200),
      },
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Error inesperado al leer el PDF.",
      },
      { status: 500 }
    );
  }
}
