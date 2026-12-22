import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import {
  extractAllergyTriggers,
  sanitizeAllergyText,
  sanitizeCelebrationText,
} from "@/lib/allergyResolver";
import {
  buildDeterministicReservationId,
  cleanWaiterValue,
  sanitizeOpenTablePax,
} from "@/lib/closureNormalizer";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";
import {
  extractOpenTablePdfData,
  matchesOpenTableHeaderTotals,
  type DeterministicOpenTableReservation,
} from "@/lib/openTableParser";
import {
  resolveMenuChangesWithAI,
  type ResolverAllergyTemplate,
  type ResolverMenuItem,
} from "@/lib/resolve-menu-changes";
import { DEFAULT_TIMEZONE, getTodayInTimeZone } from "@/lib/timezone";

interface IncomingAllergyTemplate {
  keyword: string;
  changes_map: Record<string, string>;
}

interface GeminiParsedReservation {
  folio?: string;
  reservation_time: string;
  guest_name: string;
  pax: number;
  table_number?: string;
  category?: string;
  discount_percent?: number;
  room_number?: string;
  waiter?: string;
  bebida?: string;
  barra?: string;
  allergies?: string;
  celebrations?: string;
  notes?: string;
}

interface MergedOpenTableReservation {
  folio?: string;
  reservation_time: string;
  guest_name: string;
  pax: number;
  table_number: string;
  category: string;
  discount_percent: number;
  vip_tags: string[];
  room_number: string;
  waiter: string;
  bebida: string;
  barra: string;
  allergies: string;
  celebrations: string;
  notes: string;
  explicit_beverage_amount: number;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function withAsteriskPrefix(text: string): string {
  const clean = text.trim();
  if (!clean) return "";
  return clean.startsWith("*") ? clean : `* ${clean}`;
}

function matchAllergiesToTemplates(
  allergiesRaw: string,
  templates: IncomingAllergyTemplate[]
): {
  menu_changes: Array<{
    original_dish: string;
    replacement_dish: string;
    sort_order: number;
  }>;
  guest_profiles: Array<{
    guest_label: string;
    allergy: string;
    changes: Array<{
      sort_order: number;
      original_dish: string;
      replacement_dish: string;
    }>;
  }>;
} {
  const cleanAllergies = allergiesRaw.trim();
  if (!cleanAllergies || templates.length === 0) {
    return { menu_changes: [], guest_profiles: [] };
  }

  const segments = cleanAllergies
    .split(/[\/,;\n]+|\s+y\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);

  const matchedTemplates: Array<{
    segment: string;
    tpl: IncomingAllergyTemplate;
  }> = [];

  for (const seg of segments) {
    const normSeg = normalizeText(seg);
    const found = templates.find((t) => {
      const triggers = extractAllergyTriggers(t.keyword);
      if (triggers.length === 0) return false;
      if (triggers.some((tr) => tr.length >= 3 && new RegExp(`(?:^|\\s)${tr.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")}(?:\\s|$)`).test(normSeg))) return true;
      const kw = triggers[0];
      if (
        (kw.includes("gluten") || kw.includes("celiac")) &&
        (normSeg.includes("gluten") || normSeg.includes("celiac"))
      )
        return true;
      if (
        (kw.includes("lacteo") || kw.includes("lactosa")) &&
        (normSeg.includes("lacteo") ||
          normSeg.includes("lactosa") ||
          normSeg.includes("leche") ||
          normSeg.includes("dairy"))
      )
        return true;
      if (
        (kw.includes("marisco") || kw.includes("crustaceo")) &&
        (normSeg.includes("marisco") ||
          normSeg.includes("crustaceo") ||
          normSeg.includes("camaron") ||
          normSeg.includes("shellfish"))
      )
        return true;
      if (
        kw.includes("cerdo") &&
        (normSeg.includes("cerdo") || normSeg.includes("pork"))
      )
        return true;
      if (
        kw.includes("nueces") &&
        (normSeg.includes("nuez") ||
          normSeg.includes("nueces") ||
          normSeg.includes("frutos secos") ||
          normSeg.includes("nuts"))
      )
        return true;
      return false;
    });

    if (found) {
      matchedTemplates.push({ segment: seg, tpl: found });
    }
  }

  if (matchedTemplates.length === 0) {
    return { menu_changes: [], guest_profiles: [] };
  }

  const combinedMap = new Map<string, string>();
  const guestProfiles = matchedTemplates.map(({ segment, tpl }, idx) => {
    const changes = Object.entries(tpl.changes_map || {}).map(
      ([dish, rep], cIdx) => {
        const formattedRep = withAsteriskPrefix(rep);
        const existing = combinedMap.get(dish);
        if (!existing) {
          combinedMap.set(dish, formattedRep);
        } else if (!existing.includes(formattedRep)) {
          combinedMap.set(dish, `${existing} / ${formattedRep}`);
        }
        return {
          sort_order: cIdx + 1,
          original_dish: dish,
          replacement_dish: formattedRep,
        };
      }
    );

    return {
      guest_label: `Huésped ${idx + 1}`,
      allergy: segment,
      changes,
    };
  });

  const menuChanges = Array.from(combinedMap.entries()).map(
    ([original_dish, replacement_dish], idx) => ({
      sort_order: idx + 1,
      original_dish,
      replacement_dish,
    })
  );

  return { menu_changes: menuChanges, guest_profiles: guestProfiles };
}

function cleanGuestName(raw: string): string {
  return raw
    .replace(/^(?:sr\.?|sra\.?|mr\.?|mrs\.?|ms\.?|dr\.?|dra\.?)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTime24(raw?: string): string {
  const s = (raw ?? "").trim();
  if (!s) return "18:00";
  const ampm = s.match(/(\d{1,2}):(\d{2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = ampm[2];
    const isPm = /p/i.test(ampm[3]);
    if (isPm && h < 12) h += 12;
    if (!isPm && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${m}`;
  }
  const hhmm = s.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) return `${String(Number(hhmm[1])).padStart(2, "0")}:${hhmm[2]}`;
  return "18:00";
}

export async function POST(req: NextRequest) {
  try {
    let pdfBytes: Uint8Array | null = null;
    let pdfBase64 = "";
    let allergyTemplates: IncomingAllergyTemplate[] = [];
    let menuItems: ResolverMenuItem[] = [];

    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      const rawTemplates = formData.get("allergyTemplates");
      const rawMenu = formData.get("menuItems");
      if (typeof rawTemplates === "string" && rawTemplates.trim()) {
        try {
          allergyTemplates = JSON.parse(
            rawTemplates
          ) as IncomingAllergyTemplate[];
        } catch {
          allergyTemplates = [];
        }
      }
      if (typeof rawMenu === "string" && rawMenu.trim()) {
        try {
          menuItems = JSON.parse(rawMenu) as ResolverMenuItem[];
        } catch {
          menuItems = [];
        }
      }
      if (file instanceof File) {
        const arrayBuf = await file.arrayBuffer();
        pdfBytes = new Uint8Array(arrayBuf);
        pdfBase64 = Buffer.from(arrayBuf).toString("base64");
      }
    } else {
      const body = (await req.json()) as {
        pdfBase64?: string;
        allergyTemplates?: IncomingAllergyTemplate[];
        menuItems?: ResolverMenuItem[];
      };
      pdfBase64 = body.pdfBase64 ?? "";
      if (pdfBase64) {
        pdfBytes = new Uint8Array(Buffer.from(pdfBase64, "base64"));
      }
      allergyTemplates = body.allergyTemplates ?? [];
      menuItems = body.menuItems ?? [];
    }

    const fallbackLocalDate = getTodayInTimeZone(DEFAULT_TIMEZONE);
    const currentYear = Number(fallbackLocalDate.slice(0, 4)) || 2026;

    if (!pdfBase64 || !pdfBytes) {
      return NextResponse.json(
        { error: "No se recibió el archivo PDF." },
        { status: 400 }
      );
    }

    // 1. Extracción determinista sobre el texto real del PDF (ignorando 100% file.name)
    let extracted: Awaited<ReturnType<typeof extractOpenTablePdfData>> | null =
      null;
    try {
      extracted = await extractOpenTablePdfData(pdfBytes, currentYear);
    } catch (pdfErr) {
      console.warn("[parse-opentable] Falló extracción pdfjs:", pdfErr);
    }

    const deterministicActive: DeterministicOpenTableReservation[] = (
      extracted?.deterministicReservations ?? []
    ).filter((r) => r.status === "SENTADA");

    const catalogText =
      allergyTemplates.length > 0
        ? `\nCATÁLOGO DE PLANTILLAS DE ALERGIAS DISPONIBLES:\n${allergyTemplates
            .map((t) => `- ${t.keyword}`)
            .join("\n")}`
        : "";

    const headerHint = extracted?.header.serviceDate
      ? `Fecha detectada en encabezado Página 1: ${extracted.header.serviceDate} (${extracted.header.headerTotalGroups ?? "?"} grupos, ${extracted.header.headerTotalPax ?? "?"} comensales).`
      : `Año de referencia en Cancún: ${currentYear}.`;

    const cleanedTextPromptSection = extracted?.cleanedTextForAI
      ? `\nTEXTO PRE-PROCESADO DEL PDF (SIN HISTORIALES DE VISITAS PASADAS):\n${extracted.cleanedTextForAI.slice(0, 28000)}\n`
      : "";

    let geminiServiceDate = "";
    let geminiSummary = "";
    let geminiReportedTotalPax: number | null = null;
    let geminiReservations: GeminiParsedReservation[] = [];

    if (process.env.GEMINI_API_KEY) {
      try {
        const prompt = `
Eres el sistema operativo de alta gastronomía de Le Chique (Guía Michelin, Riviera Maya).
Analiza este reporte de OpenTable de Le Chique y extrae la fecha oficial del encabezado de Página 1 y TODAS las reservaciones activas del turno.

CONTEXTO DEL ENCABEZADO:
${headerHint}

REGLAS ESTRICTAS DE OPENTABLE LE CHIQUE:
1. "service_date": OBLIGATORIO en formato ISO "YYYY-MM-DD". Léelo ÚNICAMENTE del encabezado superior de la Página 1 ("OpenTable <día_semana>, <día> de <mes>" y "Le Chique <día> <d> de <mes_corto>"). IGNORA cualquier "Fecha:" escrita dentro de las notas individuales de los huéspedes. Obtén el año de las fechas cortas de estatus ("Reservado DD/MM/YY", ej. "26" -> "2026", fallback ${currentYear}).
2. CORTAR HISTORIALES ANTIGUOS: En "Notas generales", ignora cualquier bitácora de años o meses pasados ("04 mayo 26", "20/05/25", "18 Mayo 24", "2da visita", etc.). Usa SOLO el primer bloque superior correspondiente a la visita de hoy.
3. Extrae TODAS las reservaciones activas (no canceladas ni no-show). Verifica que el conteo coincida con los grupos y comensales del encabezado:
   - "reservation_time": hora de la reserva (ej. "5:56 p.m.", "6:00 p.m.", "7:30 p.m.").
   - "pax": entero exacto > 0 de comensales de la mesa (NUNCA confundir con número de mesa "10", "20", "30", "40", "50").
   - "guest_name": nombre limpio del huésped sin "Sr."/"Sra.".
   - "table_number": mesa exacta ("10", "11", "12", "14", "20", "21", "30", "40", "41", "50", "51", "52", "53", "Priv", "Chef") o "".
   - "allergies": desde "Preferencias de comida y bebida" + campo "Alergias:" de "Notas de la visita" (ignora "No mencionan", "Sin alergias", "N/A").
   - "celebrations": SOLO si esa misma fila festeja realmente Cumpleanos, Aniversario, Luna de miel, Compromiso, Boda o Graduacion (NUNCA pongas VIP, Primera visita, Blue Diamond ni copies de otra mesa; si no celebra nada pon ""). Lee desde "Eventos especiales", "Solicitudes del cliente" y "Celebración:" (ignora "ninguna", "No mencionan").
   - "category": "CASA DE LA PLAYA" si dice CDLP/Casa de la Playa, "EXTERNO" si Habitación dice externos, "PREFERENTE" si dice MDC 25%, o "HUÉSPED XCARET".
   - "discount_percent": 25 si dice "MDC 25%", o 0.
   - "room_number": número de habitación (ej. "5603", "2422", "externos") o "".
   - "waiter": mesero de la visita actual si aparece (ej. "Ruben", "Alexis", "Antonio", "Azuri", "Martin", "Paul", "Allan", "Kike") o "".
   - "bebida": consumo en campo "Bebida:" de la visita actual o "".
   - "barra": consumo en campo "Barra:" de la visita actual o "".
   - "notes": etiquetas VIP ("BLUE DIAMOND", "APAPAXOA", "SOCIOS PLATA", "DIAMANTE AZUL", "Alert the Manager", "MDC 25%"), prepagos "AUT ... $monto" y notas administrativas.${catalogText}
${cleanedTextPromptSection}`;

        const response = await generateWithFallback({
          contents: [
            {
              inlineData: {
                mimeType: "application/pdf",
                data: pdfBase64,
              },
            },
            prompt,
          ],
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                service_date: { type: Type.STRING },
                service_summary: { type: Type.STRING },
                pdf_reported_total_pax: { type: Type.INTEGER },
                reservations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      folio: { type: Type.STRING },
                      reservation_time: { type: Type.STRING },
                      guest_name: { type: Type.STRING },
                      pax: { type: Type.INTEGER },
                      table_number: { type: Type.STRING },
                      category: { type: Type.STRING },
                      discount_percent: { type: Type.INTEGER },
                      room_number: { type: Type.STRING },
                      waiter: { type: Type.STRING },
                      bebida: { type: Type.STRING },
                      barra: { type: Type.STRING },
                      allergies: { type: Type.STRING },
                      celebrations: { type: Type.STRING },
                      notes: { type: Type.STRING },
                    },
                    required: [
                      "reservation_time",
                      "guest_name",
                      "pax",
                      "table_number",
                      "allergies",
                      "celebrations",
                      "category",
                      "room_number",
                    ],
                  },
                },
              },
              required: ["service_date", "reservations"],
            },
          },
        });

        const parsed = JSON.parse(
          response.text || '{"service_date":"","reservations":[]}'
        ) as {
          service_date?: string;
          service_summary?: string;
          pdf_reported_total_pax?: number;
          reservations?: GeminiParsedReservation[];
        };

        geminiServiceDate = (parsed.service_date ?? "").trim();
        geminiSummary = parsed.service_summary ?? "";
        geminiReportedTotalPax = Number(parsed.pdf_reported_total_pax || 0) || null;
        geminiReservations = parsed.reservations ?? [];
      } catch (aiErr) {
        if (deterministicActive.length === 0) {
          throw aiErr;
        }
        console.warn(
          "[parse-opentable] Gemini falló; usando parser determinista OpenTable:",
          aiErr
        );
      }
    }

    // Prioridad absoluta: Fecha del encabezado Página 1 -> Fecha Gemini -> Fecha local Cancún
    // PROHIBIDO usar file.name
    const serviceDate = extracted?.header.isOpenTableReport
      ? extracted.header.serviceDate || fallbackLocalDate
      : /^\d{4}-\d{2}-\d{2}$/.test(geminiServiceDate)
        ? geminiServiceDate
        : fallbackLocalDate;

    const VALID_LE_CHIQUE_TABLES = new Set([
      "10",
      "11",
      "12",
      "14",
      "20",
      "21",
      "30",
      "40",
      "41",
      "50",
      "51",
      "52",
      "53",
    ]);

    // Decidir si la espina dorsal determinista coincide mejor con el encabezado
    const expectedGroups = extracted?.header.headerTotalGroups ?? null;
    const deterministicMatchesHeader =
      extracted !== null &&
      matchesOpenTableHeaderTotals(extracted.header, deterministicActive);
    const geminiValidReservations = geminiReservations.filter(
      (reservation) =>
        cleanGuestName(reservation.guest_name ?? "").length > 0 &&
        Number(reservation.pax) > 0
    );
    const geminiMatchesHeader =
      extracted !== null &&
      extracted.header.headerTotalGroups !== null &&
      extracted.header.headerTotalPax !== null &&
      geminiValidReservations.length === extracted.header.headerTotalGroups &&
      geminiValidReservations.reduce(
        (sum, reservation) => sum + Number(reservation.pax),
        0
      ) === extracted.header.headerTotalPax;
    const useDeterministicSpine =
      deterministicMatchesHeader ||
      (!geminiMatchesHeader &&
        (geminiReservations.length === 0 ||
          deterministicActive.length >= geminiValidReservations.length));

    const isSameGuestAndSlot = (
      nameA: string,
      timeA: string,
      tableA: string,
      nameB: string,
      timeB: string,
      tableB: string
    ): boolean => {
      const cleanA = normalizeText(cleanGuestName(nameA)).replace(/[^a-z0-9\s]/g, " ").trim();
      const cleanB = normalizeText(cleanGuestName(nameB)).replace(/[^a-z0-9\s]/g, " ").trim();
      if (!cleanA || !cleanB) return false;

      const tA = normalizeTime24(timeA);
      const tB = normalizeTime24(timeB);
      const [hA, mA] = tA.split(":").map(Number);
      const [hB, mB] = tB.split(":").map(Number);
      const minsDiff = Math.abs((hA * 60 + mA) - (hB * 60 + mB));
      if (minsDiff > 45) return false;

      const tbA = tableA.trim().toLowerCase();
      const tbB = tableB.trim().toLowerCase();
      if (tbA && tbB && tbA !== "s/m" && tbB !== "s/m" && tbA !== "s/n" && tbB !== "s/n" && tbA !== tbB) {
        return false;
      }

      if (cleanA === cleanB) return true;
      const wordsA = cleanA.split(/\s+/).filter((w) => w.length >= 3);
      const wordsB = cleanB.split(/\s+/).filter((w) => w.length >= 3);
      if (wordsA.length === 0 || wordsB.length === 0) return false;
      const lastA = wordsA[wordsA.length - 1];
      const lastB = wordsB[wordsB.length - 1];
      if (lastA === lastB && lastA.length >= 4) {
        if (wordsA.length === 1 || wordsB.length === 1 || wordsA[0] === wordsB[0]) {
          return true;
        }
      }
      return false;
    };

    const findDetMatch = (gName: string, gTime: string, table: string) =>
      deterministicActive.find((d) =>
        isSameGuestAndSlot(gName, gTime, table, d.guest_name, d.reservation_time, d.table_number)
      );

    const findGeminiMatch = (det: DeterministicOpenTableReservation) =>
      geminiReservations.find((g) =>
        isSameGuestAndSlot(
          det.guest_name,
          det.reservation_time,
          det.table_number,
          g.guest_name ?? "",
          g.reservation_time ?? "",
          g.table_number ?? ""
        )
      );

    const mergedFromSource: MergedOpenTableReservation[] = useDeterministicSpine
      ? deterministicActive.map((det) => {
          const gm = findGeminiMatch(det);
          const tableVal = det.table_number || gm?.table_number || "";
          const roomVal = det.room_number || gm?.room_number || "";
          return {
            folio: gm?.folio,
            reservation_time: det.reservation_time || gm?.reservation_time || "18:00",
            guest_name: det.guest_name || cleanGuestName(gm?.guest_name ?? ""),
            pax: sanitizeOpenTablePax(
              det.pax || gm?.pax,
              tableVal,
              roomVal,
              det.pax || 2
            ),
            table_number: tableVal,
            category: det.category !== "HUÉSPED XCARET" ? det.category : gm?.category || det.category,
            discount_percent: det.discount_percent || Number(gm?.discount_percent) || 0,
            vip_tags: det.vip_tags,
            room_number: roomVal,
            waiter: cleanWaiterValue(det.waiter) || cleanWaiterValue(gm?.waiter),
            bebida: det.bebida || gm?.bebida || "",
            barra: det.barra || gm?.barra || "",
            allergies: sanitizeAllergyText(
              [det.allergies, gm?.allergies].filter(Boolean).join(" // ")
            ),
            celebrations: sanitizeCelebrationText(
              det.celebrations || gm?.celebrations || ""
            ),
            notes: [det.notes, gm?.notes ?? ""]
              .filter(Boolean)
              .filter((v, i, arr) => arr.indexOf(v) === i)
              .join(" · "),
            explicit_beverage_amount: det.explicit_beverage_amount,
          };
        })
      : geminiValidReservations.map((gm) => {
          let tableStr = String(gm.table_number ?? "").trim();
          const firstPaxToken = String(gm.pax ?? "").trim().match(/\d+/);
          let paxNum = firstPaxToken ? parseInt(firstPaxToken[0], 10) : 0;
          if (
            /^[1-9]$/.test(tableStr) &&
            VALID_LE_CHIQUE_TABLES.has(String(paxNum))
          ) {
            const swapped = Number(tableStr);
            tableStr = String(paxNum);
            paxNum = swapped;
          }
          const gClean = cleanGuestName(gm.guest_name ?? "");
          const det = findDetMatch(gClean, gm.reservation_time, tableStr);
          const resolvedTable = tableStr || det?.table_number || "";
          const resolvedRoom = (gm.room_number || det?.room_number || "").trim();
          const finalPax =
            det && det.pax >= 1 && det.pax <= 30
              ? det.pax
              : sanitizeOpenTablePax(paxNum, resolvedTable, resolvedRoom, 2);
          return {
            folio: gm.folio,
            reservation_time: gm.reservation_time || det?.reservation_time || "18:00",
            guest_name: gClean || det?.guest_name || "Mesa Reservada",
            pax: finalPax,
            table_number: resolvedTable,
            category:
              det?.category && det.category !== "HUÉSPED XCARET"
                ? det.category
                : gm.category || det?.category || "HUÉSPED XCARET",
            discount_percent:
              Number(gm.discount_percent) || det?.discount_percent || 0,
            vip_tags: det?.vip_tags ?? [],
            room_number: resolvedRoom,
            waiter: cleanWaiterValue(det?.waiter) || cleanWaiterValue(gm.waiter),
            bebida: (gm.bebida || det?.bebida || "").trim(),
            barra: (gm.barra || det?.barra || "").trim(),
            allergies: sanitizeAllergyText(
              [det?.allergies, gm.allergies].filter(Boolean).join(" // ")
            ),
            celebrations: sanitizeCelebrationText(
              det?.celebrations || gm.celebrations || ""
            ),
            notes: (gm.notes || det?.notes || "").trim(),
            explicit_beverage_amount: det?.explicit_beverage_amount ?? 0,
          };
        });

    const mergedBase: MergedOpenTableReservation[] = useDeterministicSpine
      ? mergedFromSource
      : [
          ...mergedFromSource,
          ...deterministicActive
            .filter(
              (det) =>
                !mergedFromSource.some(
                  (reservation) =>
                    normalizeText(reservation.guest_name) ===
                      normalizeText(det.guest_name) ||
                    (det.table_number &&
                      reservation.table_number.toLowerCase() ===
                        det.table_number.toLowerCase())
                )
            )
            .map((det) => ({
              reservation_time: det.reservation_time,
              guest_name: det.guest_name,
              pax: det.pax,
              table_number: det.table_number,
              category: det.category,
              discount_percent: det.discount_percent,
              vip_tags: det.vip_tags,
              room_number: det.room_number,
              waiter: det.waiter,
              bebida: det.bebida,
              barra: det.barra,
              allergies: det.allergies,
              celebrations: det.celebrations,
              notes: det.notes,
              explicit_beverage_amount: det.explicit_beverage_amount,
            })),
        ];

    const seenKeys = new Set<string>();
    const rawReservations = mergedBase.filter((r) => {
      if (!r.guest_name.trim() || Number(r.pax) <= 0) return false;
      const k = `${normalizeText(r.guest_name)}|${normalizeTime24(r.reservation_time)}|${r.table_number.toLowerCase()}`;
      if (seenKeys.has(k)) return false;
      seenKeys.add(k);
      return true;
    });

    const resolverTemplates: ResolverAllergyTemplate[] = allergyTemplates.map(
      (t) => ({
        keyword: t.keyword,
        changes_map: t.changes_map,
      })
    );

    const resolvedList = await resolveMenuChangesWithAI({
      reservations: rawReservations.map((r, idx) => ({
        id: r.folio || String(idx),
        guest_name: r.guest_name,
        pax: Number(r.pax) || 2,
        allergies: r.allergies,
        table_number: r.table_number ?? "",
      })),
      allergyTemplates: resolverTemplates,
      menuItems,
    });

    const usedIds = new Set<string>();
    const enrichedReservations = rawReservations.map((r, idx) => {
      const paxVal = sanitizeOpenTablePax(r.pax, r.table_number, r.room_number, 2);
      const tableVal = (r.table_number ?? "").trim();
      const paxReviewFlag = paxVal >= 10 && /^\d$/.test(tableVal);
      const guestClean = r.guest_name.trim() || "Mesa Reservada";
      const horaClean = normalizeTime24(r.reservation_time);
      const [hh, mm] = horaClean.split(":").map(Number);
      const turnoLower: "comida" | "cena" =
        (hh || 18) * 60 + (mm || 0) < 17 * 60 + 30 ? "comida" : "cena";
      const shiftUpper = turnoLower === "comida" ? "COMIDA" : "CENA";

      const allergyClean = (r.allergies ?? "").trim();
      const allergyArray = allergyClean
        ? allergyClean
            .split(/\/\/|,/)
            .map((x) => sanitizeAllergyText(x))
            .filter(Boolean)
        : [];

      let menuChanges: Array<{
        original_dish: string;
        replacement_dish: string;
        sort_order?: number;
      }> = [];
      let guestProfiles: Array<{
        guest_label: string;
        allergy: string;
        changes: Array<{
          sort_order: number;
          original_dish: string;
          replacement_dish: string;
        }>;
      }> = [];

      if (allergyClean) {
        const resMatch = resolvedList[idx];
        if (
          resMatch &&
          (resMatch.menu_changes.length > 0 || resMatch.guest_profiles.length > 0)
        ) {
          menuChanges = resMatch.menu_changes;
          guestProfiles = resMatch.guest_profiles;
        } else {
          const fallbackMatched = matchAllergiesToTemplates(
            allergyClean,
            allergyTemplates
          );
          menuChanges = fallbackMatched.menu_changes;
          guestProfiles = fallbackMatched.guest_profiles;
        }
      }

      let stableId = buildDeterministicReservationId(
        serviceDate,
        horaClean,
        tableVal,
        guestClean
      );
      if (usedIds.has(stableId)) {
        let counter = 2;
        while (
          usedIds.has(
            buildDeterministicReservationId(
              serviceDate,
              horaClean,
              tableVal,
              guestClean,
              counter
            )
          )
        ) {
          counter += 1;
        }
        stableId = buildDeterministicReservationId(
          serviceDate,
          horaClean,
          tableVal,
          guestClean,
          counter
        );
      }
      usedIds.add(stableId);

      return {
        id: stableId,
        rowKey: stableId,
        rowIndex: idx,
        folio: r.folio || `OT-${serviceDate.replaceAll("-", "").slice(2)}-${String(idx + 1).padStart(2, "0")}`,
        fecha: serviceDate,
        service_date: serviceDate,
        nombre: guestClean,
        huesped: guestClean,
        guest_name: guestClean,
        guestName: guestClean,
        pax: paxVal,
        party_size: paxVal,
        partySize: paxVal,
        covers: paxVal,
        hora: horaClean,
        time: horaClean,
        reservation_time: horaClean,
        turno: turnoLower,
        shift: shiftUpper,
        mesa: tableVal,
        table: tableVal,
        table_number: tableVal,
        habitacion: r.room_number,
        room: r.room_number,
        room_number: r.room_number,
        mesero: r.waiter,
        waiter: r.waiter,
        descuento: r.discount_percent,
        discount_percent: r.discount_percent,
        bebida: r.bebida,
        bebida_monto: r.explicit_beverage_amount,
        explicit_beverage_amount: r.explicit_beverage_amount,
        barra: r.barra,
        vip_tags: r.vip_tags,
        categoria: r.category,
        category: r.category,
        alergias: allergyClean,
        allergies: allergyClean,
        alergias_limpias: allergyArray,
        celebracion: r.celebrations,
        celebraciones: r.celebrations,
        celebration: r.celebrations,
        celebrations: r.celebrations,
        notas: r.notes,
        notes: r.notes,
        pax_review_flag: paxReviewFlag,
        menu_changes: menuChanges,
        guest_profiles: guestProfiles,
      };
    });

    const calculatedTotalPax = enrichedReservations.reduce(
      (acc, r) => acc + Number(r.pax || 0),
      0
    );
    const pdfReportedTotalPax =
      extracted?.header.headerTotalPax ?? geminiReportedTotalPax;
    const paxMismatchWarning =
      (expectedGroups !== null &&
        enrichedReservations.length !== expectedGroups) ||
      (pdfReportedTotalPax !== null &&
        calculatedTotalPax !== pdfReportedTotalPax)
        ? `Revisa grupos/PAX: OpenTable reporta ${expectedGroups ?? "?"} grupos y ${pdfReportedTotalPax ?? "?"} PAX; se procesaron ${enrichedReservations.length} mesas y ${calculatedTotalPax} PAX.`
        : null;

    return NextResponse.json({
      service_date: serviceDate,
      service_summary: geminiSummary,
      header_total_groups: extracted?.header.headerTotalGroups ?? null,
      pdf_reported_total_pax: pdfReportedTotalPax,
      calculated_total_pax: calculatedTotalPax,
      pax_mismatch_warning: paxMismatchWarning,
      comandas: enrichedReservations,
      comandas_data: enrichedReservations,
      reservas: enrichedReservations,
      reservations: enrichedReservations,
    });
  } catch (error) {
    console.error("Error en parse-opentable:", error);
    const status = error instanceof GeminiClientError ? error.status : 500;
    return NextResponse.json(
      {
        error: formatGeminiErrorMessage(error),
      },
      { status }
    );
  }
}
