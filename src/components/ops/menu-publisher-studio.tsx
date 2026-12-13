"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  CopyPlus,
  FileUp,
  Lock,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import {
  buildPublisherPrintHtml,
  distributeSectionsAcrossTwoColumns,
  hydrateTemplatePublisherDocument,
  PAPER_PRESETS,
  validatePublisherDocument,
  type PublisherDocument,
  type PublisherItem,
  type PublisherPaper,
  type PublisherSection,
  type PublisherTemplate,
} from "@/lib/menuPublisher";
import type { ImportedPublisherPage } from "@/lib/pdfMenuExtractor";
import { ExactPdfPublisherCanvas } from "@/components/ops/exact-pdf-canvas";
import { getSupabaseClient } from "@/lib/supabase";
import type { UserProfile } from "@/types/ops";

const allowedRoles = ["admin", "hostess", "gerente_capitan", "sous_chef"];
const button =
  "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 cursor-pointer transition-colors";
const field =
  "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-100";

function errorMessage(cause: unknown, fallback: string): string {
  if (
    cause &&
    typeof cause === "object" &&
    "message" in cause &&
    typeof cause.message === "string"
  ) {
    return cause.message;
  }
  return fallback;
}

interface PublisherAutoBoxProps {
  value: string;
  onChange: (next: string) => void;
  editable: boolean;
  onLockedInteract?: () => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Caja de texto WYSIWYG estilo Publisher sobre la hoja blanca:
 * se auto-ajusta exactamente a sus saltos de línea reales sin barra de scroll interna,
 * muestra guía punteada al pasar el mouse / enfocar y dispara desbloqueo en 1 clic si la maestra está protegida.
 */
function PublisherAutoBox({
  value,
  onChange,
  editable,
  onLockedInteract,
  placeholder,
  ariaLabel,
  className = "",
  style,
}: PublisherAutoBoxProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(16, el.scrollHeight)}px`;
  }, []);

  useLayoutEffect(() => {
    syncHeight();
  }, [value, style?.fontSize, style?.lineHeight, syncHeight]);

  if (!editable) {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={`${ariaLabel} (plantilla protegida, clic para editar en copia)`}
        onClick={onLockedInteract}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onLockedInteract?.();
          }
        }}
        style={style}
        title="Clic para desbloquear o clonar en Copia de Trabajo y editar directo sobre la hoja"
        className={`w-full whitespace-pre-wrap break-words rounded-[2px] px-1 transition cursor-pointer hover:outline-dashed hover:outline-1 hover:outline-amber-500/80 hover:bg-amber-50/30 ${className}`}
      >
        {value || (
          <span className="text-slate-300 italic">{placeholder}</span>
        )}
      </div>
    );
  }

  return (
    <textarea
      ref={ref}
      aria-label={ariaLabel}
      rows={1}
      value={value}
      placeholder={placeholder}
      onChange={(e) => {
        onChange(e.target.value);
        syncHeight();
      }}
      style={style}
      className={`block w-full resize-none overflow-hidden rounded-[2px] bg-transparent px-1 text-center transition placeholder:text-slate-300 hover:outline-dashed hover:outline-1 hover:outline-sky-500/75 hover:bg-sky-50/20 focus:outline-dashed focus:outline-[1.5px] focus:outline-blue-600 focus:bg-blue-50/25 ${className}`}
    />
  );
}

type ImportedWorkspacePage = ImportedPublisherPage & {
  savedTemplateId?: string;
};

export function MenuPublisherStudio({ profile }: { profile: UserProfile }) {
  const [templates, setTemplates] = useState<PublisherTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PublisherDocument | null>(null);
  const [name, setName] = useState("");
  const [baseline, setBaseline] = useState("");
  const [version, setVersion] = useState("");
  const [editMaster, setEditMaster] = useState(false);
  const [showTemplatesList, setShowTemplatesList] = useState(true);
  const [showPaperPanel, setShowPaperPanel] = useState(false);
  const [lockedBannerPulse, setLockedBannerPulse] = useState(false);

  // Estado de páginas cuando se sube un PDF multipágina ("EDITABLE (1).pdf", etc.)
  const [importedPages, setImportedPages] = useState<ImportedWorkspacePage[]>(
    []
  );
  const [importedFileName, setImportedFileName] = useState("");
  const [activeImportedIdx, setActiveImportedIdx] = useState<number | null>(
    null
  );
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState("");
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  // Control de sub-líneas opcionales abiertas (para no inflar menús de 1 línea con cajas vacías)
  const [openSecondaryIds, setOpenSecondaryIds] = useState<
    Record<string, boolean>
  >({});
  const [openSubtitleSecIds, setOpenSubtitleSecIds] = useState<
    Record<string, boolean>
  >({});

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const selected = templates.find((item) => item.id === selectedId);
  const isImportedPdfMode = !selected && activeImportedIdx !== null;
  const editable = Boolean(
    isImportedPdfMode ||
      (selected &&
        (!selected.is_master || (profile.role === "admin" && editMaster)))
  );
  const dirty = Boolean(
    draft && !isImportedPdfMode && JSON.stringify({ name, draft }) !== baseline
  );

  const load = useCallback(async () => {
    try {
      const { data, error: queryError } = await getSupabaseClient()
        .from("print_studio_templates")
        .select(
          "id,name,is_master,parent_template_id,content,created_by,updated_at"
        )
        .order("name");
      if (queryError) throw queryError;
      const rows = (data ?? []).map((row) => ({
        ...row,
        content: hydrateTemplatePublisherDocument(row.name, row.content),
      })) as PublisherTemplate[];
      setTemplates(rows);
      setError("");
      return rows;
    } catch (cause) {
      setError(errorMessage(cause, "No se pudieron cargar las plantillas."));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (allowedRoles.includes(profile.role)) void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load, profile.role]);

  // Persistir en memoria cualquier edición de la página activa del PDF antes de cambiar de pestaña
  function commitActiveImportedPageInMemory() {
    if (activeImportedIdx === null || !draft) return;
    setImportedPages((prev) =>
      prev.map((pg, idx) =>
        idx === activeImportedIdx
          ? {
              ...pg,
              suggestedName: name.trim() || pg.suggestedName,
              document: structuredClone(draft),
            }
          : pg
      )
    );
  }

  function selectImportedPageTab(index: number) {
    const target = importedPages[index];
    if (!target) return;
    commitActiveImportedPageInMemory();
    setSelectedId(null);
    setActiveImportedIdx(index);
    const nextDoc = structuredClone(target.document);
    setDraft(nextDoc);
    setName(target.suggestedName);
    setBaseline(JSON.stringify({ name: target.suggestedName, draft: nextDoc }));
    setEditMaster(false);
    setLockedBannerPulse(false);
    setError("");
  }

  function choose(row: PublisherTemplate, force = false) {
    if (
      !force &&
      dirty &&
      !window.confirm("Hay cambios sin guardar. ¿Descartarlos?")
    ) {
      return;
    }
    if (isImportedPdfMode) {
      commitActiveImportedPageInMemory();
    }
    const next = structuredClone(row.content);
    setActiveImportedIdx(null);
    setSelectedId(row.id);
    setDraft(next);
    setName(row.name);
    setBaseline(JSON.stringify({ name: row.name, draft: next }));
    setVersion(row.updated_at);
    setEditMaster(false);
    setLockedBannerPulse(false);
    setError("");
    setMessage("");
  }

  async function handlePdfUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (
      dirty &&
      !window.confirm(
        "Tienes cambios sin guardar en la plantilla actual. ¿Continuar con la importación del PDF?"
      )
    ) {
      return;
    }

    setUploadingPdf(true);
    setUploadProgressText("Abriendo PDF en navegador…");
    setError("");
    setMessage("");

    try {
      // Extracción 100% en navegador con pdfjs-dist (0 subida de binario a Vercel -> imposible recibir 413)
      // Réplica exacta 1:1: fondo vectorial sin texto + cajas editables en coordenadas exactas (todas las páginas)
      const { extractExactPdfPagesInBrowser } = await import(
        "@/lib/pdfBrowserClient"
      );
      const result = await extractExactPdfPagesInBrowser(file, (curr, total) => {
        setUploadProgressText(`Replicando pág. ${curr}/${total}…`);
      });

      const pages = result.pages.map((pg) => ({
        ...pg,
        document: hydrateTemplatePublisherDocument(
          pg.suggestedName,
          pg.document
        ),
      }));

      if (pages.length === 0) {
        if (result.skippedGraphicPages.length > 0) {
          throw new Error(
            "El PDF contiene únicamente curvas vectoriales o logotipos/sellos sin texto editable."
          );
        }
        throw new Error("No se detectaron páginas con texto de menú en el PDF.");
      }

      setImportedFileName(file.name);
      setImportedPages(pages);
      setSelectedId(null);
      setActiveImportedIdx(0);
      const firstDoc = structuredClone(pages[0].document);
      setDraft(firstDoc);
      setName(pages[0].suggestedName);
      setBaseline(
        JSON.stringify({ name: pages[0].suggestedName, draft: firstDoc })
      );
      setEditMaster(false);
      setLockedBannerPulse(false);

      const skippedNote =
        result.skippedGraphicPages.length > 0
          ? ` (se ${
              result.skippedGraphicPages.length === 1
                ? `omitió Pág. ${result.skippedGraphicPages[0]}`
                : `omitieron Págs. ${result.skippedGraphicPages.join(", ")}`
            } por contener solo logotipos/sellos gráficos sin texto de menú)`
          : "";

      setMessage(
        `✓ PDF "${file.name}" abierto en Publisher: ${pages.length} ${
          pages.length === 1 ? "página lista" : "páginas listas"
        } para editar directo sobre la hoja${skippedNote}.`
      );
    } catch (cause) {
      setError(
        errorMessage(cause, "No se pudo abrir el PDF en Publisher.")
      );
    } finally {
      setUploadingPdf(false);
      setUploadProgressText("");
    }
  }

  /**
   * Clona o guarda el documento actual en vivo como Copia de Trabajo Editable (disponible para todos los roles).
   * Si quickOneClick = true (al hacer clic sobre texto bloqueado de una Maestra), crea la copia sin pedir window.prompt.
   */
  async function saveAsEditableCopy(quickOneClick = false) {
    if (!draft) return;
    const baseLabel = (name || selected?.name || "Menú editable").trim();
    let copyName = `${baseLabel.replace(/\s*-\s*copia.*$/i, "")} - copia`;

    if (isImportedPdfMode) {
      copyName = baseLabel;
    } else if (!quickOneClick) {
      const proposed = window.prompt(
        "Nombre corto para la copia editable:",
        copyName
      );
      if (proposed === null) return;
      copyName = proposed.trim() || copyName;
    } else {
      const existingNames = new Set(
        templates.map((t) => t.name.trim().toLowerCase())
      );
      let suffix = 2;
      while (existingNames.has(copyName.toLowerCase())) {
        copyName = `${baseLabel} - copia ${suffix}`;
        suffix += 1;
      }
    }

    copyName = copyName.slice(0, 120);
    setBusy(true);
    setError("");

    try {
      const content = validatePublisherDocument(draft);
      const parent = selected
        ? selected.is_master
          ? selected.id
          : selected.parent_template_id
        : null;

      const { data, error: insertError } = await getSupabaseClient()
        .from("print_studio_templates")
        .insert({
          name: copyName,
          content,
          parent_template_id: parent,
          is_master: false,
          created_by: profile.id,
        })
        .select(
          "id,name,is_master,parent_template_id,content,created_by,updated_at"
        )
        .single();

      if (insertError) throw insertError;

      const row = {
        ...data,
        content: hydrateTemplatePublisherDocument(data.name, data.content),
      } as PublisherTemplate;

      setTemplates((current) => [...current, row]);

      if (isImportedPdfMode && activeImportedIdx !== null) {
        setImportedPages((prev) =>
          prev.map((pg, idx) =>
            idx === activeImportedIdx
              ? {
                  ...pg,
                  savedTemplateId: row.id,
                  suggestedName: copyName,
                  document: structuredClone(content),
                }
              : pg
          )
        );
        setMessage(
          `✓ Página guardada como Copia Editable "${row.name}". Puedes seguir editando o cambiar de página en las pestañas superiores.`
        );
      } else {
        choose(row, true);
        setMessage(
          quickOneClick
            ? `✓ Copia de Trabajo "${row.name}" lista: ya puedes escribir directo encima de la hoja blanca.`
            : `✓ Copia editable "${row.name}" creada.`
        );
      }
    } catch (cause) {
      setError(errorMessage(cause, "No se pudo crear la copia editable."));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Guarda una página importada de PDF directamente como Plantilla Maestra (exclusivo admin).
   */
  async function saveImportedAsMaster() {
    if (!draft || profile.role !== "admin") return;
    const trimmedName = name.trim().slice(0, 120);
    if (!trimmedName) {
      setError("Escribe un nombre para la Plantilla Maestra (1 a 120 caracteres).");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const content = validatePublisherDocument(draft);
      const existingMaster = templates.find(
        (t) =>
          t.is_master &&
          t.name.trim().toLowerCase() === trimmedName.toLowerCase()
      );

      if (existingMaster) {
        if (
          !window.confirm(
            `Ya existe la Plantilla Maestra "${existingMaster.name}". ¿Actualizarla con este diseño?`
          )
        ) {
          setBusy(false);
          return;
        }
        const { data, error: updErr } = await getSupabaseClient()
          .from("print_studio_templates")
          .update({ name: existingMaster.name, content })
          .eq("id", existingMaster.id)
          .select(
            "id,name,is_master,parent_template_id,content,created_by,updated_at"
          )
          .single();
        if (updErr) throw updErr;

        const row = {
          ...data,
          content: hydrateTemplatePublisherDocument(data.name, data.content),
        } as PublisherTemplate;

        setTemplates((curr) =>
          curr.map((item) => (item.id === row.id ? row : item))
        );
        if (activeImportedIdx !== null) {
          setImportedPages((prev) =>
            prev.map((pg, idx) =>
              idx === activeImportedIdx
                ? {
                    ...pg,
                    savedTemplateId: row.id,
                    document: structuredClone(content),
                  }
                : pg
            )
          );
        }
        setMessage(`✓ Plantilla Maestra "${row.name}" actualizada.`);
      } else {
        const { data, error: insErr } = await getSupabaseClient()
          .from("print_studio_templates")
          .insert({
            name: trimmedName,
            content,
            is_master: true,
            parent_template_id: null,
            created_by: profile.id,
          })
          .select(
            "id,name,is_master,parent_template_id,content,created_by,updated_at"
          )
          .single();
        if (insErr) throw insErr;

        const row = {
          ...data,
          content: hydrateTemplatePublisherDocument(data.name, data.content),
        } as PublisherTemplate;

        setTemplates((curr) => [...curr, row]);
        if (activeImportedIdx !== null) {
          setImportedPages((prev) =>
            prev.map((pg, idx) =>
              idx === activeImportedIdx
                ? {
                    ...pg,
                    savedTemplateId: row.id,
                    suggestedName: row.name,
                    document: structuredClone(content),
                  }
                : pg
            )
          );
        }
        setMessage(`✓ Guardada como Plantilla Maestra "${row.name}".`);
      }
    } catch (cause) {
      setError(
        errorMessage(cause, "No se pudo guardar como Plantilla Maestra.")
      );
    } finally {
      setBusy(false);
    }
  }

  async function save(promote = false) {
    if (!selected || !draft || (!editable && !promote)) return;
    if (
      promote &&
      (profile.role !== "admin" ||
        selected.is_master ||
        !window.confirm("¿Promover esta copia a plantilla maestra?"))
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const trimmedName = name.trim();
      if (!trimmedName || trimmedName.length > 120) {
        throw new Error("Escribe un nombre de 1 a 120 caracteres.");
      }
      const content = validatePublisherDocument(draft);
      const patch = promote
        ? { name: trimmedName, content, is_master: true, parent_template_id: null }
        : { name: trimmedName, content };
      const { data, error: saveError } = await getSupabaseClient()
        .from("print_studio_templates")
        .update(patch)
        .eq("id", selected.id)
        .eq("updated_at", version)
        .select(
          "id,name,is_master,parent_template_id,content,created_by,updated_at"
        )
        .maybeSingle();
      if (saveError) throw saveError;
      if (!data) {
        throw new Error(
          "La plantilla cambió o fue eliminada en otro dispositivo. Recarga antes de guardar."
        );
      }
      const row = {
        ...data,
        content: hydrateTemplatePublisherDocument(data.name, data.content),
      } as PublisherTemplate;
      setTemplates((current) =>
        current.map((item) => (item.id === row.id ? row : item))
      );
      choose(row, true);
      setMessage(
        promote ? "✓ Copia promovida a Plantilla Maestra." : "✓ Cambios guardados."
      );
    } catch (cause) {
      setError(errorMessage(cause, "No se pudo guardar."));
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (
      !selected?.parent_template_id ||
      !window.confirm(
        "¿Restaurar el contenido y medidas desde la maestra? Los cambios actuales se perderán."
      )
    ) {
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { data, error: queryError } = await getSupabaseClient()
        .from("print_studio_templates")
        .select("name,content")
        .eq("id", selected.parent_template_id)
        .eq("is_master", true)
        .single();
      if (queryError) throw queryError;
      setDraft(hydrateTemplatePublisherDocument(data.name, data.content));
      setMessage("Contenido restaurado desde la maestra. Guarda la copia para conservarlo.");
    } catch (cause) {
      setError(errorMessage(cause, "No se pudo restaurar la maestra."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!selected) return;
    const isMaster = selected.is_master;
    if (isMaster && (profile.role !== "admin" || !editMaster)) return;
    const confirmText = isMaster
      ? "\u00bfEliminar permanentemente la plantilla maestra \"" + selected.name + "\"?"
      : "\u00bfEliminar la copia \"" + selected.name + "\"?";
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setError("");
    try {
      const { data, error: deleteError } = await getSupabaseClient()
        .from("print_studio_templates")
        .delete()
        .eq("id", selected.id)
        .eq("updated_at", version)
        .select("id")
        .maybeSingle();
      if (deleteError) throw deleteError;
      if (!data) {
        throw new Error(
          isMaster
            ? "La plantilla maestra cambi\u00f3, ya fue eliminada o falta permiso RLS en Supabase."
            : "La copia cambi\u00f3 o ya fue eliminada. Recarga antes de eliminar."
        );
      }
      setTemplates((current) => current.filter((item) => item.id !== selected.id));
      setSelectedId(null);
      setDraft(null);
      setBaseline("");
      setEditMaster(false);
      setMessage(isMaster ? "Plantilla maestra eliminada." : "Copia eliminada.");
    } catch (cause) {
      setError(errorMessage(cause, "No se pudo eliminar."));
    } finally {
      setBusy(false);
    }
  }

  function print() {
    if (!draft) return;
    try {
      const doc = validatePublisherDocument(draft);
      const exactHasContent =
        doc.mode === "exact_pdf" &&
        (Boolean(doc.backgroundDataUrl) ||
          (doc.textBoxes ?? []).some((box) => box.text.trim()));
      if (
        !exactHasContent &&
        !doc.title.trim() &&
        !doc.sections.some(
          (section) =>
            section.name.trim() ||
            (section.subtitle ?? "").trim() ||
            section.items.some(
              (item) => item.main.trim() || item.secondary.trim()
            )
        )
      ) {
        throw new Error(
          "La hoja está vacía; escribe o sube un PDF antes de imprimir."
        );
      }
      const html = buildPublisherPrintHtml(doc);
      const win = window.open("", "_blank", "width=960,height=840");
      if (!win) {
        // Respaldo seguro en iframe oculto si el navegador bloqueó el popup
        const iframe = document.createElement("iframe");
        iframe.style.position = "fixed";
        iframe.style.right = "0";
        iframe.style.bottom = "0";
        iframe.style.width = "0";
        iframe.style.height = "0";
        iframe.style.border = "0";
        document.body.appendChild(iframe);
        const iDoc = iframe.contentWindow?.document;
        if (!iDoc || !iframe.contentWindow) {
          document.body.removeChild(iframe);
          throw new Error(
            "El navegador bloqueó la ventana de impresión. Permite ventanas emergentes e inténtalo de nuevo."
          );
        }
        iDoc.open();
        iDoc.write(html);
        iDoc.close();
        window.setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 45000);
        setError("");
        return;
      }
      win.document.open();
      win.document.write(html);
      win.document.close();
      setError("");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "No se pudo preparar la impresión."
      );
    }
  }

  function updatePaper(patch: Partial<PublisherPaper>) {
    setDraft((current) => {
      if (!current) return current;
      const nextPaper = { ...current.paper, ...patch };
      let nextSections = current.sections;
      if (patch.columns === 2 && current.paper.columns !== 2) {
        nextSections = distributeSectionsAcrossTwoColumns(current.sections);
      }
      return {
        ...current,
        sections: nextSections,
        paper: nextPaper,
      };
    });
  }

  function updateSections(sections: PublisherSection[]) {
    setDraft((current) => (current ? { ...current, sections } : current));
  }

  function updateSectionById(
    sectionId: string,
    updater: (sec: PublisherSection) => PublisherSection
  ) {
    setDraft((current) =>
      current
        ? {
            ...current,
            sections: current.sections.map((sec) =>
              sec.id === sectionId ? updater(sec) : sec
            ),
          }
        : current
    );
  }

  function moveSectionInScope(sectionId: string, direction: -1 | 1) {
    if (!draft) return;
    const isTwoCols = draft.paper.columns === 2;
    const sections = isTwoCols
      ? distributeSectionsAcrossTwoColumns(draft.sections)
      : draft.sections;

    const currentSec = sections.find((s) => s.id === sectionId);
    if (!currentSec) return;

    if (!isTwoCols) {
      const idx = sections.findIndex((s) => s.id === sectionId);
      const target = idx + direction;
      if (target < 0 || target >= sections.length) return;
      const next = [...sections];
      [next[idx], next[target]] = [next[target], next[idx]];
      updateSections(next);
      return;
    }

    const col = currentSec.column === 2 ? 2 : 1;
    const sameColIndices = sections
      .map((s, idx) => ((s.column === 2 ? 2 : 1) === col ? idx : -1))
      .filter((idx) => idx >= 0);
    const posInCol = sameColIndices.indexOf(
      sections.findIndex((s) => s.id === sectionId)
    );
    const targetPosInCol = posInCol + direction;
    if (targetPosInCol < 0 || targetPosInCol >= sameColIndices.length) return;

    const next = [...sections];
    const fromIdx = sameColIndices[posInCol];
    const toIdx = sameColIndices[targetPosInCol];
    [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
    updateSections(next);
  }

  function toggleSectionColumn(sectionId: string) {
    if (!draft) return;
    const normalized = distributeSectionsAcrossTwoColumns(draft.sections);
    updateSections(
      normalized.map((sec) =>
        sec.id === sectionId
          ? { ...sec, column: sec.column === 2 ? 1 : 2 }
          : sec
      )
    );
  }

  function moveItem<T>(items: T[], index: number, direction: number): T[] {
    const target = index + direction;
    if (target < 0 || target >= items.length) return items;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  }

  function newItem(): PublisherItem {
    return { id: crypto.randomUUID(), main: "", secondary: "" };
  }

  function handleLockedSheetClick() {
    setLockedBannerPulse(true);
    window.setTimeout(() => setLockedBannerPulse(false), 900);
  }

  const numeric = (
    label: string,
    key: keyof PublisherPaper,
    min: number,
    max: number,
    step = 1
  ) => (
    <label className="text-[11px] font-semibold text-slate-700 space-y-0.5">
      <span className="block truncate">{label}</span>
      <input
        className={field}
        disabled={!editable}
        type="number"
        min={min}
        max={max}
        step={step}
        value={Number(draft?.paper[key] ?? 0)}
        onChange={(event) => {
          const val = event.target.valueAsNumber;
          if (Number.isFinite(val)) {
            updatePaper({ [key]: val });
          }
        }}
      />
    </label>
  );

  if (!allowedRoles.includes(profile.role)) {
    return <p role="alert">No tienes acceso a Papelería &amp; Menús.</p>;
  }

  const renderPublisherSectionBlock = (section: PublisherSection) => {
    const showSubtitle =
      Boolean(section.subtitle?.trim()) ||
      Boolean(openSubtitleSecIds[section.id]);
    const isTwoCols = draft?.paper.columns === 2;

    return (
      <div
        key={section.id}
        className="group/section relative mt-[3.6mm] first:mt-[1.5mm] rounded-[3px] transition-colors"
      >
        {/* Barra flotante rápida estilo Publisher para la sección */}
        {editable && (
          <div className="mb-1 hidden group-hover/section:flex group-focus-within/section:flex flex-wrap items-center justify-center gap-1 rounded-full border border-slate-300 bg-slate-900/95 px-2 py-0.5 font-sans text-[10px] text-white shadow-md print:hidden">
            <button
              type="button"
              onClick={() =>
                updateSectionById(section.id, (sec) => ({
                  ...sec,
                  items: [...sec.items, newItem()],
                }))
              }
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-white/15 cursor-pointer"
              title="Agregar renglón a esta sección"
            >
              <Plus className="h-2.5 w-2.5" />
              <span>Renglón</span>
            </button>
            {!showSubtitle && (
              <button
                type="button"
                onClick={() =>
                  setOpenSubtitleSecIds((prev) => ({
                    ...prev,
                    [section.id]: true,
                  }))
                }
                className="rounded px-1.5 py-0.5 hover:bg-white/15 cursor-pointer"
                title="Agregar subtítulo (ej. por MAO MONTIEL)"
              >
                + Subtítulo
              </button>
            )}
            <button
              type="button"
              onClick={() => moveSectionInScope(section.id, -1)}
              aria-label="Subir sección"
              title="Subir sección"
              className="rounded p-0.5 hover:bg-white/15 cursor-pointer"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => moveSectionInScope(section.id, 1)}
              aria-label="Bajar sección"
              title="Bajar sección"
              className="rounded p-0.5 hover:bg-white/15 cursor-pointer"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
            {isTwoCols && (
              <button
                type="button"
                onClick={() => toggleSectionColumn(section.id)}
                className="inline-flex items-center gap-0.5 rounded bg-sky-500/30 px-1.5 py-0.5 text-sky-100 hover:bg-sky-500/50 cursor-pointer"
                title="Mover sección a la otra columna"
              >
                <ArrowLeftRight className="h-2.5 w-2.5" />
                <span>{section.column === 2 ? "Col Izq" : "Col Der"}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                updateSections(
                  (draft?.sections ?? []).filter((s) => s.id !== section.id)
                )
              }
              aria-label="Eliminar sección"
              title="Eliminar sección completa"
              className="rounded p-0.5 text-rose-300 hover:bg-rose-500/30 hover:text-white cursor-pointer"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Encabezado de Sección (ocultable si la sección es lista directa sin título y no está editable) */}
        {(editable || section.name.trim().length > 0) && (
          <PublisherAutoBox
            ariaLabel={`Encabezado de sección ${section.name || ""}`}
            value={section.name}
            editable={editable}
            onLockedInteract={handleLockedSheetClick}
            placeholder="ENCABEZADO DE SECCIÓN (opcional)"
            className="mb-[1.4mm] font-bold tracking-[0.06em]"
            style={{
              fontSize: `${draft?.paper.sectionPt ?? 11}pt`,
              lineHeight: draft?.paper.lineHeight ?? 1.25,
            }}
            onChange={(val) =>
              updateSectionById(section.id, (sec) => ({ ...sec, name: val }))
            }
          />
        )}

        {/* Subtítulo opcional de sección (ej. "por MAO MONTIEL") */}
        {showSubtitle && (
          <div className="relative mb-[1.8mm]">
            <PublisherAutoBox
              ariaLabel={`Subtítulo de sección ${section.name || ""}`}
              value={section.subtitle ?? ""}
              editable={editable}
              onLockedInteract={handleLockedSheetClick}
              placeholder="Subtítulo (ej. por MAO MONTIEL)"
              className="italic text-slate-800"
              style={{
                fontSize: `${Number(
                  ((draft?.paper.sectionPt ?? 11) * 0.84).toFixed(2)
                )}pt`,
                lineHeight: draft?.paper.lineHeight ?? 1.25,
              }}
              onChange={(val) =>
                updateSectionById(section.id, (sec) => ({
                  ...sec,
                  subtitle: val,
                }))
              }
            />
          </div>
        )}

        {/* Renglones de platillos / vinos */}
        {section.items.map((item, itemIndex) => {
          const showSecondary =
            item.secondary.trim().length > 0 ||
            Boolean(openSecondaryIds[item.id]);

          return (
            <div
              key={item.id}
              className="group/item relative mb-[2.2mm] rounded-[2px]"
            >
              <PublisherAutoBox
                ariaLabel={`Platillo o vino ${itemIndex + 1}`}
                value={item.main}
                editable={editable}
                onLockedInteract={handleLockedSheetClick}
                placeholder="Platillo / vino…"
                className="font-bold"
                style={{
                  fontSize: `${draft?.paper.itemPt ?? 10}pt`,
                  lineHeight: draft?.paper.lineHeight ?? 1.25,
                }}
                onChange={(val) =>
                  updateSectionById(section.id, (sec) => ({
                    ...sec,
                    items: sec.items.map((row, idx) =>
                      idx === itemIndex ? { ...row, main: val } : row
                    ),
                  }))
                }
              />

              {showSecondary && (
                <PublisherAutoBox
                  ariaLabel={`Detalle secundario ${itemIndex + 1}`}
                  value={item.secondary}
                  editable={editable}
                  onLockedInteract={handleLockedSheetClick}
                  placeholder="Bodega / uva / región / añada…"
                  className="font-sans font-normal text-neutral-800"
                  style={{
                    fontSize: `${Number(
                      ((draft?.paper.itemPt ?? 10) * 0.82).toFixed(2)
                    )}pt`,
                    lineHeight: draft?.paper.lineHeight ?? 1.25,
                  }}
                  onChange={(val) =>
                    updateSectionById(section.id, (sec) => ({
                      ...sec,
                      items: sec.items.map((row, idx) =>
                        idx === itemIndex ? { ...row, secondary: val } : row
                      ),
                    }))
                  }
                />
              )}

              {/* Controles flotantes compactos por renglón */}
              {editable && (
                <div className="mt-0.5 hidden group-hover/item:flex group-focus-within/item:flex items-center justify-center gap-1 font-sans text-[9.5px] print:hidden">
                  <button
                    type="button"
                    onClick={() =>
                      updateSectionById(section.id, (sec) => {
                        const nextItems = [...sec.items];
                        nextItems.splice(itemIndex + 1, 0, newItem());
                        return { ...sec, items: nextItems };
                      })
                    }
                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-700 shadow-2xs hover:bg-slate-100 cursor-pointer"
                    title="Insertar renglón debajo"
                  >
                    + Renglón
                  </button>
                  {!showSecondary && (
                    <button
                      type="button"
                      onClick={() =>
                        setOpenSecondaryIds((prev) => ({
                          ...prev,
                          [item.id]: true,
                        }))
                      }
                      className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-slate-600 shadow-2xs hover:bg-slate-100 cursor-pointer"
                      title="Agregar línea secundaria (bodega / región / nota)"
                    >
                      + Sub-línea
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Subir platillo"
                    onClick={() =>
                      updateSectionById(section.id, (sec) => ({
                        ...sec,
                        items: moveItem(sec.items, itemIndex, -1),
                      }))
                    }
                    className="rounded border border-slate-200 bg-white px-1 py-0.5 text-slate-600 shadow-2xs hover:bg-slate-100 cursor-pointer"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label="Bajar platillo"
                    onClick={() =>
                      updateSectionById(section.id, (sec) => ({
                        ...sec,
                        items: moveItem(sec.items, itemIndex, 1),
                      }))
                    }
                    className="rounded border border-slate-200 bg-white px-1 py-0.5 text-slate-600 shadow-2xs hover:bg-slate-100 cursor-pointer"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label="Eliminar platillo"
                    onClick={() =>
                      updateSectionById(section.id, (sec) => ({
                        ...sec,
                        items: sec.items.filter((_, idx) => idx !== itemIndex),
                      }))
                    }
                    className="rounded border border-rose-200 bg-white px-1.5 py-0.5 text-rose-600 shadow-2xs hover:bg-rose-50 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              )}
            </div>
          );
        })}

        {editable && section.items.length === 0 && (
          <button
            type="button"
            onClick={() =>
              updateSectionById(section.id, (sec) => ({
                ...sec,
                items: [...sec.items, newItem()],
              }))
            }
            className="mt-1 inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-0.5 font-sans text-[10px] text-slate-500 hover:border-blue-500 hover:text-blue-700 cursor-pointer"
          >
            <Plus className="h-2.5 w-2.5" />
            <span>Agregar primer renglón</span>
          </button>
        )}
      </div>
    );
  };

  const renderMirrorReadOnlySection = (section: PublisherSection) => (
    <section key={section.id} className="mt-[3.6mm] first:mt-[1.5mm]">
      {section.name.trim() && (
        <h3
          className="mb-[1.4mm] font-bold tracking-[0.06em] whitespace-pre-wrap"
          style={{ fontSize: `${draft?.paper.sectionPt ?? 11}pt` }}
        >
          {section.name}
        </h3>
      )}
      {section.subtitle?.trim() && (
        <div
          className="mb-[1.8mm] italic whitespace-pre-wrap"
          style={{
            fontSize: `${Number(
              ((draft?.paper.sectionPt ?? 11) * 0.84).toFixed(2)
            )}pt`,
          }}
        >
          {section.subtitle}
        </div>
      )}
      {section.items.map((item) => (
        <div
          key={item.id}
          className="mb-[2.2mm] whitespace-pre-wrap"
          style={{ fontSize: `${draft?.paper.itemPt ?? 10}pt` }}
        >
          <div className="font-bold">{item.main}</div>
          {item.secondary && (
            <div className="font-sans" style={{ fontSize: "0.82em" }}>
              {item.secondary}
            </div>
          )}
        </div>
      ))}
    </section>
  );

  const isTwoColumnsActive = draft?.paper.columns === 2;
  const isExact = draft?.mode === "exact_pdf";
  const distributedSections =
    draft && isTwoColumnsActive
      ? distributeSectionsAcrossTwoColumns(draft.sections)
      : draft?.sections ?? [];
  const leftColumnSections = distributedSections.filter((s) => s.column !== 2);
  const rightColumnSections = distributedSections.filter((s) => s.column === 2);

  return (
    <div className="w-full max-w-none px-3 py-3 text-slate-900 space-y-3">
      {/* Barra superior principal con botón destacado "📄 Subir PDF" */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E5DE] bg-white px-5 py-3.5 shadow-xs">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-950">
            Papelería &amp; Menús · Publisher Web
          </h1>
          <p className="text-xs text-slate-600">
            Edición directa encima de la hoja blanca, soporte a 1 o 2 columnas e
            importación fiel desde PDF para opalina.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={pdfInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => void handlePdfUpload(e)}
          />
          <button
            type="button"
            disabled={uploadingPdf || busy}
            onClick={() => pdfInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#E11D48] px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-[#BE123C] disabled:opacity-60 transition-all cursor-pointer"
          >
            <FileUp className="h-4 w-4" />
            <span>
              {uploadingPdf
                ? `📄 ${uploadProgressText || "Procesando PDF…"}`
                : "📄 Subir PDF"}
            </span>
          </button>

                    <button
            type="button"
            onClick={() => setShowTemplatesList((v) => !v)}
            className={button}
            title="Mostrar u ocultar el listado lateral de plantillas"
          >
            <span>{showTemplatesList ? "Ocultar lista" : "Mostrar lista"}</span>
          </button>

          {draft && (
            <button
              type="button"
              onClick={() => setShowPaperPanel((v) => !v)}
              className={
                showPaperPanel
                  ? "inline-flex items-center gap-1.5 rounded-lg border border-slate-900 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  : button
              }
              title="Mostrar u ocultar ajustes de papel y calibración"
            >
              <span>{showPaperPanel ? "Ocultar calibración" : "Papel y calibración"}</span>
            </button>
          )}

          {draft && (
            <button
              type="button"
              onClick={print}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Printer className="h-4 w-4" />
              <span>Imprimir en Opalina</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800"
        >
          <span>{error}</span>
          <button
            type="button"
            className="underline font-semibold cursor-pointer"
            onClick={() => void load()}
          >
            Recargar lista
          </button>
        </div>
      )}

      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900"
        >
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage("")}
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
            aria-label="Cerrar mensaje"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {loading ? (
        <p role="status" className="text-sm text-slate-600 p-4">
          Cargando plantillas…
        </p>
      ) : (
        <div className={showTemplatesList ? "grid gap-3 lg:grid-cols-[220px_minmax(0,1fr)]" : "grid gap-3 grid-cols-1"}>
          {/* Columna izquierda: Catálogo de Maestras y Copias */}
          {showTemplatesList && (
          <aside className="rounded-2xl border border-[#E7E5DE] bg-white p-3.5 shadow-xs space-y-5 self-start">
            {[
              { label: "1. Plantillas Maestras Oficiales", master: true },
              { label: "2. Copias de Trabajo / Personalizadas", master: false },
            ].map((group) => {
              const groupRows = templates.filter(
                (item) => item.is_master === group.master
              );
              return (
                <div key={group.label}>
                  <h2 className="mb-2 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {group.label}
                  </h2>
                  {groupRows.length === 0 ? (
                    <p className="px-2 py-1 text-xs text-slate-400">
                      Sin elementos todavía.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {groupRows.map((item) => (
                        <button
                          type="button"
                          key={item.id}
                          onClick={() => choose(item)}
                          aria-current={
                            selectedId === item.id ? "true" : undefined
                          }
                          className={`block w-full rounded-xl px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                            selectedId === item.id
                              ? "bg-slate-900 text-white font-semibold shadow-2xs"
                              : "text-slate-700 hover:bg-slate-100"
                          }`}
                        >
                          {item.is_master ? "🔒 " : "📝 "}
                          {item.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </aside>
          )}

          {/* Área central + derecha: Pestañas PDF, Barra de Acciones, Calibración y Hoja Blanca WYSIWYG */}
          <div className="min-w-0 space-y-3.5">
            {/* Barra de pestañas de páginas cuando se abrió un PDF */}
            {importedPages.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-rose-100 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-rose-800">
                      PDF en Publisher
                    </span>
                    <span className="text-xs font-semibold text-slate-800 truncate">
                      {importedFileName} ({importedPages.length}{" "}
                      {importedPages.length === 1 ? "página" : "páginas"})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setImportedPages([]);
                      setActiveImportedIdx(null);
                      setImportedFileName("");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Cerrar pestañas PDF</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {importedPages.map((pg, idx) => {
                    const active = isImportedPdfMode && activeImportedIdx === idx;
                    return (
                      <button
                        key={`${pg.pageNumber}-${idx}`}
                        type="button"
                        onClick={() => selectImportedPageTab(idx)}
                        className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                          active
                            ? "border-slate-900 bg-slate-900 text-white shadow-xs"
                            : "border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-white"
                        }`}
                      >
                        {pg.savedTemplateId && (
                          <span
                            title="Guardada en plantillas"
                            className="h-2 w-2 rounded-full bg-emerald-400"
                          />
                        )}
                        <span>{pg.tabLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {(selected || isImportedPdfMode) && draft ? (
              <>
                {/* Barra de herramientas del documento activo */}
                <div className="rounded-2xl border border-[#E7E5DE] bg-white p-3.5 shadow-xs space-y-2.5">
                  <div className="flex flex-wrap items-end gap-2">
                    <label className="min-w-52 flex-1 text-xs font-semibold text-slate-700 space-y-1">
                      <span>
                        {isImportedPdfMode
                          ? "Nombre para guardar esta página del PDF"
                          : "Nombre de plantilla"}
                      </span>
                      <input
                        className={field}
                        disabled={!editable}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </label>

                    {isImportedPdfMode ? (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void saveAsEditableCopy(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                        >
                          <CopyPlus className="h-3.5 w-3.5" />
                          <span>Guardar como Copia Editable</span>
                        </button>
                        {profile.role === "admin" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void saveImportedAsMaster()}
                            className={button}
                          >
                            <Save className="h-3.5 w-3.5" />
                            <span>Guardar como Plantilla Maestra</span>
                          </button>
                        )}
                      </>
                    ) : (
                      selected && (
                        <>
                          {selected.is_master && profile.role === "admin" && (
                            <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editMaster}
                                onChange={(e) =>
                                  setEditMaster(e.target.checked)
                                }
                              />
                              <span>Editar Plantilla Maestra</span>
                            </label>
                          )}

                          <button
                            type="button"
                            className={button}
                            disabled={busy}
                            onClick={() => void saveAsEditableCopy(false)}
                          >
                            <CopyPlus className="h-3.5 w-3.5" />
                            <span>Guardar como Copia Editable</span>
                          </button>

                          {editable && (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                              disabled={busy}
                              onClick={() => void save()}
                            >
                              <Save className="h-3.5 w-3.5" />
                              <span>
                                Guardar {selected.is_master ? "maestra" : "copia"}
                              </span>
                            </button>
                          )}

                          {!selected.is_master && profile.role === "admin" && (
                            <button
                              type="button"
                              className={button}
                              disabled={busy}
                              onClick={() => void save(true)}
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              <span>Promover a Maestra</span>
                            </button>
                          )}

                          {!selected.is_master &&
                            selected.parent_template_id && (
                              <button
                                type="button"
                                className={button}
                                disabled={busy}
                                onClick={() => void restore()}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                <span>Restaurar maestra</span>
                              </button>
                            )}

                          {(!selected.is_master || (profile.role === "admin" && editMaster)) && (
                            <button
                              type="button"
                              className={`${button} text-rose-700 hover:bg-rose-50`}
                              disabled={busy}
                              onClick={() => void remove()}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Eliminar {selected.is_master ? "maestra" : "copia"}</span>
                            </button>
                          )}
                        </>
                      )
                    )}
                  </div>

                  {/* Aviso / Desbloqueo en 1 clic cuando se intenta editar sobre una Plantilla Maestra bloqueada */}
                  {selected?.is_master && !editable && (
                    <div
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-xs transition-all ${
                        lockedBannerPulse
                          ? "border-amber-500 bg-amber-100 text-amber-950 ring-2 ring-amber-300"
                          : "border-amber-200 bg-amber-50/80 text-amber-900"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                        <span>
                          <strong>Plantilla Maestra protegida:</strong> clónala
                          en 1 clic para escribir directo encima de la hoja
                          blanca.
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void saveAsEditableCopy(true)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800 cursor-pointer"
                        >
                          <Sparkles className="h-3 w-3" />
                          <span>Clonar y editar ahora (1 clic)</span>
                        </button>
                        {profile.role === "admin" && (
                          <button
                            type="button"
                            onClick={() => setEditMaster(true)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100 cursor-pointer"
                          >
                            <Unlock className="h-3 w-3" />
                            <span>Editar Maestra</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {dirty && (
                    <p className="text-xs font-medium text-amber-700">
                      ● Hay cambios en la hoja sin guardar
                    </p>
                  )}
                </div>

                {/* Panel lateral de Papel/Calibración + Lienzo WYSIWYG sobre Hoja Blanca */}
                <div className={showPaperPanel ? "grid items-start gap-3 xl:grid-cols-[240px_minmax(0,1fr)]" : "grid items-start gap-3 grid-cols-1"}>
                  {showPaperPanel && (
                  <div className="space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-3.5 shadow-xs">
                    <h2 className="text-sm font-bold text-slate-900">
                      Papel y calibración
                    </h2>

                    {isExact ? (
                      <>
                        <p className="rounded-xl border border-sky-200 bg-sky-50 p-2.5 text-[11px] leading-relaxed text-sky-900">
                          <strong>Réplica exacta 1:1 del PDF.</strong> Hoja de{" "}
                          {draft.paper.widthMm} × {draft.paper.heightMm} mm con
                          tipografía, coordenadas, líneas y logotipos originales.
                          Usa la barra superior para editar cada caja.
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {numeric("Offset X (mm)", "offsetXmm", -30, 30, 0.5)}
                          {numeric("Offset Y (mm)", "offsetYmm", -30, 30, 0.5)}
                        </div>
                      </>
                    ) : (
                    <>
                    <label className="block text-[11px] font-semibold text-slate-700 space-y-1">
                      <span>Preset de opalina / hoja</span>
                      <select
                        className={field}
                        disabled={!editable}
                        value=""
                        onChange={(e) => {
                          const preset = PAPER_PRESETS[Number(e.target.value)];
                          if (preset) {
                            const isLetter =
                              (preset.widthMm === 216 &&
                                preset.heightMm === 279) ||
                              (preset.widthMm === 279 &&
                                preset.heightMm === 216);
                            updatePaper({
                              widthMm: preset.widthMm,
                              heightMm: preset.heightMm,
                              duplicateStrips: isLetter
                                ? draft.paper.duplicateStrips
                                : false,
                            });
                          }
                        }}
                      >
                        <option value="">Seleccionar tamaño…</option>
                        {PAPER_PRESETS.map((preset, i) => (
                          <option value={i} key={preset.label}>
                            {preset.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* Selector de 1 o 2 columnas de menú (ej. Yaxk'in 2026) */}
                    <div className="space-y-1">
                      <span className="block text-[11px] font-semibold text-slate-700">
                        Columnas del menú
                      </span>
                      <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-0.5">
                        {(
                          [
                            { cols: 1 as const, label: "1 Columna" },
                            { cols: 2 as const, label: "2 Columnas" },
                          ] as const
                        ).map((opt) => {
                          const active =
                            (draft.paper.columns ?? 1) === opt.cols;
                          return (
                            <button
                              key={opt.cols}
                              type="button"
                              disabled={!editable}
                              onClick={() => updatePaper({ columns: opt.cols })}
                              className={`rounded-md py-1 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                                active
                                  ? "bg-slate-900 text-white shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {numeric("Ancho (mm)", "widthMm", 50, 300, 0.5)}
                      {numeric("Alto (mm)", "heightMm", 50, 420, 0.5)}
                      {numeric("Margen sup. (mm)", "marginTopMm", 0, 100, 0.5)}
                      {numeric(
                        "Margen inf. (mm)",
                        "marginBottomMm",
                        0,
                        100,
                        0.5
                      )}
                      {numeric("Margen izq. (mm)", "marginLeftMm", 0, 100, 0.5)}
                      {numeric(
                        "Margen der. (mm)",
                        "marginRightMm",
                        0,
                        100,
                        0.5
                      )}
                      {numeric("Offset X (mm)", "offsetXmm", -30, 30, 0.5)}
                      {numeric("Offset Y (mm)", "offsetYmm", -30, 30, 0.5)}
                      {numeric("Título (pt)", "titlePt", 6, 48, 0.5)}
                      {numeric("Sección (pt)", "sectionPt", 5, 36, 0.5)}
                      {numeric("Platillo (pt)", "itemPt", 5, 30, 0.5)}
                      {numeric("Interlineado", "lineHeight", 0.8, 3, 0.05)}
                    </div>

                    <label className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        disabled={!editable}
                        checked={draft.paper.duplicateStrips}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          const isAlreadyLetter =
                            (Math.abs(draft.paper.widthMm - 216) <= 1.5 &&
                              Math.abs(draft.paper.heightMm - 279) <= 1.5) ||
                            (Math.abs(draft.paper.widthMm - 279) <= 1.5 &&
                              Math.abs(draft.paper.heightMm - 216) <= 1.5);
                          if (checked && !isAlreadyLetter) {
                            updatePaper({
                              widthMm: 216,
                              heightMm: 279,
                              duplicateStrips: true,
                              columns: 1,
                            });
                          } else {
                            updatePaper({ duplicateStrips: checked });
                          }
                        }}
                      />
                      <span>
                        Duplicar <strong>2 tiras gemelas en espejo</strong> para
                        guillotina (Hoja Carta)
                      </span>
                    </label>
                    </>
                    )}

                    <button
                      type="button"
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-black px-3 py-2.5 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer"
                      onClick={print}
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>Imprimir en Opalina</span>
                    </button>

                    <p className="text-[11px] leading-relaxed text-slate-500">
                      Haz clic directamente sobre cualquier texto en la hoja
                      blanca para editarlo. Al imprimir elige{" "}
                      <strong>Escala: 100% (Tamaño real)</strong> y{" "}
                      <strong>Márgenes: Ninguno</strong>.
                    </p>
                  </div>
                  )}

                  {isExact ? (
                    <ExactPdfPublisherCanvas
                      doc={draft}
                      editable={editable}
                      onLockedInteract={handleLockedSheetClick}
                      onChangeBoxes={(textBoxes) =>
                        setDraft((current) =>
                          current ? { ...current, textBoxes } : current
                        )
                      }
                    />
                  ) : (
                  /* Mesa de montaje gris + Hoja blanca de opalina WYSIWYG en escala milimétrica real */
                  <div className="max-w-full overflow-auto rounded-2xl border border-slate-300 bg-slate-200/90 p-5">
                    <div className="mb-2 flex items-center justify-between text-[11px] font-mono text-slate-600 px-1">
                      <span>
                        Hoja: {draft.paper.widthMm} × {draft.paper.heightMm} mm ·{" "}
                        {draft.paper.duplicateStrips
                          ? "2 tiras gemelas espejo"
                          : isTwoColumnsActive
                            ? "2 columnas (Izq / Der)"
                            : "1 columna centrada"}
                      </span>
                      <span>
                        {editable
                          ? "✎ Edición directa activa sobre la hoja"
                          : "🔒 Vista protegida (clic en texto para clonar)"}
                      </span>
                    </div>

                    <div
                      className="relative mx-auto flex bg-white text-center text-black shadow-xl ring-1 ring-black/5"
                      style={{
                        width: `${draft.paper.widthMm}mm`,
                        minHeight: `${draft.paper.heightMm}mm`,
                        fontFamily: 'Georgia, "Times New Roman", serif',
                      }}
                    >
                      {/* Tira o página principal editable en vivo */}
                      <div
                        style={{
                          width: `${
                            draft.paper.duplicateStrips
                              ? draft.paper.widthMm / 2
                              : draft.paper.widthMm
                          }mm`,
                          padding: `${draft.paper.marginTopMm}mm ${draft.paper.marginRightMm}mm ${draft.paper.marginBottomMm}mm ${draft.paper.marginLeftMm}mm`,
                          transform: `translate(${draft.paper.offsetXmm}mm, ${draft.paper.offsetYmm}mm)`,
                          lineHeight: draft.paper.lineHeight,
                        }}
                      >
                        {/* Título principal del menú */}
                        <PublisherAutoBox
                          ariaLabel="Título del menú"
                          value={draft.title}
                          editable={editable}
                          onLockedInteract={handleLockedSheetClick}
                          placeholder="TÍTULO DEL MENÚ"
                          className="mb-[4.5mm] tracking-[0.04em]"
                          style={{
                            fontSize: `${draft.paper.titlePt}pt`,
                            lineHeight: draft.paper.lineHeight,
                          }}
                          onChange={(val) =>
                            setDraft({ ...draft, title: val })
                          }
                        />

                        {/* Cuerpo de secciones: 2 Columnas (Yaxk'in) o 1 Columna */}
                        {isTwoColumnsActive ? (
                          <div
                            className="grid grid-cols-2 items-start"
                            style={{
                              columnGap: `${
                                (draft.paper.duplicateStrips
                                  ? draft.paper.widthMm / 2
                                  : draft.paper.widthMm) -
                                  draft.paper.marginLeftMm -
                                  draft.paper.marginRightMm >=
                                140
                                  ? 8
                                  : 4.5
                              }mm`,
                            }}
                          >
                            {/* Columna Izquierda (1) */}
                            <div>
                              {leftColumnSections.map(
                                renderPublisherSectionBlock
                              )}
                              {editable && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSections([
                                      ...distributedSections,
                                      {
                                        id: crypto.randomUUID(),
                                        name: "",
                                        subtitle: "",
                                        column: 1,
                                        items: [newItem()],
                                      },
                                    ])
                                  }
                                  className="mt-3 inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-1 font-sans text-[10px] font-semibold text-slate-500 hover:border-blue-500 hover:text-blue-700 cursor-pointer print:hidden"
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>Sección Izq.</span>
                                </button>
                              )}
                            </div>

                            {/* Columna Derecha (2) */}
                            <div>
                              {rightColumnSections.map(
                                renderPublisherSectionBlock
                              )}
                              {editable && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateSections([
                                      ...distributedSections,
                                      {
                                        id: crypto.randomUUID(),
                                        name: "",
                                        subtitle: "",
                                        column: 2,
                                        items: [newItem()],
                                      },
                                    ])
                                  }
                                  className="mt-3 inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 py-1 font-sans text-[10px] font-semibold text-slate-500 hover:border-blue-500 hover:text-blue-700 cursor-pointer print:hidden"
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>Sección Der.</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div>
                            {draft.sections.map(renderPublisherSectionBlock)}
                            {editable && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateSections([
                                    ...draft.sections,
                                    {
                                      id: crypto.randomUUID(),
                                      name: "",
                                      subtitle: "",
                                      column: 1,
                                      items: [newItem()],
                                    },
                                  ])
                                }
                                className="mt-4 inline-flex items-center gap-1 rounded-full border border-dashed border-slate-300 px-3 py-1 font-sans text-xs font-semibold text-slate-600 hover:border-blue-500 hover:text-blue-700 cursor-pointer print:hidden"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span>Nueva sección</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Segunda tira gemela espejo en tiempo real cuando duplicateStrips === true */}
                      {draft.paper.duplicateStrips && (
                        <div
                          aria-label="Vista en espejo de la segunda tira para guillotina"
                          className="break-words border-l border-dashed border-slate-300/80"
                          style={{
                            width: `${draft.paper.widthMm / 2}mm`,
                            padding: `${draft.paper.marginTopMm}mm ${draft.paper.marginRightMm}mm ${draft.paper.marginBottomMm}mm ${draft.paper.marginLeftMm}mm`,
                            transform: `translate(${draft.paper.offsetXmm}mm, ${draft.paper.offsetYmm}mm)`,
                            lineHeight: draft.paper.lineHeight,
                          }}
                        >
                          {draft.title.trim() && (
                            <h2
                              className="mb-[4.5mm] tracking-[0.04em] whitespace-pre-wrap"
                              style={{ fontSize: `${draft.paper.titlePt}pt` }}
                            >
                              {draft.title}
                            </h2>
                          )}
                          {isTwoColumnsActive ? (
                            <div
                              className="grid grid-cols-2 items-start"
                              style={{ columnGap: "4.5mm" }}
                            >
                              <div>
                                {leftColumnSections.map(
                                  renderMirrorReadOnlySection
                                )}
                              </div>
                              <div>
                                {rightColumnSections.map(
                                  renderMirrorReadOnlySection
                                )}
                              </div>
                            </div>
                          ) : (
                            draft.sections.map(renderMirrorReadOnlySection)
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  )}
                </div>
              </>
            ) : (
              <div className="rounded-2xl border border-[#E7E5DE] bg-white p-8 text-center space-y-3">
                <p className="text-sm font-medium text-slate-700">
                  Selecciona una plantilla del panel izquierdo o sube un PDF
                  para editarlo en vivo sobre la hoja de opalina.
                </p>
                <div>
                  <button
                    type="button"
                    disabled={uploadingPdf}
                    onClick={() => pdfInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#E11D48] px-4 py-2 text-xs font-bold text-white hover:bg-[#BE123C] cursor-pointer"
                  >
                    <FileUp className="h-4 w-4" />
                    <span>📄 Subir PDF y Abrir en Publisher</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
