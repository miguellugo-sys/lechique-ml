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
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  DollarSign,
  FileUp,
  LogOut,
  Search,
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
import { MobileServiceView } from "@/components/ops/mobile-service-view";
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
  TURNO_LABELS,
} from "@/lib/roles";
import {
  TURNOS,
  type AllergyTemplate,
  type EventMenu,
  type EventMenuItem,
  type GuestProfile,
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
  initialAuditLogs?: unknown[];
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

function formatSpanishDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  const formatted = d.toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function addDays(isoDate: string, delta: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export function ComandasWorkspace({
  profile,
  initialDate,
  initialComandas,
  initialUpcomingComandas = [],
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
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [fecha, setFecha] = useState(initialDate);
  const [turno, setTurno] = useState<Turno | "todos">("todos");

  // Columna de Reservaciones
  const [resSearch, setResSearch] = useState("");
  const [resOnlyAllergies, setResOnlyAllergies] = useState(false);
  const [selectedComandaId, setSelectedComandaId] = useState<string | null>(
    null
  );

  const [comandas, setComandas] = useState<ShiftComanda[]>(initialComandas);
  const [upcomingComandas, setUpcomingComandas] = useState<ShiftComanda[]>(
    initialUpcomingComandas
  );
  const [menuItems, setMenuItems] = useState<MenuItem[]>(initialMenuItems);
  const [allergyTemplates, setAllergyTemplates] =
    useState<AllergyTemplate[]>(initialAllergies);
  const [activeEventMenu, setActiveEventMenu] = useState<EventMenu | null>(
    null
  );
  const [eventMenuItems, setEventMenuItems] = useState<MenuItem[]>([]);
  const [useEventMenu, setUseEventMenu] = useState(true);
  const [presenceUsers, setPresenceUsers] = useState<PresenceUser[]>([]);
  const [feedback, setFeedback] = useState<{
    type: "error" | "info";
    message: string;
  } | null>(schemaWarning ? { type: "error", message: schemaWarning } : null);

  // Modales
  const [showNewModal, setShowNewModal] = useState(false);
  const [showPdfModal, setShowPdfModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Nueva comanda manual
  const [newTurno, setNewTurno] = useState<Turno>("cena");
  const [newFolio, setNewFolio] = useState("");
  const [newMesa, setNewMesa] = useState("");
  const [newHora, setNewHora] = useState("20:00");
  const [newCategoria, setNewCategoria] = useState("HUÉSPED XCARET");
  const [newHuesped, setNewHuesped] = useState("");
  const [newPax, setNewPax] = useState(2);
  const [newNotas, setNewNotas] = useState("");

  // Carga PDF
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfStoragePath, setPdfStoragePath] = useState<string | null>(null);
  const [pdfParsing, setPdfParsing] = useState(false);
  const [pdfParsePreview, setPdfParsePreview] = useState<string | null>(null);
  const [pdfDetectedList, setPdfDetectedList] = useState<
    Array<{
      folio: string;
      hora: string;
      mesa: string;
      huesped: string;
      pax: number;
      categoria: string;
      room_number: string;
      allergies: string;
      celebrations: string;
      notas: string;
      menu_changes: Array<{
        sort_order: number;
        original_dish: string;
        replacement_dish: string;
      }>;
    }>
  >([]);
  const [pdfTurno, setPdfTurno] = useState<Turno>("cena");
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
      await supabase.from("audit_logs").insert({
        actor_id: profile.id,
        actor_email: profile.email,
        actor_role: profile.role,
        action,
        entity: "shift_comandas",
        entity_id: entityId,
        details,
      });
    },
    [fullAccess, profile.email, profile.id, profile.role, supabase]
  );

  const fetchComandas = useCallback(
    async (targetFecha: string, targetTurno: Turno | "todos") => {
      const safeFecha =
        restrictedPax && targetFecha < initialDate ? initialDate : targetFecha;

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
    },
    [initialDate, restrictedPax, supabase]
  );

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

  const reloadEventMenuForDate = useCallback(
    async (targetFecha: string) => {
      const { data: ev } = await supabase
        .from("event_menus")
        .select("*")
        .eq("event_date", targetFecha)
        .eq("active", true)
        .maybeSingle();

      if (!ev) {
        setActiveEventMenu(null);
        setEventMenuItems([]);
        return;
      }

      const evTyped = ev as EventMenu;
      setActiveEventMenu(evTyped);
      const { data: items } = await supabase
        .from("event_menu_items")
        .select("*")
        .eq("event_menu_id", evTyped.id)
        .order("orden", { ascending: true });

      const mapped: MenuItem[] = ((items as EventMenuItem[]) ?? []).map(
        (it) => ({
          id: it.id,
          orden: Number(it.orden) || 1,
          seccion: `${it.seccion}${it.firma ? ` · ${it.firma}` : ""}`,
          platillo: it.platillo,
          alergenos: it.alergenos ?? null,
          descripcion: null,
          activo: true,
        })
      );
      setEventMenuItems(mapped);
    },
    [supabase]
  );

  useEffect(() => {
    let active = true;
    async function run() {
      const { data: ev } = await supabase
        .from("event_menus")
        .select("*")
        .eq("event_date", fecha)
        .eq("active", true)
        .maybeSingle();

      if (!active) return;
      if (!ev) {
        setActiveEventMenu(null);
        setEventMenuItems([]);
        return;
      }

      const evTyped = ev as EventMenu;
      setActiveEventMenu(evTyped);
      const { data: items } = await supabase
        .from("event_menu_items")
        .select("*")
        .eq("event_menu_id", evTyped.id)
        .order("orden", { ascending: true });

      if (!active) return;
      const mapped: MenuItem[] = ((items as EventMenuItem[]) ?? []).map(
        (it) => ({
          id: it.id,
          orden: Number(it.orden) || 1,
          seccion: `${it.seccion}${it.firma ? ` · ${it.firma}` : ""}`,
          platillo: it.platillo,
          alergenos: it.alergenos ?? null,
          descripcion: null,
          activo: true,
        })
      );
      setEventMenuItems(mapped);
    }
    void run();
    return () => {
      active = false;
    };
  }, [fecha, supabase]);

  const effectiveMenuItems = useMemo(
    () =>
      activeEventMenu && useEventMenu && eventMenuItems.length > 0
        ? eventMenuItems
        : menuItems,
    [activeEventMenu, eventMenuItems, menuItems, useEventMenu]
  );

  function handleFechaChange(nextFecha: string) {
    const safeFecha =
      restrictedPax && nextFecha < initialDate ? initialDate : nextFecha;
    setFecha(safeFecha);
    setSelectedComandaId(null);
    void fetchComandas(safeFecha, turno);
  }

  function handleTurnoChange(nextTurno: Turno | "todos") {
    setTurno(nextTurno);
    setSelectedComandaId(null);
    void fetchComandas(fecha, nextTurno);
  }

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
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(presenceChannel);
      void supabase.removeChannel(dbChannel);
    };
  }, [
    activeSection,
    fecha,
    turno,
    profile.email,
    profile.id,
    profile.nombre,
    profile.role,
    supabase,
    fetchComandas,
  ]);

  const sidebarReservations = useMemo(() => {
    const q = resSearch.trim().toLowerCase();
    return comandas.filter((item) => {
      const allergies = item.alergias_limpias ?? [];
      const changes = item.cambios_aplicados ?? 0;
      const hasAlert =
        allergies.length > 0 ||
        changes > 0 ||
        Boolean(item.notas && /alerg|sin |vegan|celiac|no /i.test(item.notas));

      if (resOnlyAllergies && !hasAlert) return false;
      if (!q) return true;

      return (
        item.huesped.toLowerCase().includes(q) ||
        item.mesa.toLowerCase().includes(q) ||
        (item.hora ?? "").toLowerCase().includes(q) ||
        (item.notas ?? "").toLowerCase().includes(q)
      );
    });
  }, [comandas, resOnlyAllergies, resSearch]);

  const totalSidebarPax = useMemo(
    () => sidebarReservations.reduce((sum, r) => sum + (r.pax || 0), 0),
    [sidebarReservations]
  );

  async function resilientInsertComandas(
    rows: Array<Record<string, unknown>>
  ): Promise<{ count: number; error: string | null }> {
    let workingRows = rows.map((r) => ({ ...r }));

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const { data, error } = await supabase
        .from("shift_comandas")
        .insert(workingRows)
        .select("id");

      if (!error) {
        return { count: data?.length ?? workingRows.length, error: null };
      }

      // Si falta alguna columna opcional en Supabase, eliminar solo esa columna y reintentar
      const colMatch =
        error.message.match(/column "([^"]+)" of relation/i) ||
        error.message.match(/Could not find the '([^']+)' column/i);

      if (colMatch?.[1]) {
        const missingCol = colMatch[1];
        workingRows = workingRows.map((r) => {
          const copy = { ...r };
          delete copy[missingCol];
          return copy;
        });
        continue;
      }

      return { count: 0, error: error.message };
    }

    return { count: 0, error: "No se pudo insertar en shift_comandas." };
  }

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

      const { count, error } = await resilientInsertComandas([
        {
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
        },
      ]);

      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      await recordAudit("shift_comanda.created", null, {
        folio: folioValue,
        mesa: newMesa.trim(),
        count,
      });

      setShowNewModal(false);
      setNewFolio("");
      setNewMesa("");
      setNewHuesped("");
      setNewPax(2);
      setNewNotas("");
      await fetchComandas(fecha, turno);
      setFeedback({ type: "info", message: `Comanda ${folioValue} agregada.` });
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

    if (selectedComandaId === comanda.id) setSelectedComandaId(null);
    await recordAudit("shift_comanda.deleted", comanda.id, {
      folio: comanda.folio,
    });
    await fetchComandas(fecha, turno);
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

    setSelectedComandaId(null);
    await recordAudit("shift_comanda.cleared_day", null, {
      fecha,
      count: comandas.length,
    });
    await fetchComandas(fecha, turno);
    setFeedback({
      type: "info",
      message: `Se limpiaron las comandas de ${fecha}.`,
    });
  }

  async function handleRecalculateAllergies() {
    if (!fullAccess || comandas.length === 0) return;
    let updatedCount = 0;

    // Si hay un PDF guardado en pdf_url, re-analizarlo con /api/ai/parse-opentable
    const pdfComanda = comandas.find((c) => Boolean(c.pdf_url ?? c.pdf_path));
    const storedPdfPath = pdfComanda?.pdf_url ?? pdfComanda?.pdf_path;

    if (storedPdfPath) {
      try {
        const { data: downloaded } = await supabase.storage
          .from("comandas-pdfs")
          .download(storedPdfPath);

        if (downloaded) {
          const buf = await downloaded.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = "";
          for (let i = 0; i < bytes.byteLength; i += 1) {
            binary += String.fromCharCode(bytes[i]);
          }
          const pdfBase64 = btoa(binary);

          const aiRes = await fetch("/api/ai/parse-opentable", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              pdfBase64,
              menuItems: effectiveMenuItems,
              allergyTemplates: allergyTemplates.filter((a) => a.activo),
            }),
          });

          if (aiRes.ok) {
            const aiJson = (await aiRes.json()) as {
              reservations?: Array<{
                reservation_time?: string;
                guest_name: string;
                table_number?: string;
                room_number?: string;
                allergies?: string;
                celebrations?: string;
                notes?: string;
                guest_profiles?: GuestProfile[];
                menu_changes?: Array<{
                  sort_order?: number;
                  original_dish: string;
                  replacement_dish: string;
                }>;
              }>;
            };

            for (const r of aiJson.reservations ?? []) {
              const target = comandas.find(
                (c) =>
                  c.huesped.toLowerCase() === r.guest_name.toLowerCase() ||
                  (r.table_number && c.mesa === r.table_number)
              );
              if (!target) continue;

              const gps = r.guest_profiles ?? [];
              const subs: Record<string, string> = {};
              for (const gp of gps) {
                for (const ch of gp.changes ?? []) {
                  const matched = effectiveMenuItems.find(
                    (m) =>
                      m.platillo.toLowerCase() ===
                        ch.original_dish.toLowerCase() ||
                      Number(m.orden) === Number(ch.sort_order)
                  );
                  if (matched) subs[matched.id] = ch.replacement_dish;
                }
              }

              const labels = r.allergies
                ? r.allergies
                    .split(/\/\/|,/)
                    .map((s) => s.trim())
                    .filter(Boolean)
                : gps.map((g) => g.allergy).filter(Boolean);

              const combinedNotes = [
                r.celebrations ? `Celebración: ${r.celebrations}` : "",
                r.allergies ? `Alergias: ${r.allergies}` : "",
                r.room_number ? `Hab: ${r.room_number}` : "",
                r.notes || "",
              ]
                .filter(Boolean)
                .join(" · ");

              updatedCount += 1;
              await supabase
                .from("shift_comandas")
                .update({
                  hora: r.reservation_time || target.hora || "20:00",
                  habitacion: r.room_number || target.habitacion || null,
                  celebraciones: r.celebrations || target.celebraciones || null,
                  alergias_limpias: labels,
                  guest_profiles: gps.length > 0 ? gps : target.guest_profiles,
                  cambios_aplicados: Object.keys(subs).length,
                  sustituciones: subs,
                  notas: combinedNotes || target.notas,
                  updated_by: profile.id,
                })
                .eq("id", target.id);
            }

            if (updatedCount > 0) {
              await fetchComandas(fecha, turno);
              setFeedback({
                type: "info",
                message: `Re-análisis IA completado en ${updatedCount} mesas desde el PDF guardado.`,
              });
              return;
            }
          }
        }
      } catch {
        // Continuar con recalculo local si falla descarga o Gemini
      }
    }

    const parserMenu: ParserMenuItem[] = effectiveMenuItems.map((m) => ({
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
      const noteText = `${c.huesped} ${c.notas ?? ""}`.toLowerCase();
      const { cleanAllergies, changes } = applyAllergyRules(
        noteText,
        parserTemplates,
        parserMenu
      );

      const nextSubs: Record<string, string> = { ...(c.sustituciones ?? {}) };
      const generatedProfiles: GuestProfile[] = [];
      let guestCounter = 1;

      for (const tpl of allergyTemplates) {
        if (!tpl.activo || !tpl.keyword.trim()) continue;
        if (!noteText.includes(tpl.keyword.toLowerCase())) continue;

        const tplChanges: GuestProfile["changes"] = [];
        const perCourse = tpl.sustituciones_por_tiempo ?? {};

        for (const dish of effectiveMenuItems.filter((m) => m.activo)) {
          const explicitReplacement = perCourse[dish.id]?.trim();
          const dishAllergens = (dish.alergenos ?? "").toLowerCase();
          const matchesAllergen =
            dishAllergens.includes(tpl.keyword.toLowerCase()) ||
            dish.platillo.toLowerCase().includes(tpl.keyword.toLowerCase());

          if (explicitReplacement) {
            tplChanges.push({
              sort_order: dish.orden,
              original_dish: dish.platillo,
              replacement_dish: explicitReplacement,
            });
            if (!nextSubs[dish.id]) nextSubs[dish.id] = explicitReplacement;
          } else if (matchesAllergen && tpl.sustitucion_sugerida.trim()) {
            tplChanges.push({
              sort_order: dish.orden,
              original_dish: dish.platillo,
              replacement_dish: tpl.sustitucion_sugerida,
            });
            if (!nextSubs[dish.id]) nextSubs[dish.id] = tpl.sustitucion_sugerida;
          }
        }

        generatedProfiles.push({
          guest_label: `Comensal ${guestCounter}`,
          allergy: tpl.alergia_limpia || tpl.keyword,
          changes: tplChanges,
        });
        guestCounter += 1;
      }

      for (const ch of changes) {
        const matchedDish = effectiveMenuItems.find(
          (m) => m.platillo === ch.original_dish
        );
        if (matchedDish && !nextSubs[matchedDish.id]) {
          nextSubs[matchedDish.id] = ch.replacement_dish;
        }
      }

      const labels = cleanAllergies
        ? cleanAllergies.split(" // ").filter(Boolean)
        : [];
      const totalGuestChanges = generatedProfiles.reduce(
        (sum, gp) => sum + gp.changes.length,
        0
      );
      const appliedCount = Math.max(
        totalGuestChanges,
        Object.values(nextSubs).filter(
          (v) => typeof v === "string" && v.trim().length > 0
        ).length
      );

      if (
        labels.length > 0 ||
        appliedCount > 0 ||
        generatedProfiles.length > 0
      ) {
        updatedCount += 1;
        await supabase
          .from("shift_comandas")
          .update({
            alergias_limpias: labels,
            guest_profiles:
              generatedProfiles.length > 0
                ? generatedProfiles
                : c.guest_profiles ?? [],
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
      message: `Alergias recalculadas en ${updatedCount} reservas.`,
    });
  }

  function resetPdfModalState() {
    setPdfFile(null);
    setPdfStoragePath(null);
    setPdfParsing(false);
    setPdfParsePreview(null);
    setPdfDetectedList([]);
    setPdfMesa("PDF");
    setPdfHuesped("");
    setPdfPax(2);
    setPdfNotas("");
  }

  async function handlePdfFileSelected(file: File | null) {
    setPdfFile(file);
    setPdfStoragePath(null);
    setPdfParsePreview(null);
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

      const arrayBuf = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = "";
      for (let i = 0; i < bytes.byteLength; i += 1) {
        binary += String.fromCharCode(bytes[i]);
      }
      const pdfBase64 = btoa(binary);

      const activeTemplates = allergyTemplates.filter((a) => a.activo);

      const geminiRes = await fetch("/api/ai/parse-opentable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdfBase64,
          menuItems: effectiveMenuItems,
          allergyTemplates: activeTemplates,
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
            guest_profiles?: GuestProfile[];
            menu_changes?: Array<{
              sort_order?: number;
              original_dish: string;
              replacement_dish: string;
            }>;
          }>;
        };

        const reservations = geminiJson.reservations ?? [];
        const mapped = reservations.map((r, idx) => {
          const profileChanges = (r.guest_profiles ?? []).flatMap((gp) =>
            (gp.changes ?? []).map((ch) => ({
              sort_order: Number(ch.sort_order) || 1,
              original_dish: ch.original_dish,
              replacement_dish: ch.replacement_dish,
            }))
          );
          const directChanges = (r.menu_changes ?? []).map((ch) => ({
            sort_order: Number(ch.sort_order) || 1,
            original_dish: ch.original_dish,
            replacement_dish: ch.replacement_dish,
          }));

          return {
            folio: r.folio || `OT-${String(idx + 1).padStart(2, "0")}`,
            hora: r.reservation_time || "20:00",
            mesa: r.table_number || "S/M",
            huesped: r.guest_name,
            pax: Number(r.pax) || 2,
            categoria:
              r.category === "PREFERENTE" ? "PREFERENTE" : "HUÉSPED XCARET",
            room_number: r.room_number || "",
            allergies:
              r.allergies ||
              (r.guest_profiles ?? []).map((gp) => gp.allergy).join(", "),
            celebrations: r.celebrations || "",
            notas: [
              r.celebrations ? `Celebración: ${r.celebrations}` : "",
              r.allergies ? `Alergias: ${r.allergies}` : "",
              r.room_number ? `Hab: ${r.room_number}` : "",
              r.notes || "",
            ]
              .filter(Boolean)
              .join(" · "),
            menu_changes:
              profileChanges.length > 0 ? profileChanges : directChanges,
          };
        });

        setPdfDetectedList(mapped);
        setPdfParsePreview(
          geminiJson.service_summary ||
            `${mapped.length} reservaciones detectadas por Gemini IA.`
        );
        if (mapped[0]) {
          setPdfMesa(mapped[0].mesa);
          setPdfHuesped(mapped[0].huesped);
          setPdfPax(mapped[0].pax);
          setPdfNotas(mapped[0].notas);
        }
        return;
      }

      // Respaldo con parseOpenTableText (/api/parse-pdf) si Gemini falla o falta GEMINI_API_KEY
      const parseRes = await fetch("/api/parse-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pdf_path: storagePath,
          pdf_nombre: file.name,
        }),
      });

      const parseJson = (await parseRes.json()) as {
        rawTextPreview?: string;
        parsedComandas?: Array<{
          folio: string;
          reservation_time: string;
          guest_name: string;
          pax: number;
          table_number: string;
          category: string;
          room_number: string;
          allergies: string;
          notes: string;
          menu_changes: Array<{
            sort_order: number;
            original_dish: string;
            replacement_dish: string;
          }>;
        }>;
        suggested?: {
          mesa: string;
          huesped: string;
          pax: number;
          turno: Turno;
          notas: string;
        };
      };

      const fallbackMapped = (parseJson.parsedComandas ?? []).map((p, idx) => ({
        folio: p.folio || `OT-${String(idx + 1).padStart(2, "0")}`,
        hora: p.reservation_time || "20:00",
        mesa: p.table_number || "S/M",
        huesped: p.guest_name,
        pax: Number(p.pax) || 2,
        categoria:
          p.category === "PREFERENTE" ? "PREFERENTE" : "HUÉSPED XCARET",
        room_number: p.room_number || "",
        allergies: p.allergies || "",
        celebrations: "",
        notas: p.notes || "",
        menu_changes: p.menu_changes ?? [],
      }));

      setPdfDetectedList(fallbackMapped);
      setPdfParsePreview(
        parseJson.rawTextPreview ||
          `${fallbackMapped.length} reservaciones detectadas (respaldo local).`
      );
      if (parseJson.suggested) {
        setPdfMesa(parseJson.suggested.mesa);
        setPdfHuesped(parseJson.suggested.huesped);
        setPdfPax(parseJson.suggested.pax);
        setPdfNotas(parseJson.suggested.notas);
      }
    } finally {
      setPdfParsing(false);
    }
  }

  async function handleImportAllDetected() {
    if (!fullAccess || !pdfFile || pdfDetectedList.length === 0) return;

    setSubmitting(true);
    setFeedback(null);
    try {
      const baseCode = fecha.replaceAll("-", "").slice(2);
      const rowsToInsert = pdfDetectedList.map((item, idx) => {
        const subs: Record<string, string> = {};
        for (const ch of item.menu_changes ?? []) {
          const matched = effectiveMenuItems.find(
            (m) =>
              m.platillo.toLowerCase() === ch.original_dish.toLowerCase() ||
              Number(m.orden) === Number(ch.sort_order)
          );
          if (matched) subs[matched.id] = ch.replacement_dish;
        }
        const labels = item.allergies
          ? item.allergies
              .split(/\/\/|,/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [];

        const guestProfiles: GuestProfile[] =
          labels.length > 0
            ? labels.map((al, gIdx) => ({
                guest_label: `Comensal ${gIdx + 1}`,
                allergy: al,
                changes: item.menu_changes ?? [],
              }))
            : [];

        return {
          fecha,
          turno: pdfTurno,
          folio:
            item.folio ||
            `OT-${baseCode}-${String(idx + 1).padStart(2, "0")}`,
          mesa: item.mesa || "S/M",
          hora: item.hora || "20:00",
          categoria: item.categoria || "HUÉSPED XCARET",
          habitacion: item.room_number || null,
          celebraciones: item.celebrations || null,
          guest_profiles: guestProfiles,
          alergias_limpias: labels,
          cambios_aplicados: Object.keys(subs).length,
          sustituciones: subs,
          huesped: item.huesped,
          pax: Number(item.pax) || 2,
          estado: "pendiente",
          origen: "pdf_import",
          pdf_url: pdfStoragePath,
          pdf_nombre: pdfFile.name,
          notas:
            item.notas ||
            [
              item.celebrations ? `Celebración: ${item.celebrations}` : "",
              item.allergies ? `Alergias: ${item.allergies}` : "",
              item.room_number ? `Hab: ${item.room_number}` : "",
            ]
              .filter(Boolean)
              .join(" · ") ||
            null,
          created_by: profile.id,
          updated_by: profile.id,
        };
      });

      const { count, error } = await resilientInsertComandas(rowsToInsert);
      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      await recordAudit("shift_comanda.pdf_batch_imported", null, {
        pdf_nombre: pdfFile.name,
        pdf_url: pdfStoragePath,
        count,
        fecha,
      });

      const totalImportedPax = rowsToInsert.reduce(
        (sum, r) => sum + (Number(r.pax) || 0),
        0
      );

      setShowPdfModal(false);
      resetPdfModalState();
      await fetchComandas(fecha, turno);
      setFeedback({
        type: "info",
        message: `Se cargaron ${count} mesas (${totalImportedPax} PAX) en shift_comandas desde "${pdfFile.name}".`,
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
        const { error } = await supabase.storage
          .from("comandas-pdfs")
          .upload(storagePath, pdfFile, {
            contentType: "application/pdf",
            upsert: false,
          });
        if (error) {
          setFeedback({ type: "error", message: error.message });
          return;
        }
      }

      const folioValue = `PDF-${fecha.replaceAll("-", "").slice(2)}-${Math.floor(
        100 + Math.random() * 900
      )}`;
      const { error } = await resilientInsertComandas([
        {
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
          notas: pdfNotas.trim() || "PDF cargado manualmente.",
          created_by: profile.id,
          updated_by: profile.id,
        },
      ]);

      if (error) {
        setFeedback({ type: "error", message: error });
        return;
      }

      setShowPdfModal(false);
      resetPdfModalState();
      await fetchComandas(fecha, turno);
      setFeedback({
        type: "info",
        message: `PDF "${pdfFile.name}" vinculado al folio ${folioValue}.`,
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
    <div className="min-h-screen flex flex-col">
      {/* Vista Mobile-First (< 768px) */}
      <MobileServiceView
        profile={profile}
        fecha={fecha}
        initialDate={initialDate}
        comandas={comandas}
        upcomingComandas={upcomingComandas}
        menuItems={effectiveMenuItems}
        allergyTemplates={allergyTemplates}
        activeEventMenu={activeEventMenu}
        onFechaChange={handleFechaChange}
        onOpenAssistant={() => setAssistantOpen(true)}
        onOpenNewModal={() => setShowNewModal(true)}
        onOpenPdfModal={() => setShowPdfModal(true)}
        onReloadMenuAndAllergies={reloadMenuAndAllergies}
        onReloadEventMenu={() => reloadEventMenuForDate(fecha)}
        onNotify={notify}
        onAudit={recordAudit}
        onSignOut={handleSignOut}
      />

      {/* Vista Escritorio (>= 768px) estilo OpenTable GuestCenter */}
      <div className="hidden md:flex md:flex-col md:flex-1 bg-[#232931] text-black">
      {/* Header superior oscuro (#1C2127, h-12) */}
      <header className="bg-[#1C2127] text-white h-12 px-4 border-b border-black flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogos variant="dark" />
        </div>

        {/* Centro: Selector de fecha < Fecha > + punto verde + turno */}
        <div className="hidden md:flex items-center gap-3">
          <div className="flex items-center gap-1 bg-[#14181D] border border-neutral-700 px-2 py-1 rounded-sm">
            <button
              type="button"
              onClick={() => handleFechaChange(addDays(fecha, -1))}
              disabled={restrictedPax && fecha <= initialDate}
              className="p-0.5 text-neutral-300 hover:text-white disabled:opacity-30 cursor-pointer"
              aria-label="Día anterior"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="h-2 w-2 rounded-full bg-emerald-400 mx-1" />
            <span className="font-mono text-[11px] px-1">
              {formatSpanishDate(fecha)}
            </span>
            <button
              type="button"
              onClick={() => handleFechaChange(addDays(fecha, 1))}
              className="p-0.5 text-neutral-300 hover:text-white cursor-pointer"
              aria-label="Día siguiente"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex items-center border border-neutral-700 bg-[#14181D] divide-x divide-neutral-700 rounded-sm">
            <button
              type="button"
              onClick={() => handleTurnoChange("todos")}
              className={`px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider cursor-pointer ${
                turno === "todos"
                  ? "bg-white text-black font-semibold"
                  : "text-neutral-300 hover:text-white"
              }`}
            >
              TODOS
            </button>
            {TURNOS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => handleTurnoChange(t)}
                className={`px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider cursor-pointer ${
                  turno === t
                    ? "bg-white text-black font-semibold"
                    : "text-neutral-300 hover:text-white"
                }`}
              >
                {TURNO_LABELS[t]}
              </button>
            ))}
          </div>
        </div>

        {/* Derecha: ADMIN (solo admin), usuario, SALIR */}
        <div className="flex items-center gap-2 shrink-0">
          {profile.role === "admin" && (
            <Link
              href="/admin"
              className="bg-white text-black px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider font-semibold hover:bg-neutral-200 transition-colors flex items-center gap-1 rounded-sm"
            >
              <Shield className="h-3 w-3" />
              <span>ADMIN</span>
            </Link>
          )}

          <span className="hidden xl:inline font-mono text-[10px] uppercase text-neutral-300 px-1">
            {profile.nombre || profile.email} ({profile.role})
          </span>

          <button
            type="button"
            onClick={handleSignOut}
            className="border border-neutral-600 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-neutral-200 hover:bg-white hover:text-black transition-colors flex items-center gap-1 cursor-pointer rounded-sm"
          >
            <LogOut className="h-3 w-3" />
            <span>SALIR</span>
          </button>
        </div>
      </header>

      {/* Cuerpo GuestCenter: Rail izquierdo + Columna Reservaciones + Panel principal */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        {/* Rail lateral izquierdo (#14181D, w-16 hover:w-52) */}
        <aside className="bg-[#14181D] text-neutral-400 flex lg:flex-col justify-between lg:w-16 lg:hover:w-52 transition-all duration-200 overflow-hidden group shrink-0 border-b lg:border-b-0 lg:border-r border-black">
          <nav className="flex lg:flex-col gap-1 p-2 w-full overflow-x-auto lg:overflow-x-visible">
            {navItems
              .filter((item) => !restrictedPax || item.id === "comandas")
              .map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-sm font-mono text-[11px] uppercase tracking-wider whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? "bg-white text-black font-semibold"
                        : "text-neutral-400 hover:bg-[#1C2127] hover:text-white"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                      {item.label}
                    </span>
                  </button>
                );
              })}

            {profile.role === "admin" && (
              <Link
                href="/admin"
                className="flex items-center gap-3 px-3 py-2.5 rounded-sm font-mono text-[11px] uppercase tracking-wider whitespace-nowrap text-neutral-300 hover:bg-[#1C2127] hover:text-white transition-colors"
              >
                <Shield className="h-4 w-4 shrink-0" />
                <span className="lg:opacity-0 lg:group-hover:opacity-100 transition-opacity">
                  Panel Admin
                </span>
              </Link>
            )}
          </nav>

          {fullAccess && (
            <div className="hidden lg:flex items-center gap-2 px-4 py-3 border-t border-neutral-800 text-[10px] font-mono text-neutral-400 whitespace-nowrap">
              <Users className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span className="opacity-0 group-hover:opacity-100 transition-opacity">
                {presenceUsers.length} en vivo
              </span>
            </div>
          )}
        </aside>

        {/* Columna lateral de Reservaciones (w-[340px] blanca) */}
        <section className="w-full lg:w-[340px] shrink-0 bg-white border-r border-neutral-200 flex flex-col max-h-[420px] lg:max-h-none">
          <div className="p-3 border-b border-neutral-200 space-y-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={resSearch}
                onChange={(e) => setResSearch(e.target.value)}
                placeholder="Búsqueda por nombre, mesa o alergia..."
                className="w-full border border-neutral-300 pl-8 pr-3 py-1.5 text-xs focus:border-black focus:outline-none rounded-sm"
              />
            </div>

            <div className="flex items-center justify-between">
              <label className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-neutral-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resOnlyAllergies}
                  onChange={(e) => setResOnlyAllergies(e.target.checked)}
                  className="accent-black h-3 w-3"
                />
                <span>Solo con alergias/cambios</span>
              </label>

              {selectedComandaId && (
                <button
                  type="button"
                  onClick={() => setSelectedComandaId(null)}
                  className="font-mono text-[10px] uppercase underline text-neutral-600 hover:text-black cursor-pointer"
                >
                  Ver todas
                </button>
              )}
            </div>
          </div>

          {/* Encabezado Reservaciones */}
          <div className="px-3.5 py-2.5 border-b border-neutral-200 bg-neutral-50 flex items-center justify-between">
            <span className="font-semibold text-xs tracking-tight">
              Reservaciones
            </span>
            <span className="font-mono text-[11px] text-neutral-600 tabular-nums">
              👥 {sidebarReservations.length} mesas · 👤 {totalSidebarPax} PAX
            </span>
          </div>

          {/* Lista compacta estilo OpenTable */}
          <div className="flex-1 overflow-y-auto divide-y divide-neutral-200">
            {sidebarReservations.length === 0 ? (
              <p className="p-6 text-center text-xs text-neutral-500">
                Sin reservaciones para {fecha}.
              </p>
            ) : (
              sidebarReservations.map((res) => {
                const isSelected = selectedComandaId === res.id;
                const guestProfiles = res.guest_profiles ?? [];
                const hasAllergy =
                  guestProfiles.length > 0 ||
                  (res.alergias_limpias ?? []).length > 0 ||
                  Boolean(
                    res.notas &&
                      /alerg|sin |vegan|celiac|marisco|gluten/i.test(res.notas)
                  );
                const celebrationLabel =
                  res.celebraciones?.trim() ||
                  (res.notas &&
                  /luna de miel|aniversario|cumple|vip|celebr/i.test(res.notas)
                    ? "Celebración"
                    : "");

                return (
                  <button
                    key={res.id}
                    type="button"
                    onClick={() => {
                      if (!restrictedPax) {
                        setActiveSection("comandas");
                        setSelectedComandaId(isSelected ? null : res.id);
                      }
                    }}
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      isSelected ? "bg-neutral-100" : "hover:bg-neutral-50"
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-neutral-600">
                        <span className="font-semibold text-black">
                          {res.pax}
                        </span>
                        <span>· {res.hora || "20:00"}</span>
                        {hasAllergy && (
                          <span
                            className="bg-black text-white px-1 py-0.2 text-[9px]"
                            title="Alergias / Restricciones"
                          >
                            ⚠️{" "}
                            {guestProfiles.length > 1
                              ? `${guestProfiles.length} comensales`
                              : "Alergia"}
                          </span>
                        )}
                        {celebrationLabel && (
                          <span
                            className="border border-black px-1 py-0.2 text-[9px] text-black"
                            title={celebrationLabel}
                          >
                            🥂 {celebrationLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-black truncate">
                        {res.huesped}
                      </p>
                    </div>

                    <span className="bg-[#1C2127] text-white font-mono text-[11px] font-semibold px-2.5 py-1 rounded-sm shrink-0 min-w-[38px] text-center">
                      {res.mesa}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          {/* Tarjeta inferior: OpenTable del Día */}
          {fullAccess && (
            <div className="p-3 border-t border-neutral-200 bg-neutral-50 space-y-2">
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] font-semibold">
                OpenTable del Día
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setShowPdfModal(true)}
                  className="bg-[#1C2127] text-white py-2 font-mono text-[10px] uppercase tracking-wider hover:bg-black flex items-center justify-center gap-1 cursor-pointer rounded-sm"
                >
                  <FileUp className="h-3 w-3" />
                  <span>SUBIR PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleRecalculateAllergies()}
                  className="border border-black bg-white text-black py-2 font-mono text-[10px] uppercase tracking-wider hover:bg-neutral-100 flex items-center justify-center gap-1 cursor-pointer rounded-sm"
                >
                  <Sparkles className="h-3 w-3" />
                  <span>RECALCULAR</span>
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Panel principal derecho (#232931, SIN MAPA DE MESAS) */}
        <main className="flex-1 bg-[#232931] p-5 lg:p-6 overflow-y-auto flex flex-col gap-4">
          {feedback && (
            <div
              className={`px-4 py-2.5 rounded-sm flex items-center justify-between text-xs ${
                feedback.type === "error"
                  ? "bg-black text-white border border-neutral-600"
                  : "bg-white text-black border border-neutral-200"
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

          {(activeSection === "comandas" || restrictedPax) && (
            <ComandasDiaView
              profile={profile}
              fecha={fecha}
              initialDate={initialDate}
              comandas={comandas}
              upcomingComandas={upcomingComandas}
              selectedComandaId={selectedComandaId}
              menuItems={effectiveMenuItems}
              allergyTemplates={allergyTemplates}
              activeEventMenu={activeEventMenu}
              useEventMenu={useEventMenu}
              onToggleEventMenu={() => setUseEventMenu((prev) => !prev)}
              onFechaChange={handleFechaChange}
              onOpenNewModal={() => setShowNewModal(true)}
              onUpdateComanda={handleUpdateComanda}
              onDeleteComanda={handleDeleteComanda}
              onClearAll={handleClearAll}
              onOpenPdf={handleOpenPdf}
              onRecalculateAllergies={handleRecalculateAllergies}
            />
          )}

          {fullAccess && activeSection === "caja" && (
            <div className="bg-white rounded-sm p-5">
              <ReporteCajaView
                profile={profile}
                fecha={fecha}
                comandas={comandas}
                onNotify={notify}
                onAudit={recordAudit}
              />
            </div>
          )}

          {fullAccess && activeSection === "cierre" && (
            <div className="bg-white rounded-sm p-5">
              <CapturaCierreView
                profile={profile}
                initialDate={fecha}
                comandas={comandas}
                onNotify={notify}
                onAudit={recordAudit}
              />
            </div>
          )}

          {fullAccess && activeSection === "historico" && (
            <div className="bg-white rounded-sm p-5">
              <DashboardHistoricoView initialDate={fecha} />
            </div>
          )}

          {fullAccess && activeSection === "menu" && (
            <div className="bg-white rounded-sm p-5">
              <MenuAlergiasView
                fecha={fecha}
                menuItems={menuItems}
                allergyTemplates={allergyTemplates}
                onReloadMenuAndAllergies={reloadMenuAndAllergies}
                onReloadEventMenu={() => reloadEventMenuForDate(fecha)}
                onNotify={notify}
                onAudit={recordAudit}
              />
            </div>
          )}
        </main>
      </div>
      <EditorialFooter />
      </div>

      {/* Modal: + Agregar Manual */}
      {fullAccess && showNewModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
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
                    placeholder="50"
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
                    <option value="HUÉSPED XCARET">HUÉSPED XCARET</option>
                    <option value="PREFERENTE">PREFERENTE</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Huésped
                  </label>
                  <input
                    type="text"
                    required
                    value={newHuesped}
                    onChange={(e) => setNewHuesped(e.target.value)}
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
                  className="bg-[#1C2127] text-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-black cursor-pointer"
                >
                  {submitting ? "Guardando..." : "Guardar Comanda"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: SUBIR PDF */}
      {fullAccess && showPdfModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="bg-white border border-black w-full max-w-lg p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-neutral-200 pb-3">
              <h2 className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                OpenTable del Día · Subir PDF con Gemini IA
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
                  Archivo PDF de OpenTable
                </label>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  required
                  onChange={(e) =>
                    void handlePdfFileSelected(e.target.files?.[0] ?? null)
                  }
                  className="w-full border border-neutral-300 px-3 py-2 text-xs bg-white file:mr-3 file:border-0 file:bg-[#1C2127] file:text-white file:px-2.5 file:py-1 file:font-mono file:text-[10px] file:uppercase"
                />
              </div>

              {pdfParsing && (
                <div className="border border-black bg-[#1C2127] text-white px-3 py-2 font-mono text-[11px] uppercase tracking-wider">
                  ANALIZANDO PDF CON GEMINI IA...
                </div>
              )}

              {pdfParsePreview !== null && (
                <div className="space-y-3 border border-neutral-300 bg-neutral-50 p-3">
                  <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    <span>{pdfParsePreview}</span>
                    <span className="font-semibold text-black">
                      {pdfDetectedList.length} mesas detectadas
                    </span>
                  </div>

                  {pdfDetectedList.length > 0 && (
                    <>
                      <div className="max-h-56 overflow-y-auto border border-neutral-200 bg-white divide-y divide-neutral-200 text-xs">
                        {pdfDetectedList.map((item, idx) => (
                          <div
                            key={`${item.folio}-${idx}`}
                            className="p-2.5 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                                <span className="font-semibold text-black">
                                  {item.hora}
                                </span>
                                <span>· {item.pax} PAX</span>
                                {item.allergies && (
                                  <span className="bg-black text-white px-1.5 py-0.2">
                                    ⚠️ {item.allergies}
                                  </span>
                                )}
                                {item.celebrations && (
                                  <span className="border border-black px-1.5 py-0.2">
                                    🥂 {item.celebrations}
                                  </span>
                                )}
                              </div>
                              <p className="font-semibold text-black truncate">
                                {item.huesped}
                              </p>
                            </div>
                            <span className="bg-[#1C2127] text-white font-mono text-[10px] px-2 py-0.5 rounded-sm shrink-0">
                              {item.mesa}
                            </span>
                          </div>
                        ))}
                      </div>

                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => void handleImportAllDetected()}
                        className="w-full bg-[#1C2127] text-white hover:bg-black disabled:bg-neutral-400 py-2.5 px-4 font-mono text-[11px] uppercase tracking-wider font-semibold cursor-pointer rounded-sm"
                      >
                        {submitting
                          ? "IMPORTANDO..."
                          : `IMPORTAR TODAS LAS RESERVAS (${pdfDetectedList.length} MESAS)`}
                      </button>
                    </>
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
                    Mesa
                  </label>
                  <input
                    type="text"
                    value={pdfMesa}
                    onChange={(e) => setPdfMesa(e.target.value)}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-neutral-600">
                    Huésped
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
                    PAX
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={pdfPax}
                    onChange={(e) => setPdfPax(Number(e.target.value))}
                    className="w-full border border-neutral-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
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
                  className="bg-[#1C2127] text-white px-4 py-2 font-mono text-[11px] uppercase tracking-wider hover:bg-black disabled:bg-neutral-400 cursor-pointer"
                >
                  {submitting ? "Guardando..." : "Guardar Manualmente"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AssistantDrawer
        open={assistantOpen}
        onOpen={() => setAssistantOpen(true)}
        onClose={() => setAssistantOpen(false)}
        userId={profile.id}
        role={profile.role}
        currentDate={fecha}
        comandasToday={comandas}
        futurePax={upcomingComandas}
        menuItems={effectiveMenuItems}
      />
    </div>
  );
}
