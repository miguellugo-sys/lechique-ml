import {
  DEFAULT_PAPER,
  validatePublisherDocument,
  type PublisherDocument,
  type PublisherTextBox,
} from "@/lib/menuPublisher";
import type { ImportedPublisherPage } from "@/lib/pdfMenuExtractor";

/**
 * Motor de Réplica Exacta 1:1 (modo `exact_pdf`).
 * Funciones puras (isomórficas Node/navegador) que convierten spans de texto de pdf.js
 * —ya proyectados a milímetros desde la esquina superior izquierda— en cajas de texto
 * editables tipo Publisher/Acrobat en su posición exacta.
 */

export const PT_TO_MM = 25.4 / 72;

export interface RawExactPdfSpan {
  str: string;
  /** X izquierda del span en mm desde el borde izquierdo de la página. */
  xMm: number;
  /** Línea base del span en mm desde el borde superior de la página. */
  baselineYMm: number;
  /** Borde superior aproximado (baseline - ascent) en mm. */
  topYMm: number;
  widthMm: number;
  fontSizePt: number;
  rawFontName: string;
  ascentRatio: number;
  color: string;
  charSpacingPt: number;
}

export interface PublisherFontMatch {
  fontFamily: string;
  fontWeight: string;
  fontStyle: "normal" | "italic";
}

const FONT_CINZEL = "'Cinzel', Georgia, serif";
const FONT_PLAYFAIR = "'Playfair Display', Georgia, serif";
const FONT_CORMORANT = "'Cormorant Garamond', Garamond, Georgia, serif";
const FONT_MONTSERRAT = "'Montserrat', 'Century Gothic', Arial, sans-serif";
const FONT_LATO = "'Lato', 'Helvetica Neue', Arial, sans-serif";

export function mapPdfFontToPublisherFont(rawFontName: string): PublisherFontMatch {
  const clean = String(rawFontName || "")
    .replace(/^[A-Z]{6}\+/, "")
    .replace(/[_-]+/g, " ")
    .trim();
  const lower = clean.toLowerCase();

  let fontWeight = "400";
  if (/(thin|hairline|extralight|ultralight|light)/.test(lower)) fontWeight = "300";
  if (/medium/.test(lower)) fontWeight = "500";
  if (/(semibold|semi bold|demibold|demi)/.test(lower)) fontWeight = "600";
  else if (/(extrabold|ultrabold|black|heavy|bold)/.test(lower)) fontWeight = "700";

  const fontStyle: "normal" | "italic" = /(italic|oblique|\bit\b)/.test(lower)
    ? "italic"
    : "normal";

  let fontFamily = FONT_CORMORANT;
  if (/(cinzel|trajan|optima|copperplate)/.test(lower)) fontFamily = FONT_CINZEL;
  else if (/(playfair|didot|bodoni)/.test(lower)) fontFamily = FONT_PLAYFAIR;
  else if (/(cormorant|garamond|caslon|baskerville|minion|palatino|times|georgia|serif)/.test(lower) && !/sans/.test(lower))
    fontFamily = FONT_CORMORANT;
  else if (/(montserrat|futura|century ?gothic|gotham|avenir|gill|din|proxima|raleway)/.test(lower))
    fontFamily = FONT_MONTSERRAT;
  else if (/(lato|helvetica|arial|calibri|univers|sans|roboto|open ?sans|inter|verdana)/.test(lower))
    fontFamily = FONT_LATO;

  return { fontFamily, fontWeight, fontStyle };
}

interface ExactLine {
  text: string;
  xMm: number;
  rightMm: number;
  baselineYMm: number;
  topYMm: number;
  fontSizePt: number;
  font: PublisherFontMatch;
  color: string;
  letterSpacingEm: number;
}

function round(value: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function isHeadingText(text: string): boolean {
  const letters = text.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, "");
  return letters.length >= 2 && letters === letters.toUpperCase();
}

const CONTINUATION_END_REGEX =
  /(?:[+,&]|\b(?:y|e|de|del|con|en|al|a|la|el|los|las|and|with|of|in|on|the))\s*$/i;

