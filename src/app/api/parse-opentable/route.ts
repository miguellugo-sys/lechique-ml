import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import { sanitizeAllergyText } from "@/lib/allergyResolver";
import {
  DEFAULT_TIMEZONE,
  extractDateFromFilename,
  getTodayInTimeZone,
} from "@/lib/timezone";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";
import {
  resolveMenuChangesWithAI,
  type ResolverAllergyTemplate,
  type ResolverMenuItem,
} from "@/lib/resolve-menu-changes";

interface IncomingAllergyTemplate {
  keyword: string;
  changes_map: Record<string, string>;
}

interface ParsedReservation {
  folio?: string;
  reservation_time: string;
  guest_name: string;
  pax: number;
  table_number?: string;
  category?: string;
  room_number?: string;
  allergies?: string;
  celebrations?: string;
  notes?: string;
  menu_changes?: Array<{
    original_dish: string;
    replacement_dish: string;
    sort_order?: number;
  }>;
  guest_profiles?: Array<{
    guest_label: string;
    allergy: string;
    changes: Array<{
      sort_order: number;
      original_dish: string;
      replacement_dish: string;
    }>;
  }>;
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
      const kw = normalizeText(t.keyword.trim());
      if (!kw) return false;
      if (normSeg.includes(kw)) return true;
      // Coincidencia semántica básica para variantes comunes
      if (kw === "no cerdo" && (normSeg.includes("cerdo") || normSeg.includes("pork"))) {
        return true;
      }
      if (
        kw === "camaron" &&
        (normSeg.includes("camaron") || normSeg.includes("shrimp"))
      ) {
        return true;
      }
      if (
        kw === "no gluten" &&
        (normSeg.includes("gluten") || normSeg.includes("celiac"))
      ) {
        return true;
      }
      if (
        kw === "vegetariano" &&
        (normSeg.includes("vegetarian") || normSeg.includes("vegan"))
      ) {
        return true;
      }
      if (
        kw === "nada de mar" &&
        (normSeg.includes("marisco") ||
          normSeg.includes("pescado") ||
          normSeg.includes("shellfish") ||
          normSeg.includes("seafood"))
      ) {
        return true;
      }
      return false;
    });

    if (found) {
      matchedTemplates.push({ segment: seg, tpl: found });
    }
  }

  if (matchedTemplates.length === 0) {
    return { menu_changes: [], guest_profiles: [] };
  }

  const dishChangesMap = new Map<string, string[]>();
  const guestProfiles: Array<{
    guest_label: string;
    allergy: string;
    changes: Array<{
      sort_order: number;
      original_dish: string;
      replacement_dish: string;
    }>;
  }> = [];

  matchedTemplates.forEach(({ segment, tpl }, idx) => {
    const gpChanges: Array<{
      sort_order: number;
      original_dish: string;
      replacement_dish: string;
    }> = [];

    let dishIdx = 1;
    for (const [dishName, rep] of Object.entries(tpl.changes_map ?? {})) {
      const cleanRep = withAsteriskPrefix(rep);
      if (!cleanRep) continue;
      gpChanges.push({
        sort_order: dishIdx,
        original_dish: dishName,
        replacement_dish: cleanRep,
      });

      const list = dishChangesMap.get(dishName) ?? [];
      list.push(
        matchedTemplates.length > 1
          ? `${cleanRep.replace(/^\*\s*/, "")} (${tpl.keyword})`
          : cleanRep
      );
      dishChangesMap.set(dishName, list);
      dishIdx += 1;
    }

    guestProfiles.push({
      guest_label: `Comensal ${idx + 1}`,
      allergy: segment,
      changes: gpChanges,
    });
  });

  const menuChanges = Array.from(dishChangesMap.entries()).map(
    ([dishName, reps], idx) => ({
      sort_order: idx + 1,
      original_dish: dishName,
      replacement_dish:
        reps.length > 1 ? `* ${reps.join(" / ")}` : withAsteriskPrefix(reps[0]),
    })
  );

  return { menu_changes: menuChanges, guest_profiles: guestProfiles };
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    let pdfBase64 = "";
    let allergyTemplates: IncomingAllergyTemplate[] = [];
    let menuItems: ResolverMenuItem[] = [];
    let fileName = "";
    let clientTimeZone = DEFAULT_TIMEZONE;
    let clientLocalDate = "";

    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      const rawFileName = formData.get("fileName");
      const rawTemplates = formData.get("allergyTemplates");
      const rawMenu = formData.get("menuItems");
      const rawTz = formData.get("clientTimeZone");
      const rawLocalDate = formData.get("clientLocalDate");

      if (typeof rawTz === "string" && rawTz.trim()) {
        clientTimeZone = rawTz.trim();
      }
      if (
        typeof rawLocalDate === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(rawLocalDate.trim())
      ) {
        clientLocalDate = rawLocalDate.trim();
      }
      fileName =
        typeof rawFileName === "string" && rawFileName.trim()
          ? rawFileName.trim()
          : file instanceof File
            ? file.name
            : "";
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
        pdfBase64 = Buffer.from(arrayBuf).toString("base64");
      }
    } else {
      const body = (await req.json()) as {
        pdfBase64?: string;
        allergyTemplates?: IncomingAllergyTemplate[];
        menuItems?: ResolverMenuItem[];
        fileName?: string;
        clientTimeZone?: string;
        clientLocalDate?: string;
      };
      pdfBase64 = body.pdfBase64 ?? "";
      allergyTemplates = body.allergyTemplates ?? [];
      menuItems = body.menuItems ?? [];
      fileName = body.fileName ?? "";
      if (body.clientTimeZone?.trim()) {
        clientTimeZone = body.clientTimeZone.trim();
      }
      if (
        body.clientLocalDate &&
        /^\d{4}-\d{2}-\d{2}$/.test(body.clientLocalDate.trim())
      ) {
        clientLocalDate = body.clientLocalDate.trim();
      }
    }
    const fallbackLocalDate =
      clientLocalDate || getTodayInTimeZone(clientTimeZone);

    if (!pdfBase64) {
      return NextResponse.json(
        { error: "No se recibió el archivo PDF." },
        { status: 400 }
      );
    }

    const catalogText =
      allergyTemplates.length > 0
        ? `\nCATÁLOGO DE PLANTILLAS DE ALERGIAS DISPONIBLES:\n${allergyTemplates
            .map((t) => `- ${t.keyword}`)
            .join("\n")}`
        : "";

    const currentYear = Number(fallbackLocalDate.slice(0, 4)) || 2026;
    const prompt = `
Eres el sistema operativo de alta gastronomía de Le Chique (Guía Michelin, Riviera Maya).
Analiza este reporte PDF real de OpenTable de Le Chique y extrae la fecha exacta del servicio y TODAS las reservaciones con precisión absoluta.

REGLAS ESTRICTAS PARA EL REPORTE OPENTABLE DE LE CHIQUE:
0. "service_date": OBLIGATORIO en formato ISO "YYYY-MM-DD" (ej. "2026-12-04"). Lee la fecha exacta del encabezado o portada del reporte de OpenTable (ej. "Viernes, 4 de diciembre de 2026" -> "2026-12-04"). Si el PDF no especifica el año, asume ${currentYear}.
1. Cada reserva real empieza con Hora + PAX (ej. "6:00 p.m. 2", "7:00 p.m. 2", "7:30 p.m. 4", "8:00 p.m. 2"), seguido del nombre completo del titular de la reserva y el número de mesa que aparece justo debajo/al lado (ej. "50", "51", "20", "40", "11", "14", "12", "30", "41", "21").
   - NUNCA crees una reserva a partir de textos dentro de las notas como "*Hora:* 6:00 hrs.", fechas de creación o códigos PMS, y NUNCA dupliques reservas.
2. "reservation_time": hora exacta (ej. "6:00 p.m.", "7:00 p.m.", "7:30 p.m.", "8:00 p.m.").
3. "guest_name": nombre completo del titular de la reserva.
4. "pax": SIEMPRE el número entero de comensales/personas de la reserva (generalmente entre 1 y 12, rara vez mayor).
   - ESTRUCTURA DE COLUMNAS OPENTABLE: En el reporte PDF aparecen la hora, el número de PAX (comensales) y el número de mesa ("table_number").
   - "table_number" es el identificador de la mesa en el plano de Le Chique (números de dos dígitos como "10", "11", "12", "14", "20", "21", "30", "40", "41", "50", "51", "52", "53", o etiquetas como "Chef", "Priv").
   - NUNCA tomes un número de mesa ("10", "20", "30", "40", "50", etc.) como "pax", ni pongas "1" como número de mesa si en el PDF aparece "10" junto a "1" comensal ("1 PAX en Mesa 10" -> pax: 1, table_number: "10").
5. "table_number": número o etiqueta exacta de la mesa en el plano de Le Chique (ej. "10", "11", "14", "20", "30", "40", "50", "Chef", "Priv"). Si no aparece, "".
5b. "pdf_reported_total_pax": entero opcional si el encabezado o resumen del reporte de OpenTable indica el total de comensales/PAX del turno (ej. 32). Si no aparece explícito, omítelo o pon 0.
6. "allergies": ÚNICAMENTE restricciones alimentarias o alergias reales que vengan bajo "Preferencias de comida y bebida" (ej. "1 no come cerdo", "1 alergia a camaron crudo", "sin gluten", "vegetariano").
   - PROHIBIDO incluir en "allergies" notas de "PMS:", "Celebración:", "Luna de miel", "Eventos especiales", "ligas de pago", "excepción de que pague", "Waiver", "LP. AUT", "SIN ALERGIAS", "NO MENCIONA" o "N/A".
   - Si no hay restricción alimentaria real, deja "allergies" completamente vacío ("").
   - JAMÁS inventes ni calcules textos como "24 comensales" o "38 comensales".
7. "celebrations": ÚNICAMENTE lo que venga bajo "Eventos especiales" o "CELEBRACIONES:" (ej. "Aniversario", "Luna de miel", "Cumpleaños"). "Luna de miel" SIEMPRE va aquí y NUNCA en "allergies". Si no hay evento especial, deja "celebrations" vacío ("").
8. "category": "HUÉSPED XCARET" si menciona habitación ("Hab 4460", "Hab 3611") o PMS/huésped, o "PREFERENTE" si es externo/MDC.
9. "room_number": número de habitación si aparece ("4460", "3611"), o "".
10. "notes": ÚNICAMENTE notas administrativas ("PMS: ...", "ligas de pago", "excepción de que pague", "MDC 25%", "LP. AUT", "Waiver ok", "Pendiente waiver", etc.), NUNCA en "allergies".${catalogText}
`;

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
                  room_number: { type: Type.STRING },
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
      reservations?: ParsedReservation[];
    };

    const rawServiceDate = (parsed.service_date ?? "").trim();
    const fileNameDate = extractDateFromFilename(fileName, clientTimeZone);
    const serviceDate =
      fileNameDate ||
      (/^\d{4}-\d{2}-\d{2}$/.test(rawServiceDate)
        ? rawServiceDate
        : fallbackLocalDate);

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

    const seenRawKeys = new Set<string>();
    const rawReservations = (parsed.reservations ?? [])
      .map((r) => {
        const extra = r as unknown as Record<string, unknown>;
        let tableStr = String(
          r.table_number ?? extra.table ?? extra.mesa ?? ""
        ).trim();
        let paxNum = Number(
          r.pax ?? extra.party_size ?? extra.guests ?? extra.comensales ?? 0
        );

        if (
          /^[1-9]$/.test(tableStr) &&
          VALID_LE_CHIQUE_TABLES.has(String(paxNum))
        ) {
          const swappedPax = Number(tableStr);
          tableStr = String(paxNum);
          paxNum = swappedPax;
        }

        const cleanName = String(
          r.guest_name ?? extra.nombre ?? extra.huesped ?? extra.name ?? ""
        )
          .replace(/^(?:sr\.?|sra\.?|mr\.?|mrs\.?|ms\.?)\s+/i, "")
          .replace(/\s+/g, " ")
          .trim();

        return {
          ...r,
          guest_name: cleanName,
          pax: Number.isFinite(paxNum) ? Math.max(0, Math.round(paxNum)) : 0,
          table_number: tableStr,
          allergies: sanitizeAllergyText(r.allergies ?? ""),
        };
      })
      .filter((r) => {
        if (!r.guest_name && r.pax === 0) return false;
        const key = `${r.guest_name.toLowerCase()}|${r.reservation_time}|${r.table_number}`;
        if (seenRawKeys.has(key)) return false;
        seenRawKeys.add(key);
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

    const enrichedReservations = rawReservations.map((r, idx) => {
      const paxVal = Number(r.pax) || 0;
      const tableVal = (r.table_number ?? "").trim();
      const paxReviewFlag = paxVal >= 10 && /^\d$/.test(tableVal);

      if (!r.allergies) {
        return {
          ...r,
          pax_review_flag: paxReviewFlag,
          allergies: "",
          menu_changes: [],
          guest_profiles: [],
        };
      }
      const resMatch = resolvedList[idx];
      if (
        resMatch &&
        (resMatch.menu_changes.length > 0 || resMatch.guest_profiles.length > 0)
      ) {
        return {
          ...r,
          pax_review_flag: paxReviewFlag,
          menu_changes: resMatch.menu_changes,
          guest_profiles: resMatch.guest_profiles,
        };
      }
      const fallbackMatched = matchAllergiesToTemplates(
        r.allergies ?? "",
        allergyTemplates
      );
      return {
        ...r,
        pax_review_flag: paxReviewFlag,
        menu_changes: fallbackMatched.menu_changes,
        guest_profiles: fallbackMatched.guest_profiles,
      };
    });

    const calculatedTotalPax = enrichedReservations.reduce(
      (acc, r) => acc + Number(r.pax || 0),
      0
    );
    const pdfReportedTotalPax = Number(parsed.pdf_reported_total_pax || 0) || null;
    const paxMismatchWarning =
      pdfReportedTotalPax !== null &&
      calculatedTotalPax !== pdfReportedTotalPax
        ? `Revisa PAX: OpenTable reporta ${pdfReportedTotalPax} PAX y se sumaron ${calculatedTotalPax}; verifica mesas con números altos.`
        : null;

    return NextResponse.json({
      service_date: serviceDate,
      service_summary: parsed.service_summary,
      pdf_reported_total_pax: pdfReportedTotalPax,
      calculated_total_pax: calculatedTotalPax,
      pax_mismatch_warning: paxMismatchWarning,
      reservations: enrichedReservations,
    });
  } catch (error) {
    console.error("Error en parse-opentable con Gemini:", error);
    const status = error instanceof GeminiClientError ? error.status : 500;
    return NextResponse.json(
      {
        error: formatGeminiErrorMessage(error),
      },
      { status }
    );
  }
}
