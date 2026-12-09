import { NextRequest, NextResponse } from "next/server";
import { Type } from "@google/genai";
import { normalizeClosureRow } from "@/lib/closureNormalizer";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWithFallback,
} from "@/lib/geminiClient";
import { createClient } from "@/lib/supabase/server";
import {
  DEFAULT_TIMEZONE,
  formatSafeDateEs,
  getTodayInTimeZone,
  shiftISODate,
} from "@/lib/timezone";

interface IncomingComanda {
  fecha?: string;
  hora?: string | null;
  huesped?: string;
  pax?: number;
  mesa?: string;
  categoria?: string;
  alergias_limpias?: string[];
  celebraciones?: string | null;
  mesero?: string | null;
  notas?: string | null;
  cambios_menu?: unknown;
  guest_profiles?: unknown;
}

export async function POST(req: NextRequest) {
  try {
    if (!process.env.GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Falta configurar GEMINI_API_KEY en el servidor." },
        { status: 500 }
      );
    }

    const {
      mode,
      question,
      role,
      currentDate,
      comandasToday = [],
      futurePax = [],
      menuItems = [],
    } = (await req.json()) as {
      mode?: string;
      question?: string;
      role?: string;
      currentDate?: string;
      comandasToday?: IncomingComanda[];
      futurePax?: IncomingComanda[];
      menuItems?: unknown[];
    };

    const isRestrictedRole = role === "cocinero" || role === "mesero";
    const baseDate =
      currentDate && /^\d{4}-\d{2}-\d{2}$/.test(currentDate.trim())
        ? currentDate.trim()
        : getTodayInTimeZone(DEFAULT_TIMEZONE);

    if (mode === "lucky_day") {
      const totalPaxToday = comandasToday.reduce(
        (sum, c) => sum + (Number(c?.pax) || 0),
        0
      );
      const totalMesasToday = comandasToday.length;

      const luckyPrompt = `
Eres el mentor de excelencia gastronómica de Le Chique (Guía Michelin, Riviera Maya).
Genera un impulso motivacional único ("Lucky Day") para este integrante del equipo antes o durante su turno.

Datos del turno:
- Puesto del integrante: ${role || "equipo"}
- Fecha: ${baseDate}
- Volumen del día: ${totalMesasToday} mesas, ${totalPaxToday} PAX.
${
  isRestrictedRole
    ? "REGLA: No menciones precios, ventas ni datos financieros."
    : ""
}

Devuelve un JSON con:
- lucky_number: entero aleatorio entre 1 y 99.
- number_meaning: significado corto y positivo ligado al servicio de hoy (máx. 12 palabras).
- motivational_quote: frase motivacional potente de excelencia, trabajo en equipo y orgullo por el oficio (máx. 22 palabras).
- daily_mission: misión concreta, positiva y accionable para mejorar el turno hoy (ej. apoyar a otra estación, anticipar un detalle en el pase o salón).
- power_word: palabra clave del día en MAYÚSCULAS (ej. PRECISIÓN, SINERGIA, TEMPLE, EXCELENCIA).
`;

      const luckyRes = await generateWithFallback({
        contents: luckyPrompt,
        config: {
          temperature: 0.95,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              lucky_number: { type: Type.INTEGER },
              number_meaning: { type: Type.STRING },
              motivational_quote: { type: Type.STRING },
              daily_mission: { type: Type.STRING },
              power_word: { type: Type.STRING },
            },
            required: [
              "lucky_number",
              "number_meaning",
              "motivational_quote",
              "daily_mission",
              "power_word",
            ],
          },
        },
      });

      const parsed = JSON.parse(luckyRes.text || "{}");
      return NextResponse.json(parsed);
    }

    if (!question?.trim()) {
      return NextResponse.json(
        { error: "Escribe una pregunta para el asistente." },
        { status: 400 }
      );
    }

    const yesterday = shiftISODate(baseDate, -1);
    const end14Days = shiftISODate(baseDate, 14);

    let dbComandas: IncomingComanda[] = [];
    let dbMenuItems: unknown[] = [];
    let closuresSummary: Array<Record<string, unknown>> = [];
    let cashSummary: Array<Record<string, unknown>> = [];

    try {
      const supabase = await createClient();
      if (supabase) {
        const comandasPromise = supabase
          .from("shift_comandas")
          .select("*")
          .limit(500);

        const menuPromise = supabase
          .from("menu_items")
          .select("id, orden, seccion, platillo, activo")
          .eq("activo", true)
          .order("orden", { ascending: true });

        const [comRes, menuRes, closuresRes, cashRes] = await Promise.all([
          comandasPromise,
          menuPromise,
          !isRestrictedRole
            ? supabase
                .from("daily_closures")
                .select("*")
                .order("updated_at", { ascending: false })
                .limit(15)
            : Promise.resolve({ data: null }),
          !isRestrictedRole
            ? supabase
                .from("daily_cash_reports")
                .select("fecha, turno, pax_total, total_alimentos, total_bebidas, total_general")
                .gte("fecha", yesterday)
                .lte("fecha", end14Days)
                .order("fecha", { ascending: true })
            : Promise.resolve({ data: null }),
        ]);
        if (comRes.error) console.warn("No se pudieron consultar las comandas para el asistente:", comRes.error.message);
        if (menuRes.error) console.warn("No se pudo consultar el menú para el asistente:", menuRes.error.message);
        if ("error" in closuresRes && closuresRes.error) console.warn("No se pudieron consultar los cierres para el asistente:", closuresRes.error.message);
        if ("error" in cashRes && cashRes.error) console.warn("No se pudo consultar caja para el asistente:", cashRes.error.message);

        if (Array.isArray(comRes.data) && comRes.data.length > 0) {
          dbComandas = (comRes.data as Array<IncomingComanda & { service_date?: string }>)
            .map((r) => ({
              ...r,
              fecha: (r.fecha || r.service_date || "").slice(0, 10),
            }))
            .filter((r) => r.fecha >= yesterday && r.fecha <= end14Days)
            .sort((a, b) => {
              const dCmp = a.fecha.localeCompare(b.fecha);
              if (dCmp !== 0) return dCmp;
              return String(a.hora ?? "").localeCompare(String(b.hora ?? ""));
            });
        }
        if (Array.isArray(menuRes.data) && menuRes.data.length > 0) {
          dbMenuItems = menuRes.data;
        }
        if (!isRestrictedRole && Array.isArray(closuresRes.data)) {
          closuresSummary = (closuresRes.data as Array<Record<string, unknown>>)
            .map(normalizeClosureRow)
            .filter((n) => n.date.length === 10)
            .map((n) => ({
              fecha: n.date,
              pax: n.pax,
              alimentos: n.alimentos,
              bebidas: n.bebidas,
              total: n.total,
              ocupacion_pct: n.ocupacion,
              chef: n.chef,
              gerente: n.gerente,
              fotos_count: n.photos.length,
            }));
        }
        if (!isRestrictedRole && Array.isArray(cashRes.data)) {
          cashSummary = cashRes.data as Array<Record<string, unknown>>;
        }
      }
    } catch (error) {
      console.warn("No se pudieron cargar datos del asistente; se usarán los datos del cliente.", error);
    }

    // Combinar comandas de DB o fallback del cliente
    const allComandas: IncomingComanda[] =
      dbComandas.length > 0
        ? dbComandas
        : [
            ...comandasToday.map((c) => ({ ...c, fecha: c.fecha || baseDate })),
            ...futurePax,
          ];

    const byDate = new Map<string, IncomingComanda[]>();
    for (const c of allComandas) {
      const d = (c.fecha ?? baseDate).slice(0, 10);
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d)!.push(c);
    }

    const horizonDates: string[] = [];
    if (byDate.has(yesterday)) horizonDates.push(yesterday);
    for (let offset = 0; offset <= 14; offset += 1) {
      horizonDates.push(shiftISODate(baseDate, offset));
    }

    const dayByDaySummary = horizonDates.map((dateStr) => {
      const rows = byDate.get(dateStr) ?? [];
      const totalPax = rows.reduce((s, r) => s + (Number(r.pax) || 0), 0);
      return {
        fecha: dateStr,
        dia: formatSafeDateEs(dateStr),
        es_hoy: dateStr === baseDate,
        total_pax: totalPax,
        total_mesas: rows.length,
        estado_carga:
          rows.length > 0 ? "CON_RESERVAS" : "SIN_RESERVAS_CARGADAS",
        reservas: rows.map((r) => ({
          hora: r.hora ?? "",
          huesped: r.huesped ?? "",
          pax: Number(r.pax) || 0,
          mesa: r.mesa ?? "",
          categoria: r.categoria ?? "",
          alergias: r.alergias_limpias ?? [],
          celebraciones: r.celebraciones ?? "",
          mesero: r.mesero ?? "",
          notas: r.notas ?? "",
          cambios_menu: r.cambios_menu ?? r.guest_profiles ?? [],
        })),
      };
    });

    const effectiveMenu = dbMenuItems.length > 0 ? dbMenuItems : menuItems;

    const systemInstruction = `
Eres el Asistente Operativo IA de Le Chique (Guía Michelin, Riviera Maya).
Responde en español de forma directa, ejecutiva y precisa, usando viñetas cortas y **negritas** para números clave y fechas.
Fecha actual de operación: ${baseDate} (${formatSafeDateEs(baseDate)}).
Rol del usuario que consulta: ${role || "equipo"}.
${
  isRestrictedRole
    ? "REGLA DE SEGURIDAD: Este usuario es cocinero o mesero. Responde ÚNICAMENTE sobre PAX del día, PAX futuros, alergias, celebraciones, mesas, horarios y tiempos del menú. Nunca menciones precios, ventas, caja ni datos financieros."
    : "Puedes responder sobre PAX de hoy y próximos 14 días, mesas, horarios, alergias, cambios de menú, celebraciones, cierres diarios, caja y métricas operativas."
}
Cuando el usuario pregunte por "hoy y próximos días" o por cualquier fecha futura, entrega el desglose real día por día de todo lo que exista en el contexto. Si un día futuro aparece como SIN_RESERVAS_CARGADAS, indícalo con claridad por fecha sin inventar datos.
`;

    const contextPayload = `
RESUMEN POR DÍA (AYER + HOY ${baseDate} + PRÓXIMOS 14 DÍAS HASTA ${end14Days}):
${JSON.stringify(dayByDaySummary)}

MENÚ DEGUSTACIÓN ACTIVO:
${JSON.stringify(effectiveMenu)}
${
  !isRestrictedRole
    ? `
ÚLTIMOS CIERRES DIARIOS:
${JSON.stringify(closuresSummary)}

REPORTES DE CAJA DEL TURNO:
${JSON.stringify(cashSummary)}`
    : ""
}

PREGUNTA DEL EQUIPO:
${question}
`;

    const response = await generateWithFallback({
      contents: contextPayload,
      config: {
        systemInstruction,
        temperature: 0.2,
      },
    });

    return NextResponse.json({
      answer: response.text || "Sin respuesta disponible.",
    });
  } catch (error) {
    console.error("Error en assistant con Gemini:", error);
    const status = error instanceof GeminiClientError ? error.status : 500;
    return NextResponse.json(
      {
        error: formatGeminiErrorMessage(error),
      },
      { status }
    );
  }
}
