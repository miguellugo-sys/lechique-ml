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
  BarChart3,
  BookOpen,
  ClipboardCheck,
  Clock,
  DollarSign,
  FileUp,
  LogOut,
  Menu,
  Radio,
  Shield,
  Sparkles,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { BrandLogos } from "@/components/brand-logos";
import { EditorialFooter } from "@/components/editorial-footer";
import { AssistantDrawer } from "@/components/ops/assistant-drawer";
import { CapturaCierreView } from "@/components/ops/captura-cierre-view";
import { ComandasDiaView } from "@/components/ops/comandas-dia-view";
import { DashboardHistoricoView } from "@/components/ops/dashboard-historico-view";
import { MenuAlergiasView } from "@/components/ops/menu-alergias-view";
import { ReporteCajaView } from "@/components/ops/reporte-caja-view";
import {
  applyAllergyRules,
  type ParserAllergyTemplate,
  type ParserMenuItem,
} from "@/lib/opentableParser";
import { getSupabaseClient } from "@/lib/supabase";
import {
  canDeleteComanda,
  hasFullComandasAccess,
  isRestrictedPaxRole,
  ROLE_META,
  TURNO_LABELS,
} from "@/lib/roles";
import {
  TURNOS,
  type AllergyTemplate,
  type AuditLog,
  type MenuItem,
  type OpsSection,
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
  initialMenuItems?: MenuItem[];
  initialAllergies?: AllergyTemplate[];
  schemaWarning?: string | null;
}

const SECTION_LABELS: Record<OpsSection, string> = {
  comandas: "Comandas del Día",
  caja: "Reporte de Caja",
  cierre: "Captura de Cierre",
  historico: "Dashboard Histórico",
  menu: "Menú y Alergias",
};

