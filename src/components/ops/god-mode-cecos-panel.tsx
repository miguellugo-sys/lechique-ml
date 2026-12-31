"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  ImagePlus,
  Layers,
  Plus,
  Power,
  Save,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  buildAllEnabledModules,
  CECO_MODULE_CATALOG,
  DEFAULT_GOD_MODE_CONFIG,
  GOD_MODE_SETTINGS_KEY,
  normalizeGodModePayload,
  readCachedGodModeConfig,
  writeCachedGodModeConfig,
  writeSelectedCecoId,
  type CecoConfig,
  type CecoModuleId,
  type GodModeCecosPayload,
} from "@/lib/cecoGodMode";
import { getSupabaseClient } from "@/lib/supabase";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import type { UserProfile } from "@/types/ops";

const QUICK_XCARET_PRESETS: Array<{
  id: string;
  code: string;
  name: string;
  property: string;
  accentColor: string;
  headline: string;
}> = [
  {
    id: "xaak",
    code: "CECO-XK02",
    name: "Xaak",
    property: "Hotel Xcaret Arte",
    accentColor: "#0F766E",
    headline: "Acceso Operativo \u00b7 Xaak Fine Dining",
  },
  {
    id: "encanta",
    code: "CECO-EN03",
    name: "Encanta",
    property: "Hotel Xcaret Arte",
    accentColor: "#B45309",
    headline: "Acceso Operativo \u00b7 Encanta",
  },
  {
    id: "ha",
    code: "CECO-HA04",
    name: "Ha'",
    property: "Hotel Xcaret M\u00e9xico",
    accentColor: "#1D4ED8",
    headline: "Acceso Operativo \u00b7 Ha'",
  },
];

