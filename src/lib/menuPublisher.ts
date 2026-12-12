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

export interface PublisherDocument {
  title: string;
  sections: PublisherSection[];
  paper: PublisherPaper;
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

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Documento de papelería inválido.");
  }
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) {
    throw new Error("Texto de papelería inválido o demasiado largo.");
  }
  return value;
}

export function validatePublisherDocument(value: unknown): PublisherDocument {
  const doc = object(value);
  const paper = object(doc.paper);
  const ranges: Array<[keyof PublisherPaper, number, number]> = [
    ["widthMm", 50, 300],
    ["heightMm", 50, 420],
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
    const n = paper[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) {
      throw new Error(`Medida inválida: ${key}.`);
    }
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

  return { title: text(doc.title), sections, paper: { ...p } };
}

const RIGHT_COLUMN_SECTION_PATTERN =
  /\b(EL\s+MAR|THE\s+SEA|MAR\s*&|PRINCIPALES|MAIN\s+COURSES?|MAINS|SAVORY|MUNDO\s+DULCE|SWEET\s+WORLD|POSTRES|DESSERTS|GOLOSINAS|PETIT\s+FOURS)\b/i;

const LEFT_COLUMN_SECTION_PATTERN =
  /\b(BIENVENIDA|WELCOME|BOTANAS|SNACKS|ENTRANTES|STARTERS|APPETIZERS)\b/i;

/**
 * Separa subtítulos de autoría tipo "MUNDO DULCE por MAO MONTIEL" o "SWEET WORLD by MAO MONTIEL"
 * sin perder texto.
 */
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

/**
 * Si una sección no tiene columna explícita al activar 2 columnas, infiere Izquierda (1) vs Derecha (2)
 * igual que el acomodo oficial de Yaxk'in 2026 (Izq: Bienvenida, Botanas, Entrantes | Der: El Mar, Principales, Mundo Dulce).
 */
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

/**
 * Aplica soporte automático retrocompatible a 2 columnas para las plantillas Yaxk'in 2026 (ES/EN)
 * cargadas desde Supabase cuando aún no tenían `paper.columns` guardado explícitamente.
 */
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

export function buildPublisherPrintHtml(value: PublisherDocument): string {
  const doc = validatePublisherDocument(value);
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