export function ComandasWorkspace({
  profile,
  initialDate,
  initialComandas,
  initialUpcomingComandas = [],
  initialAuditLogs,
  initialMenuItems = [],
  initialAllergies = [],
  schemaWarning,
}: ComandasWorkspaceProps) {
  const router = useRouter();
  const supabase = useMemo(() => getSupabaseClient(), []);

  const restrictedPax = isRestrictedPaxRole(profile.role);
  const fullAccess = hasFullComandasAccess(profile.role);
  const allowDelete = canDeleteComanda(profile.role);

  const [activeSection, setActiveSection] = useState<OpsSection>("comandas");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [fecha, setFecha] = useState(initialDate);
  const [turno, setTurno] = useState<Turno | "todos">("todos");

  const [comandas, setComandas] = useState<ShiftComanda[]>(initialComandas);
  const [upcomingComandas, setUpcomingComandas] = useState<ShiftComanda[]>(
    initialUpcomingComandas
  );
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(initialAuditLogs);
  const [menuItems, setMenuItems] = useState<MenuItem[]>(initialMenuItems);
  const [allergyTemplates, setAllergyTemplates] =
    useState<AllergyTemplate[]>(initialAllergies);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(schemaWarning ? { type: "error", message: schemaWarning } : null);

  // Modales: Agregar Manual & Subir PDF
  const [showNewModal, setShowNewModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Nueva comanda manual
  const [newTurno, setNewTurno] = useState<Turno>("cena");
  const [newFolio, setNewFolio] = useState("");
  const [newMesa, setNewMesa] = useState("");
  const [newHora, setNewHora] = useState("20:00");
  const [newCategoria, setNewCategoria] = useState("HUESPED XCARET");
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
      folio?: string;
      hora?: string;
      mesa: string;
      huesped: string;
      pax: number;
      turno: Turno;
      categoria?: string;
      room_number?: string;
      allergies?: string;
      notas: string;
      menu_changes?: Array<{
        sort_order: number;
        section: string;
        original_dish: string;
        replacement_dish: string;
        reason: string;
      }>;
    }>
  >([]);
  const [pdfTurno, setPdfTurno] = useState<Turno>("cena");
  const [pdfFolio, setPdfFolio] = useState("");
  const [pdfMesa, setPdfMesa] = useState("PDF");
  const [pdfHuesped, setPdfHuesped] = useState("");
  const [pdfPax, setPdfPax] = useState(2);
  const [pdfNotas, setPdfNotas] = useState("");

  const notify = useCallback((type: "info" | "error", message: string) => {
    setFeedback({ type, message });
  }, []);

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

  const reloadMenuAndAllergies = useCallback(async () => {
    if (!fullAccess) return;
    const [mRes, aRes] = await Promise.all([
      supabase
        .from("menu_items")
        .select("*")
        .order("orden", { ascending: true }),
      supabase.from("allergy_templates").select("*"),
    ]);
    if (mRes.data) setMenuItems(mRes.data as MenuItem[]);
    if (aRes.data) setAllergyTemplates(aRes.data as AllergyTemplate[]);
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
      config: { presence: { key: profile.id } },
    });

    presenceChannel
      .on("presence", { event: "sync" }, () => {
        const state = presenceChannel.presenceState<PresenceUser>();
        const flat: PresenceUser[] = [];
        for (const entries of Object.values(state)) {
          if (entries.length > 0) flat.push(entries[0]);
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
            current_filter: `${SECTION_LABELS[activeSection]} · ${fecha}`,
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
    activeSection,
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
          hora: newHora.trim() || "20:00",
          categoria: newCategoria,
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
        message: `Comanda ${created.folio} agregada.`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUpdateComanda(
    id: string,
    patch: Partial<ShiftComanda>,
    auditAction = "shift_comanda.updated"
  ) {
    if (!fullAccess) return;
    const { error } = await supabase
      .from("shift_comandas")
      .update({
        ...patch,
        updated_by: profile.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);

    if (error) {
      setFeedback({ type: "error", message: error.message });
      return;
    }

    await recordAudit(auditAction, id, patch as Record<string, unknown>);
    await fetchComandas(fecha, turno);
    await fetchAuditLogs();
    setFeedback({ type: "info", message: "Comanda actualizada." });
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
    });
    await fetchComandas(fecha, turno);
    await fetchAuditLogs();
  }

  async function handleClearAll() {
    if (!allowDelete || comandas.length === 0) return;
    const { error } = await supabase
      .from("shift_comandas")
      .delete()
      .eq("fecha", fecha);

    if (error) {
      setFeedback({ type: "error", message: error.message });
      return;
    }

    await recordAudit("shift_comanda.cleared_day", null, {
      fecha,
      count: comandas.length,
    });
    await fetchComandas(fecha, turno);
    await fetchAuditLogs();
    setFeedback({
      type: "info",
      message: `Se limpiaron las comandas de ${fecha}.`,
    });
  }

  async function handleRecalculateAllergies() {
    if (!fullAccess || comandas.length === 0) return;
    let updatedCount = 0;

    const parserMenu: ParserMenuItem[] = menuItems.map((m) => ({
      id: m.id,
      sort_order: Number(m.orden) || 1,
      section: m.seccion,
      dish_name: m.platillo,
      active: m.activo,
    }));

    const parserTemplates: ParserAllergyTemplate[] = allergyTemplates
      .filter((a) => a.activo)
      .map((a) => ({
        id: a.id,
        keyword: a.keyword,
        replacement_rule: a.sustitucion_sugerida,
      }));

    for (const c of comandas) {
      const { cleanAllergies, changes } = applyAllergyRules(
        `${c.huesped} ${c.notas ?? ""}`,
        parserTemplates,
        parserMenu
      );

      const nextSubs: Record<string, string> = { ...(c.sustituciones ?? {}) };
      for (const ch of changes) {
        const matchedDish = menuItems.find(
          (m) => m.platillo === ch.original_dish
        );
        if (matchedDish && !nextSubs[matchedDish.id]) {
          nextSubs[matchedDish.id] = ch.replacement_dish;
        }
      }

      const labels = cleanAllergies
        ? cleanAllergies.split(" // ").filter(Boolean)
        : [];
      const appliedCount = Object.values(nextSubs).filter(
        (v) => typeof v === "string" && v.trim().length > 0
      ).length;

      if (labels.length > 0 || appliedCount > 0) {
        updatedCount += 1;
        await supabase
          .from("shift_comandas")
          .update({
            alergias_limpias: labels,
            cambios_aplicados: appliedCount,
            sustituciones: nextSubs,
            updated_by: profile.id,
          })
          .eq("id", c.id);
      }
    }

    await fetchComandas(fecha, turno);
    setFeedback({
      type: "info",
      message: `Alergias recalculadas en ${updatedCount} reservas usando ${allergyTemplates.length} plantillas.`,
    });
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

      // Convertir PDF a base64 para lectura inteligente con Gemini (/api/parse-opentable)
      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const pdfBase64 = btoa(binary);

      const geminiRes = await fetch("/api/ai/parse-opentable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdfBase64,
          menuItems,
          allergyTemplates,
        }),
      });

      if (geminiRes.ok) {
        const geminiJson = (await geminiRes.json()) as {
          service_summary?: string;
          reservations?: Array<{
            folio?: string;
            reservation_time: string;
            guest_name: string;
            pax: number;
            table_number?: string;
            category?: string;
            room_number?: string;
            allergies?: string;
            celebrations?: string;
            notes?: string;
            menu_changes?: Array<{
              sort_order: number;
              section: string;
              original_dish: string;
              replacement_dish: string;
              reason: string;
            }>;
          }>;
        };

        const reservations = geminiJson.reservations ?? [];
        const mapped = reservations.map((r, idx) => ({
          folio: r.folio || `OT-${String(idx + 1).padStart(2, "0")}`,
          hora: r.reservation_time,
          mesa: r.table_number || "PDF",
          huesped: r.guest_name,
          pax: Number(r.pax) || 2,
          turno: pdfTurno,
          categoria: r.category,
          room_number: r.room_number,
          allergies: r.allergies,
          notas: [r.celebrations, r.notes].filter(Boolean).join(" · "),
          menu_changes: r.menu_changes,
        }));

        // Inserción automática en shift_comandas al recibir reservations de Gemini
        if (mapped.length > 0) {
          const baseCode = fecha.replaceAll("-", "").slice(2);
          const rowsToInsert = mapped.map((item, idx) => {
            const subs: Record<string, string> = {};
            for (const ch of item.menu_changes ?? []) {
              const matched = menuItems.find(
                (m) => m.platillo === ch.original_dish
              );
              if (matched) subs[matched.id] = ch.replacement_dish;
            }
            const labels = item.allergies
              ? item.allergies
                  .split(/\/\/|,/)
                  .map((s) => s.trim())
                  .filter(Boolean)
              : [];

            return {
              fecha,
              turno: item.turno || pdfTurno,
              folio:
                item.folio ||
                `OT-${baseCode}-${String(idx + 1).padStart(2, "0")}`,
              mesa: item.mesa || "PDF",
              hora: item.hora || "20:00",
              categoria:
                item.categoria === "PREFERENTE"
                  ? "PREFERENTE"
                  : "HUÉSPED XCARET",
              habitacion: item.room_number || null,
              alergias_limpias: labels,
              cambios_aplicados: Object.keys(subs).length,
              sustituciones: subs,
              huesped: item.huesped,
              pax: item.pax || 2,
              estado: "pendiente" as const,
              origen: "pdf_import" as const,
              pdf_url: storagePath,
              pdf_nombre: file.name,
              notas: item.notas || `Importado de ${file.name}`,
              created_by: profile.id,
              updated_by: profile.id,
            };
          });

          const { data: insertedRows, error: batchError } = await supabase
            .from("shift_comandas")
            .insert(rowsToInsert)
            .select("*");

          if (!batchError) {
            await recordAudit("shift_comanda.ai_pdf_imported", null, {
              pdf_nombre: file.name,
              pdf_url: storagePath,
              count: insertedRows?.length ?? rowsToInsert.length,
              fecha,
            });
            setShowPdfModal(false);
            resetPdfModalState();
            await fetchComandas(fecha, turno);
            await fetchAuditLogs();
            setFeedback({
              type: "info",
              message: `Gemini IA importó ${insertedRows?.length ?? rowsToInsert.length} reservaciones desde "${file.name}".`,
            });
            return;
          }
        }

        setPdfPageCount(1);
        setPdfParsePreview(
          geminiJson.service_summary ||
            mapped
              .map(
                (m) =>
                  `${m.hora} · ${m.huesped} (${m.pax} PAX)${
                    m.allergies ? ` · ⚠️ ${m.allergies}` : ""
                  }`
              )
              .join("\n")
        );
        setPdfDetectedList(mapped);

        if (mapped[0]) {
          setPdfMesa(mapped[0].mesa);
          setPdfHuesped(mapped[0].huesped);
          setPdfPax(mapped[0].pax);
          setPdfNotas(mapped[0].notas);
        }
        return;
      }

      // Fallback local con pdfjs-dist (/api/parse-pdf) si GEMINI_API_KEY no está configurada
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
    } finally {
      setPdfParsing(false);
    }
  }

  async function handleImportDetectedPdfRows() {
    if (!fullAccess || !pdfFile || !pdfStoragePath || pdfDetectedList.length === 0) {
      return;
    }

    setSubmitting(true);
    try {
      const baseCode = fecha.replaceAll("-", "").slice(2);
      const rowsToInsert = pdfDetectedList.map((item, idx) => {
        const subs: Record<string, string> = {};
        for (const ch of item.menu_changes ?? []) {
          const matched = menuItems.find(
            (m) => m.platillo === ch.original_dish
          );
          if (matched) subs[matched.id] = ch.replacement_dish;
        }
        const labels = item.allergies
          ? item.allergies.split(" // ").filter(Boolean)
          : [];

        return {
          fecha,
          turno: item.turno || pdfTurno,
          folio:
            item.folio ||
            `OT-${baseCode}-${String(idx + 1).padStart(2, "0")}`,
          mesa: item.mesa || "PDF",
          hora: item.hora || "20:00",
          categoria:
            item.categoria === "PREFERENTE" ? "PREFERENTE" : "HUESPED XCARET",
          habitacion: item.room_number || null,
          alergias_limpias: labels,
          cambios_aplicados: Object.keys(subs).length,
          sustituciones: subs,
          huesped: item.huesped,
          pax: item.pax || 2,
          estado: "pendiente" as const,
          origen: "pdf_import" as const,
          pdf_url: pdfStoragePath,
          pdf_nombre: pdfFile.name,
          notas: item.notas || `Importado de ${pdfFile.name}`,
          created_by: profile.id,
          updated_by: profile.id,
        };
      });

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
        pdf_url: pdfStoragePath,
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

    setSubmitting(true);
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
            message: `Error al subir PDF: ${uploadError.message}`,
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
        pdf_url: storagePath,
      });

      setShowPdfModal(false);
      resetPdfModalState();
      await fetchComandas(fecha, turno);
      await fetchAuditLogs();
      setFeedback({
        type: "info",
        message: `PDF "${pdfFile.name}" vinculado al folio ${created.folio}.`,
      });
    } finally {
      setSubmitting(false);
    }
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

  const navItems: Array<{
    id: OpsSection;
    label: string;
    icon: typeof UtensilsCrossed;
  }> = [
    { id: "comandas", label: "Comandas del Día", icon: UtensilsCrossed },
    { id: "caja", label: "Reporte de Caja", icon: DollarSign },
    { id: "cierre", label: "Captura de Cierre", icon: ClipboardCheck },
    { id: "historico", label: "Dashboard Histórico", icon: BarChart3 },
    { id: "menu", label: "Menú y Alergias", icon: BookOpen },
  ];

  return (
    <div className="min-h-screen bg-white text-black flex flex-col">
      {/* Cabecera GuestCenter */}
      <header className="border-b border-black px-5 py-3 flex items-center justify-between gap-4 bg-white">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((prev) => !prev)}
            className="lg:hidden border border-black p-1.5 hover:bg-black hover:text-white transition-colors cursor-pointer"
            aria-label="Alternar barra lateral"
          >
            {sidebarOpen ? (
              <X className="h-4 w-4" />
            ) : (
              <Menu className="h-4 w-4" />
            )}
          </button>
          <BrandLogos contextLabel={SECTION_LABELS[activeSection]} />
          <span className="hidden xl:inline-flex items-center gap-1.5 border border-black px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.16em]">
            <span className="h-1.5 w-1.5 bg-black rounded-full animate-pulse" />
            <span>
              {restrictedPax
                ? `Turno activo · SOLO PAX · ${fecha} (Cancún)`
                : `Turno activo · ${SECTION_LABELS[activeSection]} · ${fecha} (Cancún)`}
            </span>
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
            <div className="hidden sm:flex items-center gap-2 border border-neutral-300 px-2.5 py-1">
              <Radio className="h-3 w-3 text-black animate-pulse" />
              <span className="font-mono text-[11px] uppercase tracking-wider tabular-nums">
                {presenceUsers.length} activos
              </span>
            </div>
          )}

          <div className="text-right hidden sm:block">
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

      {/* Shell: Barra lateral fija estilo OpenTable + Área principal */}
      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Sidebar izquierda fija en escritorio y colapsable en móvil */}
        <aside
          className={`${
            sidebarOpen ? "flex" : "hidden"
          } lg:flex lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-neutral-200 bg-neutral-50 flex-col justify-between p-4 gap-6`}
        >
          <div className="space-y-4">
            <div className="border-b border-neutral-200 pb-3 px-2">
              <p className="font-mono text-xs uppercase tracking-[0.2em] font-semibold">
                LE CHIQUE
              </p>
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-neutral-500">
                SISTEMA OPERATIVO
              </p>
            </div>

            <div className="space-y-1">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-neutral-500 px-2">
                Navegación Operativa
              </p>
              <nav className="space-y-1">
                {navItems
                  .filter((item) => !restrictedPax || item.id === "comandas")
                  .map((item) => {
                    const Icon = item.icon;
                    const isActive = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveSection(item.id);
                          setSidebarOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 text-left font-mono text-[11px] uppercase tracking-wider transition-colors cursor-pointer ${
                          isActive
                            ? "bg-black text-white font-semibold"
                            : "text-black hover:bg-neutral-200/70"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}

                {profile.role === "admin" && (
                  <Link
                    href="/admin"
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left font-mono text-[11px] uppercase tracking-wider border border-black bg-white text-black hover:bg-black hover:text-white transition-colors mt-2"
                  >
                    <Shield className="h-3.5 w-3.5 shrink-0" />
                    <span>Panel Admin</span>
                  </Link>
                )}
              </nav>
            </div>

            {fullAccess && (
              <div className="border border-black bg-white p-3 space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold">
                  OpenTable del Día
                </p>
                <p className="text-[11px] text-neutral-600 leading-snug">
                  Sube el PDF de OpenTable al bucket{" "}
                  <code className="font-mono">comandas-pdfs</code> para
                  precargar reservas y Caja.
                </p>
                <button
                  type="button"
                  onClick={() => setShowPdfModal(true)}
                  className="w-full bg-black text-white py-2 font-mono text-[10px] uppercase tracking-wider hover:bg-neutral-800 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  <span>Subir PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRecalculateAllergies()}
                  className="w-full border border-black bg-white text-black py-1.5 font-mono text-[10px] uppercase tracking-wider hover:bg-neutral-100 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>Recalcular Alergias Limpias</span>
                </button>
              </div>
            )}
          </div>

          {/* Presencia + audit_logs compactos en sidebar para acceso completo */}
          {fullAccess && (
            <div className="space-y-4 border-t border-neutral-200 pt-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  <span className="flex items-center gap-1">
                    <Users className="h-3 w-3" /> En vivo
                  </span>
                  <span>{presenceUsers.length}</span>
                </div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {presenceUsers.map((u) => (
                    <div
                      key={u.user_id}
                      className="flex items-center justify-between text-[11px] bg-white border border-neutral-200 px-2 py-1"
                    >
                      <span className="truncate pr-1">
                        {u.nombre || u.email}
                      </span>
                      <span className="font-mono text-[9px] uppercase bg-black text-white px-1">
                        {u.role}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                  <span className="flex items-center gap-1">
                    <Clock className="h-3 w-3" /> audit_logs
                  </span>
                  <span>{auditLogs.length}</span>
                </div>
                <div className="space-y-1 max-h-36 overflow-y-auto">
                  {auditLogs.slice(0, 8).map((log) => (
                    <div
                      key={log.id}
                      className="text-[10px] bg-white border border-neutral-200 px-2 py-1"
                    >
                      <div className="flex justify-between font-mono font-semibold">
                        <span className="truncate">{log.action}</span>
                        <span className="text-neutral-500">
                          {new Date(log.created_at).toLocaleTimeString(
                            "es-MX",
                            { hour: "2-digit", minute: "2-digit" }
                          )}
                        </span>
                      </div>
                      <p className="text-neutral-500 truncate">
                        {log.actor_email}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </aside>

        {/* Área de trabajo principal */}
        <main className="flex-1 min-w-0 flex flex-col">
          {feedback && (
            <div
              className={`px-6 py-2.5 border-b flex items-center justify-between text-xs ${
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

          <div className="flex-1 p-6">
            {(activeSection === "comandas" || restrictedPax) && (
              <ComandasDiaView
                profile={profile}
                fecha={fecha}
                initialDate={initialDate}
                turno={turno}
                comandas={comandas}
                upcomingComandas={upcomingComandas}
                menuItems={menuItems}
                allergyTemplates={allergyTemplates}
                loadingData={loadingData}
                onFechaChange={handleFechaChange}
                onTurnoChange={handleTurnoChange}
                onRefresh={() => void fetchComandas(fecha, turno)}
                onOpenNewModal={() => setShowNewModal(true)}
                onUpdateComanda={handleUpdateComanda}
                onDeleteComanda={handleDeleteComanda}
                onClearAll={handleClearAll}
                onOpenPdf={handleOpenPdf}
                onRecalculateAllergies={handleRecalculateAllergies}
              />
            )}

            {fullAccess && activeSection === "caja" && (
              <ReporteCajaView
                profile={profile}
                fecha={fecha}
                comandas={comandas}
                onNotify={notify}
                onAudit={recordAudit}
              />
            )}

            {fullAccess && activeSection === "cierre" && (
              <CapturaCierreView
                profile={profile}
                initialDate={fecha}
                comandas={comandas}
                onNotify={notify}
                onAudit={recordAudit}
              />
            )}

            {fullAccess && activeSection === "historico" && (
              <DashboardHistoricoView initialDate={fecha} />
            )}

            {fullAccess && activeSection === "menu" && (
              <MenuAlergiasView
                menuItems={menuItems}
                allergyTemplates={allergyTemplates}
                onReloadMenuAndAllergies={reloadMenuAndAllergies}
                onNotify={notify}
                onAudit={recordAudit}
              />
            )}
          </div>
        </main>
      </div>

      {/* Modal: + Agregar Manual */}
      {fullAccess && showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white border border-black w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                Agregar Comanda Manual
              </h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="p-1 hover:bg-neutral-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateComanda} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Turno
                  </label>
                  <select
                    value={newTurno}
                    onChange={(e) => setNewTurno(e.target.value as Turno)}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs bg-white"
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
                    Hora
                  </label>
                  <input
                    type="text"
                    value={newHora}
                    onChange={(e) => setNewHora(e.target.value)}
                    placeholder="20:00"
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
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
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    PAX
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={newPax}
                    onChange={(e) => setNewPax(Number(e.target.value))}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Folio
                  </label>
                  <input
                    type="text"
                    value={newFolio}
                    onChange={(e) => setNewFolio(e.target.value)}
                    placeholder="Auto"
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Categoría
                  </label>
                  <select
                    value={newCategoria}
                    onChange={(e) => setNewCategoria(e.target.value)}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs bg-white"
                  >
                    <option value="HUESPED XCARET">HUÉSPED XCARET</option>
                    <option value="PREFERENTE">PREFERENTE</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Apellido / Huésped
                  </label>
                  <input
                    type="text"
                    required
                    value={newHuesped}
                    onChange={(e) => setNewHuesped(e.target.value)}
                    placeholder="Apellido"
                    className="w-full border border-neutral-300 px-3 py-2 text-xs"
                  />
                </div>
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
                  className="w-full border border-neutral-300 px-3 py-2 text-xs"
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
                OpenTable del Día · Cargar y Leer PDF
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
                <div className="border border-black bg-black text-white px-3 py-2 font-mono text-[11px] uppercase tracking-wider">
                  ANALIZANDO PDF CON GEMINI IA...
                </div>
              )}

              {pdfParsePreview !== null && (
                <div className="border border-neutral-300 bg-neutral-50 p-3 space-y-2">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    <span>Lectura automática ({pdfPageCount ?? 1} pág.)</span>
                    <span>{pdfDetectedList.length} líneas detectadas</span>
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
                    className="w-full border border-neutral-300 px-3 py-2 text-xs bg-white"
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
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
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
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    PAX
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={200}
                    value={pdfPax}
                    onChange={(e) => setPdfPax(Number(e.target.value))}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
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
                  className="w-full border border-neutral-300 px-3 py-2 text-xs"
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
                  className="w-full border border-neutral-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowPdfModal(false);
                    resetPdfModalState();
                  }}
                  className="border border-neutral-300 px-4 py-2 font-mono text-[11px] uppercase tracking-wider cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting || !pdfFile}
                  className="bg-black text-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-neutral-800 disabled:bg-neutral-400 cursor-pointer"
                >
                  {submitting ? "Subiendo..." : "Guardar Comanda PDF"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AssistantDrawer
        role={profile.role}
        currentDate={fecha}
        comandasToday={comandas}
        futurePax={upcomingComandas}
        menuItems={menuItems}
      />

      <EditorialFooter />
    </div>
  );
}
