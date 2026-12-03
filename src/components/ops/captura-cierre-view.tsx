"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Camera,
  CheckCircle2,
  FileUp,
  Minus,
  Plus,
  Save,
} from "lucide-react";
import { getSupabaseClient } from "@/lib/supabase";
import type { DailyClosure, ShiftComanda, UserProfile } from "@/types/ops";

interface CapturaCierreViewProps {
  profile: UserProfile;
  initialDate: string;
  comandas: ShiftComanda[];
  onNotify: (type: "info" | "error", message: string) => void;
  onAudit: (
    action: string,
    entityId: string | null,
    details: Record<string, unknown>
  ) => Promise<void>;
}

function emptyClosure(fecha: string): DailyClosure {
  return {
    fecha,
    comensales_pax: 0,
    venta_alimentos: 0,
    venta_bebidas: 0,
    no_shows: 0,
    ocupacion_pct: 0,
    cocineros_a: 0,
    cocineros_b: 0,
    cocineros_c: 0,
    chef_turno: "",
    gerente_turno: "",
    bitacora: "",
    evidencia_url: null,
  };
}

export function CapturaCierreView({
  profile,
  initialDate,
  comandas,
  onNotify,
  onAudit,
}: CapturaCierreViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [closure, setClosure] = useState<DailyClosure>(() =>
    emptyClosure(initialDate)
  );
  const [saving, setSaving] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  useEffect(() => {
    let active = true;
    async function run() {
      const { data } = await supabase
        .from("daily_closures")
        .select("*")
        .eq("fecha", closure.fecha)
        .maybeSingle();

      if (!active) return;
      if (data) {
        setClosure(data as DailyClosure);
      } else {
        setClosure(emptyClosure(closure.fecha));
      }
    }
    void run();
    return () => {
      active = false;
    };
  }, [closure.fecha, supabase]);

  const kpis = useMemo(() => {
    const alimentosNeto = Number(closure.venta_alimentos) || 0;
    const bebidasNeto = Number(closure.venta_bebidas) || 0;
    const ventaTotal = alimentosNeto + bebidasNeto;
    const pax = Number(closure.comensales_pax) || 0;
    const ticketPromedio = pax > 0 ? ventaTotal / pax : 0;
    return { alimentosNeto, bebidasNeto, ventaTotal, ticketPromedio };
  }, [closure]);

  async function handlePdfAutocomplete(file: File | null) {
    if (!file) return;
    setUploadingPdf(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/parse-pdf", {
        method: "POST",
        body: formData,
      });
      const json = (await res.json()) as {
        error?: string;
        rawTextPreview?: string;
        suggested?: { pax?: number };
      };

      if (!res.ok) {
        onNotify("error", json.error ?? "No se pudo leer el PDF de cierre.");
        return;
      }

      const text = json.rawTextPreview ?? "";
      const paxMatch = text.match(/(\d{1,3})\s*(?:pax|comensales|guests)/i);
      const foodsMatch = text.match(/alimentos?\s*[:$]?\s*([\d,]+(?:\.\d+)?)/i);
      const drinksMatch = text.match(/bebidas?\s*[:$]?\s*([\d,]+(?:\.\d+)?)/i);

      setClosure((prev) => ({
        ...prev,
        comensales_pax: paxMatch
          ? Number(paxMatch[1])
          : json.suggested?.pax ?? prev.comensales_pax,
        venta_alimentos: foodsMatch
          ? Number(foodsMatch[1].replaceAll(",", ""))
          : prev.venta_alimentos,
        venta_bebidas: drinksMatch
          ? Number(drinksMatch[1].replaceAll(",", ""))
          : prev.venta_bebidas,
      }));
      onNotify(
        "info",
        "PDF de Hostess/Caja leído; revisa y confirma los valores."
      );
    } finally {
      setUploadingPdf(false);
    }
  }

  async function handleUploadEvidencia(file: File | null) {
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `evidencia/${closure.fecha}/${Date.now()}_${safeName}`;
      const { error } = await supabase.storage
        .from("comandas-pdfs")
        .upload(path, file, { upsert: false });

      if (error) {
        onNotify("error", error.message);
        return;
      }

      setClosure((prev) => ({ ...prev, evidencia_url: path }));
      onNotify("info", `Evidencia fotográfica subida (${file.name}).`);
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function handleSaveClosure() {
    setSaving(true);
    try {
      const payload = {
        ...closure,
        created_by: profile.id,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase
        .from("daily_closures")
        .upsert(payload, { onConflict: "fecha" });

      if (error) {
        onNotify("error", error.message);
        return;
      }

      await onAudit("daily_closure.saved", null, {
        fecha: closure.fecha,
        comensales_pax: closure.comensales_pax,
        venta_total: kpis.ventaTotal,
      });
      onNotify("info", `Cierre diario (${closure.fecha}) guardado en nube.`);
    } finally {
      setSaving(false);
    }
  }

  function stepNumber(
    field:
      | "comensales_pax"
      | "venta_alimentos"
      | "venta_bebidas"
      | "no_shows"
      | "ocupacion_pct"
      | "cocineros_a"
      | "cocineros_b"
      | "cocineros_c",
    delta: number
  ) {
    setClosure((prev) => ({
      ...prev,
      [field]: Math.max(0, (Number(prev[field]) || 0) + delta),
    }));
  }

  return (
    <div className="space-y-6">
      {/* Banner superior + subida PDF */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/15 text-emerald-300 px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>OpenTable listo: {comandas.length} mesas</span>
          </span>

          <label className="rounded-full border border-white/[0.1] bg-white/[0.04] text-[#CBD5E1] px-4 py-1.5 font-mono text-[11px] uppercase tracking-wider hover:bg-white/[0.08] hover:text-[#F4F1EA] transition-all inline-flex items-center gap-2 cursor-pointer">
            <FileUp className="h-3.5 w-3.5" />
            <span>
              {uploadingPdf
                ? "Leyendo PDF..."
                : "Subir PDF Hostess/Caja (Autocompletar)"}
            </span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) =>
                void handlePdfAutocomplete(e.target.files?.[0] ?? null)
              }
            />
          </label>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveClosure()}
          className="rounded-full bg-[#D4AF37] text-[#111317] font-semibold px-5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#E5C76B] disabled:opacity-50 transition-all shadow-lg shadow-[#D4AF37]/15 flex items-center gap-1.5 cursor-pointer"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? "Guardando..." : "Guardar Cierre Diario"}</span>
        </button>
      </div>

      {/* Tarjetas KPI en vivo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-white/[0.08] bg-[#191D26] p-4 shadow-xl shadow-black/25">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
            Alimentos Neto
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#F4F1EA]">
            ${kpis.alimentosNeto.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#191D26] p-4 shadow-xl shadow-black/25">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
            Bebidas Neto
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#F4F1EA]">
            ${kpis.bebidasNeto.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="rounded-2xl border border-[#D4AF37]/30 bg-gradient-to-br from-[#202531] to-[#191D26] p-4 shadow-xl shadow-black/25">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#E5C76B]">
            Venta Total
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#E5C76B]">
            ${kpis.ventaTotal.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#191D26] p-4 shadow-xl shadow-black/25">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
            Ticket Promedio
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#F4F1EA]">
            ${kpis.ticketPromedio.toFixed(2)}
          </p>
        </div>
      </div>

      {/* Campos numéricos con controles - / + */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 rounded-2xl border border-white/[0.08] bg-[#191D26] p-5 shadow-xl shadow-black/25">
        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
            Fecha del Cierre
          </label>
          <input
            type="date"
            value={closure.fecha}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, fecha: e.target.value }))
            }
            className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
          />
        </div>

        {(
          [
            { key: "comensales_pax", label: "Comensales (PAX)", step: 1 },
            { key: "venta_alimentos", label: "Venta Alimentos ($)", step: 500 },
            { key: "venta_bebidas", label: "Venta Bebidas ($)", step: 500 },
            { key: "no_shows", label: "No Shows", step: 1 },
            { key: "ocupacion_pct", label: "Ocupación (%)", step: 5 },
            { key: "cocineros_a", label: "Cocineros A", step: 1 },
            { key: "cocineros_b", label: "Cocineros B", step: 1 },
            { key: "cocineros_c", label: "Cocineros C", step: 1 },
          ] as const
        ).map((field) => (
          <div key={field.key} className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
              {field.label}
            </label>
            <div className="flex items-center rounded-xl border border-white/[0.08] bg-[#12151C] overflow-hidden">
              <button
                type="button"
                onClick={() => stepNumber(field.key, -field.step)}
                className="px-3 py-2 border-r border-white/[0.06] text-[#CBD5E1] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <Minus className="h-3 w-3" />
              </button>
              <input
                type="number"
                min={0}
                value={closure[field.key]}
                onChange={(e) =>
                  setClosure((prev) => ({
                    ...prev,
                    [field.key]: Number(e.target.value) || 0,
                  }))
                }
                className="w-full bg-transparent px-2.5 py-1.5 text-xs font-mono text-center text-[#F4F1EA] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => stepNumber(field.key, field.step)}
                className="px-3 py-2 border-l border-white/[0.06] text-[#CBD5E1] hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
            Chef en Turno
          </label>
          <input
            type="text"
            value={closure.chef_turno}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, chef_turno: e.target.value }))
            }
            placeholder="Nombre del Chef"
            className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
            Gerente en Turno
          </label>
          <input
            type="text"
            value={closure.gerente_turno}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, gerente_turno: e.target.value }))
            }
            placeholder="Nombre del Gerente"
            className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
          />
        </div>
      </div>

      {/* Bitácora + Evidencia Fotográfica */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 rounded-2xl border border-white/[0.08] bg-[#191D26] p-5 shadow-xl shadow-black/25 space-y-2">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#9CA3AF]">
            Bitácora de Turno
          </label>
          <textarea
            rows={4}
            value={closure.bitacora}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, bitacora: e.target.value }))
            }
            placeholder="Incidencias, VIPs, comentarios de cocina o sala..."
            className="w-full rounded-xl border border-white/[0.08] bg-[#12151C] text-[#F4F1EA] placeholder:text-[#64748B] p-3 text-xs focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
          />
        </div>

        <div className="lg:col-span-4 rounded-2xl border border-white/[0.08] bg-[#191D26] p-5 shadow-xl shadow-black/25 flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <p className="font-mono text-[10px] uppercase tracking-wider font-semibold text-[#F4F1EA]">
              Evidencia Fotográfica
            </p>
            <p className="text-xs text-[#9CA3AF]">
              Se guarda en el bucket <code className="font-mono text-[#E5C76B]">comandas-pdfs</code>.
            </p>
            {closure.evidencia_url && (
              <p className="font-mono text-[10px] text-emerald-300 truncate pt-1">
                ✓ {closure.evidencia_url}
              </p>
            )}
          </div>

          <label className="rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10 text-[#E5C76B] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#D4AF37]/20 transition-colors flex items-center justify-center gap-2 cursor-pointer">
            <Camera className="h-3.5 w-3.5" />
            <span>
              {uploadingPhoto ? "Subiendo..." : "Subir Evidencia Fotográfica"}
            </span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) =>
                void handleUploadEvidencia(e.target.files?.[0] ?? null)
              }
            />
          </label>
        </div>
      </div>
    </div>
  );
}
