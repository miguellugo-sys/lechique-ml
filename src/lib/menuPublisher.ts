export interface PublisherItem {
  id: string;
  main: string;
  secondary: string;
}

export interface PublisherSection {
  id: string;
  name: string;
  subtitle?: string;
  column?: 1 | 2;
  items: PublisherItem[];
}

export interface PublisherPaper {
  widthMm: number;
  heightMm: number;
  marginTopMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  marginRightMm: number;
  offsetXmm: number;
  offsetYmm: number;
  titlePt: number;
  sectionPt: number;
  itemPt: number;
  lineHeight: number;
  duplicateStrips: boolean;
  columns?: 1 | 2;
}

export type PublisherDocumentMode = "flow" | "exact_pdf";

export interface PublisherTextBox {
  id: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  text: string;
  fontSizePt: number;
  fontFamily: string;
  fontWeight: string;
  fontStyle: string;
  letterSpacingEm: number;
  color: string;
  align: "left" | "center" | "right";
  lineHeight: number;
}

export interface PublisherDocument {
  title: string;
  sections: PublisherSection[];
  paper: PublisherPaper;
  mode?: PublisherDocumentMode;
  backgroundDataUrl?: string;
  textBoxes?: PublisherTextBox[];
}

export interface PublisherTemplate {
  id: string;
  name: string;
  is_master: boolean;
  parent_template_id: string | null;
  content: PublisherDocument;
  created_by: string | null;
  updated_at: string;
}

export const PUBLISHER_GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700&family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400;1,600&family=Lato:ital,wght@0,300;0,400;0,700;1,400&family=Montserrat:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&family=Playfair+Display:ital,wght@0,400;0,600;0,700;1,400&display=swap";

export const PUBLISHER_FONT_OPTIONS = [
  {
    label: "Cormorant Garamond (Serif Fina)",
    value: "'Cormorant Garamond', Garamond, Georgia, serif",
  },
  {
    label: "Cinzel (Capitals / Títulos)",
    value: "'Cinzel', Georgia, serif",
  },
  {
    label: "Playfair Display (Editorial)",
    value: "'Playfair Display', Georgia, serif",
  },
  {
    label: "Montserrat (Sans Geométrica)",
    value: "'Montserrat', 'Century Gothic', Arial, sans-serif",
  },
  {
    label: "Lato (Sans Limpia)",
    value: "'Lato', 'Helvetica Neue', Arial, sans-serif",
  },
  {
    label: "Georgia (Clásica)",
    value: "Georgia, 'Times New Roman', serif",
  },
  {
    label: "Arial / Helvetica",
    value: "Arial, Helvetica, sans-serif",
  },
] as const;

export const PAPER_PRESETS = [
  { label: "Opalina Menú 140×216 mm", widthMm: 140, heightMm: 216 },
  { label: "Opalina Maridaje Angosta 105×216 mm", widthMm: 105, heightMm: 216 },
  { label: "Inserto Corto 105×140 mm", widthMm: 105, heightMm: 140 },
  { label: "Hoja Carta Vertical 216×279 mm", widthMm: 216, heightMm: 279 },
  { label: "Hoja Carta Horizontal 279×216 mm", widthMm: 279, heightMm: 216 },
] as const;

export const DEFAULT_PAPER: PublisherPaper = {
  widthMm: 140,
  heightMm: 216,
  marginTopMm: 15,
  marginBottomMm: 15,
  marginLeftMm: 10,
  marginRightMm: 10,
  offsetXmm: 0,
  offsetYmm: 0,
  titlePt: 18,
  sectionPt: 11,
  itemPt: 10,
  lineHeight: 1.25,
  duplicateStrips: false,
  columns: 1,
};

const SAFE_DATA_IMAGE_REGEX =
  /^data:image\/(?:webp|png|jpeg|jpg);base64,[A-Za-z0-9+/=\s]+$/;

const SAFE_COLOR_REGEX =
  /^(?:#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/;

const ALLOWED_WEIGHTS = new Set([
  "200",
  "300",
  "400",
  "500",
  "600",
  "700",
  "800",
  "900",
  "normal",
  "bold",
]);

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Documento de papelería inválido.");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, maxLen = 2000): string {
  if (typeof value !== "string" || value.length > maxLen) {
    throw new Error("Texto de papelería inválido o demasiado largo.");
  }
  return value;
}

