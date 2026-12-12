import { Type } from "@google/genai";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  formatGeminiErrorMessage,
  GeminiClientError,
  generateWarehouseWithRetry,
} from "@/lib/geminiClient";
import {
  distributeSectionsAcrossTwoColumns,
  validatePublisherDocument,
  type PublisherSection,
} from "@/lib/menuPublisher";
import {
  convertPdfGeometryToPublisherPages,
  extractRawPdfGeometry,
  type ImportedPublisherPage,
} from "@/lib/pdfMenuExtractor";

export const maxDuration = 60;

const ALLOWED_ROLES = new Set([
  "admin",
  "hostess",
  "gerente_capitan",
  "sous_chef",
]);

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase no está configurado." },
      { status: 500 }
    );
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return NextResponse.json({ error: "Sesión requerida." }, { status: 401 });
  }

  const { data: profileRow, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (profileError || !profileRow?.role || !ALLOWED_ROLES.has(profileRow.role)) {
    return NextResponse.json(
      { error: "Tu rol no tiene acceso a Papelería & Menús." },
      { status: 403 }
    );
  }

  try {
    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json(
        { error: "Selecciona un archivo PDF válido." },
        { status: 400 }
      );
    }
    if (file.size > 18 * 1024 * 1024) {
      return NextResponse.json(
        { error: "El PDF supera el límite de 18 MB." },
        { status: 400 }
      );
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const rawGeometry = await extractRawPdfGeometry(bytes);

    if (rawGeometry.length === 0) {
      return NextResponse.json(
        { error: "El PDF no contiene páginas legibles." },
        { status: 400 }
      );
    }

    const totalTextTokens = rawGeometry.reduce(
      (sum, p) => sum + p.tokens.length,
      0
    );

    // 1. Extracción geométrica directa por coordenadas X/Y y puntajes reales (rápida y 100% fiel para PDFs editables)
    if (totalTextTokens > 0) {
      const pages = convertPdfGeometryToPublisherPages(rawGeometry);
      return NextResponse.json({
        fileName: file.name,
        pageCount: pages.length,
        pages,
      });
    }

    // 2. Respaldo con Gemini IA si el PDF fuera un escaneo de imagen sin capa de texto
    const base64Pdf = Buffer.from(bytes).toString("base64");
    const aiResponse = await generateWarehouseWithRetry({
      contents: [
        { inlineData: { mimeType: "application/pdf", data: base64Pdf } },
        `Analiza cada página de este PDF de papelería / menús de restaurante de alta cocina (Le Chique).
Para cada página detecta:
- title: título superior del menú o maridaje.
- layoutKind: "two-columns" si los tiempos están divididos en columna izquierda y derecha; "twin-strips" si la mitad izquierda y derecha repiten exactamente la misma lista espejo para guillotina (en cuyo caso extrae la lista UNA SOLA VEZ); o "single-column" si es 1 sola columna centrada.
- tabLabel: etiqueta corta como "Pág 1 · Yaxk'in ES" o "Pág 4 · Saasil".
- sections: arreglo de secciones con name, subtitle opcional (ej. "por MAO MONTIEL"), column (1 o 2) e items ({ main, secondary }).
Devuelve únicamente JSON válido.`,
      ],
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            pages: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  pageNumber: { type: Type.INTEGER },
                  tabLabel: { type: Type.STRING },
                  suggestedName: { type: Type.STRING },
                  layoutKind: { type: Type.STRING },
                  title: { type: Type.STRING },
                  sections: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        subtitle: { type: Type.STRING },
                        column: { type: Type.INTEGER },
                        items: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              main: { type: Type.STRING },
                              secondary: { type: Type.STRING },
                            },
                            required: ["main"],
                          },
                        },
                      },
                      required: ["name", "items"],
                    },
                  },
                },
                required: ["pageNumber", "title", "sections"],
              },
            },
          },
          required: ["pages"],
        },
      },
    });

    const parsedAi = JSON.parse(aiResponse.text || "{}") as {
      pages?: Array<{
        pageNumber?: number;
        tabLabel?: string;
        suggestedName?: string;
        layoutKind?: string;
        title?: string;
        sections?: Array<{
          name?: string;
          subtitle?: string;
          column?: number;
          items?: Array<{ main?: string; secondary?: string }>;
        }>;
      }>;
    };

    const aiPages: ImportedPublisherPage[] = (parsedAi.pages ?? []).map(
      (aiPage, idx) => {
        const geom = rawGeometry[idx] ?? rawGeometry[0];
        const rawW = Number(((geom.widthPt * 25.4) / 72).toFixed(1));
        const rawH = Number(((geom.heightPt * 25.4) / 72).toFixed(1));
        const kind: ImportedPublisherPage["layoutKind"] =
          aiPage.layoutKind === "two-columns"
            ? "two-columns"
            : aiPage.layoutKind === "twin-strips"
              ? "twin-strips"
              : "single-column";
        const isLetter =
          (Math.abs(rawW - 216) <= 2 && Math.abs(rawH - 279) <= 2) ||
          (Math.abs(rawW - 279) <= 2 && Math.abs(rawH - 216) <= 2);

        const mappedSections: PublisherSection[] = (aiPage.sections ?? []).map(
          (sec) => ({
            id: crypto.randomUUID(),
            name: String(sec.name ?? ""),
            subtitle: String(sec.subtitle ?? ""),
            column: sec.column === 2 ? 2 : 1,
            items: (sec.items ?? []).map((it) => ({
              id: crypto.randomUUID(),
              main: String(it.main ?? ""),
              secondary: String(it.secondary ?? ""),
            })),
          })
        );

        const doc = validatePublisherDocument({
          title: String(aiPage.title ?? ""),
          sections:
            kind === "two-columns"
              ? distributeSectionsAcrossTwoColumns(mappedSections)
              : mappedSections,
          paper: {
            widthMm: isLetter
              ? Math.abs(rawW - 216) <= 2
                ? 216
                : 279
              : Math.min(300, Math.max(50, Math.round(rawW))),
            heightMm: isLetter
              ? Math.abs(rawH - 279) <= 2
                ? 279
                : 216
              : Math.min(420, Math.max(50, Math.round(rawH))),
            marginTopMm: 12,
            marginBottomMm: 12,
            marginLeftMm: 9,
            marginRightMm: 9,
            offsetXmm: 0,
            offsetYmm: 0,
            titlePt: 16,
            sectionPt: 10.5,
            itemPt: 9,
            lineHeight: 1.2,
            duplicateStrips: kind === "twin-strips" && isLetter,
            columns: kind === "two-columns" ? 2 : 1,
          },
        });

        const pageNumber = aiPage.pageNumber || idx + 1;
        return {
          pageNumber,
          tabLabel:
            aiPage.tabLabel?.trim() || `Pág ${pageNumber} · ${doc.title || "Menú"}`,
          suggestedName:
            aiPage.suggestedName?.trim() ||
            `${doc.title || "Menú PDF"} (Pág ${pageNumber})`.slice(0, 110),
          layoutKind: kind,
          document: doc,
        };
      }
    );

    return NextResponse.json({
      fileName: file.name,
      pageCount: aiPages.length,
      pages: aiPages,
    });
  } catch (err) {
    if (err instanceof GeminiClientError) {
      return NextResponse.json(
        { error: formatGeminiErrorMessage(err) },
        { status: err.status }
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "No se pudo convertir el PDF a formato Publisher.",
      },
      { status: 500 }
    );
  }
}
