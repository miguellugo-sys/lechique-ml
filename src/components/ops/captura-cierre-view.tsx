"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileUp,
  Loader2,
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
  const [privadoExtra, setPrivadoExtra] = useState(0);
  const [totalGeneralOverride, setTotalGeneralOverride] = useState<number | null>(
    null
  );
  const [pdfBanner, setPdfBanner] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const skipNextLoadForDateRef = useRef<string | null>(null);

  useEffect(() => {
    if (skipNextLoadForDateRef.current === closure.fecha) {
      skipNextLoadForDateRef.current = null;
      return;
    }
    let active = true;
    setTotalGeneralOverride(null);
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
    const ventaTotal =
      totalGeneralOverride !== null
        ? totalGeneralOverride
        : alimentosNeto + bebidasNeto + privadoExtra;
    const pax = Number(closure.comensales_pax) || 0;
    const ticketPromedio = pax > 0 ? ventaTotal / pax : 0;
    return { alimentosNeto, bebidasNeto, ventaTotal, ticketPromedio };
  }, [closure, privadoExtra, totalGeneralOverride]);

  async function handlePdfAutocomplete(file: File | null) {
    if (!file) return;
    setUploadingPdf(true);
    setPdfError(null);
    setPdfBanner(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("fileName", file.name);
      const res = await fetch("/api/ai/parse-daily-closure", {
        method: "POST",
        body: formData,
      });
      const json = (await res.json()) as {
        error?: string;
        service_date?: string;
        alimentos?: number;
        bebidas?: number;
        total_general?: number;
        pax_totales?: number;
        cancelaciones?: number;
        privado?: number;
        notas?: string;
      };

      if (!res.ok) {
        const errMsg = json.error ?? "No se pudo leer el PDF de cierre.";
        setPdfError(errMsg);
        onNotify("error", errMsg);
        return;
      }

      const targetDate =
        json.service_date && /^\d{4}-\d{2}-\d{2}$/.test(json.service_date)
          ? json.service_date
          : closure.fecha;

      if (targetDate !== closure.fecha) {
        skipNextLoadForDateRef.current = targetDate;
      }

      const alimentos = Number(json.alimentos ?? 0);
      const bebidas = Number(json.bebidas ?? 0);
      const totalGeneral = Number(json.total_general ?? 0);
      const paxTotales = Number(json.pax_totales ?? 0);
      const cancelaciones = Number(json.cancelaciones ?? 0);
      const privado = Number(json.privado ?? 0);

      setPrivadoExtra(privado);
      setTotalGeneralOverride(
        totalGeneral > 0 ? totalGeneral : alimentos + bebidas + privado
      );

      setClosure((prev) => ({
        ...prev,
        fecha: targetDate,
        comensales_pax: paxTotales || prev.comensales_pax,
        venta_alimentos: alimentos,
        venta_bebidas: bebidas,
        no_shows: cancelaciones,
        bitacora: [
          json.notas ? json.notas : "",
          privado > 0 ? `Privado: $${privado.toLocaleString("es-MX")}` : "",
        ]
          .filter(Boolean)
          .join(" · ") || prev.bitacora,
      }));

      const okMsg = `Cierre cargado desde "${file.name}" para ${targetDate} (PAX: ${paxTotales}, Alimentos: $${alimentos.toLocaleString(
        "es-MX"
      )}, Bebidas: $${bebidas.toLocaleString(
        "es-MX"
      )}, Total: $${(totalGeneral || alimentos + bebidas).toLocaleString("es-MX")}).`;
      setPdfBanner(okMsg);
      onNotify("info", okMsg);
    } catch (err) {
      const errMsg =
        err instanceof Error
          ? err.message
          : "Error inesperado al analizar el PDF de cierre.";
      setPdfError(errMsg);
      onNotify("error", errMsg);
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
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E7E5DE] pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-wider">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>OpenTable listo: {comandas.length} mesas</span>
          </span>

          <label className="rounded-full border border-[#E7E5DE] bg-[#18181B] text-white px-4 py-1.5 font-mono text-xs font-semibold uppercase tracking-wide hover:bg-[#27272A] transition-all inline-flex items-center gap-2 cursor-pointer">
            {uploadingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileUp className="h-3.5 w-3.5" />
            )}
            <span>
              {uploadingPdf
                ? "Analizando cierre..."
                : "Subir PDF Hostess/Caja (Autocompletar)"}
            </span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              disabled={uploadingPdf}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                e.target.value = "";
                void handlePdfAutocomplete(file);
              }}
            />
          </label>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSaveClosure()}
          className="rounded-full bg-[#18181B] text-white font-semibold px-5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#27272A] disabled:opacity-50 transition-all shadow-lg shadow-sm flex items-center gap-1.5 cursor-pointer"
        >
          <Save className="h-3.5 w-3.5" />
          <span>{saving ? "Guardando..." : "Guardar Cierre Diario"}</span>
        </button>
      </div>

      {/* Banner de confirmación / error del PDF */}
      {pdfBanner && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
          <span>{pdfBanner}</span>
          <button
            type="button"
            onClick={() => setPdfBanner(null)}
            className="text-emerald-700 hover:text-emerald-950 font-semibold cursor-pointer"
          >
            Ocultar
          </button>
        </div>
      )}

      {pdfError && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900 flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{pdfError}</span>
        </div>
      )}

      {/* Tarjetas KPI en vivo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Alimentos Neto
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B]">
            ${kpis.alimentosNeto.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Bebidas Neto
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B]">
            ${kpis.bebidasNeto.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E7E5DE] bg-gradient-to-br from-[#FAF9F5] to-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#18181B]">
            Venta Total
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B]">
            ${kpis.ventaTotal.toLocaleString("es-MX")}
          </p>
        </div>
        <div className="rounded-2xl border border-[#E7E5DE] bg-white p-4 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
          <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Ticket Promedio
          </p>
          <p className="font-mono text-xl font-semibold tabular-nums mt-1.5 text-[#18181B]">
            ${kpis.ticketPromedio.toFixed(2)}
          </p>
        </div>
      </div>

      {/* Campos numéricos con controles - / + */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 rounded-2xl border border-[#E7E5DE] bg-white p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Fecha del Cierre
          </label>
          <input
            type="date"
            value={closure.fecha}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, fecha: e.target.value }))
            }
            className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
          />
        </div>

        {(
          [
            { key: "comensales_pax", label: "PAX Totales", step: 1 },
            { key: "venta_alimentos", label: "Alimentos ($)", step: 500 },
            { key: "venta_bebidas", label: "Bebidas ($)", step: 500 },
            { key: "no_shows", label: "Cancelaciones / No Shows", step: 1 },
            { key: "ocupacion_pct", label: "Ocupación (%)", step: 5 },
            { key: "cocineros_a", label: "Cocineros A", step: 1 },
            { key: "cocineros_b", label: "Cocineros B", step: 1 },
            { key: "cocineros_c", label: "Cocineros C", step: 1 },
          ] as const
        ).map((field) => (
          <div key={field.key} className="space-y-1.5">
            <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
              {field.label}
            </label>
            <div className="flex items-center rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] overflow-hidden">
              <button
                type="button"
                onClick={() => stepNumber(field.key, -field.step)}
                className="px-3 py-2 border-r border-[#E7E5DE] text-[#52525B] hover:bg-[#EFECE4] transition-colors cursor-pointer"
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
                className="w-full bg-transparent px-2.5 py-1.5 text-xs font-mono text-center text-[#18181B] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => stepNumber(field.key, field.step)}
                className="px-3 py-2 border-l border-[#E7E5DE] text-[#52525B] hover:bg-[#EFECE4] transition-colors cursor-pointer"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>
        ))}

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Privado ($)
          </label>
          <input
            type="number"
            min={0}
            step={500}
            value={privadoExtra}
            onChange={(e) => {
              setPrivadoExtra(Math.max(0, Number(e.target.value) || 0));
              setTotalGeneralOverride(null);
            }}
            className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Total General ($)
          </label>
          <input
            type="number"
            min={0}
            value={kpis.ventaTotal}
            onChange={(e) =>
              setTotalGeneralOverride(Math.max(0, Number(e.target.value) || 0))
            }
            className="w-full rounded-xl border border-[#E7E5DE] bg-white text-[#18181B] px-3 py-2 text-xs font-mono font-bold focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Chef en Turno
          </label>
          <input
            type="text"
            value={closure.chef_turno}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, chef_turno: e.target.value }))
            }
            placeholder="Nombre del Chef"
            className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
          />
        </div>

        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Gerente en Turno
          </label>
          <input
            type="text"
            value={closure.gerente_turno}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, gerente_turno: e.target.value }))
            }
            placeholder="Nombre del Gerente"
            className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
          />
        </div>
      </div>

      {/* Bitácora + Evidencia Fotográfica */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 rounded-2xl border border-[#E7E5DE] bg-white p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] space-y-2">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Bitácora de Turno
          </label>
          <textarea
            rows={4}
            value={closure.bitacora}
            onChange={(e) =>
              setClosure((prev) => ({ ...prev, bitacora: e.target.value }))
            }
            placeholder="Incidencias, VIPs, comentarios de cocina o sala..."
            className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] placeholder:text-[#A1A1AA] p-3 text-xs focus:outline-none focus:ring-2 focus:ring-[#18181B]/15"
          />
        </div>

        <div className="lg:col-span-4 rounded-2xl border border-[#E7E5DE] bg-white p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] flex flex-col justify-between gap-3">
          <div className="space-y-1.5">
            <p className="font-mono text-[10px] uppercase tracking-wider font-semibold text-[#18181B]">
              Evidencia Fotográfica
            </p>
            <p className="text-xs text-[#71717A]">
              Se guarda en el bucket <code className="font-mono text-[#18181B]">comandas-pdfs</code>.
            </p>
            {closure.evidencia_url && (
              <p className="font-mono text-[10px] text-emerald-300 truncate pt-1">
                ✓ {closure.evidencia_url}
              </p>
            )}
          </div>

          <label className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#18181B] transition-colors flex items-center justify-center gap-2 cursor-pointer">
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
