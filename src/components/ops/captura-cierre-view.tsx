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
  Printer,
  Save,
  X,
} from "lucide-react";
import { sanitizeAllergyList, sanitizeAllergyText } from "@/lib/allergyResolver";
import { getSupabaseClient } from "@/lib/supabase";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import type { DailyClosure, ShiftComanda, UserProfile } from "@/types/ops";

function formatDmy(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  if (!y || !m || !d) return isoDate;
  return `${d.padStart(2, "0")}/${m.padStart(2, "0")}/${y}`;
}

function formatMoney(amount: number): string {
  return `$${(Number(amount) || 0).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function parseTimeToMinutes(hora?: string | null): number {
  if (!hora) return 9999;
  const norm = hora.toLowerCase().trim();
  const match = norm.match(/(\d{1,2}):(\d{2})/);
  if (!match) return 9999;
  let hh = Number(match[1]);
  const mm = Number(match[2]);
  if (norm.includes("p.m") || norm.includes("pm")) {
    if (hh < 12) hh += 12;
  } else if (norm.includes("a.m") || norm.includes("am")) {
    if (hh === 12) hh = 0;
  }
  return hh * 60 + mm;
}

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

function parseEvidencePhotos(
  evidencePhotos?: string[] | null,
  evidenciaUrl?: string | null,
  fotosEvidencia?: string[] | null
): string[] {
  if (Array.isArray(evidencePhotos) && evidencePhotos.length > 0) {
    return evidencePhotos.filter(
      (p) => typeof p === "string" && p.trim().length > 0
    );
  }
  if (Array.isArray(fotosEvidencia) && fotosEvidencia.length > 0) {
    return fotosEvidencia.filter(
      (p) => typeof p === "string" && p.trim().length > 0
    );
  }
  if (typeof evidenciaUrl === "string" && evidenciaUrl.trim()) {
    const trimmed = evidenciaUrl.trim();
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (p): p is string => typeof p === "string" && p.trim().length > 0
          );
        }
      } catch {
        // Fallback a string simple
      }
    }
    return [trimmed];
  }
  return [];
}

function emptyClosure(fecha: string): DailyClosure {
  return {
    fecha,
    comensales_pax: 0,
    venta_alimentos: 0,
    venta_bebidas: 0,
    no_shows: 0,
    ocupacion_pct: 80,
    cocineros_a: 4,
    cocineros_b: 2,
    cocineros_c: 6,
    chef_turno: "Miguel Lugo",
    gerente_turno: "Fernando Silva",
    bitacora: "",
    evidencia_url: null,
    evidence_photos: [],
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
  const [photoProgress, setPhotoProgress] = useState<{
    done: number;
    total: number;
  } | null>(null);
  const [signedPhotoUrls, setSignedPhotoUrls] = useState<
    Record<string, string>
  >({});
  const [enlargedPhotoUrl, setEnlargedPhotoUrl] = useState<string | null>(null);
  const [privadoExtra, setPrivadoExtra] = useState(0);
  const [totalGeneralOverride, setTotalGeneralOverride] = useState<number | null>(
    null
  );
  const [pdfBanner, setPdfBanner] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [preparingPrint, setPreparingPrint] = useState(false);
  const [printComandas, setPrintComandas] = useState<ShiftComanda[]>(comandas);
  const printSectionRef = useRef<HTMLDivElement | null>(null);
  const skipNextLoadForDateRef = useRef<string | null>(null);
  const draftHydratedForDateRef = useRef<string | null>(null);

  useEffect(() => {
    if (skipNextLoadForDateRef.current === closure.fecha) {
      skipNextLoadForDateRef.current = null;
      draftHydratedForDateRef.current = closure.fecha;
      return;
    }
    let active = true;
    const targetFecha = closure.fecha;
    async function run() {
      // 1. Revisar si existe un borrador local sin guardar en Supabase
      try {
        const rawDraft = localStorage.getItem(
          `lechique_closure_draft_${targetFecha}`
        );
        if (rawDraft) {
          const parsedDraft = JSON.parse(rawDraft) as {
            closure?: DailyClosure;
            privadoExtra?: number;
            totalGeneralOverride?: number | null;
          };
          if (parsedDraft?.closure && parsedDraft.closure.fecha === targetFecha) {
            if (!active) return;
            const draftPhotos = parseEvidencePhotos(
              parsedDraft.closure.evidence_photos,
              parsedDraft.closure.evidencia_url
            );
            setClosure({
              ...emptyClosure(targetFecha),
              ...parsedDraft.closure,
              evidence_photos: draftPhotos,
              evidencia_url: draftPhotos[0] ?? null,
            });
            setPrivadoExtra(Number(parsedDraft.privadoExtra ?? 0));
            setTotalGeneralOverride(
              parsedDraft.totalGeneralOverride ?? null
            );
            draftHydratedForDateRef.current = targetFecha;
            return;
          }
        }
      } catch {
        // Ignorar errores de localStorage
      }

      // 2. Si no hay borrador local, cargar desde Supabase
      const { data } = await supabase
        .from("daily_closures")
        .select("*")
        .eq("fecha", targetFecha)
        .maybeSingle();

      if (!active) return;
      setPrivadoExtra(0);
      setTotalGeneralOverride(null);
      if (data) {
        const loaded = data as DailyClosure & {
          fotos_evidencia?: string[] | null;
          report_data?: {
            privadoExtra?: number;
            totalGeneralOverride?: number | null;
            evidence_photos?: string[];
          } | null;
        };
        const photos = parseEvidencePhotos(
          loaded.evidence_photos ?? loaded.report_data?.evidence_photos,
          loaded.evidencia_url,
          loaded.fotos_evidencia
        );
        setClosure({
          ...loaded,
          evidence_photos: photos,
        });
        if (loaded.report_data) {
          setPrivadoExtra(Number(loaded.report_data.privadoExtra ?? 0));
          setTotalGeneralOverride(
            loaded.report_data.totalGeneralOverride ?? null
          );
        }
      } else {
        setClosure(emptyClosure(targetFecha));
      }
      draftHydratedForDateRef.current = targetFecha;
    }
    void run();
    return () => {
      active = false;
    };
  }, [closure.fecha, supabase]);

  // Autoguardado de borrador local en cada cambio del formulario o fotos
  useEffect(() => {
    if (draftHydratedForDateRef.current !== closure.fecha) return;
    try {
      localStorage.setItem(
        `lechique_closure_draft_${closure.fecha}`,
        JSON.stringify({
          closure,
          privadoExtra,
          totalGeneralOverride,
        })
      );
    } catch {
      // Ignorar errores de cuota
    }
  }, [closure, privadoExtra, totalGeneralOverride]);

  const evidenceList = useMemo(
    () =>
      parseEvidencePhotos(closure.evidence_photos, closure.evidencia_url),
    [closure.evidence_photos, closure.evidencia_url]
  );

  useEffect(() => {
    let active = true;
    async function loadSignedUrls() {
      const missing = evidenceList.filter((p) => !signedPhotoUrls[p]);
      if (missing.length === 0) return;
      const { data } = await supabase.storage
        .from("comandas-pdfs")
        .createSignedUrls(missing, 3600);
      if (!active || !data) return;
      const nextMap: Record<string, string> = {};
      data.forEach((entry, idx) => {
        const pathKey = missing[idx];
        if (pathKey && entry.signedUrl) {
          nextMap[pathKey] = entry.signedUrl;
        }
      });
      if (Object.keys(nextMap).length > 0) {
        setSignedPhotoUrls((prev) => ({ ...prev, ...nextMap }));
      }
    }
    void loadSignedUrls();
    return () => {
      active = false;
    };
  }, [evidenceList, signedPhotoUrls, supabase]);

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

  async function handleUploadEvidencia(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setUploadingPhoto(true);
    setPhotoProgress({ done: 0, total: files.length });

    try {
      const uploadedPaths: string[] = [];
      let doneCount = 0;

      // Subir en lotes de 3 en 3 para no saturar la red
      for (let i = 0; i < files.length; i += 3) {
        const batch = files.slice(i, i + 3);
        const batchResults = await Promise.all(
          batch.map(async (file, bIdx) => {
            const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
            const path = `evidencia/${closure.fecha}/${Date.now()}_${i + bIdx}_${safeName}`;
            const { error } = await supabase.storage
              .from("comandas-pdfs")
              .upload(path, file, { upsert: false });

            if (error) {
              throw new Error(`${file.name}: ${error.message}`);
            }
            return path;
          })
        );
        uploadedPaths.push(...batchResults);
        doneCount += batch.length;
        setPhotoProgress({ done: doneCount, total: files.length });
      }

      setClosure((prev) => {
        const existing = parseEvidencePhotos(
          prev.evidence_photos,
          prev.evidencia_url
        );
        const merged = [...existing, ...uploadedPaths];
        return {
          ...prev,
          evidence_photos: merged,
          evidencia_url: merged[0] ?? null,
        };
      });
      onNotify(
        "info",
        `${uploadedPaths.length} foto(s) subida(s) a evidencia fotográfica.`
      );
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error
          ? err.message
          : "No se pudieron subir algunas fotos."
      );
    } finally {
      setUploadingPhoto(false);
      setPhotoProgress(null);
    }
  }

  function handleRemoveEvidencePhoto(pathToRemove: string) {
    setClosure((prev) => {
      const existing = parseEvidencePhotos(
        prev.evidence_photos,
        prev.evidencia_url
      );
      const next = existing.filter((p) => p !== pathToRemove);
      return {
        ...prev,
        evidence_photos: next,
        evidencia_url: next[0] ?? null,
      };
    });
  }

  async function handleSaveClosure() {
    setSaving(true);
    setPdfError(null);
    try {
      const photos = parseEvidencePhotos(
        closure.evidence_photos,
        closure.evidencia_url
      );
      const payload = {
        fecha: closure.fecha,
        comensales_pax: Math.max(
          0,
          Math.round(Number(closure.comensales_pax) || 0)
        ),
        venta_alimentos: Math.max(0, Number(closure.venta_alimentos) || 0),
        venta_bebidas: Math.max(0, Number(closure.venta_bebidas) || 0),
        no_shows: Math.max(0, Math.round(Number(closure.no_shows) || 0)),
        ocupacion_pct: Math.max(0, Number(closure.ocupacion_pct) || 0),
        cocineros_a: Math.max(
          0,
          Math.round(Number(closure.cocineros_a) || 0)
        ),
        cocineros_b: Math.max(
          0,
          Math.round(Number(closure.cocineros_b) || 0)
        ),
        cocineros_c: Math.max(
          0,
          Math.round(Number(closure.cocineros_c) || 0)
        ),
        chef_turno: String(closure.chef_turno ?? ""),
        gerente_turno: String(closure.gerente_turno ?? ""),
        bitacora: String(closure.bitacora ?? ""),
        evidence_photos: photos,
        fotos_evidencia: photos,
        evidencia_url: photos.length > 0 ? JSON.stringify(photos) : null,
        report_data: {
          kpis,
          staff: {
            chef_turno: String(closure.chef_turno ?? ""),
            gerente_turno: String(closure.gerente_turno ?? ""),
            cocineros_a: Math.max(
              0,
              Math.round(Number(closure.cocineros_a) || 0)
            ),
            cocineros_b: Math.max(
              0,
              Math.round(Number(closure.cocineros_b) || 0)
            ),
            cocineros_c: Math.max(
              0,
              Math.round(Number(closure.cocineros_c) || 0)
            ),
          },
          bitacora: String(closure.bitacora ?? ""),
          privadoExtra,
          totalGeneralOverride,
          evidence_photos: photos,
        },
        created_by: profile.id,
        updated_at: new Date().toISOString(),
      };

      const { data: existing, error: findError } = await supabase
        .from("daily_closures")
        .select("id")
        .eq("fecha", closure.fecha)
        .maybeSingle();

      if (findError) {
        setPdfError(findError.message);
        onNotify("error", findError.message);
        return;
      }

      const { error } = existing?.id
        ? await safeSupabaseWrite(supabase, {
            table: "daily_closures",
            operation: "update",
            payload,
            matchColumn: "id",
            matchValue: existing.id,
          })
        : await safeSupabaseWrite(supabase, {
            table: "daily_closures",
            operation: "insert",
            payload,
          });

      if (error) {
        setPdfError(error);
        onNotify("error", error);
        return;
      }

      try {
        localStorage.removeItem(`lechique_closure_draft_${closure.fecha}`);
      } catch {
        // Ignorar errores de localStorage
      }

      await onAudit("daily_closure.saved", null, {
        fecha: closure.fecha,
        comensales_pax: closure.comensales_pax,
        venta_total: kpis.ventaTotal,
        photos_count: photos.length,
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

  async function handlePrintOfficialReport() {
    setPreparingPrint(true);
    const prevTitle = document.title;
    try {
      const { data: comandasData } = await supabase
        .from("shift_comandas")
        .select("*")
        .eq("fecha", closure.fecha);

      const rows = (
        comandasData && comandasData.length > 0
          ? (comandasData as ShiftComanda[])
          : comandas.filter((c) => c.fecha === closure.fecha)
      )
        .slice()
        .sort(
          (a, b) => parseTimeToMinutes(a.hora) - parseTimeToMinutes(b.hora)
        );

      setPrintComandas(rows);

      // Asegurar URLs firmadas para todas las fotos antes de imprimir
      if (evidenceList.length > 0) {
        const missing = evidenceList.filter((p) => !signedPhotoUrls[p]);
        if (missing.length > 0) {
          const { data: signed } = await supabase.storage
            .from("comandas-pdfs")
            .createSignedUrls(missing, 3600);
          if (signed) {
            const nextMap: Record<string, string> = {};
            signed.forEach((entry, idx) => {
              if (missing[idx] && entry.signedUrl) {
                nextMap[missing[idx]] = entry.signedUrl;
              }
            });
            setSignedPhotoUrls((prev) => ({ ...prev, ...nextMap }));
          }
        }
      }

      const [y, m, d] = closure.fecha.split("-");
      if (y && m && d) {
        document.title = `Cierre_Le_Chique_${d.padStart(2, "0")}_${m.padStart(
          2,
          "0"
        )}_${y}`;
      }

      // Esperar renderizado de React y decodificación de todas las imágenes
      await new Promise((resolve) => setTimeout(resolve, 250));
      const imgs = Array.from(
        printSectionRef.current?.querySelectorAll("img") ?? []
      );
      await Promise.all(
        imgs.map((img) => {
          if (img.complete) {
            return typeof img.decode === "function"
              ? img.decode().catch(() => undefined)
              : Promise.resolve();
          }
          return new Promise<void>((resolve) => {
            img.onload = () => resolve();
            img.onerror = () => resolve();
          });
        })
      );

      window.print();
    } finally {
      document.title = prevTitle;
      setPreparingPrint(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Banner superior + subida PDF */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E7E5DE] pb-4 print:hidden">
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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={preparingPrint}
            onClick={() => void handlePrintOfficialReport()}
            className="rounded-full border border-[#E7E5DE] bg-white text-[#18181B] font-semibold px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#F6F5F0] disabled:opacity-50 transition-all flex items-center gap-1.5 cursor-pointer"
          >
            {preparingPrint ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Printer className="h-3.5 w-3.5" />
            )}
            <span>
              {preparingPrint
                ? "Preparando PDF..."
                : "DESCARGAR / IMPRIMIR REPORTE PDF"}
            </span>
          </button>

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
      </div>

      {/* Banner de confirmación / error del PDF */}
      {pdfBanner && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2 print:hidden">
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
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900 flex items-center gap-2 print:hidden">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{pdfError}</span>
        </div>
      )}

      {/* Tarjetas KPI en vivo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 print:hidden">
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
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 rounded-2xl border border-[#E7E5DE] bg-white p-5 shadow-[0_2px_12px_rgba(20,20,20,0.04)] print:hidden">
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
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 print:hidden">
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
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono text-xs uppercase tracking-wide font-semibold text-[#18181B]">
                Evidencia Fotográfica
              </p>
              <span className="rounded-full bg-[#F6F5F0] border border-[#E7E5DE] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#18181B]">
                {evidenceList.length} foto{evidenceList.length === 1 ? "" : "s"} cargada{evidenceList.length === 1 ? "" : "s"}
              </span>
            </div>
            <p className="text-xs text-[#71717A]">
              Selecciona múltiples fotos (10+) en el bucket{" "}
              <code className="font-mono text-[#18181B]">comandas-pdfs</code>.
            </p>

            {evidenceList.length > 0 && (
              <div className="grid grid-cols-4 gap-2 pt-1 max-h-44 overflow-y-auto pr-1">
                {evidenceList.map((path, idx) => {
                  const thumbUrl = signedPhotoUrls[path];
                  return (
                    <div
                      key={`${path}-${idx}`}
                      className="relative group aspect-square rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] overflow-hidden"
                    >
                      {thumbUrl ? (
                        <button
                          type="button"
                          onClick={() => setEnlargedPhotoUrl(thumbUrl)}
                          className="w-full h-full cursor-pointer"
                          title="Ampliar foto"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={thumbUrl}
                            alt={`Evidencia ${idx + 1}`}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-[#71717A]">
                          #{idx + 1}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveEvidencePhoto(path)}
                        aria-label="Eliminar foto"
                        className="absolute top-1 right-1 h-5 w-5 rounded-full bg-black/70 text-white flex items-center justify-center opacity-85 hover:opacity-100 cursor-pointer"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <label className="rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-4 py-2 font-mono text-xs uppercase tracking-wide hover:bg-[#18181B] hover:text-white transition-colors flex items-center justify-center gap-2 cursor-pointer">
            {uploadingPhoto ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Camera className="h-3.5 w-3.5" />
            )}
            <span>
              {uploadingPhoto && photoProgress
                ? `Subiendo ${photoProgress.done} de ${photoProgress.total} fotos...`
                : "Subir Evidencia Fotográfica"}
            </span>
            <input
              type="file"
              accept="image/*"
              multiple
              disabled={uploadingPhoto}
              className="hidden"
              onChange={(e) => {
                const files = e.target.files;
                void handleUploadEvidencia(files).then(() => {
                  e.target.value = "";
                });
              }}
            />
          </label>
        </div>
      </div>

      {/* Formato oficial imprimible: Cierre_Le_Chique_DD_MM_YYYY.pdf */}
      <div
        ref={printSectionRef}
        className="hidden print:block bg-white text-black text-[11px] leading-tight space-y-3"
      >
        {/* 1. Encabezado de 3 bloques */}
        <div className="grid grid-cols-3 items-center border border-black">
          <div className="p-2 border-r border-black flex items-center justify-center bg-[#11131A]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logos/lechique.png"
              alt="Le Chique"
              className="h-9 w-auto object-contain brightness-0 invert"
            />
          </div>
          <div className="p-2 border-r border-black text-center font-bold text-sm tracking-wide uppercase">
            OPERACIÓN LE CHIQUE
          </div>
          <div className="p-2 text-center font-mono text-[10px] font-bold tracking-[0.18em] uppercase">
            HOTEL XCARET ARTE
          </div>
        </div>

        {/* 2. Tabla superior de indicadores del día (4 filas x 4 columnas) */}
        <table className="w-full border-collapse border border-black text-[10px]">
          <tbody>
            <tr>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1 w-[18%]">
                FECHA:
              </td>
              <td className="border border-black px-2 py-1 font-mono w-[32%]">
                {formatDmy(closure.fecha)}
              </td>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1 w-[20%]">
                VENTA ALIMENTOS:
              </td>
              <td className="border border-black px-2 py-1 font-mono text-right w-[30%]">
                {formatMoney(kpis.alimentosNeto)}
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                COMENSALES:
              </td>
              <td className="border border-black px-2 py-1 font-mono">
                {closure.comensales_pax}
              </td>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                VENTA BEBIDAS:
              </td>
              <td className="border border-black px-2 py-1 font-mono text-right">
                {formatMoney(kpis.bebidasNeto)}
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                NO SHOWS:
              </td>
              <td className="border border-black px-2 py-1 font-mono">
                {closure.no_shows > 0 ? closure.no_shows : ""}
              </td>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                TOTAL VENTA:
              </td>
              <td className="border border-black px-2 py-1 font-mono text-right font-bold text-xs">
                {formatMoney(kpis.ventaTotal)}
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                T. PROMEDIO:
              </td>
              <td className="border border-black px-2 py-1 font-mono">
                {formatMoney(kpis.ticketPromedio)}
              </td>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                OCUPACIÓN:
              </td>
              <td className="border border-black px-2 py-1 font-mono text-right">
                {Number(closure.ocupacion_pct || 0)}%
              </td>
            </tr>
          </tbody>
        </table>

        {/* 3. Tabla de personal en turno */}
        <table className="w-full border-collapse border border-black text-[10px]">
          <tbody>
            <tr>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1 w-[18%]">
                CHEF EN TURNO:
              </td>
              <td className="border border-black px-2 py-1 font-semibold uppercase w-[32%]">
                {closure.chef_turno || "—"}
              </td>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1 w-[20%]">
                GERENTE:
              </td>
              <td className="border border-black px-2 py-1 font-semibold uppercase w-[30%]">
                {closure.gerente_turno || "—"}
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                COCINEROS A:
              </td>
              <td className="border border-black px-2 py-1 font-mono">
                {closure.cocineros_a}
              </td>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                COCINEROS B:
              </td>
              <td className="border border-black px-2 py-1 font-mono">
                {closure.cocineros_b}
              </td>
            </tr>
            <tr>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                COCINEROS C:
              </td>
              <td className="border border-black px-2 py-1 font-mono">
                {closure.cocineros_c}
              </td>
              <td className="border border-black bg-neutral-100 font-bold px-2 py-1">
                PRIVADO / NOTAS:
              </td>
              <td className="border border-black px-2 py-1">
                {[
                  privadoExtra > 0 ? `Privado ${formatMoney(privadoExtra)}` : "",
                  closure.bitacora?.trim() || "",
                ]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </td>
            </tr>
          </tbody>
        </table>

        {/* 4. Tabla completa de operación de mesas del turno */}
        <table className="w-full border-collapse border border-black text-[9.5px]">
          <thead className="print:table-header-group">
            <tr className="bg-neutral-200 font-bold uppercase">
              <th className="border border-black px-1.5 py-1 text-left w-[12%]">
                MESA / HORA
              </th>
              <th className="border border-black px-1.5 py-1 text-left w-[22%]">
                HUÉSPED
              </th>
              <th className="border border-black px-1.5 py-1 text-center w-[6%]">
                PAX
              </th>
              <th className="border border-black px-1.5 py-1 text-left w-[26%]">
                OPERACIÓN
              </th>
              <th className="border border-black px-1.5 py-1 text-left w-[34%]">
                CELEBRACIONES Y COMENTARIOS
              </th>
            </tr>
          </thead>
          <tbody>
            {printComandas.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="border border-black px-2 py-3 text-center text-neutral-600"
                >
                  Sin mesas registradas en shift_comandas para{" "}
                  {formatDmy(closure.fecha)}.
                </td>
              </tr>
            ) : (
              printComandas.map((c) => {
                const rawExtra = c as ShiftComanda & {
                  allergies?: string | null;
                  alergias?: string | null;
                };
                const gpsAllergies = (c.guest_profiles ?? [])
                  .map((g) => sanitizeAllergyText(g.allergy))
                  .filter(Boolean);
                const directAllergies = sanitizeAllergyText(
                  rawExtra.allergies || rawExtra.alergias
                );
                const listAllergies = sanitizeAllergyList(c.alergias_limpias);
                const obsText =
                  gpsAllergies.join(", ") ||
                  listAllergies.join(", ") ||
                  directAllergies;
                const celeb = (c.celebraciones ?? "").trim();
                const comentarios = [
                  c.categoria,
                  c.habitacion ? `Hab ${c.habitacion}` : "",
                  c.notas || "",
                ]
                  .filter(Boolean)
                  .join(" · ");

                return (
                  <tr key={c.id} className="break-inside-avoid">
                    <td className="border border-black px-1.5 py-1 align-top font-mono">
                      <p className="font-bold">M: {c.mesa}</p>
                      <p className="text-[8.5px]">{c.hora || "—"}</p>
                    </td>
                    <td className="border border-black px-1.5 py-1 align-top font-semibold">
                      {c.huesped}
                    </td>
                    <td className="border border-black px-1.5 py-1 align-top text-center font-mono font-bold">
                      {c.pax}
                    </td>
                    <td className="border border-black px-1.5 py-1 align-top space-y-0.5">
                      <p>Mesero: {c.mesero || "—"}</p>
                      {obsText && (
                        <p className="text-[#9F1239] font-semibold">
                          Obs: {obsText}
                        </p>
                      )}
                    </td>
                    <td className="border border-black px-1.5 py-1 align-top space-y-0.5">
                      {celeb && (
                        <p className="font-bold">Celeb: {celeb}</p>
                      )}
                      <p>Comentarios: {comentarios || "—"}</p>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* 5. Sección en página nueva: Evidencia fotográfica 2x2 */}
        {evidenceList.length > 0 && (
          <div className="break-before-page pt-2 space-y-3">
            <div className="border-b-2 border-black pb-1.5 flex items-center justify-between">
              <h2 className="font-bold text-xs uppercase tracking-wider">
                EVIDENCIA FOTOGRÁFICA DE CIERRE
              </h2>
              <span className="font-mono text-[10px]">
                {formatDmy(closure.fecha)} · {evidenceList.length} foto(s)
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3.5">
              {evidenceList.map((path, idx) => {
                const url = signedPhotoUrls[path];
                if (!url) return null;
                return (
                  <div
                    key={`${path}-${idx}`}
                    className="break-inside-avoid border border-neutral-300 rounded overflow-hidden bg-neutral-50"
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={`Evidencia ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <p className="px-2 py-1 font-mono text-[8.5px] text-neutral-600 border-t border-neutral-200">
                      Foto {idx + 1} · {formatDmy(closure.fecha)}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {enlargedPhotoUrl && (
        <div
          onClick={() => setEnlargedPhotoUrl(null)}
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 cursor-pointer"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl max-h-[88vh] rounded-2xl overflow-hidden bg-black border border-white/15 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => setEnlargedPhotoUrl(null)}
              aria-label="Cerrar vista ampliada"
              className="absolute top-3 right-3 h-8 w-8 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-black cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={enlargedPhotoUrl}
              alt="Vista ampliada de evidencia"
              className="max-h-[85vh] w-auto object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}