function finiteNumberInRange(
  value: unknown,
  min: number,
  max: number,
  label: string
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new Error(`Medida inválida: ${label}.`);
  }
  return value;
}

function sanitizeFontFamilyCss(raw: string): string {
  const cleaned = raw.replace(/[;<>{}\\]/g, "").trim();
  return cleaned || "'Cormorant Garamond', Georgia, serif";
}

export function validatePublisherDocument(value: unknown): PublisherDocument {
  const doc = object(value);
  const paper = object(doc.paper);

  let mode: PublisherDocumentMode = "flow";
  if (doc.mode !== undefined && doc.mode !== null) {
    if (doc.mode !== "flow" && doc.mode !== "exact_pdf") {
      throw new Error("Modo de documento inválido.");
    }
    mode = doc.mode;
  }

  const ranges: Array<[keyof PublisherPaper, number, number]> = [
    ["widthMm", 50, 350],
    ["heightMm", 50, 450],
    ["marginTopMm", 0, 100],
    ["marginBottomMm", 0, 100],
    ["marginLeftMm", 0, 100],
    ["marginRightMm", 0, 100],
    ["offsetXmm", -30, 30],
    ["offsetYmm", -30, 30],
    ["titlePt", 6, 48],
    ["sectionPt", 5, 36],
    ["itemPt", 5, 30],
    ["lineHeight", 0.8, 3],
  ];
  for (const [key, min, max] of ranges) {
    finiteNumberInRange(paper[key], min, max, key);
  }
  if (typeof paper.duplicateStrips !== "boolean") {
    throw new Error("Configuración de tiras inválida.");
  }

  let columns: 1 | 2 = 1;
  if (paper.columns !== undefined && paper.columns !== null) {
    if (paper.columns !== 1 && paper.columns !== 2) {
      throw new Error("Configuración de columnas inválida.");
    }
    columns = paper.columns;
  }

  const numberValue = (key: keyof PublisherPaper): number => {
    const num = paper[key];
    if (typeof num !== "number") throw new Error(`Medida inválida: ${key}.`);
    return num;
  };

  const p: PublisherPaper = {
    widthMm: numberValue("widthMm"),
    heightMm: numberValue("heightMm"),
    marginTopMm: numberValue("marginTopMm"),
    marginBottomMm: numberValue("marginBottomMm"),
    marginLeftMm: numberValue("marginLeftMm"),
    marginRightMm: numberValue("marginRightMm"),
    offsetXmm: numberValue("offsetXmm"),
    offsetYmm: numberValue("offsetYmm"),
    titlePt: numberValue("titlePt"),
    sectionPt: numberValue("sectionPt"),
    itemPt: numberValue("itemPt"),
    lineHeight: numberValue("lineHeight"),
    duplicateStrips: paper.duplicateStrips,
    columns,
  };

  const isLetterPortrait =
    Math.abs(p.widthMm - 216) <= 1.5 && Math.abs(p.heightMm - 279) <= 1.5;
  const isLetterLandscape =
    Math.abs(p.widthMm - 279) <= 1.5 && Math.abs(p.heightMm - 216) <= 1.5;

  if (p.duplicateStrips && !isLetterPortrait && !isLetterLandscape) {
    throw new Error(
      "Las tiras gemelas requieren la hoja Carta de 216×279 mm (o 279×216 mm horizontal)."
    );
  }

  if (mode !== "exact_pdf") {
    if (
      p.marginLeftMm + p.marginRightMm >=
        p.widthMm / (p.duplicateStrips ? 2 : 1) ||
      p.marginTopMm + p.marginBottomMm >= p.heightMm
    ) {
      throw new Error("Los márgenes dejan la hoja sin espacio imprimible.");
    }
    if (
      p.marginLeftMm + p.offsetXmm < 0 ||
      p.marginRightMm - p.offsetXmm < 0 ||
      p.marginTopMm + p.offsetYmm < 0 ||
      p.marginBottomMm - p.offsetYmm < 0
    ) {
      throw new Error("El desplazamiento coloca el contenido fuera del papel.");
    }
  }

  if (!Array.isArray(doc.sections) || doc.sections.length > 100) {
    throw new Error("Secciones inválidas.");
  }

  const sections: PublisherSection[] = doc.sections.map((entry) => {
    const section = object(entry);
    if (!Array.isArray(section.items) || section.items.length > 200) {
      throw new Error("Platillos inválidos.");
    }

    let secColumn: 1 | 2 = 1;
    if (section.column !== undefined && section.column !== null) {
      if (section.column !== 1 && section.column !== 2) {
        throw new Error("Columna de sección inválida.");
      }
      secColumn = section.column;
    }

    const subtitle =
      section.subtitle === undefined || section.subtitle === null
        ? ""
        : text(section.subtitle);

    return {
      id: text(section.id),
      name: text(section.name),
      subtitle,
      column: secColumn,
      items: section.items.map((row) => {
        const item = object(row);
        return {
          id: text(item.id),
          main: text(item.main),
          secondary:
            item.secondary === undefined || item.secondary === null
              ? ""
              : text(item.secondary),
        };
      }),
    };
  });

  let backgroundDataUrl: string | undefined;
  if (
    doc.backgroundDataUrl !== undefined &&
    doc.backgroundDataUrl !== null &&
    doc.backgroundDataUrl !== ""
  ) {
    const bgStr = text(doc.backgroundDataUrl, 4_000_000).trim();
    if (!SAFE_DATA_IMAGE_REGEX.test(bgStr)) {
      throw new Error("Imagen de fondo vectorial inválida.");
    }
    backgroundDataUrl = bgStr;
  }

  let textBoxes: PublisherTextBox[] | undefined;
  if (doc.textBoxes !== undefined && doc.textBoxes !== null) {
    if (!Array.isArray(doc.textBoxes) || doc.textBoxes.length > 1200) {
      throw new Error("Cajas de texto inválidas.");
    }
    textBoxes = doc.textBoxes.map((rawBox) => {
      const box = object(rawBox);
      const rawWeight =
        typeof box.fontWeight === "string" ? box.fontWeight.trim() : "400";
      const rawStyle =
        typeof box.fontStyle === "string" ? box.fontStyle.trim() : "normal";
      const rawAlign =
        box.align === "center" || box.align === "right" ? box.align : "left";
      const rawColor =
        typeof box.color === "string" && SAFE_COLOR_REGEX.test(box.color.trim())
          ? box.color.trim()
          : "#000000";

      return {
        id: text(box.id, 160),
        xMm: finiteNumberInRange(box.xMm, -60, 450, "xMm"),
        yMm: finiteNumberInRange(box.yMm, -60, 550, "yMm"),
        widthMm: finiteNumberInRange(box.widthMm, 2, 450, "widthMm"),
        text: text(box.text, 4000),
        fontSizePt: finiteNumberInRange(box.fontSizePt, 3, 96, "fontSizePt"),
        fontFamily: sanitizeFontFamilyCss(
          typeof box.fontFamily === "string" ? text(box.fontFamily, 220) : ""
        ),
        fontWeight: ALLOWED_WEIGHTS.has(rawWeight) ? rawWeight : "400",
        fontStyle: rawStyle === "italic" ? "italic" : "normal",
        letterSpacingEm:
          box.letterSpacingEm === undefined || box.letterSpacingEm === null
            ? 0
            : finiteNumberInRange(
                box.letterSpacingEm,
                -0.25,
                1.5,
                "letterSpacingEm"
              ),
        color: rawColor,
        align: rawAlign,
        lineHeight:
          box.lineHeight === undefined || box.lineHeight === null
            ? 1.2
            : finiteNumberInRange(box.lineHeight, 0.7, 3.5, "lineHeight"),
      };
    });
  }

  const out: PublisherDocument = {
    title: text(doc.title),
    sections,
    paper: { ...p },
  };
  if (mode === "exact_pdf" || doc.mode === "flow") {
    out.mode = mode;
  }
  if (backgroundDataUrl !== undefined) {
    out.backgroundDataUrl = backgroundDataUrl;
  }
  if (textBoxes !== undefined) {
    out.textBoxes = textBoxes;
  }
  return out;
}

