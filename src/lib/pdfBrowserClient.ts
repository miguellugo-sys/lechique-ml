import {
  convertPdfGeometryWithSummary,
  type PdfConversionResult,
  type RawPdfPageGeometry,
  type RawPdfTextToken,
} from "@/lib/pdfMenuExtractor";
import {
  PT_TO_MM,
  buildExactImportedPdfPage,
  type RawExactPdfSpan,
} from "@/lib/pdfExactExtractor";

async function loadPdfJs() {
  const globalAny = globalThis as Record<string, unknown>;
  if (!globalAny.pdfjsWorker) {
    globalAny.pdfjsWorker = await import("pdfjs-dist/build/pdf.worker.mjs");
  }
  return import("pdfjs-dist");
}

function normalizeHexColor(value: unknown): string {
  if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) {
    return value.toLowerCase();
  }
  return "#000000";
}

/**
 * Réplica Exacta 1:1: procesa TODAS las páginas (incluidas las de solo logotipos),
 * renderiza un fondo vectorial SIN glifos de texto y extrae cada texto con su posición
 * exacta en mm, tamaño, tipografía, color y tracking.
 */
export async function extractExactPdfPagesInBrowser(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<PdfConversionResult> {
  const pdfBytes = new Uint8Array(await file.arrayBuffer());
  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({ data: pdfBytes, useSystemFonts: true });
  const pdfDoc = await loadingTask.promise;
  const pages: PdfConversionResult["pages"] = [];

  const TEXT_OPS = new Set<number>([
    pdfjs.OPS.showText,
    pdfjs.OPS.showSpacedText,
    pdfjs.OPS.nextLineShowText,
    pdfjs.OPS.nextLineSetSpacingShowText,
  ]);

  try {
    for (let p = 1; p <= pdfDoc.numPages; p += 1) {
      onProgress?.(p, pdfDoc.numPages);
      const page = await pdfDoc.getPage(p);
      const viewport1x = page.getViewport({ scale: 1 });

      // 1) Colores de relleno y tracking por fuente desde la lista de operadores
      const fontColor = new Map<string, string>();
      const fontCharSpacing = new Map<string, number>();
      try {
        const opList = await page.getOperatorList();
        let currentFont = "";
        let currentColor = "#000000";
        let currentCharSpacing = 0;
        for (let i = 0; i < opList.fnArray.length; i += 1) {
          const fn = opList.fnArray[i];
          const args = opList.argsArray[i] as unknown[] | null;
          if (fn === pdfjs.OPS.setFont && args) currentFont = String(args[0] ?? "");
          else if (fn === pdfjs.OPS.setFillRGBColor && args) currentColor = normalizeHexColor(args[0]);
          else if (fn === pdfjs.OPS.setFillGray && args) currentColor = normalizeHexColor(args[0]);
          else if (fn === pdfjs.OPS.setCharSpacing && args) currentCharSpacing = Number(args[0]) || 0;
          else if (TEXT_OPS.has(fn) && currentFont) {
            if (!fontColor.has(currentFont)) fontColor.set(currentFont, currentColor);
            if (!fontCharSpacing.has(currentFont)) fontCharSpacing.set(currentFont, currentCharSpacing);
          }
        }
      } catch {
        // Sin lista de operadores: se usa negro y tracking 0
      }

      // 2) Fondo vectorial limpio sin texto
      let backgroundDataUrl = "";
      const maxSide = Math.max(viewport1x.width, viewport1x.height);
      let renderScale = Math.min(2.85, 2800 / maxSide);
      for (let attempt = 0; attempt < 3 && !backgroundDataUrl; attempt += 1) {
        const viewport = page.getViewport({ scale: renderScale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) break;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillText = () => {};
        ctx.strokeText = () => {};
        try {
          await page.render({
            canvas: null,
            canvasContext: ctx,
            viewport,
            background: "#ffffff",
            operationsFilter: (index, operatorList) =>
              !TEXT_OPS.has(operatorList.fnArray[index]),
          }).promise;
          let dataUrl = canvas.toDataURL("image/webp", 0.88);
          if (!dataUrl.startsWith("data:image/webp")) dataUrl = canvas.toDataURL("image/png");
          if (dataUrl.length > 3_500_000) renderScale *= 0.75;
          else backgroundDataUrl = dataUrl;
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
      }

      // 3) Textos con coordenadas exactas (top-down en el viewport)
      const content = await page.getTextContent({ includeMarkedContent: false });
      const [va, vb, vc, vd, ve, vf] = viewport1x.transform;
      const spans: RawExactPdfSpan[] = [];
      for (const raw of content.items) {
        if (!("str" in raw)) continue;
        const str = String(raw.str ?? "");
        if (!str.trim()) continue;
        const tr = Array.isArray(raw.transform) ? raw.transform : [10, 0, 0, 10, 0, 0];
        const tx = Number(tr[4]) || 0;
        const ty = Number(tr[5]) || 0;
        const vxPt = va * tx + vc * ty + ve;
        const vyPt = vb * tx + vd * ty + vf;
        const fontSizePt =
          Math.hypot(Number(tr[2]) || 0, Number(tr[3]) || 0) ||
          Math.hypot(Number(tr[0]) || 0, Number(tr[1]) || 0) ||
          (raw.height > 0 ? raw.height : 10);
        const fontName = typeof raw.fontName === "string" ? raw.fontName : "";
        const style = content.styles[fontName];
        let psName = "";
        try {
          if (fontName && page.commonObjs.has(fontName)) {
            const fontObj = page.commonObjs.get(fontName) as { name?: string } | null;
            psName = fontObj?.name ?? "";
          }
        } catch {
          psName = "";
        }
        const ascentRatio =
          style && typeof style.ascent === "number" && style.ascent > 0 ? style.ascent : 0.8;
        const widthPt = raw.width > 0 ? raw.width : str.length * fontSizePt * 0.48;
        spans.push({
          str,
          xMm: vxPt * PT_TO_MM,
          baselineYMm: vyPt * PT_TO_MM,
          topYMm: (vyPt - fontSizePt * ascentRatio) * PT_TO_MM,
          widthMm: widthPt * PT_TO_MM,
          fontSizePt,
          rawFontName: `${psName} ${style?.fontFamily ?? ""}`.trim(),
          ascentRatio,
          color: fontColor.get(fontName) ?? "#000000",
          charSpacingPt: fontCharSpacing.get(fontName) ?? 0,
        });
      }

      pages.push(
        buildExactImportedPdfPage({
          pageNumber: p,
          widthPt: viewport1x.width,
          heightPt: viewport1x.height,
          spans,
          backgroundDataUrl,
        })
      );
      page.cleanup();
    }
  } finally {
    await loadingTask.destroy().catch(() => {});
  }

  return { pages, skippedGraphicPages: [] };
}

/**
 * Extrae la geometría física (mm/pt, coordenadas X/Y normalizadas al artboard y tamaños de fuente)
 * directamente en el navegador usando `pdfjs-dist` sin subir el binario del PDF a Vercel Serverless (0 errores 413).
 */
export async function extractPdfMenuPagesInBrowser(
  file: File,
  onProgress?: (current: number, total: number) => void
): Promise<PdfConversionResult> {
  const arrayBuffer = await file.arrayBuffer();
  const pdfBytes = new Uint8Array(arrayBuffer);

  // Registrar el worker de pdfjs-dist en memoria del hilo/bundle local para evitar CDNs externos bloqueados o rutas 404
  const globalAny = globalThis as Record<string, unknown>;
  if (!globalAny.pdfjsWorker) {
    const workerModule = await import("pdfjs-dist/build/pdf.worker.mjs");
    globalAny.pdfjsWorker = workerModule;
  }

  const pdfjs = await import("pdfjs-dist");
  const loadingTask = pdfjs.getDocument({
    data: pdfBytes,
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  const rawPages: RawPdfPageGeometry[] = [];

  try {
    for (let p = 1; p <= pdfDoc.numPages; p += 1) {
      onProgress?.(p, pdfDoc.numPages);
      const page = await pdfDoc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const [va, vb, vc, vd, ve, vf] = viewport.transform;
      const content = await page.getTextContent();

      const tokens: RawPdfTextToken[] = [];
      for (const raw of content.items) {
        if (!("str" in raw)) continue;
        const str = String(raw.str ?? "").trim();
        if (!str) continue;

        const tr = Array.isArray(raw.transform)
          ? raw.transform
          : [10, 0, 0, 10, 0, 0];

        const tx = Number(tr[4]) || 0;
        const ty = Number(tr[5]) || 0;

        // Proyectar coordenadas de usuario del PDF al viewport normalizado [0..widthPt, 0..heightPt]
        // (indispensable en PDFs multi-mesa de trabajo exportados desde Illustrator / InDesign)
        const vx = va * tx + vc * ty + ve;
        const vy = vb * tx + vd * ty + vf;
        const normalizedX = vx;
        const normalizedY = viewport.height - vy;

        const fontSizePt =
          Math.hypot(Number(tr[0]) || 0, Number(tr[1]) || 0) ||
          Math.abs(Number(tr[3]) || 0) ||
          (typeof raw.height === "number" && raw.height > 0 ? raw.height : 10);

        const rawWidth =
          typeof raw.width === "number" && raw.width > 0
            ? raw.width
            : Math.max(4, str.length * fontSizePt * 0.48);

        tokens.push({
          str,
          x: normalizedX,
          y: normalizedY,
          width: rawWidth,
          fontSizePt,
          fontName: typeof raw.fontName === "string" ? raw.fontName : "",
        });
      }

      rawPages.push({
        pageNumber: p,
        widthPt: viewport.width,
        heightPt: viewport.height,
        tokens,
      });
    }
  } finally {
    await loadingTask.destroy().catch(() => {});
  }

  return convertPdfGeometryWithSummary(rawPages);
}
