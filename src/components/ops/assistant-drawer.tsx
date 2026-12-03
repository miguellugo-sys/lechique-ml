"use client";

import { useEffect, useState, type FormEvent } from "react";
import { RefreshCw, Send, Sparkles, X } from "lucide-react";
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
  const [bubbleDismissed, setBubbleDismissed] = useState(false);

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
        <div className="fixed bottom-20 right-4 md:bottom-6 md:right-6 z-50 flex items-end gap-3 print:hidden">
          {/* Nube pensante animada */}
          {!bubbleDismissed && (
            <div className="animate-bubble-float relative flex items-center gap-2">
              <div className="rounded-2xl bg-[#191D26]/95 backdrop-blur-md border border-white/10 px-4 py-2.5 text-sm text-[#F4F1EA] shadow-2xl flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpen}
                  className="text-left font-medium tracking-tight hover:text-[#E5C76B] transition-colors whitespace-nowrap cursor-pointer"
                >
                  ¿En qué te puedo ayudar hoy?
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setBubbleDismissed(true);
                  }}
                  aria-label="Minimizar nube de ayuda"
                  className="p-0.5 rounded-full text-[#9CA3AF] hover:text-[#F4F1EA] hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* 2 circulitos escalonados de pensamiento hacia la cabeza del robot */}
              <div
                aria-hidden="true"
                className="flex flex-col items-end gap-1 -mr-1 pb-2"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-[#191D26]/95 border border-white/10 shadow-md" />
                <span className="h-1.5 w-1.5 rounded-full bg-[#191D26]/95 border border-white/10 shadow-sm translate-x-1" />
              </div>
            </div>
          )}

          {/* Medallón animado del Robot Chef */}
          <button
            type="button"
            onClick={onOpen}
            className="animate-chef-float relative group cursor-pointer focus:outline-none"
            aria-label="Abrir Asistente IA Le Chique"
          >
            {/* Halo pulsante rojo Michelin */}
            <span
              aria-hidden="true"
              className="animate-michelin-halo absolute -inset-1.5 rounded-full bg-[#E11D48]/30 blur-md group-hover:bg-[#E11D48]/50 transition-colors pointer-events-none"
            />

            <div className="w-16 h-16 rounded-full bg-[#121316] border border-[#E11D48]/40 shadow-[0_10px_30px_rgba(225,29,72,0.28)] overflow-hidden flex items-center justify-center relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logos/avatar-robot-chef.png"
                alt="Robot Chef Asistente IA Le Chique"
                className="w-12 h-12 object-contain scale-110 select-none group-hover:rotate-[-6deg] group-hover:scale-110 transition-transform duration-300"
              />
              {/* Capa de parpadeo sutil alineada al visor de ojos */}
              <span
                aria-hidden="true"
                className="animate-chef-blink pointer-events-none absolute top-[43%] left-[31%] right-[31%] h-[3px] rounded-full bg-[#121316]/90"
              />
            </div>

            {/* Punto indicador en línea */}
            <span
              aria-hidden="true"
              className="absolute top-0.5 right-0.5 flex h-3 w-3"
            >
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-400 border-2 border-[#0E1015]" />
            </span>
          </button>
        </div>
      )}

      {open && (
        <div className="fixed inset-0 md:inset-y-0 md:left-auto md:right-0 z-50 w-full md:max-w-md bg-[#151820]/95 backdrop-blur-xl text-[#F4F1EA] md:border-l border-white/10 flex flex-col shadow-2xl">
          <div className="border-b border-white/[0.08] px-5 py-4 flex items-center justify-between bg-[#191D26]">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-[#121316] border border-[#E11D48]/40 overflow-hidden flex items-center justify-center shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logos/avatar-robot-chef.png"
                  alt="Chef IA"
                  className="w-7 h-7 object-contain scale-110 select-none"
                />
              </div>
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
              messages.map((m) =>
                m.sender === "user" ? (
                  <div
                    key={m.id}
                    className="rounded-2xl p-3.5 text-xs whitespace-pre-wrap leading-relaxed bg-[#D4AF37] text-[#111317] ml-8 font-medium"
                  >
                    {m.text}
                  </div>
                ) : (
                  <div key={m.id} className="flex items-start gap-2.5 mr-4">
                    <div className="w-8 h-8 rounded-full bg-[#121316] border border-[#E11D48]/35 overflow-hidden flex items-center justify-center shrink-0 mt-0.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/logos/avatar-robot-chef.png"
                        alt="Chef IA"
                        className="w-6 h-6 object-contain scale-110 select-none"
                      />
                    </div>
                    <div className="flex-1 rounded-2xl p-3.5 text-xs whitespace-pre-wrap leading-relaxed bg-[#191D26] border border-white/[0.08] text-[#F4F1EA]">
                      {m.text}
                    </div>
                  </div>
                )
              )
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
