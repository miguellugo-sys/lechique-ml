import type { MenuItem, ShiftComanda } from "@/types/ops";
import { waitForPrintImages } from "@/lib/waitForPrintImages";

const SURNAME_PARTICLES = new Set([
  "de",
  "del",
  "la",
  "las",
  "los",
  "van",
  "von",
  "da",
  "di",
  "dos",
  "das",
  "mc",
  "mac",
  "san",
  "santa",
]);

const COMPOUND_GIVEN_PARTICLES = new Set([
  "del carmen",
  "de la luz",
  "del rosario",
  "del pilar",
  "del mar",
  "del socorro",
  "del refugio",
  "del consuelo",
  "del rocio",
  "de los angeles",
  "de jesus",
  "de guadalupe",
  "de lourdes",
  "de fatima",
]);

const MIDDLE_OR_SECOND_GIVEN_NAMES = new Set([
  // Anglo middle names
  "lynn",
  "ann",
  "anne",
  "marie",
  "lee",
  "leigh",
  "mae",
  "rose",
  "grace",
  "jane",
  "jean",
  "jo",
  "kay",
  "rae",
  "sue",
  "beth",
  "lou",
  "ellen",
  "elizabeth",
  "louise",
  "nicole",
  "michelle",
  "renee",
  "claire",
  "dawn",
  "faith",
  "hope",
  "joy",
  "james",
  "john",
  "michael",
  "robert",
  "william",
  "richard",
  "joseph",
  "thomas",
  "charles",
  "paul",
  "mark",
  "scott",
  "ray",
  "alan",
  "allen",
  "wayne",
  "dean",
  "dale",
  "roy",
  "earl",
  "gene",
  "glenn",
  "jay",
  "ross",
  "todd",
  "troy",
  "wade",
  // Common Spanish second given names
  "maria",
  "jose",
  "juan",
  "carlos",
  "luis",
  "miguel",
  "angel",
  "antonio",
  "francisco",
  "manuel",
  "pedro",
  "jesus",
  "guadalupe",
  "fernando",
  "eduardo",
  "alberto",
  "alejandro",
  "ricardo",
  "roberto",
  "daniel",
  "david",
  "jorge",
  "arturo",
  "sergio",
  "andres",
  "javier",
  "omar",
  "cesar",
  "oscar",
  "victor",
  "hugo",
  "ivan",
  "enrique",
  "gabriel",
  "rafael",
  "emilio",
  "pablo",
  "diego",
  "mateo",
  "sofia",
  "valentina",
  "camila",
  "lucia",
  "elena",
  "isabel",
  "carmen",
  "rosa",
  "laura",
  "ana",
  "paola",
  "andrea",
  "fernanda",
  "gabriela",
  "daniela",
  "alejandra",
  "mariana",
  "loreto",
]);

const KNOWN_HISPANIC_SURNAMES = new Set([
  "nieto",
  "avila",
  "andrade",
  "leal",
  "santiago",
  "dalma",
  "villatoro",
  "schultz",
  "lopez",
  "perez",
  "morales",
  "garcia",
  "sanchez",
  "cruz",
  "ramirez",
  "gonzalez",
  "rodriguez",
  "martinez",
  "hernandez",
  "gomez",
  "fernandez",
  "jimenez",
  "diaz",
  "alvarez",
  "gutierrez",
  "vazquez",
  "velazquez",
  "dominguez",
  "juarez",
  "suarez",
  "chavez",
  "nunez",
  "ibanez",
  "benitez",
  "cortez",
  "ortiz",
  "ruiz",
  "munoz",
  "docampo",
  "palacios",
  "mercado",
  "calderon",
  "castillo",
  "mendoza",
  "romero",
  "herrera",
  "medina",
  "castro",
  "vargas",
  "guzman",
  "velasco",
  "rojas",
  "contreras",
  "flores",
  "rivera",
  "reyes",
  "torres",
  "ramos",
  "ostos",
  "navarro",
  "campos",
  "vega",
  "fuentes",
  "silva",
  "delgado",
  "ortega",
  "rubio",
  "mora",
  "molina",
  "cabrera",
  "leon",
  "marquez",
  "pena",
  "lara",
  "cervantes",
  "acosta",
  "miranda",
  "montes",
  "cardenas",
  "valdez",
  "espinosa",
  "espinoza",
  "padilla",
  "zamora",
  "ochoa",
  "bautista",
  "salazar",
  "pacheco",
  "escamilla",
  "maldonado",
  "quintero",
  "gallegos",
  "valencia",
  "camacho",
  "ibarra",
  "beltran",
  "rosales",
  "villanueva",
  "aguilar",
  "trevino",
  "villarreal",
  "garza",
  "cantu",
  "salinas",
  "lugo",
  "chable",
  "pech",
  "canul",
  "chan",
]);