const RIGHT_COLUMN_SECTION_PATTERN =
  /\b(EL\s+MAR|THE\s+SEA|MAR\s*&|PRINCIPALES|MAIN\s+COURSES?|MAINS|SAVORY|MUNDO\s+DULCE|SWEET\s+WORLD|POSTRES|DESSERTS|GOLOSINAS|PETIT\s+FOURS)\b/i;

const LEFT_COLUMN_SECTION_PATTERN =
  /\b(BIENVENIDA|WELCOME|BOTANAS|SNACKS|ENTRANTES|STARTERS|APPETIZERS)\b/i;

export function splitSectionSubtitle(rawName: string): {
  name: string;
  subtitle: string;
} {
  const trimmed = rawName.trim();
  const match = trimmed.match(/^(.+?)\s+((?:por|by)\s+.+)$/i);
  if (match && match[1].trim().length >= 3) {
    return {
      name: match[1].trim(),
      subtitle: match[2].trim(),
    };
  }
  return { name: trimmed, subtitle: "" };
}

export function distributeSectionsAcrossTwoColumns(
  sections: PublisherSection[]
): PublisherSection[] {
  if (sections.length === 0) return sections;
  const alreadyHasRightCol = sections.some((s) => s.column === 2);
  const normalized = sections.map((sec) => {
    if (sec.subtitle && sec.subtitle.trim()) return sec;
    const split = splitSectionSubtitle(sec.name);
    if (split.subtitle) {
      return { ...sec, name: split.name, subtitle: split.subtitle };
    }
    return sec;
  });

  if (alreadyHasRightCol) {
    return normalized.map((s) => ({ ...s, column: s.column === 2 ? 2 : 1 }));
  }

  const matchedAnyByHeading = normalized.some(
    (s) =>
      RIGHT_COLUMN_SECTION_PATTERN.test(s.name) ||
      LEFT_COLUMN_SECTION_PATTERN.test(s.name)
  );

  if (matchedAnyByHeading) {
    let reachedRight = false;
    return normalized.map((sec) => {
      if (RIGHT_COLUMN_SECTION_PATTERN.test(sec.name)) {
        reachedRight = true;
        return { ...sec, column: 2 };
      }
      if (LEFT_COLUMN_SECTION_PATTERN.test(sec.name) && !reachedRight) {
        return { ...sec, column: 1 };
      }
      return { ...sec, column: reachedRight ? 2 : 1 };
    });
  }

  const half = Math.ceil(normalized.length / 2);
  return normalized.map((sec, idx) => ({
    ...sec,
    column: idx < half ? 1 : 2,
  }));
}

