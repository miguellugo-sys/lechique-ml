export interface PublisherItem { id: string; main: string; secondary: string }
export interface PublisherSection { id: string; name: string; items: PublisherItem[] }
export interface PublisherPaper {
  widthMm: number; heightMm: number;
  marginTopMm: number; marginBottomMm: number; marginLeftMm: number; marginRightMm: number;
  offsetXmm: number; offsetYmm: number;
  titlePt: number; sectionPt: number; itemPt: number; lineHeight: number;
  duplicateStrips: boolean;
}
export interface PublisherDocument { title: string; sections: PublisherSection[]; paper: PublisherPaper }
export interface PublisherTemplate {
  id: string; name: string; is_master: boolean; parent_template_id: string | null;
  content: PublisherDocument; created_by: string | null; updated_at: string;
}

export const PAPER_PRESETS = [
  { label: "Opalina Menú 140×216 mm", widthMm: 140, heightMm: 216 },
  { label: "Opalina Maridaje Angosta 105×216 mm", widthMm: 105, heightMm: 216 },
  { label: "Inserto Corto 105×140 mm", widthMm: 105, heightMm: 140 },
  { label: "Hoja Carta 216×279 mm", widthMm: 216, heightMm: 279 },
] as const;

export const DEFAULT_PAPER: PublisherPaper = {
  widthMm: 140, heightMm: 216, marginTopMm: 15, marginBottomMm: 15,
  marginLeftMm: 10, marginRightMm: 10, offsetXmm: 0, offsetYmm: 0,
  titlePt: 18, sectionPt: 11, itemPt: 10, lineHeight: 1.25, duplicateStrips: false,
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Documento de papelería inválido.");
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== "string" || value.length > 2000) throw new Error("Texto de papelería inválido o demasiado largo.");
  return value;
}
export function validatePublisherDocument(value: unknown): PublisherDocument {
  const doc = object(value);
  const paper = object(doc.paper);
  const ranges: Array<[keyof PublisherPaper, number, number]> = [
    ["widthMm", 50, 300], ["heightMm", 50, 420], ["marginTopMm", 0, 100],
    ["marginBottomMm", 0, 100], ["marginLeftMm", 0, 100], ["marginRightMm", 0, 100],
    ["offsetXmm", -30, 30], ["offsetYmm", -30, 30], ["titlePt", 6, 48],
    ["sectionPt", 6, 36], ["itemPt", 5, 30], ["lineHeight", 0.8, 3],
  ];
  for (const [key, min, max] of ranges) {
    const n = paper[key];
    if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) throw new Error(`Medida inválida: ${key}.`);
  }
  if (typeof paper.duplicateStrips !== "boolean") throw new Error("Configuración de tiras inválida.");
  const numberValue = (key: keyof PublisherPaper): number => {
    const value = paper[key];
    if (typeof value !== "number") throw new Error(`Medida inválida: ${key}.`);
    return value;
  };
  const p: PublisherPaper = {
    widthMm: numberValue("widthMm"), heightMm: numberValue("heightMm"),
    marginTopMm: numberValue("marginTopMm"), marginBottomMm: numberValue("marginBottomMm"),
    marginLeftMm: numberValue("marginLeftMm"), marginRightMm: numberValue("marginRightMm"),
    offsetXmm: numberValue("offsetXmm"), offsetYmm: numberValue("offsetYmm"),
    titlePt: numberValue("titlePt"), sectionPt: numberValue("sectionPt"), itemPt: numberValue("itemPt"),
    lineHeight: numberValue("lineHeight"), duplicateStrips: paper.duplicateStrips,
  };
  if (p.duplicateStrips && (p.widthMm !== 216 || p.heightMm !== 279)) throw new Error("Las tiras gemelas requieren la hoja Carta de 216×279 mm.");
  if (p.marginLeftMm + p.marginRightMm >= p.widthMm / (p.duplicateStrips ? 2 : 1) || p.marginTopMm + p.marginBottomMm >= p.heightMm) throw new Error("Los márgenes dejan la hoja sin espacio imprimible.");
  if (p.marginLeftMm + p.offsetXmm < 0 || p.marginRightMm - p.offsetXmm < 0 ||
      p.marginTopMm + p.offsetYmm < 0 || p.marginBottomMm - p.offsetYmm < 0) {
    throw new Error("El desplazamiento coloca el contenido fuera del papel.");
  }
  if (!Array.isArray(doc.sections) || doc.sections.length > 100) throw new Error("Secciones inválidas.");
  const sections = doc.sections.map((entry) => {
    const section = object(entry);
    if (!Array.isArray(section.items) || section.items.length > 200) throw new Error("Platillos inválidos.");
    return {
      id: text(section.id), name: text(section.name),
      items: section.items.map((row) => {
        const item = object(row);
        return { id: text(item.id), main: text(item.main), secondary: text(item.secondary) };
      }),
    };
  });
  return { title: text(doc.title), sections, paper: { ...p } };
}

