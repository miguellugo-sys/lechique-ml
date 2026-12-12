import {
  convertPdfGeometryWithSummary,
  type PdfConversionResult,
  type RawPdfPageGeometry,
  type RawPdfTextToken,
} from "@/lib/pdfMenuExtractor";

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
