"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  Flame,
  Lock,
  MessageSquare,
  Send,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { resolveCleanTicketSurname } from "@/lib/printTickets";
import { getSupabaseClient } from "@/lib/supabase";
import type { PresenceUser, ShiftComanda, UserProfile } from "@/types/ops";

export interface OpsChatMessage {
  id: string;
  service_date: string;
  sender_id: string;
  sender_name: string;
  sender_role: string;
  recipient_id: string | null;
  recipient_name: string | null;
  mesa_label: string | null;
  priority: "normal" | "urgente";
  body: string;
  created_at: string;
}

interface ChatPeer {
  userId: string;
  name: string;
  role: string;
  online: boolean;
  currentModule?: string;
}

interface ServiceChatDrawerProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  fecha: string;
  profile: UserProfile;
  presenceUsers: PresenceUser[];
  comandas: ShiftComanda[];
  onUnreadChange?: (count: number) => void;
}

const QUICK_PHRASES = [
  "\u{1F525} Sale tiempo a mesa",
  "\u{1F370} Preparar postres",
  "\u26A0\uFE0F Ojo alergia / cambio",
  "\u{1F942} Mesero a pase",
  "\u2705 Enterado",
] as const;

function formatRoleTag(role: string): string {
  const clean = (role ?? "").toLowerCase().trim();
  if (clean === "admin") return "ADMIN";
  if (clean === "sous_chef") return "SOUS CHEF";
  if (clean === "gerente_capitan") return "CAPIT\u00c1N";
  if (clean === "pasteleria") return "PASTELER\u00cdA";
  if (clean === "hostess") return "HOSTESS";
  if (clean === "cocinero") return "COCINA";
  if (clean === "mesero") return "SALA";
  return clean.toUpperCase() || "EQUIPO";
}

function formatCancunHour(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("es-MX", {
      timeZone: "America/Cancun",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(d);
  } catch {
    return d.toTimeString().slice(0, 5);
  }
}

function playSubtleChime(urgent: boolean) {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(urgent ? 880 : 660, ctx.currentTime);
    if (urgent) {
      osc.frequency.setValueAtTime(1046, ctx.currentTime + 0.09);
    }
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignorar si el navegador bloquea audio sin interaccion previa
  }
}

function getReadStorageKey(userId: string, fecha: string): string {
  return `lechique_chat_read_${userId}_${fecha}`;
}

function readStoredTimestamp(userId: string, fecha: string): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(getReadStorageKey(userId, fecha));
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeStoredTimestamp(userId: string, fecha: string, ms: number) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getReadStorageKey(userId, fecha), String(ms));
  } catch {
    // Ignorar errores de cuota
  }
}

