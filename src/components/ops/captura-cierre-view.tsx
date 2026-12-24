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
  RefreshCw,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { sanitizeAllergyList, sanitizeAllergyText } from "@/lib/allergyResolver";
import {
  normalizeComandaItem,
  normalizeClosureRow,
  pickBestClosureForDate,
  saveLocalComandasForDate,
  unpackShiftComandasRows,
  type NormalizedClosure,
} from "@/lib/closureNormalizer";
import { compressEvidenceImage } from "@/lib/imageCompression";
import { resolveCleanTicketSurname } from "@/lib/printTickets";
import { fetchWarehouseClosureCost, warehouseCostBudget, type WarehouseClosureCost } from "@/lib/warehouseClosureCost";
import {
  broadcastCashClosureSync,
  fetchDailyCashSummary,
  type DailyCashSummary,
} from "@/lib/cashClosureSync";
import { summarizeTableTimings, type TableTimingsSummary } from "@/lib/tableTimings";
import { useTableTimers, type TableTimer } from "@/components/ops/table-timers";
import { TableTimingsSummaryView } from "@/components/ops/table-timings-summary";
import {
  formatShortDateEs,
  getClientTimeZone,
  getTodayInTimeZone,
} from "@/lib/timezone";
import { getSupabaseClient } from "@/lib/supabase";
import {
  safeSupabaseWrite,
  saveShiftComandasToCloud,
} from "@/lib/supabaseSafeWrite";
import {
  capitalizeWaiterName,
  syncWaitersToShiftComandas,
  type WaiterAssignment,
} from "@/lib/waiterSync";
import type {
  CancelledComanda,
  DailyClosure,
  ShiftComanda,
  UserProfile,
} from "@/types/ops";

function cleanTableComments(
  categoria?: string | null,
  habitacion?: string | null,
  notas?: string | null
): string {
  const parts: string[] = [];
  const seenNorm = new Set<string>();

  const pushUnique = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const norm = clean
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[:\s-]+/g, " ")
      .trim();
    if (seenNorm.has(norm)) return;
    seenNorm.add(norm);
    parts.push(clean);
  };

  if (categoria?.trim()) pushUnique(categoria);
  if (habitacion?.trim()) {
    pushUnique(`Hab ${habitacion.trim()}`);
  }

  if (notas?.trim()) {
    const rawParts = notas.split(/[·|\n]+|(?:\s+-\s+)/);
    for (const seg of rawParts) {
      const s = seg.trim();
      if (!s) continue;
      if (/^(celebraci[oó]n|celeb|alergias?|obs)\s*:/i.test(s)) continue;
      if (
        habitacion?.trim() &&
        new RegExp(`^hab\\.?\\s*:?\\s*${habitacion.trim()}$`, "i").test(s)
      ) {
        continue;
      }
      pushUnique(s);
    }
  }

  return parts.join(" · ");
}

function chunkPhotosBy4(items: string[]): string[][] {
  const pages: string[][] = [];
  for (let i = 0; i < items.length; i += 4) {
    pages.push(items.slice(i, i + 4));
  }
  return pages;
}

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

