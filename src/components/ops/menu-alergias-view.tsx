"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Plus,
  Printer,
  Save,
  FlaskConical,
  Loader2,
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
import {
  extractAllergyTriggers,
  normalizeText,
  resolveDishChangesForReservation,
} from "@/lib/allergyResolver";
import {
  finalizeWorkingAllergyCatalog,
  findCanonicalBlueprint,
  prepareWorkingAllergyCatalog,
  splitSafeTriggerPills,
} from "@/lib/allergyStructurer";
import { getSupabaseClient } from "@/lib/supabase";
import { computeAdaptivePrintSpec, printAdaptiveBlankTickets, printAdaptiveTurnoTickets } from "@/lib/printTickets";
import { useTicketLayoutConfig, type TicketLayoutConfig } from "@/lib/ticketLayoutConfig";
import { getTodayInTimeZone } from "@/lib/timezone";
import type {
  AllergyTemplate,
  EventMenu,
  EventMenuItem,
  MenuItem,
} from "@/types/ops";

const QUICK_ALLERGY_PRESETS = [
  "Sin Camar\u00f3n",
  "Sin Crust\u00e1ceos",
  "Sin Crust\u00e1ceos (s\u00ed pescado)",
  "Sin Ostras ni Conchas",
  "Sin Pulpo",
  "Sin Pescado",
  "Nada de Mar",
  "Sin Cerdo",
  "Sin Res",
  "Sin L\u00e1cteos / Queso",
  "Sin Gluten / Cel\u00edaco",
  "Sin Huevo",
  "Sin Frutos Secos / Nueces",
  "Sin Cacahuate",
  "Sin Soya",
  "Sin Cebolla Cruda",
  "Sin Ajo",
  "Sin Hongos / Trufa",
  "Sin Aguacate",
  "Sin Picante / Chile",
  "Sin Miel",
  "Sin C\u00edtricos",
  "Sin Alcohol",
  "Vegetariano",
  "Vegano",
] as const;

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
  const [expandedMenuDesc, setExpandedMenuDesc] = useState<Record<string, boolean>>({});
  const [savingObsConfig, setSavingObsConfig] = useState(false);
  const [structuringAi, setStructuringAi] = useState(false);
  const [quickCustomAllergy, setQuickCustomAllergy] = useState("");
  const [onlyAffectedByTpl, setOnlyAffectedByTpl] = useState<Record<string, boolean>>({});
  const [showLiveTester, setShowLiveTester] = useState(false);
  const [showObsConfig, setShowObsConfig] = useState(false);
  const [showQuickPresets, setShowQuickPresets] = useState(false);
  const [testerInput, setTesterInput] = useState("2 dairy free, 1 shrimp allergy, 1 no come cerdo");
  const [selectedPrintAllergyIds, setSelectedPrintAllergyIds] = useState<string[]>([]);
  const [showPrintAllergyModal, setShowPrintAllergyModal] = useState(false);
  const [printAllergyGuest, setPrintAllergyGuest] = useState("COMANDA ALERGIA");
  const [printAllergyTable, setPrintAllergyTable] = useState("");
  const [printAllergyPax, setPrintAllergyPax] = useState("2");
  const [printAllergyHour, setPrintAllergyHour] = useState("18:00");
  const [printAllergyWaiter, setPrintAllergyWaiter] = useState("");
  const [allergyBanner, setAllergyBanner] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [savedJustNowCount, setSavedJustNowCount] = useState<number | null>(
    null
  );
  const keywordInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusAllergyId = useRef<string | null>(null);
  const dishInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const pendingFocusDishId = useRef<string | null>(null);

  useEffect(() => {
    if (menuDirty) return;
    const timer = window.setTimeout(() => {
      setDraftMenu(
        [...menuItems]
          .map((m) => ({ ...m, orden: Number(m.orden) || 1 }))
          .sort((a, b) => a.orden - b.orden)
      );
    }, 0);
    return () => window.clearTimeout(timer);
  }, [menuDirty, menuItems]);

  useEffect(() => {
    if (allergiesDirty) return;
    const timer = window.setTimeout(() => {
      setDraftAllergies(
        hydrateAllergyTemplates(
          allergyTemplates as RawAllergyTemplateRow[],
          menuItems
        )
      );
    }, 0);
    return () => window.clearTimeout(timer);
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

  useEffect(() => {
    const focusId = pendingFocusDishId.current;
    if (!focusId) return;
    const inputEl = dishInputRefs.current[focusId];
    if (inputEl) {
      pendingFocusDishId.current = null;
      inputEl.scrollIntoView({ behavior: "smooth", block: "center" });
      inputEl.focus();
    }
  }, [draftMenu]);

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

  const refreshEventMenusList = useCallback(async () => {
    const { data } = await supabase.from("event_menus").select("*").order("event_date", { ascending: false }).limit(30);
    if (data) setSavedEventMenus(data as EventMenu[]);
  }, [supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshEventMenusList();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshEventMenusList]);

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

  async function handleUpdateTicketObsConfig(patch: Partial<TicketLayoutConfig>) {
    if (savingObsConfig) return;
    setSavingObsConfig(true);
    try {
      const base = ticketLayout.config;
      const next: TicketLayoutConfig = {
        ...base,
        ...patch,
      };
      if (
        patch.obsEnabled === true &&
        next.obsIncludeAllergies === false &&
        next.obsIncludeCelebrations === false &&
        next.obsIncludeNotes === false
      ) {
        next.obsIncludeAllergies = true;
        next.obsIncludeCelebrations = true;
        next.obsIncludeNotes = true;
      }
      await ticketLayout.save(next);
      void onAudit("ticket_layout.obs_toggled", null, patch as Record<string, unknown>).catch(
        () => {}
      );
      onNotify(
        "info",
        next.obsEnabled === false
          ? "Observaciones de comanda deshabilitadas (cuadro limpio al imprimir)."
          : "Configuraci\u00f3n de Observaciones de comanda actualizada."
      );
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error
          ? err.message
          : "No se pudo guardar la opci\u00f3n de Observaciones (requiere rol Admin)."
      );
    } finally {
      setSavingObsConfig(false);
    }
  }

  function editDraftMenu(updater: (prev: MenuItem[]) => MenuItem[]) {
    setMenuDirty(true);
    setMenuSavedCount(null);
    setDraftMenu(updater);
  }

  function addMenuItem() {
    const newId = crypto.randomUUID();
    pendingFocusDishId.current = newId;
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
        id: newId,
        orden: nextOrden,
        seccion: inheritedSection,
        platillo: "",
        alergenos: "",
        descripcion: "",
        activo: true,
      },
    ]);
  }

  function insertMenuItemAfter(index: number) {
    const newId = crypto.randomUUID();
    pendingFocusDishId.current = newId;
    setMenuDirty(true);
    setMenuSavedCount(null);
    setMenuBanner(null);
    editDraftMenu((prev) => {
      const target = prev[index];
      const inheritedSection = target?.seccion?.trim() || "Degustaci\u00f3n";
      const next = [...prev];
      next.splice(index + 1, 0, {
        id: newId,
        orden: index + 2,
        seccion: inheritedSection,
        platillo: "",
        alergenos: "",
        descripcion: "",
        activo: true,
      });
      return next.map((m, idx) => ({ ...m, orden: idx + 1 }));
    });
  }

  function moveMenuItem(index: number, delta: -1 | 1) {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= draftMenu.length) return;
    setMenuDirty(true);
    setMenuSavedCount(null);
    setMenuBanner(null);
    editDraftMenu((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next.map((m, idx) => ({ ...m, orden: idx + 1 }));
    });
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
      if (allergiesDirty) {
        const { validTemplates } = validateAllergyTemplatesBeforeSave(draftAllergies);
        if (validTemplates.length > 0) {
          const tplSave = await saveAllergyTemplatesToSupabase(
            supabase,
            validTemplates,
            sorted,
            { pruneRemoved: true }
          );
          if (!tplSave.error) {
            setAllergiesDirty(false);
          }
        }
      }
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
        sortedActiveMenu.length > 0 ? sortedActiveMenu : draftMenu,
        { pruneRemoved: true }
      );
      if (menuDirty) {
        await handleSaveMenu();
      }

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

  function isPresetActiveInDraft(presetLabel: string): AllergyTemplate | undefined {
    const presetBp = findCanonicalBlueprint(presetLabel);
    const pNorm = normalizeText(presetLabel.replace(/[()[\]]/g, " "));
    return draftAllergies.find((tpl) => {
      const firstPart = splitSafeTriggerPills(tpl.keyword)[0] ?? "";
      const tplBp =
        findCanonicalBlueprint(tpl.alergia_limpia || firstPart) ??
        findCanonicalBlueprint(`${tpl.alergia_limpia} ${firstPart}`);
      if (presetBp && tplBp) {
        return presetBp.canonicalId === tplBp.canonicalId;
      }
      return normalizeText((tpl.alergia_limpia || firstPart).replace(/[()[\]]/g, " ")) === pNorm;
    });
  }

  function handleToggleQuickPreset(presetLabel: string) {
    const existing = isPresetActiveInDraft(presetLabel);
    if (existing) {
      setExpandedAllergies((prev) => ({ ...prev, [existing.id]: !prev[existing.id] }));
      const el = keywordInputRefs.current[existing.id];
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const id = generateTemplateUuid();
    setAllergiesDirty(true);
    setSavedJustNowCount(null);
    setDraftAllergies((prev) => [
      {
        id,
        keyword: normalizeText(presetLabel.replace(/^sin\s+/i, "")),
        alergia_limpia: presetLabel,
        sustitucion_sugerida: "",
        sustituciones_por_tiempo: {},
        activo: true,
      },
      ...prev,
    ]);
    setAllergyBanner({
      type: "success",
      message: `"${presetLabel}" marcada. Pulsa "Analizar y Dar Reglas con IA" para asignarle sin\u00f3nimos y sustituciones en todo el men\u00fa.`,
    });
  }

  function handleAddQuickCustomAllergy() {
    const clean = quickCustomAllergy.trim();
    if (!clean) return;
    setQuickCustomAllergy("");
    handleToggleQuickPreset(clean.charAt(0).toUpperCase() + clean.slice(1));
  }

  async function handleSmartStructureAllergies(alsoSwitchToAllergies = false) {
    if (structuringAi) return;
    if (draftAllergies.length === 0) {
      onNotify("error", "Marca al menos una alergia arriba antes de estructurar con IA.");
      return;
    }
    setStructuringAi(true);
    setAllergyBanner(null);
    setSavedJustNowCount(null);
    try {
      type StructurePayload = {
        error?: string;
        templates?: AllergyTemplate[];
        menu_allergens_by_id?: Record<string, string>;
        stats?: {
          templates_count: number;
          merged_duplicates: number;
          total_triggers: number;
          total_course_rules: number;
          used_ai: boolean;
        };
      };

      let json: StructurePayload | null = null;

      try {
        const res = await fetch("/api/ai/structure-allergy-templates", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            templates: draftAllergies,
            menuItems: draftMenu,
          }),
        });
        const rawText = await res.text();
        try {
          const parsed = JSON.parse(rawText) as StructurePayload;
          if (res.ok && Array.isArray(parsed.templates)) {
            json = parsed;
          }
        } catch {
          // Si Vercel devolvio texto plano por timeout, usamos el motor local abajo
        }
      } catch {
        // Respaldo local inmediato si hay corte de red
      }

      if (!json || !Array.isArray(json.templates)) {
        const localWork = prepareWorkingAllergyCatalog(draftAllergies, draftMenu);
        json = finalizeWorkingAllergyCatalog(
          localWork.grouped,
          localWork.enrichedMenuMap,
          localWork.mergedDuplicatesCount,
          false
        );
      }

      setDraftAllergies(json.templates ?? []);
      setAllergiesDirty(true);

      const allergenMap = json.menu_allergens_by_id ?? {};
      if (Object.keys(allergenMap).length > 0) {
        let menuChanged = false;
        const nextMenu = draftMenu.map((item) => {
          const suggested = allergenMap[item.id];
          if (suggested && suggested !== (item.alergenos ?? "").trim()) {
            menuChanged = true;
            return { ...item, alergenos: suggested };
          }
          return item;
        });
        if (menuChanged) {
          setDraftMenu(nextMenu);
          setMenuDirty(true);
        }
      }

      if (alsoSwitchToAllergies) {
        setTab("alergias");
      }

      const st = json.stats;
      const msg = st
        ? `\u2728 Estructura lista: ${st.templates_count} plantillas ordenadas${
            st.merged_duplicates > 0 ? ` (${st.merged_duplicates} duplicadas unificadas)` : ""
          } \u00b7 ${st.total_triggers} palabras clave (ES/EN) \u00b7 ${
            st.total_course_rules
          } reglas por tiempo. Pulsa "Guardar y Aplicar Ahora".`
        : "\u2728 Plantillas reorganizadas y formateadas. Pulsa Guardar Plantillas.";

      setAllergyBanner({ type: "success", message: msg });
      if (tab === "menu") {
        setMenuBanner({ type: "success", message: msg });
      }
      onNotify("info", msg);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Error al estructurar las plantillas.";
      setAllergyBanner({ type: "error", message: msg });
      onNotify("error", msg);
    } finally {
      setStructuringAi(false);
    }
  }

  const liveTesterOutput = useMemo(() => {
    if (!showLiveTester || !testerInput.trim()) return null;
    const activeForTest = sortedActiveMenu.length > 0 ? sortedActiveMenu : draftMenu;
    return resolveDishChangesForReservation(
      { alergias: testerInput },
      draftAllergies,
      activeForTest
    );
  }, [draftAllergies, draftMenu, showLiveTester, sortedActiveMenu, testerInput]);

  function toggleSelectPrintAllergy(id: string) {
    setSelectedPrintAllergyIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function openPrintSingleAllergy(templateId: string) {
    setSelectedPrintAllergyIds([templateId]);
    setShowPrintAllergyModal(true);
  }

  async function handlePrintSelectedAllergies() {
    const selectedTemplates = draftAllergies.filter((t) =>
      selectedPrintAllergyIds.includes(t.id)
    );
    if (selectedTemplates.length === 0) {
      onNotify("error", "Selecciona al menos una alergia para imprimir en la comanda.");
      return;
    }

    const activeForPrint = sortedActiveMenu.length > 0 ? sortedActiveMenu : draftMenu;
    if (activeForPrint.length === 0) {
      onNotify("error", "Agrega al menos un platillo en Men\u00fa de Comandas antes de imprimir.");
      return;
    }

    const layout = (await ticketLayout.refresh()) ?? ticketLayout.config;
    const map = new Map<string, MenuItem[]>();
    for (const it of activeForPrint) {
      const sec = (it.seccion.trim() || "DEGUSTACI\u00d3N").toUpperCase();
      const list = map.get(sec) ?? [];
      list.push(it);
      map.set(sec, list);
    }
    const groupedSections = Array.from(map.entries());

    const labels = selectedTemplates
      .map((t) => (t.alergia_limpia || t.keyword.split(",")[0] || "").trim())
      .filter(Boolean);

    const syntheticComanda = {
      id: "allergy-preview-ticket",
      fecha,
      turno: "cena" as const,
      folio: "ALERGIA",
      mesa: printAllergyTable.trim() || "—",
      huesped: printAllergyGuest.trim() || "COMANDA ALERGIA",
      hora: printAllergyHour.trim() || "18:00",
      mesero: printAllergyWaiter.trim() || "",
      pax: Math.max(1, Number(printAllergyPax) || 1),
      estado: "pendiente" as const,
      origen: "manual" as const,
      pdf_nombre: null,
      notas: null,
      created_by: null,
      updated_by: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      alergias_limpias: labels,
      guest_profiles: labels.map((label, idx) => ({
        guest_label: `Hu\u00e9sped ${idx + 1}`,
        allergy: label,
        changes: [],
      })),
    };

    const resolved = resolveDishChangesForReservation(
      syntheticComanda,
      selectedTemplates,
      activeForPrint
    );

    try {
      printAdaptiveTurnoTickets({
        comandas: [syntheticComanda],
        groupedSections,
        headerTitle: `Le Chique (${fecha})`,
        documentTitle: `Comanda_Alergia_${labels.join("_").slice(0, 40)}`,
        spec: computeAdaptivePrintSpec({
          mode: layout.orientation,
          totalCourses: activeForPrint.length,
          sectionCount: groupedSections.length,
          ticketCount: 1,
          maxDishChanges: Object.keys(resolved.byDishId).length,
          layout,
        }),
        getDishChangeLabel: (_c, dish) => resolved.byDishId[dish.id] ?? null,
        getObservationsText: () => labels,
      });
      setShowPrintAllergyModal(false);
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "No se pudo abrir la impresi\u00f3n de la comanda."
      );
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

  async function handleDuplicateEventMenuToDate() {
    if (eventItems.length === 0) {
      onNotify("error", "Primero selecciona un evento guardado con platillos para duplicarlo.");
      return;
    }
    const targetInput = window.prompt(
      "¿A qué fecha deseas copiar estos " + eventItems.length + " tiempos? (Formato YYYY-MM-DD)",
      fecha || eventDate
    );
    if (!targetInput) return;
    const nextDate = targetInput.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      onNotify("error", "Usa el formato de fecha YYYY-MM-DD (ejemplo: 2026-12-31).");
      return;
    }

    setSaving(true);
    try {
      const sorted = [...eventItems].sort((a, b) => a.orden - b.orden);
      const { data: savedEv, error: evError } = await supabase
        .from("event_menus")
        .upsert(
          {
            event_date: nextDate,
            event_name: eventName.trim() || "Evento Especial Le Chique",
            guest_chef: guestChef.trim(),
            active: true,
          },
          { onConflict: "event_date" }
        )
        .select("*")
        .single();

      if (evError || !savedEv) {
        onNotify("error", evError?.message ?? "No se pudo duplicar el Menú Evento.");
        return;
      }

      const evId = (savedEv as EventMenu).id;
      await supabase.from("event_menu_items").delete().eq("event_menu_id", evId);

      const { error: itemsErr } = await supabase.from("event_menu_items").insert(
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

      await onAudit("event_menu.duplicated", evId, {
        from_date: eventDate,
        to_date: nextDate,
        event_name: eventName,
        items_count: sorted.length,
      });

      setEventDate(nextDate);
      setEventMenuId(evId);
      await refreshEventMenusList();
      await onReloadEventMenu();
      onNotify("info", `Menú "${eventName}" copiado al ${nextDate} (${sorted.length} tiempos).`);
    } finally {
      setSaving(false);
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
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTab("menu")}
            className={`transition-studio h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
              tab === "menu"
                ? "bg-ink text-white"
                : "text-ink-2 hover:bg-white hover:text-ink"
            }`}
          >
            Menú de Comandas
          </button>
          <button
            type="button"
            onClick={() => setTab("alergias")}
            className={`transition-studio h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
              tab === "alergias"
                ? "bg-ink text-white"
                : "text-ink-2 hover:bg-white hover:text-ink"
            }`}
          >
            Plantillas de Alergias
          </button>
          <button
            type="button"
            onClick={() => setTab("evento")}
            className={`transition-studio h-8 rounded-lg px-3 text-xs font-medium cursor-pointer ${
              tab === "evento"
                ? "bg-ink text-white"
                : "text-ink-2 hover:bg-white hover:text-ink"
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
          {/* Control rapido colapsable: Prender / Apagar Alergias e Info en Observaciones de la Comanda */}
          <div className="card-studio bg-surface-2 px-4 py-3 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0 flex flex-wrap items-center gap-2">
                <span className="label-mono font-bold text-ink">
                  Observaciones en Comanda Impresa
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 font-mono text-[9px] font-bold uppercase ${
                    ticketLayout.config.obsEnabled !== false
                      ? "chip-ready"
                      : "bg-track text-ink-2"
                  }`}
                >
                  {ticketLayout.config.obsEnabled !== false
                    ? "Habilitado"
                    : "Deshabilitado"}
                </span>
                {!showObsConfig && ticketLayout.config.obsEnabled !== false && (
                  <span className="text-xs text-muted truncate">
                    {[
                      ticketLayout.config.obsIncludeAllergies !== false ? "Alergias" : null,
                      ticketLayout.config.obsIncludeCelebrations !== false ? "Celebraciones" : null,
                      ticketLayout.config.obsIncludeNotes ? "Notas/VIP" : null,
                      (ticketLayout.config.obsAllergiesPlacement ?? "inside") === "outside"
                        ? "(Fuera abajo)"
                        : "(En bloque)",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={ticketLayout.config.obsEnabled !== false}
                  disabled={savingObsConfig || !ticketLayout.loaded}
                  onClick={() =>
                    void handleUpdateTicketObsConfig({
                      obsEnabled: ticketLayout.config.obsEnabled === false,
                    })
                  }
                  className={`transition-studio touch-manipulation inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider cursor-pointer disabled:opacity-50 ${
                    ticketLayout.config.obsEnabled !== false
                      ? "border-ink bg-ink text-white shadow-2xs"
                      : "border-line bg-white text-ink-2 hover:border-ink hover:text-ink"
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      ticketLayout.config.obsEnabled !== false
                        ? "bg-emerald-400"
                        : "bg-zinc-300"
                    }`}
                  />
                  <span>
                    {ticketLayout.config.obsEnabled !== false
                      ? "Prendido"
                      : "Apagado"}
                  </span>
                </button>
                <button
                  type="button"
                  aria-expanded={showObsConfig}
                  onClick={() => setShowObsConfig((prev) => !prev)}
                  className="transition-studio inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 font-mono text-[10px] uppercase tracking-wider text-ink-2 hover:bg-track hover:text-ink cursor-pointer"
                >
                  <span>{showObsConfig ? "Ocultar" : "Configurar"}</span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform ${
                      showObsConfig ? "rotate-180" : ""
                    }`}
                  />
                </button>
              </div>
            </div>

            {showObsConfig && (
              <div className="space-y-2.5 border-t border-line pt-2.5">
                <p className="text-xs text-ink-2">
                  {ticketLayout.config.obsEnabled !== false
                    ? "Imprime automáticamente alergias, celebraciones e info operativa en el bloque de Observaciones."
                    : "Cuadro de Observaciones en blanco para escribir a mano (los cambios * por platillo en la tabla se mantienen)."}
                </p>

                {ticketLayout.config.obsEnabled !== false && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="label-mono mr-1">
                        Incluir:
                      </span>
                      <button
                        type="button"
                        disabled={savingObsConfig}
                        onClick={() =>
                          void handleUpdateTicketObsConfig({
                            obsIncludeAllergies:
                              ticketLayout.config.obsIncludeAllergies === false,
                          })
                        }
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
                          ticketLayout.config.obsIncludeAllergies !== false
                            ? "border-ink bg-ink text-white"
                            : "border-line bg-white text-muted"
                        }`}
                      >
                        {ticketLayout.config.obsIncludeAllergies !== false ? "✓ " : ""}
                        Alergias
                      </button>

                      <button
                        type="button"
                        disabled={savingObsConfig}
                        onClick={() =>
                          void handleUpdateTicketObsConfig({
                            obsIncludeCelebrations:
                              ticketLayout.config.obsIncludeCelebrations === false,
                          })
                        }
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
                          ticketLayout.config.obsIncludeCelebrations !== false
                            ? "border-ink bg-ink text-white"
                            : "border-line bg-white text-muted"
                        }`}
                      >
                        {ticketLayout.config.obsIncludeCelebrations !== false ? "✓ " : ""}
                        Celebraciones
                      </button>

                      <button
                        type="button"
                        disabled={savingObsConfig}
                        onClick={() =>
                          void handleUpdateTicketObsConfig({
                            obsIncludeNotes: !ticketLayout.config.obsIncludeNotes,
                          })
                        }
                        className={`rounded-full border px-3 py-1 text-xs font-medium transition cursor-pointer ${
                          ticketLayout.config.obsIncludeNotes
                            ? "border-ink bg-ink text-white"
                            : "border-line bg-white text-muted"
                        }`}
                      >
                        {ticketLayout.config.obsIncludeNotes ? "✓ " : ""}
                        Info de Comanda (Hab / VIP / Notas)
                      </button>
                    </div>

                    {ticketLayout.config.obsIncludeAllergies !== false && (
                      <div className="inline-flex items-center rounded-full border border-line bg-white p-0.5 font-mono text-[10px]">
                        <button
                          type="button"
                          disabled={savingObsConfig}
                          onClick={() =>
                            void handleUpdateTicketObsConfig({
                              obsAllergiesPlacement: "inside",
                            })
                          }
                          className={`rounded-full px-2.5 py-1 uppercase transition cursor-pointer ${
                            (ticketLayout.config.obsAllergiesPlacement ?? "inside") ===
                            "inside"
                              ? "bg-ink font-semibold text-white"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          En Observaciones
                        </button>
                        <button
                          type="button"
                          disabled={savingObsConfig}
                          onClick={() =>
                            void handleUpdateTicketObsConfig({
                              obsAllergiesPlacement: "outside",
                            })
                          }
                          className={`rounded-full px-2.5 py-1 uppercase transition cursor-pointer ${
                            ticketLayout.config.obsAllergiesPlacement === "outside"
                              ? "bg-ink font-semibold text-white"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          Fuera abajo
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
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
                disabled={structuringAi}
                onClick={() => void handleSmartStructureAllergies(false)}
                className="rounded-full border border-[#18181B]/20 bg-white text-[#18181B] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:border-[#18181B] transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {structuringAi ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#E11D48]" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-[#E11D48]" />
                )}
                <span>Analizar Sub-recetas &amp; Al&eacute;rgenos IA</span>
              </button>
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
              <div className="flex items-center gap-2">
                {(menuDirty || allergiesDirty) && menuBanner.type === "success" && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveMenu()}
                    className="rounded-full bg-emerald-700 px-3 py-1 font-mono text-[10px] font-bold uppercase text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    {saving ? "Guardando..." : "Guardar Men\u00fa y Reglas"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMenuBanner(null)}
                  className="p-0.5 hover:opacity-70 cursor-pointer"
                  aria-label="Cerrar mensaje"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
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
                  <th className="py-3 px-3 w-28 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E7E5DE]">
                {draftMenu.map((item, rowIndex) => {
                  const hasSubrecipe = Boolean(item.descripcion && item.descripcion.trim().length > 0);
                  const isDescOpen = Boolean(expandedMenuDesc[item.id]);

                  const appendDescHelper = (snippet: string) => {
                    editDraftMenu((prev) =>
                      prev.map((m) => {
                        if (m.id !== item.id) return m;
                        const cur = (m.descripcion ?? "").trim();
                        return {
                          ...m,
                          descripcion: cur ? `${cur}, ${snippet}` : snippet,
                        };
                      })
                    );
                  };

                  return (
                    <Fragment key={item.id}>
                      <tr className="hover:bg-[#FAF9F5] transition-colors">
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
                          <div className="flex items-center gap-1.5">
                            <input
                              ref={(el) => {
                                dishInputRefs.current[item.id] = el;
                              }}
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
                              className="min-w-[160px] flex-1 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedMenuDesc((prev) => ({
                                  ...prev,
                                  [item.id]: !prev[item.id],
                                }))
                              }
                              title="Describir sub-recetas y bases ocultas para detecci\u00f3n inteligente de al\u00e9rgenos"
                              className={`shrink-0 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors cursor-pointer ${
                                isDescOpen
                                  ? "border-[#18181B] bg-[#18181B] text-white"
                                  : hasSubrecipe
                                    ? "border-emerald-300 bg-emerald-50 font-semibold text-emerald-900 hover:bg-emerald-100"
                                    : "border-[#E7E5DE] bg-[#FAF9F5] text-[#71717A] hover:border-[#18181B] hover:text-[#18181B]"
                              }`}
                            >
                              {hasSubrecipe && !isDescOpen && (
                                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              )}
                              {isDescOpen ? (
                                <ChevronDown className="h-3 w-3" />
                              ) : (
                                <ChevronRight className="h-3 w-3" />
                              )}
                              <span>Sub-receta</span>
                            </button>
                          </div>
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
                          <div className="inline-flex items-center justify-end gap-0.5">
                            <button
                              type="button"
                              onClick={() => insertMenuItemAfter(rowIndex)}
                              title="Insertar platillo justo debajo"
                              aria-label={`Insertar platillo debajo de ${item.platillo || `tiempo ${item.orden}`}`}
                              className="p-1.5 rounded-lg text-ink-2 hover:text-ink hover:bg-track transition-colors cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={rowIndex === 0}
                              onClick={() => moveMenuItem(rowIndex, -1)}
                              title="Subir un lugar"
                              aria-label="Subir platillo"
                              className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-track disabled:opacity-25 transition-colors cursor-pointer"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={rowIndex === draftMenu.length - 1}
                              onClick={() => moveMenuItem(rowIndex, 1)}
                              title="Bajar un lugar"
                              aria-label="Bajar platillo"
                              className="p-1.5 rounded-lg text-muted hover:text-ink hover:bg-track disabled:opacity-25 transition-colors cursor-pointer"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteMenuItem(item.id)}
                              title="Eliminar tiempo"
                              aria-label="Eliminar tiempo"
                              className="p-1.5 rounded-lg text-muted hover:text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isDescOpen && (
                        <tr className="bg-[#FAF9F5]/90">
                          <td colSpan={6} className="px-4 py-3">
                            <div className="rounded-xl border border-[#E7E5DE] bg-white p-3 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#18181B]">
                                    Anatom&iacute;a / Sub-recetas ocultas de &ldquo;{item.platillo || `Tiempo #${item.orden}`}&rdquo;
                                  </span>
                                  <span className="rounded-full bg-[#F6F5F0] border border-[#E7E5DE] px-2 py-0.5 font-mono text-[9px] text-[#71717A]">
                                    Uso interno IA &middot; No se imprime en comanda
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => appendDescHelper("mole (almendra, cacahuate, ajonjol\u00ed, pan)")}
                                    className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-0.5 font-mono text-[10px] text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] cursor-pointer"
                                  >
                                    + Mole
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => appendDescHelper("fondo dashi (bonito/pescado, soya)")}
                                    className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-0.5 font-mono text-[10px] text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] cursor-pointer"
                                  >
                                    + Dashi
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => appendDescHelper("aderezo (yema/huevo, anchoa, parmesano)")}
                                    className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-0.5 font-mono text-[10px] text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] cursor-pointer"
                                  >
                                    + Aderezo
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => appendDescHelper("crout\u00f3n al pase (trigo/gluten)")}
                                    className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-0.5 font-mono text-[10px] text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] cursor-pointer"
                                  >
                                    + Crout&oacute;n al pase
                                  </button>
                                </div>
                              </div>

                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                <input
                                  type="text"
                                  value={item.descripcion ?? ""}
                                  onChange={(e) =>
                                    editDraftMenu((prev) =>
                                      prev.map((m) =>
                                        m.id === item.id
                                          ? { ...m, descripcion: e.target.value }
                                          : m
                                      )
                                    )
                                  }
                                  placeholder="Ej. Tortilla ma\u00edz, pato, mole madre (almendra, cacahuate, ajonjol\u00ed, pan), polvo de pistache al pase..."
                                  className="flex-1 rounded-xl border border-[#D6D3C9] bg-[#FAF9F5] px-3 py-2 text-xs text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#18181B] focus:bg-white focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={structuringAi}
                                  onClick={() => void handleSmartStructureAllergies(false)}
                                  className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#18181B] px-3.5 py-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-white hover:bg-[#27272A] disabled:opacity-50 cursor-pointer"
                                >
                                  {structuringAi ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Sparkles className="h-3 w-3 text-[#E11D48]" />
                                  )}
                                  <span>Detectar y crear reglas</span>
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Barra sticky de guardado cuando hay cambios sin aplicar en el menú */}
          {menuDirty && (
            <div className="sticky bottom-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink/20 bg-white/95 backdrop-blur-md px-4 py-3 shadow-card">
              <div className="flex items-center gap-2 text-xs text-ink">
                <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                <span className="font-medium">
                  Tienes cambios pendientes en el menú degustación.
                </span>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveMenu()}
                className="transition-studio min-h-10 rounded-full bg-accent-bright hover:bg-[#BE123C] text-white font-semibold px-5 py-2 font-mono text-[11px] uppercase tracking-wider disabled:opacity-50 shadow-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Guardando..." : "Aplicar Orden / Guardar Menú"}</span>
              </button>
            </div>
          )}
        </div>
      ) : tab === "alergias" ? (
        <div className="space-y-4">
          {/* Panel Inteligente: 1. Marcar Alergias + 2. Estructurar con IA */}
          <div className="rounded-2xl border border-[#E7E5DE] bg-gradient-to-br from-white via-[#FAF9F5] to-[#F6F5F0] p-4 sm:p-5 space-y-3.5 shadow-2xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="max-w-xl">
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[#E11D48]">
                  Motor Inteligente de Alergias &middot; ES / EN
                </p>
                <h3 className="mt-0.5 text-sm font-bold text-[#18181B]">
                  1. Marca tus alergias &rarr; 2. La IA genera palabras clave, reorganiza y da formato a las reglas
                </h3>
                <p className="mt-0.5 text-xs text-[#52525B]">
                  Toca cualquier alergia para activarla o editarla. Con un clic la IA unifica duplicadas, agrega sin&oacute;nimos en espa&ntilde;ol e ingl&eacute;s y rellena los tiempos afectados con formato de pase (<code>* sin...</code>).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowLiveTester((prev) => !prev)}
                  className={`rounded-full border px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                    showLiveTester
                      ? "border-[#18181B] bg-[#18181B] text-white"
                      : "border-[#E7E5DE] bg-white text-[#18181B] hover:border-[#18181B]"
                  }`}
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  <span>Probar Detector</span>
                </button>

                <button
                  type="button"
                  disabled={structuringAi || saving}
                  onClick={() => void handleSmartStructureAllergies(false)}
                  className="rounded-full bg-[#E11D48] hover:bg-[#BE123C] text-white font-semibold px-4 py-2 font-mono text-[11px] uppercase tracking-wider disabled:opacity-55 transition-all shadow-md shadow-[#E11D48]/20 flex items-center gap-1.5 cursor-pointer"
                >
                  {structuringAi ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {structuringAi
                      ? "Analizando men\u00fa y reglas..."
                      : "Analizar, Reorganizar y Dar Reglas IA"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPrintAllergyModal(true)}
                  className="rounded-full border border-[#18181B] bg-white text-[#18181B] px-3.5 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#18181B] hover:text-white transition-all flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>
                    Imprimir Alergia{selectedPrintAllergyIds.length > 0 ? ` (${selectedPrintAllergyIds.length})` : ""}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={addAllergyTemplate}
                  className="rounded-full border border-[#E7E5DE] bg-white text-[#18181B] px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:border-[#18181B] transition-all flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Manual</span>
                </button>

                <button
                  type="button"
                  disabled={saving || structuringAi}
                  onClick={() => void handleSaveAllergies()}
                  className={`rounded-full text-white font-semibold px-4 py-2 font-mono text-[11px] uppercase tracking-wider disabled:opacity-50 transition-all shadow-sm flex items-center gap-1.5 cursor-pointer ${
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
                        ? `\u2713 Guardadas (${savedJustNowCount})`
                        : allergiesDirty
                          ? "Guardar Cambios"
                          : "Guardar Plantillas"}
                  </span>
                </button>
              </div>
            </div>

            {/* Selector rapido de alergias colapsable con 1 toque */}
            <div className="border-t border-line pt-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  aria-expanded={showQuickPresets}
                  onClick={() => setShowQuickPresets((prev) => !prev)}
                  className="transition-studio inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-2 hover:border-ink hover:text-ink cursor-pointer"
                >
                  <span>
                    {showQuickPresets
                      ? "Ocultar selector rápido (25 alergias)"
                      : `Selector rápido de alergias (${QUICK_ALLERGY_PRESETS.length})`}
                  </span>
                  <ChevronDown
                    className={`h-3 w-3 transition-transform ${
                      showQuickPresets ? "rotate-180" : ""
                    }`}
                  />
                </button>
                <div className="inline-flex items-center gap-1">
                  <input
                    type="text"
                    value={quickCustomAllergy}
                    onChange={(e) => setQuickCustomAllergy(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAddQuickCustomAllergy();
                      }
                    }}
                    placeholder="+ Otra (ej. Kiwi, Apio)..."
                    className="h-8 w-44 rounded-full border border-line bg-white px-3 text-xs text-ink focus:border-ink focus:outline-none"
                  />
                  {quickCustomAllergy.trim() && (
                    <button
                      type="button"
                      onClick={handleAddQuickCustomAllergy}
                      className="h-8 rounded-full bg-ink px-3 font-mono text-[10px] font-semibold uppercase text-white cursor-pointer"
                    >
                      Marcar
                    </button>
                  )}
                </div>
              </div>

              {showQuickPresets && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {QUICK_ALLERGY_PRESETS.map((preset) => {
                    const matched = isPresetActiveInDraft(preset);
                    return (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleToggleQuickPreset(preset)}
                        className={`transition-studio inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                          matched
                            ? "border-ink bg-ink text-white"
                            : "border-line bg-white text-ink-2 hover:border-ink hover:text-ink"
                        }`}
                      >
                        {matched ? (
                          <Check className="h-3 w-3 text-emerald-400 shrink-0" />
                        ) : (
                          <Plus className="h-3 w-3 text-muted shrink-0" />
                        )}
                        <span>{preset}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Probador Inteligente en Vivo */}
            {showLiveTester && (
              <div className="rounded-xl border border-[#18181B]/15 bg-white p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#18181B]">
                    Simulador de Notas OpenTable en Tiempo Real
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowLiveTester(false)}
                    className="text-xs text-[#71717A] hover:text-[#18181B] cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>
                <input
                  type="text"
                  value={testerInput}
                  onChange={(e) => setTesterInput(e.target.value)}
                  placeholder="Escribe una nota real de OpenTable (ej. 2 dairy free, 1 no shellfish fish ok, 1 sin aguacate)..."
                  className="w-full rounded-xl border border-[#D6D3C9] bg-[#FAF9F5] px-3 py-2 text-xs font-mono text-[#18181B] focus:border-[#18181B] focus:bg-white focus:outline-none"
                />
                {liveTesterOutput && (
                  <div className="space-y-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] uppercase text-[#71717A]">
                        Reglas detectadas:
                      </span>
                      {liveTesterOutput.matchedTemplates.length === 0 ? (
                        <span className="text-amber-700 font-medium">
                          Ninguna plantilla coincidi&oacute; con este texto
                        </span>
                      ) : (
                        liveTesterOutput.matchedTemplates.map((mt) => (
                          <span
                            key={mt}
                            className="rounded-full bg-rose-50 border border-rose-200 px-2.5 py-0.5 font-semibold text-rose-800"
                          >
                            {mt}
                          </span>
                        ))
                      )}
                    </div>
                    {Object.keys(liveTesterOutput.byDishName).length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 pt-1">
                        {Object.entries(liveTesterOutput.byDishName).map(
                          ([dishName, change]) => (
                            <div
                              key={dishName}
                              className="rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 flex items-center justify-between gap-2"
                            >
                              <span className="truncate text-[#18181B]">
                                {dishName}
                              </span>
                              <span className="shrink-0 font-mono font-bold text-[#BE123C]">
                                {change}
                              </span>
                            </div>
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {allergyBanner && (
            <div
              role={allergyBanner.type === "error" ? "alert" : "status"}
              className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex flex-wrap items-center justify-between gap-2 ${
                allergyBanner.type === "error"
                  ? "border-red-300 bg-red-50 text-red-800"
                  : "border-emerald-300 bg-emerald-50 text-emerald-900"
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
              <div className="flex items-center gap-2">
                {allergiesDirty && allergyBanner.type === "success" && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveAllergies()}
                    className="rounded-full bg-emerald-700 px-3 py-1 font-mono text-[10px] font-bold uppercase text-white hover:bg-emerald-800 cursor-pointer"
                  >
                    {saving ? "Guardando..." : "Guardar y Aplicar Ahora"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAllergyBanner(null)}
                  className="p-0.5 hover:opacity-70 cursor-pointer"
                  aria-label="Cerrar mensaje"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          <div className="space-y-3">
            {draftAllergies.map((t, index) => {
              const isExpanded = Boolean(expandedAllergies[t.id]);
              const perCourseMap = t.sustituciones_por_tiempo ?? {};
              const configuredCount = Object.values(perCourseMap).filter(
                (v) => typeof v === "string" && v.trim().length > 0
              ).length;
              const triggerPills = splitSafeTriggerPills(t.keyword);
              const showOnlyAffected = Boolean(onlyAffectedByTpl[t.id]);
              const visibleCourses = showOnlyAffected
                ? sortedActiveMenu.filter(
                    (d) => (perCourseMap[d.id] ?? "").trim().length > 0
                  )
                : sortedActiveMenu;
              const shortIngredient = (t.alergia_limpia || triggerPills[0] || "ingrediente")
                .replace(/^sin\s+|^no\s+/i, "")
                .split("/")[0]
                .trim()
                .toLowerCase();

              return (
                <div
                  key={t.id}
                  className="rounded-2xl border border-[#E7E5DE] bg-white overflow-hidden shadow-[0_2px_12px_rgba(20,20,20,0.04)]"
                >
                  <div className="p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-start text-xs">
                    <div className="md:col-span-3">
                      <label className="flex items-center gap-1.5 font-mono text-[9px] uppercase text-[#71717A] mb-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedPrintAllergyIds.includes(t.id)}
                          onChange={() => toggleSelectPrintAllergy(t.id)}
                          className="accent-[#E11D48] h-3.5 w-3.5 cursor-pointer"
                        />
                        <span>#{index + 1} &middot; Etiqueta / Dieta (Visible en Comanda)</span>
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
                        placeholder="Ej. Sin Camar\u00f3n"
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] font-semibold text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </div>

                    <div className="md:col-span-4">
                      <label className="block font-mono text-[9px] uppercase text-[#71717A] mb-1">
                        Palabras clave detectoras ES / EN (separadas por coma)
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
                        placeholder="camaron, camarones, shrimp, prawn..."
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                      {triggerPills.length > 1 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {triggerPills.slice(0, 8).map((pill) => (
                            <span
                              key={pill}
                              className="rounded-md bg-[#F6F5F0] border border-[#E7E5DE] px-1.5 py-0.2 font-mono text-[9px] text-[#52525B]"
                            >
                              {pill}
                            </span>
                          ))}
                          {triggerPills.length > 8 && (
                            <span className="font-mono text-[9px] text-[#71717A]">
                              +{triggerPills.length - 8} m&aacute;s
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="md:col-span-3">
                      <label className="block font-mono text-[9px] uppercase text-[#71717A] mb-1">
                        Regla general de cocina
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
                        placeholder="Versi\u00f3n sin al\u00e9rgeno / prote\u00edna alterna"
                        className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
                      />
                    </div>

                    <div className="md:col-span-2 flex items-center justify-end gap-1.5 pt-2 md:pt-5">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAllergies((prev) => ({
                            ...prev,
                            [t.id]: !prev[t.id],
                          }))
                        }
                        className={`rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase transition-colors flex items-center gap-1 cursor-pointer ${
                          configuredCount > 0
                            ? "border-[#18181B] bg-[#18181B] text-white"
                            : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]"
                        }`}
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
                        onClick={() => openPrintSingleAllergy(t.id)}
                        className="p-1.5 rounded-lg text-[#52525B] hover:text-[#18181B] hover:bg-[#EFECE4] transition-colors cursor-pointer"
                        title="Imprimir comanda de esta alergia"
                      >
                        <Printer className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteAllergy(t.id)}
                        className="p-1.5 rounded-lg text-[#71717A] hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        title="Eliminar plantilla"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-[#E7E5DE] bg-[#FAF9F5] p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-mono text-[10px] uppercase tracking-wider font-semibold text-[#52525B]">
                          Sustituci&oacute;n exacta por tiempo afectado del men&uacute;
                        </p>
                        {configuredCount > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setOnlyAffectedByTpl((prev) => ({
                                ...prev,
                                [t.id]: !prev[t.id],
                              }))
                            }
                            className="rounded-full border border-[#D6D3C9] bg-white px-2.5 py-1 font-mono text-[10px] font-semibold text-[#18181B] hover:border-[#18181B] cursor-pointer"
                          >
                            {showOnlyAffected
                              ? `Ver los ${sortedActiveMenu.length} tiempos`
                              : `Ver solo afectados (${configuredCount})`}
                          </button>
                        )}
                      </div>

                      {sortedActiveMenu.length === 0 ? (
                        <p className="text-xs text-[#71717A]">
                          Agrega platillos en &quot;Men&uacute; de Comandas&quot; primero.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E7E5DE] rounded-xl border border-[#E7E5DE] bg-white">
                          {visibleCourses.map((dish) => {
                            const currentVal = perCourseMap[dish.id] ?? "";
                            const hasChange = currentVal.trim().length > 0;
                            const setCourseVal = (nextVal: string) => {
                              setAllergiesDirty(true);
                              setSavedJustNowCount(null);
                              setDraftAllergies((prev) =>
                                prev.map((a) =>
                                  a.id === t.id
                                    ? {
                                        ...a,
                                        sustituciones_por_tiempo: {
                                          ...(a.sustituciones_por_tiempo ?? {}),
                                          [dish.id]: nextVal,
                                        },
                                      }
                                    : a
                                )
                              );
                            };

                            return (
                              <div
                                key={dish.id}
                                className={`p-2.5 grid grid-cols-1 md:grid-cols-12 gap-2 items-center text-xs ${
                                  hasChange ? "bg-rose-50/35" : ""
                                }`}
                              >
                                <div className="md:col-span-5">
                                  <span className="font-mono text-[10px] text-[#71717A] mr-1.5">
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
                                <div className="md:col-span-7 flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                                  <input
                                    type="text"
                                    value={currentVal}
                                    onChange={(e) => setCourseVal(e.target.value)}
                                    placeholder="Sin cambio (o escribe * sustituci\u00f3n)..."
                                    className={`w-full rounded-xl border px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 ${
                                      hasChange
                                        ? "border-rose-300 bg-white font-bold text-[#BE123C]"
                                        : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA]"
                                    }`}
                                  />
                                  <div className="flex shrink-0 items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCourseVal(`* sin ${shortIngredient}`)
                                      }
                                      title={`Marcar * sin ${shortIngredient}`}
                                      className="rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] px-2 py-1 font-mono text-[10px] text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] cursor-pointer"
                                    >
                                      * sin
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setCourseVal("* vegetal")}
                                      className="rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] px-2 py-1 font-mono text-[10px] text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] cursor-pointer"
                                    >
                                      * veg
                                    </button>
                                    {hasChange && (
                                      <button
                                        type="button"
                                        onClick={() => setCourseVal("")}
                                        title="Quitar cambio de este tiempo"
                                        className="rounded-lg border border-rose-200 bg-white p-1 text-rose-600 hover:bg-rose-50 cursor-pointer"
                                      >
                                        <X className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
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
                disabled={saving || eventItems.length === 0}
                onClick={() => void handleDuplicateEventMenuToDate()}
                className="rounded-full border border-[#18181B] bg-white text-[#18181B] px-3.5 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-[#FAF9F5] disabled:opacity-40 transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Duplicar a fecha</span>
              </button>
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

      {showPrintAllergyModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white border border-[#E7E5DE] rounded-3xl shadow-2xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#E7E5DE] pb-3">
              <div>
                <h3 className="font-mono text-xs uppercase tracking-[0.18em] font-bold text-[#18181B]">
                  Imprimir Comanda con Alergias Seleccionadas
                </h3>
                <p className="text-xs text-[#71717A] mt-0.5">
                  Marca las alergias que quieres combinar en esta comanda para mejor visualizaci&oacute;n en cocina.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPrintAllergyModal(false)}
                className="p-1.5 rounded-full text-[#71717A] hover:text-[#18181B] hover:bg-[#EFECE4] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <div className="col-span-2 space-y-1">
                <label className="block font-mono text-[9px] uppercase text-[#71717A]">Hu&eacute;sped / T&iacute;tulo</label>
                <input
                  type="text"
                  value={printAllergyGuest}
                  onChange={(e) => setPrintAllergyGuest(e.target.value)}
                  placeholder="COMANDA ALERGIA"
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 text-xs text-[#18181B]"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-mono text-[9px] uppercase text-[#71717A]">Mesa</label>
                <input
                  type="text"
                  value={printAllergyTable}
                  onChange={(e) => setPrintAllergyTable(e.target.value)}
                  placeholder="Opcional"
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 font-mono text-xs text-[#18181B]"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-mono text-[9px] uppercase text-[#71717A]">PAX</label>
                <input
                  type="number"
                  min={1}
                  value={printAllergyPax}
                  onChange={(e) => setPrintAllergyPax(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 font-mono text-xs text-[#18181B]"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-mono text-[9px] uppercase text-[#71717A]">Hora</label>
                <input
                  type="text"
                  value={printAllergyHour}
                  onChange={(e) => setPrintAllergyHour(e.target.value)}
                  placeholder="18:00"
                  className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 font-mono text-xs text-[#18181B]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#52525B]">
                  Alergias incluidas ({selectedPrintAllergyIds.length})
                </span>
                {selectedPrintAllergyIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedPrintAllergyIds([])}
                    className="font-mono text-[10px] uppercase text-[#E11D48] hover:underline cursor-pointer"
                  >
                    Limpiar selecci&oacute;n
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-56 overflow-y-auto rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-3">
                {draftAllergies.map((t) => {
                  const active = selectedPrintAllergyIds.includes(t.id);
                  const display = (t.alergia_limpia || t.keyword.split(",")[0] || "Alergia").trim();
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => toggleSelectPrintAllergy(t.id)}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "border-[#E11D48] bg-[#E11D48] text-white shadow-2xs"
                          : "border-[#D6D3C9] bg-white text-[#18181B] hover:border-[#18181B]"
                      }`}
                    >
                      {active ? <Check className="h-3 w-3 shrink-0" /> : <Plus className="h-3 w-3 shrink-0 text-[#71717A]" />}
                      <span>{display}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E7E5DE]">
              <button
                type="button"
                onClick={() => setShowPrintAllergyModal(false)}
                className="rounded-full border border-[#E7E5DE] bg-[#EFECE4] text-[#52525B] px-4 py-2 font-mono text-[11px] uppercase cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={selectedPrintAllergyIds.length === 0}
                onClick={() => void handlePrintSelectedAllergies()}
                className="rounded-full bg-[#18181B] text-white font-semibold px-5 py-2 font-mono text-[11px] uppercase hover:bg-[#27272A] disabled:opacity-45 flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>Imprimir Comanda</span>
              </button>
            </div>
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
