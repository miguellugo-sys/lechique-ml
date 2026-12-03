export interface ParsedComanda {
  folio: string;
  reservation_time: string;
  guest_name: string;
  pax: number;
  table_number: string;
  category: "HUÉSPED XCARET" | "PREFERENTE";
  room_number: string;
  allergies: string;
  notes: string;
  menu_changes: {
    sort_order: number;
    section: string;
    original_dish: string;
    replacement_dish: string;
    reason: string;
  }[];
}

export interface ParserAllergyTemplate {
  id: string;
  keyword: string;
  replacement_rule: string;
  affected_dishes?: string[];
}

export interface ParserMenuItem {
  id: string;
  sort_order: number;
  section: string;
  dish_name: string;
  active: boolean;
}

/**
 * Normaliza texto para detección insensible a acentos y mayúsculas
 */
function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/**
 * Cruza las notas/alergias de una mesa con el catálogo de platillos y plantillas de alergias
 */
export function applyAllergyRules(
  rawNotes: string,
  templates: ParserAllergyTemplate[],
  menuItems: ParserMenuItem[]
): {
  cleanAllergies: string;
  changes: ParsedComanda["menu_changes"];
} {
  const normalizedNotes = normalizeText(rawNotes);
  if (!normalizedNotes.trim()) {
    return { cleanAllergies: "", changes: [] };
  }

  const detectedLabels: string[] = [];
  const changes: ParsedComanda["menu_changes"] = [];

  for (const tpl of templates) {
    const keyNorm = normalizeText(tpl.keyword);
    if (!keyNorm) continue;

    if (normalizedNotes.includes(keyNorm)) {
      detectedLabels.push(tpl.keyword.toUpperCase());

      const affected = (tpl.affected_dishes || []).map(normalizeText);
      for (const dish of menuItems.filter((m) => m.active)) {
        const dishNorm = normalizeText(dish.dish_name);
        const isAffected =
          affected.length > 0
            ? affected.some((a) => dishNorm.includes(a))
            : dishNorm.includes(keyNorm);

        if (isAffected) {
          changes.push({
            sort_order: dish.sort_order,
            section: dish.section,
            original_dish: dish.dish_name,
            replacement_dish: tpl.replacement_rule,
            reason: tpl.keyword,
          });
        }
      }
    }
  }

  // Si no coincidió con plantilla pero hay palabras clave médicas/dietéticas en notas
  if (
    detectedLabels.length === 0 &&
    /(alerg|sin |no come|vegan|vegetari|celiac|gluten|lactos|marisc|camaron|cerdo|nueces|embaraz)/i.test(
      normalizedNotes
    )
  ) {
    detectedLabels.push(rawNotes.trim());
  }

  return {
    cleanAllergies: Array.from(new Set(detectedLabels)).join(" // "),
    changes,
  };
}

/**
 * Extrae reservas estructuradas desde el texto plano de un PDF de OpenTable
 */
export function parseOpenTableText(
  rawPdfText: string,
  templates: ParserAllergyTemplate[] = [],
  menuItems: ParserMenuItem[] = []
): ParsedComanda[] {
  const lines = rawPdfText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const results: ParsedComanda[] = [];
  const timeRegex =
    /\b(\d{1,2}:\d{2}\s*(?:AM|PM|a\.?\s*m\.?|p\.?\s*m\.?)?)\b/i;
  const paxRegex =
    /\b(\d{1,2})\s*(?:pax|guests?|personas?|comensales?|covers?)?\b/i;
  const tableRegex = /\b(?:mesa|table|m)\s*[:#-]?\s*(\d{1,3}[A-Z]?)\b/i;

  let currentBlock: string[] = [];

  const flushBlock = (block: string[], idx: number) => {
    if (block.length === 0) return;
    const joined = block.join(" · ");
    const timeMatch = joined.match(timeRegex);
    if (!timeMatch) return;

    const reservation_time = timeMatch[1].replace(/\s+/g, " ").trim();

    const withoutTime = joined.replace(timeMatch[0], " ");
    const tableMatch = withoutTime.match(tableRegex);
    const table_number = tableMatch ? tableMatch[1] : "";

    const withoutTable = tableMatch
      ? withoutTime.replace(tableMatch[0], " ")
      : withoutTime;
    const paxMatch = withoutTable.match(paxRegex);
    const pax = paxMatch
      ? Math.min(Math.max(parseInt(paxMatch[1], 10), 1), 24)
      : 2;

    const guestCandidate =
      block
        .map((l) =>
          l
            .replace(timeRegex, "")
            .replace(tableRegex, "")
            .replace(/\b\d+\s*(pax|guests?|personas?)\b/gi, "")
            .replace(/[•|·-]/g, " ")
            .trim()
        )
        .find((l) => /[a-zA-ZáéíóúÁÉÍÓÚñÑ]{2,}/.test(l)) || "Sin nombre";

    const notesParts = block.slice(1).filter((l) => l !== guestCandidate);
    const notes = notesParts.join(" // ");

    const isPreferente = /preferente|local|externo/i.test(joined);
    const roomMatch = joined.match(
      /\b(?:hab|room|cuarto)\s*[:#-]?\s*(\d{3,5})\b/i
    );

    const { cleanAllergies, changes } = applyAllergyRules(
      `${guestCandidate} ${notes}`,
      templates,
      menuItems
    );

    results.push({
      folio: `OT-${String(idx + 1).padStart(2, "0")}`,
      reservation_time,
      guest_name: guestCandidate.slice(0, 60),
      pax,
      table_number,
      category: isPreferente ? "PREFERENTE" : "HUÉSPED XCARET",
      room_number: roomMatch ? roomMatch[1] : "",
      allergies: cleanAllergies,
      notes,
      menu_changes: changes,
    });
  };

  let blockIndex = 0;
  for (const line of lines) {
    if (timeRegex.test(line) && currentBlock.length > 0) {
      flushBlock(currentBlock, blockIndex++);
      currentBlock = [line];
    } else {
      currentBlock.push(line);
    }
  }
  flushBlock(currentBlock, blockIndex);

  return results;
}
