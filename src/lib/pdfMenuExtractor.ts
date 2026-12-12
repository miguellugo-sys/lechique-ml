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
  isGraphicOnly?: boolean;
  document: PublisherDocument;
}

export interface PdfConversionResult {
  pages: ImportedPublisherPage[];
  skippedGraphicPages: number[];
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

const SEAL_OR_LOGO_BADGE_REGEX =
  /^(?:50\s*BEST|THE\s*WORLD'?S?\s*50\s*BEST|LATIN\s*AMERICA'?S?\s*50\s*BEST|RESTAURANTS?|FIVE\s*DIAMOND|AAA|FOUR\s*DIAMOND|MICHELIN|LA\s*LISTE|202\d|\d+|R|TM|©|®)+$/i;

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
 * Agrupa tokens cercanos en Y (±3.2pt) sin cruzar columnas separadas horizontalmente (> maxHorizontalGapPt).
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
          : Math.max(
              4,
              String(t.str ?? "").trim().length * (t.fontSizePt || 10) * 0.48
            ),
      fontSizePt:
        Number.isFinite(t.fontSizePt) && t.fontSizePt > 0 ? t.fontSizePt : 10,
    }))
    .filter((t) => t.str.length > 0);

  if (cleanTokens.length === 0) return [];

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

function isGraphicOrSealOnlyLines(lines: VisualLine[]): boolean {
  if (lines.length === 0) return true;
  const meaningful = lines.filter(
    (l) => !SEAL_OR_LOGO_BADGE_REGEX.test(l.text.trim())
  );
  if (meaningful.length === 0) return true;
  const totalLetters = meaningful
    .map((l) => l.text.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, ""))
    .join("").length;
  return meaningful.length <= 1 && totalLetters < 12;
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

    if (isLikelySectionHeader(line, nextLine, bodyFontPt)) {
      const split = splitSectionSubtitle(txt);
      let subtitle = split.subtitle;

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
  const lang = detectLanguageTag(
    `${title} ${allSectionNames.join(" ")} ${fullText}`
  );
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
    shortTopic =
      title
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l && !/^LE\s+CHIQUE$/i.test(l))[0] ??
      title.split("\n")[0].trim();
    if (shortTopic.length > 22) {
      shortTopic = `${shortTopic.slice(0, 20).trim()}…`;
    }
  } else {
    shortTopic = "Menú";
  }

  const suffix =
    lang && !new RegExp(`\\b${lang}\\b`, "i").test(shortTopic) ? ` ${lang}` : "";
  const tabLabel = `Pág ${pageNumber} · ${shortTopic}${suffix}`.trim();
  const suggestedName = `${shortTopic}${suffix} (Pág ${pageNumber})`.slice(
    0,
    110
  );

  return { tabLabel, suggestedName };
}

/**
 * Convierte páginas geométricas con detalle de páginas omitidas por contener únicamente logotipos/sellos vectoriales.
 */
export function convertPdfGeometryWithSummary(
  pages: RawPdfPageGeometry[]
): PdfConversionResult {
  const results: ImportedPublisherPage[] = [];
  const skippedGraphicPages: number[] = [];

  for (const page of pages) {
    const rawWidthMm = (page.widthPt * 25.4) / 72;
    const rawHeightMm = (page.heightPt * 25.4) / 72;
    const snapped = snapPaperDimensionsMm(rawWidthMm, rawHeightMm);
    const midX = page.widthPt / 2;

    const lines = buildVisualLines(page.tokens, 28);
    if (isGraphicOrSealOnlyLines(lines)) {
      skippedGraphicPages.push(page.pageNumber);
      continue;
    }

    const leftOnly = lines.filter(
      (l) => l.xMax <= midX + 14 && l.centerX < midX * 0.92
    );
    const rightOnly = lines.filter(
      (l) => l.xMin >= midX - 14 && l.centerX > midX * 1.08
    );

    const hasTwoSideColumns = leftOnly.length >= 3 && rightOnly.length >= 3;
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
      const stripSource = [...leftOnly].sort((a, b) => b.y - a.y);
      const titleLines: string[] = [];
      let bodyStartIdx = 0;

      for (let i = 0; i < Math.min(3, stripSource.length); i += 1) {
        const candidate = stripSource[i];
        const next = stripSource[i + 1];
        if (KNOWN_MENU_SECTIONS_REGEX.test(candidate.text) && i > 0) {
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
        duplicateStrips = false;
        columns = 1;
        finalWidthMm = clamp(roundHalf(finalWidthMm / 2), 50, 300);
      }
    } else if (layoutKind === "two-columns") {
      columns = 2;
      duplicateStrips = false;

      const topColY = Math.max(
        ...leftOnly.map((l) => l.y),
        ...rightOnly.map((r) => r.y)
      );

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

      const col1Pool = [...leftOnly];
      const col2Pool = [...rightOnly];
      for (const rem of remainingCenterLines) {
        if (rem.centerX <= midX) col1Pool.push(rem);
        else col2Pool.push(rem);
      }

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

    const maxFontOnPage = Math.max(
      ...lines.map((l) => l.fontSizePt),
      bodyFontPt
    );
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

    const effectiveStripWidth = duplicateStrips
      ? finalWidthMm / 2
      : finalWidthMm;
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

  return {
    pages: results,
    skippedGraphicPages,
  };
}

export function convertPdfGeometryToPublisherPages(
  pages: RawPdfPageGeometry[]
): ImportedPublisherPage[] {
  return convertPdfGeometryWithSummary(pages).pages;
}