/** Agrupa spans contiguos de la misma línea y la misma columna en líneas visuales. */
function buildLines(spans: RawExactPdfSpan[]): ExactLine[] {
  const valid = spans
    .filter((s) => s.str.length > 0 && Number.isFinite(s.xMm) && Number.isFinite(s.baselineYMm))
    .sort((a, b) =>
      Math.abs(a.baselineYMm - b.baselineYMm) <= 0.53 ? a.xMm - b.xMm : a.baselineYMm - b.baselineYMm
    );

  // Agrupar por renglón (baseline ±0.55mm)
  const rows: RawExactPdfSpan[][] = [];
  for (const span of valid) {
    const row = rows.find(
      (r) => Math.abs(r[0].baselineYMm - span.baselineYMm) <= 0.55
    );
    if (row) row.push(span);
    else rows.push([span]);
  }

  const lines: ExactLine[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.xMm - b.xMm);
    let group: RawExactPdfSpan[] = [];
    const flush = () => {
      const visible = group.filter((s) => s.str.trim().length > 0);
      if (visible.length === 0) {
        group = [];
        return;
      }
      const first = visible[0];
      const last = visible[visible.length - 1];
      const fontSizePt = Math.max(...visible.map((s) => s.fontSizePt));
      const fontSizeMm = fontSizePt * PT_TO_MM;

      // ¿Encabezado espaciado letra por letra? ("B" "I" "E" "N"...)
      const singleChars = visible.length >= 3 && visible.every((s) => s.str.trim().length === 1);
      let text = "";
      let letterSpacingEm = 0;
      if (singleChars) {
        const gaps: number[] = [];
        for (let i = 1; i < visible.length; i += 1) {
          const prev = visible[i - 1];
          gaps.push(visible[i].xMm - (prev.xMm + prev.widthMm));
        }
        const sortedGaps = [...gaps].sort((a, b) => a - b);
        const median = sortedGaps[Math.floor(sortedGaps.length / 2)] ?? 0;
        text = visible[0].str.trim();
        for (let i = 1; i < visible.length; i += 1) {
          // Hueco mucho mayor que la mediana = espacio entre palabras
          if (gaps[i - 1] > Math.max(median * 2.2, median + fontSizeMm * 0.3)) text += " ";
          text += visible[i].str.trim();
        }
        letterSpacingEm = fontSizeMm > 0 ? Math.max(0, Math.min(1.5, median / fontSizeMm)) : 0;
      } else {
        text = group[0].str;
        for (let i = 1; i < group.length; i += 1) {
          const prev = group[i - 1];
          const cur = group[i];
          const gap = cur.xMm - (prev.xMm + prev.widthMm);
          const needsSpace =
            gap > fontSizeMm * 0.14 && !/\s$/.test(text) && !/^\s/.test(cur.str);
          text += (needsSpace ? " " : "") + cur.str;
        }
        text = text.replace(/\s+/g, " ").trim();
        const avgCharSpacing =
          visible.reduce((acc, s) => acc + (s.charSpacingPt || 0), 0) / visible.length;
        if (avgCharSpacing && fontSizePt > 0) {
          letterSpacingEm = Math.max(-0.25, Math.min(1.5, avgCharSpacing / fontSizePt));
        }
      }

      const dominant = visible.reduce((a, b) => (b.str.length > a.str.length ? b : a));
      lines.push({
        text,
        xMm: first.xMm,
        rightMm: last.xMm + last.widthMm,
        baselineYMm: Math.max(...visible.map((s) => s.baselineYMm)),
        topYMm: Math.min(...visible.map((s) => s.topYMm)),
        fontSizePt,
        font: mapPdfFontToPublisherFont(dominant.rawFontName),
        color: dominant.color || "#000000",
        letterSpacingEm: round(letterSpacingEm, 3),
      });
      group = [];
    };

    for (const span of row) {
      if (group.length === 0) {
        group.push(span);
        continue;
      }
      const prev = group[group.length - 1];
      const fontSizeMm = Math.max(prev.fontSizePt, span.fontSizePt) * PT_TO_MM;
      const gap = span.xMm - (prev.xMm + prev.widthMm);
      const compatibleSize = Math.abs(prev.fontSizePt - span.fontSizePt) <= 1.2;
      const maxGap = Math.min(12, Math.max(4.5, fontSizeMm * 2.2));
      if (compatibleSize && gap <= maxGap) group.push(span);
      else {
        flush();
        group.push(span);
      }
    }
    flush();
  }

  return lines.sort((a, b) => a.baselineYMm - b.baselineYMm || a.xMm - b.xMm);
}