export function ServiceChatDrawer({
  open,
  onOpen,
  onClose,
  fecha,
  profile,
  presenceUsers,
  comandas,
  onUnreadChange,
}: ServiceChatDrawerProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [messages, setMessages] = useState<OpsChatMessage[]>([]);
  const [rosterPeers, setRosterPeers] = useState<
    Array<{ user_id: string; display_name: string; role: string }>
  >([]);
  const [selectedRecipientId, setSelectedRecipientId] = useState<string | null>(
    null
  );
  const [filterPeerId, setFilterPeerId] = useState<string | null>(null);
  const [selectedMesa, setSelectedMesa] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(false);
  const [setupMissing, setSetupMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem("lechique_chat_sound") !== "off";
    } catch {
      return true;
    }
  });
  const [incomingToast, setIncomingToast] = useState<OpsChatMessage | null>(
    null
  );

  const openRef = useRef(open);
  const soundRef = useRef(soundEnabled);
  const knownIdsRef = useRef<Set<string>>(new Set());
  const initialLoadDoneRef = useRef(false);
  const listEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const broadcastRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const toastTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    soundRef.current = soundEnabled;
  }, [soundEnabled]);

  const senderDisplayName = useMemo(() => {
    const clean = (profile.nombre ?? "").trim();
    if (clean) return clean;
    return (profile.email ?? "Equipo").split("@")[0] || "Equipo";
  }, [profile.email, profile.nombre]);

  const peers = useMemo<ChatPeer[]>(() => {
    const byId = new Map<string, ChatPeer>();

    for (const u of presenceUsers) {
      if (!u.user_id || u.user_id === profile.id) continue;
      const display =
        (u.nombre ?? "").trim() ||
        (u.email ?? "").split("@")[0] ||
        "Compa\u00f1ero";
      const modPart = u.current_filter
        ? u.current_filter.split("\u00b7")[0]?.trim()
        : undefined;
      byId.set(u.user_id, {
        userId: u.user_id,
        name: display,
        role: u.role,
        online: true,
        currentModule: modPart,
      });
    }

    for (const r of rosterPeers) {
      if (!r.user_id || r.user_id === profile.id) continue;
      if (!byId.has(r.user_id)) {
        byId.set(r.user_id, {
          userId: r.user_id,
          name: r.display_name || "Equipo",
          role: r.role,
          online: false,
        });
      }
    }

    return [...byId.values()].sort((a, b) => {
      if (a.online !== b.online) return a.online ? -1 : 1;
      return a.name.localeCompare(b.name, "es");
    });
  }, [presenceUsers, profile.id, rosterPeers]);

  const activeTableOptions = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ value: string; label: string }> = [];
    for (const c of comandas) {
      const surname =
        resolveCleanTicketSurname(c.huesped) ||
        c.huesped.trim().split(/\s+/)[0] ||
        "Mesa";
      const mesa = (c.mesa ?? "").trim();
      const tag =
        mesa && !/^(s\/m|s\/n|sn)$/i.test(mesa)
          ? `M:${mesa} \u00b7 ${surname}`
          : surname;
      if (!seen.has(tag)) {
        seen.add(tag);
        list.push({ value: tag, label: tag });
      }
    }
    return list;
  }, [comandas]);

  const selectedRecipient = useMemo(
    () => peers.find((p) => p.userId === selectedRecipientId) ?? null,
    [peers, selectedRecipientId]
  );

  const computeAndReportUnread = useCallback(
    (rows: OpsChatMessage[], isDrawerOpen: boolean) => {
      if (isDrawerOpen) {
        const latestMs = rows.reduce((max, m) => {
          const t = Date.parse(m.created_at) || 0;
          return t > max ? t : max;
        }, Date.now());
        writeStoredTimestamp(profile.id, fecha, latestMs);
        onUnreadChange?.(0);
        return;
      }
      const lastRead = readStoredTimestamp(profile.id, fecha);
      const count = rows.filter(
        (m) =>
          m.sender_id !== profile.id &&
          (Date.parse(m.created_at) || 0) > lastRead
      ).length;
      onUnreadChange?.(count);
    },
    [fecha, onUnreadChange, profile.id]
  );

  const triggerIncomingAlert = useCallback(
    (msg: OpsChatMessage) => {
      if (msg.sender_id === profile.id) return;
      const isDirectToMe = msg.recipient_id === profile.id;
      const isUrgent = msg.priority === "urgente" || isDirectToMe;
      if (soundRef.current) {
        playSubtleChime(isUrgent);
      }
      navigator.vibrate?.(isUrgent ? [45, 60, 45] : 35);

      if (!openRef.current) {
        setIncomingToast(msg);
        if (toastTimeoutRef.current !== null) {
          window.clearTimeout(toastTimeoutRef.current);
        }
        toastTimeoutRef.current = window.setTimeout(() => {
          setIncomingToast(null);
        }, 6500);
      }
    },
    [profile.id]
  );

  const fetchMessages = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      const { data, error: readErr } = await supabase
        .from("ops_chat_messages")
        .select("*")
        .eq("service_date", fecha)
        .order("created_at", { ascending: true })
        .limit(250);

      if (!silent) setLoading(false);

      if (readErr) {
        if (
          readErr.code === "42P01" ||
          /ops_chat_messages/i.test(readErr.message)
        ) {
          setSetupMissing(true);
          setError(null);
          return;
        }
        setError(readErr.message);
        return;
      }

      setSetupMissing(false);
      setError(null);
      const rows = ((data ?? []) as OpsChatMessage[]).filter(
        (m) =>
          m.recipient_id === null ||
          m.recipient_id === profile.id ||
          m.sender_id === profile.id ||
          profile.role === "admin"
      );

      if (initialLoadDoneRef.current) {
        const freshIncoming = rows.filter(
          (r) => !knownIdsRef.current.has(r.id) && r.sender_id !== profile.id
        );
        if (freshIncoming.length > 0) {
          triggerIncomingAlert(freshIncoming[freshIncoming.length - 1]);
        }
      }

      knownIdsRef.current = new Set(rows.map((r) => r.id));
      initialLoadDoneRef.current = true;
      setMessages(rows);
      computeAndReportUnread(rows, openRef.current);
    },
    [
      computeAndReportUnread,
      fecha,
      profile.id,
      profile.role,
      supabase,
      triggerIncomingAlert,
    ]
  );

  useEffect(() => {
    let active = true;
    knownIdsRef.current = new Set();
    initialLoadDoneRef.current = false;

    void Promise.resolve().then(async () => {
      if (!active) return;
      await fetchMessages(false);
      const peersRes = await supabase.rpc("list_ops_chat_peers");
      if (active && Array.isArray(peersRes.data)) {
        setRosterPeers(
          peersRes.data as Array<{
            user_id: string;
            display_name: string;
            role: string;
          }>
        );
      }
    });

    const channel = supabase
      .channel(`lechique-ops:service-chat:${fecha}`)
      .on("broadcast", { event: "chat_ping" }, () => {
        if (active) void fetchMessages(true);
      })
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ops_chat_messages",
          filter: `service_date=eq.${fecha}`,
        },
        () => {
          if (active) void fetchMessages(true);
        }
      )
      .subscribe((status) => {
        if (active && status === "SUBSCRIBED") {
          void fetchMessages(true);
        }
      });

    broadcastRef.current = channel;

    const onWake = () => {
      if (document.visibilityState === "visible") {
        void fetchMessages(true);
      }
    };
    const onForce = () => void fetchMessages(true);
    const pollId = window.setInterval(onWake, 60000);

    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onForce);
    window.addEventListener("lechique:force-sync", onForce);

    return () => {
      active = false;
      broadcastRef.current = null;
      window.clearInterval(pollId);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onForce);
      window.removeEventListener("lechique:force-sync", onForce);
      void supabase.removeChannel(channel);
    };
  }, [fecha, fetchMessages, supabase]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      setIncomingToast(null);
      computeAndReportUnread(messages, true);
      listEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 30);
    return () => window.clearTimeout(t);
  }, [computeAndReportUnread, messages, open]);

  function toggleSound() {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(
          "lechique_chat_sound",
          next ? "on" : "off"
        );
      } catch {
        // Ignorar
      }
      if (next) playSubtleChime(false);
      return next;
    });
  }

  function handleSelectPeerChip(peerId: string | null) {
    if (peerId === null) {
      setSelectedRecipientId(null);
      setFilterPeerId(null);
      return;
    }
    if (selectedRecipientId === peerId) {
      setSelectedRecipientId(null);
      setFilterPeerId(null);
    } else {
      setSelectedRecipientId(peerId);
      setFilterPeerId(peerId);
      inputRef.current?.focus();
    }
  }

  async function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanBody = draft.trim();
    if (!cleanBody || sending) return;

    setSending(true);
    setError(null);
    try {
      const payload = {
        service_date: fecha,
        sender_id: profile.id,
        sender_name: senderDisplayName,
        sender_role: profile.role,
        recipient_id: selectedRecipient?.userId ?? null,
        recipient_name: selectedRecipient?.name ?? null,
        mesa_label: selectedMesa || null,
        priority: urgent ? ("urgente" as const) : ("normal" as const),
        body: cleanBody.slice(0, 600),
      };

      const { data, error: insertErr } = await supabase
        .from("ops_chat_messages")
        .insert(payload)
        .select("*")
        .single();

      if (insertErr) {
        if (
          insertErr.code === "42P01" ||
          /ops_chat_messages/i.test(insertErr.message)
        ) {
          setSetupMissing(true);
        }
        throw new Error(insertErr.message);
      }

      if (data) {
        const inserted = data as OpsChatMessage;
        knownIdsRef.current.add(inserted.id);
        setMessages((prev) =>
          prev.some((m) => m.id === inserted.id) ? prev : [...prev, inserted]
        );
        writeStoredTimestamp(profile.id, fecha, Date.now());
      }

      setDraft("");
      setUrgent(false);

      if (broadcastRef.current) {
        void broadcastRef.current.send({
          type: "broadcast",
          event: "chat_ping",
          payload: { service_date: fecha, ts: Date.now() },
        });
      }

      window.setTimeout(() => {
        listEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 40);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "No se pudo enviar el mensaje."
      );
    } finally {
      setSending(false);
    }
  }

  async function handleDeleteMessage(id: string) {
    const previous = messages;
    setMessages((prev) => prev.filter((m) => m.id !== id));
    const { error: delErr } = await supabase
      .from("ops_chat_messages")
      .delete()
      .eq("id", id);
    if (delErr) {
      setMessages(previous);
      setError(delErr.message);
      return;
    }
    if (broadcastRef.current) {
      const ts = new Date().getTime();
      void broadcastRef.current.send({
        type: "broadcast",
        event: "chat_ping",
        payload: { service_date: fecha, ts },
      });
    }
  }

  async function handleClearDayChat() {
    if (profile.role !== "admin") return;
    if (
      !window.confirm(
        `\u00bfLimpiar todos los mensajes del chat del turno (${fecha})?`
      )
    ) {
      return;
    }
    const { error: clearErr } = await supabase
      .from("ops_chat_messages")
      .delete()
      .eq("service_date", fecha);
    if (clearErr) {
      setError(clearErr.message);
      return;
    }
    setMessages([]);
    if (broadcastRef.current) {
      const ts = new Date().getTime();
      void broadcastRef.current.send({
        type: "broadcast",
        event: "chat_ping",
        payload: { service_date: fecha, ts },
      });
    }
  }

  const visibleMessages = useMemo(() => {
    if (!filterPeerId) return messages;
    return messages.filter(
      (m) =>
        m.sender_id === filterPeerId ||
        m.recipient_id === filterPeerId ||
        (m.sender_id === profile.id && m.recipient_id === filterPeerId)
    );
  }, [filterPeerId, messages, profile.id]);

  const onlinePeersCount = useMemo(
    () => peers.filter((p) => p.online).length + 1,
    [peers]
  );

  return (
    <>
      {/* Alerta flotante discreta cuando entra un mensaje con el chat cerrado */}
      {!open && incomingToast && (
        <div
          role="status"
          className="fixed bottom-4 left-4 z-50 max-w-xs sm:max-w-sm rounded-2xl border border-[#18181B]/15 bg-[#18181B] text-white p-3.5 shadow-2xl print:hidden"
        >
          <div className="flex items-start justify-between gap-2.5">
            <button
              type="button"
              onClick={() => {
                setIncomingToast(null);
                onOpen();
              }}
              className="min-w-0 flex-1 text-left cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-[#E11D48] shrink-0" />
                <span className="text-xs font-bold truncate">
                  {incomingToast.sender_name}
                </span>
                <span className="rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-slate-200">
                  {formatRoleTag(incomingToast.sender_role)}
                </span>
                {incomingToast.priority === "urgente" && (
                  <span className="rounded-full bg-[#E11D48] px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-white">
                    URGENTE
                  </span>
                )}
                {incomingToast.recipient_id === profile.id && (
                  <span className="rounded-full bg-amber-400/20 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-amber-200">
                    Directo
                  </span>
                )}
              </div>
              {incomingToast.mesa_label && (
                <p className="mt-1 font-mono text-[10px] text-amber-300">
                  {incomingToast.mesa_label}
                </p>
              )}
              <p className="mt-1 line-clamp-2 text-xs text-slate-200">
                {incomingToast.body}
              </p>
              <span className="mt-1.5 inline-block font-mono text-[10px] uppercase tracking-wider text-emerald-300">
                {"Responder \u2192"}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setIncomingToast(null)}
              aria-label="Cerrar alerta de mensaje"
              className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Drawer lateral del Chat de Servicio */}
      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px] print:hidden">
          <div
            onClick={onClose}
            className="hidden sm:block flex-1"
            aria-hidden="true"
          />
          <aside
            aria-label="Chat de servicio en vivo"
            className="relative flex h-[100dvh] w-full sm:max-w-md flex-col bg-[#F6F5F0] text-[#18181B] border-l border-[#E7E5DE] shadow-2xl"
          >
            {/* Cabecera */}
            <div className="shrink-0 bg-[#141413] text-white px-4 py-3.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  <h2 className="font-mono text-xs font-bold uppercase tracking-[0.14em] truncate">
                    Chat de Servicio
                  </h2>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                    {onlinePeersCount} en l\u00ednea
                  </span>
                </div>
                <p className="mt-0.5 font-mono text-[10px] text-slate-400 truncate">
                  Turno {fecha} \u00b7 Cocina, Pasteler\u00eda y Sala
                </p>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={toggleSound}
                  title={
                    soundEnabled
                      ? "Sonido activo (toca para silenciar)"
                      : "Silenciado (toca para activar sonido)"
                  }
                  aria-label="Alternar sonido del chat"
                  className="touch-manipulation flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-200 hover:bg-white/15 cursor-pointer"
                >
                  {soundEnabled ? (
                    <Bell className="h-4 w-4 text-emerald-300" />
                  ) : (
                    <BellOff className="h-4 w-4 text-slate-400" />
                  )}
                </button>

                {profile.role === "admin" && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleClearDayChat()}
                    title="Limpiar chat del turno (Admin)"
                    aria-label="Limpiar chat del turno"
                    className="touch-manipulation flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/5 text-slate-300 hover:bg-rose-600/30 hover:text-rose-200 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Cerrar chat"
                  className="touch-manipulation flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Barra de usuarios activos (para canal general o mensaje directo en 1 toque) */}
            <div className="shrink-0 border-b border-[#E7E5DE] bg-white px-3.5 py-2.5">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#71717A]">
                  <Users className="h-3 w-3" />
                  <span>Enviar a / Filtrar usuario</span>
                </span>
                {selectedRecipient && (
                  <button
                    type="button"
                    onClick={() => handleSelectPeerChip(null)}
                    className="font-mono text-[10px] font-semibold text-[#E11D48] hover:underline cursor-pointer"
                  >
                    Volver a Todos
                  </button>
                )}
              </div>
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => handleSelectPeerChip(null)}
                  className={`touch-manipulation shrink-0 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    selectedRecipientId === null
                      ? "border-[#18181B] bg-[#18181B] text-white"
                      : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]/40"
                  }`}
                >
                  {selectedRecipientId === null && (
                    <Check className="h-3 w-3 shrink-0" />
                  )}
                  <span>Todos</span>
                </button>

                {peers.map((peer) => {
                  const active = selectedRecipientId === peer.userId;
                  return (
                    <button
                      key={peer.userId}
                      type="button"
                      onClick={() => handleSelectPeerChip(peer.userId)}
                      title={
                        peer.currentModule
                          ? `${peer.name} (${formatRoleTag(peer.role)}) \u00b7 Viendo: ${peer.currentModule}`
                          : `${peer.name} (${formatRoleTag(peer.role)})`
                      }
                      className={`touch-manipulation shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                        active
                          ? "border-[#E11D48] bg-[#E11D48] text-white"
                          : "border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:border-[#18181B]/40"
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          peer.online
                            ? active
                              ? "bg-white"
                              : "bg-emerald-500"
                            : "bg-slate-300"
                        }`}
                      />
                      <span className="max-w-[110px] truncate font-semibold">
                        {peer.name}
                      </span>
                      <span
                        className={`rounded px-1 py-0.2 font-mono text-[9px] uppercase ${
                          active
                            ? "bg-white/20 text-white"
                            : "bg-black/5 text-[#52525B]"
                        }`}
                      >
                        {formatRoleTag(peer.role)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Avisos de estado / configuracion */}
            {setupMissing && (
              <div
                role="alert"
                className="m-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 flex items-start gap-2"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                <span>
                  Falta crear la tabla <code>ops_chat_messages</code> en
                  Supabase. Ejecuta el bloque SQL del Paso 1 en{" "}
                  <strong>lechique-ops</strong>.
                </span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mx-3 mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2"
              >
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  aria-label="Cerrar error"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* Lista de mensajes */}
            <div className="flex-1 overflow-y-auto px-3.5 py-3 space-y-2.5">
              {loading && messages.length === 0 ? (
                <p className="py-10 text-center text-xs text-[#71717A]">
                  Sincronizando mensajes del turno...
                </p>
              ) : visibleMessages.length === 0 ? (
                <div className="my-8 rounded-2xl border border-dashed border-[#D6D3C9] bg-white/70 p-6 text-center">
                  <MessageSquare className="mx-auto h-7 w-7 text-[#A1A1AA]" />
                  <p className="mt-2 text-xs font-semibold text-[#18181B]">
                    {selectedRecipient
                      ? `Sin mensajes directos con ${selectedRecipient.name}`
                      : "Chat del turno listo"}
                  </p>
                  <p className="mt-1 text-[11px] text-[#71717A]">
                    Coordina tiempos de pase, alergias, salidas de postres o
                    avisos a sala en tiempo real.
                  </p>
                </div>
              ) : (
                visibleMessages.map((msg) => {
                  const isMine = msg.sender_id === profile.id;
                  const isDirect = Boolean(msg.recipient_id);
                  const isUrgent = msg.priority === "urgente";
                  const canDelete = isMine || profile.role === "admin";

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        isMine ? "items-end" : "items-start"
                      }`}
                    >
                      <div
                        className={`group relative max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs shadow-xs ${
                          isMine
                            ? isUrgent
                              ? "bg-[#BE123C] text-white"
                              : "bg-[#18181B] text-white"
                            : isUrgent
                              ? "border-2 border-[#E11D48] bg-rose-50/90 text-[#18181B]"
                              : isDirect
                                ? "border border-amber-300 bg-amber-50/70 text-[#18181B]"
                                : "border border-[#E7E5DE] bg-white text-[#18181B]"
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="font-bold">
                            {isMine ? "T\u00fa" : msg.sender_name}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.2 font-mono text-[9px] uppercase ${
                              isMine
                                ? "bg-white/15 text-slate-200"
                                : "bg-[#F6F5F0] text-[#52525B]"
                            }`}
                          >
                            {formatRoleTag(msg.sender_role)}
                          </span>

                          {isDirect && (
                            <span
                              className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.2 font-mono text-[9px] font-semibold ${
                                isMine
                                  ? "bg-amber-400/20 text-amber-200"
                                  : "bg-amber-200/70 text-amber-950"
                              }`}
                            >
                              <Lock className="h-2.5 w-2.5" />
                              <span>
                                {msg.recipient_id === profile.id
                                  ? "Para ti"
                                  : `Para ${msg.recipient_name ?? "compa\u00f1ero"}`}
                              </span>
                            </span>
                          )}

                          {isUrgent && (
                            <span
                              className={`rounded px-1.5 py-0.2 font-mono text-[9px] font-bold uppercase ${
                                isMine
                                  ? "bg-white text-[#BE123C]"
                                  : "bg-[#E11D48] text-white"
                              }`}
                            >
                              URGENTE
                            </span>
                          )}

                          <span
                            className={`ml-auto font-mono text-[9px] ${
                              isMine ? "text-slate-300" : "text-[#71717A]"
                            }`}
                          >
                            {formatCancunHour(msg.created_at)}
                          </span>

                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteMessage(msg.id)}
                              aria-label="Eliminar mensaje"
                              title="Eliminar mensaje"
                              className={`opacity-70 hover:opacity-100 cursor-pointer ${
                                isMine
                                  ? "text-slate-300 hover:text-white"
                                  : "text-slate-400 hover:text-rose-600"
                              }`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {msg.mesa_label && (
                          <div className="mb-1">
                            <span
                              className={`inline-block rounded-md px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                isMine
                                  ? "bg-white/15 text-amber-200"
                                  : "bg-[#18181B] text-white"
                              }`}
                            >
                              {msg.mesa_label}
                            </span>
                          </div>
                        )}

                        <p className="whitespace-pre-wrap break-words leading-relaxed text-[13px]">
                          {msg.body}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={listEndRef} />
            </div>

            {/* Compositor inferior: Mesa + Frases de 1 toque + Input */}
            <form
              onSubmit={(e) => void handleSend(e)}
              className="shrink-0 border-t border-[#E7E5DE] bg-white p-3 space-y-2"
            >
              {/* Frases rapidas de 1 toque */}
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
                {QUICK_PHRASES.map((phrase) => (
                  <button
                    key={phrase}
                    type="button"
                    onClick={() => {
                      setDraft((prev) =>
                        prev.trim() ? `${prev.trim()} \u00b7 ${phrase}` : phrase
                      );
                      inputRef.current?.focus();
                    }}
                    className="touch-manipulation shrink-0 rounded-full border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 py-1 text-[11px] font-medium text-[#18181B] hover:border-[#18181B]/40 cursor-pointer"
                  >
                    {phrase}
                  </button>
                ))}
              </div>

              {/* Selector de Mesa activa + Switch Urgente */}
              <div className="flex items-center gap-2">
                <select
                  aria-label="Etiquetar mesa del turno"
                  value={selectedMesa}
                  onChange={(e) => setSelectedMesa(e.target.value)}
                  className="min-h-9 flex-1 min-w-0 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-2.5 text-base sm:text-xs font-mono text-[#18181B] focus:border-[#18181B] focus:outline-none"
                >
                  <option value="">Sin mesa espec\u00edfica</option>
                  {activeTableOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setUrgent((prev) => !prev)}
                  aria-pressed={urgent}
                  className={`touch-manipulation min-h-9 shrink-0 inline-flex items-center gap-1 rounded-xl border px-3 text-xs font-semibold transition cursor-pointer ${
                    urgent
                      ? "border-[#E11D48] bg-[#E11D48] text-white"
                      : "border-[#E7E5DE] bg-[#FAF9F5] text-[#52525B] hover:text-[#18181B]"
                  }`}
                >
                  <Flame className="h-3.5 w-3.5" />
                  <span>Urgente</span>
                </button>
              </div>

              {selectedRecipient && (
                <div className="flex items-center justify-between rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-[11px] text-amber-950">
                  <span className="inline-flex items-center gap-1 font-medium truncate">
                    <Lock className="h-3 w-3 shrink-0 text-amber-700" />
                    <span>
                      Mensaje directo para{" "}
                      <strong>{selectedRecipient.name}</strong>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectPeerChip(null)}
                    className="ml-2 text-[10px] font-mono uppercase underline cursor-pointer"
                  >
                    Quitar
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  ref={inputRef}
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  maxLength={600}
                  placeholder={
                    selectedRecipient
                      ? `Mensaje para ${selectedRecipient.name}...`
                      : "Escribe al equipo en turno..."
                  }
                  className="min-h-11 flex-1 min-w-0 rounded-xl border border-[#D6D3C9] bg-[#FAF9F5] px-3 text-base sm:text-sm text-[#18181B] placeholder:text-[#71717A] focus:border-[#18181B] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !draft.trim()}
                  aria-label="Enviar mensaje"
                  className="touch-manipulation flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-[#18181B] px-3.5 text-white font-semibold hover:bg-[#27272A] disabled:opacity-45 cursor-pointer"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}
    </>
  );
}