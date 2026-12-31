"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Layers,
  Plus,
  Printer,
  Redo2,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";
import {
  computeAdaptivePrintSpec,
  formatTicketDisplayName,
  formatTicketTime,
  printAdaptiveBlankTickets,
  printAdaptiveTurnoTickets,
  resolveBrandTitleText,
} from "@/lib/printTickets";
import {
  CLASSIC_LEFT_PLUMON_PRESET,
  computeNormalizedColumnWidths,
  DEFAULT_BLOCK_ORDER,
  DEFAULT_META_FIELDS,
  DEFAULT_TICKET_LAYOUT,
  getPaperDimensionsMm,
  resolveFontStack,
  resolveGuestRightSlot,
  useTicketLayoutConfig,
  validateTicketLayout,
  type SavedTicketPreset,
  type TicketBlockId,
  type TicketCustomBlock,
  type TicketFieldType,
  type TicketGuestRightType,
  type TicketFontFamily,
  type TicketLayoutConfig,
  type TicketMetaFieldConfig,
  type TicketPaperPreset,
} from "@/lib/ticketLayoutConfig";
import { unpackShiftComandasRows } from "@/lib/closureNormalizer";
import { sanitizeAllergyList, sanitizeCelebrationText } from "@/lib/allergyResolver";
import { getSupabaseClient } from "@/lib/supabase";
import { getOperationalDateInTimeZone } from "@/lib/timezone";
import type { MenuItem, ShiftComanda, UserProfile } from "@/types/ops";

type Props = {
  profile: UserProfile;
  comandas?: ShiftComanda[];
  groupedSections?: Array<[string, MenuItem[]]>;
  getDishChangeLabel?: (comanda: ShiftComanda, dish: MenuItem) => string | null;
  getObservationsText?: (comanda: ShiftComanda) => string[];
  onClose?: () => void;
};

type InspectorTab = "estructura" | "encabezado" | "tabla" | "observaciones" | "hoja";

const BLOCK_LABELS: Record<TicketBlockId, string> = {
  brand: "1. Marca / Título / Logo",
  guest: "2. Apellido y Campo Derecho (Mesa / Hora)",
  meta: "3. Campos (PAX / Mesero / Mesa...)",
  courses: "4. Tabla de Tiempos y Carriles",
  observations: "5. Observaciones y Plumón",
};

const DEMO_COMANDA = ({
  id: "demo-ticket",
  fecha: "2026-12-11",
  turno: "cena",
  mesa: "10",
  huesped: "Sr. Ambriz",
  pax: 2,
  hora: "18:00",
  mesero: "Kike",
  habitacion: "412",
  categoria: "PREFERENTE",
  alergias_limpias: ["1 sin mariscos"],
  celebraciones: "Aniversario",
  notas: "Mesa frente a cocina",
  estado: "pendiente",
  sustituciones: {},
  cambios_aplicados: 1 }) as unknown as ShiftComanda;

const PX_PER_MM = 96 / 25.4;

export function TicketDesignerStudio(props: Props) {
  const layout = useTicketLayoutConfig();
  const [live, setLive] = useState<{
    comandas: ShiftComanda[];
    sections: Array<[string, MenuItem[]]>;
  } | null>(null);
  const [previewError, setPreviewError] = useState("");

  useEffect(() => {
    if (props.profile.role !== "admin" || props.comandas || props.groupedSections) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const client = getSupabaseClient();
          const date = getOperationalDateInTimeZone();
          const [orders, menu] = await Promise.all([
            client
              .from("shift_comandas")
              .select("*")
              .eq("fecha", date)
              .order("created_at", { ascending: false }),
            client.from("menu_items").select("*").eq("activo", true).order("orden"),
          ]);
          if (orders.error) throw orders.error;
          if (menu.error) throw menu.error;
          const groups = new Map<string, MenuItem[]>();
          for (const dish of (menu.data ?? []) as MenuItem[]) {
            const section = dish.seccion || "TIEMPOS";
            groups.set(section, [...(groups.get(section) ?? []), dish]);
          }
          if (active) {
            setLive({
              comandas: unpackShiftComandasRows(orders.data ?? [], date),
              sections: [...groups],
            });
          }
        } catch (error) {
          if (active) {
            setPreviewError(
              error &&
                typeof error === "object" &&
                "message" in error &&
                typeof error.message === "string"
                ? error.message
                : "No se pudieron cargar los datos del turno."
            );
          }
        }
      })();
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [props.profile.role, props.comandas, props.groupedSections]);

  if (props.profile.role !== "admin") return null;
  if (!layout.loaded) return <p role="status" className="p-4 text-sm">Cargando estudio de comanda…</p>;
  if (layout.error) {
    return (
      <p role="alert" className="p-4 text-sm text-rose-700">
        No se pudo cargar el diseño: {layout.error}{" "}
        <button
          type="button"
          className="underline font-semibold"
          onClick={() => void layout.refresh()}
        >
          Reintentar
        </button>
      </p>
    );
  }

  return (
    <>
      {previewError && (
        <p role="alert" className="mb-2 rounded-xl bg-amber-50 p-2.5 text-xs text-amber-900">
          Aviso de vista previa: {previewError}
        </p>
      )}
      <DesignerEditor
        {...props}
        comandas={props.comandas ?? live?.comandas}
        groupedSections={props.groupedSections ?? live?.sections}
        getDishChangeLabel={
          props.getDishChangeLabel ??
          ((c, d) => c.sustituciones?.[d.id] || c.sustituciones?.[d.platillo] || null)
        }
        getObservationsText={
          props.getObservationsText ??
          ((c) =>
            [
              ...(c.alergias_limpias ? sanitizeAllergyList(c.alergias_limpias) : []),
              sanitizeCelebrationText(c.celebraciones),
            ].filter(Boolean))
        }
        initial={layout.config}
        presets={layout.presets}
        save={layout.save}
        savePresets={layout.savePresets}
      />
    </>
  );
}