export function hydrateTemplatePublisherDocument(
  templateName: string,
  rawContent: unknown
): PublisherDocument {
  const rawObj =
    rawContent && typeof rawContent === "object" && !Array.isArray(rawContent)
      ? (rawContent as Record<string, unknown>)
      : {};
  const rawPaper =
    rawObj.paper &&
    typeof rawObj.paper === "object" &&
    !Array.isArray(rawObj.paper)
      ? (rawObj.paper as Record<string, unknown>)
      : {};

  const validated = validatePublisherDocument(rawContent);
  if (validated.mode === "exact_pdf") {
    return validated;
  }

  const hadExplicitColumns =
    rawPaper.columns === 1 || rawPaper.columns === 2;

  const isYaxkin =
    /yaxk['’´`]?in/i.test(templateName) ||
    /yaxk['’´`]?in/i.test(validated.title);

  if (!hadExplicitColumns && isYaxkin) {
    return {
      ...validated,
      sections: distributeSectionsAcrossTwoColumns(validated.sections),
      paper: {
        ...validated.paper,
        columns: 2,
      },
    };
  }

  if (validated.paper.columns === 2) {
    return {
      ...validated,
      sections: distributeSectionsAcrossTwoColumns(validated.sections),
    };
  }

  return validated;
}

export function escapePublisherHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderSectionPrintHtml(section: PublisherSection): string {
  const heading = section.name.trim()
    ? `<h2>${escapePublisherHtml(section.name)}</h2>`
    : "";
  const subtitle = section.subtitle?.trim()
    ? `<div class="section-subtitle">${escapePublisherHtml(section.subtitle)}</div>`
    : "";
  const itemsHtml = section.items
    .map(
      (item) =>
        `<div class="item"><div class="main">${escapePublisherHtml(item.main)}</div>${
          item.secondary
            ? `<div class="secondary">${escapePublisherHtml(item.secondary)}</div>`
            : ""
        }</div>`
    )
    .join("");
  return `<section>${heading}${subtitle}${itemsHtml}</section>`;
}

function buildExactPdfPrintHtml(doc: PublisherDocument): string {
  const p = doc.paper;
  const boxesHtml = (doc.textBoxes ?? [])
    .map((box) => {
      const leftMm = Number((box.xMm + p.offsetXmm).toFixed(3));
      const topMm = Number((box.yMm + p.offsetYmm).toFixed(3));
      const widthMm = Number(box.widthMm.toFixed(3));
      const styleAttr = [
        `left:${leftMm}mm`,
        `top:${topMm}mm`,
        `width:${widthMm}mm`,
        `font-size:${box.fontSizePt}pt`,
        `font-family:${escapePublisherHtml(box.fontFamily)}`,
        `font-weight:${escapePublisherHtml(box.fontWeight)}`,
        `font-style:${escapePublisherHtml(box.fontStyle)}`,
        `letter-spacing:${box.letterSpacingEm}em`,
        `color:${escapePublisherHtml(box.color)}`,
        `text-align:${box.align}`,
        `line-height:${box.lineHeight}`,
      ].join(";");
      return `<div class="exact-box" style="${styleAttr}">${escapePublisherHtml(
        box.text
      )}</div>`;
    })
    .join("");

  const bgHtml = doc.backgroundDataUrl
    ? `<img class="exact-bg" src="${escapePublisherHtml(
        doc.backgroundDataUrl
      )}" alt="" style="transform:translate(${p.offsetXmm}mm,${p.offsetYmm}mm);" />`
    : "";

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Impresión exacta en opalina</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${PUBLISHER_GOOGLE_FONTS_URL}" rel="stylesheet">
  <style>
    @page { size: ${p.widthMm}mm ${p.heightMm}mm; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body { margin: 0; padding: 0; width: ${p.widthMm}mm; height: ${p.heightMm}mm; background: #fff; color: #000; }
    .exact-sheet { position: relative; width: ${p.widthMm}mm; height: ${p.heightMm}mm; overflow: hidden; background: #fff; }
    .exact-bg { position: absolute; left: 0; top: 0; width: ${p.widthMm}mm; height: ${p.heightMm}mm; object-fit: fill; pointer-events: none; user-select: none; }
    .exact-box { position: absolute; margin: 0; padding: 0; white-space: pre-wrap; word-break: normal; overflow-wrap: break-word; -webkit-font-smoothing: antialiased; text-rendering: geometricPrecision; }
  </style></head><body><div class="exact-sheet">${bgHtml}${boxesHtml}</div>
  <script>
    (function(){
      function runPrint(){
        var fontsReady = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
        var imgs = Array.prototype.slice.call(document.images || []);
        var imgsReady = Promise.all(imgs.map(function(img){
          if (img.complete) return img.decode ? img.decode().catch(function(){}) : Promise.resolve();
          return new Promise(function(resolve){
            img.onload = resolve;
            img.onerror = resolve;
          });
        }));
        var timeout = new Promise(function(resolve){ setTimeout(resolve, 1800); });
        Promise.race([Promise.all([fontsReady, imgsReady]), timeout]).finally(function(){
          setTimeout(function(){
            window.focus();
            window.print();
          }, 80);
        });
      }
      if (document.readyState === "complete") runPrint();
      else window.addEventListener("load", runPrint);
    })();
  </script></body></html>`;
}

export function buildPublisherPrintHtml(value: PublisherDocument): string {
  const doc = validatePublisherDocument(value);
  if (doc.mode === "exact_pdf") {
    return buildExactPdfPrintHtml(doc);
  }

  const p = doc.paper;
  const cols = p.columns === 2 ? 2 : 1;

  const titleHtml = doc.title.trim()
    ? `<h1>${escapePublisherHtml(doc.title)}</h1>`
    : "";

  let sectionsBodyHtml: string;
  if (cols === 2) {
    const distributed = distributeSectionsAcrossTwoColumns(doc.sections);
    const leftSecs = distributed.filter((s) => s.column !== 2);
    const rightSecs = distributed.filter((s) => s.column === 2);
    sectionsBodyHtml = `<div class="columns-grid"><div class="col">${leftSecs
      .map(renderSectionPrintHtml)
      .join("")}</div><div class="col">${rightSecs
      .map(renderSectionPrintHtml)
      .join("")}</div></div>`;
  } else {
    sectionsBodyHtml = doc.sections.map(renderSectionPrintHtml).join("");
  }

  const content = `${titleHtml}${sectionsBodyHtml}`;
  const stripWidth = p.widthMm / (p.duplicateStrips ? 2 : 1);
  const printableWidth = stripWidth - p.marginLeftMm - p.marginRightMm;
  const printableHeight = p.heightMm - p.marginTopMm - p.marginBottomMm;
  const colGapMm = printableWidth >= 140 ? 8 : 4.5;
  const strip = `<div class="strip"><div class="content"><div class="flow">${content}</div></div></div>`;

  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Impresión en opalina</title><style>
    @page { size: ${p.widthMm}mm ${p.heightMm}mm; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html,body { margin: 0; padding: 0; color: #000; background: #fff; }
    .screen-notice { display: none; font-family: system-ui, sans-serif; font-size: 12px; background: #fef3c7; color: #92400e; border-bottom: 1px solid #f59e0b; padding: 6px 12px; text-align: center; }
    @media print { .screen-notice { display: none !important; } }
    .sheet { width: ${p.widthMm}mm; height: ${p.heightMm}mm; display: flex; overflow: hidden; }
    .strip { flex: 0 0 ${stripWidth}mm; width: ${stripWidth}mm; height: ${p.heightMm}mm; position: relative; }
    .content { position: absolute; left: ${p.marginLeftMm + p.offsetXmm}mm; top: ${p.marginTopMm + p.offsetYmm}mm; width: ${printableWidth}mm; height: ${printableHeight}mm; text-align: center; }
    .flow { font-family: Georgia, "Times New Roman", serif; line-height: ${p.lineHeight}; overflow-wrap: anywhere; }
    .columns-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); column-gap: ${colGapMm}mm; align-items: start; }
    .col section:first-child h2 { margin-top: 1.5mm; }
    h1 { font-size: ${p.titlePt}pt; font-weight: normal; letter-spacing: 0.04em; margin: 0 0 4.5mm; white-space: pre-wrap; }
    h2 { font-size: ${p.sectionPt}pt; font-weight: bold; letter-spacing: 0.06em; margin: 3.8mm 0 1.6mm; white-space: pre-wrap; }
    .section-subtitle { font-size: ${Number((p.sectionPt * 0.84).toFixed(2))}pt; font-style: italic; margin: -0.8mm 0 2mm; white-space: pre-wrap; }
    .item { font-size: ${p.itemPt}pt; margin: 0 0 2.3mm; break-inside: avoid; white-space: pre-wrap; }
    .main { font-weight: bold; }
    .secondary { font-family: Arial, Helvetica, sans-serif; font-size: 0.82em; margin-top: 0.3mm; }
  </style></head><body><div id="overflow-banner" class="screen-notice">Aviso: el texto rebasa ligeramente el margen configurado; verifica la vista previa o ajusta tamaño/márgenes si se recorta al final.</div><div class="sheet">${p.duplicateStrips ? strip + strip : strip}</div>
  <script>
    (function(){
      function triggerPrint(){
        var ready = (document.fonts && document.fonts.ready) ? document.fonts.ready : Promise.resolve();
        Promise.resolve(ready).finally(function(){
          setTimeout(function(){
            var boxes = document.querySelectorAll(".content");
            for (var i = 0; i < boxes.length; i++) {
              if (boxes[i].scrollHeight > boxes[i].clientHeight + 2 || boxes[i].scrollWidth > boxes[i].clientWidth + 2) {
                var banner = document.getElementById("overflow-banner");
                if (banner) banner.style.display = "block";
                break;
              }
            }
            window.focus();
            window.print();
          }, 90);
        });
      }
      if (document.readyState === "complete") triggerPrint();
      else window.addEventListener("load", triggerPrint);
    })();
  </script></body></html>`;
}
