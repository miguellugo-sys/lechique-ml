import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  splitSectionSubtitle,
  validatePublisherDocument,
  type PublisherDocument,
  type PublisherItem,
  type PublisherPaper,
  type PublisherSection,
} from "@/lib/menuPublisher";

export interface RawPdfTextToken {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSizePt: number;
  fontName?: string;
}

export interface RawPdfPageGeometry {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
  tokens: RawPdfTextToken[];
}

export interface ImportedPublisherPage {
  pageNumber: number;
  tabLabel: string;
  suggestedName: string;
  layoutKind: "two-columns" | "twin-strips" | "single-column";
  document: PublisherDocument;
}

interface VisualLine {
  text: string;
  xMin: number;
  xMax: number;
  centerX: number;
  y: number;
  fontSizePt: number;
  isBoldOrHeadingFont: boolean;
}

const KNOWN_MENU_SECTIONS_REGEX =
  /^(?:1\s+|2\s+)?(?:BIENVENIDA|WELCOME|BOTANAS(?:\s+[IVX12]+)?|SNACKS(?:\s+[IVX12]+)?|ENTRANTES|STARTERS|APPETIZERS|EL\s+MAR|THE\s+SEA|MAR(?:\s*&\s*SU\s+BRUMA)?|PRINCIPALES|MAIN\s+COURSES?|MAINS|SAVORY|MUNDO\s+DULCE(?:\s+(?:por|by)\s+.+)?|SWEET\s+WORLD(?:\s+(?:por|by)\s+.+)?|POSTRES|DESSERTS|GOLOSINAS|PETIT\s+FOURS|APERITIVOS?|C[OÓ]CTELES?|COCKTAILS?|VINOS?|WINES?|DIGESTIVOS?|CAF[EÉ]S?\s*(?:&\s*T[EÉ]S?)?|TEAS?)$/i;

const KNOWN_TITLE_KEYWORDS_REGEX =
  /\b(?:LE\s+CHIQUE|YAXK['’´`]?IN|MEN[UÚ]\s+DEGUSTACI[OÓ]N|TASTING\s+MENU|MARIDAJE|PAIRING|SAASIL|WELLNESS|MEXICANO|MEXICAN|BEVERAGES|BEBIDAS)\b/i;

function makeId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `id-${Math.random().toString(36).slice(2, 10)}-${Date.now()}`;
}

function clamp(num: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, num));
}

function roundHalf(num: number): number {
  return Math.round(num * 2) / 2;
}

function snapPaperDimensionsMm(
  rawW: number,
  rawH: number
): { widthMm: number; heightMm: number } {
  const presets: Array<[number, number]> = [
    [140, 216],
    [105, 216],
    [105, 140],
    [216, 279],
    [279, 216],
  ];
  for (const [pw, ph] of presets) {
    if (Math.abs(rawW - pw) <= 2.2 && Math.abs(rawH - ph) <= 2.2) {
      return { widthMm: pw, heightMm: ph };
    }
  }
  return {
    widthMm: clamp(roundHalf(rawW), 50, 300),
    heightMm: clamp(roundHalf(rawH), 50, 420),
  };
}

function normalizeCompare(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function isAllUppercaseText(value: string): boolean {
  const letters = value.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, "");
  if (letters.length < 3) return false;
  return letters === letters.toUpperCase();
}

