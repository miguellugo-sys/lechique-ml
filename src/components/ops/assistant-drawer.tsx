"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ChevronDown, ChevronUp, Grip, Lock, Minus, Send, Sparkles, X } from "lucide-react";
import { useBrandLogos } from "@/lib/brandLogos";
import { clampWidgetPosition, type WidgetPosition } from "@/lib/floatingWidget";
/** Altura reservada del topbar de escritorio para que el widget nunca tape sus botones. */
const HEADER_SAFE_TOP = 64;
import { getSupabaseClient } from "@/lib/supabase";
import { getTodayInTimeZone } from "@/lib/timezone";
import type { ActiveRole, MenuItem, ShiftComanda } from "@/types/ops";

interface AssistantDrawerProps {
  open: boolean;
  visible: boolean;
  onOpen: () => void;
  onClose: () => void;
  onHide: () => void;
  userId: string;
  role: ActiveRole;
  currentDate: string;
  comandasToday: ShiftComanda[];
  futurePax: ShiftComanda[];
  menuItems: MenuItem[];
}

interface ChatMessage {
  id: string;
  sender: "user" | "assistant";
  text: string;
}

interface LuckyDayData {
  date: string;
  lucky_number: number;
  number_meaning: string;
  motivational_quote: string;
  daily_mission: string;
  power_word: string;
  completed?: boolean;
}

const QUICK_PROMPTS = [
  "¿Cuántos PAX tenemos hoy y próximos días?",
  "Resumen de alergias y cambios de menú hoy",
  "Mesas con celebraciones o VIP",
  "Desglose de PAX por horario",
];

