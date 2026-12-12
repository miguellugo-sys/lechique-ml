"use client";

import { useEffect, useState } from "react";
import {
  computeAdaptivePrintSpec, formatTicketSurname, formatTicketTime,
  printAdaptiveBlankTickets, printAdaptiveTurnoTickets,
} from "@/lib/printTickets";
import { useTicketLayoutConfig, validateTicketLayout, type TicketLayoutConfig } from "@/lib/ticketLayoutConfig";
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

export function TicketDesignerStudio(props: Props) {
  const layout = useTicketLayoutConfig();
  const [live, setLive] = useState<{ comandas: ShiftComanda[]; sections: Array<[string, MenuItem[]]> } | null>(null);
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
            client.from("shift_comandas").select("*").eq("fecha", date).order("created_at", { ascending: false }),
            client.from("menu_items").select("*").eq("activo", true).order("orden"),
          ]);
          if (orders.error) throw orders.error;
          if (menu.error) throw menu.error;
          const groups = new Map<string, MenuItem[]>();
          for (const dish of (menu.data ?? []) as MenuItem[]) {
            const section = dish.seccion || "TIEMPOS";
            groups.set(section, [...(groups.get(section) ?? []), dish]);
          }
          if (active) setLive({ comandas: unpackShiftComandasRows(orders.data ?? [], date), sections: [...groups] });
        } catch (error) {
          if (active) setPreviewError(error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : "No se pudieron cargar los datos del turno.");
        }
      })();
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [props.profile.role, props.comandas, props.groupedSections]);
  if (props.profile.role !== "admin") return null;
  if (!layout.loaded) return <p role="status">Cargando diseño oficial…</p>;
  if (layout.error) return <p role="alert">No se pudo cargar el diseño: {layout.error} <button type="button" onClick={() => void layout.refresh()}>Reintentar</button></p>;
  return <>
    {previewError && <p role="alert">No se pudo cargar la vista del turno: {previewError}</p>}
    <DesignerEditor {...props} comandas={props.comandas ?? live?.comandas} groupedSections={props.groupedSections ?? live?.sections}
      getDishChangeLabel={props.getDishChangeLabel ?? ((c, d) => c.sustituciones?.[d.id] || c.sustituciones?.[d.platillo] || null)}
      getObservationsText={props.getObservationsText ?? ((c) => [...sanitizeAllergyList(c.alergias_limpias), sanitizeCelebrationText(c.celebraciones)].filter(Boolean))}
      initial={layout.config} save={layout.save} />
  </>;
}

type Block = "Encabezado" | "PAX / Mesero / Mesa" | "Tabla de Tiempos" | "Carriles TRAB / SALE" | "Observaciones";