function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\./g, "")
    .trim();
}

function isLikelyHispanicSurname(unitText: string): boolean {
  const norm = normalizeToken(unitText);
  if (!norm) return false;
  if (KNOWN_HISPANIC_SURNAMES.has(norm)) return true;
  if (norm.length >= 5 && /(?:ez|iz|oz)$/.test(norm)) return true;
  return false;
}

function isMiddleOrSecondGivenUnit(unitText: string): boolean {
  const norm = normalizeToken(unitText);
  if (!norm) return false;
  if (norm.length === 1) return true; // Inicial (ej. "J", "F")
  if (COMPOUND_GIVEN_PARTICLES.has(norm)) return true;
  return MIDDLE_OR_SECOND_GIVEN_NAMES.has(norm);
}

const LEADING_PREFIX_REGEX =
  /^(?:sr\.?|sra\.?|srta\.?|mr\.?|mrs\.?|ms\.?|miss\.?|dr\.?|dra\.?|chef|vip)(?=\s|$)\.?\s*/i;

const TRAILING_GENERATIONAL_REGEX = /^(?:jr|sr|ii|iii|iv)$/i;

const TABLE_OR_AREA_TOKEN_REGEX =
  /^(?:priv(?:ado)?|terraza|sal[oó]n|mesa|s\/m|s\/n)$/i;

interface NameUnit {
  text: string;
  hasParticle: boolean;
}

function groupIntoNameUnits(words: string[]): NameUnit[] {
  const units: NameUnit[] = [];
  let particleBuffer: string[] = [];

  for (const word of words) {
    const norm = normalizeToken(word);
    if (SURNAME_PARTICLES.has(norm)) {
      particleBuffer.push(word);
    } else {
      if (particleBuffer.length > 0) {
        units.push({
          text: [...particleBuffer, word].join(" "),
          hasParticle: true,
        });
        particleBuffer = [];
      } else {
        units.push({ text: word, hasParticle: false });
      }
    }
  }

  // Si quedaron partículas colgando al final sin sustantivo, unirlas a la unidad previa o conservarlas
  if (particleBuffer.length > 0) {
    if (units.length > 0) {
      const last = units[units.length - 1];
      units[units.length - 1] = {
        text: `${last.text} ${particleBuffer.join(" ")}`,
        hasParticle: true,
      };
    } else {
      units.push({ text: particleBuffer.join(" "), hasParticle: true });
    }
  }

  return units;
}

/**
 * Extrae únicamente el apellido limpio para lectura rápida en el pase de cocina.
 * Ejemplos:
 * - "María De La Cruz" -> "De La Cruz"
 * - "Ashley Lynn Liburdi" -> "Liburdi"
 * - "Cesar Omar Perez Morales" -> "Perez"
 * - "Javier Nieto Avila" -> "Nieto"
 * - "Madonna" -> "Madonna"
 */