function median(values: number[], fallback: number): number {
  if (values.length === 0) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

/**
 * Agrupa tokens de texto cercanos en Y (±3.2pt) que además no estén separados por un abismo horizontal (> columnSplitGapPt)
 * para nunca fusionar por accidente una columna izquierda con una columna derecha.
 */
function buildVisualLines(
  tokens: RawPdfTextToken[],
  maxHorizontalGapPt: number
): VisualLine[] {
  const cleanTokens = tokens
    .map((t) => ({
      ...t,
      str: String(t.str ?? "").replace(/\s+/g, " ").trim(),
      width:
        Number.isFinite(t.width) && t.width > 0
          ? t.width
          : Math.max(4, String(t.str ?? "").trim().length * (t.fontSizePt || 10) * 0.48),
      fontSizePt:
        Number.isFinite(t.fontSizePt) && t.fontSizePt > 0 ? t.fontSizePt : 10,
    }))
    .filter((t) => t.str.length > 0);

  if (cleanTokens.length === 0) return [];

  // Ordenar por Y descendente (de arriba hacia abajo en coordenadas PDF), luego X ascendente
  cleanTokens.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.2) return b.y - a.y;
    return a.x - b.x;
  });

  const yBands: RawPdfTextToken[][] = [];
  for (const tok of cleanTokens) {
    const lastBand = yBands[yBands.length - 1];
    if (lastBand && Math.abs(lastBand[0].y - tok.y) <= 3.2) {
      lastBand.push(tok);
    } else {
      yBands.push([tok]);
    }
  }

  const visualLines: VisualLine[] = [];
  for (const band of yBands) {
    band.sort((a, b) => a.x - b.x);
    let currentCluster: RawPdfTextToken[] = [band[0]];

    const flushCluster = (cluster: RawPdfTextToken[]) => {
      let textAcc = "";
      let prevEnd = -Infinity;
      let maxFont = 0;
      let boldFlag = false;
      for (const part of cluster) {
        if (textAcc.length > 0) {
          const gap = part.x - prevEnd;
          textAcc += gap > part.fontSizePt * 0.16 ? " " : "";
        }
        textAcc += part.str;
        prevEnd = part.x + part.width;
        if (part.fontSizePt > maxFont) maxFont = part.fontSizePt;
        if (/bold|black|demi|semibold|heavy/i.test(part.fontName ?? "")) {
          boldFlag = true;
        }
      }
      const xMin = cluster[0].x;
      const xMax = Math.max(...cluster.map((c) => c.x + c.width));
      const trimmed = textAcc.replace(/\s+/g, " ").trim();
      if (trimmed) {
        visualLines.push({
          text: trimmed,
          xMin,
          xMax,
          centerX: (xMin + xMax) / 2,
          y: cluster.reduce((sum, c) => sum + c.y, 0) / cluster.length,
          fontSizePt: Number(maxFont.toFixed(2)),
          isBoldOrHeadingFont: boldFlag,
        });
      }
    };

    for (let i = 1; i < band.length; i += 1) {
      const prev = currentCluster[currentCluster.length - 1];
      const curr = band[i];
      const horizontalGap = curr.x - (prev.x + prev.width);
      if (horizontalGap > maxHorizontalGapPt) {
        flushCluster(currentCluster);
        currentCluster = [curr];
      } else {
        currentCluster.push(curr);
      }
    }
    flushCluster(currentCluster);
  }

  visualLines.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.2) return b.y - a.y;
    return a.xMin - b.xMin;
  });

  return visualLines;
}

function computeMirrorSimilarity(
  leftLines: VisualLine[],
  rightLines: VisualLine[]
): number {
  if (leftLines.length < 3 || rightLines.length < 3) return 0;
  const leftNorms = leftLines
    .map((l) => normalizeCompare(l.text))
    .filter((s) => s.length >= 2);
  const rightSet = new Set(
    rightLines.map((r) => normalizeCompare(r.text)).filter((s) => s.length >= 2)
  );
  if (leftNorms.length === 0 || rightSet.size === 0) return 0;

  let matches = 0;
  for (const ln of leftNorms) {
    if (rightSet.has(ln)) {
      matches += 1;
    }
  }
  return matches / Math.min(leftNorms.length, rightSet.size);
}

function isLikelySectionHeader(
  line: VisualLine,
  nextLine: VisualLine | undefined,
  bodyFontPt: number
): boolean {
  const txt = line.text.trim();
  if (!txt || txt.length > 56) return false;
  if (KNOWN_MENU_SECTIONS_REGEX.test(txt)) return true;

  const split = splitSectionSubtitle(txt);
  if (split.subtitle && KNOWN_MENU_SECTIONS_REGEX.test(split.name)) {
    return true;
  }

  // En menús de degustación / cartas con secciones en MAYÚSCULAS de mayor puntaje que los platillos
  if (
    isAllUppercaseText(txt) &&
    !txt.includes(",") &&
    txt.split(/\s+/).length <= 5 &&
    line.fontSizePt >= bodyFontPt * 1.07 &&
    nextLine &&
    !isAllUppercaseText(nextLine.text)
  ) {
    return true;
  }

  return false;
}

