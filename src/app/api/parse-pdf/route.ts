import path from "node:path";
import { pathToFileURL } from "node:url";
import { NextResponse } from "next/server";
import { hasFullComandasAccess, isActiveRole } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import type { Turno } from "@/types/ops";

export interface ParsedComandaCandidate {
  mesa: string;
  huesped: string;
  pax: number;
  turno: Turno;
  notas: string;
}

function detectTurnoFromText(text: string): Turno {
  const lower = text.toLowerCase();
  if (lower.includes("privado") || lower.includes("evento")) {
    return "evento_privado";
  }
  if (lower.includes("comida") || lower.includes("lunch") || lower.includes("almuerzo")) {
    return "comida";
  }
  return "cena";
}

function parseComandasFromText(
  rawText: string,
  fileName: string
): {
  detectedComandas: ParsedComandaCandidate[];
  suggested: ParsedComandaCandidate;
} {
  const defaultTurno = detectTurnoFromText(rawText);
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const candidates: ParsedComandaCandidate[] = [];

  for (const line of lines) {
    const paxMatch = line.match(
      /(\d{1,2})\s*(?:pax|pers(?:onas)?|guests?|invitados?|p\b)/i
    );
    const mesaMatch = line.match(
      /(?:mesa|table|m-?)\s*[:#-]?\s*([a-zA-Z0-9-]{1,8})/i
    );

    if (paxMatch || mesaMatch) {
      const pax = paxMatch ? Math.max(1, Number(paxMatch[1]) || 2) : 2;
      const mesa = mesaMatch ? mesaMatch[1].toUpperCase() : "PDF";

      const cleanedGuest = line
        .replace(paxMatch?.[0] ?? "", "")
        .replace(mesaMatch?.[0] ?? "", "")
        .replace(/^[\s\-|·:]+|[\s\-|·:]+$/g, "")
        .trim();

      if (cleanedGuest.length >= 2) {
        candidates.push({
          mesa,
          huesped: cleanedGuest.slice(0, 80),
          pax,
          turno: detectTurnoFromText(line) || defaultTurno,
          notas: line.slice(0, 160),
        });
      }
    }
  }

  const totalPaxMatch = rawText.match(
    /(?:total\s*pax|pax\s*total|cubiertos|personas)\s*[:\-]?\s*(\d{1,3})/i
  );
  const fallbackPax =
    candidates.length > 0
      ? candidates.reduce((sum, c) => sum + c.pax, 0)
      : totalPaxMatch
        ? Math.max(1, Number(totalPaxMatch[1]) || 2)
        : 2;

  const firstMeaningfulLine =
    lines.find((l) => l.length >= 3 && !/^\d+$/.test(l)) ??
    fileName.replace(/\.pdf$/i, "");

  const suggested: ParsedComandaCandidate =
    candidates[0] ?? {
      mesa: "PDF",
      huesped: firstMeaningfulLine.slice(0, 80),
      pax: fallbackPax,
      turno: defaultTurno,
      notas: lines.slice(0, 3).join(" · ").slice(0, 200),
    };

  return {
    detectedComandas: candidates.slice(0, 50),
    suggested,
  };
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
      path.join(process.cwd(), "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs")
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
      pageTexts.push(strings.join(" "));
    }

    const rawText = pageTexts.join("\n").trim();
    const { detectedComandas, suggested } = parseComandasFromText(
      rawText,
      fileName
    );

    return NextResponse.json({
      fileName,
      pageCount: pdfDoc.numPages,
      rawTextPreview: rawText.slice(0, 1500),
      detectedComandas,
      suggested,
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
