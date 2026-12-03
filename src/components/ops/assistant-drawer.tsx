"use client";

import { useState, type FormEvent } from "react";
import { Bot, Send, Sparkles, X } from "lucide-react";
import type { ActiveRole, MenuItem, ShiftComanda } from "@/types/ops";

interface AssistantDrawerProps {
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

const QUICK_PROMPTS = [
  "¿Cuántos PAX tenemos hoy y próximos días?",
  "Resumen de alergias y cambios de menú hoy",
  "Mesas con celebraciones o VIP",
  "Desglose de PAX por horario",
];

export function AssistantDrawer({
  role,
  currentDate,
  comandasToday,
  futurePax,
  menuItems,
}: AssistantDrawerProps) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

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
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-12 right-5 z-40 bg-black text-white border border-black px-3.5 py-2.5 font-mono text-[11px] uppercase tracking-[0.16em] hover:bg-neutral-800 transition-colors flex items-center gap-2 shadow-sm cursor-pointer"
      >
        <Sparkles className="h-3.5 w-3.5" />
        <span>ASISTENTE IA · LE CHIQUE</span>
      </button>

      {open && (
        <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white border-l border-black flex flex-col">
          <div className="border-b border-black px-5 py-3.5 flex items-center justify-between bg-black text-white">
            <div className="flex items-center gap-2">
              <Bot className="h-4 w-4" />
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.18em] font-semibold">
                  Asistente Operativo IA
                </p>
                <p className="font-mono text-[10px] text-neutral-400 uppercase">
                  {role} · {currentDate}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1 hover:opacity-70 cursor-pointer"
              aria-label="Cerrar asistente"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="p-3 border-b border-neutral-200 bg-neutral-50 flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => void askAssistant(q)}
                className="border border-neutral-300 bg-white px-2.5 py-1 font-mono text-[10px] hover:border-black transition-colors cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {messages.length === 0 ? (
              <p className="text-xs text-neutral-500">
                Consulta en tiempo real sobre PAX, alergias, mesas, tiempos del
                menú o proyección futura del turno.
              </p>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 text-xs whitespace-pre-wrap leading-relaxed ${
                    m.sender === "user"
                      ? "bg-black text-white ml-8 font-medium"
                      : "bg-neutral-50 border border-neutral-300 text-black mr-4"
                  }`}
                >
                  {m.text}
                </div>
              ))
            )}
            {loading && (
              <p className="font-mono text-[10px] uppercase tracking-wider text-neutral-500">
                Consultando turno con Gemini...
              </p>
            )}
          </div>

          <form
            onSubmit={handleSubmit}
            className="border-t border-black p-3 flex items-center gap-2 bg-white"
          >
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Pregunta sobre PAX, alergias o menú..."
              className="flex-1 border border-neutral-300 px-3 py-2 text-xs focus:border-black focus:outline-none"
            />
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="bg-black text-white px-3.5 py-2 hover:bg-neutral-800 disabled:bg-neutral-300 cursor-pointer"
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