function parseColumnLinesIntoSections(
  lines: VisualLine[],
  columnNumber: 1 | 2,
  bodyFontPt: number
): PublisherSection[] {
  if (lines.length === 0) return [];

  const sorted = [...lines].sort((a, b) => b.y - a.y);

  // Calcular brechas verticales entre renglones consecutivos para distinguir sub-líneas (vino + bodega) de ítems separados
  const gaps: number[] = [];
  for (let i = 1; i < sorted.length; i += 1) {
    const dy = sorted[i - 1].y - sorted[i].y;
    if (dy > 1 && dy < 80) gaps.push(dy);
  }
  const medianGap = median(gaps, bodyFontPt * 1.5);

  const sections: PublisherSection[] = [];
  let currentSection: PublisherSection | null = null;

  const ensureSection = (): PublisherSection => {
    if (!currentSection) {
      currentSection = {
        id: makeId(),
        name: "",
        subtitle: "",
        column: columnNumber,
        items: [],
      };
      sections.push(currentSection);
    }
    return currentSection;
  };

  for (let i = 0; i < sorted.length; i += 1) {
    const line = sorted[i];
    const nextLine = sorted[i + 1];
    const txt = line.text.trim();
    if (!txt) continue;

    // 1. ¿Es encabezado de sección?
    if (isLikelySectionHeader(line, nextLine, bodyFontPt)) {
      const split = splitSectionSubtitle(txt);
      let subtitle = split.subtitle;

      // Si el renglón inmediatamente inferior dice "por MAO MONTIEL" o "by MAO MONTIEL", absorberlo como subtítulo
      if (
        !subtitle &&
        nextLine &&
        /^(?:por|by)\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ.\s'-]{2,40}$/i.test(
          nextLine.text.trim()
        )
      ) {
        subtitle = nextLine.text.trim();
        i += 1;
      }

      currentSection = {
        id: makeId(),
        name: split.name,
        subtitle,
        column: columnNumber,
        items: [],
      };
      sections.push(currentSection);
      continue;
    }

    // 2. Si acabamos de abrir una sección sin subtítulo y esta primera línea es "por ..." / "by ..."
    if (
      currentSection &&
      currentSection.items.length === 0 &&
      !currentSection.subtitle &&
      /^(?:por|by)\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ.\s'-]{2,40}$/i.test(txt)
    ) {
      currentSection.subtitle = txt;
      continue;
    }

    const sec = ensureSection();
    const prevItem: PublisherItem | undefined =
      sec.items[sec.items.length - 1];
    const prevLine = i > 0 ? sorted[i - 1] : undefined;
    const gapFromPrev = prevLine ? prevLine.y - line.y : Infinity;

    // 3. ¿Es línea secundaria (bodega / región / uva / añada) pegada al ítem principal anterior?
    const prevWasHeader =
      prevLine && isLikelySectionHeader(prevLine, line, bodyFontPt);
    const smallerFontThanPrev =
      prevLine !== undefined && line.fontSizePt <= prevLine.fontSizePt * 0.9;
    const tighterClusterGap =
      gaps.length >= 3 &&
      gapFromPrev > 0 &&
      gapFromPrev <= medianGap * 0.74 &&
      !line.isBoldOrHeadingFont;

    if (
      prevItem &&
      !prevWasHeader &&
      (smallerFontThanPrev || tighterClusterGap)
    ) {
      prevItem.secondary = prevItem.secondary
        ? `${prevItem.secondary}\n${txt}`
        : txt;
      continue;
    }

    sec.items.push({
      id: makeId(),
      main: txt,
      secondary: "",
    });
  }

  return sections.filter(
    (s) => s.name.trim().length > 0 || s.items.length > 0
  );
}

function detectLanguageTag(fullText: string): "ES" | "EN" | "" {
  const enHits = (
    fullText.match(
      /\b(TASTING\s+MENU|WELCOME|SNACKS|STARTERS|THE\s+SEA|MAIN\s+COURSES?|SWEET\s+WORLD|PAIRING|BEVERAGES|BY\s+MAO)\b/gi
    ) ?? []
  ).length;
  const esHits = (
    fullText.match(
      /\b(MEN[UÚ]\s+DEGUSTACI[OÓ]N|BIENVENIDA|BOTANAS|ENTRANTES|EL\s+MAR|PRINCIPALES|MUNDO\s+DULCE|MARIDAJE|POR\s+MAO)\b/gi
    ) ?? []
  ).length;
  if (enHits > esHits && enHits >= 1) return "EN";
  if (esHits > enHits && esHits >= 1) return "ES";
  return "";
}