export function extractTicketSurname(fullName: string): string {
  const rawInput = String(fullName ?? "").trim();
  if (!rawInput) return "";

  let cleaned = rawInput
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 1. Cortar texto a partir de etiquetas de sección de OpenTable, Habitación o estatus
  cleaned = cleaned
    .replace(
      /\b(?:Notas\s+generales|Notas\s+de\s+la\s+visita|Solicitudes\s+del\s+cliente|Eventos\s+especiales|Preferencias\s+de\s+comida(?:\s+y\s+bebida)?|Relaci[oó]n\s+especial)\b.*$/gi,
      ""
    )
    .replace(
      /\bHab(?:itaci[oó]n)?(?=\s*[:.#-]|\s+\d|\s+extern|\s*$).*$/gi,
      ""
    )
    .replace(/\bHAB\b.*$/g, "")
    .replace(
      /\b(?:Con\s*fi\s*r?\s*ma\s*do|Con\s*fi|Confir\w*|Confirmad[oa]|Re\s*ser\s*va\s*do|Reser\w*|Fi\s*na\s*li\s*za\s*da|Finali\w*|Pa\s*ga\s*do|Sen\s*ta\s*do|Cancelad[oa]|No[\s-]Show|rmado|rvado)\b.*$/gi,
      ""
    )
    .replace(/\bRESERV[OÓ]\b.*$/gi, "")
    .trim();

  // 2. Eliminar teléfonos, códigos administrativos (MDC, LP, AUT, PMS) y números de mesa
  cleaned = cleaned
    .replace(/\+?\d[\d\s().-]{6,}\d/g, " ")
    .replace(/\bMDC(?:\s*\d+\s*%?)?\b/gi, " ")
    .replace(/\bLP\.?(?=\s|$)/gi, " ")
    .replace(/\bAUT(?:\s+[A-Z0-9-]+)?\b/gi, " ")
    .replace(/\bPMS\b.*$/gi, " ")
    .replace(/\bMesa\s+(?:\d+|Chef|Priv(?:ado)?)\b/gi, " ")
    .replace(/\b(?:CON|FI|RMADO|RVADO)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // 3. Eliminar prefijos repetidos al inicio (Sr., Sra., Dr., Chef, VIP, etc.)
  let prev = "";
  while (cleaned && cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(LEADING_PREFIX_REGEX, "").trim();
  }

  // 4. Tokenizar y limpiar números sueltos (11..60, etc.), áreas (Priv, Terraza, Salón) y puntuación residual
  let tokens = cleaned
    .split(/\s+/)
    .map((t) => t.replace(/^[,;:|/-]+|[,;:|/-]+$/g, "").trim())
    .filter(Boolean)
    .filter((t) => !/^\d+$/.test(t))
    .filter((t) => !TABLE_OR_AREA_TOKEN_REGEX.test(t));

  // 5. Eliminar sufijos generacionales al final (Jr, Jr., Sr, II, III, IV) si queda nombre previo
  while (
    tokens.length >= 2 &&
    TRAILING_GENERATIONAL_REGEX.test(normalizeToken(tokens[tokens.length - 1]))
  ) {
    tokens.pop();
  }

  // Fallback seguro para entradas de 1 sola palabra (ej. "Reserva", "Madonna" o palabra única)
  if (tokens.length === 0) {
    const fallbackWord = rawInput
      .replace(/\([^)]*\)/g, " ")
      .split(/\s+/)
      .map((t) => t.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ'-]/g, ""))
      .find((t) => t.length > 0);
    return fallbackWord ?? "";
  }

  const units = groupIntoNameUnits(tokens);
  if (units.length === 0) return tokens[0] ?? "";
  if (units.length === 1) return units[0].text;
  if (units.length === 2) return units[1].text;

  // 3 unidades: distinguir Anglo con middle name vs. Hispano con 2 apellidos
  if (units.length === 3) {
    const [, u1, u2] = units;
    if (isMiddleOrSecondGivenUnit(u1.text)) {
      return u2.text;
    }
    if (u1.hasParticle) {
      return u1.text;
    }
    if (isLikelyHispanicSurname(u1.text) || isLikelyHispanicSurname(u2.text)) {
      return u1.text;
    }
    return u2.text;
  }

  // 4+ unidades: ej. "Cesar Omar Perez Morales" -> "Perez", "Cesar Omar De La Cruz Morales" -> "De La Cruz"
  // Si la penúltima unidad es claramente una inicial o middle name anglosajón (ej. "George H. W. Bush"), usar la última.
  const penultimate = units[units.length - 2];
  const last = units[units.length - 1];
  if (
    isMiddleOrSecondGivenUnit(penultimate.text) &&
    !isLikelyHispanicSurname(penultimate.text)
  ) {
    return last.text;
  }
  return penultimate.text;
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
      margin: 5mm 6mm;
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
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 4mm;
      width: 100%;
      max-height: 204mm;
      page-break-inside: avoid;
      break-inside: avoid;
      page-break-after: always;
      break-after: page;
    }
    .print-sheet:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    .ticket {
      border: 1px solid #000000;
      padding: 1.8mm 2.1mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      background: #ffffff;
      max-height: 204mm;
      overflow: hidden;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .ticket-header {
      border-bottom: 1px solid #000000;
      padding-bottom: 1mm;
      margin-bottom: 0.8mm;
    }
    .ticket-brand {
      display: flex;
      justify-content: space-between;
      font-size: 8.2pt;
      font-weight: 700;
      line-height: 1.12;
    }
    .ticket-guest-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      margin-top: 0.5mm;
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
      font-size: 7.4pt;
      margin-top: 0.6mm;
      gap: 1.5mm;
    }
    .courses-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.3pt;
      line-height: 1.12;
    }
    .courses-table tr {
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .courses-table th {
      border-bottom: 1px solid #000000;
      padding: 1px 2.5px;
      text-align: left;
      font-size: 6.9pt;
      text-transform: uppercase;
    }
    .courses-table th.center,
    .courses-table td.center {
      text-align: center;
      width: 18px;
      white-space: nowrap;
    }
    .section-row td {
      background: #f4f4f5;
      border-bottom: 1px solid #d4d4d8;
      padding: 1px 2.5px;
      font-size: 6.7pt;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .dish-row td {
      border-bottom: 1px solid #e4e4e7;
      padding: 1px 2.5px;
      vertical-align: top;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .dish-change {
      font-weight: 700;
    }
    .check-box {
      color: #71717a;
      font-size: 6.8pt;
    }
    .obs-box {
      border-top: 1px solid #000000;
      margin-top: 1mm;
      padding-top: 1mm;
      min-height: 24mm;
      font-size: 7.3pt;
      line-height: 1.18;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .obs-title {
      font-weight: 700;
      font-size: 7.3pt;
    }
    .obs-notes {
      margin-top: 0.4mm;
      font-weight: 600;
      word-break: break-word;
    }
    .obs-line {
      border-bottom: 1px solid #e4e4e7;
      height: 4.8mm;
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

  const win = iframe.contentWindow;
  const doc = win?.document;
  if (!doc || !win) {
    document.body.removeChild(iframe);
    return;
  }

  doc.open();
  doc.write(htmlDocument);
  doc.close();

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    setTimeout(() => {
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    }, 800);
  };

  win.onafterprint = cleanup;
  const fallbackCleanupTimer = window.setTimeout(cleanup, 60000);

  void (async () => {
    try {
      await Promise.all([
        doc.fonts?.ready ?? Promise.resolve(),
        waitForPrintImages(doc, 5000).catch(() => {}),
      ]);
    } catch {
      // Continuar con impresión aunque una fuente externa tarde
    }
    window.setTimeout(() => {
      try {
        win.focus();
        win.print();
      } finally {
        // Si el navegador no dispara onafterprint, el fallback de 60s limpia el iframe sin truncar la vista previa
        void fallbackCleanupTimer;
      }
    }, 60);
  })();
}

function renderHandwritingLines(obsCharCount: number): string {
  const lineCount = obsCharCount > 110 ? 2 : obsCharCount > 45 ? 3 : 4;
  return Array.from({ length: lineCount }, () => '<div class="obs-line"></div>').join("");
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
          const surname = getSingleSurname(c.huesped) || "RESERVA";
          const obsLines = getObservationsText(c).filter(Boolean);
          const joinedObs = obsLines.join(" / ");
          const obsHtml =
            obsLines.length > 0
              ? `<div class="obs-notes">${obsLines
                  .map((l) => escapeHtml(l))
                  .join(" / ")}</div>`
              : "";
          const waiterLabel =
            c.mesero?.trim() ||
            c.dessert_board?.server_name?.trim() ||
            "________";
          const paxClean = Math.max(1, Math.round(Number(c.pax) || 1));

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
                    <span>PAX: ${escapeHtml(String(paxClean))}</span>
                    <span>MESA: ____</span>
                    <span>MESERO: ${escapeHtml(waiterLabel)}</span>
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
                ${renderHandwritingLines(joinedObs.length)}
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
