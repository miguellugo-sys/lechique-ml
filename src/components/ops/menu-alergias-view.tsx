"use client";

import { useMemo, useState } from "react";
import { Download, Plus, Save, Trash2 } from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import type { AllergyTemplate, MenuItem } from "@/types/ops";

interface MenuAlergiasViewProps {
  menuItems: MenuItem[];
  allergyTemplates: AllergyTemplate[];
  onReloadMenuAndAllergies: () => Promise<void>;
  onNotify: (type: "info" | "error", message: string) => void;
  onAudit: (
    action: string,
    entityId: string | null,
    details: Record<string, unknown>
  ) => Promise<void>;
}

export function MenuAlergiasView({
  menuItems,
  allergyTemplates,
  onReloadMenuAndAllergies,
  onNotify,
  onAudit,
}: MenuAlergiasViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [tab, setTab] = useState<"menu" | "alergias">("menu");
  const [draftMenu, setDraftMenu] = useState<MenuItem[]>(() =>
    [...menuItems].sort((a, b) => a.orden - b.orden)
  );
  const [draftAllergies, setDraftAllergies] =
    useState<AllergyTemplate[]>(allergyTemplates);
  const [saving, setSaving] = useState(false);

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
        descripcion: "",
        activo: true,
      },
    ]);
  }

  function addAllergyTemplate() {
    setDraftAllergies((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        keyword: "",
        alergia_limpia: "",
        sustitucion_sugerida: "",
        activo: true,
      },
    ]);
  }

  async function handleSaveMenu() {
    setSaving(true);
    try {
      const sorted = [...draftMenu].sort((a, b) => a.orden - b.orden);
      setDraftMenu(sorted);

      const { error } = await supabase.from("menu_items").upsert(
        sorted.map((item) => ({
          id: item.id,
          orden: Number(item.orden) || 1,
          seccion: item.seccion.trim() || "Degustación",
          platillo: item.platillo.trim() || "Tiempo sin nombre",
          descripcion: item.descripcion ?? null,
          activo: item.activo,
        }))
      );

      if (error) {
        onNotify("error", error.message);
        return;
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
      const { error } = await supabase.from("allergy_templates").upsert(
        draftAllergies.map((t) => ({
          id: t.id,
          keyword: t.keyword.trim(),
          alergia_limpia: t.alergia_limpia.trim(),
          sustitucion_sugerida: t.sustitucion_sugerida.trim(),
          activo: t.activo,
        }))
      );

      if (error) {
        onNotify("error", error.message);
        return;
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
    const payload = {
      exported_at: new Date().toISOString(),
      menu_items: [...draftMenu].sort((a, b) => a.orden - b.orden),
      allergy_templates: draftAllergies,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lechique-menu-alergias-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 pb-4">
        <div className="grid grid-cols-2 border border-black">
          <button
            type="button"
            onClick={() => setTab("menu")}
            className={`px-4 py-2 font-mono text-[11px] uppercase tracking-wider cursor-pointer ${
              tab === "menu"
                ? "bg-black text-white"
                : "bg-white text-black hover:bg-neutral-100"
            }`}
          >
            Menú de Comandas
          </button>
          <button
            type="button"
            onClick={() => setTab("alergias")}
            className={`px-4 py-2 font-mono text-[11px] uppercase tracking-wider border-l border-black cursor-pointer ${
              tab === "alergias"
                ? "bg-black text-white"
                : "bg-white text-black hover:bg-neutral-100"
            }`}
          >
            Plantillas de Alergias
          </button>
        </div>

        <button
          type="button"
          onClick={handleDownloadJson}
          className="border border-black bg-white px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-100 flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Descargar Respaldo (JSON)</span>
        </button>
      </div>

      {tab === "menu" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-neutral-600">
              Usa decimales en <strong>Orden</strong> (ej.{" "}
              <code className="font-mono">3.5</code>) para intercalar tiempos sin
              renumerar todo el menú.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addMenuItem}
                className="border border-black bg-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-100 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nuevo Tiempo</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveMenu()}
                className="bg-black text-white px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {saving ? "Guardando..." : "Aplicar Orden / Guardar Menú"}
                </span>
              </button>
            </div>
          </div>

          <div className="border border-neutral-300 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  <th className="py-2 px-3 w-24">Orden</th>
                  <th className="py-2 px-3 w-44">Sección</th>
                  <th className="py-2 px-3">Platillo</th>
                  <th className="py-2 px-3 w-20 text-center">Activo</th>
                  <th className="py-2 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {draftMenu.map((item) => (
                  <tr key={item.id}>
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
                        className="w-20 border border-neutral-300 px-2 py-1 font-mono text-xs"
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
                        className="w-full border border-neutral-300 px-2 py-1 text-xs"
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
                        className="w-full border border-neutral-300 px-2 py-1 text-xs"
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
                        className="accent-black h-4 w-4"
                      />
                    </td>
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteMenuItem(item.id)}
                        className="p-1 text-neutral-500 hover:text-black cursor-pointer"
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
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-neutral-600">
              Define palabras clave para detectar y limpiar alergias
              automáticamente en Comandas del Día.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addAllergyTemplate}
                className="border border-black bg-white px-3 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-100 flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Nueva Plantilla</span>
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveAllergies()}
                className="bg-black text-white px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Guardando..." : "Guardar Plantillas"}</span>
              </button>
            </div>
          </div>

          <div className="border border-neutral-300 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  <th className="py-2 px-3">Palabra clave (nota)</th>
                  <th className="py-2 px-3">Alergia limpia</th>
                  <th className="py-2 px-3">Sustitución sugerida</th>
                  <th className="py-2 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200">
                {draftAllergies.map((t) => (
                  <tr key={t.id}>
                    <td className="p-2">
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
                        placeholder="marisco, gluten, nuez..."
                        className="w-full border border-neutral-300 px-2 py-1 text-xs font-mono"
                      />
                    </td>
                    <td className="p-2">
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
                        placeholder="Sin Mariscos"
                        className="w-full border border-neutral-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="p-2">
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
                        placeholder="Cambiar por proteína vegetal / res"
                        className="w-full border border-neutral-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="p-2 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteAllergy(t.id)}
                        className="p-1 text-neutral-500 hover:text-black cursor-pointer"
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
      )}
    </div>
  );
}
