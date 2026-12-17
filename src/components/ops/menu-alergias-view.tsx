"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  generateTemplateUuid,
  hydrateAllergyTemplates,
  saveAllergyTemplatesToSupabase,
  validateAllergyTemplatesBeforeSave,
  type RawAllergyTemplateRow,
} from "@/lib/allergyTemplatesPersistence";
import { getSupabaseClient } from "@/lib/supabase";
import { computeAdaptivePrintSpec, printAdaptiveBlankTickets } from "@/lib/printTickets";
import { useTicketLayoutConfig } from "@/lib/ticketLayoutConfig";
import { getTodayInTimeZone } from "@/lib/timezone";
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
  const ticketLayout = useTicketLayoutConfig();
  const [tab, setTab] = useState<"menu" | "alergias" | "evento">("menu");
  const [draftMenu, setDraftMenu] = useState<MenuItem[]>(() =>
    [...menuItems].sort((a, b) => a.orden - b.orden)
  );
  const [draftAllergies, setDraftAllergies] = useState<AllergyTemplate[]>(() =>
    hydrateAllergyTemplates(
      allergyTemplates as RawAllergyTemplateRow[],
      menuItems
    )
  );
  const [menuDirty, setMenuDirty] = useState(false);
  const [menuBanner, setMenuBanner] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [menuSavedCount, setMenuSavedCount] = useState<number | null>(null);
  const [allergiesDirty, setAllergiesDirty] = useState(false);
  const [expandedAllergies, setExpandedAllergies] = useState<
    Record<string, boolean>
  >({});
  const [saving, setSaving] = useState(false);
  const [allergyBanner, setAllergyBanner] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [savedJustNowCount, setSavedJustNowCount] = useState<number | null>(
    null
  );
  const keywordInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusAllergyId = useRef<string | null>(null);

  useEffect(() => {
    if (menuDirty) return;
    setDraftMenu(
      [...menuItems]
        .map((m) => ({ ...m, orden: Number(m.orden) || 1 }))
        .sort((a, b) => a.orden - b.orden)
    );
  }, [menuDirty, menuItems]);

  useEffect(() => {
    if (allergiesDirty) return;
    setDraftAllergies(
      hydrateAllergyTemplates(
        allergyTemplates as RawAllergyTemplateRow[],
        menuItems
      )
    );
  }, [allergiesDirty, allergyTemplates, menuItems]);

  useEffect(() => {
    const focusId = pendingFocusAllergyId.current;
    if (!focusId) return;
    const inputEl = keywordInputRefs.current[focusId];
    if (inputEl) {
      pendingFocusAllergyId.current = null;
      inputEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
      inputEl.focus();
    }
  }, [draftAllergies]);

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
  const [savedEventMenus, setSavedEventMenus] = useState<EventMenu[]>([]);
  const [newEventSection, setNewEventSection] = useState("");

  async function refreshEventMenusList() {
    const { data } = await supabase.from("event_menus").select("*").order("event_date", { ascending: false }).limit(30);
    if (data) setSavedEventMenus(data as EventMenu[]);
  }

  useEffect(() => { void refreshEventMenusList(); }, [supabase]);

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

  function editDraftMenu(updater: (prev: MenuItem[]) => MenuItem[]) {
    setMenuDirty(true);
    setMenuSavedCount(null);
    setDraftMenu(updater);
  }

  function addMenuItem() {
    const nextOrden =
      draftMenu.length > 0
        ? Math.max(...draftMenu.map((m) => Number(m.orden) || 0)) + 1
        : 1;
    const inheritedSection =
      draftMenu[draftMenu.length - 1]?.seccion?.trim() || "Degustaci\u00f3n";
    setMenuDirty(true);
    setMenuSavedCount(null);
    setMenuBanner(null);
    editDraftMenu((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        orden: nextOrden,
        seccion: inheritedSection,
        platillo: "",
        alergenos: "",
        descripcion: "",
        activo: true,
      },
    ]);
  }

  function addAllergyTemplate() {
    const id = generateTemplateUuid();
    pendingFocusAllergyId.current = id;
    setAllergiesDirty(true);
    setAllergyBanner(null);
    setSavedJustNowCount(null);
    setDraftAllergies((prev) => [
      {
        id,
        keyword: "",
        alergia_limpia: "",
        sustitucion_sugerida: "",
        sustituciones_por_tiempo: {},
        activo: true,
      },
      ...prev,
    ]);
    setExpandedAllergies((prev) => ({ ...prev, [id]: true }));
  }

  async function handleSaveMenu() {
    setMenuBanner(null);
    setMenuSavedCount(null);
    setSaving(true);
    try {
      const sorted = [...draftMenu]
        .map((item) => ({ ...item, orden: Number(item.orden) || 1 }))
        .sort((a, b) => a.orden - b.orden);
      setDraftMenu(sorted);

      const rpcPayload = sorted.map((item) => ({
        id: item.id,
        orden: Number(item.orden) || 1,
        seccion: item.seccion.trim() || "Degustaci\u00f3n",
        platillo: item.platillo.trim() || "Tiempo sin nombre",
        alergenos: item.alergenos?.trim() || null,
        descripcion: item.descripcion ?? null,
        activo: Boolean(item.activo),
      }));

      const rpcRes = await supabase.rpc("save_menu_items_batch", {
        p_items: rpcPayload,
      });

      if (rpcRes.error) {
        const dualRows = rpcPayload.map((r) => ({
          ...r,
          sort_order: r.orden,
          section: r.seccion,
          dish_name: r.platillo,
          active: r.activo,
        }));

        const upRes = await supabase
          .from("menu_items")
          .upsert(dualRows, { onConflict: "id" })
          .select("id");

        if (upRes.error) {
          const retryRes = await supabase
            .from("menu_items")
            .upsert(rpcPayload, { onConflict: "id" })
            .select("id");

          if (retryRes.error) {
            throw new Error(retryRes.error.message);
          }
          if (!retryRes.data || retryRes.data.length === 0) {
            throw new Error(
              "Supabase no actualiz\u00f3 ninguna fila (bloqueo RLS). Ejecuta el Paso 1 SQL en Supabase."
            );
          }
        } else if (!upRes.data || upRes.data.length === 0) {
          throw new Error(
            "Supabase no actualiz\u00f3 ninguna fila (bloqueo RLS). Ejecuta el Paso 1 SQL en Supabase."
          );
        }
      }

      setMenuDirty(false);
      await onReloadMenuAndAllergies();
      void onAudit("menu_items.saved", null, { count: sorted.length }).catch(
        () => {}
      );

      const okMsg = `\u2713 Men\u00fa guardado (${sorted.length} tiempos actualizados).`;
      setMenuSavedCount(sorted.length);
      setMenuBanner({ type: "success", message: okMsg });
      onNotify("info", okMsg);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "No se pudo guardar el men\u00fa de comandas.";
      setMenuBanner({ type: "error", message: msg });
      onNotify("error", msg);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteMenuItem(id: string) {
    const previous = draftMenu;
    editDraftMenu((prev) => prev.filter((m) => m.id !== id));
    const { error } = await supabase.from("menu_items").delete().eq("id", id);
    if (error) {
      setDraftMenu(previous);
      setMenuBanner({ type: "error", message: error.message });
      onNotify("error", error.message);
      return;
    }
    await onReloadMenuAndAllergies();
  }

  async function handleSaveAllergies() {
    setAllergyBanner(null);
    setSavedJustNowCount(null);

    const { validTemplates, invalidMessage, invalidTemplateId } =
      validateAllergyTemplatesBeforeSave(draftAllergies);

    if (invalidMessage) {
      setAllergyBanner({ type: "error", message: invalidMessage });
      onNotify("error", invalidMessage);
      if (invalidTemplateId) {
        setExpandedAllergies((prev) => ({ ...prev, [invalidTemplateId]: true }));
        const inputEl = keywordInputRefs.current[invalidTemplateId];
        if (inputEl) {
          inputEl.scrollIntoView({ behavior: "smooth", block: "center" });
          inputEl.focus();
        }
      }
      return;
    }

    setSaving(true);
    try {
      setDraftAllergies(validTemplates);

      const { savedCount, error } = await saveAllergyTemplatesToSupabase(
        supabase,
        validTemplates,
        sortedActiveMenu.length > 0 ? sortedActiveMenu : draftMenu
      );

      if (error) {
        setAllergyBanner({ type: "error", message: error });
        onNotify("error", error);
        return;
      }

      setAllergiesDirty(false);
      await onAudit("allergy_templates.saved", null, {
        count: savedCount,
      });
      await onReloadMenuAndAllergies();

      const confirmMsg = `✓ Plantillas guardadas (${savedCount})`;
      setSavedJustNowCount(savedCount);
      setAllergyBanner({ type: "success", message: confirmMsg });
      onNotify("info", confirmMsg);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "No se pudieron guardar las plantillas de alergias.";
      setAllergyBanner({ type: "error", message: msg });
      onNotify("error", msg);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAllergy(id: string) {
    const previous = draftAllergies;
    setDraftAllergies((prev) => prev.filter((a) => a.id !== id));
    const { error } = await supabase
      .from("allergy_templates")
      .delete()
      .eq("id", id);
    if (error) {
      setDraftAllergies(previous);
      setAllergyBanner({ type: "error", message: error.message });
      onNotify("error", error.message);
      return;
    }
    await onReloadMenuAndAllergies();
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

    const todayLocal = getTodayInTimeZone();
    const payload = {
      fecha_respaldo: todayLocal,
      menu_comanda: menuComanda,
      plantillas_alergias: plantillasAlergias,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lechique-respaldo-${todayLocal}.json`;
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

  function addEventItem(customSection?: string) {
    const nextOrden =
      eventItems.length > 0
        ? Math.max(...eventItems.map((m) => m.orden)) + 1
        : 1;
    const inheritedSection =
      (customSection && customSection.trim()) ||
      eventItems[eventItems.length - 1]?.seccion?.trim() ||
      "1 BOTANAS";
    setEventItems((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        event_menu_id: eventMenuId ?? "",
        orden: nextOrden,
        seccion: inheritedSection,
        platillo: "",
        firma: guestChef.trim() ? guestChef.trim() : "Le Chique",
        alergenos: "",
      },
    ]);
  }

  async function handleDeleteEventMenu() {
    if (!eventMenuId) return;
    if (!window.confirm("\u00bfEliminar permanentemente el Men\u00fa Evento \"" + eventName + "\" (" + eventDate + ")?")) {
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.from("event_menus").delete().eq("id", eventMenuId);
      if (error) {
        onNotify("error", error.message);
        return;
      }
      await onAudit("event_menu.deleted", eventMenuId, { event_date: eventDate, event_name: eventName });
      setEventMenuId(null);
      setEventName("Le Chique \u00d7 Chef Invitado");
      setGuestChef("");
      setEventActive(true);
      setEventItems([]);
      await refreshEventMenusList();
      await refreshEventMenusList();
      await onReloadEventMenu();
      onNotify("info", "Men\u00fa Evento (" + eventDate + ") eliminado.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePrintEventMenu() {
    const sorted = [...eventItems]
      .filter((it) => it.platillo.trim().length > 0)
      .sort((a, b) => a.orden - b.orden);
    if (sorted.length === 0) {
      onNotify("error", "Agrega al menos un platillo antes de imprimir el Men\u00fa Evento.");
      return;
    }
    const layout = (await ticketLayout.refresh()) ?? ticketLayout.config;
    const map = new Map<string, MenuItem[]>();
    for (const it of sorted) {
      const sec = (it.seccion.trim() || "DEGUSTACI\u00d3N").toUpperCase();
      const list = map.get(sec) ?? [];
      list.push({
        id: it.id,
        orden: Number(it.orden) || 1,
        seccion: sec,
        platillo: it.platillo.trim(),
        alergenos: it.alergenos ?? null,
        descripcion: null,
        activo: true,
      });
      map.set(sec, list);
    }
    const groupedSections = Array.from(map.entries());
    const parts = eventDate.split("-");
    const shortDate = parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0].slice(2)}` : eventDate;
    const title = `${eventName.trim() || "Men\u00fa Evento"} (${shortDate})`;
    try {
      printAdaptiveBlankTickets({
        groupedSections,
        headerTitle: title,
        documentTitle: `Menu_Evento_${eventDate}`,
        spec: computeAdaptivePrintSpec({
          mode: layout.orientation,
          totalCourses: sorted.length,
          sectionCount: groupedSections.length,
          ticketCount: 0,
          layout,
        }),
      });
    } catch (err) {
      onNotify("error", err instanceof Error ? err.message : "No se pudo imprimir el Men\u00fa Evento.");
    }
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
      await refreshEventMenusList();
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5DE] pb-4">
        <div className="inline-flex rounded-full bg-[#EFECE4] p-1 border border-[#E7E5DE]">
          <button
            type="button"
            onClick={() => setTab("menu")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "menu"
                ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            Menú de Comandas
          </button>
          <button
            type="button"
            onClick={() => setTab("alergias")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "alergias"
                ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            Plantillas de Alergias
          </button>
          <button
            type="button"
            onClick={() => setTab("evento")}
            className={`rounded-full px-4 py-2 font-mono text-[11px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
              tab === "evento"
                ? "bg-[#FAF9F5] text-[#18181B] shadow-sm border border-[#E7E5DE]"
                : "text-[#71717A] hover:text-[#18181B]"
            }`}
          >
            Menú Evento
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#18181B] transition-all flex items-center gap-1.5 cursor-pointer">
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
            className="rounded-full border border-[#E7E5DE] bg-[#EFECE4] text-[#52525B] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#EFECE4] hover:text-[#18181B] transition-all flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>EXPORTAR RESPALDO JSON</span>
          </button>
        </div>
      </div>

      {tab === "menu" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#71717A]">
              Usa decimales en <strong className="text-[#18181B]">Orden</strong> (ej.{" "}
              <code className="font-mono text-[#18181B]">3.5</code>) y define{" "}
              <strong className="text-[#18181B]">Alérgenos / Ingredientes clave</strong> para cruce
              automático con IA.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addMenuItem}
                className="rounded-full border border-[#E7E5DE] bg-[#EFECE4] text-[#52525B] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#EFECE4] hover:text-[#18181B] transition-all flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nuevo Tiempo</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveMenu()}
                className={`rounded-full text-white font-semibold px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider disabled:opacity-50 transition-all shadow-sm flex items-center gap-1.5 cursor-pointer ${
                  menuSavedCount !== null && !saving
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-[#18181B] hover:bg-[#27272A]"
                }`}
              >
                {menuSavedCount !== null && !saving ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>
                  {saving
                    ? "Guardando..."
                    : menuSavedCount !== null
                      ? `\u2713 Men\u00fa guardado (${menuSavedCount})`
                      : "Aplicar Orden / Guardar Men\u00fa"}
                </span>
              </button>
            </div>
          </div>

          {menuBanner && (
            <div
              role={menuBanner.type === "error" ? "alert" : "status"}
              className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
                menuBanner.type === "error"
                  ? "border-red-300 bg-red-50 text-red-800"
                  : "border-emerald-300 bg-emerald-50 text-emerald-800"
              }`}
            >
              <div className="flex items-center gap-2">
                {menuBanner.type === "error" ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                ) : (
                  <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                )}
                <span>{menuBanner.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setMenuBanner(null)}
                className="p-0.5 hover:opacity-70 cursor-pointer"
                aria-label="Cerrar mensaje"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-[#E7E5DE] bg-white overflow-x-auto shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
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
              <tbody className="divide-y divide-[#E7E5DE]">
                {draftMenu.map((item) => (
                  <tr key={item.id} className="hover:bg-[#FAF9F5] transition-colors">
                    <td className="p-2">
                      <input
                        type="number"
                        step="0.1"
                        value={item.orden}
                        onChange={(e) =>
                          editDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, orden: Number(e.target.value) }
                                : m
                            )
                          )
                        }
                        className="w-16 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={item.seccion}
                        onChange={(e) =>
                          editDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, seccion: e.target.value }
                                : m
                            )
                          )
                        }
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={item.platillo}
                        onChange={(e) =>
                          editDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, platillo: e.target.value }
                                : m
                            )
                          )
                        }
                        placeholder="Nombre del platillo"
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="text"
                        value={item.alergenos ?? ""}
                        onChange={(e) =>
                          editDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, alergenos: e.target.value }
                                : m
                            )
                          )
                        }
                        placeholder="mariscos, camaron, cerdo, lacteos..."
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </td>
                    <td className="p-2 text-center">
                      <input
                        type="checkbox"
                        checked={item.activo}
                        onChange={(e) =>
                          editDraftMenu((prev) =>
                            prev.map((m) =>
                              m.id === item.id
                                ? { ...m, activo: e.target.checked }
                                : m
                            )
                          )
                        }
                        className="accent-[#18181B] h-4 w-4 cursor-pointer"
                      />
                    </td>
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteMenuItem(item.id)}
                        className="p-1.5 rounded-lg text-[#71717A] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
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
            <p className="text-xs text-[#71717A]">
              Define cada alergia o dieta (ej. <strong className="text-[#18181B]">Camarón / Mariscos</strong>
              , <strong className="text-[#18181B]">Sin Cerdo</strong>, <strong className="text-[#18181B]">Vegano</strong>) y asigna
              la sustitución exacta por tiempo afectado.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addAllergyTemplate}
                className="rounded-full border border-[#E7E5DE] bg-[#EFECE4] text-[#52525B] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#EFECE4] hover:text-[#18181B] transition-all flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nueva Plantilla</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveAllergies()}
                className={`rounded-full text-white font-semibold px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider disabled:opacity-50 transition-all shadow-sm flex items-center gap-1.5 cursor-pointer ${
                  savedJustNowCount !== null && !saving
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-[#18181B] hover:bg-[#27272A]"
                }`}
              >
                {savedJustNowCount !== null && !saving ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>
                  {saving
                    ? "Guardando..."
                    : savedJustNowCount !== null
                      ? `✓ Plantillas guardadas (${savedJustNowCount})`
                      : "Guardar Plantillas"}
                </span>
              </button>
            </div>
          </div>

          {allergyBanner && (
            <div
              role={allergyBanner.type === "error" ? "alert" : "status"}
              className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
                allergyBanner.type === "error"
                  ? "border-red-300 bg-red-50 text-red-800"
                  : "border-emerald-300 bg-emerald-50 text-emerald-800"
              }`}
            >
              <div className="flex items-center gap-2">
                {allergyBanner.type === "error" ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
                ) : (
                  <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                )}
                <span>{allergyBanner.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setAllergyBanner(null)}
                className="p-0.5 hover:opacity-70 cursor-pointer"
                aria-label="Cerrar mensaje"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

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
                  className="rounded-2xl border border-[#E7E5DE] bg-white overflow-hidden shadow-[0_2px_12px_rgba(20,20,20,0.04)]"
                >
                  <div className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center text-xs">
                    <div className="md:col-span-3">
                      <label className="block font-mono text-[9px] uppercase text-[#71717A] mb-1">
                        Palabra clave
                      </label>
                      <input
                        ref={(el) => {
                          keywordInputRefs.current[t.id] = el;
                        }}
                        type="text"
                        value={t.keyword}
                        onChange={(e) => {
                          setAllergiesDirty(true);
                          setSavedJustNowCount(null);
                          setDraftAllergies((prev) =>
                            prev.map((a) =>
                              a.id === t.id
                                ? { ...a, keyword: e.target.value }
                                : a
                            )
                          );
                        }}
                        placeholder="camaron, mariscos, cerdo..."
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </div>

                    <div className="md:col-span-3">
                      <label className="block font-mono text-[9px] uppercase text-[#71717A] mb-1">
                        Etiqueta / Dieta
                      </label>
                      <input
                        type="text"
                        value={t.alergia_limpia}
                        onChange={(e) => {
                          setAllergiesDirty(true);
                          setSavedJustNowCount(null);
                          setDraftAllergies((prev) =>
                            prev.map((a) =>
                              a.id === t.id
                                ? { ...a, alergia_limpia: e.target.value }
                                : a
                            )
                          );
                        }}
                        placeholder="Camarón / Mariscos"
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </div>

                    <div className="md:col-span-4">
                      <label className="block font-mono text-[9px] uppercase text-[#71717A] mb-1">
                        Regla general de sustitución
                      </label>
                      <input
                        type="text"
                        value={t.sustitucion_sugerida}
                        onChange={(e) => {
                          setAllergiesDirty(true);
                          setSavedJustNowCount(null);
                          setDraftAllergies((prev) =>
                            prev.map((a) =>
                              a.id === t.id
                                ? {
                                    ...a,
                                    sustitucion_sugerida: e.target.value,
                                  }
                                : a
                            )
                          );
                        }}
                        placeholder="Versión sin mariscos / proteína vegetal"
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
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
                        className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-3 py-1.5 font-mono text-[10px] uppercase hover:bg-[#18181B] transition-colors flex items-center gap-1 cursor-pointer"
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
                        className="p-1.5 rounded-lg text-[#71717A] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-[#E7E5DE] bg-[#FAF9F5] p-4 space-y-2.5">
                      <p className="font-mono text-[10px] uppercase tracking-wider font-semibold text-[#52525B]">
                        Sustitución exacta por tiempo afectado del menú
                      </p>
                      {sortedActiveMenu.length === 0 ? (
                        <p className="text-xs text-[#71717A]">
                          Agrega platillos en &quot;Menú de Comandas&quot;
                          primero.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E7E5DE] rounded-xl border border-[#E7E5DE] bg-white">
                          {sortedActiveMenu.map((dish) => (
                            <div
                              key={dish.id}
                              className="p-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-center text-xs"
                            >
                              <div className="md:col-span-5">
                                <span className="font-mono text-[10px] text-[#18181B] mr-1.5">
                                  #{dish.orden}
                                </span>
                                <span className="font-medium text-[#18181B]">
                                  {dish.platillo}
                                </span>
                                {dish.alergenos && (
                                  <span className="ml-2 font-mono text-[10px] text-[#71717A]">
                                    [{dish.alergenos}]
                                  </span>
                                )}
                              </div>
                              <div className="md:col-span-7">
                                <input
                                  type="text"
                                  value={perCourseMap[dish.id] ?? ""}
                                  onChange={(e) => {
                                    setAllergiesDirty(true);
                                    setSavedJustNowCount(null);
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
                                    );
                                  }}
                                  placeholder="Si afecta este tiempo, escribir platillo sustituto..."
                                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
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
          {savedEventMenus.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] px-4 py-2.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] mr-1">
                Eventos guardados:
              </span>
              {savedEventMenus.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => setEventDate(ev.event_date)}
                  className={`rounded-full px-3 py-1 font-mono text-[10px] border transition-colors cursor-pointer ${
                    ev.event_date === eventDate
                      ? "bg-[#18181B] text-white border-[#18181B] font-semibold"
                      : "bg-white text-[#18181B] border-[#E7E5DE] hover:border-[#18181B]"
                  }`}
                >
                  {ev.event_date} &middot; {ev.event_name}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 rounded-2xl border border-[#E7E5DE] bg-white p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                Fecha del Evento
              </label>
              <input
                type="date"
                value={eventDate}
                onChange={(e) => setEventDate(e.target.value)}
                className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-3 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                Nombre del Evento
              </label>
              <input
                type="text"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
                placeholder="Le Chique &times; Chef Invitado"
                className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                Chef Invitado
              </label>
              <input
                type="text"
                value={guestChef}
                onChange={(e) => setGuestChef(e.target.value)}
                placeholder="Nombre del Chef Invitado"
                className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 font-mono text-xs uppercase text-[#18181B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={eventActive}
                  onChange={(e) => setEventActive(e.target.checked)}
                  className="accent-[#18181B] h-4 w-4 cursor-pointer"
                />
                <span>Evento Activo</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowQuickEventModal(true)}
                className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#EFECE4] transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>PEGAR MEN&Uacute; R&Aacute;PIDO (TEXTO / PDF)</span>
              </button>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  list="event-section-presets"
                  value={newEventSection}
                  onChange={(e) => setNewEventSection(e.target.value)}
                  placeholder="Tiempo / Secci&oacute;n (ej. 1 BOTANAS)"
                  className="w-52 rounded-full border border-[#E7E5DE] bg-white px-3 py-1.5 text-xs text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                />
                <datalist id="event-section-presets">
                  <option value="1 BOTANAS" />
                  <option value="2 BOTANAS" />
                  <option value="ENTRANTES" />
                  <option value="MAR & SU BRUMA" />
                  <option value="PRINCIPALES" />
                  <option value="POSTRES" />
                  <option value="GOLOSINAS" />
                </datalist>
                <button
                  type="button"
                  onClick={() => {
                    const sec = newEventSection.trim() || "TIEMPO " + (eventItems.length + 1);
                    addEventItem(sec);
                    setNewEventSection("");
                  }}
                  className="rounded-full border border-[#E7E5DE] bg-white text-[#18181B] px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#EFECE4] transition-all flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Agregar Secci&oacute;n</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => addEventItem()}
                className="rounded-full border border-[#E7E5DE] bg-[#EFECE4] text-[#52525B] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:text-[#18181B] transition-all flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nuevo Platillo</span>
              </button>
              <button
                type="button"
                disabled={eventItems.length === 0}
                onClick={() => void handlePrintEventMenu()}
                className="rounded-full border border-[#18181B] bg-white text-[#18181B] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#FAF9F5] disabled:opacity-40 transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Imprimir Men&uacute; Evento</span>
              </button>
              {eventMenuId && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleDeleteEventMenu()}
                  className="rounded-full border border-rose-300 bg-rose-50 text-rose-700 px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-rose-100 disabled:opacity-50 transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Eliminar Evento</span>
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveEventMenu()}
                className="rounded-full bg-[#18181B] text-white font-semibold px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-[#27272A] disabled:opacity-50 transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Guardando..." : "Guardar Men\u00fa Evento"}</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-[#E7E5DE] bg-white overflow-x-auto shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E7E5DE] bg-[#FAF9F5] font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                  <th className="py-3 px-3 w-20">Orden</th>
                  <th className="py-3 px-3 w-44">Tiempo / Secci&oacute;n</th>
                  <th className="py-3 px-3">Platillo</th>
                  <th className="py-3 px-3 w-36">Firma / Chef</th>
                  <th className="py-3 px-3 w-52">Al&eacute;rgenos</th>
                  <th className="py-3 px-3 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E5DE]">
                {eventItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-[#71717A]">
                      Sin tiempos en este Men&uacute; Evento. Escribe una secci&oacute;n arriba o pulsa &quot;Nuevo Platillo&quot;.
                    </td>
                  </tr>
                ) : (
                  eventItems.map((it) => (
                    <tr key={it.id} className="hover:bg-[#FAF9F5] transition-colors">
                      <td className="p-2">
                        <input
                          type="number"
                          step="0.1"
                          value={it.orden}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id ? { ...m, orden: Number(e.target.value) } : m
                              )
                            )
                          }
                          className="w-16 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          list="event-section-presets"
                          value={it.seccion}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id ? { ...m, seccion: e.target.value } : m
                              )
                            )
                          }
                          placeholder="1 BOTANAS, ENTRANTES..."
                          className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.platillo}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id ? { ...m, platillo: e.target.value } : m
                              )
                            )
                          }
                          placeholder="Nombre del platillo"
                          className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.firma}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id ? { ...m, firma: e.target.value } : m
                              )
                            )
                          }
                          className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          value={it.alergenos ?? ""}
                          onChange={(e) =>
                            setEventItems((prev) =>
                              prev.map((m) =>
                                m.id === it.id ? { ...m, alergenos: e.target.value } : m
                              )
                            )
                          }
                          placeholder="mariscos, cerdo, lacteos..."
                          className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                        />
                      </td>
                      <td className="p-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setEventItems((prev) => prev.filter((m) => m.id !== it.id))
                          }
                          className="p-1.5 rounded-lg text-[#71717A] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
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
          <div className="bg-white border border-[#E7E5DE] rounded-3xl shadow-2xl w-full max-w-lg p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E7E5DE] pb-3">
              <h3 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B]">
                Pegar Menú Rápido · Gemini IA
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickEventModal(false)}
                className="p-1.5 rounded-full text-[#71717A] hover:text-[#18181B] hover:bg-[#EFECE4] transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <textarea
              rows={6}
              value={quickEventText}
              onChange={(e) => setQuickEventText(e.target.value)}
              placeholder="Pega aquí la lista de tiempos del menú del evento..."
              className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] p-3 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
            />
            <div className="space-y-1.5">
              <label className="block font-mono text-[10px] uppercase text-[#71717A]">
                O subir PDF del menú del chef invitado
              </label>
              <input
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) =>
                  setQuickEventPdf(e.target.files?.[0] ?? null)
                }
                className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#52525B] px-3 py-2 text-xs file:mr-3 file:rounded-full file:border-0 file:bg-[#F6F5F0] file:px-3 file:py-1 file:text-[10px] file:font-mono file:uppercase file:text-[#18181B]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowQuickEventModal(false)}
                className="rounded-full border border-[#E7E5DE] bg-[#EFECE4] text-[#52525B] px-4 py-2 font-mono text-[11px] uppercase hover:bg-[#EFECE4] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={parsingEvent || (!quickEventText.trim() && !quickEventPdf)}
                onClick={() => void handleQuickParseEventMenu()}
                className="rounded-full bg-[#18181B] text-white font-semibold px-5 py-2 font-mono text-[11px] uppercase hover:bg-[#27272A] disabled:opacity-50 transition-all shadow-lg shadow-sm cursor-pointer"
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
