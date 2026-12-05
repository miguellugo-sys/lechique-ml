import type { MenuItem, ShiftComanda } from "@/types/ops";

const SURNAME_PARTICLES = new Set([
  "de",
  "del",
  "la",
  "las",
  "los",
  "van",
  "von",
  "da",
  "dos",
  "das",
  "mc",
  "mac",
  "san",
  "santa",
]);

/**
 * Extrae únicamente el apellido para lectura rápida en el pase de cocina.
 * Ejemplos:
 * - "Karamvir Singh (Desee)" -> "Singh"
 * - "Daniel Chun" -> "Chun"
 * - "Isaac Sanchez Cruz" -> "Sanchez Cruz"
 * - "Maite Loreto Docampo Palacios" -> "Docampo Palacios"
 * - "Ana Maria de la Cruz" -> "de la Cruz"
 */
export function extractTicketSurname(fullName: string): string {
  let withoutParens = (fullName ?? "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  withoutParens = withoutParens
    .replace(/\b(?:Con\s*fi\s*r?\s*ma\s*do|Con\s*fi|Confir\w*|Confirmad[oa]|Re\s*ser\s*va\s*do|Reser\w*|Fi\s*na\s*li\s*za\s*da|Finali\w*|Pa\s*ga\s*do|Sen\s*ta\s*do|rmado|rvado|Notas\s+generales|Notas\s+de\s+la\s+visita|Solicitudes\s+del\s+cliente)\b.*$/gi, "")
    .replace(/\b(?:CON|FI|RMADO|RVADO|HAB|RESERVO)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!withoutParens) return "";

  const words = withoutParens.split(" ").filter(Boolean);
  if (words.length <= 1) return words[0] ?? "";
  if (words.length === 2) return words[1];

  // 3 palabras: el apellido es la palabra final salvo casos hispanos compuestos
  // de 2 apellidos al final, donde se usa el primer apellido compuesto.
  if (words.length === 3) {
    const likelySecondSurname = new Set([
      "nieto", "avila", "ávila", "andrade", "leal", "santiago",
      "dalma", "villatoro", "schultz", "lopez", "lópez",
    ]);
    if (likelySecondSurname.has(words[1].toLowerCase())) return words[1];
    return words[2];
  }

  // 4+ palabras: nombres compuestos hispanos. Se usa el primer apellido identificado
  // al final (por ejemplo Santiago Villatoro -> SANTIAGO, Dalma Schultz -> DALMA).
  const particles = SURNAME_PARTICLES;
  let startIdx = words.length - 2;
  while (startIdx > 1 && particles.has(words[startIdx - 1].toLowerCase())) {
    startIdx -= 1;
  }
  return words[startIdx];
}

export function getSingleSurname(fullName: string): string {
  return extractTicketSurname(fullName).toUpperCase();
}

export function chunkTicketsBy3<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += 3) {
    chunks.push(items.slice(i, i + 3));
  }
  return chunks;
}

function escapeHtml(raw: string): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildPrintStyles(): string {
  return `
    @page {
      size: letter landscape;
      margin: 6mm;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .print-sheet {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4mm;
      width: 100%;
      page-break-after: always;
      break-after: page;
    }
    .print-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .ticket {
      border: 1px solid #000000;
      padding: 2mm 2.2mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      background: #ffffff;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ticket-header {
      border-bottom: 1px solid #000000;
      padding-bottom: 1.2mm;
      margin-bottom: 1mm;
    }
    .ticket-brand {
      display: flex;
      justify-content: space-between;
      font-size: 8.5pt;
      font-weight: 700;
      line-height: 1.15;
    }
    .ticket-guest-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-top: 0.6mm;
      gap: 2mm;
    }
    .ticket-surname {
      font-size: 11pt;
      font-weight: 800;
      line-height: 1.1;
      text-transform: uppercase;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ticket-time {
      font-size: 8.5pt;
      font-weight: 700;
      flex-shrink: 0;
    }
    .ticket-meta {
      display: flex;
      justify-content: space-between;
      font-size: 7.5pt;
      margin-top: 0.8mm;
      gap: 1.5mm;
    }
    .courses-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.5pt;
      line-height: 1.15;
    }
    .courses-table th {
      border-bottom: 1px solid #000000;
      padding: 1.2px 3px;
      text-align: left;
      font-size: 7pt;
      text-transform: uppercase;
    }
    .courses-table th.center,
    .courses-table td.center {
      text-align: center;
      width: 18px;
    }
    .section-row td {
      background: #f4f4f5;
      border-bottom: 1px solid #d4d4d8;
      padding: 1.2px 3px;
      font-size: 6.8pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .dish-row td {
      border-bottom: 1px solid #e4e4e7;
      padding: 1.2px 3px;
      vertical-align: top;
    }
    .dish-change {
      font-weight: 700;
    }
    .check-box {
      color: #71717a;
      font-size: 7pt;
    }
    .obs-box {
      border-top: 1px solid #000000;
      margin-top: 1.2mm;
      padding-top: 1.2mm;
      min-height: 30mm;
      font-size: 7.5pt;
      line-height: 1.2;
    }
    .obs-title {
      font-weight: 700;
      font-size: 7.5pt;
    }
    .obs-notes {
      margin-top: 0.5mm;
      font-weight: 600;
    }
    .obs-line {
      border-bottom: 1px solid #e4e4e7;
      height: 5.5mm;
      width: 100%;
    }
  `;
}

function triggerIframePrint(htmlDocument: string) {
  if (typeof document === "undefined") return;
  const iframe = document.createElement("iframe");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(htmlDocument);
  doc.close();

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 1000);
  };

  iframe.contentWindow.onafterprint = cleanup;
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    cleanup();
  }, 150);
}

