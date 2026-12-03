"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import type {
  AllergyTemplate,
  EventMenu,
  EventMenuItem,
  MenuItem,
} from "@/types/ops";

interface MenuAlergiasViewProps {
  fecha: string;
  menuItems: MenuItem[];
  allergyTemplates: AllergyTemplate[];
  onReloadMenuAndAllergies: () => Promise<void>;
  onReloadEventMenu: () => Promise<void>;
  onNotify: (type: "info" | "error", message: string) => void;
  onAudit: (
    action: string,
    entityId: string | null,
    details: Record<string, unknown>
  ) => Promise<void>;
}

export function MenuAlergiasView({
  fecha,
  menuItems,
  allergyTemplates,
  onReloadMenuAndAllergies,
  onReloadEventMenu,
  onNotify,
  onAudit,
}: MenuAlergiasViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [tab, setTab] = useState<"menu" | "alergias" | "evento">("menu");
  const [draftMenu, setDraftMenu] = useState<MenuItem[]>(() =>
    [...menuItems].sort((a, b) => a.orden - b.orden)
  );
  const [draftAllergies, setDraftAllergies] =
    useState<AllergyTemplate[]>(allergyTemplates);
  const [expandedAllergies, setExpandedAllergies] = useState<
    Record<string, boolean>
  >({});
  const [saving, setSaving] = useState(false);

  // Estado Menú Evento
  const [eventDate, setEventDate] = useState(fecha);
  const [eventMenuId, setEventMenuId] = useState<string | null>(null);
  const [eventName, setEventName] = useState("Le Chique × Chef Invitado");
  const [guestChef, setGuestChef] = useState("");
  const [eventActive, setEventActive] = useState(true);
  const [eventItems, setEventItems] = useState<EventMenuItem[]>([]);
  const [showQuickEventModal, setShowQuickEventModal] = useState(false);
  const [quickEventText, setQuickEventText] = useState("");
  const [quickEventPdf, setQuickEventPdf] = useState<File | null>(null);
  const [parsingEvent, setParsingEvent] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadEventForDate() {
      const { data: ev } = await supabase
        .from("event_menus")
        .select("*")
        .eq("event_date", eventDate)
        .maybeSingle();

      if (!active) return;
      if (ev) {
        const evTyped = ev as EventMenu;
        setEventMenuId(evTyped.id);
        setEventName(evTyped.event_name);
        setGuestChef(evTyped.guest_chef);
        setEventActive(evTyped.active);

        const { data: itemsData } = await supabase
          .from("event_menu_items")
          .select("*")
          .eq("event_menu_id", evTyped.id)
          .order("orden", { ascending: true });
        if (active) {
          setEventItems((itemsData as EventMenuItem[]) ?? []);
        }
      } else {
        setEventMenuId(null);
        setEventName("Le Chique × Chef Invitado");
        setGuestChef("");
        setEventActive(true);
        setEventItems([]);
      }
    }
    void loadEventForDate();
    return () => {
      active = false;
    };
  }, [eventDate, supabase]);

  const sortedActiveMenu = useMemo(
    () =>
      [...draftMenu]
        .filter((m) => m.activo)
        .sort((a, b) => a.orden - b.orden),
    [draftMenu]
  );

  function addMenuItem() {
    const nextOrden =
      draftMenu.length > 0
        ? Math.max(...draftMenu.map((m) => m.orden)) + 1
        : 1;
    setDraftMenu((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        orden: nextOrden,
        seccion: "Degustación",
        platillo: "",
        alergenos: "",
        descripcion: "",
        activo: true,
      },
    ]);
  }

  function addAllergyTemplate() {
    const id = crypto.randomUUID();
    setDraftAllergies((prev) => [
      ...prev,
      {
        id,
        keyword: "",
        alergia_limpia: "",
        sustitucion_sugerida: "",
        sustituciones_por_tiempo: {},
        activo: true,
      },
    ]);
    setExpandedAllergies((prev) => ({ ...prev, [id]: true }));
  }

  async function handleSaveMenu() {
    setSaving(true);
    try {
      const sorted = [...draftMenu].sort((a, b) => a.orden - b.orden);
      setDraftMenu(sorted);

      const fullRows = sorted.map((item) => ({
        id: item.id,
        orden: Number(item.orden) || 1,
        seccion: item.seccion.trim() || "Degustación",
        platillo: item.platillo.trim() || "Tiempo sin nombre",
        alergenos: item.alergenos?.trim() || null,
        descripcion: item.descripcion ?? null,
        activo: item.activo,
      }));

      const { error } = await supabase.from("menu_items").upsert(fullRows);

      if (error) {
        const retry = await supabase.from("menu_items").upsert(
          sorted.map((item) => ({
            id: item.id,
            orden: Number(item.orden) || 1,
            seccion: item.seccion.trim() || "Degustación",
            platillo: item.platillo.trim() || "Tiempo sin nombre",
            descripcion: item.descripcion ?? null,
            activo: item.activo,
          }))
        );
        if (retry.error) {
          onNotify("error", retry.error.message);
          return;
        }
      }

      await onAudit("menu_items.saved", null, { count: sorted.length });
      await onReloadMenuAndAllergies();
      onNotify("info", `Menú guardado (${sorted.length} tiempos ordenados).`);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteMenuItem(id: string) {
    setDraftMenu((prev) => prev.filter((m) => m.id !== id));
    await supabase.from("menu_items").delete().eq("id", id);
  }

  async function handleSaveAllergies() {
    setSaving(true);
    try {
      const fullRows = draftAllergies.map((t) => ({
        id: t.id,
        keyword: t.keyword.trim(),
        alergia_limpia: t.alergia_limpia.trim(),
        sustitucion_sugerida: t.sustitucion_sugerida.trim(),
        sustituciones_por_tiempo: t.sustituciones_por_tiempo ?? {},
        activo: t.activo,
      }));

      const { error } = await supabase
        .from("allergy_templates")
        .upsert(fullRows);

      if (error) {
        const retry = await supabase.from("allergy_templates").upsert(
          draftAllergies.map((t) => ({
            id: t.id,
            keyword: t.keyword.trim(),
            alergia_limpia: t.alergia_limpia.trim(),
            sustitucion_sugerida: t.sustitucion_sugerida.trim(),
            activo: t.activo,
          }))
        );
        if (retry.error) {
          onNotify("error", retry.error.message);
          return;
        }
      }

      await onAudit("allergy_templates.saved", null, {
        count: draftAllergies.length,
      });
      await onReloadMenuAndAllergies();
      onNotify(
        "info",
        `Plantillas de alergias guardadas (${draftAllergies.length}).`
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAllergy(id: string) {
    setDraftAllergies((prev) => prev.filter((a) => a.id !== id));
    await supabase.from("allergy_templates").delete().eq("id", id);
  }

  function handleDownloadJson() {
    const sorted = [...draftMenu].sort((a, b) => a.orden - b.orden);
    const menuComanda: Record<string, string[]> = {};
    const dishById = new Map<string, MenuItem>();

    for (const item of sorted) {
      dishById.set(item.id, item);
      const sec = item.seccion.trim() || "Degustación";
      if (!menuComanda[sec]) menuComanda[sec] = [];
      menuComanda[sec].push(item.platillo);
    }

    const plantillasAlergias: Record<
      string,
      { cambios: Record<string, string>; observaciones: string }
    > = {};

    for (const tpl of draftAllergies) {
      const key = (tpl.keyword || tpl.alergia_limpia || "").trim();
      if (!key) continue;
      const cambios: Record<string, string> = {};
      for (const [dishId, val] of Object.entries(
        tpl.sustituciones_por_tiempo ?? {}
      )) {
        const cleanVal = typeof val === "string" ? val.trim() : "";
        if (!cleanVal) continue;
        const dish = dishById.get(dishId);
        if (dish) {
          cambios[dish.platillo] = cleanVal;
        }
      }
      plantillasAlergias[key] = {
        cambios,
        observaciones: (tpl.sustitucion_sugerida ?? "")
          .replace(/\b(cumpleaños|cumpleanos|aniversario|luna de miel)\b/gi, "")
          .trim(),
      };
    }

    const payload = {
      fecha_respaldo: new Date().toISOString().slice(0, 10),
      menu_comanda: menuComanda,
      plantillas_alergias: plantillasAlergias,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lechique-respaldo-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportJson(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setSaving(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        menu_comanda?: Record<string, string[]>;
        plantillas_alergias?: Record<
          string,
          { cambios?: Record<string, string>; observaciones?: string }
        >;
      };

      let nextMenu = [...draftMenu].sort((a, b) => a.orden - b.orden);

      if (
        parsed.menu_comanda &&
        typeof parsed.menu_comanda === "object" &&
        !Array.isArray(parsed.menu_comanda)
      ) {
        const syncedMenu: MenuItem[] = [];
        let orderCounter = 1;
        for (const [seccion, dishes] of Object.entries(parsed.menu_comanda)) {
          if (!Array.isArray(dishes)) continue;
          for (const dishName of dishes) {
            const cleanName = String(dishName ?? "").trim();
            if (!cleanName) continue;
            syncedMenu.push({
              id: crypto.randomUUID(),
              orden: orderCounter,
              seccion: seccion.trim(),
              platillo: cleanName,
              alergenos: "",
              descripcion: "",
              activo: true,
            });
            orderCounter += 1;
          }
        }

        if (syncedMenu.length > 0) {
          await supabase.from("menu_items").delete().neq("id", "00000000-0000-0000-0000-000000000000");
          const { error: insErr } = await supabase.from("menu_items").insert(
            syncedMenu.map((m) => ({
              id: m.id,
              orden: m.orden,
              seccion: m.seccion,
              platillo: m.platillo,
              descripcion: null,
              activo: true,
            }))
          );
          if (insErr) {
            onNotify("error", `Error al importar menú: ${insErr.message}`);
            return;
          }
          nextMenu = syncedMenu;
          setDraftMenu(syncedMenu);
        }
      }

      if (
        parsed.plantillas_alergias &&
        typeof parsed.plantillas_alergias === "object"
      ) {
        const importedTemplates: AllergyTemplate[] = [];
        const existingByKey = new Map(
          draftAllergies.map((a) => [a.keyword.trim().toLowerCase(), a])
        );

        for (const [rawKeyword, body] of Object.entries(
          parsed.plantillas_alergias
        )) {
          const keyword = rawKeyword.trim();
          if (!keyword) continue;
          const cambios = body?.cambios ?? {};
          const sustitucionesPorTiempo: Record<string, string> = {};
          const affectedDishes: string[] = [];

          for (const [dishName, replacement] of Object.entries(cambios)) {
            const cleanRep = String(replacement ?? "").trim();
            if (!cleanRep) continue;
            affectedDishes.push(dishName);
            const matchedDish = nextMenu.find(
              (m) => m.platillo.trim().toLowerCase() === dishName.trim().toLowerCase()
            );
            if (matchedDish) {
              sustitucionesPorTiempo[matchedDish.id] = cleanRep;
            }
          }

          const cleanObs = String(body?.observaciones ?? "")
            .replace(/\b(cumpleaños|cumpleanos|aniversario|luna de miel)\b/gi, "")
            .replace(/\s{2,}/g, " ")
            .trim();

          const existing = existingByKey.get(keyword.toLowerCase());
          importedTemplates.push({
            id: existing?.id ?? crypto.randomUUID(),
            keyword,
            alergia_limpia: keyword,
            sustitucion_sugerida:
              cleanObs || Object.values(cambios)[0] || "",
            sustituciones_por_tiempo: sustitucionesPorTiempo,
            activo: true,
          });
        }

        if (importedTemplates.length > 0) {
          const fullRows = importedTemplates.map((t) => {
            const rawChanges =
              parsed.plantillas_alergias?.[t.keyword]?.cambios ?? {};
            return {
              id: t.id,
              keyword: t.keyword,
              alergia_limpia: t.alergia_limpia,
              sustitucion_sugerida: t.sustitucion_sugerida,
              sustituciones_por_tiempo: t.sustituciones_por_tiempo ?? {},
              changes_map: rawChanges,
              affected_dishes: Object.keys(rawChanges),
              activo: true,
            };
          });

          const { error: tplErr } = await supabase
            .from("allergy_templates")
            .upsert(fullRows);

          if (tplErr) {
            const retry = await supabase.from("allergy_templates").upsert(
              importedTemplates.map((t) => ({
                id: t.id,
                keyword: t.keyword,
                alergia_limpia: t.alergia_limpia,
                sustitucion_sugerida: t.sustitucion_sugerida,
                sustituciones_por_tiempo: t.sustituciones_por_tiempo ?? {},
                activo: true,
              }))
            );
            if (retry.error) {
              onNotify("error", `Error al importar plantillas: ${retry.error.message}`);
              return;
            }
          }
          setDraftAllergies(importedTemplates);
        }
      }

      await onAudit("menu_alergias.json_imported", null, {
        file: file.name,
        menu_count: nextMenu.length,
      });
      await onReloadMenuAndAllergies();
      onNotify(
        "info",
        `Respaldo JSON importado: ${nextMenu.length} tiempos y ${Object.keys(parsed.plantillas_alergias ?? {}).length} plantillas.`
      );
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error
          ? `JSON inválido: ${err.message}`
          : "No se pudo leer el archivo JSON."
      );
    } finally {
      setSaving(false);
    }
  }

  function addEventItem() {
    const nextOrden =
      eventItems.length > 0
        ? Math.max(...eventItems.map((m) => m.orden)) + 1
        : 1;
    setEventItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        event_menu_id: eventMenuId ?? "",
        orden: nextOrden,
        seccion: "Degustación",
        platillo: "",
        firma: guestChef.trim() ? guestChef.trim() : "Le Chique",
        alergenos: "",
      },
    ]);
  }

  async function handleQuickParseEventMenu() {
    if (!quickEventText.trim() && !quickEventPdf) return;
    setParsingEvent(true);
    try {
      let pdfBase64: string | undefined;
      if (quickEventPdf) {
        const buf = await quickEventPdf.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.byteLength; i += 1) {
          bin += String.fromCharCode(bytes[i]);
        }
        pdfBase64 = btoa(bin);
      }

      const res = await fetch("/api/ai/parse-event-menu", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawText: quickEventText.trim() || undefined,
          pdfBase64,
          eventName,
          guestChef,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        items?: Array<{
          orden: number;
          seccion: string;
          platillo: string;
          firma: string;
          alergenos?: string;
        }>;
      };

      if (!res.ok) {
        onNotify("error", json.error ?? "No se pudo extraer el menú evento.");
        return;
      }

      const parsedItems: EventMenuItem[] = (json.items ?? []).map((it) => ({
        id: crypto.randomUUID(),
        event_menu_id: eventMenuId ?? "",
        orden: Number(it.orden) || 1,
        seccion: it.seccion || "Degustación",
        platillo: it.platillo,
        firma: it.firma || "Le Chique",
        alergenos: it.alergenos ?? "",
      }));

      setEventItems(parsedItems);
      setShowQuickEventModal(false);
      setQuickEventText("");
      setQuickEventPdf(null);
      onNotify(
        "info",
        `Gemini IA extrajo ${parsedItems.length} tiempos para el Menú Evento.`
      );
    } finally {
      setParsingEvent(false);
    }
  }

  async function handleSaveEventMenu() {
    setSaving(true);
    try {
      const sorted = [...eventItems].sort((a, b) => a.orden - b.orden);
      setEventItems(sorted);

      const { data: savedEv, error: evError } = await supabase
        .from("event_menus")
        .upsert(
          {
            event_date: eventDate,
            event_name: eventName.trim() || "Evento Especial Le Chique",
            guest_chef: guestChef.trim(),
            active: eventActive,
          },
          { onConflict: "event_date" }
        )
        .select("*")
        .single();

      if (evError || !savedEv) {
        onNotify(
          "error",
          evError?.message ?? "No se pudo guardar el Menú Evento."
        );
        return;
      }

      const evId = (savedEv as EventMenu).id;
      setEventMenuId(evId);

      await supabase
        .from("event_menu_items")
        .delete()
        .eq("event_menu_id", evId);

      if (sorted.length > 0) {
        const { error: itemsErr } = await supabase
          .from("event_menu_items")
          .insert(
            sorted.map((it) => ({
              event_menu_id: evId,
              orden: Number(it.orden) || 1,
              seccion: it.seccion.trim() || "Degustación",
              platillo: it.platillo.trim() || "Tiempo Especial",
              firma: it.firma.trim() || "Le Chique",
              alergenos: it.alergenos?.trim() || null,
            }))
          );

        if (itemsErr) {
          onNotify("error", itemsErr.message);
          return;
        }
      }

      await onAudit("event_menu.saved", evId, {
        event_date: eventDate,
        event_name: eventName,
        items_count: sorted.length,
        active: eventActive,
      });
      await onReloadEventMenu();
      onNotify(
        "info",
        `Menú Evento "${eventName}" guardado (${sorted.length} tiempos).`
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] pb-4">
        <div className="inline-flex rounded-full bg-white/[0.04] p-1 border border-white/[0.06]">
          <button
            type="button"
            onClick={() => setTab("menu")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "menu"
                ? "bg-[#202531] text-[#F4F1EA] shadow-sm border border-white/[0.08]"
                : "text-[#9CA3AF] hover:text-[#F4F1EA]"
            }`}
          >
            Menú de Comandas
          </button>
          <button
            type="button"
            onClick={() => setTab("alergias")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "alergias"
                ? "bg-[#202531] text-[#F4F1EA] shadow-sm border border-white/[0.08]"
                : "text-[#9CA3AF] hover:text-[#F4F1EA]"
            }`}
          >
            Plantillas de Alergias
          </button>
          <button
            type="button"
            onClick={() => setTab("evento")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "evento"
                ? "bg-[#202531] text-[#F4F1EA] shadow-sm border border-white/[0.08]"
                : "text-[#9CA3AF] hover:text-[#F4F1EA]"
            }`}
          >
            Menú Evento
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10 text-[#E5C76B] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#D4AF37]/20 transition-all flex items-center gap-1.5 cursor-pointer">
            <Upload className="h-3.5 w-3.5" />
            <span>IMPORTAR RESPALDO JSON</span>
            <input
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void handleImportJson(e)}
            />
          </label>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="rounded-full border border-white/[0.1] bg-white/[0.04] text-[#CBD5E1] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-white/[0.08] hover:text-[#F4F1EA] transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>EXPORTAR RESPALDO JSON</span>
          </button>
        </div>
      </div>

      {tab === "menu" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#9CA3AF]">
              Usa decimales en <strong className="text-[#F4F1EA]">Orden</strong> (ej.{" "}
              <code className="font-mono text-[#E5C76B]">3.5</code>) y define{" "}
              <strong className="text-[#F4F1EA]">Alérgenos / Ingredientes clave</strong> para cruce
              automático con IA.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addMenuItem}
                className="rounded-full border border-white/[0.1] bg-white/[0.04] text-[#CBD5E1] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-white/[0.08] hover:text-[#F4F1EA] transition-all flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nuevo Tiempo</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveMenu()}
                className="rounded-full bg-[#D4AF37] text-[#111317] font-semibold px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#E5C76B] disabled:opacity-50 transition-all shadow-lg shadow-[#D4AF37]/15 flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {saving ? "Guardando..." : "Aplicar Orden / Guardar Menú"}
                </span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#191D26] overflow-x-auto shadow-xl shadow-black/25">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-[#151820] font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                  <th className="py-3 px-3 w-20">Orden</th>
                  <th className="py-3 px-3 w-36">Sección</th>
                  <th className="py-3 px-3">Platillo</th>
                  <th className="py-3 px-3 w-64">
                    Alérgenos / Ingredientes clave
                  </th>
                  <th className="py-3 px-3 w-16 text-center">Activo</th>
                  <th className="py-3 px-3 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {draftMenu.map((item) => (
                  <tr key={item.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="p-2">
                      <input
                        type="number"
                        step="0.1"
                        value={item.orden}
                        onChange={(e) =>
                          setDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, orden: Number(e.target.value) }
                                : m
                            )
                          )
                        }
                        className="w-16 rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={item.seccion}
                        onChange={(e) =>
                          setDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, seccion: e.target.value }
                                : m
                            )
                          )
                        }
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={item.platillo}
                        onChange={(e) =>
                          setDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, platillo: e.target.value }
                                : m
                            )
                          )
                        }
                        placeholder="Nombre del platillo"
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={item.alergenos ?? ""}
                        onChange={(e) =>
                          setDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, alergenos: e.target.value }
                                : m
                            )
                          )
                        }
                        placeholder="mariscos, camaron, cerdo, lacteos..."
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </td>
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        checked={item.activo}
                        onChange={(e) =>
                          setDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, activo: e.target.checked }
                                : m
                            )
                          )
                        }
                        className="accent-[#D4AF37] h-4 w-4 cursor-pointer"
                      />
                    </td>
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteMenuItem(item.id)}
                        className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : tab === "alergias" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#9CA3AF]">
              Define cada alergia o dieta (ej. <strong className="text-[#F4F1EA]">Camarón / Mariscos</strong>
              , <strong className="text-[#F4F1EA]">Sin Cerdo</strong>, <strong className="text-[#F4F1EA]">Vegano</strong>) y asigna
              la sustitución exacta por tiempo afectado.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addAllergyTemplate}
                className="rounded-full border border-white/[0.1] bg-white/[0.04] text-[#CBD5E1] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-white/[0.08] hover:text-[#F4F1EA] transition-all flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nueva Plantilla</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveAllergies()}
                className="rounded-full bg-[#D4AF37] text-[#111317] font-semibold px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#E5C76B] disabled:opacity-50 transition-all shadow-lg shadow-[#D4AF37]/15 flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Guardando..." : "Guardar Plantillas"}</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {draftAllergies.map((t) => {
              const isExpanded = Boolean(expandedAllergies[t.id]);
              const perCourseMap = t.sustituciones_por_tiempo ?? {};
              const configuredCount = Object.values(perCourseMap).filter(
                (v) => typeof v === "string" && v.trim().length > 0
              ).length;

              return (
                <div
                  key={t.id}
                  className="rounded-2xl border border-white/[0.08] bg-[#191D26] overflow-hidden shadow-xl shadow-black/25"
                >
                  <div className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs">
                    <div className="md:col-span-3">
                      <label className="block font-mono text-[9px] uppercase text-[#9CA3AF] mb-1">
                        Palabra clave
                      </label>
                      <input
                        type="text"
                        value={t.keyword}
                        onChange={(e) =>
                          setDraftAllergies((prev) =>
                            prev.map((a) =>
                              a.id === t.id
                                ? { ...a, keyword: e.target.value }
                                : a
                            )
                          )
                        }
                        placeholder="camaron, mariscos, cerdo..."
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>

                    <div className="md:col-span-3">
                      <label className="block font-mono text-[9px] uppercase text-[#9CA3AF] mb-1">
                        Etiqueta / Dieta
                      </label>
                      <input
                        type="text"
                        value={t.alergia_limpia}
                        onChange={(e) =>
                          setDraftAllergies((prev) =>
                            prev.map((a) =>
                              a.id === t.id
                                ? { ...a, alergia_limpia: e.target.value }
                                : a
                            )
                          )
                        }
                        placeholder="Camarón / Mariscos"
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>

                    <div className="md:col-span-4">
                      <label className="block font-mono text-[9px] uppercase text-[#9CA3AF] mb-1">
                        Regla general de sustitución
                      </label>
                      <input
                        type="text"
                        value={t.sustitucion_sugerida}
                        onChange={(e) =>
                          setDraftAllergies((prev) =>
                            prev.map((a) =>
                              a.id === t.id
                                ? {
                                    ...a,
                                    sustitucion_sugerida: e.target.value,
                                  }
                                : a
                            )
                          )
                        }
                        placeholder="Versión sin mariscos / proteína vegetal"
                        className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                      />
                    </div>

                    <div className="md:col-span-2 flex items-end justify-end gap-1.5 pt-3 md:pt-0">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAllergies((prev) => ({
                            ...prev,
                            [t.id]: !prev[t.id],
                          }))
                        }
                        className="rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10 text-[#E5C76B] px-3 py-1.5 font-mono text-[10px] uppercase hover:bg-[#D4AF37]/20 transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                        <span>Tiempos ({configuredCount})</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteAllergy(t.id)}
                        className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-white/[0.06] bg-[#151820] p-4 space-y-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider font-semibold text-[#CBD5E1]">
                        Sustitución exacta por tiempo afectado del menú
                      </p>
                      {sortedActiveMenu.length === 0 ? (
                        <p className="text-xs text-[#9CA3AF]">
                          Agrega platillos en &quot;Menú de Comandas&quot;
                          primero.
                        </p>
                      ) : (
                        <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#191D26]">
                          {sortedActiveMenu.map((dish) => (
                            <div
                              key={dish.id}
                              className="p-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-center text-xs"
                            >
                              <div className="md:col-span-5">
                                <span className="font-mono text-[10px] text-[#E5C76B] mr-1.5">
                                  #{dish.orden}
                                </span>
                                <span className="font-medium text-[#F4F1EA]">
                                  {dish.platillo}
                                </span>
                                {dish.alergenos && (
                                  <span className="ml-2 font-mono text-[10px] text-[#9CA3AF]">
                                    [{dish.alergenos}]
                                  </span>
                                )}
                              </div>
                              <div className="md:col-span-7">
                                <input
                                  type="text"
                                  value={perCourseMap[dish.id] ?? ""}
                                  onChange={(e) =>
                                    setDraftAllergies((prev) =>
                                      prev.map((a) =>
                                        a.id === t.id
                                          ? {
                                              ...a,
                                              sustituciones_por_tiempo: {
                                                ...(a.sustituciones_por_tiempo ??
                                                  {}),
                                                [dish.id]: e.target.value,
                                              },
                                            }
                                          : a
                                      )
                                    )
                                  }
                                  placeholder="Si afecta este tiempo, escribir platillo sustituto..."
                                  className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                                />
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 rounded-2xl border border-white/[0.08] bg-[#191D26] p-5 shadow-xl shadow-black/25">
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                Fecha del Evento
              </label>
              <input
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-3 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                Nombre del Evento
              </label>
              <input
                type="text"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
                placeholder="Le Chique × Chef Invitado"
                className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                Chef Invitado
              </label>
              <input
                type="text"
                value={guestChef}
                onChange={(e) => setGuestChef(e.target.value)}
                placeholder="Nombre del Chef Invitado"
                className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 font-mono text-xs uppercase text-[#F4F1EA] cursor-pointer">
                <input
                  type="checkbox"
                  checked={eventActive}
                  onChange={(e) => setEventActive(e.target.checked)}
                  className="accent-[#D4AF37] h-4 w-4 cursor-pointer"
                />
                <span>Evento Activo</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowQuickEventModal(true)}
              className="rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10 text-[#E5C76B] px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#D4AF37]/20 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>PEGAR MENÚ RÁPIDO (TEXTO / PDF)</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addEventItem}
                className="rounded-full border border-white/[0.1] bg-white/[0.04] text-[#CBD5E1] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-white/[0.08] hover:text-[#F4F1EA] transition-all flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nuevo Tiempo</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveEventMenu()}
                className="rounded-full bg-[#D4AF37] text-[#111317] font-semibold px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#E5C76B] disabled:opacity-50 transition-all shadow-lg shadow-[#D4AF37]/15 flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Guardando..." : "Guardar Menú Evento"}</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.08] bg-[#191D26] overflow-x-auto shadow-xl shadow-black/25">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] bg-[#151820] font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
                  <th className="py-3 px-3 w-20">Orden</th>
                  <th className="py-3 px-3 w-32">Sección</th>
                  <th className="py-3 px-3">Platillo</th>
                  <th className="py-3 px-3 w-36">Firma / Chef</th>
                  <th className="py-3 px-3 w-52">Alérgenos</th>
                  <th className="py-3 px-3 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {eventItems.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-10 text-center text-[#9CA3AF]"
                    >
                      Sin tiempos en este Menú Evento. Usa &quot;PEGAR MENÚ
                      RÁPIDO (TEXTO / PDF)&quot; o &quot;Nuevo Tiempo&quot;.
                    </td>
                  </tr>
                ) : (
                  eventItems.map((it) => (
                    <tr key={it.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="p-2">
                        <input
                          type="number"
                          step="0.1"
                          value={it.orden}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id
                                  ? { ...m, orden: Number(e.target.value) }
                                  : m
                              )
                            )
                          }
                          className="w-16 rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.seccion}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id
                                  ? { ...m, seccion: e.target.value }
                                  : m
                              )
                            )
                          }
                          className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.platillo}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id
                                  ? { ...m, platillo: e.target.value }
                                  : m
                              )
                            )
                          }
                          className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.firma}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id
                                  ? { ...m, firma: e.target.value }
                                  : m
                              )
                            )
                          }
                          className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.alergenos ?? ""}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id
                                  ? { ...m, alergenos: e.target.value }
                                  : m
                              )
                            )
                          }
                          placeholder="mariscos, cerdo, lacteos..."
                          className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
                        />
                      </td>
                      <td className="p-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setEventItems((prev) =>
                              prev.filter((m) => m.id !== it.id)
                            )
                          }
                          className="p-1.5 rounded-lg text-[#9CA3AF] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showQuickEventModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#191D26] border border-white/[0.1] rounded-3xl shadow-2xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
              <h3 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#F4F1EA]">
                Pegar Menú Rápido · Gemini IA
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickEventModal(false)}
                className="p-1.5 rounded-full text-[#9CA3AF] hover:text-[#F4F1EA] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={6}
              value={quickEventText}
              onChange={(e) => setQuickEventText(e.target.value)}
              placeholder="Pega aquí la lista de tiempos del menú del evento..."
              className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] p-3 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
            />
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase text-[#9CA3AF]">
                O subir PDF del menú del chef invitado
              </label>
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) =>
                  setQuickEventPdf(e.target.files?.[0] ?? null)
                }
                className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#CBD5E1] px-3 py-2 text-xs file:mr-3 file:rounded-full file:border-0 file:bg-[#D4AF37]/15 file:px-3 file:py-1 file:text-[10px] file:font-mono file:uppercase file:text-[#E5C76B]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickEventModal(false)}
                className="rounded-full border border-white/[0.1] bg-white/[0.04] text-[#CBD5E1] px-4 py-2 font-mono text-[11px] uppercase hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={parsingEvent || (!quickEventText.trim() && !quickEventPdf)}
                onClick={() => void handleQuickParseEventMenu()}
                className="rounded-full bg-[#D4AF37] text-[#111317] font-semibold px-5 py-2 font-mono text-[11px] uppercase hover:bg-[#E5C76B] disabled:opacity-50 transition-all shadow-lg shadow-[#D4AF37]/15 cursor-pointer"
              >
                {parsingEvent ? "Extrayendo con IA..." : "Extraer Tiempos"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
