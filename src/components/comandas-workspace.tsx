"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Calendar,
  Clock,
  FileText,
  FileUp,
  LogOut,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { EditorialFooter } from "@/components/editorial-footer";
import { getSupabaseClient } from "@/lib/supabase";
import {
  canDeleteComanda,
  ESTADO_LABELS,
  hasFullComandasAccess,
  isRestrictedPaxRole,
  ROLE_META,
  TURNO_LABELS,
} from "@/lib/roles";
import {
  COMANDA_ESTADOS,
  TURNOS,
  type AuditLog,
  type ComandaEstado,
  type PresenceUser,
  type ShiftComanda,
  type Turno,
  type UserProfile,
} from "@/types/ops";

interface ComandasWorkspaceProps {
  profile: UserProfile;
  initialDate: string;
  initialComandas: ShiftComanda[];
  initialUpcomingComandas?: ShiftComanda[];
  initialAuditLogs: AuditLog[];
  schemaWarning?: string | null;
}

export function ComandasWorkspace({
  profile,
  initialDate,
  initialComandas,
  initialUpcomingComandas = [],
  initialAuditLogs,
  schemaWarning,
}: ComandasWorkspaceProps) {
  const router = useRouter();
  const supabase = useMemo(() => getSupabaseClient(), []);

  const restrictedPax = isRestrictedPaxRole(profile.role);
  const fullAccess = hasFullComandasAccess(profile.role);
  const allowDelete = canDeleteComanda(profile.role);

  // Filtros
  const [fecha, setFecha] = useState(initialDate);
  const [turno, setTurno] = useState<Turno | "todos">("todos");
  const [estadoFilter, setEstadoFilter] = useState<ComandaEstado | "todos">(
    "todos"
  );
  const [search, setSearch] = useState("");

  // Datos
  const [comandas, setComandas] = useState<ShiftComanda[]>(initialComandas);
  const [upcomingComandas, setUpcomingComandas] = useState<ShiftComanda[]>(
    initialUpcomingComandas
  );
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(initialAuditLogs);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(schemaWarning ? { type: "error", message: schemaWarning } : null);

  // Modales (solo acceso completo)
  const [showNewModal, setShowNewModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Nueva comanda manual
  const [newTurno, setNewTurno] = useState<Turno>("cena");
  const [newFolio, setNewFolio] = useState("");
  const [newMesa, setNewMesa] = useState("");
  const [newHuesped, setNewHuesped] = useState("");
  const [newPax, setNewPax] = useState(2);
  const [newNotas, setNewNotas] = useState("");

  // Carga PDF + lectura automática
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfStoragePath, setPdfStoragePath] = useState<string | null>(null);
  const [pdfParsing, setPdfParsing] = useState(false);
  const [pdfParsePreview, setPdfParsePreview] = useState<string | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState<number | null>(null);
  const [pdfDetectedList, setPdfDetectedList] = useState<
    Array<{
      mesa: string;
      huesped: string;
      pax: number;
      turno: Turno;
      notas: string;
    }>
  >([]);
  const [pdfTurno, setPdfTurno] = useState<Turno>("cena");
  const [pdfFolio, setPdfFolio] = useState("");
  const [pdfMesa, setPdfMesa] = useState("PDF");
  const [pdfHuesped, setPdfHuesped] = useState("");
  const [pdfPax, setPdfPax] = useState(2);
  const [pdfNotas, setPdfNotas] = useState("");

  const recordAudit = useCallback(
    async (
      action: string,
      entityId: string | null,
      details: Record<string, unknown>
    ) => {
      if (!fullAccess) return;
      const { error } = await supabase.from("audit_logs").insert({
        actor_id: profile.id,
        actor_email: profile.email,
        actor_role: profile.role,
        action,
        entity: "shift_comandas",
        entity_id: entityId,
        details,
      });
      if (error) {
        console.warn("No se pudo registrar audit_log:", error.message);
      }
    },
    [fullAccess, profile.email, profile.id, profile.role, supabase]
  );

  const fetchComandas = useCallback(
    async (targetFecha: string, targetTurno: Turno | "todos") => {
      const safeFecha =
        restrictedPax && targetFecha < initialDate ? initialDate : targetFecha;

      setLoadingData(true);
      try {
        let query = supabase
          .from("shift_comandas")
          .select("*")
          .eq("fecha", safeFecha)
          .order("created_at", { ascending: false });

        if (targetTurno !== "todos") {
          query = query.eq("turno", targetTurno);
        }

        const { data, error } = await query;
        if (error) {
          setFeedback({ type: "error", message: error.message });
          return;
        }
        setComandas((data as ShiftComanda[]) ?? []);
        setFeedback((prev) => (prev?.type === "error" ? null : prev));

        if (restrictedPax) {
          const { data: futureData } = await supabase
            .from("shift_comandas")
            .select("*")
            .gte("fecha", initialDate)
            .order("fecha", { ascending: true });
          if (futureData) {
            setUpcomingComandas(futureData as ShiftComanda[]);
          }
        }
      } finally {
        setLoadingData(false);
      }
    },
    [initialDate, restrictedPax, supabase]
  );

  const fetchAuditLogs = useCallback(async () => {
    if (!fullAccess) return;
    const { data, error } = await supabase
      .from("audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(40);

    if (!error && data) {
      setAuditLogs(data as AuditLog[]);
    }
  }, [fullAccess, supabase]);

  function handleFechaChange(nextFecha: string) {
    const safeFecha =
      restrictedPax && nextFecha < initialDate ? initialDate : nextFecha;
    setFecha(safeFecha);
    void fetchComandas(safeFecha, turno);
  }

  function handleTurnoChange(nextTurno: Turno | "todos") {
    setTurno(nextTurno);
    void fetchComandas(fecha, nextTurno);
  }

  // Supabase Realtime: Presencia en vivo + shift_comandas + audit_logs
  useEffect(() => {
    const presenceChannel = supabase.channel("lechique-ops:comandas-presence", {
      config: {
        presence: {
          key: profile.id,
        },
      },
    });

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        const state = presenceChannel.presenceState<PresenceUser>();
        const flat: PresenceUser[] = [];
        for (const entries of Object.values(state)) {
          if (entries.length > 0) {
            flat.push(entries[0]);
          }
        }
        setPresenceUsers(flat);
      })
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          await presenceChannel.track({
            user_id: profile.id,
            email: profile.email,
            nombre: profile.nombre,
            role: profile.role,
            online_at: new Date().toISOString(),
            current_filter: `${fecha} · ${turno}`,
          });
        }
      });

    const dbChannel = supabase
      .channel("lechique-ops:shift-comandas-db")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shift_comandas" },
        () => {
          void fetchComandas(fecha, turno);
        }
      );

    if (fullAccess) {
      dbChannel.on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "audit_logs" },
        (payload) => {
          const inserted = payload.new as AuditLog;
          setAuditLogs((prev) => [inserted, ...prev].slice(0, 40));
        }
      );
    }

    dbChannel.subscribe();

    return () => {
      void supabase.removeChannel(presenceChannel);
      void supabase.removeChannel(dbChannel);
    };
  }, [
    fecha,
    fullAccess,
    turno,
    profile.email,
    profile.id,
    profile.nombre,
    profile.role,
    supabase,
    fetchComandas,
  ]);

  const filteredComandas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return comandas.filter((item) => {
      if (estadoFilter !== "todos" && item.estado !== estadoFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.folio.toLowerCase().includes(q) ||
        item.mesa.toLowerCase().includes(q) ||
        item.huesped.toLowerCase().includes(q) ||
        (item.notas ?? "").toLowerCase().includes(q) ||
        (fullAccess && (item.pdf_nombre ?? "").toLowerCase().includes(q))
      );
    });
  }, [comandas, estadoFilter, fullAccess, search]);

  const metrics = useMemo(() => {
    const total = comandas.length;
    const pax = comandas.reduce((acc, c) => acc + (c.pax || 0), 0);
    const pendientes = comandas.filter((c) => c.estado === "pendiente").length;
    const conPdf = comandas.filter((c) => Boolean(c.pdf_url || c.pdf_path)).length;
    return { total, pax, pendientes, conPdf };
  }, [comandas]);

  // Resumen de PAX del día y PAX futuros para cocinero / mesero
  const paxSummary = useMemo(() => {
    const paxHoy = upcomingComandas
      .filter((c) => c.fecha === initialDate)
      .reduce((acc, c) => acc + (c.pax || 0), 0);

    const paxFuturosTotal = upcomingComandas
      .filter((c) => c.fecha > initialDate)
      .reduce((acc, c) => acc + (c.pax || 0), 0);

    const byDateMap = new Map<
      string,
      {
        fecha: string;
        pax: number;
        comandas: number;
        byTurno: Record<Turno, number>;
      }
    >();
    for (const row of upcomingComandas) {
      if (row.fecha <= initialDate) continue;
      const existing = byDateMap.get(row.fecha) ?? {
        fecha: row.fecha,
        pax: 0,
        comandas: 0,
        byTurno: { comida: 0, cena: 0, evento_privado: 0 },
      };
      existing.pax += row.pax || 0;
      existing.comandas += 1;
      existing.byTurno[row.turno] =
        (existing.byTurno[row.turno] ?? 0) + (row.pax || 0);
      byDateMap.set(row.fecha, existing);
    }

    const paxHoyByTurno: Record<Turno, number> = {
      comida: 0,
      cena: 0,
      evento_privado: 0,
    };
    for (const row of upcomingComandas) {
      if (row.fecha === initialDate) {
        paxHoyByTurno[row.turno] =
          (paxHoyByTurno[row.turno] ?? 0) + (row.pax || 0);
      }
    }

    return {
      paxHoy,
      paxHoyByTurno,
      paxFuturosTotal,
      futureDays: Array.from(byDateMap.values()),
    };
  }, [initialDate, upcomingComandas]);

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  async function handleCreateComanda(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fullAccess) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      const folioValue =
        newFolio.trim() ||
        `LC-${fecha.replaceAll("-", "").slice(2)}-${Math.floor(
          100 + Math.random() * 900
        )}`;

      const { data, error } = await supabase
        .from("shift_comandas")
        .insert({
          fecha,
          turno: newTurno,
          folio: folioValue,
          mesa: newMesa.trim(),
          huesped: newHuesped.trim(),
          pax: Number(newPax) || 1,
          estado: "pendiente",
          origen: "manual",
          notas: newNotas.trim() || null,
          created_by: profile.id,
          updated_by: profile.id,
        })
        .select("*")
        .single();

      if (error) {
        setFeedback({ type: "error", message: error.message });
        return;
      }

      const created = data as ShiftComanda;
      await recordAudit("shift_comanda.created", created.id, {
        folio: created.folio,
        mesa: created.mesa,
        turno: created.turno,
        fecha: created.fecha,
        origen: "manual",
      });

      setShowNewModal(false);
      setNewFolio("");
      setNewMesa("");
      setNewHuesped("");
      setNewPax(2);
      setNewNotas("");
      await fetchComandas(fecha, turno);
      await fetchAuditLogs();
      setFeedback({
        type: "info",
        message: `Comanda ${created.folio} registrada en shift_comandas.`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  function resetPdfModalState() {
    setPdfFile(null);
    setPdfStoragePath(null);
    setPdfParsing(false);
    setPdfParsePreview(null);
    setPdfPageCount(null);
    setPdfDetectedList([]);
    setPdfFolio("");
    setPdfMesa("PDF");
    setPdfHuesped("");
    setPdfPax(2);
    setPdfNotas("");
  }

  async function handlePdfFileSelected(file: File | null) {
    setPdfFile(file);
    setPdfStoragePath(null);
    setPdfParsePreview(null);
    setPdfPageCount(null);
    setPdfDetectedList([]);

    if (!file || !fullAccess) return;

    if (
      file.type !== "application/pdf" &&
      !file.name.toLowerCase().endsWith(".pdf")
    ) {
      setFeedback({
        type: "error",
        message: "Solo se permiten archivos PDF (.pdf).",
      });
      return;
    }

    setPdfParsing(true);
    setFeedback(null);
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const storagePath = `${fecha}/${Date.now()}_${safeName}`;

      const { error: uploadError } = await supabase.storage
        .from("comandas-pdfs")
        .upload(storagePath, file, {
          contentType: "application/pdf",
          upsert: false,
        });

      if (uploadError) {
        setFeedback({
          type: "error",
          message: `Error al subir PDF a Storage: ${uploadError.message}`,
        });
        return;
      }

      setPdfStoragePath(storagePath);

      const parseRes = await fetch("/api/parse-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdf_path: storagePath,
          pdf_nombre: file.name,
        }),
      });

      const parseJson = (await parseRes.json()) as {
        error?: string;
        pageCount?: number;
        rawTextPreview?: string;
        detectedComandas?: Array<{
          mesa: string;
          huesped: string;
          pax: number;
          turno: Turno;
          notas: string;
        }>;
        suggested?: {
          mesa: string;
          huesped: string;
          pax: number;
          turno: Turno;
          notas: string;
        };
      };

      if (!parseRes.ok) {
        setFeedback({
          type: "error",
          message:
            parseJson.error ??
            "El PDF se subió al bucket, pero no pudo extraerse el texto.",
        });
        return;
      }

      setPdfPageCount(parseJson.pageCount ?? null);
      setPdfParsePreview(parseJson.rawTextPreview ?? "");
      setPdfDetectedList(parseJson.detectedComandas ?? []);

      if (parseJson.suggested) {
        setPdfTurno(parseJson.suggested.turno);
        setPdfMesa(parseJson.suggested.mesa);
        setPdfHuesped(parseJson.suggested.huesped);
        setPdfPax(parseJson.suggested.pax);
        setPdfNotas(parseJson.suggested.notas);
      }
    } catch (err) {
      setFeedback({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Error al subir y procesar el PDF.",
      });
    } finally {
      setPdfParsing(false);
    }
  }

  async function handleImportDetectedPdfRows() {
    if (!fullAccess || !pdfFile || !pdfStoragePath || pdfDetectedList.length === 0) {
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const baseCode = fecha.replaceAll("-", "").slice(2);
      const rowsToInsert = pdfDetectedList.map((item, idx) => ({
        fecha,
        turno: item.turno || pdfTurno,
        folio: `PDF-${baseCode}-${String(idx + 1).padStart(2, "0")}${Math.floor(
          10 + Math.random() * 89
        )}`,
        mesa: item.mesa || "PDF",
        huesped: item.huesped,
        pax: item.pax || 2,
        estado: "pendiente" as const,
        origen: "pdf_import" as const,
        pdf_url: pdfStoragePath,
        pdf_nombre: pdfFile.name,
        notas: item.notas || `Importado de ${pdfFile.name}`,
        created_by: profile.id,
        updated_by: profile.id,
      }));

      const { data, error } = await supabase
        .from("shift_comandas")
        .insert(rowsToInsert)
        .select("*");

      if (error) {
        setFeedback({ type: "error", message: error.message });
        return;
      }

      await recordAudit("shift_comanda.pdf_batch_imported", null, {
        pdf_nombre: pdfFile.name,
        pdf_path: pdfStoragePath,
        count: data?.length ?? rowsToInsert.length,
        fecha,
      });

      setShowPdfModal(false);
      resetPdfModalState();
      await fetchComandas(fecha, turno);
      await fetchAuditLogs();
      setFeedback({
        type: "info",
        message: `Se importaron ${data?.length ?? rowsToInsert.length} comandas desde "${pdfFile.name}".`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadPdf(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fullAccess || !pdfFile) return;

    if (
      pdfFile.type !== "application/pdf" &&
      !pdfFile.name.toLowerCase().endsWith(".pdf")
    ) {
      setFeedback({
        type: "error",
        message: "Solo se permiten archivos PDF (.pdf).",
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      let storagePath = pdfStoragePath;
      if (!storagePath) {
        const safeName = pdfFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        storagePath = `${fecha}/${Date.now()}_${safeName}`;

        const { error: uploadError } = await supabase.storage
          .from("comandas-pdfs")
          .upload(storagePath, pdfFile, {
            contentType: "application/pdf",
            upsert: false,
          });

        if (uploadError) {
          setFeedback({
            type: "error",
            message: `Error al subir PDF a Storage: ${uploadError.message}`,
          });
          return;
        }
      }

      const folioValue =
        pdfFolio.trim() ||
        `PDF-${fecha.replaceAll("-", "").slice(2)}-${Math.floor(
          100 + Math.random() * 900
        )}`;

      const { data, error: insertError } = await supabase
        .from("shift_comandas")
        .insert({
          fecha,
          turno: pdfTurno,
          folio: folioValue,
          mesa: pdfMesa.trim() || "PDF",
          huesped: pdfHuesped.trim() || pdfFile.name.replace(/\.pdf$/i, ""),
          pax: Number(pdfPax) || 1,
          estado: "pendiente",
          origen: "pdf_import",
          pdf_url: storagePath,
          pdf_nombre: pdfFile.name,
          notas:
            pdfNotas.trim() ||
            "PDF de Le Chique cargado manualmente para procesamiento.",
          created_by: profile.id,
          updated_by: profile.id,
        })
        .select("*")
        .single();

      if (insertError) {
        setFeedback({ type: "error", message: insertError.message });
        return;
      }

      const created = data as ShiftComanda;
      await recordAudit("shift_comanda.pdf_uploaded", created.id, {
        folio: created.folio,
        pdf_nombre: pdfFile.name,
        pdf_path: storagePath,
        turno: pdfTurno,
        fecha,
      });

      setShowPdfModal(false);
      resetPdfModalState();
      await fetchComandas(fecha, turno);
      await fetchAuditLogs();
      setFeedback({
        type: "info",
        message: `PDF "${pdfFile.name}" cargado y vinculado al folio ${created.folio}.`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleEstadoChange(
    comanda: ShiftComanda,
    nextEstado: ComandaEstado
  ) {
    if (!fullAccess || comanda.estado === nextEstado) return;

    const { error } = await supabase
      .from("shift_comandas")
      .update({
        estado: nextEstado,
        updated_by: profile.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", comanda.id);

    if (error) {
      setFeedback({ type: "error", message: error.message });
      return;
    }

    await recordAudit("shift_comanda.status_updated", comanda.id, {
      folio: comanda.folio,
      from: comanda.estado,
      to: nextEstado,
    });

    await fetchComandas(fecha, turno);
    await fetchAuditLogs();
  }

  async function handleDeleteComanda(comanda: ShiftComanda) {
    if (!allowDelete) return;

    const { error } = await supabase
      .from("shift_comandas")
      .delete()
      .eq("id", comanda.id);

    if (error) {
      setFeedback({ type: "error", message: error.message });
      return;
    }

    await recordAudit("shift_comanda.deleted", comanda.id, {
      folio: comanda.folio,
      mesa: comanda.mesa,
      fecha: comanda.fecha,
    });

    await fetchComandas(fecha, turno);
    await fetchAuditLogs();
  }

  async function handleOpenPdf(comanda: ShiftComanda) {
    const path = comanda.pdf_url ?? comanda.pdf_path;
    if (!fullAccess || !path) return;
    const { data, error } = await supabase.storage
      .from("comandas-pdfs")
      .createSignedUrl(path, 120);

    if (error || !data?.signedUrl) {
      setFeedback({
        type: "error",
        message: error?.message ?? "No se pudo generar enlace del PDF.",
      });
      return;
    }

    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <div className="min-h-screen bg-white text-black flex flex-col">
      {/* Header */}
      <header className="border-b border-black px-6 py-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <BrandLogos
            contextLabel={restrictedPax ? "PAX EN SERVICIO" : "SHIFT_COMANDAS"}
          />
          <span className="hidden xl:inline-block border border-neutral-300 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-700 shrink-0">
            {restrictedPax
              ? "SOLO LECTURA · HOY Y FUTURO"
              : "OPERACIÓN DIRECTA · PDF & MANUAL"}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {profile.role === "admin" && (
            <Link
              href="/admin"
              className="bg-black text-white px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.16em] hover:bg-neutral-800 transition-colors flex items-center gap-1.5"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>ADMIN</span>
            </Link>
          )}

          {fullAccess && (
            <div className="flex items-center gap-2 border border-neutral-300 px-2.5 py-1">
              <Radio className="h-3 w-3 text-black animate-pulse" />
              <span className="font-mono text-[11px] uppercase tracking-wider tabular-nums">
                {presenceUsers.length} activos
              </span>
            </div>
          )}

          <div className="text-right">
            <p className="text-xs font-medium leading-tight">
              {profile.nombre || profile.email}
            </p>
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
              {profile.role} · {ROLE_META[profile.role].label}
            </p>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="border border-black px-3 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] hover:bg-black hover:text-white transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Salir</span>
          </button>
        </div>
      </header>

      {/* Filtros + KPIs */}
      <section className="border-b border-neutral-200 bg-neutral-50 px-6 py-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center border border-neutral-300 bg-white">
              <span className="px-2.5 text-neutral-500">
                <Calendar className="h-3.5 w-3.5" />
              </span>
              <input
                type="date"
                value={fecha}
                min={restrictedPax ? initialDate : undefined}
                onChange={(e) => handleFechaChange(e.target.value)}
                aria-label="Filtrar por fecha"
                className="py-2 pr-2.5 text-xs font-mono focus:outline-none bg-transparent"
              />
              <button
                type="button"
                onClick={() => handleFechaChange(initialDate)}
                className="border-l border-neutral-200 px-2.5 py-2 font-mono text-[10px] uppercase tracking-wider hover:bg-black hover:text-white transition-colors cursor-pointer"
              >
                Hoy
              </button>
            </div>

            <div className="flex items-center border border-neutral-300 bg-white divide-x divide-neutral-200">
              <button
                type="button"
                onClick={() => handleTurnoChange("todos")}
                className={`px-3 py-2 font-mono text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
                  turno === "todos"
                    ? "bg-black text-white"
                    : "bg-white text-black hover:bg-neutral-100"
                }`}
              >
                Todos
              </button>
              {TURNOS.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleTurnoChange(t)}
                  className={`px-3 py-2 font-mono text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
                    turno === t
                      ? "bg-black text-white"
                      : "bg-white text-black hover:bg-neutral-100"
                  }`}
                >
                  {TURNO_LABELS[t]}
                </button>
              ))}
            </div>

            {fullAccess && (
              <select
                value={estadoFilter}
                onChange={(e) =>
                  setEstadoFilter(e.target.value as ComandaEstado | "todos")
                }
                aria-label="Filtrar por estado"
                className="border border-neutral-300 bg-white px-3 py-2 font-mono text-[11px] uppercase tracking-wider focus:border-black focus:outline-none"
              >
                <option value="todos">Estado: Todos</option>
                {COMANDA_ESTADOS.map((est) => (
                  <option key={est} value={est}>
                    {ESTADO_LABELS[est]}
                  </option>
                ))}
              </select>
            )}

            <div className="relative">
              <Search className="h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar mesa, huésped..."
                className="border border-neutral-300 bg-white pl-8 pr-3 py-2 text-xs w-56 focus:border-black focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void fetchComandas(fecha, turno)}
              className="border border-neutral-300 bg-white px-3 py-2 font-mono text-[11px] uppercase tracking-wider hover:border-black transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingData ? "animate-spin" : ""}`}
              />
              <span>Actualizar</span>
            </button>

            {fullAccess && (
              <>
                <button
                  type="button"
                  onClick={() => setShowPdfModal(true)}
                  className="border border-black bg-white text-black px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-100 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>Subir PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowNewModal(true)}
                  className="bg-black text-white px-3.5 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Nueva Comanda</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* KPIs diferenciados por rol */}
        {restrictedPax ? (
          <div className="grid grid-cols-3 gap-3 pt-1">
            <div className="border border-neutral-200 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
                PAX del día ({initialDate})
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums">
                {paxSummary.paxHoy}
              </span>
            </div>
            <div className="border border-neutral-200 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
                PAX futuros (&gt; hoy)
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums">
                {paxSummary.paxFuturosTotal}
              </span>
            </div>
            <div className="border border-neutral-200 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
                PAX fecha seleccionada
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums">
                {metrics.pax}
              </span>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-3 pt-1">
            <div className="border border-neutral-200 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
                Comandas
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums">
                {metrics.total}
              </span>
            </div>
            <div className="border border-neutral-200 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
                Pax total
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums">
                {metrics.pax}
              </span>
            </div>
            <div className="border border-neutral-200 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
                Pendientes
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums">
                {metrics.pendientes}
              </span>
            </div>
            <div className="border border-neutral-200 bg-white px-3.5 py-2.5 flex items-baseline justify-between">
              <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-500">
                PDFs Le Chique
              </span>
              <span className="font-mono text-lg font-semibold tabular-nums">
                {metrics.conPdf}
              </span>
            </div>
          </div>
        )}
      </section>

      {feedback && (
        <div
          className={`px-6 py-3 border-b flex items-center justify-between text-xs ${
            feedback.type === "error"
              ? "bg-black text-white border-black"
              : "bg-neutral-100 text-black border-neutral-300"
          }`}
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 hover:opacity-70 cursor-pointer"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Vista restringida para cocinero / mesero */}
      {restrictedPax ? (
        <main className="flex-1 grid grid-cols-1 lg:grid-cols-12">
          <section className="lg:col-span-8 p-6 lg:border-r lg:border-neutral-200 space-y-4">
            <div className="flex items-center justify-between">
              <h1 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                Listado PAX · {fecha}
              </h1>
              <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                {filteredComandas.length} mesas · {metrics.pax} PAX
              </span>
            </div>

            <div className="border border-neutral-200 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
                    <th className="py-2.5 px-3">Folio</th>
                    <th className="py-2.5 px-3">Mesa</th>
                    <th className="py-2.5 px-3">Turno</th>
                    <th className="py-2.5 px-3">Huésped / Notas</th>
                    <th className="py-2.5 px-3 text-right">PAX</th>
                    <th className="py-2.5 px-3">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 text-xs">
                  {filteredComandas.length === 0 ? (
                    <tr>
                      <td
                        colSpan={6}
                        className="py-10 px-4 text-center text-neutral-500"
                      >
                        No hay PAX registrados para {fecha}.
                      </td>
                    </tr>
                  ) : (
                    filteredComandas.map((comanda) => (
                      <tr key={comanda.id} className="align-top">
                        <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px] font-semibold">
                          {comanda.folio}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono">
                          {comanda.mesa}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px] uppercase text-neutral-700">
                          {TURNO_LABELS[comanda.turno]}
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-medium text-black">
                            {comanda.huesped}
                          </p>
                          {comanda.notas && (
                            <p className="text-[11px] text-neutral-600 mt-0.5">
                              {comanda.notas}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums">
                          {comanda.pax}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="border border-neutral-300 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider">
                            {ESTADO_LABELS[comanda.estado]}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <aside className="lg:col-span-4 bg-neutral-50 p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-black pb-3">
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                PAX Futuros (&gt; {initialDate})
              </h2>
              <span className="font-mono text-[11px] text-neutral-600 tabular-nums">
                {paxSummary.paxFuturosTotal} PAX
              </span>
            </div>

            {paxSummary.futureDays.length === 0 ? (
              <p className="text-xs text-neutral-500">
                Sin fechas futuras cargadas por el momento.
              </p>
            ) : (
              <div className="space-y-2">
                {paxSummary.futureDays.map((day) => (
                  <button
                    key={day.fecha}
                    type="button"
                    onClick={() => handleFechaChange(day.fecha)}
                    className={`w-full border px-3.5 py-2.5 text-left transition-colors cursor-pointer space-y-1.5 ${
                      fecha === day.fecha
                        ? "border-black bg-black text-white"
                        : "border-neutral-200 bg-white hover:border-black"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="font-mono text-xs font-semibold">
                          {day.fecha}
                        </p>
                        <p
                          className={`font-mono text-[10px] uppercase ${
                            fecha === day.fecha
                              ? "text-neutral-300"
                              : "text-neutral-500"
                          }`}
                        >
                          {day.comandas} comandas
                        </p>
                      </div>
                      <span className="font-mono text-sm font-semibold tabular-nums">
                        {day.pax} PAX
                      </span>
                    </div>
                    <div
                      className={`flex flex-wrap gap-2 font-mono text-[10px] uppercase ${
                        fecha === day.fecha
                          ? "text-neutral-300"
                          : "text-neutral-600"
                      }`}
                    >
                      <span>Comida: {day.byTurno.comida}</span>
                      <span>· Cena: {day.byTurno.cena}</span>
                      <span>· Privado: {day.byTurno.evento_privado}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </aside>
        </main>
      ) : (
        /* Vista operativa completa: admin / gerente_capitan / hostess */
        <main className="flex-1 grid grid-cols-1 lg:grid-cols-12">
          <section className="lg:col-span-8 p-6 lg:border-r lg:border-neutral-200 space-y-6">
            <div className="flex items-center justify-between">
              <h1 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                shift_comandas · {fecha}
              </h1>
              <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                {filteredComandas.length} registros
              </span>
            </div>

            <div className="border border-neutral-200 overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-black bg-neutral-50 font-mono text-[10px] uppercase tracking-[0.16em] text-neutral-600">
                    <th className="py-2.5 px-3">Folio</th>
                    <th className="py-2.5 px-3">Mesa</th>
                    <th className="py-2.5 px-3">Turno</th>
                    <th className="py-2.5 px-3">Huésped / Notas</th>
                    <th className="py-2.5 px-3 text-right">Pax</th>
                    <th className="py-2.5 px-3">Estado</th>
                    <th className="py-2.5 px-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200 text-xs">
                  {filteredComandas.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-10 px-4 text-center text-neutral-500"
                      >
                        No hay registros en{" "}
                        <code className="font-mono">shift_comandas</code> para
                        los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    filteredComandas.map((comanda) => (
                      <tr
                        key={comanda.id}
                        className="hover:bg-neutral-50 transition-colors align-top"
                      >
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="font-mono text-[11px] font-semibold bg-black text-white px-2 py-0.5">
                            {comanda.folio}
                          </span>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono">
                          {comanda.mesa}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono text-[11px] uppercase text-neutral-700">
                          {TURNO_LABELS[comanda.turno]}
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <p className="font-medium text-black">
                            {comanda.huesped}
                          </p>
                          {comanda.notas && (
                            <p className="text-[11px] text-neutral-600 mt-0.5">
                              {comanda.notas}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {comanda.pax}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <select
                            value={comanda.estado}
                            onChange={(e) =>
                              void handleEstadoChange(
                                comanda,
                                e.target.value as ComandaEstado
                              )
                            }
                            aria-label={`Estado de ${comanda.folio}`}
                            className={`border px-2 py-1 font-mono text-[10px] uppercase tracking-wider focus:outline-none ${
                              comanda.estado === "cerrada"
                                ? "border-neutral-300 bg-neutral-100 text-neutral-600"
                                : "border-black bg-white text-black"
                            }`}
                          >
                            {COMANDA_ESTADOS.map((est) => (
                              <option key={est} value={est}>
                                {ESTADO_LABELS[est]}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {(comanda.pdf_url || comanda.pdf_path) && (
                              <button
                                type="button"
                                onClick={() => void handleOpenPdf(comanda)}
                                className="border border-neutral-300 px-2 py-1 font-mono text-[10px] uppercase tracking-wider hover:border-black transition-colors inline-flex items-center gap-1 cursor-pointer"
                                title={comanda.pdf_nombre ?? "Ver PDF"}
                              >
                                <FileText className="h-3 w-3" />
                                <span>VER PDF</span>
                              </button>
                            )}
                            {allowDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteComanda(comanda)}
                                className="border border-neutral-300 p-1 text-neutral-600 hover:border-black hover:text-black transition-colors cursor-pointer"
                                title="Eliminar comanda"
                                aria-label={`Eliminar ${comanda.folio}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="border border-black bg-neutral-50 p-5 flex items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="font-mono text-[11px] uppercase tracking-[0.18em] font-semibold">
                  Módulo de PDFs · Le Chique
                </p>
                <p className="text-xs text-neutral-700">
                  Base lista para carga y procesamiento posterior de hojas de
                  servicio y comandas en PDF hacia el bucket{" "}
                  <code className="font-mono">comandas-pdfs</code>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPdfModal(true)}
                className="border border-black bg-black text-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 transition-colors flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <FileUp className="h-3.5 w-3.5" />
                <span>Cargar PDF</span>
              </button>
            </div>
          </section>

          {/* Panel derecho: Presencia en vivo + audit_logs */}
          <aside className="lg:col-span-4 bg-neutral-50 divide-y divide-neutral-200 flex flex-col">
            <div className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4" />
                  <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                    Presencia en vivo
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                  {presenceUsers.length} activos
                </span>
              </div>

              <div className="space-y-2">
                {presenceUsers.length === 0 ? (
                  <p className="text-xs text-neutral-500">
                    Conectando canal de presencia...
                  </p>
                ) : (
                  presenceUsers.map((u) => (
                    <div
                      key={u.user_id}
                      className="border border-neutral-200 bg-white px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">
                          {u.nombre || u.email}
                        </p>
                        {u.current_filter && (
                          <p className="font-mono text-[10px] text-neutral-500">
                            {u.current_filter}
                          </p>
                        )}
                      </div>
                      <span className="font-mono text-[10px] uppercase tracking-wider bg-black text-white px-1.5 py-0.5 shrink-0">
                        {u.role}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="p-6 space-y-4 flex-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Clock className="h-4 w-4" />
                  <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                    audit_logs
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-neutral-500 tabular-nums">
                  {auditLogs.length} eventos
                </span>
              </div>

              <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-neutral-500">
                    Sin eventos registrados aún.
                  </p>
                ) : (
                  auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="border border-neutral-200 bg-white p-3 space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] uppercase tracking-wider font-semibold">
                          {log.action}
                        </span>
                        <span className="font-mono text-[10px] text-neutral-500 tabular-nums">
                          {new Date(log.created_at).toLocaleTimeString(
                            "es-MX",
                            {
                              hour: "2-digit",
                              minute: "2-digit",
                            }
                          )}
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-700 truncate">
                        {log.actor_email}{" "}
                        <span className="font-mono text-[10px] text-neutral-500">
                          ({log.actor_role})
                        </span>
                      </p>
                      {log.details && Object.keys(log.details).length > 0 && (
                        <p className="font-mono text-[10px] text-neutral-500 truncate">
                          {JSON.stringify(log.details)}
                        </p>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </aside>
        </main>
      )}

      {/* Modal: Nueva Comanda Manual */}
      {fullAccess && showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-black w-full max-w-md p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                Nueva Comanda · shift_comandas
              </h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="p-1 hover:bg-neutral-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateComanda} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Turno
                  </label>
                  <select
                    value={newTurno}
                    onChange={(e) => setNewTurno(e.target.value as Turno)}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs bg-white focus:border-black focus:outline-none"
                  >
                    {TURNOS.map((t) => (
                      <option key={t} value={t}>
                        {TURNO_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Folio (opcional)
                  </label>
                  <input
                    type="text"
                    value={newFolio}
                    onChange={(e) => setNewFolio(e.target.value)}
                    placeholder="Auto"
                    className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Mesa
                  </label>
                  <input
                    type="text"
                    required
                    value={newMesa}
                    onChange={(e) => setNewMesa(e.target.value)}
                    placeholder="M-04"
                    className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Pax
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={newPax}
                    onChange={(e) => setNewPax(Number(e.target.value))}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  Huésped / Referencia
                </label>
                <input
                  type="text"
                  required
                  value={newHuesped}
                  onChange={(e) => setNewHuesped(e.target.value)}
                  placeholder="Nombre de reserva"
                  className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  Notas / Alergias
                </label>
                <textarea
                  rows={2}
                  value={newNotas}
                  onChange={(e) => setNewNotas(e.target.value)}
                  placeholder="Sin mariscos, menú degustación..."
                  className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewModal(false)}
                  className="border border-neutral-300 px-4 py-2 font-mono text-[11px] uppercase tracking-wider cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="bg-black text-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 disabled:bg-neutral-400 cursor-pointer"
                >
                  {submitting ? "Guardando..." : "Guardar Comanda"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Subir PDF */}
      {fullAccess && showPdfModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-black w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                Cargar y Leer PDF · Le Chique
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowPdfModal(false);
                  resetPdfModalState();
                }}
                className="p-1 hover:bg-neutral-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-neutral-600">
              Al seleccionar un PDF se sube al bucket privado{" "}
              <code className="font-mono">comandas-pdfs</code> y se extrae su
              texto automáticamente con <code className="font-mono">/api/parse-pdf</code>.
            </p>

            <form onSubmit={handleUploadPdf} className="space-y-4">
              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  Archivo PDF
                </label>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  required
                  onChange={(e) =>
                    void handlePdfFileSelected(e.target.files?.[0] ?? null)
                  }
                  className="w-full border border-neutral-300 px-3 py-2 text-xs bg-white file:mr-3 file:border-0 file:bg-black file:text-white file:px-2.5 file:py-1 file:font-mono file:text-[10px] file:uppercase"
                />
              </div>

              {pdfParsing && (
                <div className="border border-black bg-neutral-100 px-3 py-2 font-mono text-[11px] uppercase tracking-wider">
                  Subiendo a comandas-pdfs y extrayendo texto...
                </div>
              )}

              {pdfParsePreview !== null && (
                <div className="border border-neutral-300 bg-neutral-50 p-3 space-y-2">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    <span>
                      Lectura automática ({pdfPageCount ?? 1} pág.)
                    </span>
                    <span>
                      {pdfDetectedList.length} líneas detectadas
                    </span>
                  </div>
                  <pre className="text-[11px] font-mono text-neutral-800 whitespace-pre-wrap max-h-28 overflow-y-auto border-t border-neutral-200 pt-2">
                    {pdfParsePreview || "Sin texto legible en el PDF."}
                  </pre>
                  {pdfDetectedList.length > 1 && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleImportDetectedPdfRows()}
                      className="w-full border border-black bg-white text-black hover:bg-black hover:text-white transition-colors py-2 font-mono text-[10px] uppercase tracking-wider cursor-pointer"
                    >
                      Importar {pdfDetectedList.length} comandas detectadas
                    </button>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Turno
                  </label>
                  <select
                    value={pdfTurno}
                    onChange={(e) => setPdfTurno(e.target.value as Turno)}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs bg-white focus:border-black focus:outline-none"
                  >
                    {TURNOS.map((t) => (
                      <option key={t} value={t}>
                        {TURNO_LABELS[t]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Folio (opcional)
                  </label>
                  <input
                    type="text"
                    value={pdfFolio}
                    onChange={(e) => setPdfFolio(e.target.value)}
                    placeholder="Auto"
                    className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Mesa / Área
                  </label>
                  <input
                    type="text"
                    value={pdfMesa}
                    onChange={(e) => setPdfMesa(e.target.value)}
                    placeholder="PDF"
                    className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Pax
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={pdfPax}
                    onChange={(e) => setPdfPax(Number(e.target.value))}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  Etiqueta / Huésped
                </label>
                <input
                  type="text"
                  value={pdfHuesped}
                  onChange={(e) => setPdfHuesped(e.target.value)}
                  placeholder="Nombre del archivo si se omite"
                  className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  Notas
                </label>
                <input
                  type="text"
                  value={pdfNotas}
                  onChange={(e) => setPdfNotas(e.target.value)}
                  placeholder="Hoja de turno importada manualmente"
                  className="w-full border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPdfModal(false)}
                  className="border border-neutral-300 px-4 py-2 font-mono text-[11px] uppercase tracking-wider cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting || !pdfFile}
                  className="bg-black text-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 disabled:bg-neutral-400 cursor-pointer"
                >
                  {submitting ? "Subiendo..." : "Subir y Registrar"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <EditorialFooter />
    </div>
  );
}