function renderInlineMarkdown(line: string): ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#18181B]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function renderAssistantMarkdown(text: string): ReactNode {
  const lines = text.split(/\r?\n/);
  const elements: ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (keyPrefix: string) => {
    if (listItems.length === 0) return;
    elements.push(
      <ul key={`${keyPrefix}-ul`} className="list-disc pl-4 space-y-1 my-1.5">
        {listItems.map((item, idx) => (
          <li key={idx} className="text-sm leading-relaxed text-[#18181B]">
            {renderInlineMarkdown(item)}
          </li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trimEnd();
    const bulletMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }

    flushList(`line-${idx}`);
    if (!line.trim()) {
      elements.push(<div key={`sp-${idx}`} className="h-1.5" />);
      return;
    }

    elements.push(
      <p key={`p-${idx}`} className="text-sm leading-relaxed text-[#18181B]">
        {renderInlineMarkdown(line)}
      </p>
    );
  });

  flushList("end");
  return <div className="space-y-1">{elements}</div>;
}

export function AssistantDrawer({
  open,
  visible,
  onOpen,
  onClose,
  onHide,
  userId,
  role,
  currentDate,
  comandasToday,
  futurePax,
  menuItems,
}: AssistantDrawerProps) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const brandLogos = useBrandLogos();
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [luckyLoading, setLuckyLoading] = useState(false);
  const [luckyData, setLuckyData] = useState<LuckyDayData | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [mobileLuckyExpanded, setMobileLuckyExpanded] = useState(false);
  const [mobilePromptsExpanded, setMobilePromptsExpanded] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<WidgetPosition | null>(null);
  const positionRef = useRef<WidgetPosition | null>(null);
  const initializedPosition = useRef(false);
  const [positionError, setPositionError] = useState("");
  const drag = useRef<{ pointerId: number; startX: number; startY: number; origin: WidgetPosition; moved: boolean } | null>(null);
  const suppressClick = useRef(false);

  const today = getTodayInTimeZone();
  const storageKey = `lechique_lucky_day_${userId}`;
  const positionKey = `lechique_assistant_position_${userId}`;
  const isTodayClaimed = Boolean(luckyData && luckyData.date === today);

  useEffect(() => {
    if (!visible) return;
    function adjust() {
      const widget = widgetRef.current;
      if (!widget) return;
      const rect = widget.getBoundingClientRect();
      let next = positionRef.current;
      if (!initializedPosition.current) {
        initializedPosition.current = true;
        try {
          const stored = localStorage.getItem(positionKey);
          if (stored) {
            const parsed: unknown = JSON.parse(stored);
            if (!parsed || typeof parsed !== "object" || !("x" in parsed) || !("y" in parsed)
              || typeof parsed.x !== "number" || !Number.isFinite(parsed.x)
              || typeof parsed.y !== "number" || !Number.isFinite(parsed.y)) {
              throw new Error("Posición guardada inválida.");
            }
            next = { x: parsed.x, y: parsed.y };
          }
        } catch (error) {
          console.error("No se pudo leer la posición del asistente:", error);
          setPositionError("No se pudo recuperar la posición guardada del bot.");
        }
      }
      next = clampWidgetPosition(next ?? {
        x: window.innerWidth - rect.width - 16,
        y: window.innerHeight - rect.height - (window.innerWidth < 768 ? 84 : 24),
      }, { width: window.innerWidth, height: window.innerHeight }, rect, 12, window.innerWidth >= 768 ? HEADER_SAFE_TOP : 0);
      positionRef.current = next;
      setPosition(next);
    }
    const frame = requestAnimationFrame(adjust);
    window.addEventListener("resize", adjust);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", adjust);
    };
  }, [open, positionKey, visible]);

  function movePointer(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    const widget = widgetRef.current;
    if (!current || !widget || current.pointerId !== event.pointerId) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (Math.hypot(dx, dy) > 6) current.moved = true;
    if (!current.moved) return;
    const next = clampWidgetPosition(
      { x: current.origin.x + dx, y: current.origin.y + dy },
      { width: window.innerWidth, height: window.innerHeight },
      widget.getBoundingClientRect(),
      12,
      window.innerWidth >= 768 ? HEADER_SAFE_TOP : 0
    );
    positionRef.current = next;
    setPosition(next);
  }

  function finishPointer(event: PointerEvent<HTMLButtonElement>) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    if (event.type !== "pointercancel") movePointer(event);
    const moved = drag.current.moved;
    drag.current = null;
    suppressClick.current = moved;
    if (moved && positionRef.current) {
      try {
        localStorage.setItem(positionKey, JSON.stringify(positionRef.current));
        setPositionError("");
      } catch (error) {
        console.error("No se pudo guardar la posición del asistente:", error);
        setPositionError("No se pudo guardar la posición del bot en este dispositivo.");
      }
    }
  }

  useEffect(() => {
    if (!open) return;
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading, open]);

  useEffect(() => {
    let active = true;
    async function loadDailyLuck() {
      let localMatch: LuckyDayData | null = null;
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as LuckyDayData;
          if (parsed && parsed.date === today && parsed.lucky_number) {
            localMatch = parsed;
          }
        }
      } catch {
        localMatch = null;
      }

      if (localMatch) {
        if (active) setLuckyData(localMatch);
        return;
      }

      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        const remote = user?.user_metadata?.lucky_day as
          | LuckyDayData
          | undefined;
        if (remote && remote.date === today && remote.lucky_number) {
          if (active) setLuckyData(remote);
          try {
            localStorage.setItem(storageKey, JSON.stringify(remote));
          } catch {
            // Ignorar errores de cuota
          }
          return;
        }
      } catch {
        // Ignorar errores de red al leer metadata
      }

      if (active) setLuckyData(null);
    }

    void loadDailyLuck();
    return () => {
      active = false;
    };
  }, [open, storageKey, supabase, today]);

  async function handleLuckyDay() {
    if (luckyLoading || isTodayClaimed) return;
    setLuckyLoading(true);
    try {
      const res = await fetch("/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "lucky_day",
          role,
          currentDate: today,
          comandasToday,
        }),
      });

      const json = (await res.json()) as LuckyDayData & { error?: string };
      if (!res.ok || !json.lucky_number) {
        setMessages((prev) => [
          ...prev,
          {
            id: crypto.randomUUID(),
            sender: "assistant",
            text: json.error ?? "No se pudo generar Lucky Day.",
          },
        ]);
        return;
      }

      const payload: LuckyDayData = {
        date: today,
        lucky_number: json.lucky_number,
        number_meaning: json.number_meaning,
        motivational_quote: json.motivational_quote,
        daily_mission: json.daily_mission,
        power_word: json.power_word.toUpperCase(),
        completed: false,
      };
      setLuckyData(payload);
      setMobileLuckyExpanded(true);
      try {
        localStorage.setItem(storageKey, JSON.stringify(payload));
      } catch {
        // Ignorar errores de cuota
      }
      void supabase.auth.updateUser({ data: { lucky_day: payload } });
    } finally {
      setLuckyLoading(false);
    }
  }

  function toggleMissionCompleted() {
    if (!luckyData) return;
    const updated: LuckyDayData = {
      ...luckyData,
      completed: !luckyData.completed,
    };
    setLuckyData(updated);
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
    } catch {
      // Ignorar errores de cuota
    }
    void supabase.auth.updateUser({ data: { lucky_day: updated } });
  }

  async function askAssistant(promptText: string) {
    const trimmed = promptText.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      sender: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setQuestion("");
    setMobileLuckyExpanded(false);
    setMobilePromptsExpanded(false);
    setLoading(true);

    try {
      const res = await fetch("/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: trimmed,
          role,
          currentDate,
          comandasToday,
          futurePax,
          menuItems,
        }),
      });

      const json = (await res.json()) as { answer?: string; error?: string };
      const replyText = res.ok
        ? json.answer ?? "Sin respuesta disponible."
        : json.error ?? "No se pudo consultar el asistente IA.";

      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          sender: "assistant",
          text: replyText,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          sender: "assistant",
          text:
            err instanceof Error
              ? err.message
              : "Error de red al consultar el asistente.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void askAssistant(question);
  }

  return (
    <>
      {visible && (
        <div
          ref={widgetRef}
          style={{ left: position?.x ?? 12, top: position?.y ?? 12, visibility: position ? "visible" : "hidden" }}
          className={`fixed z-50 flex flex-col overflow-hidden border border-[#E7E5DE] bg-white text-[#18181B] shadow-2xl print:hidden ${open ? "h-[min(620px,calc(100dvh-24px))] w-[min(400px,calc(100vw-24px))] rounded-2xl" : "rounded-full"}`}
        >
          {/* Cabecera fija */}
          <div className={`shrink-0 flex items-center justify-between bg-[#FAF9F5] ${open ? "border-b border-[#E7E5DE]" : ""}`}>
            <button type="button"
              onPointerDown={(event) => {
                if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0) || !widgetRef.current) return;
                const rect = widgetRef.current.getBoundingClientRect();
                suppressClick.current = false;
                drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
                  origin: { x: rect.left, y: rect.top }, moved: false };
                event.currentTarget.setPointerCapture(event.pointerId);
              }}
              onPointerMove={movePointer}
              onPointerUp={finishPointer}
              onPointerCancel={finishPointer}
              onDragStart={(event) => event.preventDefault()}
              onClick={() => {
                if (suppressClick.current) { suppressClick.current = false; return; }
                if (open) onClose(); else onOpen();
              }}
              aria-label={open ? "Mover o minimizar asistente" : "Mover o abrir asistente"}
              className="flex min-h-12 min-w-0 flex-1 items-center gap-2 px-3 text-left touch-none select-none cursor-grab active:cursor-grabbing">
              <Grip className="h-4 w-4 shrink-0 text-[#71717A]" aria-hidden="true" />
              <div className="w-9 h-9 rounded-full bg-[#141417] border border-[#E11D48]/40 overflow-hidden flex items-center justify-center shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={brandLogos.bot_avatar}
                  alt="Chef IA"
                  draggable={false}
                  className="w-7 h-7 object-contain scale-110 select-none"
                />
              </div>
              <div className="min-w-0">
                <p className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#18181B] truncate">
                  {open ? "Asistente IA · Le Chique" : "Bot"}
                </p>
                {open && <p className="font-mono text-[10px] text-[#71717A] uppercase truncate">
                  {role} · {currentDate}
                </p>}
              </div>
            </button>
            {open && <button type="button" onClick={onClose} aria-label="Minimizar asistente"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#71717A] hover:bg-[#EFECE4]">
              <Minus className="h-4 w-4" />
            </button>}
            <button
              type="button"
              onClick={onHide}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-[#EFECE4] text-[#71717A] hover:text-[#18181B] cursor-pointer transition-colors"
              aria-label="Ocultar asistente"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {positionError && <p role="alert" className="px-3 py-1 text-xs text-red-700">{positionError}</p>}
          {open && <>
          {/* Bloque superior compacto/colapsable en móvil */}
          <div className="shrink-0 max-h-[45%] overflow-y-auto px-4 py-2.5 border-b border-[#E7E5DE] bg-[#FAF9F5] space-y-2">
            {isTodayClaimed ? (
              <div className="flex items-center justify-between gap-2 rounded-full border border-[#FDE68A] bg-[#FEF9C3]/70 text-[#92400E] py-1.5 px-3 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1.5 truncate">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span className="truncate">
                    Lucky #{String(luckyData?.lucky_number ?? "").padStart(2, "0")} ·{" "}
                    {luckyData?.power_word}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setMobileLuckyExpanded((v) => !v)}
                  className="md:hidden inline-flex items-center gap-1 font-mono text-[10px] uppercase shrink-0 underline cursor-pointer"
                >
                  <span>{mobileLuckyExpanded ? "Ocultar" : "Ver Lucky Day"}</span>
                  {mobileLuckyExpanded ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={luckyLoading}
                onClick={() => void handleLuckyDay()}
                className="w-full rounded-full bg-[#18181B] text-white hover:bg-[#27272A] disabled:opacity-60 py-2 px-4 font-mono text-[11px] font-semibold uppercase tracking-wide flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>
                  {luckyLoading
                    ? "GENERANDO LUCKY DAY..."
                    : "✦ LUCKY DAY · PRUEBA TU SUERTE"}
                </span>
              </button>
            )}

            {luckyData && (
              <div
                className={`${
                  mobileLuckyExpanded ? "block" : "hidden md:block"
                } rounded-2xl border border-[#E7E5DE] bg-white p-3 space-y-2 shadow-[0_2px_12px_rgba(20,20,20,0.04)]`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[#FEF9C3]/60 text-[#92400E] border border-[#FDE68A] font-mono text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5">
                      {luckyData.power_word}
                    </span>
                    <span className="font-mono text-[10px] text-[#71717A]">
                      {luckyData.date}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 border-y border-[#E7E5DE] py-2">
                  <div className="rounded-xl bg-[#18181B] text-white font-mono text-2xl font-bold px-3 py-1 tabular-nums shrink-0">
                    {String(luckyData.lucky_number).padStart(2, "0")}
                  </div>
                  <p className="text-xs text-[#52525B] leading-snug">
                    {luckyData.number_meaning}
                  </p>
                </div>

                <p className="text-xs italic text-[#18181B] leading-relaxed">
                  &ldquo;{luckyData.motivational_quote}&rdquo;
                </p>

                <div className="rounded-xl bg-[#F6F5F0] border border-[#E7E5DE] p-2.5 space-y-1.5">
                  <p className="font-mono text-[9px] uppercase tracking-widest text-[#71717A]">
                    Misión del Día
                  </p>
                  <p className="text-xs text-[#18181B] leading-snug">
                    {luckyData.daily_mission}
                  </p>
                  <label className="inline-flex items-center gap-2 pt-0.5 font-mono text-[10px] uppercase tracking-wider cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(luckyData.completed)}
                      onChange={toggleMissionCompleted}
                      className="accent-[#18181B] h-3.5 w-3.5"
                    />
                    <span
                      className={
                        luckyData.completed
                          ? "line-through text-[#71717A]"
                          : "text-[#18181B]"
                      }
                    >
                      Marcar misión cumplida
                    </span>
                  </label>
                </div>
              </div>
            )}

            {/* Sugerencias rápidas: colapsables en móvil cuando ya hay mensajes */}
            {messages.length > 0 && (
              <div className="md:hidden flex justify-end">
                <button
                  type="button"
                  onClick={() => setMobilePromptsExpanded((v) => !v)}
                  className="font-mono text-[10px] uppercase tracking-wider text-[#71717A] hover:text-[#18181B] inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>
                    {mobilePromptsExpanded ? "Ocultar sugerencias" : "Sugerencias"}
                  </span>
                  {mobilePromptsExpanded ? (
                    <ChevronUp className="h-3 w-3" />
                  ) : (
                    <ChevronDown className="h-3 w-3" />
                  )}
                </button>
              </div>
            )}

            <div
              className={`${
                messages.length === 0 || mobilePromptsExpanded
                  ? "flex"
                  : "hidden md:flex"
              } flex-wrap gap-1.5`}
            >
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => void askAssistant(q)}
                  className="rounded-full border border-[#E7E5DE] bg-white px-2.5 py-1 font-mono text-[10px] text-[#52525B] hover:border-[#18181B] hover:text-[#18181B] transition-all cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {/* Área de conversación que ocupa todo el espacio disponible */}
          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-3 bg-[#F6F5F0]">
            {messages.length === 0 ? (
              <p className="text-sm text-[#71717A] leading-relaxed">
                Consulta en tiempo real sobre PAX de hoy y próximos días,
                alergias, mesas, tiempos del menú o prueba tu suerte con Lucky
                Day.
              </p>
            ) : (
              messages.map((m) =>
                m.sender === "user" ? (
                  <div
                    key={m.id}
                    className="rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap leading-relaxed bg-[#18181B] text-white ml-8 font-medium shadow-sm"
                  >
                    {m.text}
                  </div>
                ) : (
                  <div key={m.id} className="flex items-start gap-2.5 mr-2">
                    <div className="w-8 h-8 rounded-full bg-[#141417] border border-[#E11D48]/35 overflow-hidden flex items-center justify-center shrink-0 mt-0.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={brandLogos.bot_avatar}
                        alt="Chef IA"
                        className="w-6 h-6 object-contain scale-110 select-none"
                      />
                    </div>
                    <div className="flex-1 min-w-0 rounded-2xl px-4 py-3 bg-white border border-[#E7E5DE] text-[#18181B] shadow-[0_2px_12px_rgba(20,20,20,0.04)]">
                      {renderAssistantMarkdown(m.text)}
                    </div>
                  </div>
                )
              )
            )}
            {loading && (
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#71717A]">
                Consultando turno y próximos días con Gemini...
              </p>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form
            onSubmit={handleSubmit}
            className="shrink-0 border-t border-[#E7E5DE] p-3 flex items-center gap-2 bg-white"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Pregunta sobre PAX, alergias o menú..."
              className="min-w-0 flex-1 rounded-xl border border-[#E7E5DE] bg-[#FAF9F5] px-3.5 py-2.5 text-base text-[#18181B] placeholder:text-[#A1A1AA] focus:outline-none focus:ring-2 focus:ring-[#18181B]/15 focus:border-[#18181B]"
            />
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="rounded-xl bg-[#18181B] text-white px-3.5 py-2.5 hover:bg-[#27272A] disabled:opacity-40 cursor-pointer transition-all"
              aria-label="Enviar pregunta"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
          </>}
        </div>
      )}
    </>
  );
}