function buildPageLabels(
  pageNumber: number,
  title: string,
  allSectionNames: string[],
  fullText: string
): { tabLabel: string; suggestedName: string } {
  const lang = detectLanguageTag(`${title} ${allSectionNames.join(" ")} ${fullText}`);
  const combined = `${title} ${fullText}`;

  let shortTopic = "";
  if (/yaxk['’´`]?in/i.test(combined)) {
    shortTopic = "Yaxk'in";
  } else if (/saasil/i.test(combined)) {
    shortTopic = "Saasil";
  } else if (/wellness/i.test(combined)) {
    shortTopic = "Wellness";
  } else if (/mexican\s+pairing/i.test(combined)) {
    shortTopic = "Mexican Pairing";
  } else if (/mexicano/i.test(combined)) {
    shortTopic = "Maridaje Mexicano";
  } else if (/beverages|bebidas/i.test(combined)) {
    shortTopic = "Beverages";
  } else if (title.trim()) {
    shortTopic = title
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !/^LE\s+CHIQUE$/i.test(l))[0] ?? title.split("\n")[0].trim();
    if (shortTopic.length > 22) shortTopic = `${shortTopic.slice(0, 20).trim()}…`;
  } else {
    shortTopic = `Menú`;
  }

  const suffix =
    lang && !new RegExp(`\\b${lang}\\b`, "i").test(shortTopic) ? ` ${lang}` : "";
  const tabLabel = `Pág ${pageNumber} · ${shortTopic}${suffix}`.trim();
  const suggestedName = `${shortTopic}${suffix} (Pág ${pageNumber})`.slice(0, 110);

  return { tabLabel, suggestedName };
}