function sameFont(a: ExactLine, b: ExactLine): boolean {
  return (
    a.font.fontFamily === b.font.fontFamily &&
    a.font.fontWeight === b.font.fontWeight &&
    a.font.fontStyle === b.font.fontStyle &&
    Math.abs(a.fontSizePt - b.fontSizePt) <= 0.35 &&
    a.color === b.color
  );
}

function center(line: { xMm: number; rightMm: number }): number {
  return (line.xMm + line.rightMm) / 2;
}

/**
 * Construye cajas Publisher a partir de spans. Solo fusiona renglones verticales cuando
 * claramente pertenecen al mismo platillo/párrafo envuelto; títulos y encabezados quedan sueltos.
 */
export function buildExactTextBoxesFromSpans(
  spans: RawExactPdfSpan[],
  pageWidthMm: number,
  pageHeightMm: number
): PublisherTextBox[] {
  void pageHeightMm;
  const lines = buildLines(spans);
  const used = new Set<number>();
  const blocks: ExactLine[][] = [];

  for (let i = 0; i < lines.length; i += 1) {
    if (used.has(i)) continue;
    used.add(i);
    const block = [lines[i]];
    let last = lines[i];
    for (let j = i + 1; j < lines.length; j += 1) {
      if (used.has(j)) continue;
      const cand = lines[j];
      const fontSizeMm = last.fontSizePt * PT_TO_MM;
      const dy = cand.baselineYMm - last.baselineYMm;
      if (dy > fontSizeMm * 1.6) break;
      if (dy < fontSizeMm * 0.82 || dy > fontSizeMm * 1.48) continue;
      // Debe estar en la misma columna
      const overlap = Math.min(last.rightMm, cand.rightMm) - Math.max(last.xMm, cand.xMm);
      if (overlap <= 0) continue;
      if (!sameFont(last, cand)) continue;
      if (isHeadingText(last.text) || isHeadingText(cand.text)) continue;
      if (/^(por|by)\s/i.test(cand.text) || /^(por|by)\s/i.test(last.text)) continue;
      const centersAlign = Math.abs(center(last) - center(cand)) <= 1.6;
      const leftAlign = Math.abs(last.xMm - cand.xMm) <= 1.2;
      const continues = CONTINUATION_END_REGEX.test(last.text);
      if (!(continues && (centersAlign || leftAlign))) continue;
      used.add(j);
      block.push(cand);
      last = cand;
    }
    blocks.push(block);
  }

  const pageCenter = pageWidthMm / 2;
  const axes = [pageCenter, pageWidthMm / 4, pageWidthMm * 0.75];

  return blocks.map((block, idx) => {
    const first = block[0];
    const xMin = Math.min(...block.map((l) => l.xMm));
    const xMax = Math.max(...block.map((l) => l.rightMm));
    const measured = Math.max(2, xMax - xMin);
    const centers = block.map(center);
    const blockCenter = (xMin + xMax) / 2;

    let align: PublisherTextBox["align"] = "left";
    const multiCentered =
      block.length > 1 &&
      centers.every((c) => Math.abs(c - centers[0]) <= 1.6) &&
      block.some((l) => Math.abs(l.xMm - first.xMm) > 1.2);
    const nearAxis = axes.some((axis) => Math.abs(blockCenter - axis) <= 2.2);
    if (multiCentered || nearAxis) align = "center";

    let xMm = xMin;
    let widthMm = measured + 8;
    if (align === "center") {
      const halfRoom = Math.max(1, Math.min(blockCenter, pageWidthMm - blockCenter));
      const padded = Math.min(halfRoom * 2, measured + 16);
      widthMm = Math.max(measured + 0.5, padded);
      xMm = blockCenter - widthMm / 2;
    } else {
      widthMm = Math.min(Math.max(2, pageWidthMm - xMin + 2), measured + 8);
    }

    const fontSizePt = round(first.fontSizePt, 2);
    const fontSizeMm = fontSizePt * PT_TO_MM;
    let lineHeight = 1.2;
    if (block.length > 1) {
      const step = (block[block.length - 1].baselineYMm - first.baselineYMm) / (block.length - 1);
      lineHeight = Math.max(0.8, Math.min(3, step / fontSizeMm));
    }
    // Ubicar la caja para que la línea base del primer renglón coincida con el PDF:
    // en CSS, la línea base queda a ≈ (lineHeight*fs - fs)/2 + 0.8*fs desde el top.
    const halfLeading = ((lineHeight - 1) * fontSizeMm) / 2;
    const yMm = first.baselineYMm - fontSizeMm * 0.8 - halfLeading;

    return {
      id: `xb-${idx + 1}-${Math.round(xMin * 10)}-${Math.round(first.baselineYMm * 10)}`,
      xMm: round(xMm, 2),
      yMm: round(yMm, 2),
      widthMm: round(Math.max(2, widthMm), 2),
      text: block.map((l) => l.text).join("\n"),
      fontSizePt,
      fontFamily: first.font.fontFamily,
      fontWeight: first.font.fontWeight,
      fontStyle: first.font.fontStyle,
      letterSpacingEm: first.letterSpacingEm,
      color: first.color,
      align,
      lineHeight: round(lineHeight, 3),
    };
  });
}