function DesignerEditor({
  initial,
  presets,
  save,
  savePresets,
  comandas = [],
  groupedSections = [],
  getDishChangeLabel,
  getObservationsText,
  onClose,
}: Props & {
  initial: TicketLayoutConfig;
  presets: SavedTicketPreset[];
  save: (value: TicketLayoutConfig) => Promise<void>;
  savePresets: (list: SavedTicketPreset[]) => Promise<void>;
}) {
  const [draft, setDraftState] = useState<TicketLayoutConfig>(() => ({
    ...DEFAULT_TICKET_LAYOUT,
    ...initial,
  }));
  const [history, setHistory] = useState<TicketLayoutConfig[]>([]);
  const [future, setFuture] = useState<TicketLayoutConfig[]>([]);
  const [tab, setTab] = useState<InspectorTab>("encabezado");
  const [canvasView, setCanvasView] = useState<"strip" | "sheet">("strip");
  const [zoom, setZoom] = useState<number>(1.15);
  const [previewSource, setPreviewSource] = useState<string>("auto");
  const [presetNameInput, setPresetNameInput] = useState("");
  const [message, setMessage] = useState("");
  const [isErrorMsg, setIsErrorMsg] = useState(false);
  const [saving, setSaving] = useState(false);

  const fileImportRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  function updateDraft(patch: Partial<TicketLayoutConfig> | ((prev: TicketLayoutConfig) => TicketLayoutConfig)) {
    setDraftState((prev) => {
      const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
      setHistory((h) => [...h.slice(-29), prev]);
      setFuture([]);
      return next;
    });
  }

  function undo() {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [draft, ...f]);
    setDraftState(prev);
  }

  function redo() {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, draft]);
    setDraftState(next);
  }

  const sampleSections: Array<[string, MenuItem[]]> = useMemo(
    () =>
      groupedSections.length
        ? groupedSections
        : [
          [
            "1 BOTANAS",
            [
              { id: "s1", orden: 1, seccion: "1 BOTANAS", platillo: "Mezcal Express", descripcion: null, activo: true },
              { id: "s2", orden: 2, seccion: "1 BOTANAS", platillo: "Carne Apache", descripcion: null, activo: true },
              { id: "s3", orden: 3, seccion: "1 BOTANAS", platillo: "Buñuelo + Escamoles + Chileatole", descripcion: null, activo: true },
            ],
          ],
        ],
    [groupedSections]
  );

  const activeSample: ShiftComanda | null = useMemo(() => {
    if (previewSource === "blank") return null;
    if (previewSource === "demo") return DEMO_COMANDA;
    if (previewSource === "auto") return comandas[0] ?? DEMO_COMANDA;
    return comandas.find((c) => c.id === previewSource) ?? comandas[0] ?? DEMO_COMANDA;
  }, [comandas, previewSource]);

  const spec = useMemo(
    () =>
      computeAdaptivePrintSpec({
        mode: draft.orientation,
        totalCourses: sampleSections.reduce((n, [, dishes]) => n + dishes.length, 0),
        sectionCount: sampleSections.length,
        ticketCount: Math.max(1, comandas.length),
        layout: draft,
      }),
    [comandas.length, draft, sampleSections]
  );

  const paperDims = useMemo(() => getPaperDimensionsMm(draft), [draft]);
  const maxColsForOrientation =
    draft.orientation === "portrait" && (draft.paperPreset ?? "letter") !== "custom"
      ? Math.min(draft.columnsPerPage, 3)
      : draft.columnsPerPage;
  const occupiedWidthMm = Number(
    (
      maxColsForOrientation * draft.ticketWidthMm +
      (maxColsForOrientation - 1) * draft.columnGapMm +
      2 * draft.pageMarginMm
    ).toFixed(1)
  );
  const overflowsWidth = occupiedWidthMm > paperDims.widthMm + 0.2;

  function autoFitColumnsToPaper() {
    const avail = paperDims.widthMm - 2 * draft.pageMarginMm;
    let bestCols = 1;
    for (let cols = 5; cols >= 1; cols--) {
      const maxAllowed = draft.orientation === "portrait" && (draft.paperPreset ?? "letter") !== "custom" ? 3 : 5;
      if (cols <= maxAllowed && cols * draft.ticketWidthMm + (cols - 1) * draft.columnGapMm <= avail) {
        bestCols = cols;
        break;
      }
    }
    updateDraft({ columnsPerPage: bestCols });
  }

  // Arrastre de ancho de tira (mm) con el mouse
  function startWidthDrag(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = draft.ticketWidthMm;
    const onMove = (ev: MouseEvent) => {
      const deltaMm = (ev.clientX - startX) / (PX_PER_MM * zoom);
      const clamped = Math.min(100, Math.max(40, Math.round((startW + deltaMm) * 2) / 2));
      setDraftState((prev) => ({ ...prev, ticketWidthMm: clamped }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  // Arrastre de alto de Observaciones (mm) con el mouse
  function startObsHeightDrag(e: React.MouseEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startH = draft.obsMinHeightMm;
    const onMove = (ev: MouseEvent) => {
      const deltaMm = (ev.clientY - startY) / (PX_PER_MM * zoom);
      const clamped = Math.min(100, Math.max(10, Math.round(startH + deltaMm)));
      setDraftState((prev) => ({ ...prev, obsMinHeightMm: clamped }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  // Arrastre de divisor entre columnas de la tabla
  function startColDividerDrag(
    e: React.MouseEvent,
    leftKey: "colDishPct" | "colChangePct" | "colTrabPct",
    rightKey: "colChangePct" | "colTrabPct" | "colSalePct"
  ) {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startLeft = Number(draft[leftKey] ?? 30);
    const startRight = Number(draft[rightKey] ?? 14);
    const ticketPx = draft.ticketWidthMm * PX_PER_MM * zoom;
    const onMove = (ev: MouseEvent) => {
      const deltaPct = ((ev.clientX - startX) / Math.max(80, ticketPx)) * 100;
      const maxShift = Math.min(startRight - 6, Math.max(-(startLeft - 10), deltaPct));
      setDraftState((prev) => ({
        ...prev,
        [leftKey]: Math.round((startLeft + maxShift) * 10) / 10,
        [rightKey]: Math.round((startRight - maxShift) * 10) / 10,
      }));
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function moveBlock(id: TicketBlockId, dir: -1 | 1) {
    const order = [...(draft.blockOrder ?? DEFAULT_BLOCK_ORDER)];
    const idx = order.indexOf(id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    updateDraft({ blockOrder: order });
  }

  function toggleBlockHidden(id: TicketBlockId) {
    const current = new Set(draft.hiddenBlocks ?? []);
    if (current.has(id)) current.delete(id);
    else current.add(id);
    updateDraft({ hiddenBlocks: [...current] });
  }

  function updateMetaField(id: string, patch: Partial<TicketMetaFieldConfig>) {
    const list = (draft.metaFields ?? DEFAULT_META_FIELDS).map((f) =>
      f.id === id ? { ...f, ...patch } : f
    );
    updateDraft({ metaFields: list });
  }

  function moveMetaField(id: string, dir: -1 | 1) {
    const list = [...(draft.metaFields ?? DEFAULT_META_FIELDS)];
    const idx = list.findIndex((f) => f.id === id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    [list[idx], list[target]] = [list[target], list[idx]];
    updateDraft({ metaFields: list });
  }

  function addMetaField(
    type: TicketFieldType,
    presetOpts?: { label?: string; valueSource?: "system" | "blank"; displayStyle?: TicketMetaFieldConfig["displayStyle"]; row?: 1 | 2 | 3; widthMode?: "auto" | "flex" | "fixed"; fixedWidthMm?: number }
  ) {
    const defaultsByType: Record<
      TicketFieldType,
      { label: string; style: TicketMetaFieldConfig["displayStyle"]; src: "system" | "blank" }
    > = {
      pax: { label: "PAX:", style: "plain", src: "system" },
      waiter: { label: "MESERO:", style: "underline", src: "system" },
      table: { label: "MESA:", style: "underline", src: "blank" },
      room: { label: "HAB:", style: "underline", src: "system" },
      hour: { label: "HORA:", style: "plain", src: "system" },
      category: { label: "CAT:", style: "plain", src: "system" },
      custom: { label: "HORA:", style: "underline", src: "blank" },
    };
    const info = defaultsByType[type];
    const nextField: TicketMetaFieldConfig = {
      id: `mf-${crypto.randomUUID().slice(0, 6)}`,
      type,
      label: presetOpts?.label ?? info.label,
      visible: true,
      row: presetOpts?.row ?? 2,
      displayStyle: presetOpts?.displayStyle ?? info.style,
      valueSource: presetOpts?.valueSource ?? info.src,
      widthMode:
        presetOpts?.widthMode ??
        (type === "waiter" ? "flex" : (presetOpts?.valueSource ?? info.src) === "blank" ? "fixed" : "auto"),
      fixedWidthMm: presetOpts?.fixedWidthMm ?? 11,
      valueFontPt: type === "pax" ? 12.5 : 7.5,
    };
    updateDraft({ metaFields: [...(draft.metaFields ?? DEFAULT_META_FIELDS), nextField] });
  }

  function applyMesaTopDualHourPreset() {
    const currentFields = draft.metaFields ?? DEFAULT_META_FIELDS;
    const existingPax = currentFields.find((f) => f.type === "pax");
    const existingWaiter = currentFields.find((f) => f.type === "waiter");
    const existingHour = currentFields.find((f) => f.type === "hour");

    updateDraft({
      hourMode: "hidden",
      guestRightType: "table",
      guestRightLabel: "MESA:",
      guestRightSource: "blank",
      guestRightStyle: "underline",
      guestRightWidthMm: 9,
      metaFields: [
        existingPax
          ? { ...existingPax, row: 1, visible: true }
          : {
              id: "pax",
              type: "pax",
              label: "PAX:",
              visible: true,
              row: 1,
              displayStyle: "plain",
              valueSource: "system",
              widthMode: "auto",
              fixedWidthMm: 9,
              valueFontPt: 12.5,
            },
        existingWaiter
          ? { ...existingWaiter, row: 1, visible: true, widthMode: "flex" }
          : {
              id: "waiter",
              type: "waiter",
              label: "MESERO:",
              visible: true,
              row: 1,
              displayStyle: "underline",
              valueSource: "system",
              widthMode: "flex",
              fixedWidthMm: 22,
              valueFontPt: 7.2,
            },
        {
          id: "hour_res",
          type: "hour",
          label: "HORA:",
          visible: true,
          row: 2,
          displayStyle: "plain",
          valueSource: "system",
          widthMode: "auto",
          fixedWidthMm: 14,
          valueFontPt: existingHour?.valueFontPt ?? 7.5,
        },
        {
          id: "hour_arrival",
          type: "hour",
          label: "HORA:",
          visible: true,
          row: 2,
          displayStyle: "underline",
          valueSource: "blank",
          widthMode: "fixed",
          fixedWidthMm: 11,
          valueFontPt: existingHour?.valueFontPt ?? 7.5,
        },
      ],
    });
    setIsErrorMsg(false);
    setMessage("Acomodo aplicado: MESA arriba + PAX/MESERO en Fila 1 + HORA reserva vs HORA llegada en Fila 2. Pulsa Guardar Diseño Oficial.");
  }

  function removeMetaField(id: string) {
    updateDraft({
      metaFields: (draft.metaFields ?? DEFAULT_META_FIELDS).filter((f) => f.id !== id),
    });
  }

  function addCustomBlock(type: TicketCustomBlock["type"]) {
    const next: TicketCustomBlock = {
      id: `cb-${crypto.randomUUID().slice(0, 6)}`,
      type,
      position: "before_obs",
      label:
        type === "pen_field"
          ? "FIRMA / PASE:"
          : type === "divider"
            ? ""
            : "NOTA DE COCINA",
      fontSizePt: 7,
      align: "left",
      bold: true,
      heightMm: 5,
    };
    updateDraft({ customBlocks: [...(draft.customBlocks ?? []), next] });
  }

  function updateCustomBlock(id: string, patch: Partial<TicketCustomBlock>) {
    updateDraft({
      customBlocks: (draft.customBlocks ?? []).map((b) =>
        b.id === id ? { ...b, ...patch } : b
      ),
    });
  }

  function removeCustomBlock(id: string) {
    updateDraft({
      customBlocks: (draft.customBlocks ?? []).filter((b) => b.id !== id),
    });
  }

  function handleLogoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        updateDraft({ logoDataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  }

  function exportJson() {
    const blob = new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "diseno-comanda-lechique.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  function importJson(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const valid = validateTicketLayout(parsed);
        updateDraft(() => valid);
        setIsErrorMsg(false);
        setMessage("Diseño JSON importado correctamente.");
      } catch (err) {
        setIsErrorMsg(true);
        setMessage(err instanceof Error ? err.message : "Archivo JSON inválido.");
      }
    };
    reader.readAsText(file);
  }

  function printTest() {
    try {
      validateTicketLayout(draft);
      if (activeSample && getDishChangeLabel && getObservationsText) {
        printAdaptiveTurnoTickets({
          comandas: [activeSample],
          groupedSections: sampleSections,
          headerTitle: "Le Chique (11/12/26)",
          spec,
          getDishChangeLabel,
          getObservationsText,
        });
      } else {
        printAdaptiveBlankTickets({
          groupedSections: sampleSections,
          headerTitle: "Le Chique (11/12/26)",
          spec,
        });
      }
      setIsErrorMsg(false);
      setMessage("");
    } catch (error) {
      setIsErrorMsg(true);
      setMessage(error instanceof Error ? error.message : "No se pudo imprimir la prueba.");
    }
  }

  async function saveDesign() {
    setSaving(true);
    try {
      await save(draft);
      setIsErrorMsg(false);
      setMessage("✓ Diseño Oficial guardado y activo para toda la operación.");
    } catch (error) {
      setIsErrorMsg(true);
      setMessage(error instanceof Error ? error.message : "No se pudo guardar el diseño.");
    } finally {
      setSaving(false);
    }
  }

  async function saveNamedPreset() {
    const cleanName = presetNameInput.trim();
    if (!cleanName) {
      setIsErrorMsg(true);
      setMessage("Escribe un nombre para guardar en Mis Plantillas.");
      return;
    }
    try {
      const valid = validateTicketLayout(draft);
      const nextItem: SavedTicketPreset = {
        id: crypto.randomUUID(),
        name: cleanName,
        updatedAt: new Date().toISOString(),
        config: valid,
      };
      await savePresets([nextItem, ...presets.filter((p) => p.name !== cleanName)]);
      setPresetNameInput("");
      setIsErrorMsg(false);
      setMessage(`✓ Plantilla "${cleanName}" guardada en tu biblioteca.`);
    } catch (err) {
      setIsErrorMsg(true);
      setMessage(err instanceof Error ? err.message : "No se pudo guardar la plantilla.");
    }
  }

  const inputClass =
    "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-black focus:outline-none";
  const labelClass = "block text-[11px] font-semibold text-slate-700 space-y-1";
  const btnOutline =
    "inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 cursor-pointer";

  const widths = computeNormalizedColumnWidths(draft);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm space-y-3">
      {/* BARRA SUPERIOR TIPO PUBLISHER */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h2 className="text-base font-bold tracking-tight">
            Estudio Libre de Comanda · Edición Total
          </h2>
          <p className="text-xs text-slate-500">
            Haz clic sobre cualquier parte de la comanda o arrastra sus bordes y columnas con el mouse.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={undo}
            disabled={history.length === 0}
            className={`${btnOutline} disabled:opacity-40`}
            title="Deshacer"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={redo}
            disabled={future.length === 0}
            className={`${btnOutline} disabled:opacity-40`}
            title="Rehacer"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <select
            aria-label="Cargar preset rápido"
            className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium"
            value=""
            onChange={(e) => {
              const val = e.target.value;
              if (val === "default") updateDraft(() => DEFAULT_TICKET_LAYOUT);
              else if (val === "classic_left") updateDraft(() => CLASSIC_LEFT_PLUMON_PRESET);
              else {
                const found = presets.find((p) => p.id === val);
                if (found) updateDraft(() => found.config);
              }
            }}
          >
            <option value="">⚡ Cargar Diseño / Plantilla…</option>
            <option value="default">Riel Le Chique (Automático + Plumón)</option>
            <option value="classic_left">Clásico Izquierda (SR./SRA. + 2 Filas Pluma)</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                ★ {p.name}
              </option>
            ))}
          </select>

          <button type="button" className={btnOutline} onClick={exportJson} title="Exportar JSON">
            <Download className="h-3.5 w-3.5" />
            <span>JSON</span>
          </button>
          <button
            type="button"
            className={btnOutline}
            onClick={() => fileImportRef.current?.click()}
            title="Importar JSON"
          >
            <Upload className="h-3.5 w-3.5" />
          </button>
          <input
            ref={fileImportRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={importJson}
          />

          <button type="button" className={btnOutline} onClick={printTest}>
            <Printer className="h-3.5 w-3.5" />
            <span>Imprimir Prueba</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void saveDesign()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-black px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Guardando…" : "Guardar Diseño Oficial"}</span>
          </button>

          {onClose && (
            <button type="button" className={btnOutline} onClick={onClose}>
              Cerrar
            </button>
          )}
        </div>
      </div>

      {/* AVISOS DE VALIDACIÓN / ESTADO */}
      {overflowsWidth && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          <span>
            ⚠️ Con <b>{maxColsForOrientation} comandas</b> de <b>{draft.ticketWidthMm} mm</b> ocupas{" "}
            <b>{occupiedWidthMm} mm</b> y la hoja mide <b>{paperDims.widthMm} mm</b> de ancho.
          </span>
          <button
            type="button"
            onClick={autoFitColumnsToPaper}
            className="rounded-lg bg-amber-900 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
          >
            Auto-ajustar columnas a la hoja
          </button>
        </div>
      )}

      {message && (
        <p
          role="status"
          className={`rounded-xl px-3 py-2 text-xs font-medium ${isErrorMsg
              ? "bg-rose-50 text-rose-800 border border-rose-200"
              : "bg-emerald-50 text-emerald-800 border border-emerald-200"
            }`}
        >
          {message}
        </p>
      )}

      {/* SUB-BARRA DEL LIENZO: VISTA, RESERVA DE PRUEBA Y ZOOM */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-100 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setCanvasView("strip")}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${canvasView === "strip" ? "bg-black text-white" : "text-slate-700"
                }`}
            >
              1 Tira Editable
            </button>
            <button
              type="button"
              onClick={() => setCanvasView("sheet")}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer ${canvasView === "sheet" ? "bg-black text-white" : "text-slate-700"
                }`}
            >
              Hoja Completa ({maxColsForOrientation}x)
            </button>
          </div>

          <select
            aria-label="Datos de prueba"
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs"
            value={previewSource}
            onChange={(e) => setPreviewSource(e.target.value)}
          >
            <option value="auto">Datos: Reserva del turno / Demo</option>
            <option value="demo">Datos: Ejemplo con alergia y mesero</option>
            <option value="blank">Datos: Plantilla en Blanco (Plumón)</option>
            {comandas.map((c) => (
              <option key={c.id} value={c.id}>
                Mesa {c.mesa || "-"} · {c.huesped} ({c.pax} PAX)
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-slate-600">
            Hoja: {paperDims.widthMm}×{paperDims.heightMm} mm · Ocupado: {occupiedWidthMm} mm
          </span>
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 font-mono text-[11px]">
            {[0.85, 1, 1.15, 1.35].map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`rounded px-2 py-0.5 cursor-pointer ${zoom === z ? "bg-slate-900 text-white font-bold" : "text-slate-700"
                  }`}
              >
                {Math.round(z * 100)}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* CUERPO DIVIDIDO: LIENZO VIVO (IZQUIERDA) + INSPECTOR 5 PESTAÑAS (DERECHA) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LIENZO INTERACTIVO */}
        <div className="lg:col-span-7 overflow-auto rounded-2xl border border-slate-200 bg-slate-200/70 p-5 flex justify-center min-h-[560px]">
          {canvasView === "strip" ? (
            <div
              style={{
                transform: `scale(${zoom})`,
                transformOrigin: "top center",
              }}
              className="inline-block"
            >
              {/* Regla superior en mm */}
              <div className="mb-1 flex items-end justify-between font-mono text-[9px] text-slate-600">
                <span>0 mm</span>
                <span className="font-bold text-slate-900">{draft.ticketWidthMm} mm</span>
              </div>
              <div
                aria-label="Regla milimétrica"
                style={{
                  width: `${draft.ticketWidthMm}mm`,
                  height: "4.5mm",
                  backgroundImage:
                    "repeating-linear-gradient(to right, #334155 0, #334155 1px, transparent 1px, transparent 1mm)",
                }}
                className="mb-1 border-b border-slate-600"
              />

              {/* Contenedor de la comanda con tirador derecho de ancho */}
              <div className="relative inline-block">
                <InteractiveTicketCard
                  draft={draft}
                  specLineHeight={spec.lineHeight}
                  sample={activeSample}
                  slotNumber={1}
                  sampleSections={sampleSections}
                  widths={widths}
                  activeTab={tab}
                  onSelectTab={setTab}
                  onStartColDrag={startColDividerDrag}
                  onStartObsDrag={startObsHeightDrag}
                  getDishChangeLabel={getDishChangeLabel}
                  getObservationsText={getObservationsText}
                />

                {/* Tirador lateral para cambiar ancho de comanda con el mouse */}
                <div
                  onMouseDown={startWidthDrag}
                  title="Arrastra para ajustar el ancho de la comanda (mm)"
                  className="absolute top-0 -right-3 bottom-0 w-3 cursor-ew-resize flex items-center justify-center group"
                >
                  <div className="h-16 w-1.5 rounded-full bg-blue-500/70 group-hover:bg-blue-600 transition-colors" />
                </div>
              </div>
            </div>
          ) : (
            /* VISTA DE HOJA COMPLETA A ESCALA */
            <div className="overflow-auto py-2">
              <div
                style={{
                  width: `${paperDims.widthMm * 1.9 * zoom}px`,
                  minHeight: `${paperDims.heightMm * 1.9 * zoom}px`,
                  padding: `${draft.pageMarginMm * 1.9 * zoom}px`,
                }}
                className="bg-white shadow-lg border border-slate-400 mx-auto"
              >
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: `repeat(${maxColsForOrientation}, ${draft.ticketWidthMm * 1.9 * zoom
                      }px)`,
                    gap: `${draft.columnGapMm * 1.9 * zoom}px`,
                    justifyContent: "center",
                    transform: `translate(${(draft.offsetXMm ?? 0) * 1.9 * zoom}px, ${(draft.offsetYMm ?? 0) * 1.9 * zoom
                      }px)`,
                  }}
                >
                  {Array.from({ length: maxColsForOrientation }, (_, idx) => {
                    const rowComanda =
                      previewSource === "blank"
                        ? null
                        : comandas[idx] ?? activeSample;
                    return (
                      <div
                        key={idx}
                        style={{
                          borderRight:
                            draft.cutGuides === "dashed" && idx < maxColsForOrientation - 1
                              ? "1px dashed #94a3b8"
                              : undefined,
                        }}
                      >
                        <div
                          style={{
                            transform: `scale(${(1.9 * zoom) / PX_PER_MM})`,
                            transformOrigin: "top left",
                            width: `${draft.ticketWidthMm}mm`,
                          }}
                        >
                          <InteractiveTicketCard
                            draft={draft}
                            specLineHeight={spec.lineHeight}
                            sample={rowComanda}
                            slotNumber={idx + 1}
                            sampleSections={sampleSections}
                            widths={widths}
                            activeTab={tab}
                            onSelectTab={setTab}
                            getDishChangeLabel={getDishChangeLabel}
                            getObservationsText={getObservationsText}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* PANEL INSPECTOR DERECHO (5 PESTAÑAS COMPLETAS) */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
          <div className="grid grid-cols-5 gap-1 rounded-xl bg-slate-200/80 p-1 text-[11px] font-semibold">
            {(
              [
                { id: "estructura", label: "Estructura" },
                { id: "encabezado", label: "Datos" },
                { id: "tabla", label: "Tabla" },
                { id: "observaciones", label: "Notas" },
                { id: "hoja", label: "Hoja/Marco" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-lg py-1.5 px-1 text-center transition-colors cursor-pointer ${tab === t.id ? "bg-black text-white shadow-xs" : "text-slate-700 hover:bg-white/60"
                  }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* PESTAÑA 1: ESTRUCTURA, ORDEN DE BLOQUES, LOGO Y BLOQUES LIBRES */}
          {tab === "estructura" && (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5" />
                  <span>Orden y Visibilidad de Secciones</span>
                </p>
                <div className="space-y-1.5">
                  {(draft.blockOrder ?? DEFAULT_BLOCK_ORDER).map((bId, idx, arr) => {
                    const isHidden = (draft.hiddenBlocks ?? []).includes(bId);
                    return (
                      <div
                        key={bId}
                        className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${isHidden
                            ? "border-slate-200 bg-slate-100 text-slate-400"
                            : "border-slate-300 bg-white font-medium text-slate-800"
                          }`}
                      >
                        <span>{BLOCK_LABELS[bId]}</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveBlock(bId, -1)}
                            className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                            title="Subir sección"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === arr.length - 1}
                            onClick={() => moveBlock(bId, 1)}
                            className="p-1 rounded hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                            title="Bajar sección"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleBlockHidden(bId)}
                            className="p-1 rounded hover:bg-slate-100 cursor-pointer"
                            title={isHidden ? "Mostrar sección" : "Ocultar sección"}
                          >
                            {isHidden ? (
                              <EyeOff className="h-3.5 w-3.5 text-rose-500" />
                            ) : (
                              <Eye className="h-3.5 w-3.5 text-emerald-600" />
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Bloques personalizados extra */}
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold">Bloques Extra Libres (Pluma / Avisos)</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => addCustomBlock("pen_field")}
                    className={btnOutline}
                  >
                    <Plus className="h-3 w-3" /> Línea a Pluma
                  </button>
                  <button
                    type="button"
                    onClick={() => addCustomBlock("text")}
                    className={btnOutline}
                  >
                    <Plus className="h-3 w-3" /> Texto Libre
                  </button>
                  <button
                    type="button"
                    onClick={() => addCustomBlock("divider")}
                    className={btnOutline}
                  >
                    <Plus className="h-3 w-3" /> Línea Divisoria
                  </button>
                </div>

                {(draft.customBlocks ?? []).length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Sin bloques extra. Puedes insertar líneas de firma, sellos de texto o separadores.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(draft.customBlocks ?? []).map((cb) => (
                      <div
                        key={cb.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-2 space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <select
                            className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px]"
                            value={cb.position}
                            onChange={(e) =>
                              updateCustomBlock(cb.id, {
                                position: e.target.value as TicketCustomBlock["position"],
                              })
                            }
                          >
                            <option value="top">Arriba del todo</option>
                            <option value="after_header">Debajo de Datos</option>
                            <option value="before_obs">Arriba de Observaciones</option>
                            <option value="bottom">Al pie de la comanda</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => removeCustomBlock(cb.id)}
                            className="text-rose-600 hover:text-rose-800 p-1 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        {cb.type !== "divider" && (
                          <div className="grid grid-cols-3 gap-1.5">
                            <input
                              type="text"
                              className={`${inputClass} col-span-2`}
                              value={cb.label}
                              onChange={(e) => updateCustomBlock(cb.id, { label: e.target.value })}
                              placeholder="Etiqueta o texto..."
                            />
                            <input
                              type="number"
                              min={5}
                              max={20}
                              step={0.5}
                              className={inputClass}
                              value={cb.fontSizePt}
                              onChange={(e) =>
                                updateCustomBlock(cb.id, { fontSizePt: e.target.valueAsNumber || 7 })
                              }
                              title="Tamaño pt"
                            />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* PESTAÑA 2: ENCABEZADO, HUÉSPED, HORA Y CONSTRUCTOR DE CAMPOS */}
          {tab === "encabezado" && (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {/* Marca & Logo */}
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <p className="text-xs font-bold">Marca, Fecha y Logotipo</p>
                <label className={labelClass}>
                  <span>Texto de Título (vacío = automático, acepta {"{{fecha}}"})</span>
                  <input
                    type="text"
                    className={inputClass}
                    placeholder="Ej. Le Chique ({{fecha}})"
                    value={draft.brandText ?? ""}
                    onChange={(e) => updateDraft({ brandText: e.target.value })}
                  />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className={labelClass}>
                    <span>Tamaño (pt)</span>
                    <input
                      type="number"
                      min={5}
                      max={18}
                      step={0.2}
                      className={inputClass}
                      value={draft.brandFontPt ?? 7.2}
                      onChange={(e) => updateDraft({ brandFontPt: e.target.valueAsNumber || 7.2 })}
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Alineación</span>
                    <select
                      className={inputClass}
                      value={draft.brandAlign ?? "left"}
                      onChange={(e) =>
                        updateDraft({
                          brandAlign: e.target.value as "left" | "center" | "right",
                        })
                      }
                    >
                      <option value="left">Izquierda</option>
                      <option value="center">Centrado</option>
                      <option value="right">Derecha</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5 pt-5 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.brandInverted)}
                      onChange={(e) => updateDraft({ brandInverted: e.target.checked })}
                    />
                    <span>Fondo negro</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    className={btnOutline}
                    onClick={() => logoInputRef.current?.click()}
                  >
                    <Upload className="h-3 w-3" />
                    <span>{draft.logoDataUrl ? "Cambiar Logo" : "Subir Logo B/N"}</span>
                  </button>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleLogoUpload}
                  />
                  {draft.logoDataUrl && (
                    <>
                      <input
                        type="number"
                        min={6}
                        max={55}
                        className="w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                        value={draft.logoWidthMm ?? 18}
                        onChange={(e) =>
                          updateDraft({ logoWidthMm: e.target.valueAsNumber || 18 })
                        }
                        title="Ancho del logo (mm)"
                      />
                      <span className="text-[11px] text-slate-500">mm</span>
                      <button
                        type="button"
                        onClick={() => updateDraft({ logoDataUrl: "" })}
                        className="text-xs text-rose-600 underline cursor-pointer"
                      >
                        Quitar
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Botón rápido del acomodo solicitado */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-emerald-950">
                  Acomodo sugerido: <b>MESA arriba</b> + <b>HORA reserva vs. HORA llegada</b>
                </span>
                <button
                  type="button"
                  onClick={applyMesaTopDualHourPreset}
                  className="shrink-0 rounded-lg bg-emerald-800 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-900 cursor-pointer"
                >
                  Aplicar
                </button>
              </div>

              {/* Apellido + Esquina Superior Derecha Libre */}
              {(() => {
                const gr = resolveGuestRightSlot(draft);
                return (
                  <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-3">
                    <p className="text-xs font-bold">2. Fila de Apellido + Campo Derecho (Arriba)</p>

                    <div className="grid grid-cols-2 gap-2">
                      <label className={labelClass}>
                        <span>Modo de Nombre (Izquierda)</span>
                        <select
                          className={inputClass}
                          value={draft.guestNameMode ?? "surname"}
                          onChange={(e) =>
                            updateDraft({
                              guestNameMode: e.target.value as "surname" | "full_name" | "blank_line",
                            })
                          }
                        >
                          <option value="surname">Solo 1 Apellido limpio</option>
                          <option value="full_name">Nombre completo</option>
                          <option value="blank_line">Línea en blanco (a pluma)</option>
                        </select>
                      </label>
                      <label className={labelClass}>
                        <span>Tamaño Apellido (pt)</span>
                        <input
                          type="number"
                          min={6}
                          max={20}
                          step={0.5}
                          className={inputClass}
                          value={draft.headerFontPt}
                          onChange={(e) => updateDraft({ headerFontPt: e.target.valueAsNumber || 11 })}
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2 items-end">
                      <label className="flex items-center gap-1.5 text-xs font-medium">
                        <input
                          type="checkbox"
                          checked={Boolean(draft.alwaysShowHonorificLabel)}
                          onChange={(e) =>
                            updateDraft({ alwaysShowHonorificLabel: e.target.checked })
                          }
                        />
                        <span>Imprimir prefijo fijo:</span>
                      </label>
                      <input
                        type="text"
                        className={inputClass}
                        value={draft.honorificLabel ?? "SR./SRA.:"}
                        onChange={(e) => updateDraft({ honorificLabel: e.target.value })}
                        placeholder="SR./SRA.:"
                      />
                    </div>

                    <div className="border-t border-slate-200 pt-2.5 space-y-2">
                      <p className="text-[11px] font-bold text-slate-800">
                        Esquina derecha junto al Apellido (Mesa / Hora / Libre)
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <label className={labelClass}>
                          <span>Campo a mostrar</span>
                          <select
                            className={inputClass}
                            value={gr.type}
                            onChange={(e) => {
                              const nextType = e.target.value as TicketGuestRightType;
                              const suggestedLabel =
                                nextType === "table"
                                  ? "MESA:"
                                  : nextType === "hour"
                                    ? "HORA:"
                                    : nextType === "room"
                                      ? "HAB:"
                                      : nextType === "waiter"
                                        ? "MESERO:"
                                        : nextType === "pax"
                                          ? "PAX:"
                                          : nextType === "category"
                                            ? "CAT:"
                                            : nextType === "custom"
                                              ? "CAMPO:"
                                              : "";
                              updateDraft({
                                hourMode: nextType === "hidden" ? "hidden" : draft.hourMode,
                                guestRightType: nextType,
                                guestRightLabel: suggestedLabel,
                              });
                            }}
                          >
                            <option value="table">Mesa</option>
                            <option value="hour">Hora</option>
                            <option value="room">Habitación</option>
                            <option value="waiter">Mesero</option>
                            <option value="pax">PAX</option>
                            <option value="category">Categoría</option>
                            <option value="custom">Campo libre (pluma)</option>
                            <option value="hidden">Ninguno (ocultar)</option>
                          </select>
                        </label>

                        {gr.type !== "hidden" && (
                          <label className={labelClass}>
                            <span>Etiqueta</span>
                            <input
                              type="text"
                              className={inputClass}
                              value={gr.label}
                              onChange={(e) =>
                                updateDraft({
                                  guestRightType: gr.type,
                                  guestRightLabel: e.target.value,
                                })
                              }
                              placeholder="Ej. MESA:"
                            />
                          </label>
                        )}
                      </div>

                      {gr.type !== "hidden" && (
                        <div className="grid grid-cols-4 gap-1.5">
                          <label className={labelClass}>
                            <span>Valor</span>
                            <select
                              className={inputClass}
                              value={gr.valueSource}
                              onChange={(e) =>
                                updateDraft({
                                  guestRightType: gr.type,
                                  guestRightSource: e.target.value as "system" | "blank",
                                })
                              }
                            >
                              <option value="blank">Vacío (pluma)</option>
                              <option value="system">Dato sistema</option>
                            </select>
                          </label>

                          <label className={labelClass}>
                            <span>Estilo</span>
                            <select
                              className={inputClass}
                              value={gr.displayStyle}
                              onChange={(e) =>
                                updateDraft({
                                  guestRightType: gr.type,
                                  guestRightStyle: e.target.value as
                                    | "underline"
                                    | "plain"
                                    | "box"
                                    | "inverted",
                                })
                              }
                            >
                              <option value="underline">Línea pluma</option>
                              <option value="plain">Texto simple</option>
                              <option value="box">Recuadro</option>
                              <option value="inverted">Fondo negro</option>
                            </select>
                          </label>

                          <label className={labelClass}>
                            <span>Línea (mm)</span>
                            <input
                              type="number"
                              min={4}
                              max={35}
                              step={0.5}
                              className={inputClass}
                              value={gr.widthMm}
                              onChange={(e) =>
                                updateDraft({
                                  guestRightType: gr.type,
                                  guestRightWidthMm: e.target.valueAsNumber || 9,
                                })
                              }
                            />
                          </label>

                          <label className={labelClass}>
                            <span>Letra (pt)</span>
                            <input
                              type="number"
                              min={5}
                              max={16}
                              step={0.2}
                              className={inputClass}
                              value={gr.fontPt}
                              onChange={(e) =>
                                updateDraft({
                                  guestRightType: gr.type,
                                  hourFontPt: e.target.valueAsNumber || 7.9,
                                })
                              }
                            />
                          </label>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Constructor libre de campos PAX / MESERO / HORA RESERVA / HORA LLEGADA / Libres */}
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold">3. Filas Inferiores (PAX, Mesero, Horas...)</p>
                  <div className="flex items-center gap-2 text-[11px]">
                    <label className="flex items-center gap-1">
                      <span>Formato:</span>
                      <select
                        className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px]"
                        value={draft.timeFormat}
                        onChange={(e) =>
                          updateDraft({ timeFormat: e.target.value as "12h" | "24h" })
                        }
                      >
                        <option value="12h">12h (6:30 PM)</option>
                        <option value="24h">24h (18:30)</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-1">
                      <span>Etiqueta (pt):</span>
                      <input
                        type="number"
                        min={5}
                        max={12}
                        step={0.2}
                        className="w-13 rounded border border-slate-300 px-1.5 py-0.5 text-xs"
                        value={draft.metaFontPt ?? 6.8}
                        onChange={(e) => updateDraft({ metaFontPt: e.target.valueAsNumber || 6.8 })}
                      />
                    </label>
                  </div>
                </div>

                <div className="space-y-2">
                  {(draft.metaFields ?? DEFAULT_META_FIELDS).map((f, idx, arr) => (
                    <div
                      key={f.id}
                      className="rounded-lg border border-slate-200 bg-slate-50 p-2 space-y-1.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex flex-wrap items-center gap-1.5 flex-1">
                          <input
                            type="checkbox"
                            checked={f.visible}
                            onChange={(e) => updateMetaField(f.id, { visible: e.target.checked })}
                            title="Mostrar u ocultar campo"
                          />
                          <select
                            aria-label="Tipo de dato"
                            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-medium"
                            value={f.type}
                            onChange={(e) =>
                              updateMetaField(f.id, {
                                type: e.target.value as TicketFieldType,
                              })
                            }
                          >
                            <option value="pax">PAX</option>
                            <option value="waiter">Mesero</option>
                            <option value="hour">Hora</option>
                            <option value="table">Mesa</option>
                            <option value="room">Hab.</option>
                            <option value="category">Categoría</option>
                            <option value="custom">Libre</option>
                          </select>
                          <input
                            type="text"
                            className="w-24 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-xs font-bold"
                            value={f.label}
                            onChange={(e) => updateMetaField(f.id, { label: e.target.value })}
                            placeholder="Etiqueta"
                          />
                          <select
                            className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px]"
                            value={f.row}
                            onChange={(e) =>
                              updateMetaField(f.id, { row: Number(e.target.value) as 1 | 2 | 3 })
                            }
                          >
                            <option value={1}>Fila 1</option>
                            <option value={2}>Fila 2</option>
                            <option value={3}>Fila 3</option>
                          </select>
                        </div>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => moveMetaField(f.id, -1)}
                            className="p-1 hover:bg-slate-200 rounded disabled:opacity-30 cursor-pointer"
                            title="Mover antes"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === arr.length - 1}
                            onClick={() => moveMetaField(f.id, 1)}
                            className="p-1 hover:bg-slate-200 rounded disabled:opacity-30 cursor-pointer"
                            title="Mover después"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeMetaField(f.id)}
                            className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                            title="Eliminar campo"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-5 gap-1">
                        <select
                          className="rounded border border-slate-300 bg-white px-1 py-1 text-[11px]"
                          value={f.displayStyle}
                          onChange={(e) =>
                            updateMetaField(f.id, {
                              displayStyle: e.target.value as TicketMetaFieldConfig["displayStyle"],
                            })
                          }
                          title="Estilo visual"
                        >
                          <option value="underline">Línea pluma</option>
                          <option value="plain">Texto simple</option>
                          <option value="box">Recuadro</option>
                          <option value="inverted">Fondo negro</option>
                        </select>

                        <select
                          className="rounded border border-slate-300 bg-white px-1 py-1 text-[11px]"
                          value={f.valueSource}
                          onChange={(e) =>
                            updateMetaField(f.id, {
                              valueSource: e.target.value as "system" | "blank",
                            })
                          }
                          title="Origen del valor"
                        >
                          <option value="system">Sistema</option>
                          <option value="blank">Vacío (pluma)</option>
                        </select>

                        <select
                          className="rounded border border-slate-300 bg-white px-1 py-1 text-[11px]"
                          value={f.widthMode}
                          onChange={(e) =>
                            updateMetaField(f.id, {
                              widthMode: e.target.value as "auto" | "flex" | "fixed",
                            })
                          }
                          title="Modo de ancho"
                        >
                          <option value="auto">Auto</option>
                          <option value="flex">Expandir</option>
                          <option value="fixed">Fijo (mm)</option>
                        </select>

                        <input
                          type="number"
                          min={4}
                          max={40}
                          step={0.5}
                          disabled={f.widthMode !== "fixed"}
                          className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px] disabled:opacity-40"
                          value={f.fixedWidthMm}
                          onChange={(e) =>
                            updateMetaField(f.id, {
                              fixedWidthMm: e.target.valueAsNumber || 10,
                            })
                          }
                          title="Ancho de línea en mm (cuando es Fijo)"
                        />

                        <input
                          type="number"
                          min={5}
                          max={22}
                          step={0.5}
                          className="rounded border border-slate-300 bg-white px-1.5 py-1 text-[11px]"
                          value={f.valueFontPt}
                          onChange={(e) =>
                            updateMetaField(f.id, {
                              valueFontPt: e.target.valueAsNumber || 7.5,
                            })
                          }
                          title="Tamaño de letra del valor (pt)"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      addMetaField("hour", {
                        label: "HORA:",
                        valueSource: "system",
                        displayStyle: "plain",
                        row: 2,
                        widthMode: "auto",
                      })
                    }
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium hover:bg-slate-100 cursor-pointer"
                  >
                    + Hora Reserva
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      addMetaField("hour", {
                        label: "HORA:",
                        valueSource: "blank",
                        displayStyle: "underline",
                        row: 2,
                        widthMode: "fixed",
                        fixedWidthMm: 11,
                      })
                    }
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium hover:bg-slate-100 cursor-pointer"
                  >
                    + Hora Llegada (Pluma)
                  </button>
                  {(
                    [
                      ["table", "+ Mesa"],
                      ["waiter", "+ Mesero"],
                      ["pax", "+ PAX"],
                      ["room", "+ Habitación"],
                      ["category", "+ Categoría"],
                      ["custom", "+ Libre"],
                    ] as const
                  ).map(([t, lbl]) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => addMetaField(t)}
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium hover:bg-slate-100 cursor-pointer"
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* PESTAÑA 3: TABLA DE TIEMPOS, COLUMNAS Y CARRILES DE PLUMÓN */}
          {tab === "tabla" && (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <p className="text-xs font-bold">Columnas, Textos y Anchos (%)</p>
                <div className="space-y-1.5 text-xs">
                  {/* Columna CURSO */}
                  <div className="grid grid-cols-12 gap-1.5 items-center">
                    <span className="col-span-2 font-semibold text-[11px]">Col 1</span>
                    <input
                      type="text"
                      className={`${inputClass} col-span-6`}
                      value={draft.courseHeaderLabel ?? "CURSO"}
                      onChange={(e) => updateDraft({ courseHeaderLabel: e.target.value })}
                    />
                    <input
                      type="number"
                      min={20}
                      max={80}
                      className={`${inputClass} col-span-4`}
                      value={draft.colDishPct ?? 46}
                      onChange={(e) => updateDraft({ colDishPct: e.target.valueAsNumber || 46 })}
                    />
                  </div>

                  {/* Columna CAMBIO */}
                  <div className="grid grid-cols-12 gap-1.5 items-center">
                    <label className="col-span-2 flex items-center gap-1 text-[11px] font-semibold">
                      <input
                        type="checkbox"
                        checked={draft.showChangeColumn !== false}
                        onChange={(e) => updateDraft({ showChangeColumn: e.target.checked })}
                      />
                      <span>C2</span>
                    </label>
                    <input
                      type="text"
                      className={`${inputClass} col-span-6`}
                      value={draft.changeHeaderLabel ?? "CAMBIO"}
                      onChange={(e) => updateDraft({ changeHeaderLabel: e.target.value })}
                    />
                    <input
                      type="number"
                      min={10}
                      max={60}
                      className={`${inputClass} col-span-4`}
                      value={draft.colChangePct ?? 30}
                      onChange={(e) => updateDraft({ colChangePct: e.target.valueAsNumber || 30 })}
                    />
                  </div>

                  {/* Columna TRAB */}
                  <div className="grid grid-cols-12 gap-1.5 items-center">
                    <label className="col-span-2 flex items-center gap-1 text-[11px] font-semibold">
                      <input
                        type="checkbox"
                        checked={draft.showTrabColumn !== false}
                        onChange={(e) => updateDraft({ showTrabColumn: e.target.checked })}
                      />
                      <span>C3</span>
                    </label>
                    <input
                      type="text"
                      className={`${inputClass} col-span-6`}
                      value={draft.trabHeaderLabel ?? "TRAB"}
                      onChange={(e) => updateDraft({ trabHeaderLabel: e.target.value })}
                    />
                    <input
                      type="number"
                      min={6}
                      max={35}
                      className={`${inputClass} col-span-4`}
                      value={draft.colTrabPct ?? 12}
                      onChange={(e) => updateDraft({ colTrabPct: e.target.valueAsNumber || 12 })}
                    />
                  </div>

                  {/* Columna SALE */}
                  <div className="grid grid-cols-12 gap-1.5 items-center">
                    <label className="col-span-2 flex items-center gap-1 text-[11px] font-semibold">
                      <input
                        type="checkbox"
                        checked={draft.showSaleColumn !== false}
                        onChange={(e) => updateDraft({ showSaleColumn: e.target.checked })}
                      />
                      <span>C4</span>
                    </label>
                    <input
                      type="text"
                      className={`${inputClass} col-span-6`}
                      value={draft.saleHeaderLabel ?? "SALE"}
                      onChange={(e) => updateDraft({ saleHeaderLabel: e.target.value })}
                    />
                    <input
                      type="number"
                      min={6}
                      max={35}
                      className={`${inputClass} col-span-4`}
                      value={draft.colSalePct ?? 12}
                      onChange={(e) => updateDraft({ colSalePct: e.target.valueAsNumber || 12 })}
                    />
                  </div>

                  {/* 5ª Columna Extra Opcional */}
                  <div className="grid grid-cols-12 gap-1.5 items-center">
                    <label className="col-span-2 flex items-center gap-1 text-[11px] font-semibold">
                      <input
                        type="checkbox"
                        checked={Boolean(draft.showExtraLaneColumn)}
                        onChange={(e) => updateDraft({ showExtraLaneColumn: e.target.checked })}
                      />
                      <span>C5</span>
                    </label>
                    <input
                      type="text"
                      className={`${inputClass} col-span-6`}
                      value={draft.extraLaneHeaderLabel ?? "FIRMA"}
                      onChange={(e) => updateDraft({ extraLaneHeaderLabel: e.target.value })}
                    />
                    <input
                      type="number"
                      min={6}
                      max={35}
                      className={`${inputClass} col-span-4`}
                      value={draft.colExtraPct ?? 10}
                      onChange={(e) => updateDraft({ colExtraPct: e.target.valueAsNumber || 10 })}
                    />
                  </div>
                </div>
              </div>

              {/* Estilo de Carriles y Barras de Sección */}
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <p className="text-xs font-bold">Carriles de Plumón y Barras de Sección</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    <span>Estilo TRAB / SALE</span>
                    <select
                      className={inputClass}
                      value={draft.checkColumnStyle}
                      onChange={(e) =>
                        updateDraft({
                          checkColumnStyle: e.target.value as "open_lanes" | "boxes",
                        })
                      }
                    >
                      <option value="open_lanes">Carriles abiertos (Plumón)</option>
                      <option value="boxes">Figuras individuales</option>
                    </select>
                  </label>

                  {draft.checkColumnStyle === "boxes" ? (
                    <label className={labelClass}>
                      <span>Figura</span>
                      <select
                        className={inputClass}
                        value={draft.boxMarkerShape ?? "square"}
                        onChange={(e) =>
                          updateDraft({
                            boxMarkerShape: e.target.value as "square" | "circle",
                          })
                        }
                      >
                        <option value="square">Cuadrito ☐</option>
                        <option value="circle">Círculo ○</option>
                      </select>
                    </label>
                  ) : (
                    <label className={labelClass}>
                      <span>Línea vertical (pt)</span>
                      <input
                        type="number"
                        min={0.2}
                        max={2.5}
                        step={0.1}
                        className={inputClass}
                        value={draft.laneBorderPt ?? 0.6}
                        onChange={(e) =>
                          updateDraft({ laneBorderPt: e.target.valueAsNumber || 0.6 })
                        }
                      />
                    </label>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center gap-1.5 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={draft.showSectionHeaders !== false}
                      onChange={(e) => updateDraft({ showSectionHeaders: e.target.checked })}
                    />
                    <span>Mostrar secciones</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={draft.sectionFullWidth !== false}
                      onChange={(e) => updateDraft({ sectionFullWidth: e.target.checked })}
                    />
                    <span>Barra cruza hasta SALE</span>
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className={labelClass}>
                    <span>Estilo de Barra</span>
                    <select
                      className={inputClass}
                      value={draft.sectionBgColor ?? "#18181b"}
                      onChange={(e) => {
                        const bg = e.target.value;
                        updateDraft({
                          sectionBgColor: bg,
                          sectionTextColor: bg === "#18181b" ? "#ffffff" : "#000000",
                        });
                      }}
                    >
                      <option value="#18181b">Negra sólida</option>
                      <option value="#e4e4e7">Gris suave</option>
                      <option value="#ffffff">Blanca limpia</option>
                    </select>
                  </label>
                  <label className={labelClass}>
                    <span>Sección (pt)</span>
                    <input
                      type="number"
                      min={5}
                      max={14}
                      step={0.1}
                      className={inputClass}
                      value={draft.sectionFontPt}
                      onChange={(e) =>
                        updateDraft({ sectionFontPt: e.target.valueAsNumber || 6.1 })
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Alinear Sección</span>
                    <select
                      className={inputClass}
                      value={draft.sectionAlign ?? "center"}
                      onChange={(e) =>
                        updateDraft({
                          sectionAlign: e.target.value as "left" | "center" | "right",
                        })
                      }
                    >
                      <option value="center">Centro</option>
                      <option value="left">Izquierda</option>
                      <option value="right">Derecha</option>
                    </select>
                  </label>
                </div>
              </div>

              {/* Tamaños de fila y cambios */}
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <p className="text-xs font-bold">Tipografía de Tiempos y Renglones</p>
                <div className="grid grid-cols-3 gap-2">
                  <label className={labelClass}>
                    <span>Platillo (pt)</span>
                    <input
                      type="number"
                      min={5}
                      max={14}
                      step={0.1}
                      className={inputClass}
                      value={draft.dishFontPt}
                      onChange={(e) => updateDraft({ dishFontPt: e.target.valueAsNumber || 6.7 })}
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Cambio (pt)</span>
                    <input
                      type="number"
                      min={5}
                      max={14}
                      step={0.1}
                      className={inputClass}
                      value={draft.changeFontPt ?? draft.dishFontPt}
                      onChange={(e) => updateDraft({ changeFontPt: e.target.valueAsNumber || 6.6 })}
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Cabecera (pt)</span>
                    <input
                      type="number"
                      min={4.5}
                      max={12}
                      step={0.1}
                      className={inputClass}
                      value={draft.tableHeaderFontPt ?? 5.8}
                      onChange={(e) =>
                        updateDraft({ tableHeaderFontPt: e.target.valueAsNumber || 5.8 })
                      }
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className={labelClass}>
                    <span>Padding fila (px)</span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      step={0.2}
                      className={inputClass}
                      value={draft.rowPaddingPx}
                      onChange={(e) => updateDraft({ rowPaddingPx: e.target.valueAsNumber || 1.8 })}
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Interlineado</span>
                    <input
                      type="number"
                      min={0.9}
                      max={1.8}
                      step={0.02}
                      className={inputClass}
                      value={draft.lineHeight ?? 1.15}
                      onChange={(e) => updateDraft({ lineHeight: e.target.valueAsNumber || 1.15 })}
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Prefijo Cambio</span>
                    <select
                      className={inputClass}
                      value={draft.changePrefix ?? "* "}
                      onChange={(e) =>
                        updateDraft({ changePrefix: e.target.value as "* " | "• " | "" })
                      }
                    >
                      <option value="* ">* Asterisco</option>
                      <option value="• ">• Viñeta</option>
                      <option value="">Sin prefijo</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <label className="flex items-center gap-1.5 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={draft.wrapDishNames}
                      onChange={(e) => updateDraft({ wrapDishNames: e.target.checked })}
                    />
                    <span>Permitir 2 líneas en platillo</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={draft.highlightChangedRows !== false}
                      onChange={(e) => updateDraft({ highlightChangedRows: e.target.checked })}
                    />
                    <span>Sombrear filas con cambio</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* PESTAÑA 4: OBSERVACIONES Y ÁREA DE PLUMÓN */}
          {tab === "observaciones" && (
            <div className="space-y-3">
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <p className="text-xs font-bold">Cuadro de Observaciones y Anotaciones</p>
                <label className={labelClass}>
                  <span>Título del bloque</span>
                  <input
                    type="text"
                    className={inputClass}
                    value={draft.obsTitle ?? "OBSERVACIONES:"}
                    onChange={(e) => updateDraft({ obsTitle: e.target.value })}
                  />
                </label>

                <div className="grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    <span>Altura libre (mm)</span>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      className={inputClass}
                      value={draft.obsMinHeightMm}
                      onChange={(e) =>
                        updateDraft({ obsMinHeightMm: e.target.valueAsNumber || 34 })
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Renglones guía para pluma</span>
                    <input
                      type="number"
                      min={0}
                      max={10}
                      className={inputClass}
                      value={draft.obsGuideLines ?? 0}
                      onChange={(e) =>
                        updateDraft({ obsGuideLines: e.target.valueAsNumber || 0 })
                      }
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    <span>Título (pt)</span>
                    <input
                      type="number"
                      min={5}
                      max={14}
                      step={0.2}
                      className={inputClass}
                      value={draft.obsTitleFontPt ?? 6.8}
                      onChange={(e) =>
                        updateDraft({ obsTitleFontPt: e.target.valueAsNumber || 6.8 })
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Texto alergias/notas (pt)</span>
                    <input
                      type="number"
                      min={5}
                      max={16}
                      step={0.2}
                      className={inputClass}
                      value={draft.obsTextFontPt ?? 7.7}
                      onChange={(e) =>
                        updateDraft({ obsTextFontPt: e.target.valueAsNumber || 7.7 })
                      }
                    />
                  </label>
                </div>

                <div className="space-y-1.5 pt-1 text-xs">
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={draft.obsIncludeAllergies !== false}
                      onChange={(e) =>
                        updateDraft({
                          obsIncludeAllergies: e.target.checked,
                          obsIncludeCelebrations: e.target.checked,
                        })
                      }
                    />
                    <span>Imprimir alergias y celebraciones automáticas</span>
                  </label>
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.obsIncludeNotes)}
                      onChange={(e) => updateDraft({ obsIncludeNotes: e.target.checked })}
                    />
                    <span>Incluir también notas generales de la reserva</span>
                  </label>
                  <label className="flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={Boolean(draft.obsInnerFrame)}
                      onChange={(e) => updateDraft({ obsInnerFrame: e.target.checked })}
                    />
                    <span>Enmarcar Observaciones en caja cerrada</span>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* PESTAÑA 5: HOJA, GUILLOTINA, MARCO, FUENTES Y BIBLIOTECA */}
          {tab === "hoja" && (
            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <p className="text-xs font-bold flex items-center gap-1.5">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  <span>Papel, Comandas por Hoja y Guillotina</span>
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    <span>Tamaño de Papel</span>
                    <select
                      className={inputClass}
                      value={draft.paperPreset ?? "letter"}
                      onChange={(e) =>
                        updateDraft({ paperPreset: e.target.value as TicketPaperPreset })
                      }
                    >
                      <option value="letter">Carta (216×279 mm)</option>
                      <option value="legal">Oficio (216×356 mm)</option>
                      <option value="a4">A4 (210×297 mm)</option>
                      <option value="custom">Personalizado (mm)</option>
                    </select>
                  </label>
                  <label className={labelClass}>
                    <span>Orientación</span>
                    <select
                      className={inputClass}
                      value={draft.orientation}
                      onChange={(e) =>
                        updateDraft({
                          orientation: e.target.value as "landscape" | "portrait",
                        })
                      }
                    >
                      <option value="landscape">Horizontal</option>
                      <option value="portrait">Vertical</option>
                    </select>
                  </label>
                </div>

                {draft.paperPreset === "custom" && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className={labelClass}>
                      <span>Ancho papel (mm)</span>
                      <input
                        type="number"
                        min={60}
                        max={500}
                        className={inputClass}
                        value={draft.customPaperWidthMm ?? 279.4}
                        onChange={(e) =>
                          updateDraft({ customPaperWidthMm: e.target.valueAsNumber || 279.4 })
                        }
                      />
                    </label>
                    <label className={labelClass}>
                      <span>Alto papel (mm)</span>
                      <input
                        type="number"
                        min={80}
                        max={600}
                        className={inputClass}
                        value={draft.customPaperHeightMm ?? 215.9}
                        onChange={(e) =>
                          updateDraft({ customPaperHeightMm: e.target.valueAsNumber || 215.9 })
                        }
                      />
                    </label>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    <span>Ancho comanda (mm)</span>
                    <input
                      type="number"
                      min={40}
                      max={100}
                      step={0.5}
                      className={inputClass}
                      value={draft.ticketWidthMm}
                      onChange={(e) =>
                        updateDraft({ ticketWidthMm: e.target.valueAsNumber || 60 })
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Comandas por hoja</span>
                    <input
                      type="number"
                      min={1}
                      max={5}
                      className={inputClass}
                      value={draft.columnsPerPage}
                      onChange={(e) =>
                        updateDraft({ columnsPerPage: e.target.valueAsNumber || 4 })
                      }
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    <span>Margen de hoja (mm)</span>
                    <input
                      type="number"
                      min={0}
                      max={25}
                      step={0.5}
                      className={inputClass}
                      value={draft.pageMarginMm}
                      onChange={(e) =>
                        updateDraft({ pageMarginMm: e.target.valueAsNumber || 0 })
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Separación entre tiras (mm)</span>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      step={0.5}
                      className={inputClass}
                      value={draft.columnGapMm}
                      onChange={(e) =>
                        updateDraft({ columnGapMm: e.target.valueAsNumber || 0 })
                      }
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className={labelClass}>
                    <span>Offset X (mm)</span>
                    <input
                      type="number"
                      min={-25}
                      max={25}
                      step={0.5}
                      className={inputClass}
                      value={draft.offsetXMm ?? 0}
                      onChange={(e) => updateDraft({ offsetXMm: e.target.valueAsNumber || 0 })}
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Offset Y (mm)</span>
                    <input
                      type="number"
                      min={-25}
                      max={25}
                      step={0.5}
                      className={inputClass}
                      value={draft.offsetYMm ?? 0}
                      onChange={(e) => updateDraft({ offsetYMm: e.target.valueAsNumber || 0 })}
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Guía guillotina</span>
                    <select
                      className={inputClass}
                      value={draft.cutGuides ?? "none"}
                      onChange={(e) =>
                        updateDraft({ cutGuides: e.target.value as "none" | "dashed" })
                      }
                    >
                      <option value="none">Sin línea</option>
                      <option value="dashed">Punteada ✂</option>
                    </select>
                  </label>
                </div>
              </div>

              {/* Marco y Fuentes */}
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2.5">
                <p className="text-xs font-bold">Marco Exterior y Familias Tipográficas</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className={labelClass}>
                    <span>Fuente Encabezados</span>
                    <select
                      className={inputClass}
                      value={draft.fontFamily ?? "mono"}
                      onChange={(e) =>
                        updateDraft({ fontFamily: e.target.value as TicketFontFamily })
                      }
                    >
                      <option value="mono">Monoespaciada Técnica</option>
                      <option value="sans">Sans Limpia Moderna</option>
                      <option value="condensed">Condensada Alta Densidad</option>
                      <option value="serif">Serif Editorial</option>
                    </select>
                  </label>
                  <label className={labelClass}>
                    <span>Fuente Platillos</span>
                    <select
                      className={inputClass}
                      value={draft.tableFontFamily ?? "sans"}
                      onChange={(e) =>
                        updateDraft({ tableFontFamily: e.target.value as TicketFontFamily })
                      }
                    >
                      <option value="sans">Sans Limpia Moderna</option>
                      <option value="condensed">Condensada Alta Densidad</option>
                      <option value="mono">Monoespaciada Técnica</option>
                      <option value="serif">Serif Editorial</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <label className={labelClass}>
                    <span>Marco</span>
                    <select
                      className={inputClass}
                      value={draft.outerBorderStyle ?? "solid"}
                      onChange={(e) =>
                        updateDraft({
                          outerBorderStyle: e.target.value as
                            | "solid"
                            | "double"
                            | "dashed"
                            | "none",
                        })
                      }
                    >
                      <option value="solid">Sólido</option>
                      <option value="double">Doble</option>
                      <option value="dashed">Punteado</option>
                      <option value="none">Sin marco</option>
                    </select>
                  </label>
                  <label className={labelClass}>
                    <span>Grosor (pt)</span>
                    <input
                      type="number"
                      min={0}
                      max={4}
                      step={0.1}
                      className={inputClass}
                      value={draft.outerBorderPt ?? 0.9}
                      onChange={(e) =>
                        updateDraft({ outerBorderPt: e.target.valueAsNumber || 0 })
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Esquina (mm)</span>
                    <input
                      type="number"
                      min={0}
                      max={6}
                      step={0.5}
                      className={inputClass}
                      value={draft.borderRadiusMm ?? 1}
                      onChange={(e) =>
                        updateDraft({ borderRadiusMm: e.target.valueAsNumber || 0 })
                      }
                    />
                  </label>
                  <label className={labelClass}>
                    <span>Padding (mm)</span>
                    <input
                      type="number"
                      min={0.5}
                      max={6}
                      step={0.2}
                      className={inputClass}
                      value={draft.ticketPaddingMm ?? 1.6}
                      onChange={(e) =>
                        updateDraft({ ticketPaddingMm: e.target.valueAsNumber || 1.6 })
                      }
                    />
                  </label>
                </div>

                <label className="flex items-center gap-2 pt-1 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={draft.innerBoxes}
                    onChange={(e) => updateDraft({ innerBoxes: e.target.checked })}
                  />
                  <span>Líneas divisorias internas entre bloques</span>
                </label>
              </div>

              {/* Biblioteca de Mis Plantillas */}
              <div className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
                <p className="text-xs font-bold">Mis Plantillas Guardadas</p>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    className={inputClass}
                    placeholder="Nombre (ej. Menú Evento VIP)..."
                    value={presetNameInput}
                    onChange={(e) => setPresetNameInput(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => void saveNamedPreset()}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white shrink-0 cursor-pointer"
                  >
                    Guardar copia
                  </button>
                </div>
                {presets.length > 0 && (
                  <div className="space-y-1 pt-1">
                    {presets.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => updateDraft(() => p.config)}
                          className="font-semibold text-left hover:underline cursor-pointer"
                        >
                          {p.name}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void savePresets(presets.filter((item) => item.id !== p.id))
                          }
                          className="text-rose-600 p-1 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => updateDraft(() => DEFAULT_TICKET_LAYOUT)}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-black pt-1 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Restaurar valores originales Le Chique</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* TARJETA WYSIWYG FIEL 1:1 EN EL LIENZO */
function InteractiveTicketCard({
  draft,
  specLineHeight,
  sample,
  slotNumber,
  sampleSections,
  widths,
  activeTab,
  onSelectTab,
  onStartColDrag,
  onStartObsDrag,
  getDishChangeLabel,
  getObservationsText,
}: {
  draft: TicketLayoutConfig;
  specLineHeight: number;
  sample: ShiftComanda | null;
  slotNumber: number;
  sampleSections: Array<[string, MenuItem[]]>;
  widths: ReturnType<typeof computeNormalizedColumnWidths>;
  activeTab: InspectorTab;
  onSelectTab: (t: InspectorTab) => void;
  onStartColDrag?: (
    e: React.MouseEvent,
    left: "colDishPct" | "colChangePct" | "colTrabPct",
    right: "colChangePct" | "colTrabPct" | "colSalePct"
  ) => void;
  onStartObsDrag?: (e: React.MouseEvent) => void;
  getDishChangeLabel?: (c: ShiftComanda, d: MenuItem) => string | null;
  getObservationsText?: (c: ShiftComanda) => string[];
}) {
  const isBlank = !sample;
  const hidden = new Set(draft.hiddenBlocks ?? []);
  const order = draft.blockOrder ?? DEFAULT_BLOCK_ORDER;
  const customBlocks = draft.customBlocks ?? [];
  const innerBorder = draft.innerBoxes ? "0.8pt solid #18181b" : "0";
  const showChange = draft.showChangeColumn !== false;
  const showTrab = draft.showTrabColumn !== false;
  const showSale = draft.showSaleColumn !== false;
  const showExtra = Boolean(draft.showExtraLaneColumn);
  const prefix = draft.changePrefix ?? "* ";

  const brandResolved = resolveBrandTitleText("Le Chique (11/12/26)", draft, isBlank);
  const displayName = isBlank
    ? draft.alwaysShowHonorificLabel && draft.honorificLabel
      ? `${draft.honorificLabel} __________`
      : "__________"
    : formatTicketDisplayName(sample.huesped, draft);

  const fields = (draft.metaFields ?? DEFAULT_META_FIELDS).filter((f) => f.visible);

  function renderCustom(pos: TicketCustomBlock["position"]) {
    return customBlocks
      .filter((b) => b.position === pos)
      .map((b) => (
        <div
          key={b.id}
          onClick={() => onSelectTab("estructura")}
          style={{
            fontSize: `${b.fontSizePt}pt`,
            textAlign: b.align,
            fontWeight: b.bold ? 700 : 400,
            minHeight: b.type === "divider" ? undefined : `${b.heightMm}mm`,
          }}
          className="py-[0.7mm] cursor-pointer hover:outline hover:outline-blue-400"
        >
          {b.type === "divider" ? (
            <div className="border-b border-dashed border-black my-[0.6mm]" />
          ) : b.type === "pen_field" ? (
            <div className="flex items-baseline gap-1">
              <span>{b.label}</span>
              <span className="flex-1 border-b border-black">&nbsp;</span>
            </div>
          ) : (
            b.label
          )}
        </div>
      ));
  }

  function resolvePreviewValue(
    type: TicketFieldType,
    valueSource: "system" | "blank"
  ): string {
    if (!sample || valueSource === "blank") return "";
    if (type === "pax") return String(sample.pax ?? 2);
    if (type === "waiter") return sample.mesero ?? "";
    if (type === "table") {
      const m = (sample.mesa ?? "").trim();
      return /^(?:s\/m|s\/n|sn|-+|_+)$/i.test(m) ? "" : m;
    }
    if (type === "room") return sample.habitacion ?? "";
    if (type === "hour") return formatTicketTime(sample.hora, draft.timeFormat);
    if (type === "category") return sample.categoria ?? "";
    return "";
  }

  function renderMetaRow(rowNum: 1 | 2 | 3) {
    const rowFields = fields.filter((f) => (f.row ?? 1) === rowNum);
    if (rowFields.length === 0) return null;
    return (
      <div
        key={rowNum}
        className="flex items-center justify-between gap-[1.1mm] whitespace-nowrap"
        style={{ fontSize: `${draft.metaFontPt ?? 6.8}pt` }}
      >
        {rowFields.map((f) => {
          const val = resolvePreviewValue(f.type, f.valueSource);
          const pt = f.valueFontPt || (f.type === "pax" ? 12.5 : 7.2);
          const wMm = Math.max(4, Number(f.fixedWidthMm) || 9);
          return (
            <span
              key={f.id}
              style={{
                flex: f.widthMode === "flex" ? "1 1 auto" : "0 0 auto",
              }}
              className="inline-flex items-center gap-[0.6mm] min-w-0"
            >
              <b className="shrink-0">{f.label}</b>
              {f.displayStyle === "box" ? (
                <b
                  style={{ fontSize: `${pt}pt` }}
                  className="inline-block border border-black px-[1.4mm] py-[0.3mm] rounded-[0.8mm] font-black leading-none"
                >
                  {val || "\u00a0\u00a0"}
                </b>
              ) : f.displayStyle === "inverted" ? (
                <b
                  style={{ fontSize: `${pt}pt` }}
                  className="inline-block bg-black text-white px-[1.4mm] py-[0.3mm] rounded-[0.8mm] font-black leading-none"
                >
                  {val || "\u00a0\u00a0"}
                </b>
              ) : f.displayStyle === "plain" ? (
                <b style={{ fontSize: `${pt}pt` }}>{val || "______"}</b>
              ) : (
                <span
                  style={{
                    fontSize: `${pt}pt`,
                    width:
                      f.widthMode === "fixed"
                        ? val
                          ? "auto"
                          : `${wMm}mm`
                        : undefined,
                    minWidth: f.widthMode === "fixed" ? `${wMm}mm` : "6mm",
                  }}
                  className={`inline-block border-b border-zinc-600 px-[0.4mm] font-bold truncate ${
                    f.widthMode === "fixed" ? "text-center shrink-0" : "flex-1"
                  }`}
                >
                  {val || "\u00a0"}
                </span>
              )}
            </span>
          );
        })}
      </div>
    );
  }

  const obsTexts: string[] = [];
  if (draft.obsEnabled !== false) {
    if (sample && getObservationsText && draft.obsIncludeAllergies !== false) {
      obsTexts.push(...getObservationsText(sample).filter(Boolean));
    }
    if (sample && draft.obsIncludeNotes && sample.notas?.trim()) {
      obsTexts.push(sample.notas.trim());
    }
  }

  return (
    <div
      style={{
        width: `${draft.ticketWidthMm}mm`,
        fontFamily: resolveFontStack(draft.fontFamily ?? "mono"),
        border:
          draft.outerBorderStyle === "none" || (draft.outerBorderPt ?? 0.9) <= 0
            ? "none"
            : `${draft.outerBorderPt ?? 0.9}pt ${draft.outerBorderStyle ?? "solid"} #18181b`,
        borderRadius: `${draft.borderRadiusMm ?? 1}mm`,
        padding: `${draft.ticketPaddingMm ?? 1.6}mm`,
      }}
      className="bg-white text-black shadow-sm select-none"
    >
      {renderCustom("top")}

      {order.map((bId) => {
        if (hidden.has(bId)) return null;

        if (bId === "brand") {
          return (
            <div
              key="brand"
              onClick={() => onSelectTab("encabezado")}
              style={{
                borderBottom: innerBorder,
                background: draft.brandInverted ? "#18181b" : "transparent",
                color: draft.brandInverted ? "#ffffff" : "#18181b",
                padding: draft.brandInverted ? "1mm 1.2mm" : "0 0 1mm 0",
                textAlign: draft.brandAlign ?? "left",
              }}
              className={`mb-[0.8mm] cursor-pointer ${activeTab === "encabezado" ? " ring-1 ring-blue-500/60" : "hover:bg-blue-50/40"
                }`}
            >
              {draft.logoDataUrl && (
                <div
                  role="img"
                  aria-label="Logo de comanda"
                  style={{
                    width: `${draft.logoWidthMm ?? 18}mm`,
                    height: `${Math.round((draft.logoWidthMm ?? 18) * 0.45)}mm`,
                    backgroundImage: `url("${draft.logoDataUrl}")`,
                    backgroundSize: "contain",
                    backgroundRepeat: "no-repeat",
                    backgroundPosition:
                      draft.brandAlign === "center"
                        ? "center"
                        : draft.brandAlign === "right"
                          ? "right"
                          : "left",
                    margin:
                      draft.brandAlign === "center"
                        ? "0 auto 0.8mm auto"
                        : draft.brandAlign === "right"
                          ? "0 0 0.8mm auto"
                          : "0 0 0.8mm 0",
                  }}
                />
              )}
              <div
                style={{
                  fontSize: `${draft.brandFontPt ?? 7.2}pt`,
                  justifyContent:
                    draft.brandAlign === "center"
                      ? "center"
                      : draft.brandAlign === "right"
                        ? "flex-end"
                        : "space-between",
                }}
                className="flex items-center gap-1 font-bold leading-tight"
              >
                <span>{brandResolved}</span>
                {isBlank && draft.showSlotNumberOnBlank !== false && <span>#{slotNumber}</span>}
              </div>
            </div>
          );
        }

        if (bId === "guest") {
          const gr = resolveGuestRightSlot(draft);
          const rightVal =
            gr.type !== "hidden"
              ? resolvePreviewValue(gr.type, isBlank ? "blank" : gr.valueSource)
              : "";
          return (
            <div
              key="guest"
              onClick={() => onSelectTab("encabezado")}
              style={{
                borderBottom: innerBorder,
                justifyContent: draft.guestAlign ?? "space-between",
              }}
              className="flex items-baseline gap-1.5 pb-[0.8mm] mb-[0.7mm] cursor-pointer hover:bg-blue-50/40"
            >
              <span
                style={{ fontSize: `${draft.headerFontPt}pt` }}
                className="font-extrabold uppercase leading-tight truncate"
              >
                {draft.guestNameMode === "blank_line" && !isBlank ? (
                  <>
                    {draft.alwaysShowHonorificLabel && draft.honorificLabel
                      ? `${draft.honorificLabel} `
                      : ""}
                    <span className="inline-block min-w-[26mm] border-b border-black">&nbsp;</span>
                  </>
                ) : (
                  displayName
                )}
              </span>

              {gr.type !== "hidden" && (
                <span
                  style={{ fontSize: `${gr.fontPt}pt` }}
                  className="inline-flex items-baseline gap-[0.7mm] font-bold whitespace-nowrap shrink-0"
                >
                  {gr.label.trim() ? <b>{gr.label.trim()}</b> : null}
                  {gr.displayStyle === "box" ? (
                    <b className="inline-block border border-black px-[1.4mm] py-[0.3mm] rounded-[0.8mm] font-black leading-none">
                      {rightVal || "\u00a0\u00a0"}
                    </b>
                  ) : gr.displayStyle === "inverted" ? (
                    <b className="inline-block bg-black text-white px-[1.4mm] py-[0.3mm] rounded-[0.8mm] font-black leading-none">
                      {rightVal || "\u00a0\u00a0"}
                    </b>
                  ) : gr.displayStyle === "plain" ? (
                    <b>{rightVal || "______"}</b>
                  ) : (
                    <span
                      style={{
                        width: rightVal ? "auto" : `${gr.widthMm}mm`,
                        minWidth: `${gr.widthMm}mm`,
                      }}
                      className="inline-block border-b border-zinc-700 px-[0.4mm] text-center font-bold"
                    >
                      {rightVal || "\u00a0"}
                    </span>
                  )}
                </span>
              )}
            </div>
          );
        }

        if (bId === "meta") {
          return (
            <div key="meta">
              <div
                onClick={() => onSelectTab("encabezado")}
                style={{ borderBottom: innerBorder }}
                className="flex flex-col gap-[0.9mm] pb-[1mm] mb-[0.8mm] cursor-pointer hover:bg-blue-50/40"
              >
                {renderMetaRow(1)}
                {renderMetaRow(2)}
                {renderMetaRow(3)}
              </div>
              {renderCustom("after_header")}
            </div>
          );
        }

        if (bId === "courses") {
          return (
            <table
              key="courses"
              onClick={() => onSelectTab("tabla")}
              style={{
                fontFamily: resolveFontStack(draft.tableFontFamily ?? "sans"),
                fontSize: `${draft.dishFontPt}pt`,
                lineHeight: draft.lineHeight ?? specLineHeight,
              }}
              className={`w-full table-fixed border-collapse text-left cursor-pointer ${activeTab === "tabla" ? "ring-1 ring-blue-500/60" : ""
                }`}
            >
              <thead>
                <tr
                  style={{
                    fontFamily: resolveFontStack(draft.fontFamily ?? "mono"),
                    fontSize: `${draft.tableHeaderFontPt ?? 5.8}pt`,
                  }}
                  className="border-b border-black uppercase"
                >
                  <th style={{ width: `${widths.dish}%` }} className="relative py-[1.5px] pr-1">
                    {draft.courseHeaderLabel ?? "CURSO"}
                    {onStartColDrag && showChange && (
                      <span
                        onMouseDown={(e) => onStartColDrag(e, "colDishPct", "colChangePct")}
                        title="Arrastra para redimensionar columna"
                        className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-500"
                      />
                    )}
                  </th>
                  {showChange && (
                    <th style={{ width: `${widths.change}%` }} className="relative py-[1.5px] pr-1">
                      {draft.changeHeaderLabel ?? "CAMBIO"}
                      {onStartColDrag && showTrab && (
                        <span
                          onMouseDown={(e) => onStartColDrag(e, "colChangePct", "colTrabPct")}
                          title="Arrastra para redimensionar columna"
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-500"
                        />
                      )}
                    </th>
                  )}
                  {showTrab && (
                    <th
                      style={{
                        width: `${widths.trab}%`,
                        borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b`,
                      }}
                      className="relative text-center"
                    >
                      {draft.trabHeaderLabel ?? "TRAB"}
                      {onStartColDrag && showSale && (
                        <span
                          onMouseDown={(e) => onStartColDrag(e, "colTrabPct", "colSalePct")}
                          title="Arrastra para redimensionar columna"
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-blue-500"
                        />
                      )}
                    </th>
                  )}
                  {showSale && (
                    <th
                      style={{
                        width: `${widths.sale}%`,
                        borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b`,
                      }}
                      className="text-center"
                    >
                      {draft.saleHeaderLabel ?? "SALE"}
                    </th>
                  )}
                  {showExtra && (
                    <th
                      style={{
                        width: `${widths.extra}%`,
                        borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b`,
                      }}
                      className="text-center"
                    >
                      {draft.extraLaneHeaderLabel ?? "FIRMA"}
                    </th>
                  )}
                </tr>
              </thead>

              {sampleSections.map(([secName, dishes]) => (
                <tbody key={secName}>
                  {draft.showSectionHeaders !== false && (
                    <tr>
                      <td
                        colSpan={
                          draft.sectionFullWidth !== false
                            ? widths.visibleCount
                            : 1 + (showChange ? 1 : 0)
                        }
                        style={{
                          background: draft.sectionBgColor ?? "#18181b",
                          color: draft.sectionTextColor ?? "#ffffff",
                          fontFamily: resolveFontStack(draft.fontFamily ?? "mono"),
                          fontSize: `${draft.sectionFontPt}pt`,
                          textAlign: draft.sectionAlign ?? "center",
                          padding: `${Math.max(1.5, draft.rowPaddingPx - 0.1)}px 1.8px`,
                        }}
                        className="font-bold uppercase tracking-wider border-b border-black"
                      >
                        {secName}
                      </td>
                      {draft.sectionFullWidth === false && showTrab && (
                        <td
                          style={{ borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b` }}
                        />
                      )}
                      {draft.sectionFullWidth === false && showSale && (
                        <td
                          style={{ borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b` }}
                        />
                      )}
                      {draft.sectionFullWidth === false && showExtra && (
                        <td
                          style={{ borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b` }}
                        />
                      )}
                    </tr>
                  )}

                  {dishes.map((dish) => {
                    const rawChange =
                      sample && getDishChangeLabel ? getDishChangeLabel(sample, dish) : "";
                    const cleanBody = rawChange ? rawChange.replace(/^\*\s*/, "").trim() : "";
                    const formatted = cleanBody ? `${prefix}${cleanBody}` : "";
                    const rowBg =
                      formatted && draft.highlightChangedRows !== false ? "#f4f4f5" : undefined;

                    const marker =
                      draft.checkColumnStyle === "boxes" ? (
                        <span
                          style={{
                            width: `${draft.boxMarkerSizeMm ?? 2.8}mm`,
                            height: `${draft.boxMarkerSizeMm ?? 2.8}mm`,
                            borderRadius: draft.boxMarkerShape === "circle" ? "999px" : "0",
                          }}
                          className="inline-block border border-black"
                        />
                      ) : (
                        "\u00a0"
                      );

                    return (
                      <tr key={dish.id}>
                        <td
                          style={{
                            padding: `${draft.rowPaddingPx}px 1.6px`,
                            borderBottom: `${draft.rowBorderPt ?? 0.45}pt solid #d4d4d8`,
                            background: rowBg,
                          }}
                          className={draft.wrapDishNames ? "break-words" : "truncate"}
                        >
                          {dish.platillo}
                        </td>
                        {showChange && (
                          <td
                            style={{
                              padding: `${draft.rowPaddingPx}px 1.6px`,
                              fontSize: `${draft.changeFontPt ?? draft.dishFontPt}pt`,
                              borderBottom: `${draft.rowBorderPt ?? 0.45}pt solid #d4d4d8`,
                              background: rowBg,
                            }}
                            className="font-bold break-words"
                          >
                            {formatted}
                          </td>
                        )}
                        {showTrab && (
                          <td
                            style={{
                              borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b`,
                              borderBottom: `${draft.rowBorderPt ?? 0.45}pt solid #d4d4d8`,
                            }}
                            className="text-center"
                          >
                            {marker}
                          </td>
                        )}
                        {showSale && (
                          <td
                            style={{
                              borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b`,
                              borderBottom: `${draft.rowBorderPt ?? 0.45}pt solid #d4d4d8`,
                            }}
                            className="text-center"
                          >
                            {marker}
                          </td>
                        )}
                        {showExtra && (
                          <td
                            style={{
                              borderLeft: `${draft.laneBorderPt ?? 0.6}pt solid #18181b`,
                              borderBottom: `${draft.rowBorderPt ?? 0.45}pt solid #d4d4d8`,
                            }}
                            className="text-center"
                          >
                            {marker}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          );
        }

        if (bId === "observations") {
          return (
            <div key="observations">
              {renderCustom("before_obs")}
              <div
                onClick={() => onSelectTab("observaciones")}
                style={{
                  minHeight: `${draft.obsMinHeightMm}mm`,
                  borderTop: draft.obsInnerFrame ? undefined : innerBorder,
                  border: draft.obsInnerFrame ? "0.7pt solid #18181b" : undefined,
                  padding: draft.obsInnerFrame ? "1.2mm" : "1.1mm 0 0 0",
                }}
                className={`relative mt-[0.9mm] cursor-pointer ${activeTab === "observaciones" ? "ring-1 ring-blue-500/60" : "hover:bg-blue-50/40"
                  }`}
              >
                {(draft.obsTitle ?? "OBSERVACIONES:").trim() && (
                  <p
                    style={{ fontSize: `${draft.obsTitleFontPt ?? 6.8}pt` }}
                    className="font-bold mb-[0.7mm]"
                  >
                    {draft.obsTitle ?? "OBSERVACIONES:"}
                  </p>
                )}
                {obsTexts.length > 0 && (
                  <p
                    style={{ fontSize: `${draft.obsTextFontPt ?? 7.7}pt` }}
                    className="font-bold leading-tight break-words mb-[0.8mm]"
                  >
                    {obsTexts.join(" / ")}
                  </p>
                )}
                {Array.from({ length: Math.max(0, draft.obsGuideLines ?? 0) }, (_, idx) => (
                  <div key={idx} className="h-[4.5mm] border-b border-zinc-400" />
                ))}

                {onStartObsDrag && (
                  <div
                    onMouseDown={onStartObsDrag}
                    title="Arrastra para estirar el espacio de observaciones (mm)"
                    className="absolute left-0 right-0 -bottom-2 h-2.5 cursor-ns-resize flex items-center justify-center group"
                  >
                    <div className="w-12 h-1 rounded-full bg-blue-500/70 group-hover:bg-blue-600" />
                  </div>
                )}
              </div>
            </div>
          );
        }

        return null;
      })}

      {renderCustom("bottom")}
    </div>
  );
}