interface CapturaCierreViewProps {
  profile: UserProfile;
  initialDate: string;
  comandas: ShiftComanda[];
  onFechaChange?: (nextFecha: string) => void;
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
  onFechaChange,
  onNotify,
  onAudit,
}: CapturaCierreViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const timerState = useTableTimers();
  const [closure, setClosure] = useState<DailyClosure>(() =>
    emptyClosure(initialDate)
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [loadedClosureId, setLoadedClosureId] = useState<string | null>(null);
  const [loadedClosureDate, setLoadedClosureDate] = useState<string | null>(null);
  const [recentClosures, setRecentClosures] = useState<NormalizedClosure[]>([]);
  const [includePhotosInPdf, setIncludePhotosInPdf] = useState(true);
  const isAdmin = profile.role === "admin";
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
  const [realtimeError, setRealtimeError] = useState<string | null>(null);
  const [realtimeReloadKey, setRealtimeReloadKey] = useState(0);
  const [realtimeConflict, setRealtimeConflict] = useState(false);
  const [preparingPrint, setPreparingPrint] = useState(false);
  const [warehouseCost, setWarehouseCost] = useState<{ date: string; value: WarehouseClosureCost | null; error: string | null } | null>(null);
  const [warehouseRealtimeError, setWarehouseRealtimeError] = useState<string | null>(null);
  const logoDataUrl = "/logos/lechique.png";
  const [syncedPrintComandas, setPrintComandas] = useState<ShiftComanda[]>([]);
  const [detectedCancelled, setDetectedCancelled] = useState<CancelledComanda[]>([]);
  const [cashSummary, setCashSummary] = useState<DailyCashSummary | null>(null);
  const printComandas = useMemo(() => {
    const syncedForDate = syncedPrintComandas.filter(
      (comanda) => (comanda.fecha || comanda.service_date) === closure.fecha
    );
    return syncedForDate.length > 0
      ? syncedForDate
      : comandas.filter(
          (comanda) => (comanda.fecha || comanda.service_date) === closure.fecha
        );
  }, [comandas, closure.fecha, syncedPrintComandas]);
  const liveTimings = useMemo(
    () => summarizeTableTimings(printComandas, timerState.fecha === closure.fecha ? timerState.timers : {}),
    [closure.fecha, printComandas, timerState.fecha, timerState.timers]
  );
  const printSectionRef = useRef<HTMLDivElement | null>(null);
  const skipNextLoadForDateRef = useRef<string | null>(null);
  const draftHydratedForDateRef = useRef<string | null>(null);
  const serverSnapshotRef = useRef<string | null>(null);
  const comandasRef = useRef(comandas);

  useEffect(() => { comandasRef.current = comandas; }, [comandas]);

  useEffect(() => {
    let active = true;
    let request = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refreshCost() {
      const current = ++request;
      try {
        const value = await fetchWarehouseClosureCost(supabase, closure.fecha);
        if (active && current === request) setWarehouseCost({ date: closure.fecha, value, error: null });
      } catch (error) {
        if (active && current === request) setWarehouseCost({
          date: closure.fecha, value: null, error: error instanceof Error ? error.message : "No se pudo consultar el costo de pedidos.",
        });
      }
    }
    const channel = supabase.channel("warehouse-closure-cost")
      .on("broadcast", { event: "warehouse_cost_changed" }, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => { if (active) void refreshCost(); }, 150);
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") { setWarehouseRealtimeError(null); void refreshCost(); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setWarehouseRealtimeError("No se pudo conectar la actualización en vivo del costo de pedidos.");
        }
      });
    void refreshCost();
    return () => { active = false; if (timer) clearTimeout(timer); void supabase.removeChannel(channel); };
  }, [closure.fecha, supabase]);

  useEffect(() => {
    let active = true;
    let subscribedOnce = false;
    function reloadIfClean() {
        try {
          const draftText = localStorage.getItem(`lechique_closure_draft_${closure.fecha}`);
          if (draftText) {
            const isClean = serverSnapshotRef.current !== null
              && JSON.stringify(JSON.parse(draftText)) === serverSnapshotRef.current;
            if (!isClean) {
              setRealtimeConflict(true);
              return;
            }
            localStorage.removeItem(`lechique_closure_draft_${closure.fecha}`);
          }
        } catch (error) {
          setPdfError(error instanceof Error ? error.message : "No se pudo revisar el borrador local.");
          return;
        }
        setRealtimeConflict(false);
        setRealtimeReloadKey((current) => current + 1);
    }
    const channel = supabase.channel(`daily-closure:${profile.id}:${closure.fecha}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "daily_closures" }, (payload) => {
        if (!active) return;
        const row = (payload.new && Object.keys(payload.new).length ? payload.new : payload.old) as Record<string, unknown>;
        if (row.fecha && row.fecha !== closure.fecha) return;
        reloadIfClean();
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") {
          setRealtimeError(null);
          if (subscribedOnce) reloadIfClean();
          subscribedOnce = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setRealtimeError("No se pudo conectar la sincronización de cierres.");
        }
      });
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [closure.fecha, profile.id, supabase]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setClosure((prev) =>
        prev.fecha === initialDate ? prev : { ...prev, fecha: initialDate }
      );
    }, 0);
    return () => clearTimeout(timer);
  }, [initialDate]);

  useEffect(() => {
    let active = true;
    const targetDate = closure.fecha;

    async function loadCashSummary() {
      try {
        const summary = await fetchDailyCashSummary(supabase, targetDate);
        if (!active) return;
        setCashSummary(summary);
        if (summary.hasData) {
          setClosure((prev) => {
            if (prev.fecha !== targetDate) return prev;
            const prevIsEmpty =
              Number(prev.venta_alimentos) === 0 &&
              Number(prev.venta_bebidas) === 0;
            if (!prevIsEmpty) return prev;
            return {
              ...prev,
              comensales_pax: summary.pax || prev.comensales_pax,
              venta_alimentos: summary.alimentos,
              venta_bebidas: summary.bebidas,
              no_shows: Math.max(
                Number(prev.no_shows) || 0,
                summary.cancelaciones + summary.noShows
              ),
            };
          });
          setPrivadoExtra((prev) => (prev === 0 && summary.privado > 0 ? summary.privado : prev));
        }
      } catch {
        // Silencioso si no hay permisos de lectura en caja
      }
    }

    const syncCh = supabase
      .channel(`cierre-cash-bridge:${profile.id}:${targetDate}`)
      .on("broadcast", { event: "sync_updated" }, (payload) => {
        if (!active) return;
        const p = payload?.payload as { fecha?: string } | undefined;
        if (!p?.fecha || p.fecha === targetDate) {
          void loadCashSummary();
        }
      })
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "daily_cash_reports" },
        () => {
          if (active) void loadCashSummary();
        }
      )
      .subscribe();

    void loadCashSummary();
    return () => {
      active = false;
      void supabase.removeChannel(syncCh);
    };
  }, [closure.fecha, profile.id, supabase]);

  useEffect(() => {
    let active = true;
    async function loadCancelled() {
      let detected: CancelledComanda[] = [];
      try {
        const raw = localStorage.getItem(
          `lechique_cancelled_comandas_${closure.fecha}`
        );
        const localParsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(localParsed)) {
          detected = localParsed as CancelledComanda[];
        }
      } catch {
        detected = [];
      }
      const { data, error } = await supabase
        .from("shift_comandas")
        .select("cancelled_comandas")
        .or(`fecha.eq.${closure.fecha},service_date.eq.${closure.fecha}`)
        .maybeSingle();
      if (!active) return;
      if (error) {
        setPdfError(`No se pudieron consultar las cancelaciones: ${error.message}`);
        return;
      }
      const cloud = Array.isArray(data?.cancelled_comandas)
        ? data.cancelled_comandas as CancelledComanda[]
        : [];
      const merged = [...detected, ...cloud].filter((item, index, array) =>
        array.findIndex((other) =>
          `${other.nombre}|${other.hora}|${other.habitacion}`.toLowerCase() ===
          `${item.nombre}|${item.hora}|${item.habitacion}`.toLowerCase()
        ) === index
      );
      setDetectedCancelled(merged);
      setClosure((prev) =>
        Number(prev.no_shows) === 0
          ? { ...prev, no_shows: merged.length }
          : prev
      );
    }
    void loadCancelled();
    return () => { active = false; };
  }, [closure.fecha, realtimeReloadKey, supabase]);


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

      // 2. Si no hay borrador local, cargar desde Supabase (tolerante a columnas y múltiples filas)
      const { data: rowsData, error: closureError } = await supabase
        .from("daily_closures")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(60);

      if (!active) return;
      if (closureError) {
        setPdfError(`No se pudo cargar el cierre: ${closureError.message}`);
        return;
      }
      if (realtimeReloadKey > 0) {
        try {
          const draftText = localStorage.getItem(`lechique_closure_draft_${targetFecha}`);
          if (draftText) {
            if (serverSnapshotRef.current === null ||
              JSON.stringify(JSON.parse(draftText)) !== serverSnapshotRef.current) {
              setRealtimeConflict(true);
              return;
            }
            localStorage.removeItem(`lechique_closure_draft_${targetFecha}`);
          }
        } catch (error) {
          setPdfError(error instanceof Error ? error.message : "No se pudo revisar el borrador local.");
          return;
        }
      }
      const rows = (rowsData ?? []) as Array<Record<string, unknown>>;
      const normalizedList = rows
        .map(normalizeClosureRow)
        .filter((n) => n.date.length === 10);

      const seenDates = new Set<string>();
      const recentUnique: NormalizedClosure[] = [];
      for (const item of normalizedList) {
        if (!seenDates.has(item.date)) {
          seenDates.add(item.date);
          recentUnique.push(item);
        }
        if (recentUnique.length >= 8) break;
      }
      setRecentClosures(recentUnique);

      setPrivadoExtra(0);
      setTotalGeneralOverride(null);
      const best = pickBestClosureForDate(rows, targetFecha);
      if (best) {
        const nextClosure: DailyClosure = {
          ...emptyClosure(targetFecha),
          id: best.id,
          fecha: best.date || targetFecha,
          comensales_pax: best.pax,
          venta_alimentos: best.alimentos,
          venta_bebidas: best.bebidas,
          no_shows: best.cancelaciones,
          ocupacion_pct: best.ocupacion,
          cocineros_a: best.cocineros_a,
          cocineros_b: best.cocineros_b,
          cocineros_c: best.cocineros_c,
          chef_turno: best.chef,
          gerente_turno: best.gerente,
          bitacora: best.bitacora,
          evidence_photos: best.photos,
          evidencia_url: best.photos[0] ?? null,
        };
        const nextTotalOverride = best.total > 0 ? best.total : null;
        serverSnapshotRef.current = JSON.stringify({
          closure: nextClosure,
          privadoExtra: best.privado,
          totalGeneralOverride: nextTotalOverride,
        });
        setClosure(nextClosure);
        setLoadedClosureId(best.id ?? null);
        setLoadedClosureDate(best.date || targetFecha);
        setPrivadoExtra(best.privado);
        setTotalGeneralOverride(nextTotalOverride);
      } else {
        let detectedPax = comandasRef.current
          .filter((c) => (c.fecha || c.service_date) === targetFecha)
          .reduce((sum, c) => sum + (Number(c.pax) || 0), 0);
        if (detectedPax === 0) {
          const { data: shiftRows, error: shiftError } = await supabase
            .from("shift_comandas")
            .select("*")
            .limit(500);
          if (!active) return;
          if (shiftError) {
            setPdfError(`No se pudieron consultar las comandas: ${shiftError.message}`);
            return;
          }
          detectedPax = unpackShiftComandasRows(
            (shiftRows as Array<Record<string, unknown>>) ?? [],
            targetFecha
          )
            .filter((c) => (c.fecha || c.service_date) === targetFecha)
            .reduce((sum, c) => sum + (Number(c.pax) || 0), 0);
        }
        const nextClosure: DailyClosure = {
          ...emptyClosure(targetFecha),
          comensales_pax: detectedPax,
        };
        serverSnapshotRef.current = JSON.stringify({
          closure: nextClosure,
          privadoExtra: 0,
          totalGeneralOverride: null,
        });
        setClosure(nextClosure);
        setLoadedClosureId(null);
        setLoadedClosureDate(null);
      }
      draftHydratedForDateRef.current = targetFecha;
    }
    void run();
    return () => {
      active = false;
    };
  }, [closure.fecha, realtimeReloadKey, supabase]);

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
      const { data, error } = await supabase.storage
        .from("comandas-pdfs")
        .createSignedUrls(missing, 3600);
      if (!active) return;
      if (error || !data) {
        setPdfError(`No se pudieron cargar las fotos: ${error?.message ?? "Respuesta inválida."}`);
        return;
      }
      const nextMap: Record<string, string> = {};
      data.forEach((entry, idx) => {
        const pathKey = missing[idx];
        if (pathKey && entry.signedUrl) {
          nextMap[pathKey] = entry.signedUrl;
        } else {
          setPdfError(`No se pudo cargar la foto ${pathKey ?? idx + 1}.`);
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

  async function handleDismissDetectedCancelled() {
    const targetDate = closure.fecha;
    setDetectedCancelled([]);
    try {
      localStorage.removeItem(`lechique_cancelled_comandas_${targetDate}`);
    } catch {
      // Ignorar
    }
    await supabase
      .from("shift_comandas")
      .update({ cancelled_comandas: [] })
      .or(`fecha.eq.${targetDate},service_date.eq.${targetDate}`);
    onNotify("info", `Aviso de bajas de OpenTable descartado para ${targetDate}.`);
  }

  async function handleSyncComandas() {
    let rows = comandas.filter(
      (comanda) => (comanda.fecha || comanda.service_date) === closure.fecha
    );
    if (rows.length === 0) {
      const { data, error } = await supabase
        .from("shift_comandas")
        .select("*")
        .limit(500);
      if (error) {
        onNotify("error", error.message);
        return;
      }
      rows = unpackShiftComandasRows(
        (data as Array<Record<string, unknown>>) ?? [],
        closure.fecha
      ).filter(
        (comanda) => (comanda.fecha || comanda.service_date) === closure.fecha
      );
    }

    setPrintComandas(rows);
    const pax = rows.reduce((total, comanda) => total + (Number(comanda.pax) || 0), 0);
    setClosure((prev) => ({ ...prev, comensales_pax: pax }));
    onNotify(
      rows.length > 0 ? "info" : "error",
      rows.length > 0
        ? `Se sincronizaron ${rows.length} mesas (${pax} PAX) para ${closure.fecha}.`
        : `No hay mesas guardadas para ${closure.fecha}.`
    );
  }

  async function importOpenTableReservations(file: File, targetDate: string) {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch("/api/ai/parse-opentable", {
      method: "POST",
      body: formData,
    });
    const parsed = (await response.json()) as {
      error?: string;
      service_date?: string;
      reservations?: Array<{
        folio?: string;
        guest_name?: string;
        pax?: number;
        table_number?: string;
        reservation_time?: string;
        turno?: ShiftComanda["turno"];
        category?: string;
        room_number?: string;
        waiter?: string;
        discount_percent?: number;
        bebida?: string;
        bebida_monto?: number;
        barra?: string;
        vip_tags?: string[];
        allergies?: string;
        alergias_limpias?: string[];
        celebrations?: string;
        notes?: string;
      }>;
    };
    if (!response.ok) {
      throw new Error(parsed.error ?? "No se pudo analizar el PDF OpenTable.");
    }

    const reservations = (parsed.reservations ?? []).filter(
      (reservation) =>
        Boolean(reservation.guest_name?.trim()) &&
        Number(reservation.pax) > 0
    );
    if (reservations.length === 0) return 0;

    const { data: existingRow, error: existingError } = await supabase
      .from("shift_comandas")
      .select("*")
      .or(`fecha.eq.${targetDate},service_date.eq.${targetDate}`)
      .maybeSingle();
    if (existingError) throw new Error(existingError.message);
    if (existingRow && typeof existingRow.updated_at !== "string") {
      throw new Error("El turno no tiene una versión válida; no se puede importar.");
    }

    const rows = reservations.map((reservation, index) => {
      const hora = reservation.reservation_time || "18:00";
      const turno =
        reservation.turno ??
        (Number(hora.slice(0, 2)) < 17 || hora.startsWith("16")
          ? "comida"
          : "cena");
      const row = {
        fecha: targetDate,
        service_date: targetDate,
        turno,
        folio: reservation.folio || `OT-${targetDate.replaceAll("-", "").slice(2)}-${String(index + 1).padStart(2, "0")}`,
        mesa: reservation.table_number || "S/M",
        huesped: reservation.guest_name!.trim(),
        hora,
        categoria: reservation.category || "HUÉSPED XCARET",
        habitacion: reservation.room_number || null,
        mesero: reservation.waiter || null,
        descuento: Number(reservation.discount_percent) || 0,
        bebida: reservation.bebida || null,
        bebida_monto: Number(reservation.bebida_monto) || 0,
        barra: reservation.barra || null,
        vip_tags: reservation.vip_tags ?? [],
        celebraciones: reservation.celebrations || null,
        alergias_limpias:
          reservation.alergias_limpias ??
          (reservation.allergies ? [reservation.allergies] : []),
        pax: Math.round(Number(reservation.pax)),
        estado: "pendiente",
        origen: "pdf_import",
        pdf_nombre: file.name,
        notas: reservation.notes || null,
        created_by: profile.id,
        updated_by: profile.id,
      };
      return { ...row, payload: row };
    });
    const existing = unpackShiftComandasRows(
      existingRow ? [existingRow] : [],
      targetDate
    ).filter((item) => (item.fecha || item.service_date) === targetDate);
    const incoming = rows
      .map((row) =>
        normalizeComandaItem(row as Record<string, unknown>, targetDate)
      )
      .filter((item): item is NonNullable<typeof item> => item !== null);
    const normalizeName = (value: string) =>
      value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const merged = incoming.map((item) => {
      const match = existing.find((old) =>
        normalizeName(old.huesped) === normalizeName(item.huesped) ||
        (old.hora === item.hora &&
          normalizeName(old.huesped).split(/\s+/).at(-1) === normalizeName(item.huesped).split(/\s+/).at(-1))
      );
      if (!match) return item;
      return {
        ...item,
        id: match.id,
        mesa:
          match.mesa && !["S/M", "S/N", "SN", ""].includes(match.mesa.toUpperCase())
            ? match.mesa
            : item.mesa,
        pax: match.pax || item.pax,
        celebraciones: match.celebraciones || item.celebraciones,
        notas: match.notas || item.notas,
        estado: match.estado,
        dessert_board: match.dessert_board,
      };
    });
    for (const manual of existing.filter(
      (item) => item.isManual === true || item.origen === "manual"
    )) {
      if (!merged.some((item) => item.id === manual.id)) merged.push(manual);
    }
    const saveResult = await saveShiftComandasToCloud(
      supabase,
      targetDate,
      merged,
      { expectedVersion: existingRow?.updated_at ?? null, updatedBy: profile.id, updatedByName: profile.nombre }
    );
    if (saveResult.error) throw new Error(saveResult.error);
    saveLocalComandasForDate(targetDate, merged);
    setPrintComandas(merged);
    return merged.length;
  }

  async function handlePdfAutocomplete(file: File | null) {
    if (!file) return;
    setUploadingPdf(true);
    setPdfError(null);
    setPdfBanner(null);
    try {
      const clientTz = getClientTimeZone();
      const clientDate = getTodayInTimeZone(clientTz);
      const formData = new FormData();
      formData.append("file", file);
      formData.append("clientTimeZone", clientTz);
      formData.append("clientLocalDate", clientDate);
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
        is_opentable?: boolean;
        waiter_assignments?: WaiterAssignment[];
      };

      if (!res.ok) {
        const errMsg = json.error ?? "No se pudo leer el PDF de cierre.";
        setPdfError(errMsg);
        onNotify("error", errMsg);
        return;
      }

      const targetDate =
        (json.service_date && /^\d{4}-\d{2}-\d{2}$/.test(json.service_date)
          ? json.service_date
          : closure.fecha);

      if (json.is_opentable) {
        await importOpenTableReservations(file, targetDate);
      }

      if (targetDate !== closure.fecha) {
        skipNextLoadForDateRef.current = targetDate;
        onFechaChange?.(targetDate);
      }

      let waiterSyncError: string | null = null;
      if (Array.isArray(json.waiter_assignments) && json.waiter_assignments.length > 0) {
        const result = await syncWaitersToShiftComandas(
          supabase,
          targetDate,
          json.waiter_assignments
        );
        waiterSyncError = result.error;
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

      const okMsg = `Cierre cargado para ${targetDate} (PAX: ${paxTotales}, Alimentos: $${alimentos.toLocaleString(
        "es-MX"
      )}, Bebidas: $${bebidas.toLocaleString(
        "es-MX"
      )}, Total: $${(totalGeneral || alimentos + bebidas).toLocaleString("es-MX")}).`;
      setPdfBanner(okMsg);
      if (waiterSyncError) {
        const warning = `No se sincronizaron los meseros: ${waiterSyncError}`;
        setPdfError(warning);
        onNotify("error", warning);
      } else {
        onNotify("info", okMsg);
      }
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
          batch.map(async (rawFile, bIdx) => {
            const file = await compressEvidenceImage(rawFile);
            const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
            const path = `evidencia/${closure.fecha}/${Date.now()}_${i + bIdx}_${safeName}`;
            const { error } = await supabase.storage
              .from("comandas-pdfs")
              .upload(path, file, { upsert: false });

            if (error) {
              throw new Error(`${rawFile.name}: ${error.message}`);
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

  async function loadTimingSummary(targetDate: string): Promise<TableTimingsSummary> {
    const result = await supabase.from("shift_comandas").select("*")
      .or(`fecha.eq.${targetDate},service_date.eq.${targetDate}`).maybeSingle();
    if (result.error) throw new Error(result.error.message);
    if (!result.data) return summarizeTableTimings([], {});
    return summarizeTableTimings(
      unpackShiftComandasRows([result.data], targetDate),
      ((result.data as Record<string, unknown>).table_timers ?? {}) as Record<string, TableTimer>
    );
  }

  async function handleSaveClosure() {
    setSaving(true);
    setPdfError(null);
    try {
      const schemaCheck = await supabase.from("daily_closures").select("table_timings_summary").limit(1);
      if (schemaCheck.error) throw new Error(schemaCheck.error.message);
      const tableTimingsSummary = await loadTimingSummary(closure.fecha);
      const photos = parseEvidencePhotos(
        closure.evidence_photos,
        closure.evidencia_url
      );
      const payload = {
        fecha: closure.fecha,
        service_date: closure.fecha,
        shift_date: closure.fecha,
        fecha_cierre: closure.fecha,
        fecha_servicio: closure.fecha,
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
        table_timings_summary: tableTimingsSummary,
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
          table_timings_summary: tableTimingsSummary,
          bitacora: String(closure.bitacora ?? ""),
          privadoExtra,
          totalGeneralOverride,
          evidence_photos: photos,
        },
        created_by: profile.id,
        updated_at: new Date().toISOString(),
      };

      let targetId = isAdmin && loadedClosureId ? loadedClosureId : null;

      if (targetId && loadedClosureDate && loadedClosureDate !== closure.fecha) {
        const { data: conflict, error: conflictError } = await supabase
          .from("daily_closures")
          .select("id")
          .eq("fecha", closure.fecha)
          .neq("id", targetId)
          .maybeSingle();
        if (conflictError) throw new Error(conflictError.message);
        if (conflict?.id) throw new Error("Ya existe un cierre en la fecha seleccionada. No se eliminó ni se sobrescribió.");
      }

      if (!targetId) {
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
        targetId = existing?.id ?? null;
      }

      const writeRes = targetId
        ? await safeSupabaseWrite(supabase, {
            table: "daily_closures",
            operation: "update",
            payload,
            matchColumn: "id",
            matchValue: targetId,
            select: "id",
          })
        : await safeSupabaseWrite(supabase, {
            table: "daily_closures",
            operation: "insert",
            payload,
            select: "id",
          });

      if (writeRes.error) {
        setPdfError(writeRes.error);
        onNotify("error", writeRes.error);
        return;
      }

      const savedRows = Array.isArray(writeRes.data)
        ? (writeRes.data as Array<{ id?: string }>)
        : [];
      const savedId = targetId ?? savedRows[0]?.id ?? null;
      setLoadedClosureId(savedId);
      const savedClosure = { ...closure, ...(savedId ? { id: savedId } : {}) };
      setClosure(savedClosure);
      serverSnapshotRef.current = JSON.stringify({
        closure: savedClosure,
        privadoExtra,
        totalGeneralOverride,
      });
      setRealtimeConflict(false);
      broadcastCashClosureSync(supabase, closure.fecha, "cierre");

      try {
        if (loadedClosureDate) {
          localStorage.removeItem(`lechique_closure_draft_${loadedClosureDate}`);
        }
        localStorage.removeItem(`lechique_closure_draft_${closure.fecha}`);
      } catch {
        // Ignorar errores de localStorage
      }

      if (loadedClosureDate && loadedClosureDate !== closure.fecha) {
        skipNextLoadForDateRef.current = closure.fecha;
        onFechaChange?.(closure.fecha);
      }
      setLoadedClosureDate(closure.fecha);

      await onAudit("daily_closure.saved", savedId, {
        fecha: closure.fecha,
        comensales_pax: closure.comensales_pax,
        venta_total: kpis.ventaTotal,
        photos_count: photos.length,
      });
      onNotify("info", `Cierre diario (${closure.fecha}) guardado en nube.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo guardar el cierre.";
      setPdfError(message);
      onNotify("error", message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCurrentClosure() {
    if (!isAdmin || !loadedClosureId) return;
    if (
      !window.confirm(
        `¿Eliminar definitivamente el cierre diario del ${closure.fecha}?`
      )
    ) {
      return;
    }
    setDeleting(true);
    try {
      const { error } = await supabase
        .from("daily_closures")
        .delete()
        .eq("id", loadedClosureId);
      if (error) {
        onNotify("error", error.message);
        return;
      }
      try {
        localStorage.removeItem(`lechique_closure_draft_${closure.fecha}`);
      } catch {
        // Ignorar
      }
      setLoadedClosureId(null);
      setLoadedClosureDate(null);
      setPrivadoExtra(0);
      setTotalGeneralOverride(null);
      const resetClosure = emptyClosure(closure.fecha);
      setClosure(resetClosure);
      serverSnapshotRef.current = JSON.stringify({
        closure: resetClosure,
        privadoExtra: 0,
        totalGeneralOverride: null,
      });
      setRealtimeConflict(false);
      onNotify("info", `Cierre diario (${closure.fecha}) eliminado.`);
    } finally {
      setDeleting(false);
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
    try {
      const tableTimingsSummary = await loadTimingSummary(closure.fecha);
      const { exportOfficialClosurePdf } = await import(
        "@/lib/closurePdfExport"
      );
      const photos = parseEvidencePhotos(
        closure.evidence_photos,
        closure.evidencia_url
      );
      await exportOfficialClosurePdf({
        supabase,
        closure: {
          id: loadedClosureId ?? undefined,
          date: closure.fecha,
          alimentos: kpis.alimentosNeto,
          bebidas: kpis.bebidasNeto,
          privado: privadoExtra,
          total: kpis.ventaTotal,
          pax: Number(closure.comensales_pax) || 0,
          cancelaciones: Number(closure.no_shows) || 0,
          ocupacion: Number(closure.ocupacion_pct) || 0,
          cocineros_a: Number(closure.cocineros_a) || 0,
          cocineros_b: Number(closure.cocineros_b) || 0,
          cocineros_c: Number(closure.cocineros_c) || 0,
          chef: String(closure.chef_turno ?? ""),
          gerente: String(closure.gerente_turno ?? ""),
          bitacora: String(closure.bitacora ?? ""),
          photos,
          updated_at: new Date().toISOString(),
          raw: { table_timings_summary: tableTimingsSummary },
        },
        includePhotos: includePhotosInPdf && photos.length > 0,
        fallbackComandas: comandas,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "No se pudo preparar el PDF.";
      setPdfError(message);
      onNotify("error", message);
    } finally {
      setPreparingPrint(false);
    }
  }

  function handleOpenRecentClosure(item: NormalizedClosure) {
    skipNextLoadForDateRef.current = item.date;
    setClosure({
      ...emptyClosure(item.date),
      id: item.id,
      fecha: item.date,
      comensales_pax: item.pax,
      venta_alimentos: item.alimentos,
      venta_bebidas: item.bebidas,
      no_shows: item.cancelaciones,
      ocupacion_pct: item.ocupacion,
      cocineros_a: item.cocineros_a,
      cocineros_b: item.cocineros_b,
      cocineros_c: item.cocineros_c,
      chef_turno: item.chef,
      gerente_turno: item.gerente,
      bitacora: item.bitacora,
      evidence_photos: item.photos,
      evidencia_url: item.photos[0] ?? null,
    });
    setLoadedClosureId(item.id ?? null);
    setLoadedClosureDate(item.date);
    setPrivadoExtra(item.privado);
    setTotalGeneralOverride(item.total > 0 ? item.total : null);
    onFechaChange?.(item.date);
  }

  return (
    <div className="space-y-4">
      {/* Barra superior de acciones del Cierre */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full chip-ready px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>OpenTable listo: {comandas.length} mesas</span>
          </span>

          <label className="transition-studio min-h-9 rounded-full border border-line bg-surface-2 text-ink px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-track inline-flex items-center gap-2 cursor-pointer">
            {uploadingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileUp className="h-3.5 w-3.5 text-accent" />
            )}
            <span>
              {uploadingPdf
                ? "Analizando cierre..."
                : "Autocompletar PDF"}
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
          <button
            type="button"
            onClick={() => void handleSyncComandas()}
            className="transition-studio min-h-9 rounded-full border border-line bg-white text-ink px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-surface-2 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Sincronizar</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {evidenceList.length > 0 && (
            <label className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1.5 font-mono text-[10px] text-ink-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includePhotosInPdf}
                onChange={(e) => setIncludePhotosInPdf(e.target.checked)}
                className="accent-[#18181B]"
              />
              <span>Incluir fotos ({evidenceList.length})</span>
            </label>
          )}

          <button
            type="button"
            disabled={preparingPrint}
            onClick={() => void handlePrintOfficialReport()}
            className="transition-studio min-h-10 rounded-full border border-line bg-white text-ink font-semibold px-4 py-2 font-mono text-[10px] uppercase tracking-wider hover:bg-surface-2 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
          >
            {preparingPrint ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Printer className="h-3.5 w-3.5" />
            )}
            <span>
              {preparingPrint
                ? "Preparando PDF..."
                : "Imprimir PDF Oficial"}
            </span>
          </button>

          {isAdmin && loadedClosureId && (
            <button
              type="button"
              disabled={deleting || saving}
              onClick={() => void handleDeleteCurrentClosure()}
              className="transition-studio min-h-10 rounded-full border border-rose-200 bg-rose-50 text-rose-800 font-semibold px-3.5 py-2 font-mono text-[10px] uppercase tracking-wider hover:bg-rose-100 disabled:opacity-50 flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{deleting ? "Eliminando..." : "Eliminar"}</span>
            </button>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveClosure()}
            className="transition-studio min-h-10 rounded-full bg-accent-bright text-white font-semibold px-5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-[#BE123C] disabled:opacity-50 shadow-xs flex items-center gap-1.5 cursor-pointer"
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
      {realtimeConflict && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <span>Se recibieron cambios de otro dispositivo. Tu borrador local se conserva; guárdalo explícitamente o cárgalo desde la nube.</span>
          <button type="button" onClick={() => {
            if (!window.confirm("¿Descartar tu borrador local y cargar la versión remota?")) return;
            try {
              localStorage.removeItem(`lechique_closure_draft_${closure.fecha}`);
              setRealtimeConflict(false);
              setRealtimeReloadKey((current) => current + 1);
            } catch (error) {
              setPdfError(error instanceof Error ? error.message : "No se pudo descartar el borrador local.");
            }
          }} className="min-h-9 rounded-lg border border-amber-400 bg-white px-3 font-semibold">
            Cargar versión remota
          </button>
        </div>
      )}

      {realtimeError && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{realtimeError}</p>}
      {pdfError && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-900 flex items-center gap-2 print:hidden">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>{pdfError}</span>
        </div>
      )}

      {/* Barra compacta de cierres guardados recientes */}
      {recentClosures.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2 print:hidden">
          <span className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] mr-1">
            Cierres guardados recientes:
          </span>
          {recentClosures.map((rc) => {
            const activeChip =
              loadedClosureId ? rc.id === loadedClosureId : rc.date === closure.fecha;
            return (
              <button
                key={rc.id ?? rc.date}
                type="button"
                onClick={() => handleOpenRecentClosure(rc)}
                className={`rounded-full px-2.5 py-1 font-mono text-[10px] transition-colors cursor-pointer border ${
                  activeChip
                    ? "bg-[#18181B] text-white border-[#18181B]"
                    : "bg-white text-[#18181B] border-[#E7E5DE] hover:border-[#18181B]"
                }`}
              >
                {formatShortDateEs(rc.date)} · ${rc.total.toLocaleString("es-MX")}
              </button>
            );
          })}
        </div>
      )}

      {/* Barra de Cuadre en Vivo: Caja del Turno <-> Cierre Diario */}
      {cashSummary && cashSummary.hasData && (() => {
        const diffAlim = Math.round((kpis.alimentosNeto - cashSummary.alimentos) * 100) / 100;
        const diffBeb = Math.round((kpis.bebidasNeto - cashSummary.bebidas) * 100) / 100;
        const diffPax = (Number(closure.comensales_pax) || 0) - cashSummary.pax;
        const diffTotal = Math.round((kpis.ventaTotal - cashSummary.totalGeneral) * 100) / 100;
        const isExact =
          Math.abs(diffAlim) < 1 &&
          Math.abs(diffBeb) < 1 &&
          diffPax === 0;

        return (
          <div
            className={`rounded-2xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 print:hidden ${
              isExact
                ? "border-emerald-200 bg-emerald-50/60 text-emerald-950"
                : "border-amber-300 bg-amber-50/75 text-amber-950"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <CheckCircle2
                className={`h-4 w-4 shrink-0 ${
                  isExact ? "text-emerald-600" : "text-amber-600"
                }`}
              />
              <span className="font-semibold">
                {isExact
                  ? "Sincronizado con Caja del Turno \u00b7 Cuadre exacto"
                  : "Diferencia detectada frente a Caja del Turno"}
              </span>
              <span className="font-mono text-[11px] opacity-85">
                Caja: {cashSummary.pax} PAX &middot; Alim {formatMoney(cashSummary.alimentos)} &middot; Beb {formatMoney(cashSummary.bebidas)} &middot; Total {formatMoney(cashSummary.totalGeneral)}
              </span>
              {!isExact && (
                <span className="rounded-full bg-white border border-amber-300 px-2.5 py-0.5 font-mono text-[10px] font-bold text-amber-900">
                  {[
                    diffPax !== 0 ? `PAX ${diffPax > 0 ? "+" : ""}${diffPax}` : "",
                    Math.abs(diffAlim) >= 1 ? `Alim ${diffAlim > 0 ? "+" : ""}${formatMoney(diffAlim)}` : "",
                    Math.abs(diffBeb) >= 1 ? `Beb ${diffBeb > 0 ? "+" : ""}${formatMoney(diffBeb)}` : "",
                    Math.abs(diffTotal) >= 1 ? `Total ${diffTotal > 0 ? "+" : ""}${formatMoney(diffTotal)}` : "",
                  ]
                    .filter(Boolean)
                    .join(" \u00b7 ")}
                </span>
              )}
            </div>

            {!isExact && (
              <button
                type="button"
                onClick={() => {
                  setClosure((prev) => ({
                    ...prev,
                    comensales_pax: cashSummary.pax,
                    venta_alimentos: cashSummary.alimentos,
                    venta_bebidas: cashSummary.bebidas,
                    no_shows: Math.max(
                      Number(prev.no_shows) || 0,
                      cashSummary.cancelaciones + cashSummary.noShows
                    ),
                  }));
                  if (cashSummary.privado > 0) setPrivadoExtra(cashSummary.privado);
                  setTotalGeneralOverride(
                    cashSummary.totalGeneral > 0 ? cashSummary.totalGeneral : null
                  );
                  onNotify(
                    "info",
                    `Totales sincronizados desde Caja del Turno (${cashSummary.pax} PAX). Pulsa "Guardar Cierre Diario" para confirmar.`
                  );
                }}
                className="touch-manipulation shrink-0 rounded-full bg-[#18181B] px-3.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-white hover:bg-[#27272A] cursor-pointer"
              >
                Traer totales de Caja
              </button>
            )}
          </div>
        );
      })()}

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

      {/* Layout de 2 columnas en escritorio: Izquierda KPIs + Brigada | Derecha Tiempos + Bitácora + Galería */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start print:hidden">
        {/* Columna Izquierda (7 cols): KPIs financieros/operativos + Brigada */}
        <div className="xl:col-span-7 space-y-4">
          {/* Costo real de almacén */}
          <div className="card-studio p-4 text-xs space-y-1">
            <h3 className="label-mono font-semibold text-ink">Costo real de almacén</h3>
            {warehouseRealtimeError && <p role="alert" className="text-rose-800">{warehouseRealtimeError}</p>}
            {warehouseCost?.date !== closure.fecha ? <p className="text-muted">Cargando costo de pedidos...</p>
              : warehouseCost.error ? <p role="alert" className="text-rose-800">{warehouseCost.error}</p>
              : warehouseCost.value && (() => {
                const cost = warehouseCost.value;
                const budget = warehouseCostBudget(cost, Number(closure.comensales_pax) || 0);
                return (
                  <div className="space-y-0.5 text-ink-2 font-mono tabular-nums">
                    <p>Recibido prorrateado: <strong className="text-ink">{cost.amount === null ? "Pendiente" : formatMoney(cost.amount)}</strong> · Presupuesto: <strong className="text-ink">{formatMoney(budget.budget)}</strong> ($1,400 × PAX)</p>
                    <p>Saldo: <strong className="text-ink">{budget.balance === null ? "Pendiente" : formatMoney(budget.balance)}</strong> · {cost.orderCount} pedido(s) con cobertura</p>
                    {cost.incompleteCount > 0 && <p className="text-amber-900 font-sans font-medium">{cost.incompleteCount} pedido(s) tienen importes recibidos pendientes.</p>}
                  </div>
                );
              })()}
          </div>

          {/* Campos numéricos con controles - / + y Brigada */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 card-studio p-5">
        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
            Fecha del Cierre
          </label>
          <input
            type="date"
            disabled={!isAdmin}
            title={isAdmin ? "Cambiar la fecha de este cierre (Admin)" : "La fecha activa se cambia desde el selector superior"}
            value={closure.fecha}
            onChange={(e) => {
              const nextDate = e.target.value;
              if (isAdmin && loadedClosureId) {
                skipNextLoadForDateRef.current = nextDate;
                setClosure((prev) => ({ ...prev, fecha: nextDate }));
              } else {
                setClosure((prev) => ({ ...prev, fecha: nextDate }));
                onFechaChange?.(nextDate);
              }
            }}
            className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 disabled:cursor-not-allowed disabled:text-[#52525B]"
          />
          {isAdmin && loadedClosureId && loadedClosureDate && loadedClosureDate !== closure.fecha && (
            <p className="text-[10px] font-mono text-amber-700">
              Al guardar, este cierre y sus fotos se moverán de {loadedClosureDate} a {closure.fecha}.
            </p>
          )}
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

        {detectedCancelled.length > 0 && (() => {
          const isApplied = Number(closure.no_shows) === detectedCancelled.length;
          return (
            <div className="col-span-full rounded-xl border border-rose-200 bg-rose-50/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-rose-800">
                  Bajas detectadas entre versiones del PDF OpenTable: {detectedCancelled.length} mesas (
                  {detectedCancelled.reduce((sum, item) => sum + (Number(item.pax) || 0), 0)} PAX)
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setClosure((prev) => ({
                        ...prev,
                        no_shows: detectedCancelled.length,
                      }));
                      onNotify(
                        "info",
                        `Se aplicaron ${detectedCancelled.length} cancelaciones al cierre. Pulsa "Guardar Cierre Diario" para guardar en la nube.`
                      );
                    }}
                    className={`cursor-pointer rounded-full border px-3 py-1 text-[10px] font-bold transition-colors ${
                      isApplied
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-rose-300 bg-white text-rose-700 hover:bg-rose-100"
                    }`}
                  >
                    {isApplied ? `\u2713 Aplicado (${detectedCancelled.length})` : `Aplicar (${detectedCancelled.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDismissDetectedCancelled()}
                    title="Ocultar y limpiar estas bajas si no fueron cancelaciones reales"
                    className="cursor-pointer rounded-full border border-slate-300 bg-white px-2.5 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-100"
                  >
                    Descartar
                  </button>
                </div>
              </div>
              <div className="mt-2 grid gap-1 text-[10px] text-rose-700 sm:grid-cols-2">
                {detectedCancelled.slice(0, 8).map((item) => {
                  const cleanLabel = resolveCleanTicketSurname(
                    `${item.nombre ?? ""} ${item.apellido ?? ""}`.trim()
                  );
                  return (
                    <p key={item.id}>
                      {cleanLabel} &middot; {item.hora || "&mdash;"} &middot; {item.pax} PAX
                      {item.habitacion ? ` \u00b7 Hab ${item.habitacion}` : ""}
                    </p>
                  );
                })}
              </div>
            </div>
          );
        })()}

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
            className="w-full rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 disabled:cursor-not-allowed disabled:text-[#52525B]"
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
        </div>

        {/* Columna Derecha (5 cols): Resumen de tiempos + Bitácora + Galería compacta */}
        <div className="xl:col-span-5 space-y-4">
          {timerState.fecha === closure.fecha && !timerState.error ? (
            <TableTimingsSummaryView summary={liveTimings} showDetails={false} />
          ) : (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              {timerState.error || "Selecciona la fecha del cierre para consultar los tiempos."}
            </p>
          )}

          <div className="card-studio p-4 space-y-2">
            <label className="block label-mono font-semibold text-ink">
              Bitácora de Turno
            </label>
            <textarea
              rows={5}
              value={closure.bitacora}
              onChange={(e) =>
                setClosure((prev) => ({ ...prev, bitacora: e.target.value }))
              }
              placeholder="Incidencias, VIPs, comentarios de cocina o sala..."
              className="w-full rounded-xl border border-line bg-surface-2 text-ink placeholder:text-muted p-3 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-ink/15"
            />
          </div>

          <div className="card-studio p-4 flex flex-col justify-between gap-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="label-mono font-semibold text-ink">
                  Evidencia Fotográfica
                </p>
                <span className="rounded-full bg-surface-2 border border-line px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-ink">
                  {evidenceList.length} foto{evidenceList.length === 1 ? "" : "s"}
                </span>
              </div>
              <p className="text-xs text-muted">
                Selecciona múltiples fotos (10+) en el bucket{" "}
                <code className="font-mono text-ink">comandas-pdfs</code>.
              </p>

              {evidenceList.length > 0 && (
                <div className="grid grid-cols-4 gap-2 pt-1 max-h-48 overflow-y-auto pr-1">
                  {evidenceList.map((path, idx) => {
                    const thumbUrl = signedPhotoUrls[path];
                    return (
                      <div
                        key={`${path}-${idx}`}
                        className="relative group aspect-square rounded-xl border border-line bg-surface-2 overflow-hidden"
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
                          <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-muted">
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

            <label className="transition-studio min-h-10 rounded-full border border-line bg-surface-2 text-ink px-4 py-2 font-mono text-[11px] font-semibold uppercase tracking-wider hover:bg-ink hover:text-white flex items-center justify-center gap-2 cursor-pointer">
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
      </div>

      {/* Formato oficial imprimible: Cierre_Le_Chique_DD_MM_YYYY.pdf */}
      <div
        ref={printSectionRef}
        className="hidden print:block bg-white text-[#18181B] text-[10pt] leading-snug"
      >
        {/* 1. Cabecera ejecutiva de 3 bloques */}
        <div className="grid grid-cols-[22%_56%_22%] items-center border-[1.5px] border-[#18181B] mb-[10px]">
          <div className="p-2 border-r border-[#18181B] flex items-center justify-center bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={logoDataUrl}
              alt="Le Chique"
              className={`h-[54px] w-auto object-contain ${
                logoDataUrl.startsWith("data:") ? "" : "brightness-0"
              }`}
            />
          </div>
          <div className="p-2 border-r border-[#18181B] text-center">
            <p className="text-[9pt] tracking-[0.22em] text-neutral-600 uppercase font-semibold">
              OPERACIÓN
            </p>
            <p className="text-[18pt] font-bold tracking-wide text-[#18181B] leading-tight">
              LE CHIQUE
            </p>
          </div>
          <div className="p-2 text-center font-mono text-[9.5pt] font-bold tracking-[0.18em] leading-tight text-[#18181B] uppercase">
            <p>HOTEL</p>
            <p>XCARET</p>
            <p>ARTE</p>
          </div>
        </div>

        {/* 2. Tabla 1: Indicadores Financieros (4 columnas) */}
        <table className="w-full border-collapse border border-[#D4D4D8] text-[9.5pt]">
          <tbody>
            <tr>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1 w-[18%]">
                FECHA:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono font-bold w-[32%]">
                {formatDmy(closure.fecha)}
              </td>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1 w-[22%]">
                VENTA ALIMENTOS:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono text-right tabular-nums w-[28%]">
                {formatMoney(kpis.alimentosNeto)}
              </td>
            </tr>
            <tr>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                COMENSALES:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono font-bold">
                {closure.comensales_pax}
              </td>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                VENTA BEBIDAS:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono text-right tabular-nums">
                {formatMoney(kpis.bebidasNeto)}
              </td>
            </tr>
            <tr>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                NO SHOWS:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono font-bold">
                {closure.no_shows > 0 ? closure.no_shows : ""}
              </td>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                TOTAL VENTA:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono text-right tabular-nums font-bold text-[10.5pt]">
                {formatMoney(kpis.ventaTotal)}
              </td>
            </tr>
            <tr>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                T. PROMEDIO:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono tabular-nums">
                {formatMoney(kpis.ticketPromedio)}
              </td>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                OCUPACIÓN:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono text-right tabular-nums">
                {Number(closure.ocupacion_pct || 0)}%
              </td>
            </tr>
          </tbody>
        </table>

        {/* Tabla 2: Personal de Operación (separada por 8px) */}
        <table className="w-full border-collapse border border-[#D4D4D8] text-[9.5pt] mt-[8px] mb-[10px]">
          <tbody>
            <tr>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1 w-[18%]">
                CHEF EN TURNO:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-semibold uppercase w-[32%]">
                {closure.chef_turno || ""}
              </td>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1 w-[22%]">
                GERENTE:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-semibold uppercase w-[28%]">
                {closure.gerente_turno || ""}
              </td>
            </tr>
            <tr>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                COCINEROS A:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono">
                {closure.cocineros_a}
              </td>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                COCINEROS B:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono">
                {closure.cocineros_b}
              </td>
            </tr>
            <tr>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                COCINEROS C:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1 font-mono">
                {closure.cocineros_c}
              </td>
              <td className="border border-[#D4D4D8] bg-[#F6F5F0] font-semibold px-2.5 py-1">
                OBSERVACIONES:
              </td>
              <td className="border border-[#D4D4D8] px-2.5 py-1">
                {[
                  privadoExtra > 0 ? `Privado ${formatMoney(privadoExtra)}` : "",
                  closure.bitacora?.trim() || "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </td>
            </tr>
          </tbody>
        </table>

        {/* 3. Tabla de mesas del turno */}
        <table className="w-full border-collapse border border-[#E4E4E7] text-[9pt]">
          <thead className="print:table-header-group">
            <tr className="bg-[#18181B] text-white font-semibold uppercase text-[8.5pt] tracking-[0.08em]">
              <th className="border border-[#18181B] px-2 py-1.5 text-left w-[13%]">
                MESA / HORA
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-left w-[15%]">
                HUÉSPED
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-center w-[8%]">
                HAB.
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-center w-[5%]">
                PAX
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-center w-[6%]">
                DESC.
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-right w-[10%]">
                ALIMENTOS
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-left w-[15%]">
                CONCEPTO BEBIDA
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-left w-[9%]">
                MESERO
              </th>
              <th className="border border-[#18181B] px-2 py-1.5 text-left w-[19%]">
                CELEBRACIONES / COMENTARIOS
              </th>
            </tr>
          </thead>
          <tbody>
            {printComandas.length === 0 ? (
              <tr>
                <td
                  colSpan={9}
                  className="border border-[#E4E4E7] px-2 py-3 text-center text-neutral-500"
                >
                  Sin mesas registradas para {formatDmy(closure.fecha)}.
                </td>
              </tr>
            ) : (
              printComandas.map((c) => {
                const rawExtra = c as ShiftComanda & {
                  allergies?: string | null;
                  alergias?: string | null;
                  resolvedWaiter?: string;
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
                const comentarios = cleanTableComments(
                  c.categoria,
                  c.habitacion,
                  c.notas
                );
                const waiterName = capitalizeWaiterName(
                  rawExtra.resolvedWaiter || c.mesero || ""
                );
                const discountPercent = Math.max(
                  0,
                  Math.min(100, Number(c.descuento) || 0)
                );
                const foodAmount =
                  c.categoria?.toUpperCase() === "CORTESÍA"
                    ? 0
                    : Math.round(
                        c.pax * 3900 * (1 - discountPercent / 100)
                      );
                const beverageConcept = [c.bebida, c.barra]
                  .filter(Boolean)
                  .join(" + ");

                return (
                  <tr
                    key={c.id}
                    className="break-inside-avoid even:bg-[#FAFAFA]"
                  >
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top font-mono">
                      <p className="font-bold text-[#18181B]">M: {c.mesa}</p>
                      <p className="text-[8pt] text-neutral-500">
                        {c.hora || ""}
                      </p>
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top font-bold text-[9.5pt] text-[#18181B]">
                      {c.huesped}
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top text-center font-mono">
                      {c.habitacion || ""}
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top text-center font-mono font-bold text-[#18181B]">
                      {c.pax}
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top text-center font-mono">
                      {discountPercent}%
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top text-right font-mono">
                      {formatMoney(foodAmount)}
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top">
                      {beverageConcept}
                      {Number(c.bebida_monto) > 0 && (
                        <span className="block font-mono">
                          {formatMoney(Number(c.bebida_monto))}
                        </span>
                      )}
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top">
                      {waiterName}
                    </td>
                    <td className="border border-[#E4E4E7] px-2 py-1.5 align-top space-y-0.5">
                      {celeb && (
                        <p className="text-[#92400E] font-bold">
                          Celeb: {celeb}
                        </p>
                      )}
                      {obsText && (
                        <p className="text-[#B91C1C] font-bold">
                          Obs: {obsText}
                        </p>
                      )}
                      {comentarios && <p>Comentarios: {comentarios}</p>}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* 4. Evidencia fotográfica en cuadrícula grande 2x2 (4 fotos por página, sin pies de foto) */}
        {evidenceList.length > 0 &&
          chunkPhotosBy4(evidenceList).map((pagePhotos, pageIdx) => (
            <div
              key={`photo-page-${pageIdx}`}
              className="break-before-page pt-1 space-y-3"
            >
              {pageIdx === 0 && (
                <div className="border-b border-[#D4D4D8] pb-1.5 text-center">
                  <h2 className="font-bold text-[12pt] uppercase tracking-[0.14em] text-[#18181B]">
                    EVIDENCIA FOTOGRÁFICA DE CIERRE
                  </h2>
                </div>
              )}
              <div className="grid grid-cols-2 gap-[14px]">
                {pagePhotos.map((path, idx) => {
                  const url = signedPhotoUrls[path];
                  if (!url) return null;
                  return (
                    <div
                      key={`${path}-${idx}`}
                      className="break-inside-avoid overflow-hidden rounded-[4px] border border-[#D4D4D8]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={url}
                        alt={`Evidencia ${pageIdx * 4 + idx + 1}`}
                        className="h-[112mm] w-full object-cover"
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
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
