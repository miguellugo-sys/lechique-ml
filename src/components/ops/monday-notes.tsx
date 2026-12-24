"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSupabaseClient } from "@/lib/supabase";
import { getTodayInTimeZone, shiftISODate } from "@/lib/timezone";
import type { UserProfile } from "@/types/ops";

type Priority = "normal" | "importante" | "urgente";
type Note = {
  id: string;
  meeting_date: string;
  author_id: string;
  title: string;
  detail: string;
  priority: Priority;
  is_discussed: boolean;
  moderator_followup: string;
};
type Author = { id: string; nombre: string | null; email: string; role: string };

function nextMonday(): string {
  const today = getTodayInTimeZone("America/Cancun");
  const day = new Date(`${today}T12:00:00Z`).getUTCDay();
  return shiftISODate(today, (8 - day) % 7);
}

const fieldClass = "w-full rounded-xl border border-[#E7E5DE] bg-white px-3 py-2 text-base";
const buttonClass = "min-h-11 rounded-xl px-4 py-2 font-semibold touch-manipulation";

export function MondayNotes({
  profile,
  canEdit,
  placement = "floating",
}: {
  profile: UserProfile;
  canEdit: boolean;
  /** `inline` integra el acceso en el topbar (escritorio); `floating` conserva el botón fijo (móvil). */
  placement?: "floating" | "inline";
}) {
  const supabase = useMemo(() => getSupabaseClient(), []);
  const [open, setOpen] = useState(false);
  const [meetingDate, setMeetingDate] = useState("");
  const [notes, setNotes] = useState<Note[]>([]);
  const [authors, setAuthors] = useState<Author[]>([]);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Priority | "todos">("todos");
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [priority, setPriority] = useState<Priority>("normal");
  const [saving, setSaving] = useState(false);
  const [carryingForward, setCarryingForward] = useState(false);
  const [carryNotice, setCarryNotice] = useState("");
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    if (!meetingDate) return;
    const request = ++requestId.current;
    const result = await supabase.from("monday_meeting_notes").select("*")
      .eq("meeting_date", meetingDate).order("created_at");
    if (request !== requestId.current) return;
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setNotes((result.data ?? []) as Note[]);
  }, [meetingDate, supabase]);

  useEffect(() => {
    if (!open || !meetingDate) return;
    let active = true;
    if (profile.role === "admin") {
      void supabase.from("profiles").select("id,nombre,email,role").then(({ data, error: profileError }) => {
        if (!active) return;
        if (profileError) setError(profileError.message);
        else setAuthors((data ?? []) as Author[]);
      });
    }
    const channel = supabase.channel(`monday-notes:${profile.id}:${meetingDate}`)
      .on("postgres_changes", {
        event: "*", schema: "public", table: "monday_meeting_notes",
      }, () => { if (active) void refresh(); })
      .subscribe((status) => {
        if (!active) return;
        if (status === "SUBSCRIBED") void refresh();
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setError("No se pudo conectar a las actualizaciones en vivo de Notas Lunes.");
        }
      });
    void Promise.resolve().then(() => { if (active) return refresh(); });
    return () => {
      active = false;
      requestId.current += 1;
      void supabase.removeChannel(channel);
    };
  }, [meetingDate, open, profile.id, profile.role, refresh, supabase]);

  function resetForm() {
    setEditing(null);
    setTitle("");
    setDetail("");
    setPriority("normal");
  }

  async function saveNote(event: React.FormEvent) {
    event.preventDefault();
    if (!title.trim() || saving) return;
    setSaving(true);
    setError("");
    const values = { title: title.trim(), detail: detail.trim(), priority };
    const result = editing
      ? await supabase.from("monday_meeting_notes").update(values).eq("id", editing).select("id").single()
      : await supabase.from("monday_meeting_notes").insert({
          ...values, author_id: profile.id, meeting_date: meetingDate,
        }).select("id").single();
    setSaving(false);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    resetForm();
    await refresh();
  }

  async function changeNote(id: string, values: { is_discussed?: boolean; moderator_followup?: string }) {
    setError("");
    const result = await supabase.from("monday_meeting_notes").update(values).eq("id", id).select("id").single();
    if (result.error) setError(result.error.message);
    else await refresh();
  }

  async function deleteNote(id: string) {
    if (!window.confirm("¿Eliminar esta nota?")) return;
    const result = await supabase.from("monday_meeting_notes").delete().eq("id", id).select("id").single();
    if (result.error) setError(result.error.message);
    else { if (editing === id) resetForm(); await refresh(); }
  }

  async function carryForwardUntreated() {
    if (profile.role !== "admin" || !meetingDate || carryingForward) return;
    const nextDate = shiftISODate(meetingDate, 7);
    if (!window.confirm(`¿Mover los puntos no tratados del ${meetingDate} al lunes ${nextDate}?`)) return;
    setCarryingForward(true);
    setCarryNotice("");
    setError("");
    try {
      const { data, error: moveError } = await supabase.rpc("carry_forward_unhandled_monday_notes", {
        p_from: meetingDate,
        p_to: nextDate,
      });
      if (moveError) throw new Error(moveError.message);
      setCarryNotice(`${Number(data) || 0} pendiente(s) movido(s) al ${nextDate}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron mover los pendientes.");
    } finally {
      setCarryingForward(false);
    }
  }

  const visibleNotes = notes.filter((note) => filter === "todos" || note.priority === filter);
  const authorIds = [...new Set(visibleNotes.map((note) => note.author_id))];

  return (
    <>
      <button type="button" onClick={() => { setMeetingDate((current) => current || nextMonday()); setOpen(true); }}
        title="Notas de la junta de los lunes"
        className={
          placement === "inline"
            ? "transition-studio flex min-h-10 cursor-pointer items-center gap-1.5 rounded-full border border-line bg-white px-3.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-ink hover:bg-surface-2 print:hidden"
            : "fixed bottom-20 right-4 z-40 min-h-11 rounded-full bg-[#E11D48] px-4 text-sm font-semibold text-white shadow-lg md:bottom-5"
        }>
        {placement === "inline" ? "📝 Notas" : "📝 Notas Lunes"}
      </button>
      {open && (
        <div className="fixed inset-0 z-[100] flex justify-end bg-black/50" role="dialog" aria-modal="true" aria-label="Notas Lunes">
          <div className="h-full w-full max-w-2xl overflow-y-auto bg-[#F6F5F0] p-4 text-[#18181B] sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-xl font-bold">Notas Lunes</h2>
              <button type="button" className={buttonClass} onClick={() => setOpen(false)}>Cerrar</button>
            </div>
            <p className="mt-1 text-sm text-[#52525B]">Tus notas son privadas; administración modera la junta.</p>
            {error && <p role="alert" className="mt-3 rounded-xl bg-red-100 p-3 text-sm text-red-800">{error}</p>}
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <label className="flex-1 text-sm font-semibold">Lunes
                <input className={fieldClass} type="date" value={meetingDate} max={nextMonday()}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (value && new Date(`${value}T12:00:00Z`).getUTCDay() !== 1) {
                      setError("Selecciona una fecha de lunes.");
                      return;
                    }
                    setError(""); setNotes([]); setMeetingDate(value); resetForm();
                  }} />
              </label>
              <label className="flex-1 text-sm font-semibold">Prioridad
                <select className={fieldClass} value={filter} onChange={(event) => setFilter(event.target.value as Priority | "todos")}>
                  <option value="todos">Todas</option><option value="normal">Normal</option>
                  <option value="importante">Importante</option><option value="urgente">Urgente</option>
                </select>
              </label>
            </div>
            {canEdit && <form onSubmit={saveNote} className="mt-4 space-y-3 rounded-2xl border border-[#E7E5DE] bg-white p-4">
              <h3 className="font-bold">{editing ? "Editar mi nota" : "Nuevo tema"}</h3>
              <label className="block text-sm font-semibold">Título / Tema
                <input className={fieldClass} value={title} onChange={(event) => setTitle(event.target.value)} required />
              </label>
              <label className="block text-sm font-semibold">Detalle
                <textarea className={fieldClass} rows={3} value={detail} onChange={(event) => setDetail(event.target.value)} />
              </label>
              <label className="block text-sm font-semibold">Prioridad
                <select className={fieldClass} value={priority} onChange={(event) => setPriority(event.target.value as Priority)}>
                  <option value="normal">Normal</option><option value="importante">Importante</option><option value="urgente">Urgente</option>
                </select>
              </label>
              <div className="flex gap-2">
                <button disabled={saving || !meetingDate} className={`${buttonClass} bg-[#E11D48] text-white disabled:opacity-50`}>Guardar</button>
                {editing && <button type="button" onClick={resetForm} className={buttonClass}>Cancelar</button>}
              </div>
            </form>}
            <h3 className="mt-6 font-bold">{profile.role === "admin" ? "Tablero moderador" : "Mis notas"}</h3>
            {profile.role === "admin" && meetingDate && <div className="mt-3 rounded-xl border border-[#E7E5DE] bg-white p-3">
              <button type="button" disabled={carryingForward} onClick={() => void carryForwardUntreated()}
                className={`${buttonClass} w-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] disabled:opacity-50`}>
                {carryingForward ? "Moviendo pendientes..." : `Arrastrar no tratados al próximo lunes · ${shiftISODate(meetingDate, 7)}`}
              </button>
              <p className="mt-1 text-xs text-[#71717A]">Solo moverá notas con “Punto tratado en junta” desmarcado del lunes seleccionado ({meetingDate}).</p>
              {carryNotice && <p role="status" className="mt-2 text-sm text-emerald-800">{carryNotice}</p>}
            </div>}
            {visibleNotes.length === 0 && <p className="mt-3 text-sm">No hay notas para este lunes.</p>}
            {authorIds.map((authorId) => {
              const author = authors.find((item) => item.id === authorId);
              const group = visibleNotes.filter((note) => note.author_id === authorId);
              return <section key={authorId} className="mt-4 space-y-3">
                {profile.role === "admin" && <h4 className="font-semibold">{author?.nombre || author?.email || authorId} · {author?.role || "Autor"} ({group.length})</h4>}
                {group.map((note) => <article key={note.id} className="space-y-2 rounded-2xl border border-[#E7E5DE] bg-white p-4">
                  <div className="flex flex-wrap justify-between gap-2"><strong className="break-words">{note.title}</strong><span className="text-sm uppercase text-[#E11D48]">{note.priority}</span></div>
                  <p className="whitespace-pre-wrap break-words text-sm">{note.detail}</p>
                  {canEdit && note.author_id === profile.id && <div className="flex gap-2">
                    <button type="button" className={buttonClass} onClick={() => { setEditing(note.id); setTitle(note.title); setDetail(note.detail); setPriority(note.priority); }}>Editar</button>
                    <button type="button" className={`${buttonClass} text-red-700`} onClick={() => void deleteNote(note.id)}>Eliminar</button>
                  </div>}
                  {profile.role === "admin" && <div className="space-y-2 border-t border-[#E7E5DE] pt-3">
                    <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={note.is_discussed} onChange={(event) => void changeNote(note.id, { is_discussed: event.target.checked })} /> Punto tratado en junta</label>
                    <label className="block text-sm font-semibold">Acuerdo / seguimiento
                      <textarea key={`${note.id}:${note.moderator_followup}`} className={fieldClass} defaultValue={note.moderator_followup}
                        onBlur={(event) => { if (event.target.value !== note.moderator_followup) void changeNote(note.id, { moderator_followup: event.target.value }); }} />
                    </label>
                  </div>}
                </article>)}
              </section>;
            })}
          </div>
        </div>
      )}
    </>
  );
}
