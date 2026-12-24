"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  AlertTriangle,
  Cloud,
  FileSpreadsheet,
  FileUp,
  Loader2,
  Minus,
  Plus,
  Printer,
  Radio,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { resolveCleanTicketSurname } from "@/lib/printTickets";
import {
  normalizeCashReportRow,
  unpackShiftComandasRows,
} from "@/lib/closureNormalizer";
import { getSupabaseClient } from "@/lib/supabase";
import { calculateCashTotals } from "@/lib/cashReportTotals";
import {
  broadcastCashClosureSync,
  buildCashRowsFromComandas,
} from "@/lib/cashClosureSync";
import { waitForPrintImages } from "@/lib/waitForPrintImages";
import { safeSupabaseWrite } from "@/lib/supabaseSafeWrite";
import {
  formatSafeDateEs,
  getClientTimeZone,
  getTodayInTimeZone,
} from "@/lib/timezone";
import { syncWaitersToShiftComandas } from "@/lib/waiterSync";
import { hasFullComandasAccess, TURNO_LABELS } from "@/lib/roles";
import {
  type CashCategoria,
  type CashExtraItem,
  type CancelledComanda,
  type CashMesaRow,
  type DailyCashReport,
  type ShiftComanda,
  type Turno,
  type UserProfile,
} from "@/types/ops";

interface ReporteCajaViewProps {
  profile: UserProfile;
  canEditModule?: boolean;
  fecha: string;
  /** Turno activo del topbar. 	odos no existe en daily_cash_reports, así que Caja opera sobre cena. */
  turno?: Turno | "todos";
  comandas: ShiftComanda[];
  onFechaChange?: (nextFecha: string) => void;
  onNotify: (type: "info" | "error", message: string) => void;
  onAudit: (
    action: string,
    entityId: string | null,
    details: Record<string, unknown>
  ) => Promise<void>;
}

function formatFechaEs(isoDate: string): string {
  return formatSafeDateEs(isoDate);
}

const CASH_CATEGORIAS: Array<{ value: CashCategoria; label: string }> = [
  { value: "HUESPED XCARET", label: "HUÉSPED XCARET" },
  { value: "PREFERENTE", label: "PREFERENTE" },
  { value: "EXTERNO", label: "EXTERNO" },
  { value: "CASA DE LA PLAYA", label: "CASA DE LA PLAYA" },
  { value: "CORTESIA", label: "CORTESÍA" },
  { value: "EVENTO", label: "EVENTO" },
];

const CATEGORY_RATES_STORAGE_KEY = "lechique_cash_category_rates";

const DEFAULT_CATEGORY_RATES: Record<CashCategoria, number> = {
  "HUESPED XCARET": 3900,
  PREFERENTE: 3900,
  EXTERNO: 3900,
  "CASA DE LA PLAYA": 3900,
  EVENTO: 3900,
  CORTESIA: 0,
};

function calculateFoodAmount(
  pax: number,
  categoria: CashCategoria,
  discountPercent: number,
  rates: Record<CashCategoria, number>
): number {
  if (categoria === "CORTESIA") return 0;
  const rate = Math.max(0, Number(rates[categoria] ?? 3900));
  const desc = Math.max(0, Math.min(100, Number(discountPercent) || 0));
  return Math.round(Math.max(0, Number(pax) || 0) * rate * (1 - desc / 100));
}

function mapApiCategoria(raw: string): CashCategoria {
  const norm = raw
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
  if (norm.includes("CORTESIA")) return "CORTESIA";
  if (norm.includes("EVENTO")) return "EVENTO";
  if (norm.includes("CASA DE LA PLAYA") || norm.includes("CDLP")) {
    return "CASA DE LA PLAYA";
  }
  if (norm.includes("EXTERNO")) return "EXTERNO";
  if (norm.includes("PREFERENTE")) return "PREFERENTE";
  return "HUESPED XCARET";
}

function csvCell(value: string | number): string {
  const str = String(value ?? "");
  return `"${str.replace(/"/g, '""')}"`;
}

function normalizeTextKey(value: string): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function emptyReport(fecha: string, turno: Turno): DailyCashReport {
  return {
    fecha,
    turno,
    mesas_data: [],
    maridajes: [],
    botellas: [],
    bar_premium: [],
    cargos_extra: { privado: 0, mesa_chef: 0, no_show: 0, cancelaciones: 0 },
    cortesias: [],
    pax_total: 0,
    total_alimentos: 0,
    total_bebidas: 0,
    total_general: 0,
  };
}

function buildDailyCashReport(raw: Record<string, unknown>, fecha: string, turno: Turno): DailyCashReport {
  const loaded = raw as unknown as DailyCashReport & {
    report_data?: {
      rows?: CashMesaRow[];
      maridajes?: CashExtraItem[];
      vinos?: CashExtraItem[];
      barPremium?: CashExtraItem[];
      cortesias?: CashExtraItem[];
      privado?: number;
      mesaChef?: number;
      noShow?: number;
      cancelaciones?: number;
    } | null;
  };
  const data = loaded.report_data;
  return {
    ...emptyReport(fecha, turno),
    ...loaded,
    fecha,
    turno,
    mesas_data: loaded.mesas_data ?? data?.rows ?? [],
    maridajes: loaded.maridajes ?? data?.maridajes ?? [],
    botellas: loaded.botellas ?? data?.vinos ?? [],
    bar_premium: loaded.bar_premium ?? data?.barPremium ?? [],
    cortesias: loaded.cortesias ?? data?.cortesias ?? [],
    cargos_extra: {
      privado: Number(loaded.cargos_extra?.privado ?? data?.privado ?? 0),
      mesa_chef: Number(loaded.cargos_extra?.mesa_chef ?? data?.mesaChef ?? 0),
      no_show: Number(loaded.cargos_extra?.no_show ?? data?.noShow ?? 0),
      cancelaciones: Number(loaded.cargos_extra?.cancelaciones ?? data?.cancelaciones ?? 0),
    },
  };
}