function DesignerEditor({ initial, save, comandas = [], groupedSections = [], getDishChangeLabel, getObservationsText, onClose }: Props & {
  initial: TicketLayoutConfig;
  save: (value: TicketLayoutConfig) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial);
  const [block, setBlock] = useState<Block>("Encabezado");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const sample = comandas[0];
  const sampleSections: Array<[string, MenuItem[]]> = groupedSections.length ? groupedSections : [["TIEMPOS", [{ id: "sample", orden: 1, seccion: "TIEMPOS", platillo: "Platillo", descripcion: null, activo: true }]]];
  const spec = computeAdaptivePrintSpec({
    mode: draft.orientation, totalCourses: sampleSections.reduce((n, [, dishes]) => n + dishes.length, 0),
    sectionCount: sampleSections.length, ticketCount: comandas.length, layout: draft,
  });
  const inputClass = "w-full rounded-lg border border-slate-300 p-2 text-sm";
  const buttonClass = "rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100";
  const numeric = (label: string, key: keyof TicketLayoutConfig, min: number, max: number, step = 1) =>
    <label className="block text-xs font-semibold">{label}
      <input className={inputClass} type="number" min={min} max={max} step={step} value={Number(draft[key])}
        onChange={(event) => setDraft({ ...draft, [key]: event.target.valueAsNumber })} />
    </label>;
  function printTest() {
    try {
      validateTicketLayout(draft);
      if (sample && getDishChangeLabel && getObservationsText) {
        printAdaptiveTurnoTickets({ comandas: [sample], groupedSections: sampleSections, headerTitle: "Le Chique · Prueba", spec, getDishChangeLabel, getObservationsText });
      } else {
        printAdaptiveBlankTickets({ groupedSections: sampleSections, headerTitle: "Le Chique · Prueba", spec });
      }
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo imprimir la prueba.");
    }
  }
  async function saveDesign() {
    setSaving(true);
    try {
      await save(draft);
      setMessage("Diseño oficial guardado.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "No se pudo guardar el diseño.");
    } finally { setSaving(false); }
  }
  return <section className="rounded-2xl bg-white p-4 text-slate-900 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">Diseñador de Comanda</h2>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={printTest}>Imprimir Prueba</button>
        <button type="button" disabled={saving} className="rounded-lg bg-black px-3 py-2 text-sm text-white disabled:opacity-50" onClick={() => void saveDesign()}>Guardar Diseño Oficial</button>
        {onClose && <button type="button" className={buttonClass} onClick={onClose}>Cerrar</button>}
      </div>
    </div>
    {message && <p role="status" className="my-2 text-sm">{message}</p>}
    {!sample && <p className="mt-2 text-xs text-slate-600">Sin comandas del turno para previsualizar; se muestra una plantilla de ejemplo.</p>}
    <div className="mt-4 flex flex-wrap items-start gap-6">
      <div className="max-w-full overflow-auto bg-slate-100 p-4">
        <div aria-label="Regla milimétrica" style={{ width: `${draft.ticketWidthMm}mm`, height: "5mm", backgroundImage: "repeating-linear-gradient(to right, #555 0, #555 1px, transparent 1px, transparent 1mm)" }} />
        <div style={{ width: `${draft.ticketWidthMm}mm` }} className="border border-black bg-white p-[1.6mm] text-black">
          <button type="button" onClick={() => setBlock("Encabezado")} className={`block w-full text-left ${draft.innerBoxes ? "border-b border-black" : ""} ${block === "Encabezado" ? "outline outline-blue-500" : ""}`} style={{ fontSize: `${draft.headerFontPt}pt` }}>
            <b>Le Chique</b><br />{sample ? formatTicketSurname(sample.huesped, draft.showHonorific) : "RESERVA"} · {sample ? formatTicketTime(sample.hora, draft.timeFormat) : "6:00 PM"}
          </button>
          <button type="button" onClick={() => setBlock("PAX / Mesero / Mesa")} className={`flex w-full items-center gap-1 py-1 text-[7pt] ${block === "PAX / Mesero / Mesa" ? "outline outline-blue-500" : ""}`}>
            PAX: <b className="border border-black px-1 text-[12.5pt] font-black">{sample?.pax ?? 2}</b> MESERO: <span className="min-w-0 flex-1 border-b border-black text-left">{sample?.mesero || "\u00a0"}</span> MESA: <span className="w-[7mm] border-b border-black">&nbsp;</span>
          </button>
          <table className="w-full table-fixed border-collapse text-left" style={{ fontSize: `${draft.dishFontPt}pt`, lineHeight: spec.lineHeight }}>
            <thead><tr className="border-b border-black text-[5.2pt]">
              <th className="w-[44%]"><button type="button" onClick={() => setBlock("Tabla de Tiempos")}>CURSO</button></th>
              <th className="w-[28%]"><button type="button" onClick={() => setBlock("Tabla de Tiempos")}>CAMBIO</button></th>
              <th className="w-[14%] border-l border-black text-center"><button type="button" onClick={() => setBlock("Carriles TRAB / SALE")}>TRAB</button></th>
              <th className="w-[14%] border-l border-black text-center"><button type="button" onClick={() => setBlock("Carriles TRAB / SALE")}>SALE</button></th>
            </tr></thead>
            {sampleSections.map(([name, dishes]) => <tbody key={name}>
              <tr><td colSpan={2} className="bg-black text-center font-bold text-white" style={{ fontSize: `${draft.sectionFontPt}pt`, padding: `${Math.max(1.6, draft.rowPaddingPx - 0.1)}px` }}>
                <button type="button" className="w-full" onClick={() => setBlock("Tabla de Tiempos")}>{name}</button>
              </td><td className="border-l border-black" /><td className="border-l border-black" /></tr>
              {dishes.map((dish) => {
                const change = sample && getDishChangeLabel ? getDishChangeLabel(sample, dish) : "";
                return <tr key={dish.id}>
                  <td className={`border-b border-slate-300 ${block === "Tabla de Tiempos" ? "outline outline-blue-500" : ""}`} style={{ padding: `${draft.rowPaddingPx}px 1.6px` }}>
                    <button type="button" onClick={() => setBlock("Tabla de Tiempos")} className={`block w-full text-left ${draft.wrapDishNames ? "break-words" : "truncate"}`}>{dish.platillo}</button>
                  </td>
                  <td className="border-b border-slate-300 break-words font-bold" style={{ padding: `${draft.rowPaddingPx}px 1.6px` }}>{change}</td>
                  {["TRAB", "SALE"].map((lane) => <td key={lane} className={`border-l border-black text-center ${block === "Carriles TRAB / SALE" ? "outline outline-blue-500" : ""}`}>
                    <button type="button" aria-label={`Carril ${lane}`} className="w-full" onClick={() => setBlock("Carriles TRAB / SALE")}>{draft.checkColumnStyle === "boxes" ? "□" : "\u00a0"}</button>
                  </td>)}
                </tr>;
              })}
            </tbody>)}
          </table>
          <button type="button" onClick={() => setBlock("Observaciones")} className={`block w-full text-left text-[7pt] ${draft.innerBoxes ? "border-t border-black" : ""} ${block === "Observaciones" ? "outline outline-blue-500" : ""}`} style={{ minHeight: `${draft.obsMinHeightMm}mm` }}><b>OBSERVACIONES:</b><br />{sample && getObservationsText?.(sample).join(" / ")}</button>
        </div>
      </div>
      <div className="grid min-w-[220px] max-w-sm flex-1 gap-3">
        <p className="font-semibold">Bloque: {block}</p>
        {numeric("Ancho de comanda (mm)", "ticketWidthMm", 40, 100, 0.5)}
        <label className="text-xs font-semibold">Orientación<select className={inputClass} value={draft.orientation} onChange={(e) => setDraft({ ...draft, orientation: e.target.value as TicketLayoutConfig["orientation"] })}><option value="landscape">Horizontal</option><option value="portrait">Vertical</option></select></label>
        {numeric("Columnas por hoja (máximo 3 en vertical)", "columnsPerPage", 1, 5)}
        {numeric("Margen de página (mm)", "pageMarginMm", 0, 25, 0.5)}
        {numeric("Separación entre columnas (mm)", "columnGapMm", 0, 20, 0.5)}
        {block === "Encabezado" && <>{numeric("Letra de encabezado (pt)", "headerFontPt", 6, 20, 0.5)}<label><input type="checkbox" checked={draft.showHonorific} onChange={(e) => setDraft({ ...draft, showHonorific: e.target.checked })} /> Prefijo SR./SRA. cuando esté presente</label><label>Hora <select className={inputClass} value={draft.timeFormat} onChange={(e) => setDraft({ ...draft, timeFormat: e.target.value as TicketLayoutConfig["timeFormat"] })}><option value="12h">12 horas</option><option value="24h">24 horas</option></select></label></>}
        {block === "Tabla de Tiempos" && <>{numeric("Platillo (pt)", "dishFontPt", 5, 14, 0.1)}{numeric("Sección (pt)", "sectionFontPt", 5, 14, 0.1)}{numeric("Espaciado de filas (px)", "rowPaddingPx", 0, 10, 0.1)}<label><input type="checkbox" checked={draft.wrapDishNames} onChange={(e) => setDraft({ ...draft, wrapDishNames: e.target.checked })} /> Ajustar nombres largos</label></>}
        {block === "Carriles TRAB / SALE" && <label>Estilo<select className={inputClass} value={draft.checkColumnStyle} onChange={(e) => setDraft({ ...draft, checkColumnStyle: e.target.value as TicketLayoutConfig["checkColumnStyle"] })}><option value="open_lanes">Carriles abiertos para plumón</option><option value="boxes">Cuadritos</option></select></label>}
        {block === "Observaciones" && numeric("Altura mínima (mm)", "obsMinHeightMm", 10, 100)}
        <label><input type="checkbox" checked={draft.innerBoxes} onChange={(e) => setDraft({ ...draft, innerBoxes: e.target.checked })} /> Cajas internas</label>
      </div>
    </div>
  </section>;
}
