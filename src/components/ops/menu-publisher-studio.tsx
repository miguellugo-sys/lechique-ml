"use client";

import { useCallback, useEffect, useState } from "react";
import {
  buildPublisherPrintHtml, PAPER_PRESETS, validatePublisherDocument,
  type PublisherDocument, type PublisherItem, type PublisherPaper, type PublisherSection, type PublisherTemplate,
} from "@/lib/menuPublisher";
import { getSupabaseClient } from "@/lib/supabase";
import type { UserProfile } from "@/types/ops";

const allowedRoles = ["admin", "hostess", "gerente_capitan", "sous_chef"];
const button = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-100 disabled:opacity-50";
const field = "w-full rounded border border-slate-300 bg-white px-2 py-1 text-sm disabled:bg-slate-100";

function errorMessage(cause: unknown, fallback: string): string {
  if (cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string") return cause.message;
  return fallback;
}

export function MenuPublisherStudio({ profile }: { profile: UserProfile }) {
  const [templates, setTemplates] = useState<PublisherTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PublisherDocument | null>(null);
  const [name, setName] = useState("");
  const [baseline, setBaseline] = useState("");
  const [version, setVersion] = useState("");
  const [editMaster, setEditMaster] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const selected = templates.find((item) => item.id === selectedId);
  const editable = Boolean(selected && (!selected.is_master || (profile.role === "admin" && editMaster)));
  const dirty = Boolean(draft && JSON.stringify({ name, draft }) !== baseline);

  const load = useCallback(async () => {
    try {
      const { data, error: queryError } = await getSupabaseClient().from("print_studio_templates")
        .select("id,name,is_master,parent_template_id,content,created_by,updated_at").order("name");
      if (queryError) throw queryError;
      const rows = (data ?? []).map((row) => ({ ...row, content: validatePublisherDocument(row.content) })) as PublisherTemplate[];
      setTemplates(rows);
      setError("");
      return rows;
    } catch (cause) {
      setError(errorMessage(cause, "No se pudieron cargar las plantillas."));
      return null;
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { if (allowedRoles.includes(profile.role)) void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load, profile.role]);

  function choose(row: PublisherTemplate, force = false) {
    if (!force && dirty && !window.confirm("Hay cambios sin guardar. ¿Descartarlos?")) return;
    const next = structuredClone(row.content);
    setSelectedId(row.id); setDraft(next); setName(row.name);
    setBaseline(JSON.stringify({ name: row.name, draft: next }));
    setVersion(row.updated_at);
    setEditMaster(false); setError(""); setMessage("");
  }
  async function createCopy() {
    if (!selected || !draft) return;
    const proposed = window.prompt("Nombre corto para la copia:", `${selected.name} - copia`);
    if (proposed === null) return;
    const copyName = proposed.trim() || `${selected.name} - copia`;
    setBusy(true); setError("");
    try {
      const content = validatePublisherDocument(draft);
      const parent = selected.is_master ? selected.id : selected.parent_template_id;
      const { data, error: insertError } = await getSupabaseClient().from("print_studio_templates")
        .insert({ name: copyName, content, parent_template_id: parent, is_master: false, created_by: profile.id })
        .select("id,name,is_master,parent_template_id,content,created_by,updated_at").single();
      if (insertError) throw insertError;
      const row = { ...data, content: validatePublisherDocument(data.content) } as PublisherTemplate;
      setTemplates((current) => [...current, row]); choose(row, true); setMessage("Copia editable creada.");
    } catch (cause) { setError(errorMessage(cause, "No se pudo crear la copia.")); }
    finally { setBusy(false); }
  }
  async function save(promote = false) {
    if (!selected || !draft || (!editable && !promote)) return;
    if (promote && (profile.role !== "admin" || selected.is_master || !window.confirm("¿Promover esta copia a plantilla maestra?"))) return;
    setBusy(true); setError("");
    try {
      const trimmedName = name.trim();
      if (!trimmedName || trimmedName.length > 120) throw new Error("Escribe un nombre de 1 a 120 caracteres.");
      const content = validatePublisherDocument(draft);
      const patch = promote
        ? { name: trimmedName, content, is_master: true, parent_template_id: null }
        : { name: trimmedName, content };
      const { data, error: saveError } = await getSupabaseClient().from("print_studio_templates")
        .update(patch).eq("id", selected.id).eq("updated_at", version)
        .select("id,name,is_master,parent_template_id,content,created_by,updated_at").maybeSingle();
      if (saveError) throw saveError;
      if (!data) throw new Error("La plantilla cambió o fue eliminada en otro dispositivo. Recarga antes de guardar.");
      const row = { ...data, content: validatePublisherDocument(data.content) } as PublisherTemplate;
      setTemplates((current) => current.map((item) => item.id === row.id ? row : item));
      choose(row, true); setMessage(promote ? "Copia promovida a maestra." : "Plantilla guardada.");
    } catch (cause) { setError(errorMessage(cause, "No se pudo guardar.")); }
    finally { setBusy(false); }
  }
  async function restore() {
    if (!selected?.parent_template_id || !window.confirm("¿Restaurar el contenido y medidas desde la maestra? Los cambios actuales se perderán.")) return;
    setBusy(true); setError("");
    try {
      const { data, error: queryError } = await getSupabaseClient().from("print_studio_templates")
        .select("content").eq("id", selected.parent_template_id).eq("is_master", true).single();
      if (queryError) throw queryError;
      setDraft(validatePublisherDocument(data.content));
      setMessage("Contenido restaurado. Guarda la copia para conservarlo.");
    } catch (cause) { setError(errorMessage(cause, "No se pudo restaurar la maestra.")); }
    finally { setBusy(false); }
  }
  async function remove() {
    if (!selected || selected.is_master || !window.confirm(`¿Eliminar la copia "${selected.name}"?`)) return;
    setBusy(true); setError("");
    try {
      const { data, error: deleteError } = await getSupabaseClient().from("print_studio_templates")
        .delete().eq("id", selected.id).eq("updated_at", version).select("id").maybeSingle();
      if (deleteError) throw deleteError;
      if (!data) throw new Error("La copia cambió o ya fue eliminada. Recarga antes de eliminar.");
      setTemplates((current) => current.filter((item) => item.id !== selected.id));
      setSelectedId(null); setDraft(null); setBaseline(""); setMessage("Copia eliminada.");
    } catch (cause) { setError(errorMessage(cause, "No se pudo eliminar.")); }
    finally { setBusy(false); }
  }
  function print() {
    if (!draft) return;
    try {
      const doc = validatePublisherDocument(draft);
      if (!doc.title.trim() && !doc.sections.some((section) => section.name.trim() || section.items.some((item) => item.main.trim() || item.secondary.trim()))) {
        throw new Error("La plantilla está vacía; captura el contenido antes de imprimir.");
      }
      const html = buildPublisherPrintHtml(doc);
      const win = window.open("", "_blank", "width=900,height=800");
      if (!win) throw new Error("El navegador bloqueó la ventana de impresión. Permite ventanas emergentes e inténtalo de nuevo.");
      win.document.open(); win.document.write(html); win.document.close();
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo preparar la impresión."); }
  }
  function updatePaper(patch: Partial<PublisherPaper>) {
    setDraft((current) => current ? { ...current, paper: { ...current.paper, ...patch } } : current);
  }
  function updateSections(sections: PublisherSection[]) {
    setDraft((current) => current ? { ...current, sections } : current);
  }
  function updateSection(index: number, patch: Partial<PublisherSection>) {
    if (!draft) return;
    updateSections(draft.sections.map((section, i) => i === index ? { ...section, ...patch } : section));
  }
  function move<T>(items: T[], index: number, direction: number): T[] {
    const target = index + direction;
    if (target < 0 || target >= items.length) return items;
    const next = [...items]; [next[index], next[target]] = [next[target], next[index]]; return next;
  }
  function newItem(): PublisherItem { return { id: crypto.randomUUID(), main: "", secondary: "" }; }
  const numeric = (label: string, key: keyof PublisherPaper, min: number, max: number, step = 1) =>
    <label className="text-xs font-semibold">{label}<input className={field} disabled={!editable} type="number" min={min} max={max} step={step} value={Number(draft?.paper[key])}
      onChange={(event) => updatePaper({ [key]: event.target.valueAsNumber })} /></label>;

  if (!allowedRoles.includes(profile.role)) return <p role="alert">No tienes acceso a Papelería &amp; Menús.</p>;
  return <div className="mx-auto max-w-screen-2xl p-4 text-slate-900">
    <h1 className="text-2xl font-bold">Papelería &amp; Menús</h1>
    <p className="text-sm text-slate-600">Plantillas maestras oficiales y copias de trabajo para opalina.</p>
    {error && <div role="alert" className="my-3 rounded-lg bg-red-50 p-3 text-red-800">{error} <button type="button" className="underline" onClick={() => void load()}>Recargar lista</button></div>}
    {message && <p role="status" className="my-2 text-sm text-green-800">{message}</p>}
    {loading ? <p role="status">Cargando plantillas…</p> : <div className="mt-4 grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
      <aside className="rounded-xl bg-white p-3 shadow-sm">
        {[{ label: "1. Plantillas Maestras Oficiales", master: true }, { label: "2. Copias de Trabajo / Personalizadas", master: false }].map((group) =>
          <div key={group.label} className="mb-5">
            <h2 className="mb-2 text-xs font-bold uppercase">{group.label}</h2>
            {templates.filter((item) => item.is_master === group.master).map((item) =>
              <button type="button" key={item.id} onClick={() => choose(item)} aria-current={selectedId === item.id ? "true" : undefined}
                className={`mb-1 block w-full rounded-lg p-2 text-left text-sm ${selectedId === item.id ? "bg-slate-900 text-white" : "hover:bg-slate-100"}`}>{item.is_master ? "🔒 " : ""}{item.name}</button>)}
          </div>)}
      </aside>
      {selected && draft ? <div className="min-w-0 space-y-4">
        <div className="rounded-xl bg-white p-3 shadow-sm">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-48 flex-1 text-xs font-semibold">Nombre de plantilla<input className={field} disabled={!editable} value={name} onChange={(e) => setName(e.target.value)} /></label>
            {selected.is_master && profile.role === "admin" && <label className="text-sm"><input type="checkbox" checked={editMaster} onChange={(e) => setEditMaster(e.target.checked)} /> Editar Plantilla Maestra</label>}
            <button type="button" className={button} disabled={busy} onClick={() => void createCopy()}>Crear copia editable para modificar</button>
            {editable && <button type="button" className="rounded-lg bg-black px-3 py-2 text-sm text-white disabled:opacity-50" disabled={busy} onClick={() => void save()}>Guardar {selected.is_master ? "maestra" : "copia"}</button>}
            {!selected.is_master && profile.role === "admin" && <button type="button" className={button} disabled={busy} onClick={() => void save(true)}>Promover esta copia a Maestra</button>}
            {!selected.is_master && selected.parent_template_id && <button type="button" className={button} disabled={busy} onClick={() => void restore()}>Restaurar desde la maestra</button>}
            {!selected.is_master && <button type="button" className={button} disabled={busy} onClick={() => void remove()}>Eliminar copia</button>}
          </div>
          {selected.is_master && !editable && <p className="mt-2 text-sm text-slate-600">Maestra bloqueada: imprime directamente o crea una copia editable para modificarla.</p>}
          {dirty && <p className="mt-1 text-xs text-amber-700">Cambios sin guardar</p>}
        </div>
        <div className="grid items-start gap-4 xl:grid-cols-[240px_minmax(0,1fr)]">
          <div className="space-y-3 rounded-xl bg-white p-3 shadow-sm">
            <h2 className="font-bold">Papel y calibración</h2>
            <label className="block text-xs font-semibold">Preset
              <select className={field} disabled={!editable} value="" onChange={(e) => {
                const preset = PAPER_PRESETS[Number(e.target.value)];
                if (preset) updatePaper({ widthMm: preset.widthMm, heightMm: preset.heightMm, duplicateStrips: false });
              }}><option value="">Seleccionar tamaño…</option>{PAPER_PRESETS.map((preset, i) => <option value={i} key={preset.label}>{preset.label}</option>)}</select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {numeric("Ancho (mm)", "widthMm", 50, 300, 0.5)}{numeric("Alto (mm)", "heightMm", 50, 420, 0.5)}
              {numeric("Margen superior (mm)", "marginTopMm", 0, 100, 0.5)}{numeric("Margen inferior (mm)", "marginBottomMm", 0, 100, 0.5)}
              {numeric("Margen izquierdo (mm)", "marginLeftMm", 0, 100, 0.5)}{numeric("Margen derecho (mm)", "marginRightMm", 0, 100, 0.5)}
              {numeric("Offset X (mm)", "offsetXmm", -30, 30, 0.5)}{numeric("Offset Y (mm)", "offsetYmm", -30, 30, 0.5)}
              {numeric("Título (pt)", "titlePt", 6, 48, 0.5)}{numeric("Sección (pt)", "sectionPt", 6, 36, 0.5)}
              {numeric("Platillo (pt)", "itemPt", 5, 30, 0.5)}{numeric("Interlineado", "lineHeight", 0.8, 3, 0.05)}
            </div>
            <label className="block text-sm"><input type="checkbox" disabled={!editable} checked={draft.paper.duplicateStrips} onChange={(e) => updatePaper({ duplicateStrips: e.target.checked })} /> Duplicar 2 tiras gemelas en espejo para guillotina (Carta)</label>
            <button type="button" className="w-full rounded-lg bg-black px-3 py-2 text-white" onClick={print}>Imprimir en Opalina</button>
            <p className="text-xs text-slate-600">En el cuadro de impresión selecciona Escala: 100% (Tamaño real) y Márgenes: Ninguno.</p>
          </div>
          <div className="max-w-full overflow-auto bg-slate-200 p-4">
            <div className="relative mx-auto flex bg-white text-center text-black shadow-md" style={{ width: `${draft.paper.widthMm}mm`, minHeight: `${draft.paper.heightMm}mm`, fontFamily: "Georgia, serif" }}>
              <div style={{ width: `${draft.paper.duplicateStrips ? draft.paper.widthMm / 2 : draft.paper.widthMm}mm`, padding: `${draft.paper.marginTopMm}mm ${draft.paper.marginRightMm}mm ${draft.paper.marginBottomMm}mm ${draft.paper.marginLeftMm}mm`, transform: `translate(${draft.paper.offsetXmm}mm, ${draft.paper.offsetYmm}mm)`, lineHeight: draft.paper.lineHeight }}>
                <textarea aria-label="Título del menú" rows={1} disabled={!editable} placeholder="Título" className="mb-[5mm] block w-full resize-none bg-transparent text-center outline-blue-500 [field-sizing:content] disabled:text-black" style={{ fontSize: `${draft.paper.titlePt}pt` }} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                {draft.sections.map((section, index) => <div key={section.id} className="relative mt-[4mm]">
                  <textarea aria-label={`Sección ${index + 1}`} rows={1} disabled={!editable} placeholder="Sección" className="mb-[2mm] block w-full resize-none bg-transparent text-center font-bold outline-blue-500 [field-sizing:content] disabled:text-black" style={{ fontSize: `${draft.paper.sectionPt}pt` }} value={section.name} onChange={(e) => updateSection(index, { name: e.target.value })} />
                  {editable && <div className="absolute left-full top-0 flex gap-2 bg-white p-1 text-xs"><button type="button" onClick={() => updateSections(move(draft.sections, index, -1))} aria-label="Subir sección">↑</button><button type="button" onClick={() => updateSections(move(draft.sections, index, 1))} aria-label="Bajar sección">↓</button><button type="button" onClick={() => updateSections(draft.sections.filter((_, i) => i !== index))} aria-label="Eliminar sección">×</button></div>}
                  {section.items.map((item, itemIndex) => <div key={item.id} className="relative mb-[2.5mm]">
                    <textarea aria-label={`Platillo o vino ${itemIndex + 1}`} rows={1} disabled={!editable} placeholder="Platillo / vino" className="block w-full resize-none bg-transparent text-center font-bold outline-blue-500 [field-sizing:content] disabled:text-black" style={{ fontSize: `${draft.paper.itemPt}pt`, lineHeight: draft.paper.lineHeight }} value={item.main} onChange={(e) => updateSection(index, { items: section.items.map((row, i) => i === itemIndex ? { ...row, main: e.target.value } : row) })} />
                    {(editable || item.secondary) && <textarea aria-label={`Detalle ${itemIndex + 1}`} rows={1} disabled={!editable} placeholder="Bodega / añada / región" className="block w-full resize-none bg-transparent text-center font-sans outline-blue-500 [field-sizing:content] disabled:text-black" style={{ fontSize: `${draft.paper.itemPt * 0.8}pt`, lineHeight: draft.paper.lineHeight }} value={item.secondary} onChange={(e) => updateSection(index, { items: section.items.map((row, i) => i === itemIndex ? { ...row, secondary: e.target.value } : row) })} />}
                    {editable && <div className="absolute left-full top-0 flex gap-2 bg-white p-1 text-xs"><button type="button" aria-label="Subir platillo" onClick={() => updateSection(index, { items: move(section.items, itemIndex, -1) })}>↑</button><button type="button" aria-label="Bajar platillo" onClick={() => updateSection(index, { items: move(section.items, itemIndex, 1) })}>↓</button><button type="button" aria-label="Eliminar platillo" onClick={() => updateSection(index, { items: section.items.filter((_, i) => i !== itemIndex) })}>×</button></div>}
                  </div>)}
                  {editable && <button type="button" className="mt-2 text-xs text-blue-700" onClick={() => updateSection(index, { items: [...section.items, newItem()] })}>+ Platillo / Vino</button>}
                </div>)}
                {editable && <button type="button" className="mt-4 text-sm text-blue-700" onClick={() => updateSections([...draft.sections, { id: crypto.randomUUID(), name: "", items: [] }])}>+ Sección</button>}
              </div>
              {draft.paper.duplicateStrips && <div aria-label="Vista de la segunda tira" className="break-words" style={{ width: `${draft.paper.widthMm / 2}mm`, padding: `${draft.paper.marginTopMm}mm ${draft.paper.marginRightMm}mm ${draft.paper.marginBottomMm}mm ${draft.paper.marginLeftMm}mm`, transform: `translate(${draft.paper.offsetXmm}mm, ${draft.paper.offsetYmm}mm)`, lineHeight: draft.paper.lineHeight }}>
                <h2 style={{ fontSize: `${draft.paper.titlePt}pt`, marginBottom: "5mm", whiteSpace: "pre-wrap" }}>{draft.title}</h2>
                {draft.sections.map((section) => <section key={section.id} className="mt-[4mm]"><h3 className="mb-[2mm] font-bold" style={{ fontSize: `${draft.paper.sectionPt}pt` }}>{section.name}</h3>{section.items.map((item) => <div key={item.id} className="mb-[2.5mm] whitespace-pre-wrap" style={{ fontSize: `${draft.paper.itemPt}pt` }}><b>{item.main}</b>{item.secondary && <div className="font-sans" style={{ fontSize: "0.8em" }}>{item.secondary}</div>}</div>)}</section>)}
              </div>}
            </div>
          </div>
        </div>
      </div> : <p className="rounded-xl bg-white p-4">Selecciona una plantilla para verla o imprimirla.</p>}
    </div>}
  </div>;
}