export function convertPdfGeometryToPublisherPages(
  pages: RawPdfPageGeometry[]
): ImportedPublisherPage[] {
  const results: ImportedPublisherPage[] = [];

  for (const page of pages) {
    const rawWidthMm = (page.widthPt * 25.4) / 72;
    const rawHeightMm = (page.heightPt * 25.4) / 72;
    const snapped = snapPaperDimensionsMm(rawWidthMm, rawHeightMm);
    const midX = page.widthPt / 2;

    // Paso 1: construir líneas visuales sin cruzar columnas separadas por > 28pt
    const lines = buildVisualLines(page.tokens, 28);
    if (lines.length === 0) {
      const emptyPaper: PublisherPaper = {
        widthMm: snapped.widthMm,
        heightMm: snapped.heightMm,
        marginTopMm: 12,
        marginBottomMm: 12,
        marginLeftMm: 10,
        marginRightMm: 10,
        offsetXmm: 0,
        offsetYmm: 0,
        titlePt: 16,
        sectionPt: 10.5,
        itemPt: 9,
        lineHeight: 1.22,
        duplicateStrips: false,
        columns: 1,
      };
      results.push({
        pageNumber: page.pageNumber,
        tabLabel: `Pág ${page.pageNumber} · Vacía`,
        suggestedName: `Página ${page.pageNumber}`,
        layoutKind: "single-column",
        document: validatePublisherDocument({
          title: "",
          sections: [],
          paper: emptyPaper,
        }),
      });
      continue;
    }

    // Paso 2: clasificar líneas respecto al eje central X (izquierda vs derecha vs centradas que cruzan el eje)
    const leftOnly = lines.filter(
      (l) => l.xMax <= midX + 14 && l.centerX < midX * 0.9
    );
    const rightOnly = lines.filter(
      (l) => l.xMin >= midX - 14 && l.centerX > midX * 1.1
    );

    const hasTwoSideColumns = leftOnly.length >= 4 && rightOnly.length >= 4;
    const mirrorSim = hasTwoSideColumns
      ? computeMirrorSimilarity(leftOnly, rightOnly)
      : 0;

    let layoutKind: ImportedPublisherPage["layoutKind"] = "single-column";
    if (hasTwoSideColumns) {
      layoutKind = mirrorSim >= 0.58 ? "twin-strips" : "two-columns";
    }

    const bodyFontPt = median(
      lines.map((l) => l.fontSizePt),
      9.5
    );

    let title = "";
    let sections: PublisherSection[] = [];
    let duplicateStrips = false;
    let columns: 1 | 2 = 1;
    let finalWidthMm = snapped.widthMm;
    const finalHeightMm = snapped.heightMm;

    if (layoutKind === "twin-strips") {
      // 2 tiras gemelas espejo para guillotina (ej. SAASIL / WELLNESS):
      // Tomar ÚNICAMENTE la tira izquierda una sola vez para no duplicar contenido hacia abajo.
      const stripSource = [...leftOnly].sort((a, b) => b.y - a.y);
      const titleLines: string[] = [];
      let bodyStartIdx = 0;

      for (let i = 0; i < Math.min(3, stripSource.length); i += 1) {
        const candidate = stripSource[i];
        const next = stripSource[i + 1];
        if (
          KNOWN_MENU_SECTIONS_REGEX.test(candidate.text) &&
          i > 0
        ) {
          break;
        }
        if (
          candidate.fontSizePt >= bodyFontPt * 1.16 ||
          KNOWN_TITLE_KEYWORDS_REGEX.test(candidate.text) ||
          (i === 0 &&
            isAllUppercaseText(candidate.text) &&
            (!next || !KNOWN_MENU_SECTIONS_REGEX.test(candidate.text)))
        ) {
          titleLines.push(candidate.text);
          bodyStartIdx = i + 1;
        } else {
          break;
        }
      }

      title = titleLines.join("\n");
      sections = parseColumnLinesIntoSections(
        stripSource.slice(bodyStartIdx),
        1,
        bodyFontPt
      );

      const isLetterSheet =
        (Math.abs(finalWidthMm - 216) <= 1.5 &&
          Math.abs(finalHeightMm - 279) <= 1.5) ||
        (Math.abs(finalWidthMm - 279) <= 1.5 &&
          Math.abs(finalHeightMm - 216) <= 1.5);

      if (isLetterSheet) {
        duplicateStrips = true;
        columns = 1;
      } else {
        // Si el PDF venía en otro pliego ancho con 2 tiras, ajustar al ancho individual de 1 tira de opalina
        duplicateStrips = false;
        columns = 1;
        finalWidthMm = clamp(roundHalf(finalWidthMm / 2), 50, 300);
      }
    } else if (layoutKind === "two-columns") {
      // 2 columnas de menú (ej. YAXK'IN 2026: Izq Bienvenida/Botanas/Entrantes | Der El Mar/Principales/Mundo Dulce)
      columns = 2;
      duplicateStrips = false;

      const topColY = Math.max(
        ...leftOnly.map((l) => l.y),
        ...rightOnly.map((r) => r.y)
      );

      // Líneas centradas de título arriba o que cruzan el eje central por encima del cuerpo de columnas
      const headerCandidates = lines
        .filter(
          (l) =>
            !leftOnly.includes(l) &&
            !rightOnly.includes(l) &&
            l.y >= topColY - 12
        )
        .sort((a, b) => b.y - a.y);

      const remainingCenterLines = lines.filter(
        (l) =>
          !leftOnly.includes(l) &&
          !rightOnly.includes(l) &&
          !headerCandidates.includes(l)
      );

      // Distribuir cualquier línea corta que haya tocado cerca del centro a su columna más cercana
      const col1Pool = [...leftOnly];
      const col2Pool = [...rightOnly];
      for (const rem of remainingCenterLines) {
        if (rem.centerX <= midX) col1Pool.push(rem);
        else col2Pool.push(rem);
      }

      // Si no había título centrado cruzando ambas columnas, verificar si la primera línea superior es el título
      if (headerCandidates.length > 0) {
        title = headerCandidates.map((h) => h.text).join("\n");
      } else {
        const sortedCol1 = [...col1Pool].sort((a, b) => b.y - a.y);
        if (
          sortedCol1.length > 0 &&
          KNOWN_TITLE_KEYWORDS_REGEX.test(sortedCol1[0].text) &&
          !KNOWN_MENU_SECTIONS_REGEX.test(sortedCol1[0].text)
        ) {
          title = sortedCol1[0].text;
          col1Pool.splice(col1Pool.indexOf(sortedCol1[0]), 1);
        }
      }

      const leftSections = parseColumnLinesIntoSections(
        col1Pool,
        1,
        bodyFontPt
      );
      const rightSections = parseColumnLinesIntoSections(
        col2Pool,
        2,
        bodyFontPt
      );
      sections = [...leftSections, ...rightSections];
    } else {
      // 1 columna centrada (ej. MEXICANO / MEXICAN / Inserto Beverages)
      columns = 1;
      duplicateStrips = false;
      const fullLines = buildVisualLines(page.tokens, page.widthPt);
      const sorted = [...fullLines].sort((a, b) => b.y - a.y);
      const titleLines: string[] = [];
      let bodyStartIdx = 0;

      for (let i = 0; i < Math.min(3, sorted.length); i += 1) {
        const candidate = sorted[i];
        if (KNOWN_MENU_SECTIONS_REGEX.test(candidate.text) && i > 0) {
          break;
        }
        if (
          candidate.fontSizePt >= bodyFontPt * 1.16 ||
          KNOWN_TITLE_KEYWORDS_REGEX.test(candidate.text) ||
          (i === 0 &&
            isAllUppercaseText(candidate.text) &&
            !KNOWN_MENU_SECTIONS_REGEX.test(candidate.text))
        ) {
          titleLines.push(candidate.text);
          bodyStartIdx = i + 1;
        } else {
          break;
        }
      }

      title = titleLines.join("\n");
      sections = parseColumnLinesIntoSections(
        sorted.slice(bodyStartIdx),
        1,
        bodyFontPt
      );
    }

    // Calibrar puntajes tipográficos y márgenes seguros desde la geometría real del PDF
    const maxFontOnPage = Math.max(...lines.map((l) => l.fontSizePt), bodyFontPt);
    const headingFonts = lines
      .filter((l) => KNOWN_MENU_SECTIONS_REGEX.test(l.text))
      .map((l) => l.fontSizePt);

    const itemPt = clamp(
      Number(bodyFontPt.toFixed(1)),
      6,
      columns === 2 ? 10.5 : 13
    );
    const sectionPt = clamp(
      Number(median(headingFonts, itemPt + 1.2).toFixed(1)),
      itemPt,
      20
    );
    const titlePt = clamp(
      Number(Math.max(sectionPt + 2, maxFontOnPage).toFixed(1)),
      10,
      28
    );

    const effectiveStripWidth = duplicateStrips ? finalWidthMm / 2 : finalWidthMm;
    const marginSide = clamp(
      roundHalf(effectiveStripWidth >= 135 ? (columns === 2 ? 8 : 10) : 7),
      4,
      20
    );
    const marginVert = clamp(
      roundHalf(finalHeightMm >= 200 ? 11 : 8),
      4,
      24
    );

    const paper: PublisherPaper = {
      widthMm: finalWidthMm,
      heightMm: finalHeightMm,
      marginTopMm: marginVert,
      marginBottomMm: marginVert,
      marginLeftMm: marginSide,
      marginRightMm: marginSide,
      offsetXmm: 0,
      offsetYmm: 0,
      titlePt,
      sectionPt,
      itemPt,
      lineHeight: columns === 2 ? 1.18 : 1.22,
      duplicateStrips,
      columns,
    };

    const fullPageText = lines.map((l) => l.text).join(" ");
    const { tabLabel, suggestedName } = buildPageLabels(
      page.pageNumber,
      title,
      sections.map((s) => s.name),
      fullPageText
    );

    const validatedDoc = validatePublisherDocument({
      title,
      sections,
      paper,
    });

    results.push({
      pageNumber: page.pageNumber,
      tabLabel,
      suggestedName,
      layoutKind,
      document: validatedDoc,
    });
  }

  return results;
}