export function GodModeCecosPanel({
  adminProfile,
  onNotify,
}: {
  adminProfile: UserProfile;
  onNotify: (type: "info" | "error", message: string) => void;
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [subTab, setSubTab] = useState<"cecos" | "login">("cecos");
  const [draft, setDraft] = useState<GodModeCecosPayload>(() => readCachedGodModeConfig());
  const [selectedCecoId, setSelectedCecoId] = useState<string>("le-chique");
  const [expandedModules, setExpandedModules] = useState<Record<string, boolean>>({
    comandas: true,
    postres: true,
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [newName, setNewName] = useState("");
  const [newProperty, setNewProperty] = useState("Hotel Xcaret Arte");
  const [newCode, setNewCode] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      const { data, error } = await supabase
        .from("app_settings")
        .select("value")
        .eq("key", GOD_MODE_SETTINGS_KEY)
        .maybeSingle();
      if (!active || error) return;
      const loaded = data?.value
        ? normalizeGodModePayload(data.value)
        : DEFAULT_GOD_MODE_CONFIG;
      setDraft(loaded);
      writeCachedGodModeConfig(loaded);
    }
    void load();
    return () => {
      active = false;
    };
  }, [supabase]);

  const activeCeco =
    draft.cecos.find((c) => c.id === selectedCecoId) ?? draft.cecos[0];

  function updateDraft(updater: (prev: GodModeCecosPayload) => GodModeCecosPayload) {
    setDraft((prev) => updater(prev));
    setDirty(true);
  }

  function updateActiveCeco(patcher: (ceco: CecoConfig) => CecoConfig) {
    if (!activeCeco) return;
    updateDraft((prev) => ({
      ...prev,
      cecos: prev.cecos.map((c) => (c.id === activeCeco.id ? patcher(c) : c)),
    }));
  }

  function addPresetCeco(preset: (typeof QUICK_XCARET_PRESETS)[number]) {
    if (draft.cecos.some((c) => c.id === preset.id)) {
      setSelectedCecoId(preset.id);
      return;
    }
    const nextCeco: CecoConfig = {
      id: preset.id,
      code: preset.code,
      name: preset.name,
      property: preset.property,
      active: true,
      logoUrl: "/logos/ML.png",
      accentColor: preset.accentColor,
      loginHeadline: preset.headline,
      modules: buildAllEnabledModules(true),
    };
    updateDraft((prev) => ({
      ...prev,
      cecos: [...prev.cecos, nextCeco],
    }));
    setSelectedCecoId(preset.id);
    onNotify("info", `CeCo ${preset.name} agregado. Configura sus interruptores y pulsa Guardar Modo Dios.`);
  }

  function handleAddCustomCeco() {
    const cleanName = newName.trim();
    if (!cleanName) {
      onNotify("error", "Escribe el nombre del restaurante / CeCo.");
      return;
    }
    const slug = cleanName
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!slug || draft.cecos.some((c) => c.id === slug)) {
      onNotify("error", "Ya existe un CeCo con ese identificador.");
      return;
    }
    const nextCeco: CecoConfig = {
      id: slug,
      code: newCode.trim() || `CECO-${slug.slice(0, 4).toUpperCase()}`,
      name: cleanName,
      property: newProperty.trim() || "Grupo Xcaret",
      active: true,
      logoUrl: "/logos/ML.png",
      accentColor: "#141416",
      loginHeadline: `Acceso Operativo \u00b7 ${cleanName}`,
      modules: buildAllEnabledModules(true),
    };
    updateDraft((prev) => ({
      ...prev,
      cecos: [...prev.cecos, nextCeco],
    }));
    setSelectedCecoId(slug);
    setNewName("");
    setNewCode("");
  }

  function handleDeleteCeco(id: string) {
    if (id === "le-chique") {
      onNotify("error", "Le Chique es el CeCo ra\u00edz y no se puede eliminar.");
      return;
    }
    updateDraft((prev) => {
      const remaining = prev.cecos.filter((c) => c.id !== id);
      const nextDefault =
        prev.loginTheme.defaultCecoId === id ? "le-chique" : prev.loginTheme.defaultCecoId;
      return {
        ...prev,
        loginTheme: { ...prev.loginTheme, defaultCecoId: nextDefault },
        cecos: remaining,
      };
    });
    setSelectedCecoId("le-chique");
  }

  function handleCloneFromLeChique() {
    const source = draft.cecos.find((c) => c.id === "le-chique");
    if (!source || !activeCeco || activeCeco.id === "le-chique") return;
    const clonedModules = JSON.parse(JSON.stringify(source.modules)) as CecoConfig["modules"];
    updateActiveCeco((c) => ({ ...c, modules: clonedModules }));
    onNotify("info", `M\u00f3dulos y sub-activadores de Le Chique clonados en ${activeCeco.name}.`);
  }

  function handleApplyEssentialPreset() {
    if (!activeCeco) return;
    const base = buildAllEnabledModules(false);
    base.comandas.enabled = true;
    for (const k of Object.keys(base.comandas.features)) base.comandas.features[k] = true;
    base.postres.enabled = true;
    for (const k of Object.keys(base.postres.features)) base.postres.features[k] = true;
    base.menu.enabled = true;
    for (const k of Object.keys(base.menu.features)) base.menu.features[k] = true;
    updateActiveCeco((c) => ({ ...c, modules: base }));
    onNotify("info", `Perfil Esencial (Pase + Postres + Men\u00fa) aplicado a ${activeCeco.name}.`);
  }

  async function handleUploadCecoLogo(file: File | null) {
    if (!file || !activeCeco) return;
    setUploadingLogo(true);
    try {
      const rawExt = file.name.split(".").pop()?.toLowerCase() || "png";
      const ext = /^[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : "png";
      const path = `cecos/${activeCeco.id}-${Date.now()}.${ext}`;

      let bucket = "brand-logos";
      let up = await supabase.storage.from(bucket).upload(path, file, { upsert: true });
      if (up.error) {
        bucket = "comandas-pdfs";
        up = await supabase.storage.from(bucket).upload(path, file, { upsert: true });
      }
      if (up.error) {
        onNotify("error", `No se pudo subir el logo del CeCo: ${up.error.message}`);
        return;
      }
      let url = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
      if (bucket === "comandas-pdfs") {
        const signed = await supabase.storage.from(bucket).createSignedUrl(path, 60 * 60 * 24 * 365);
        if (signed.data?.signedUrl) url = signed.data.signedUrl;
      }
      updateActiveCeco((c) => ({ ...c, logoUrl: url }));
      onNotify("info", `Logo cargado para ${activeCeco.name}. Pulsa Guardar Modo Dios para publicar.`);
    } finally {
      setUploadingLogo(false);
    }
  }

  async function handleSaveGodMode() {
    setSaving(true);
    try {
      const payloadToSave: GodModeCecosPayload = {
        ...draft,
        updatedAt: new Date().toISOString(),
      };
      const { error } = await safeSupabaseWrite(supabase, {
        table: "app_settings",
        operation: "upsert",
        onConflict: "key",
        payload: {
          key: GOD_MODE_SETTINGS_KEY,
          value: payloadToSave,
          updated_by: adminProfile.id,
          updated_by_name: adminProfile.nombre ?? adminProfile.email,
          updated_at: payloadToSave.updatedAt,
        },
      });
      if (error) {
        onNotify("error", error);
        return;
      }
      writeCachedGodModeConfig(payloadToSave);
      setDraft(payloadToSave);
      setDirty(false);
      await supabase.from("audit_logs").insert({
        actor_id: adminProfile.id,
        actor_email: adminProfile.email,
        actor_role: "admin",
        action: "god_mode.cecos_updated",
        entity: "app_settings",
        entity_id: GOD_MODE_SETTINGS_KEY,
        details: {
          cecos_count: payloadToSave.cecos.length,
          show_login_selector: payloadToSave.loginTheme.showCecoSelectorOnLogin,
        },
      });
      onNotify("info", "Configuraci\u00f3n Modo Dios guardada y sincronizada.");
    } finally {
      setSaving(false);
    }
  }

  const enabledTabsCount = activeCeco
    ? Object.values(activeCeco.modules).filter((m) => m.enabled).length
    : 0;

  return (
    <section className="mx-auto max-w-screen-2xl px-4 sm:px-6 space-y-5">
      {/* Barra superior plana de Modo Dios */}
      <div className="card-studio p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab("cecos")}
            className={`transition-studio h-9 rounded-lg px-3.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === "cecos"
                ? "bg-ink text-white"
                : "bg-surface-2 text-ink-2 hover:text-ink"
            }`}
          >
            <Sliders className="h-3.5 w-3.5" />
            <span>Centros de Consumo &amp; M&oacute;dulos ({draft.cecos.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("login")}
            className={`transition-studio h-9 rounded-lg px-3.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
              subTab === "login"
                ? "bg-ink text-white"
                : "bg-surface-2 text-ink-2 hover:text-ink"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Portada Login White-Label (ML)</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {dirty && (
            <span className="font-mono text-[10px] uppercase text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2.5 py-1">
              Cambios sin guardar
            </span>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveGodMode()}
            className="transition-studio h-9 rounded-lg bg-accent-bright hover:bg-[#BE123C] text-white px-4 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Guardando..." : "Guardar Modo Dios"}</span>
          </button>
        </div>
      </div>

      {subTab === "cecos" && activeCeco && (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-5 items-start">
          {/* Columna izquierda: Lista de CeCos + Alta rapida Xcaret */}
          <div className="card-studio p-4 space-y-4">
            <div className="flex items-center justify-between">
              <span className="label-mono font-bold text-ink">Restaurantes / CeCos</span>
              <span className="font-mono text-[10px] text-muted">
                {draft.cecos.filter((c) => c.active).length} activos
              </span>
            </div>

            <div className="space-y-2">
              {draft.cecos.map((ceco) => {
                const isSelected = ceco.id === activeCeco.id;
                const isDefault = draft.loginTheme.defaultCecoId === ceco.id;
                return (
                  <button
                    key={ceco.id}
                    type="button"
                    onClick={() => setSelectedCecoId(ceco.id)}
                    className={`transition-studio w-full rounded-xl border p-3 text-left flex items-center justify-between gap-2.5 cursor-pointer ${
                      isSelected
                        ? "border-ink bg-ink text-white"
                        : "border-line bg-surface-2/60 text-ink hover:bg-white"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: ceco.active ? ceco.accentColor : "#A1A1AA" }}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{ceco.name}</p>
                        <p
                          className={`font-mono text-[10px] truncate ${
                            isSelected ? "text-white/70" : "text-muted"
                          }`}
                        >
                          {ceco.property} &middot; {ceco.code}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {isDefault && (
                        <span
                          className={`rounded-full px-2 py-0.5 font-mono text-[9px] uppercase ${
                            isSelected
                              ? "bg-white/20 text-white"
                              : "bg-white border border-line text-ink-2"
                          }`}
                        >
                          Base
                        </span>
                      )}
                      {!ceco.active && (
                        <span className="rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 font-mono text-[9px] uppercase">
                          Pausa
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Plantillas 1 clic complejo Xcaret */}
            <div className="border-t border-line pt-3 space-y-2">
              <p className="label-mono text-muted">Alta r&aacute;pida Complejo Xcaret</p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_XCARET_PRESETS.map((preset) => {
                  const exists = draft.cecos.some((c) => c.id === preset.id);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => addPresetCeco(preset)}
                      className={`h-8 rounded-lg border px-2.5 font-mono text-[10px] font-semibold uppercase inline-flex items-center gap-1 cursor-pointer ${
                        exists
                          ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                          : "border-line bg-white text-ink hover:border-ink"
                      }`}
                    >
                      {exists ? <Check className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                      <span>{preset.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Crear CeCo personalizado */}
            <div className="border-t border-line pt-3 space-y-2">
              <p className="label-mono text-muted">Crear otro CeCo</p>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nombre (ej. Chino Poblano)"
                className="h-9 w-full rounded-lg border border-line bg-white px-3 text-xs text-ink focus:border-ink focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={newProperty}
                  onChange={(e) => setNewProperty(e.target.value)}
                  placeholder="Propiedad / Hotel"
                  className="h-9 w-full rounded-lg border border-line bg-white px-2.5 text-xs text-ink focus:border-ink focus:outline-none"
                />
                <input
                  type="text"
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value)}
                  placeholder="C\u00f3digo CeCo"
                  className="h-9 w-full rounded-lg border border-line bg-white px-2.5 font-mono text-xs text-ink focus:border-ink focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={handleAddCustomCeco}
                className="h-9 w-full rounded-lg border border-ink bg-white text-ink hover:bg-ink hover:text-white transition-studio text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Agregar CeCo</span>
              </button>
            </div>
          </div>

          {/* Columna derecha: Ficha del CeCo + Arbol de Pestanas y Sub-activadores */}
          <div className="space-y-4">
            <div className="card-studio p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-4">
                <div className="flex items-center gap-3.5">
                  <div className="h-14 w-20 rounded-xl border border-line bg-[#141416] p-2 flex items-center justify-center overflow-hidden shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={activeCeco.logoUrl || "/logos/ML.png"}
                      alt={activeCeco.name}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-ink">{activeCeco.name}</h2>
                      <span className="rounded-full border border-line bg-surface-2 px-2.5 py-0.5 font-mono text-[10px] text-ink-2">
                        {enabledTabsCount}/{CECO_MODULE_CATALOG.length} m&oacute;dulos activos
                      </span>
                    </div>
                    <p className="text-xs text-muted mt-0.5">
                      {activeCeco.property} &middot; {activeCeco.code}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <label className="h-9 rounded-lg border border-line bg-white hover:bg-surface-2 px-3 text-xs font-medium text-ink inline-flex items-center gap-1.5 cursor-pointer">
                    <ImagePlus className="h-3.5 w-3.5" />
                    <span>{uploadingLogo ? "Subiendo..." : "Logo del CeCo"}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingLogo}
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        e.target.value = "";
                        void handleUploadCecoLogo(f);
                      }}
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => {
                      writeSelectedCecoId(activeCeco.id);
                      onNotify("info", `Vista operativa enfocada en ${activeCeco.name}.`);
                    }}
                    className="h-9 rounded-lg border border-line bg-white hover:bg-surface-2 px-3 text-xs font-medium text-ink inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Building2 className="h-3.5 w-3.5" />
                    <span>Probar este CeCo</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      updateActiveCeco((c) => ({ ...c, active: !c.active }))
                    }
                    className={`h-9 rounded-lg px-3 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                      activeCeco.active
                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        : "bg-amber-50 text-amber-900 border border-amber-200"
                    }`}
                  >
                    <Power className="h-3.5 w-3.5" />
                    <span>{activeCeco.active ? "CeCo Activo" : "En Pausa"}</span>
                  </button>

                  {activeCeco.id !== "le-chique" && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCeco(activeCeco.id)}
                      className="h-9 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-rose-800 hover:bg-rose-100 cursor-pointer"
                      title="Eliminar CeCo"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Metadatos rapidos del CeCo */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="space-y-1">
                  <label className="block label-mono">Nombre comercial</label>
                  <input
                    type="text"
                    value={activeCeco.name}
                    onChange={(e) => updateActiveCeco((c) => ({ ...c, name: e.target.value }))}
                    className="h-9 w-full rounded-lg border border-line bg-surface-2/60 px-3 text-xs text-ink focus:bg-white focus:border-ink focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block label-mono">Propiedad / Complejo</label>
                  <input
                    type="text"
                    value={activeCeco.property}
                    onChange={(e) => updateActiveCeco((c) => ({ ...c, property: e.target.value }))}
                    className="h-9 w-full rounded-lg border border-line bg-surface-2/60 px-3 text-xs text-ink focus:bg-white focus:border-ink focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block label-mono">Titular en Login</label>
                  <input
                    type="text"
                    value={activeCeco.loginHeadline}
                    onChange={(e) =>
                      updateActiveCeco((c) => ({ ...c, loginHeadline: e.target.value }))
                    }
                    className="h-9 w-full rounded-lg border border-line bg-surface-2/60 px-3 text-xs text-ink focus:bg-white focus:border-ink focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block label-mono">Color Acento</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={activeCeco.accentColor}
                      onChange={(e) =>
                        updateActiveCeco((c) => ({ ...c, accentColor: e.target.value }))
                      }
                      className="h-9 w-11 rounded-lg border border-line bg-white p-1 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={activeCeco.accentColor}
                      onChange={(e) =>
                        updateActiveCeco((c) => ({ ...c, accentColor: e.target.value }))
                      }
                      className="h-9 flex-1 rounded-lg border border-line bg-surface-2/60 px-2.5 font-mono text-xs text-ink"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Arbol de Pestanas y Sub-activadores */}
            <div className="card-studio p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-ink" />
                  <div>
                    <h3 className="text-sm font-bold text-ink">
                      &Aacute;rbol de Pesta&ntilde;as y Sub-activadores &middot; {activeCeco.name}
                    </h3>
                    <p className="text-xs text-muted">
                      Prende o apaga pesta&ntilde;as completas o servicios espec&iacute;ficos dentro de cada m&oacute;dulo.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeCeco.id !== "le-chique" && (
                    <button
                      type="button"
                      onClick={handleCloneFromLeChique}
                      className="h-8 rounded-lg border border-line bg-white hover:bg-surface-2 px-2.5 font-mono text-[10px] font-semibold uppercase text-ink inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      <span>Clonar Le Chique</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleApplyEssentialPreset}
                    className="h-8 rounded-lg border border-line bg-white hover:bg-surface-2 px-2.5 font-mono text-[10px] font-semibold uppercase text-ink cursor-pointer"
                  >
                    Perfil Esencial
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveCeco((c) => ({ ...c, modules: buildAllEnabledModules(true) }))
                    }
                    className="h-8 rounded-lg border border-line bg-white hover:bg-surface-2 px-2.5 font-mono text-[10px] font-semibold uppercase text-ink cursor-pointer"
                  >
                    Prender Todo
                  </button>
                </div>
              </div>

              <div className="space-y-2.5">
                {CECO_MODULE_CATALOG.map((mod) => {
                  const modState = activeCeco.modules[mod.id];
                  const isExpanded = Boolean(expandedModules[mod.id]);
                  const activeFeatCount = mod.features.filter(
                    (f) => modState?.features[f.key] !== false
                  ).length;

                  return (
                    <div
                      key={mod.id}
                      className={`rounded-xl border transition-studio ${
                        modState?.enabled
                          ? "border-line bg-white"
                          : "border-line/70 bg-surface-2/50 opacity-75"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedModules((prev) => ({
                              ...prev,
                              [mod.id]: !prev[mod.id],
                            }))
                          }
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4 text-muted shrink-0" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-muted shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-ink">
                                {mod.label}
                              </span>
                              <span className="rounded-md bg-surface-2 px-1.5 py-0.5 font-mono text-[9px] uppercase text-muted">
                                {mod.zone}
                              </span>
                            </div>
                          </div>
                        </button>

                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono text-[10px] text-muted">
                            {modState?.enabled ? `${activeFeatCount}/${mod.features.length} servicios` : "Apagado"}
                          </span>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(modState?.enabled)}
                            onClick={() =>
                              updateActiveCeco((c) => ({
                                ...c,
                                modules: {
                                  ...c.modules,
                                  [mod.id]: {
                                    ...c.modules[mod.id],
                                    enabled: !c.modules[mod.id].enabled,
                                  },
                                },
                              }))
                            }
                            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                              modState?.enabled ? "bg-ink" : "bg-zinc-300"
                            }`}
                          >
                            <span
                              className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                                modState?.enabled ? "translate-x-5" : "translate-x-0"
                              }`}
                            />
                          </button>
                        </div>
                      </div>

                      {isExpanded && modState?.enabled && (
                        <div className="border-t border-line bg-surface-2/40 px-4 py-3 grid grid-cols-1 md:grid-cols-2 gap-2">
                          {mod.features.map((feat) => {
                            const featOn = modState.features[feat.key] !== false;
                            return (
                              <label
                                key={feat.key}
                                className="flex items-start justify-between gap-2.5 rounded-lg border border-line bg-white p-2.5 cursor-pointer hover:border-ink/30"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-ink">
                                    {feat.label}
                                  </p>
                                  <p className="text-[11px] text-muted leading-snug">
                                    {feat.hint}
                                  </p>
                                </div>
                                <input
                                  type="checkbox"
                                  checked={featOn}
                                  onChange={(e) =>
                                    updateActiveCeco((c: CecoConfig) => ({
                                      ...c,
                                      modules: {
                                        ...c.modules,
                                        [mod.id as CecoModuleId]: {
                                          ...c.modules[mod.id as CecoModuleId],
                                          features: {
                                            ...c.modules[mod.id as CecoModuleId].features,
                                            [feat.key]: e.target.checked,
                                          },
                                        },
                                      },
                                    }))
                                  }
                                  className="mt-0.5 h-4 w-4 accent-[#141416] shrink-0 cursor-pointer"
                                />
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === "login" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <div className="card-studio p-5 space-y-4">
            <div>
              <h3 className="text-sm font-bold text-ink">
                Est&eacute;tica &amp; Selector Multi-CeCo en `/login`
              </h3>
              <p className="text-xs text-muted mt-0.5">
                Controla c&oacute;mo ven la portada los restaurantes del complejo antes de iniciar sesi&oacute;n.
              </p>
            </div>

            <div className="rounded-xl border border-line bg-surface-2/60 p-3.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-ink">
                  Mostrar selector de CeCos (Marca ML) en `/login`
                </p>
                <p className="text-[11px] text-muted mt-0.5">
                  Si est&aacute; apagado, `/login` entra directo al CeCo predeterminado sin mostrar selector.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={draft.loginTheme.showCecoSelectorOnLogin}
                onClick={() =>
                  updateDraft((prev) => ({
                    ...prev,
                    loginTheme: {
                      ...prev.loginTheme,
                      showCecoSelectorOnLogin: !prev.loginTheme.showCecoSelectorOnLogin,
                    },
                  }))
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                  draft.loginTheme.showCecoSelectorOnLogin ? "bg-accent-bright" : "bg-zinc-300"
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                    draft.loginTheme.showCecoSelectorOnLogin ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block label-mono">T&iacute;tulo Maestro ML</label>
                <input
                  type="text"
                  value={draft.loginTheme.masterBrandTitle}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      loginTheme: { ...prev.loginTheme, masterBrandTitle: e.target.value },
                    }))
                  }
                  className="h-9 w-full rounded-lg border border-line bg-white px-3 text-xs text-ink"
                />
              </div>

              <div className="space-y-1">
                <label className="block label-mono">Subt&iacute;tulo de bienvenida</label>
                <input
                  type="text"
                  value={draft.loginTheme.masterBrandSubtitle}
                  onChange={(e) =>
                    updateDraft((prev) => ({
                      ...prev,
                      loginTheme: { ...prev.loginTheme, masterBrandSubtitle: e.target.value },
                    }))
                  }
                  className="h-9 w-full rounded-lg border border-line bg-white px-3 text-xs text-ink"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block label-mono">CeCo predeterminado</label>
                  <select
                    value={draft.loginTheme.defaultCecoId}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        loginTheme: { ...prev.loginTheme, defaultCecoId: e.target.value },
                      }))
                    }
                    className="h-9 w-full rounded-lg border border-line bg-white px-2.5 text-xs text-ink"
                  >
                    {draft.cecos.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.property})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block label-mono">Tema de barra superior</label>
                  <select
                    value={draft.loginTheme.surfaceStyle}
                    onChange={(e) =>
                      updateDraft((prev) => ({
                        ...prev,
                        loginTheme: {
                          ...prev.loginTheme,
                          surfaceStyle:
                            e.target.value === "obsidian_dark"
                              ? "obsidian_dark"
                              : "editorial_light",
                        },
                      }))
                    }
                    className="h-9 w-full rounded-lg border border-line bg-white px-2.5 text-xs text-ink"
                  >
                    <option value="editorial_light">Editorial Claro (#F8F8F6)</option>
                    <option value="obsidian_dark">Obsidiana Oscuro (#141416)</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Vista previa en vivo del selector en Login */}
          <div className="card-studio p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="label-mono font-bold text-ink inline-flex items-center gap-1.5">
                <Eye className="h-3.5 w-3.5" />
                <span>Vista previa del encabezado en `/login`</span>
              </span>
              <span className="font-mono text-[10px] text-muted">
                {draft.loginTheme.showCecoSelectorOnLogin ? "Visible en Login" : "Oculto actualmente"}
              </span>
            </div>

            <div
              className={`rounded-2xl border p-4 space-y-3 ${
                draft.loginTheme.surfaceStyle === "obsidian_dark"
                  ? "border-zinc-800 bg-[#141416] text-white"
                  : "border-line bg-[#F8F8F6] text-ink"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-[#141416] border border-white/15 p-1.5 flex items-center justify-center shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/logos/ML.png"
                    alt="ML"
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div>
                  <p className="text-xs font-bold tracking-tight">
                    {draft.loginTheme.masterBrandTitle}
                  </p>
                  <p
                    className={`text-[11px] ${
                      draft.loginTheme.surfaceStyle === "obsidian_dark"
                        ? "text-white/65"
                        : "text-muted"
                    }`}
                  >
                    {draft.loginTheme.masterBrandSubtitle}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {draft.cecos
                  .filter((c) => c.active)
                  .map((c) => {
                    const active = c.id === activeCeco?.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelectedCecoId(c.id)}
                        style={active ? { borderColor: c.accentColor } : undefined}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                          active
                            ? "bg-white text-[#141416] shadow-xs border-2"
                            : draft.loginTheme.surfaceStyle === "obsidian_dark"
                              ? "border-white/15 bg-white/5 text-white/80"
                              : "border-line bg-white/70 text-ink-2"
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}