function guessPageTitle(boxes: PublisherTextBox[]): string {
  const sorted = [...boxes].sort((a, b) => b.fontSizePt - a.fontSizePt || a.yMm - b.yMm);
  const candidate = sorted.find((b) => b.text.replace(/\s+/g, " ").trim().length >= 3);
  return candidate ? candidate.text.replace(/\s+/g, " ").trim().slice(0, 60) : "";
}

export function buildExactImportedPdfPage(params: {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  spans: RawExactPdfSpan[];
  backgroundDataUrl: string;
}): ImportedPublisherPage {
  const widthMm = Math.max(50, Math.min(350, round(params.widthPt * PT_TO_MM, 2)));
  const heightMm = Math.max(50, Math.min(450, round(params.heightPt * PT_TO_MM, 2)));
  const textBoxes = buildExactTextBoxesFromSpans(params.spans, widthMm, heightMm);
  const title = guessPageTitle(textBoxes);
  const isGraphicOnly = textBoxes.length === 0 || textBoxes.every((b) => b.text.trim().length <= 2);
  const shortTitle = title
    ? title.length > 26
      ? `${title.slice(0, 26)}…`
      : title
    : isGraphicOnly
      ? "Sellos / Logos"
      : "Página";

  const doc: PublisherDocument = {
    title: title || `Página ${params.pageNumber}`,
    sections: [],
    paper: {
      ...DEFAULT_PAPER,
      widthMm,
      heightMm,
      marginTopMm: 0,
      marginBottomMm: 0,
      marginLeftMm: 0,
      marginRightMm: 0,
      offsetXmm: 0,
      offsetYmm: 0,
      duplicateStrips: false,
      columns: 1,
    },
    mode: "exact_pdf",
    backgroundDataUrl: params.backgroundDataUrl || undefined,
    textBoxes,
  };

  return {
    pageNumber: params.pageNumber,
    tabLabel: `Pág ${params.pageNumber} · ${shortTitle}`,
    suggestedName: `${title || (isGraphicOnly ? "Sellos y logos" : "Página")} (Pág ${params.pageNumber})`.slice(0, 120),
    layoutKind: "single-column",
    isGraphicOnly,
    document: validatePublisherDocument(doc),
  };
}