export function escapePublisherHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function buildPublisherPrintHtml(value: PublisherDocument): string {
  const doc = validatePublisherDocument(value);
  const p = doc.paper;
  const content = `<h1>${escapePublisherHtml(doc.title)}</h1>${doc.sections.map((section) =>
    `<section><h2>${escapePublisherHtml(section.name)}</h2>${section.items.map((item) =>
      `<div class="item"><div class="main">${escapePublisherHtml(item.main)}</div>${item.secondary ? `<div class="secondary">${escapePublisherHtml(item.secondary)}</div>` : ""}</div>`
    ).join("")}</section>`).join("")}`;
  const stripWidth = p.widthMm / (p.duplicateStrips ? 2 : 1);
  const strip = `<div class="strip"><div class="content"><div class="flow">${content}</div></div></div>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Impresión en opalina</title><style>
    @page { size: ${p.widthMm}mm ${p.heightMm}mm; margin: 0; }
    * { box-sizing: border-box; } html,body { margin: 0; padding: 0; color: #000; background: #fff; }
    .sheet { width: ${p.widthMm}mm; height: ${p.heightMm}mm; display: flex; overflow: hidden; }
    .strip { flex: 0 0 ${stripWidth}mm; width: ${stripWidth}mm; height: ${p.heightMm}mm; position: relative; }
    .content { position: absolute; left: ${p.marginLeftMm + p.offsetXmm}mm; top: ${p.marginTopMm + p.offsetYmm}mm; width: ${stripWidth - p.marginLeftMm - p.marginRightMm}mm; height: ${p.heightMm - p.marginTopMm - p.marginBottomMm}mm; text-align: center; }
    .flow { font-family: Georgia, "Times New Roman", serif; line-height: ${p.lineHeight}; overflow-wrap: anywhere; }
    h1 { font-size: ${p.titlePt}pt; font-weight: normal; margin: 0 0 5mm; white-space: pre-wrap; }
    h2 { font-size: ${p.sectionPt}pt; margin: 4mm 0 2mm; white-space: pre-wrap; }
    .item { font-size: ${p.itemPt}pt; margin: 0 0 2.5mm; break-inside: avoid; white-space: pre-wrap; }
    .main { font-weight: bold; } .secondary { font-family: Arial, sans-serif; font-size: 0.8em; }
  </style></head><body><div class="sheet">${p.duplicateStrips ? strip + strip : strip}</div>
  <script>window.addEventListener("load",function(){var boxes=document.querySelectorAll(".content");for(var i=0;i<boxes.length;i++){if(boxes[i].scrollHeight>boxes[i].clientHeight+1||boxes[i].scrollWidth>boxes[i].clientWidth+1){alert("El contenido no cabe en el área imprimible. Ajusta las medidas o la tipografía.");return;}}window.focus();window.print();});</script></body></html>`;
}