export async function extractRawPdfGeometry(
  pdfBytes: Uint8Array
): Promise<RawPdfPageGeometry[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    path.join(
      process.cwd(),
      "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"
    )
  ).href;

  const loadingTask = pdfjs.getDocument({
    data: pdfBytes,
    useSystemFonts: true,
  });
  const pdfDoc = await loadingTask.promise;

  const pages: RawPdfPageGeometry[] = [];
  for (let p = 1; p <= pdfDoc.numPages; p += 1) {
    const page = await pdfDoc.getPage(p);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();

    const tokens: RawPdfTextToken[] = [];
    for (const raw of content.items) {
      if (!("str" in raw)) continue;
      const str = raw.str.trim();
      if (!str) continue;
      const tr = Array.isArray(raw.transform)
        ? raw.transform
        : [10, 0, 0, 10, 0, 0];
      const scaleFont =
        Math.hypot(Number(tr[0]) || 0, Number(tr[1]) || 0) ||
        Math.abs(Number(tr[3]) || 0) ||
        (typeof raw.height === "number" && raw.height > 0 ? raw.height : 10);
      const width =
        typeof raw.width === "number" && raw.width > 0
          ? raw.width
          : Math.max(4, str.length * scaleFont * 0.48);

      tokens.push({
        str,
        x: Number(tr[4]) || 0,
        y: Number(tr[5]) || 0,
        width,
        fontSizePt: scaleFont,
        fontName: typeof raw.fontName === "string" ? raw.fontName : "",
      });
    }

    pages.push({
      pageNumber: p,
      widthPt: viewport.width,
      heightPt: viewport.height,
      tokens,
    });
  }

  return pages;
}
