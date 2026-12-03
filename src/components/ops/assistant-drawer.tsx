"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Bot, RefreshCw, Send, Sparkles, X } from "lucide-react";
import type { ActiveRole, MenuItem, ShiftComanda } from "@/types/ops";

interface AssistantDrawerProps {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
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

export function AssistantDrawer({
  open,
  onOpen,
  onClose,
  userId,
  role,
  currentDate,
  comandasToday,
  futurePax,
  menuItems,
}: AssistantDrawerProps) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [luckyLoading, setLuckyLoading] = useState(false);
  const [luckyData, setLuckyData] = useState<LuckyDayData | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const storageKey = `lechique_lucky_${userId}_${currentDate}`;

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (!active) return;
      try {
        const raw = localStorage.getItem(storageKey);
        setLuckyData(raw ? (JSON.parse(raw) as LuckyDayData) : null);
      } catch {
        setLuckyData(null);
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [storageKey]);

  async function handleLuckyDay() {
    if (luckyLoading) return;
    setLuckyLoading(true);
    try {
      const res = await fetch("/api/ai/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "lucky_day",
          role,
          currentDate,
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
        lucky_number: json.lucky_number,
        number_meaning: json.number_meaning,
        motivational_quote: json.motivational_quote,
        daily_mission: json.daily_mission,
        power_word: json.power_word.toUpperCase(),
        completed: false,
      };
      setLuckyData(payload);
      try {
        localStorage.setItem(storageKey, JSON.stringify(payload));
      } catch {
        // Ignorar errores de cuota
      }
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
      {!open && (
        <button
          type="button"
          onClick={onOpen}
          className="fixed bottom-20 md:bottom-6 right-6 z-50 flex items-end gap-2.5 group cursor-pointer focus:outline-none print:hidden"
          aria-label="Abrir Asistente IA Le Chique"
        >
          {/* Burbuja de pensamiento redondeada */}
          <div className="relative rounded-2xl bg-[#1F232C] border border-[#D4AF37]/30 text-[#F4F1EA] shadow-2xl px-3.5 py-2 font-mono text-[10px] uppercase tracking-wider whitespace-nowrap group-hover:border-[#D4AF37] transition-all">
            <span>¿En qué te puedo ayudar hoy?</span>
            <span
              aria-hidden="true"
              className="absolute -right-1.5 bottom-2.5 h-2.5 w-2.5 rotate-45 bg-[#1F232C] border-r border-t border-[#D4AF37]/30 group-hover:border-[#D4AF37] transition-all"
            />
          </div>

          {/* Estrella Michelin 6 puntas con ojitos animados */}
          <div className="animate-michelin-float drop-shadow-2xl">
            <svg
              width="54"
              height="54"
              viewBox="0 0 64 64"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              className="transition-transform group-hover:scale-105"
            >
              <circle
                cx="32"
                cy="32"
                r="30"
                fill="#191D26"
                stroke="#D4AF37"
                strokeWidth="1.75"
              />
              <path
                d="M32 9L37.5 22.5L52 20.5L43 32L52 43.5L37.5 41.5L32 55L26.5 41.5L12 43.5L21 32L12 20.5L26.5 22.5L32 9Z"
                fill="#F4F1EA"
                stroke="#151820"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <g className="animate-michelin-blink">
                <ellipse cx="27.5" cy="31" rx="2" ry="2.8" fill="#151820" />
                <ellipse cx="36.5" cy="31" rx="2" ry="2.8" fill="#151820" />
              </g>
              <path
                d="M28.5 36C29.7 37.5 34.3 37.5 35.5 36"
                stroke="#151820"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </div>
        </button>
      )}

      {open && (
        <div className="fixed inset-0 md:inset-y-0 md:left-auto md:right-0 z-50 w-full md:max-w-md bg-[#151820]/95 backdrop-blur-xl text-[#F4F1EA] md:border-l border-white/10 flex flex-col shadow-2xl">
          <div className="border-b border-white/[0.08] px-5 py-4 flex items-center justify-between bg-[#191D26]">
            <div className="flex items-center gap-2.5">
              <Bot className="h-4 w-4 text-[#E5C76B]" />
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.18em] font-semibold text-[#F4F1EA]">
                  Asistente IA · Le Chique
                </p>
                <p className="font-mono text-[10px] text-[#9CA3AF] uppercase">
                  {role} · {currentDate}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full hover:bg-white/10 text-[#9CA3AF] hover:text-[#F4F1EA] cursor-pointer transition-colors"
              aria-label="Cerrar asistente"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-4 border-b border-white/[0.08] bg-[#191D26]/60 space-y-3">
            <button
              type="button"
              disabled={luckyLoading}
              onClick={() => void handleLuckyDay()}
              className="w-full rounded-xl bg-[#D4AF37] text-[#111317] hover:bg-[#E5C76B] disabled:opacity-60 py-2.5 px-3 font-mono text-[11px] font-semibold uppercase tracking-[0.16em] flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg shadow-black/25"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>
                {luckyLoading
                  ? "GENERANDO LUCKY DAY..."
                  : "✦ LUCKY DAY · PRUEBA TU SUERTE"}
              </span>
            </button>

            {luckyData && (
              <div className="rounded-2xl border border-[#D4AF37]/30 bg-[#191D26] p-4 space-y-3 shadow-xl shadow-black/25">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[#D4AF37]/15 text-[#E5C76B] border border-[#D4AF37]/30 font-mono text-[10px] font-semibold uppercase tracking-widest px-2.5 py-0.5">
                      {luckyData.power_word}
                    </span>
                    <span className="font-mono text-[10px] text-[#9CA3AF]">
                      {currentDate}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={luckyLoading}
                    onClick={() => void handleLuckyDay()}
                    className="text-[#9CA3AF] hover:text-[#F4F1EA] font-mono text-[9px] uppercase flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>Otro</span>
                  </button>
                </div>

                <div className="flex items-center gap-3.5 border-y border-white/[0.08] py-2.5">
                  <div className="rounded-xl bg-[#D4AF37] text-[#111317] font-mono text-3xl font-bold px-3.5 py-1.5 tabular-nums shrink-0">
                    {String(luckyData.lucky_number).padStart(2, "0")}
                  </div>
                  <p className="text-xs text-[#CBD5E1] leading-snug">
                    {luckyData.number_meaning}
                  </p>
                </div>

                <p className="text-xs italic text-[#F4F1EA] leading-relaxed">
                  &ldquo;{luckyData.motivational_quote}&rdquo;
                </p>

                <div className="rounded-xl bg-[#202531] border border-white/[0.08] p-3 space-y-2">
                  <p className="font-mono text-[9px] uppercase tracking-widest text-[#E5C76B]">
                    Misión del Día
                  </p>
                  <p className="text-xs text-[#F4F1EA] leading-snug">
                    {luckyData.daily_mission}
                  </p>
                  <label className="inline-flex items-center gap-2 pt-1 font-mono text-[10px] uppercase tracking-wider cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(luckyData.completed)}
                      onChange={toggleMissionCompleted}
                      className="accent-[#D4AF37] h-3.5 w-3.5"
                    />
                    <span
                      className={
                        luckyData.completed
                          ? "line-through text-[#9CA3AF]"
                          : "text-[#F4F1EA]"
                      }
                    >
                      Marcar misión cumplida
                    </span>
                  </label>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-1.5">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => void askAssistant(q)}
                  className="rounded-full border border-white/[0.08] bg-[#191D26] px-3 py-1 font-mono text-[10px] text-[#CBD5E1] hover:border-[#D4AF37]/50 hover:text-[#F4F1EA] transition-all cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <p className="text-xs text-[#9CA3AF]">
                Consulta en tiempo real sobre PAX, alergias, mesas, tiempos del
                menú o prueba tu suerte con Lucky Day.
              </p>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-2xl p-3.5 text-xs whitespace-pre-wrap leading-relaxed ${
                    m.sender === "user"
                      ? "bg-[#D4AF37] text-[#111317] ml-8 font-medium"
                      : "bg-[#191D26] border border-white/[0.08] text-[#F4F1EA] mr-4"
                  }`}
                >
                  {m.text}
                </div>
              ))
            )}
            {loading && (
              <p className="font-mono text-[10px] uppercase tracking-wider text-[#E5C76B]">
                Consultando turno con Gemini...
              </p>
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="border-t border-white/[0.08] p-3.5 flex items-center gap-2 bg-[#191D26]"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Pregunta sobre PAX, alergias o menú..."
              className="flex-1 rounded-xl border border-white/[0.08] bg-[#12151C] px-3.5 py-2.5 text-xs text-[#F4F1EA] placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#D4AF37]/40"
            />
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="rounded-xl bg-[#D4AF37] text-[#111317] px-3.5 py-2.5 hover:bg-[#E5C76B] disabled:opacity-40 cursor-pointer transition-all"
              aria-label="Enviar pregunta"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      )}
    </>
  );
}