export function ReporteCajaView({
  profile,
  canEditModule,
  fecha,
  turno: topbarTurno,
  comandas,
  onFechaChange,
  onNotify,
  onAudit,
}: ReporteCajaViewProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const canUploadClosingPdf = canEditModule ?? hasFullComandasAccess(profile.role);
  const turno: Turno = topbarTurno && topbarTurno !== "todos" ? topbarTurno : "cena";
  const [showMoveDate, setShowMoveDate] = useState(false);
  const [report, setReport] = useState<DailyCashReport>(() =>
    emptyReport(fecha, "cena")
  );
  const reportRef = useRef(report);
  const syncedReportRef = useRef("");
  const saveStateRef = useRef<"idle" | "saving" | "saved">("idle");
  const [remoteConflict, setRemoteConflict] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle"
  );
  useEffect(() => { reportRef.current = report; }, [report]);
  useEffect(() => { saveStateRef.current = saveState; }, [saveState]);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [showRatesBar, setShowRatesBar] = useState(false);
  const [loadedReportId, setLoadedReportId] = useState<string | null>(null);
  const [detectedCancelled, setDetectedCancelled] = useState<CancelledComanda[]>([]);
  const [deletingReport, setDeletingReport] = useState(false);
  const isAdmin = profile.role === "admin";
  const [categoryRates, setCategoryRates] = useState<
    Record<CashCategoria, number>
  >(() => {
    if (typeof window === "undefined") return DEFAULT_CATEGORY_RATES;
    try {
      const raw = localStorage.getItem(CATEGORY_RATES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<
          Record<CashCategoria, number>
        >;
        return {
          ...DEFAULT_CATEGORY_RATES,
          ...parsed,
          CORTESIA: 0,
        };
      }
    } catch {
      // Ignorar errores de localStorage
    }
    return DEFAULT_CATEGORY_RATES;
  });
  const [pdfBanner, setPdfBanner] = useState<string | null>(null);
  const [pendingPdfLoad, setPendingPdfLoad] = useState<{
    targetDate: string;
    fileName: string;
    nextReport: DailyCashReport;
    reviewCount: number;
    cancelaciones: number;
    noShows: number;
    mismatchWarning: string | null;
  } | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const printRef = useRef<HTMLDivElement | null>(null);
  const loadedRef = useRef(false);
  const skipNextLoadForDateRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadCancelled() {
      let detected: CancelledComanda[] = [];
      try {
        const raw = localStorage.getItem(`lechique_cancelled_comandas_${fecha}`);
        const localParsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(localParsed)) detected = localParsed as CancelledComanda[];
      } catch {
        detected = [];
      }

      const { data, error } = await supabase
        .from("shift_comandas")
        .select("cancelled_comandas")
        .or(`fecha.eq.${fecha},service_date.eq.${fecha}`)
        .maybeSingle();
      if (!active) return;
      if (error) {
        onNotify("error", `No se pudieron consultar las cancelaciones: ${error.message}`);
        return;
      }
      const cloud = Array.isArray(data?.cancelled_comandas)
        ? data.cancelled_comandas as CancelledComanda[]
        : [];
      const merged = [...detected, ...cloud].filter((item, index, array) =>
        array.findIndex((other) =>
          normalizeTextKey(other.nombre) === normalizeTextKey(item.nombre) &&
          (other.hora || "") === (item.hora || "") &&
          (other.habitacion || "").toLowerCase() === (item.habitacion || "").toLowerCase()
        ) === index
      );
      setDetectedCancelled(merged);
      if (merged.length > 0) {
        setReport((prev) =>
          Number(prev.cargos_extra.cancelaciones ?? 0) === 0
            ? {
                ...prev,
                cargos_extra: {
                  ...prev.cargos_extra,
                  cancelaciones: merged.length,
                },
              }
            : prev
        );
      }
    }
    void loadCancelled();
    return () => { active = false; };
  }, [fecha, onNotify, supabase]);


  async function handleDismissDetectedCancelled() {
    setDetectedCancelled([]);
    try {
      localStorage.removeItem(`lechique_cancelled_comandas_${fecha}`);
    } catch {
      // Ignorar
    }
    await supabase
      .from("shift_comandas")
      .update({ cancelled_comandas: [] })
      .or(`fecha.eq.${fecha},service_date.eq.${fecha}`);
    onNotify("info", `Aviso de bajas de OpenTable descartado para ${fecha}.`);
  }

  function handleRateChange(cat: CashCategoria, value: number) {
    const cleanVal = cat === "CORTESIA" ? 0 : Math.max(0, Number(value) || 0);
    setCategoryRates((prev) => {
      const next = { ...prev, [cat]: cleanVal };
      try {
        localStorage.setItem(CATEGORY_RATES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignorar errores de cuota
      }
      return next;
    });
  }

  const totals = useMemo(() => calculateCashTotals(report), [report]);

  const loadCashReport = useCallback(async (preserveLocalChanges: boolean) => {
    if (preserveLocalChanges && (
      saveStateRef.current === "saving" ||
      JSON.stringify(reportRef.current) !== syncedReportRef.current
    )) {
      setRemoteConflict(true);
      return;
    }
    const { data: rowsData, error } = await supabase
      .from("daily_cash_reports")
      .select("*")
      .limit(200);
    if (error) {
      setSaveState("idle");
      if (preserveLocalChanges) setRemoteConflict(true);
      else onNotify("error", error.message);
      return;
    }
    const matched = (rowsData ?? [])
      .map((row) => normalizeCashReportRow(row as Record<string, unknown>))
      .find((row) => row.date === fecha && row.turno === turno);
    let nextReport = matched
      ? buildDailyCashReport(matched.raw, fecha, turno)
      : emptyReport(fecha, turno);

    if (!matched || nextReport.mesas_data.length === 0) {
      let sourceComandas = comandas.filter(
        (c) =>
          (c.fecha || c.service_date) === fecha &&
          (c.turno ? c.turno === turno : turno === "cena")
      );
      if (sourceComandas.length === 0) {
        const { data: shiftRows } = await supabase
          .from("shift_comandas")
          .select("*")
          .or(`fecha.eq.${fecha},service_date.eq.${fecha}`)
          .limit(500);
        if (shiftRows && shiftRows.length > 0) {
          sourceComandas = unpackShiftComandasRows(
            shiftRows as Array<Record<string, unknown>>,
            fecha
          ).filter(
            (c) =>
              (c.fecha || c.service_date) === fecha &&
              (c.turno ? c.turno === turno : turno === "cena")
          );
        }
      }
      if (sourceComandas.length > 0) {
        const built = buildCashRowsFromComandas(sourceComandas, categoryRates);
        nextReport = {
          ...nextReport,
          mesas_data: built.mesas,
          cargos_extra: {
            ...nextReport.cargos_extra,
            privado: Math.max(nextReport.cargos_extra.privado || 0, built.privadoCount),
            mesa_chef: Math.max(nextReport.cargos_extra.mesa_chef || 0, built.mesaChefCount),
          },
          pax_total: built.mesas.reduce((s, r) => s + (Number(r.pax) || 0), 0),
        };
      }
    }
    if (preserveLocalChanges && (
      saveStateRef.current === "saving" ||
      JSON.stringify(reportRef.current) !== syncedReportRef.current
    )) {
      setRemoteConflict(true);
      return;
    }
    setLoadedReportId(matched?.id ?? null);
    syncedReportRef.current = JSON.stringify(nextReport);
    reportRef.current = nextReport;
    setReport(nextReport);
    setRemoteConflict(false);
    loadedRef.current = true;
  }, [fecha, onNotify, supabase, turno]);

  useEffect(() => {
    if (skipNextLoadForDateRef.current === fecha) {
      skipNextLoadForDateRef.current = null;
      loadedRef.current = true;
      return;
    }
    loadedRef.current = false;
    setPdfBanner(null);
    void loadCashReport(false);
  }, [fecha, loadCashReport, turno]);

  useEffect(() => {
    let active = true;
    const channel = supabase.channel(`cash-report:${profile.id}:${fecha}:${turno}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "daily_cash_reports" }, () => {
        if (active) void loadCashReport(true);
      })
      .subscribe((status) => {
        if (active && status === "SUBSCRIBED") void loadCashReport(true);
        else if (active && (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED")) {
          onNotify("error", "No se pudo conectar la sincronización de caja.");
        }
      });
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [fecha, loadCashReport, onNotify, profile.id, supabase, turno]);

  const persistReport = useCallback(
    async (nextReport: DailyCashReport, manualSave = false) => {
      setSaveState("saving");
      const totals = calculateCashTotals(nextReport);
      const payload = {
        fecha: nextReport.fecha,
        service_date: nextReport.fecha,
        shift_date: nextReport.fecha,
        fecha_cierre: nextReport.fecha,
        fecha_servicio: nextReport.fecha,
        turno: nextReport.turno,
        mesas_data: nextReport.mesas_data,
        maridajes: nextReport.maridajes,
        botellas: nextReport.botellas,
        bar_premium: nextReport.bar_premium,
        cargos_extra: nextReport.cargos_extra,
        cortesias: nextReport.cortesias,
        pax_total: totals.paxTotal,
        total_alimentos: totals.totalAlimentos + totals.extrasTotal,
        total_bebidas: totals.totalBebidas,
        total_general: totals.totalGeneral,
        report_data: {
          service_date: nextReport.fecha,
          turno: nextReport.turno,
          rows: nextReport.mesas_data,
          maridajes: nextReport.maridajes,
          vinos: nextReport.botellas,
          barPremium: nextReport.bar_premium,
          cortesias: nextReport.cortesias,
          privado: nextReport.cargos_extra?.privado ?? 0,
          mesaChef: nextReport.cargos_extra?.mesa_chef ?? 0,
          noShow: nextReport.cargos_extra?.no_show ?? 0,
          cancelaciones: nextReport.cargos_extra?.cancelaciones ?? 0,
          totales: totals,
        },
        updated_by: profile.id,
        updated_at: new Date().toISOString(),
      };

      let targetId = isAdmin && loadedReportId ? loadedReportId : null;
      if (!targetId) {
        const { data: rowsData, error: findError } = await supabase
          .from("daily_cash_reports")
          .select("*")
          .limit(200);

        if (findError) {
          setSaveState("idle");
          onNotify("error", findError.message);
          return;
        }
        const match = ((rowsData ?? []) as Array<Record<string, unknown>>)
          .map(normalizeCashReportRow)
          .find((n) => n.date === nextReport.fecha && n.turno === nextReport.turno);
        targetId = match?.id ?? null;
      }

      const writeRes = targetId
        ? await safeSupabaseWrite(supabase, {
            table: "daily_cash_reports",
            operation: "update",
            payload,
            matchColumn: "id",
            matchValue: targetId,
            select: "id",
          })
        : await safeSupabaseWrite(supabase, {
            table: "daily_cash_reports",
            operation: "insert",
            payload,
            select: "id",
          });

      if (writeRes.error) {
        setSaveState("idle");
        onNotify("error", writeRes.error);
        return;
      }

      const savedRows = Array.isArray(writeRes.data)
        ? (writeRes.data as Array<{ id?: string }>)
        : [];
      if (!targetId && savedRows[0]?.id) {
        setLoadedReportId(savedRows[0].id);
      }

      setSaveState("saved");
      syncedReportRef.current = JSON.stringify(nextReport);
      broadcastCashClosureSync(supabase, nextReport.fecha, "caja");
      setRemoteConflict(false);
      if (manualSave) {
        await onAudit("daily_cash_report.saved", null, {
          fecha: nextReport.fecha,
          turno: nextReport.turno,
          pax_total: totals.paxTotal,
          cancelaciones: totals.cancelaciones,
          total_general: totals.totalGeneral,
        });
        onNotify(
          "info",
          `Reporte de Caja (${nextReport.fecha} · ${TURNO_LABELS[nextReport.turno]}) guardado en la nube.`
        );
      }
    },
    [
      isAdmin,
      loadedReportId,
      onAudit,
      onNotify,
      profile.id,
      supabase,
    ]
  );

  async function handleAdminMoveReportDate(nextDate: string) {
    if (!isAdmin || !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;
    if (loadedReportId) {
      const { error } = await safeSupabaseWrite(supabase, {
        table: "daily_cash_reports",
        operation: "update",
        payload: {
          fecha: nextDate,
          service_date: nextDate,
          shift_date: nextDate,
          fecha_cierre: nextDate,
          fecha_servicio: nextDate,
          updated_at: new Date().toISOString(),
        },
        matchColumn: "id",
        matchValue: loadedReportId,
      });
      if (error) {
        onNotify("error", error);
        return;
      }
      onNotify("info", `Reporte de caja movido a ${nextDate}.`);
    }
    skipNextLoadForDateRef.current = nextDate;
    setReport((prev) => ({ ...prev, fecha: nextDate }));
    onFechaChange?.(nextDate);
  }

  async function handleAdminDeleteReport() {
    if (!isAdmin || !loadedReportId) return;
    if (
      !window.confirm(
        `¿Eliminar el reporte de caja del ${report.fecha} (${TURNO_LABELS[report.turno]})?`
      )
    ) {
      return;
    }
    setDeletingReport(true);
    try {
      const { error } = await supabase
        .from("daily_cash_reports")
        .delete()
        .eq("id", loadedReportId);
      if (error) {
        onNotify("error", error.message);
        return;
      }
      setLoadedReportId(null);
      setReport(emptyReport(fecha, turno));
      onNotify("info", `Reporte de caja del ${report.fecha} eliminado.`);
    } finally {
      setDeletingReport(false);
    }
  }

  // Auto-guardado en vivo
  useEffect(() => {
    if (!canUploadClosingPdf || !loadedRef.current || remoteConflict ||
      JSON.stringify(report) === syncedReportRef.current) return;
    const timer = setTimeout(() => {
      void persistReport(report, false);
    }, 900);
    return () => clearTimeout(timer);
  }, [canUploadClosingPdf, remoteConflict, report, persistReport]);

  async function applyParsedReport(payload: {
    targetDate: string;
    fileName: string;
    nextReport: DailyCashReport;
    reviewCount: number;
    cancelaciones: number;
    noShows: number;
    mismatchWarning: string | null;
  }) {
    const {
      targetDate,
      fileName,
      nextReport,
      reviewCount,
      cancelaciones,
      noShows,
      mismatchWarning,
    } = payload;

    if (targetDate !== fecha) {
      skipNextLoadForDateRef.current = targetDate;
      onFechaChange?.(targetDate);
    }

    setReport(nextReport);
    setPendingPdfLoad(null);

    const waiterSync = await syncWaitersToShiftComandas(
      supabase,
      targetDate,
      nextReport.mesas_data.map((m) => ({
        table_number: m.mesa,
        guest_name: m.nombre_huesped,
        waiter: m.mesero,
      }))
    );

    const bannerText = `Cierre pre-llenado para ${formatFechaEs(
      targetDate
    )} desde ${fileName}. Revisa celdas en ámbar y guarda en la nube.${
      mismatchWarning ? ` ${mismatchWarning}` : ""
    }`;
    const syncWarning = waiterSync.error ? ` No se sincronizaron los meseros: ${waiterSync.error}` : "";
    setPdfBanner(`${bannerText}${syncWarning}`);

    await onAudit("daily_cash_report.pdf_loaded", null, {
      fecha: targetDate,
      turno,
      file_name: fileName,
      mesas_sentadas: nextReport.mesas_data.length,
      cancelaciones,
      no_show: noShows,
    });

    onNotify(
      waiterSync.error ? "error" : "info",
      `${bannerText}${
        reviewCount > 0 ? ` (${reviewCount} fila(s) en ámbar)` : ""
      }${syncWarning}`
    );
  }

  async function handleClosingPdfUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploadingPdf(true);
    try {
      const clientTz = getClientTimeZone();
      const clientDate = getTodayInTimeZone(clientTz);
      const formData = new FormData();
      formData.append("file", file);
      formData.append("categoryRates", JSON.stringify(categoryRates));
      formData.append("clientTimeZone", clientTz);
      formData.append("clientLocalDate", clientDate);
      const res = await fetch("/api/ai/parse-cash-opentable", {
        method: "POST",
        body: formData,
      });

      const json = (await res.json()) as {
        error?: string;
        service_date?: string;
        pax_mismatch_warning?: string | null;
        cancelaciones_count?: number;
        no_show_count?: number;
        reservations?: Array<{
          estado: "SENTADA" | "CANCELADA" | "NO_SHOW";
          categoria: string;
          guest_name: string;
          room_number: string;
          table_number: string;
          pax: number;
          waiter: string;
          discount_percent?: number;
          food_amount: number;
          beverage_items: Array<{
            category:
              | "MARIDAJE"
              | "BOTELLA"
              | "BAR_PREMIUM"
              | "CORTESIA"
              | "PRIVADO"
              | "MESA_CHEF"
              | "OTRO";
            description: string;
            quantity: number;
            amount: number;
          }>;
          beverage_total: number;
          beverage_concept: string;
          needs_review: boolean;
        }>;
      };

      if (!res.ok) {
        onNotify("error", json.error ?? "Error al analizar PDF de cierre.");
        return;
      }

      const reservations = json.reservations ?? [];
      const seated = reservations.filter((r) => r.estado === "SENTADA");

      const nextMesas: CashMesaRow[] = seated.map((r) => {
        const cat = mapApiCategoria(r.categoria);
        const paxVal = Number(r.pax) || 0;
        const discountVal =
          cat === "CORTESIA"
            ? 100
            : Math.max(
                0,
                Math.min(100, Math.round(Number(r.discount_percent) || 0))
              );
        const apiFood = Number(r.food_amount) || 0;
        const foodVal =
          cat === "CORTESIA"
            ? 0
            : apiFood > 0
              ? apiFood
              : calculateFoodAmount(paxVal, cat, discountVal, categoryRates);
        const bevTotal = Number(r.beverage_total) || 0;
        const bevConcept = r.beverage_concept || "";
        const unpricedBev = Boolean(bevConcept.trim()) && bevTotal === 0;

        return {
          id: crypto.randomUUID(),
          categoria: cat,
          nombre_huesped: r.guest_name,
          hab: r.room_number,
          mesa: r.table_number,
          pax: paxVal,
          discount_percent: discountVal,
          precio_manual: foodVal,
          total_vino: bevTotal,
          concepto_bebida: bevConcept,
          mesero: r.waiter || "",
          needs_review: Boolean(r.needs_review) || unpricedBev,
          estado: r.estado,
        };
      });

      const nextMaridajes: CashExtraItem[] = [];
      const nextBotellas: CashExtraItem[] = [];
      const nextBarPremium: CashExtraItem[] = [];
      const nextCortesias: CashExtraItem[] = [];
      let privadoCount = 0;
      let mesaChefCount = 0;

      for (const r of seated) {
        const label = [
          r.guest_name || "Huésped",
          r.table_number ? `Mesa ${r.table_number}` : "",
        ]
          .filter(Boolean)
          .join(" · ");

        for (const item of r.beverage_items ?? []) {
          const desc =
            item.quantity > 1
              ? `${item.quantity}x ${item.description}`
              : item.description;
          const entry: CashExtraItem = {
            id: crypto.randomUUID(),
            huesped_mesa: label,
            concepto: desc,
            monto: Number(item.amount) || 0,
          };

          if (item.category === "MARIDAJE") nextMaridajes.push(entry);
          else if (item.category === "BOTELLA") nextBotellas.push(entry);
          else if (item.category === "BAR_PREMIUM") nextBarPremium.push(entry);
          else if (item.category === "CORTESIA") nextCortesias.push(entry);
          else if (item.category === "PRIVADO") privadoCount += item.quantity || 1;
          else if (item.category === "MESA_CHEF")
            mesaChefCount += item.quantity || 1;
        }
      }

      const cancelaciones = Number(json.cancelaciones_count ?? 0);
      const noShows = Number(json.no_show_count ?? 0);
      const targetDate =
        (json.service_date && /^\d{4}-\d{2}-\d{2}$/.test(json.service_date.trim())
          ? json.service_date.trim()
          : fecha);

      const nextReport: DailyCashReport = {
        fecha: targetDate,
        turno,
        mesas_data: nextMesas,
        maridajes: nextMaridajes,
        botellas: nextBotellas,
        bar_premium: nextBarPremium,
        cortesias: nextCortesias,
        cargos_extra: {
          privado: privadoCount,
          mesa_chef: mesaChefCount,
          no_show: noShows,
          cancelaciones,
        },
        pax_total: nextMesas.reduce((s, r) => s + (Number(r.pax) || 0), 0),
        total_alimentos: 0,
        total_bebidas: 0,
        total_general: 0,
      };
      const reviewCount = nextMesas.filter((m) => m.needs_review).length;

      const { data: rowsCheck, error: checkError } = await supabase
        .from("daily_cash_reports")
        .select("*")
        .limit(200);
      if (checkError) throw new Error(`No se pudo consultar el reporte existente: ${checkError.message}`);
      const existingSaved = ((rowsCheck ?? []) as Array<Record<string, unknown>>)
        .map(normalizeCashReportRow)
        .find((n) => n.date === targetDate && n.turno === turno);

      const payload = {
        targetDate,
        fileName: file.name,
        nextReport,
        reviewCount,
        cancelaciones,
        noShows,
        mismatchWarning: json.pax_mismatch_warning ?? null,
      };

      if (existingSaved?.id) {
        setPendingPdfLoad(payload);
      } else {
        await applyParsedReport(payload);
      }
    } catch (err) {
      onNotify(
        "error",
        err instanceof Error ? err.message : "Error leyendo el PDF de cierre."
      );
    } finally {
      setUploadingPdf(false);
    }
  }

  async function handlePreloadFromComandas() {
    let source = comandas.filter((c) => (c.fecha || c.service_date) === fecha);
    if (source.length === 0) {
      const { data: rowsData, error } = await supabase
        .from("shift_comandas")
        .select("*")
        .limit(500);
      if (error) {
        onNotify("error", `No se pudieron consultar las comandas: ${error.message}`);
        return;
      }
      source = unpackShiftComandasRows(
        (rowsData as Array<Record<string, unknown>>) ?? [],
        fecha
      ).filter(
            (c) =>
              (c.fecha || c.service_date) === fecha &&
              (c.turno ? c.turno === turno : turno === "cena")
          );
    }
    if (source.length === 0) {
      onNotify("error", "No hay comandas cargadas para sincronizar en Caja.");
      return;
    }

    let privadoCount = 0;
    let mesaChefCount = 0;
    const mapped: CashMesaRow[] = source.map((c) => {
      const cat = mapApiCategoria(c.categoria ?? "");
      const table = c.mesa.trim();
      if (table.toUpperCase() === "PRIV" || table.toUpperCase() === "PRIVADO") {
        privadoCount += 1;
      }
      if (table.toUpperCase() === "CHEF" || table.toUpperCase() === "MESA CHEF") {
        mesaChefCount += 1;
      }
      const discount = Number(c.descuento) || 0;
      return {
        id: c.id,
        categoria: cat,
        nombre_huesped: c.huesped,
        hab: c.habitacion ?? "",
        mesa: c.mesa,
        pax: c.pax,
        discount_percent: discount,
        precio_manual: calculateFoodAmount(c.pax, cat, discount, categoryRates),
        total_vino: Number(c.bebida_monto) || 0,
        concepto_bebida: [c.bebida, c.barra].filter(Boolean).join(" + "),
        mesero: c.mesero ?? "",
        needs_review:
          Boolean(c.bebida || c.barra) && !(Number(c.bebida_monto) > 0),
      };
    });

    setReport((prev) => ({
      ...prev,
      mesas_data: mapped,
      cargos_extra: {
        ...prev.cargos_extra,
        privado: privadoCount,
        mesa_chef: mesaChefCount,
      },
    }));
    onNotify(
      "info",
      `Se sincronizaron ${mapped.length} mesas de ${formatFechaEs(fecha)} desde las comandas del turno.`
    );
  }

  function addMesaRow() {
    const row: CashMesaRow = {
      id: crypto.randomUUID(),
      categoria: "HUESPED XCARET",
      nombre_huesped: "",
      hab: "",
      mesa: "",
      pax: 2,
      discount_percent: 0,
      precio_manual: calculateFoodAmount(2, "HUESPED XCARET", 0, categoryRates),
      total_vino: 0,
      concepto_bebida: "",
      mesero: "",
      needs_review: false,
    };
    setReport((prev) => ({ ...prev, mesas_data: [...prev.mesas_data, row] }));
  }

  function updateMesaRow(id: string, patch: Partial<CashMesaRow>) {
    setReport((prev) => ({
      ...prev,
      mesas_data: prev.mesas_data.map((r) => {
        if (r.id !== id) return r;
        const next: CashMesaRow = { ...r, ...patch };

        const affectsFood =
          patch.categoria !== undefined ||
          patch.pax !== undefined ||
          patch.discount_percent !== undefined;

        if (affectsFood) {
          if (next.categoria === "CORTESIA") {
            next.discount_percent = 100;
            next.precio_manual = 0;
          } else {
            if (
              r.categoria === "CORTESIA" &&
              patch.discount_percent === undefined &&
              (next.discount_percent ?? 0) === 100
            ) {
              next.discount_percent = 0;
            }
            next.precio_manual = calculateFoodAmount(
              next.pax,
              next.categoria,
              next.discount_percent ?? 0,
              categoryRates
            );
          }
        }

        // Resaltado ámbar reservado únicamente para bebidas con concepto sin precio
        next.needs_review =
          Boolean(next.concepto_bebida?.trim()) &&
          (Number(next.total_vino) || 0) === 0;

        return next;
      }),
    }));
  }

  function removeMesaRow(id: string) {
    setReport((prev) => ({
      ...prev,
      mesas_data: prev.mesas_data.filter((r) => r.id !== id),
    }));
  }

  function addExtraItem(
    key: "maridajes" | "botellas" | "bar_premium" | "cortesias",
    defaultConcepto = ""
  ) {
    const item: CashExtraItem = {
      id: crypto.randomUUID(),
      huesped_mesa: "",
      concepto: defaultConcepto,
      monto: 0,
    };
    setReport((prev) => ({ ...prev, [key]: [...prev[key], item] }));
  }

  function updateExtraItem(
    key: "maridajes" | "botellas" | "bar_premium" | "cortesias",
    id: string,
    patch: Partial<CashExtraItem>
  ) {
    setReport((prev) => ({
      ...prev,
      [key]: prev[key].map((item) =>
        item.id === id ? { ...item, ...patch } : item
      ),
    }));
  }

  function removeExtraItem(
    key: "maridajes" | "botellas" | "bar_premium" | "cortesias",
    id: string
  ) {
    setReport((prev) => ({
      ...prev,
      [key]: prev[key].filter((item) => item.id !== id),
    }));
  }

  function handleExportCsv() {
    const lines: string[] = [];
    lines.push(
      [
        csvCell("LE CHIQUE"),
        csvCell(`FECHA: ${fecha}`),
        csvCell(`TURNO: ${TURNO_LABELS[turno]}`),
      ].join(",")
    );
    lines.push("");
    lines.push(
      [
        "CATEGORÍA",
        "NOMBRE HUÉSPED",
        "HAB",
        "MESA",
        "PAX",
        "DESC %",
        "ALIMENTOS ($)",
        "BEBIDAS ($)",
        "CONCEPTO BEBIDA",
        "MESERO",
      ]
        .map(csvCell)
        .join(",")
    );

    for (const r of report.mesas_data) {
      lines.push(
        [
          r.categoria,
          r.nombre_huesped,
          r.hab,
          r.mesa,
          r.pax,
          r.discount_percent ?? 0,
          r.precio_manual,
          r.total_vino,
          r.concepto_bebida,
          r.mesero,
        ]
          .map(csvCell)
          .join(",")
      );
    }

    const pushBreakdown = (title: string, items: CashExtraItem[]) => {
      if (items.length === 0) return;
      lines.push("");
      lines.push(csvCell(title));
      lines.push(["HUÉSPED / MESA", "CONCEPTO", "MONTO ($)"].map(csvCell).join(","));
      for (const item of items) {
        lines.push(
          [item.huesped_mesa, item.concepto, item.monto].map(csvCell).join(",")
        );
      }
    };

    pushBreakdown("MARIDAJES POR HUÉSPED", report.maridajes);
    pushBreakdown("BOTELLAS DE VINO", report.botellas);
    pushBreakdown("BAR PREMIUM", report.bar_premium);
    pushBreakdown("CORTESÍAS", report.cortesias);

    lines.push("");
    lines.push(csvCell("CARGOS EXTRA Y CONTROL DE CANCELACIONES"));
    lines.push(
      ["PRIVADO ($500)", report.cargos_extra.privado, (report.cargos_extra.privado || 0) * 500]
        .map(csvCell)
        .join(",")
    );
    lines.push(
      ["MESA CHEF ($600)", report.cargos_extra.mesa_chef, (report.cargos_extra.mesa_chef || 0) * 600]
        .map(csvCell)
        .join(",")
    );
    lines.push(
      ["NO SHOW ($3,900)", report.cargos_extra.no_show, (report.cargos_extra.no_show || 0) * 3900]
        .map(csvCell)
        .join(",")
    );
    lines.push(["CANCELACIONES", totals.cancelaciones, 0].map(csvCell).join(","));

    lines.push("");
    lines.push(
      ["PAX TOTALES", totals.paxTotal].map(csvCell).join(",")
    );
    lines.push(
      ["CANCELACIONES", totals.cancelaciones].map(csvCell).join(",")
    );
    lines.push(
      ["ALIMENTO ($)", totals.totalAlimentos].map(csvCell).join(",")
    );
    lines.push(
      ["BEBIDAS ($)", totals.totalBebidas].map(csvCell).join(",")
    );
    lines.push(
      ["EXTRAS ($)", totals.extrasTotal].map(csvCell).join(",")
    );
    lines.push(
      ["TOTAL GENERAL ($)", totals.totalGeneral].map(csvCell).join(",")
    );

    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `LeChique_Cierre_${fecha}_${turno}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return (
    <div ref={printRef} className="space-y-3.5 pb-24">
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf"
        onChange={handleClosingPdfUpload}
        className="hidden"
      />

      {remoteConflict && (
        <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          <p className="font-semibold">Hay cambios remotos en este reporte.</p>
          <p className="mt-1 text-xs">Tu borrador local se conserva y el autoguardado se pausó para no reemplazar datos de otro dispositivo.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => {
              if (window.confirm("¿Reemplazar la versión remota con tu borrador local?")) void persistReport(report, true);
            }} className="min-h-10 rounded-xl bg-[#18181B] px-3 text-xs font-semibold text-white">
              Guardar mi borrador
            </button>
            <button type="button" onClick={() => {
              if (window.confirm("¿Descartar tu borrador local y cargar la versión remota?")) void loadCashReport(false);
            }} className="min-h-10 rounded-xl border border-amber-400 bg-white px-3 text-xs font-semibold">
              Cargar versión remota
            </button>
          </div>
        </div>
      )}

      {pendingPdfLoad && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4 print:hidden">
          <div className="w-full max-w-md rounded-2xl border border-[#E7E5DE] bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-[#18181B]">
                  Cierre existente detectado
                </h3>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  El PDF corresponde al{" "}
                  <strong className="text-[#18181B]">
                    {formatFechaEs(pendingPdfLoad.targetDate)}
                  </strong>{" "}
                  ({pendingPdfLoad.targetDate}) y ya existe un cierre guardado
                  para ese día. ¿Deseas cargar los datos del PDF para
                  actualizarlo?
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingPdfLoad(null)}
                className="rounded-xl border border-[#E7E5DE] bg-white px-4 py-2 text-xs font-semibold text-[#52525B] hover:bg-[#F6F5F0] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void applyParsedReport(pendingPdfLoad)}
                className="rounded-xl bg-[#18181B] text-white px-4 py-2 text-xs font-semibold hover:bg-[#27272A] cursor-pointer"
              >
                Cargar y actualizar
              </button>
            </div>
          </div>
        </div>
      )}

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

      {/* Cabecera compacta (pantalla) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E5DE] bg-white p-3.5 shadow-xs print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#E7E5DE] bg-[#F6F5F0] text-[#18181B] px-3.5 py-1.5 font-mono text-xs font-semibold tracking-wide">
            <Radio className="h-3.5 w-3.5 text-emerald-600 animate-pulse" />
            <span>CAJA · {TURNO_LABELS[turno].toUpperCase()}</span>
          </div>

          {isAdmin && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowMoveDate((prev) => !prev)}
                aria-expanded={showMoveDate}
                title="Reasignar este reporte guardado a otra fecha (no cambia la fecha que estás viendo)"
                className="rounded-xl border border-[#D4AF37] bg-[#FAF9F5] text-[#18181B] px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-[#F6F5F0] cursor-pointer transition-all"
              >
                Mover fecha del reporte
              </button>
              {showMoveDate && (
                <div className="absolute left-0 top-full z-30 mt-2 w-64 space-y-2 rounded-2xl border border-[#E7E5DE] bg-white p-3 shadow-[0_1px_3px_rgba(24,24,27,0.04),0_6px_16px_rgba(24,24,27,0.03)]">
                  <label className="block font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
                    Nueva fecha del reporte
                  </label>
                  <input
                    type="date"
                    value={report.fecha || fecha}
                    onChange={(e) => {
                      void handleAdminMoveReportDate(e.target.value);
                      setShowMoveDate(false);
                    }}
                    className="w-full rounded-xl border border-[#D4AF37] bg-[#FAF9F5] text-[#18181B] px-2.5 py-1.5 font-mono text-xs"
                  />
                  <p className="text-[11px] leading-snug text-[#71717A]">
                    Mueve el reporte ya guardado a otro día. Para navegar entre fechas usa el selector superior.
                  </p>
                </div>
              )}
            </div>
          )}
          {isAdmin && loadedReportId && (
            <button
              type="button"
              disabled={deletingReport}
              onClick={() => void handleAdminDeleteReport()}
              className="rounded-xl border border-red-200 bg-red-50 text-red-700 px-2.5 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider hover:bg-red-100 disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer"
              title="Eliminar reporte guardado (Admin)"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{deletingReport ? "Eliminando..." : "Eliminar"}</span>
            </button>
          )}

          <span className="font-mono text-xs text-[#71717A]">
            {saveState === "saving"
              ? "Guardando..."
              : saveState === "saved"
                ? "Guardado en nube"
                : ""}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canUploadClosingPdf && (
            <button
              type="button"
              disabled={uploadingPdf}
              onClick={() => pdfInputRef.current?.click()}
              className="rounded-xl bg-[#18181B] text-white hover:bg-[#27272A] disabled:opacity-60 px-4 py-2 text-xs font-semibold tracking-wide flex items-center gap-2 cursor-pointer shadow-xs transition-all"
            >
              {uploadingPdf ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FileUp className="h-4 w-4" />
              )}
              <span>
                {uploadingPdf
                  ? "Analizando PDF..."
                  : "SUBIR PDF OPENTABLE DE CIERRE"}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowRatesBar((prev) => !prev)}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold tracking-wide flex items-center gap-1.5 cursor-pointer transition-colors ${
              showRatesBar
                ? "border-[#18181B] bg-[#18181B] text-white"
                : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:bg-[#EFECE4]"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Tarifas</span>
          </button>

          <button
            type="button"
            onClick={handlePreloadFromComandas}
            className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:bg-[#EFECE4] px-3 py-2 text-xs font-semibold tracking-wide flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Sincronizar mesas</span>
          </button>

          <button
            type="button"
            onClick={addMesaRow}
            className="rounded-xl border border-[#E7E5DE] bg-white text-[#18181B] hover:bg-[#F6F5F0] px-3 py-2 text-xs font-semibold tracking-wide flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>+ Agregar Fila</span>
          </button>
        </div>
      </div>

      {/* Barra compacta de tarifas base configurables */}
      {showRatesBar && (
        <div className="rounded-2xl border border-[#E7E5DE] bg-[#FAF9F5] p-3.5 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="text-xs font-semibold text-[#18181B]">
            Tarifas base por PAX (MXN):
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {CASH_CATEGORIAS.map((cat) => (
              <label
                key={cat.value}
                className="flex items-center gap-1.5 rounded-xl border border-[#E7E5DE] bg-white px-2.5 py-1.5 text-xs"
              >
                <span className="font-semibold text-[#52525B]">
                  {cat.label}:
                </span>
                <input
                  type="number"
                  min={0}
                  step={50}
                  disabled={cat.value === "CORTESIA"}
                  value={categoryRates[cat.value]}
                  onChange={(e) =>
                    handleRateChange(cat.value, Number(e.target.value) || 0)
                  }
                  className="w-20 text-right font-mono font-bold text-[#18181B] focus:outline-none disabled:opacity-60"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Encabezado oficial para impresión PDF */}
      <div className="hidden print:block border-b-2 border-black pb-3 mb-3">
        <div className="flex items-center justify-between">
          <BrandLogos contextLabel="REPORTE DE CIERRE DE CAJA" />
          <div className="text-right font-mono text-xs">
            <p className="font-bold">LE CHIQUE · FECHA: {fecha}</p>
            <p>TURNO: {TURNO_LABELS[turno].toUpperCase()}</p>
          </div>
        </div>
      </div>

      {/* Tabla Principal Editable estilo Excel */}
      <section className="rounded-2xl border border-[#E7E5DE] bg-white shadow-xs overflow-hidden print:border-black print:rounded-none print:shadow-none">
        <div className="no-scrollbar overflow-x-auto">
          <table className="w-full min-w-[720px] text-left border-collapse">
            <thead>
              <tr className="bg-[#F6F5F0] border-b border-[#E7E5DE] text-xs font-semibold tracking-wide text-slate-600 uppercase print:bg-neutral-100 print:border-black">
                <th className="sticky left-0 z-20 bg-[#F6F5F0] py-2.5 px-2.5 w-[150px]">Categoría</th>
                <th className="sticky left-[150px] z-20 bg-[#F6F5F0] py-2.5 px-2.5 min-w-[160px]">Nombre Huésped</th>
                <th className="py-2.5 px-2 w-[72px]">Hab</th>
                <th className="py-2.5 px-2 w-[72px]">Mesa</th>
                <th className="py-2.5 px-2 w-[64px] text-center">PAX</th>
                <th className="py-2.5 px-2 w-[72px] text-center">Desc %</th>
                <th className="py-2.5 px-2 w-[112px] text-right">
                  Alimentos ($)
                </th>
                <th className="py-2.5 px-2 w-[112px] text-right">
                  Bebidas ($)
                </th>
                <th className="py-2.5 px-2.5 min-w-[170px]">
                  Concepto Bebida
                </th>
                <th className="py-2.5 px-2 w-[115px]">Mesero</th>
                <th className="py-2.5 px-2 w-[48px] text-center print:hidden">
                  Acción
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E7E5DE] text-sm font-medium text-slate-900">
              {report.mesas_data.length === 0 ? (
                <tr>
                  <td
                    colSpan={11}
                    className="py-8 text-center text-sm text-[#71717A]"
                  >
                    Sube el PDF de OpenTable de cierre, sincroniza las mesas ya
                    cargadas o agrega una fila manualmente.
                  </td>
                </tr>
              ) : (
                report.mesas_data.map((row) => {
                  const bevNeedsReview =
                    Boolean(row.concepto_bebida?.trim()) &&
                    (Number(row.total_vino) || 0) === 0;

                  return (
                    <tr
                      key={row.id}
                      className="h-11 hover:bg-[#FAF9F5]/80 transition-colors"
                    >
                      <td className="sticky left-0 z-10 bg-white py-1.5 px-2">
                        <select
                          value={row.categoria}
                          onChange={(e) =>
                            updateMesaRow(row.id, {
                              categoria: e.target.value as CashCategoria,
                            })
                          }
                          className="w-full rounded-lg border border-[#E7E5DE] bg-white px-2 py-1 text-xs font-semibold text-slate-900 focus:outline-none focus:border-[#18181B]"
                        >
                          {CASH_CATEGORIAS.map((cat) => (
                            <option key={cat.value} value={cat.value}>
                              {cat.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="sticky left-[150px] z-10 bg-white py-1.5 px-2">
                        <input
                          type="text"
                          value={row.nombre_huesped}
                          onChange={(e) =>
                            updateMesaRow(row.id, {
                              nombre_huesped: e.target.value,
                            })
                          }
                          placeholder="Titular..."
                          className="w-full rounded-lg border border-transparent hover:border-[#E7E5DE] focus:border-[#18181B] bg-transparent focus:bg-white px-2 py-1 text-sm font-medium text-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="text"
                          value={row.hab}
                          onChange={(e) =>
                            updateMesaRow(row.id, { hab: e.target.value })
                          }
                          placeholder="—"
                          className="w-full rounded-lg border border-transparent hover:border-[#E7E5DE] focus:border-[#18181B] bg-transparent focus:bg-white px-2 py-1 font-mono text-sm text-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="text"
                          value={row.mesa}
                          onChange={(e) =>
                            updateMesaRow(row.id, { mesa: e.target.value })
                          }
                          placeholder="—"
                          className="w-full rounded-lg border border-transparent hover:border-[#E7E5DE] focus:border-[#18181B] bg-transparent focus:bg-white px-2 py-1 font-mono text-sm font-semibold text-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="number"
                          min={0}
                          value={row.pax}
                          onChange={(e) =>
                            updateMesaRow(row.id, {
                              pax: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full rounded-lg border border-transparent hover:border-[#E7E5DE] focus:border-[#18181B] bg-transparent focus:bg-white px-1.5 py-1 text-center font-mono text-sm font-semibold text-slate-900 tabular-nums focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={row.discount_percent ?? 0}
                          onChange={(e) =>
                            updateMesaRow(row.id, {
                              discount_percent: Math.max(
                                0,
                                Math.min(100, Number(e.target.value) || 0)
                              ),
                            })
                          }
                          className="w-full rounded-lg border border-[#E7E5DE] bg-white px-1.5 py-1 text-center font-mono text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:border-[#18181B]"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.precio_manual}
                          onChange={(e) =>
                            updateMesaRow(row.id, {
                              precio_manual: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full rounded-lg border border-[#E7E5DE] bg-white px-2 py-1 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:border-[#18181B]"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.total_vino}
                          onChange={(e) =>
                            updateMesaRow(row.id, {
                              total_vino: Number(e.target.value) || 0,
                            })
                          }
                          title={
                            bevNeedsReview
                              ? "Bebida detectada sin precio en PDF"
                              : undefined
                          }
                          className={`w-full rounded-lg border px-2 py-1 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums focus:outline-none ${
                            bevNeedsReview
                              ? "border-amber-400 bg-amber-50/40"
                              : "border-[#E7E5DE] bg-white focus:border-[#18181B]"
                          }`}
                        />
                      </td>
                      <td className="py-1.5 px-2">
                        <input
                          type="text"
                          value={row.concepto_bebida}
                          onChange={(e) =>
                            updateMesaRow(row.id, {
                              concepto_bebida: e.target.value,
                            })
                          }
                          placeholder="Maridaje, botella..."
                          className="w-full rounded-lg border border-transparent hover:border-[#E7E5DE] focus:border-[#18181B] bg-transparent focus:bg-white px-2 py-1 text-sm text-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-1.5">
                        <input
                          type="text"
                          value={row.mesero}
                          onChange={(e) =>
                            updateMesaRow(row.id, { mesero: e.target.value })
                          }
                          placeholder="Mesero"
                          className="w-full rounded-lg border border-transparent hover:border-[#E7E5DE] focus:border-[#18181B] bg-transparent focus:bg-white px-2 py-1 text-sm text-slate-900 focus:outline-none"
                        />
                      </td>
                      <td className="py-1.5 px-1.5 text-center print:hidden">
                        <div className="inline-flex items-center gap-1">
                          {bevNeedsReview && (
                            <span
                              title="Bebida detectada sin precio en PDF"
                              className="text-amber-500"
                            >
                              <AlertTriangle className="h-3.5 w-3.5" />
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => removeMesaRow(row.id)}
                            aria-label="Eliminar fila"
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cuadrícula compacta de 2 columnas para desgloses */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        {(
          [
            {
              key: "maridajes",
              title: "MARIDAJES POR HUÉSPED",
              defaultConcepto: "Maridaje",
            },
            {
              key: "botellas",
              title: "BOTELLAS DE VINO",
              defaultConcepto: "Botella",
            },
            {
              key: "bar_premium",
              title: "BAR PREMIUM",
              defaultConcepto: "Bar Premium",
            },
            {
              key: "cortesias",
              title: "CORTESÍAS",
              defaultConcepto: "Cortesía",
            },
          ] as const
        ).map((block) => {
          const items = report[block.key];
          const subtotal = items.reduce(
            (s, i) => s + (Number(i.monto) || 0),
            0
          );
          return (
            <section
              key={block.key}
              className="rounded-2xl border border-[#E7E5DE] bg-white p-3.5 shadow-xs space-y-2.5 print:border-black print:rounded-none"
            >
              <div className="flex items-center justify-between border-b border-[#E7E5DE] pb-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-xs font-semibold tracking-wide uppercase text-[#18181B]">
                    {block.title}
                  </h3>
                  <span className="font-mono text-xs font-bold text-[#71717A] tabular-nums">
                    (${subtotal.toLocaleString("es-MX")})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => addExtraItem(block.key, block.defaultConcepto)}
                  className="rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] hover:bg-[#EFECE4] px-2.5 py-1 text-xs font-semibold text-[#18181B] flex items-center gap-1 cursor-pointer print:hidden"
                >
                  <Plus className="h-3 w-3" />
                  <span>Agregar</span>
                </button>
              </div>

              {items.length === 0 ? (
                <p className="text-xs text-[#71717A] py-1">
                  Sin registros en {block.title.toLowerCase()}.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="grid grid-cols-12 gap-1.5 items-center"
                    >
                      <input
                        type="text"
                        value={item.huesped_mesa}
                        onChange={(e) =>
                          updateExtraItem(block.key, item.id, {
                            huesped_mesa: e.target.value,
                          })
                        }
                        placeholder="Huésped / Mesa"
                        className="col-span-4 rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 text-sm font-medium text-slate-900 focus:outline-none focus:border-[#18181B]"
                      />
                      <input
                        type="text"
                        value={item.concepto}
                        onChange={(e) =>
                          updateExtraItem(block.key, item.id, {
                            concepto: e.target.value,
                          })
                        }
                        placeholder="Concepto"
                        className="col-span-5 rounded-lg border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1.5 text-sm text-slate-900 focus:outline-none focus:border-[#18181B]"
                      />
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={item.monto}
                        onChange={(e) =>
                          updateExtraItem(block.key, item.id, {
                            monto: Number(e.target.value) || 0,
                          })
                        }
                        className="col-span-2 rounded-lg border border-[#E7E5DE] bg-white px-2 py-1.5 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:border-[#18181B]"
                      />
                      <button
                        type="button"
                        onClick={() => removeExtraItem(block.key, item.id)}
                        aria-label="Eliminar registro"
                        className="col-span-1 flex justify-center text-slate-400 hover:text-rose-600 cursor-pointer print:hidden"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Bloque de Cargos Extra y Control de Cancelaciones en una sola fila compacta */}
      <section className="rounded-2xl border border-[#E7E5DE] bg-white p-3.5 shadow-xs print:border-black print:rounded-none">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(
            [
              { key: "privado", label: "PRIVADO", unitPrice: 500 },
              { key: "mesa_chef", label: "MESA CHEF", unitPrice: 600 },
              { key: "no_show", label: "NO SHOW", unitPrice: 3900 },
            ] as const
          ).map((cargo) => {
            const count = Number(report.cargos_extra[cargo.key] ?? 0);
            return (
              <div
                key={cargo.key}
                className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3 py-2.5 flex items-center justify-between gap-2"
              >
                <div>
                  <p className="text-xs font-semibold tracking-wide text-[#18181B]">
                    {cargo.label} (${cargo.unitPrice.toLocaleString("es-MX")} c/u)
                  </p>
                  <p className="font-mono text-xs text-[#71717A] tabular-nums">
                    ${(count * cargo.unitPrice).toLocaleString("es-MX")}
                  </p>
                </div>
                <div className="flex items-center rounded-full border border-[#E7E5DE] bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setReport((prev) => ({
                        ...prev,
                        cargos_extra: {
                          ...prev.cargos_extra,
                          [cargo.key]: Math.max(0, count - 1),
                        },
                      }))
                    }
                    className="p-1.5 text-[#52525B] hover:bg-[#EFECE4] cursor-pointer print:hidden"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <span className="px-2.5 font-mono text-sm font-bold tabular-nums text-[#18181B]">
                    {count}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setReport((prev) => ({
                        ...prev,
                        cargos_extra: {
                          ...prev.cargos_extra,
                          [cargo.key]: count + 1,
                        },
                      }))
                    }
                    className="p-1.5 text-[#52525B] hover:bg-[#EFECE4] cursor-pointer print:hidden"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

          {/* Cancelaciones (conteo del PDF, editable) */}
          <div className="rounded-xl border border-rose-200 bg-rose-50/40 px-3 py-2.5 flex items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold tracking-wide text-rose-800">
                CANCELACIONES
              </p>
              <p className="text-xs text-rose-600">Conteo PDF · editable</p>
              {detectedCancelled.length > 0 && (() => {
                const isApplied = Number(totals.cancelaciones) === detectedCancelled.length;
                return (
                  <div className="mt-1.5 max-w-[340px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setReport((prev) => ({
                            ...prev,
                            cargos_extra: {
                              ...prev.cargos_extra,
                              cancelaciones: detectedCancelled.length,
                            },
                          }));
                          onNotify("info", `Se aplicaron ${detectedCancelled.length} cancelaciones en Caja.`);
                        }}
                        className={`cursor-pointer rounded-full border px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                          isApplied
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-rose-300 bg-white text-rose-700 hover:bg-rose-100"
                        }`}
                      >
                        {isApplied
                          ? `\u2713 Aplicado: ${detectedCancelled.length} mesas`
                          : `Aplicar ${detectedCancelled.length} bajas (${detectedCancelled.reduce((sum, item) => sum + (Number(item.pax) || 0), 0)} PAX)`}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDismissDetectedCancelled()}
                        className="cursor-pointer rounded-full border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 hover:bg-slate-100"
                      >
                        Descartar
                      </button>
                    </div>
                    <div className="mt-1.5 space-y-0.5 text-[10px] text-rose-700">
                      {detectedCancelled.slice(0, 6).map((item) => {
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
            </div>
            <input
              type="number"
              min={0}
              value={totals.cancelaciones}
              onChange={(e) =>
                setReport((prev) => ({
                  ...prev,
                  cargos_extra: {
                    ...prev.cargos_extra,
                    cancelaciones: Math.max(0, Number(e.target.value) || 0),
                  },
                }))
              }
              className="w-16 rounded-lg border border-rose-200 bg-white px-2 py-1 text-center font-mono text-sm font-bold text-rose-900 tabular-nums focus:outline-none focus:border-rose-500"
            />
          </div>
        </div>
      </section>

      {/* Barra de Resumen Fija al Fondo (Sticky Footer de Caja) */}
      <div className="sticky bottom-0 z-20 rounded-2xl border border-[#E7E5DE] bg-white/95 backdrop-blur-xl text-[#18181B] px-4 py-3 shadow-[0_8px_30px_rgba(20,20,20,0.08)] flex flex-wrap items-center justify-between gap-3 print:static print:border-black print:rounded-none print:shadow-none">
        <div className="flex flex-wrap items-center gap-5 font-mono">
          <div>
            <p className="text-xs font-semibold tracking-wide uppercase text-[#71717A]">
              PAX Totales
            </p>
            <p className="text-base sm:text-lg font-bold tabular-nums text-[#18181B]">
              {totals.paxTotal}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide uppercase text-[#71717A]">
              Cancelaciones
            </p>
            <p className="text-base sm:text-lg font-bold tabular-nums text-rose-700">
              {totals.cancelaciones}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide uppercase text-[#71717A]">
              Alimentos ($)
            </p>
            <p className="text-base sm:text-lg font-bold tabular-nums text-[#18181B]">
              ${totals.totalAlimentos.toLocaleString("es-MX")}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide uppercase text-[#71717A]">
              Bebidas ($)
            </p>
            <p className="text-base sm:text-lg font-bold tabular-nums text-[#18181B]">
              ${totals.totalBebidas.toLocaleString("es-MX")}
            </p>
          </div>
          <div>
            <p className="text-xs font-semibold tracking-wide uppercase text-[#71717A]">
              Extras ($)
            </p>
            <p className="text-base sm:text-lg font-bold tabular-nums text-[#18181B]">
              ${totals.extrasTotal.toLocaleString("es-MX")}
            </p>
          </div>
          <div className="border-l border-[#E7E5DE] pl-4">
            <p className="text-xs font-semibold tracking-wide uppercase text-[#71717A]">
              Total General ($)
            </p>
            <p className="text-lg font-bold tabular-nums text-[#18181B]">
              ${totals.totalGeneral.toLocaleString("es-MX")}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button
            type="button"
            onClick={() => void persistReport(report, true)}
            className="rounded-xl bg-[#18181B] text-white px-4 py-2 text-xs font-semibold tracking-wide hover:bg-[#27272A] transition-all shadow-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Cloud className="h-4 w-4" />
            <Save className="h-3.5 w-3.5" />
            <span>GUARDAR EN NUBE · {report.fecha}</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:bg-[#EFECE4] px-3.5 py-2 text-xs font-semibold tracking-wide flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-700" />
            <span>EXPORTAR EXCEL (.CSV)</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              try {
                if (!printRef.current) throw new Error("No se encontró el área de impresión.");
                await waitForPrintImages(printRef.current);
                window.print();
              } catch (error) {
                onNotify("error", error instanceof Error ? error.message : "No se pudo preparar la impresión.");
              }
            }}
            className="rounded-xl border border-[#E7E5DE] bg-white text-[#18181B] hover:bg-[#F6F5F0] px-3.5 py-2 text-xs font-semibold tracking-wide flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            <span>IMPRIMIR REPORTE PDF</span>
          </button>
        </div>
      </div>
    </div>
  );
}