export interface PrintComandasParams {
  comandas: ShiftComanda[];
  groupedSections: Array<[string, MenuItem[]]>;
  headerTitle: string;
  getDishChangeLabel: (comanda: ShiftComanda, dish: MenuItem) => string | null;
  getObservationsText: (comanda: ShiftComanda) => string[];
}

export function printComandas3PerPage({
  comandas,
  groupedSections,
  headerTitle,
  getDishChangeLabel,
  getObservationsText,
}: PrintComandasParams) {
  const sheets = chunkTicketsBy3(comandas);

  const sheetsHtml = sheets
    .map((group) => {
      const ticketsHtml = group
        .map((c) => {
          const surname = getSingleSurname(c.huesped);
          const obsLines = getObservationsText(c);
          const obsHtml =
            obsLines.length > 0
              ? `<div class="obs-notes">${obsLines
                  .map((l) => escapeHtml(l))
                  .join(" / ")}</div>`
              : "";

          const sectionsHtml = groupedSections
            .map(([sectionName, dishes]) => {
              const dishesHtml = dishes
                .map((dish) => {
                  const change = getDishChangeLabel(c, dish);
                  const changeText = change
                    ? change.startsWith("*")
                      ? change
                      : `* ${change}`
                    : "";
                  return `
                    <tr class="dish-row">
                      <td>${escapeHtml(dish.platillo)}</td>
                      <td class="dish-change">${escapeHtml(changeText)}</td>
                      <td class="center check-box">[ ]</td>
                      <td class="center check-box">[ ]</td>
                    </tr>
                  `;
                })
                .join("");

              return `
                <tr class="section-row">
                  <td colspan="4">${escapeHtml(sectionName)}</td>
                </tr>
                ${dishesHtml}
              `;
            })
            .join("");

          return `
            <div class="ticket">
              <div>
                <div class="ticket-header">
                  <div class="ticket-brand">
                    <span>${escapeHtml(headerTitle)}</span>
                  </div>
                  <div class="ticket-guest-row">
                    <span class="ticket-surname">${escapeHtml(surname)}</span>
                    <span class="ticket-time">${escapeHtml(c.hora || "20:00")}</span>
                  </div>
                  <div class="ticket-meta">
                    <span>PAX: ${escapeHtml(String(c.pax))}</span>
                    <span>MESA: ____</span>
                    <span>MESERO: ${escapeHtml(c.mesero || "________")}</span>
                  </div>
                </div>
                <table class="courses-table">
                  <thead>
                    <tr>
                      <th>CURSO</th>
                      <th>CAMBIO</th>
                      <th class="center">TRAB</th>
                      <th class="center">SALE</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${sectionsHtml}
                  </tbody>
                </table>
              </div>
              <div class="obs-box">
                <div class="obs-title">OBSERVACIONES:</div>
                ${obsHtml}
                <div class="obs-line"></div>
                <div class="obs-line"></div>
                <div class="obs-line"></div>
                <div class="obs-line"></div>
              </div>
            </div>
          `;
        })
        .join("");

      return `<div class="print-sheet">${ticketsHtml}</div>`;
    })
    .join("");

  const html = `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(headerTitle)}</title>
    <style>${buildPrintStyles()}</style>
  </head>
  <body>${sheetsHtml}</body>
</html>`;

  triggerIframePrint(html);
}

export function printBlank3PerPage({
  groupedSections,
  headerTitle,
}: {
  groupedSections: Array<[string, MenuItem[]]>;
  headerTitle: string;
}) {
  const sectionsHtml = groupedSections
    .map(([sectionName, dishes]) => {
      const dishesHtml = dishes
        .map(
          (dish) => `
            <tr class="dish-row">
              <td>${escapeHtml(dish.platillo)}</td>
              <td></td>
              <td class="center check-box">[ ]</td>
              <td class="center check-box">[ ]</td>
            </tr>
          `
        )
        .join("");
      return `
        <tr class="section-row">
          <td colspan="4">${escapeHtml(sectionName)}</td>
        </tr>
        ${dishesHtml}
      `;
    })
    .join("");

  const ticketsHtml = [1, 2, 3]
    .map(
      (slot) => `
        <div class="ticket">
          <div>
            <div class="ticket-header">
              <div class="ticket-brand">
                <span>${escapeHtml(headerTitle)}</span>
                <span>#${slot}</span>
              </div>
              <div class="ticket-guest-row">
                <span class="ticket-surname">________________</span>
                <span class="ticket-time">______</span>
              </div>
              <div class="ticket-meta">
                <span>PAX: ___</span>
                <span>MESA: ____</span>
                <span>MESERO: ________</span>
              </div>
            </div>
            <table class="courses-table">
              <thead>
                <tr>
                  <th>CURSO</th>
                  <th>CAMBIO</th>
                  <th class="center">TRAB</th>
                  <th class="center">SALE</th>
                </tr>
              </thead>
              <tbody>
                ${sectionsHtml}
              </tbody>
            </table>
          </div>
          <div class="obs-box">
            <div class="obs-title">OBSERVACIONES:</div>
            <div class="obs-line"></div>
            <div class="obs-line"></div>
            <div class="obs-line"></div>
            <div class="obs-line"></div>
          </div>
        </div>
      `
    )
    .join("");

  const html = `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(headerTitle)}</title>
    <style>${buildPrintStyles()}</style>
  </head>
  <body><div class="print-sheet">${ticketsHtml}</div></body>
</html>`;

  triggerIframePrint(html);
}
