"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";
import { formatSafeDateEs, getTodayInTimeZone } from "@/lib/timezone";

export interface OpenTableDatePickerProps {
  fecha: string;
  minDate?: string;
  onChange: (nextFecha: string) => void;
  formattedLabel?: string;
  compact?: boolean;
}

const MONTH_NAMES_ES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const WEEKDAYS_ES = ["Lu", "Ma", "Mi", "Ju", "Vi", "S\u00e1", "Do"];

function parseYearMonth(iso: string): { year: number; month: number } {
  const [y, m] = (iso ?? "").split("-").map(Number);
  const now = new Date();
  return {
    year: Number.isFinite(y) && y > 1990 ? y : now.getFullYear(),
    month: Number.isFinite(m) && m >= 1 && m <= 12 ? m - 1 : now.getMonth(),
  };
}

function toIsoDate(year: number, monthZeroBased: number, day: number): string {
  const d = new Date(Date.UTC(year, monthZeroBased, day));
  const yy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function OpenTableDatePicker({
  fecha,
  minDate,
  onChange,
  formattedLabel,
  compact = false,
}: OpenTableDatePickerProps) {
  const [open, setOpen] = useState(false);
  const [todayIso, setTodayIso] = useState<string>(() =>
    getTodayInTimeZone("America/Cancun")
  );
  const initialYm = parseYearMonth(fecha);
  const [viewYear, setViewYear] = useState<number>(initialYm.year);
  const [viewMonth, setViewMonth] = useState<number>(initialYm.month);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 64,
    left: 16,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const syncToday = () => setTodayIso(getTodayInTimeZone("America/Cancun"));
    syncToday();
    const id = window.setInterval(syncToday, 60_000);
    return () => window.clearInterval(id);
  }, []);

  const updatePopoverPosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const popWidth = 296;
    const maxLeft = Math.max(12, window.innerWidth - popWidth - 12);
    const idealLeft = rect.left + rect.width / 2 - popWidth / 2;
    setCoords({
      top: rect.bottom + 8,
      left: Math.max(12, Math.min(idealLeft, maxLeft)),
    });
  }, []);

  function handleToggleCalendar() {
    if (!open) {
      const ym = parseYearMonth(fecha);
      setViewYear(ym.year);
      setViewMonth(ym.month);
      updatePopoverPosition();
    }
    setOpen((prev) => !prev);
  }

  function handleJumpToToday() {
    const currentToday = getTodayInTimeZone("America/Cancun");
    setTodayIso(currentToday);
    if (minDate && currentToday < minDate) {
      onChange(minDate);
    } else {
      onChange(currentToday);
    }
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    updatePopoverPosition();

    function onPointerDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    window.addEventListener("resize", updatePopoverPosition);
    window.addEventListener("scroll", updatePopoverPosition, true);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("resize", updatePopoverPosition);
      window.removeEventListener("scroll", updatePopoverPosition, true);
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, updatePopoverPosition]);

  function stepMonth(delta: number) {
    const d = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(d.getUTCFullYear());
    setViewMonth(d.getUTCMonth());
  }

  const calendarCells = useMemo(() => {
    const firstDow =
      (new Date(Date.UTC(viewYear, viewMonth, 1)).getUTCDay() + 6) % 7;
    const daysInMonth = new Date(
      Date.UTC(viewYear, viewMonth + 1, 0)
    ).getUTCDate();
    const prevMonthDays = new Date(
      Date.UTC(viewYear, viewMonth, 0)
    ).getUTCDate();

    const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];

    for (let i = firstDow - 1; i >= 0; i -= 1) {
      const day = prevMonthDays - i;
      cells.push({
        iso: toIsoDate(viewYear, viewMonth - 1, day),
        day,
        inMonth: false,
      });
    }

    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({
        iso: toIsoDate(viewYear, viewMonth, day),
        day,
        inMonth: true,
      });
    }

    let nextDay = 1;
    while (cells.length % 7 !== 0) {
      cells.push({
        iso: toIsoDate(viewYear, viewMonth + 1, nextDay),
        day: nextDay,
        inMonth: false,
      });
      nextDay += 1;
    }

    return cells;
  }, [viewMonth, viewYear]);

  const isToday = Boolean(todayIso && fecha === todayIso);
  const displayLabel = formattedLabel ?? formatSafeDateEs(fecha);

  return (
    <div className="inline-flex items-center gap-1">
      {/* Puntito verde estilo OpenTable para regresar a Hoy en 1 clic */}
      <button
        type="button"
        onClick={handleJumpToToday}
        title={
          isToday
            ? `Hoy (${formatSafeDateEs(todayIso)})`
            : `Ir a hoy (${formatSafeDateEs(todayIso)})`
        }
        aria-label={isToday ? "Fecha actual: Hoy" : "Ir al d\u00eda de hoy"}
        className={`touch-manipulation group relative inline-flex items-center justify-center rounded-full transition-all cursor-pointer ${
          compact ? "h-7 w-7" : "h-6 w-6"
        } ${
          isToday
            ? "hover:bg-emerald-50"
            : "bg-emerald-50 hover:bg-emerald-100"
        }`}
      >
        <span
          className={`rounded-full bg-emerald-500 transition-transform group-hover:scale-125 ${
            isToday
              ? "h-2.5 w-2.5 ring-2 ring-emerald-500/20"
              : "h-2.5 w-2.5 animate-pulse ring-4 ring-emerald-500/30"
          }`}
        />
      </button>

      {/* Boton de fecha que despliega el calendario mensual */}
      <button
        ref={triggerRef}
        type="button"
        onClick={handleToggleCalendar}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Abrir calendario"
        className={`touch-manipulation inline-flex items-center gap-1.5 rounded-full font-mono text-xs font-semibold text-slate-900 hover:bg-slate-200/60 transition-colors cursor-pointer ${
          compact ? "px-2 py-1" : "px-2 py-0.5"
        }`}
      >
        <Calendar className="h-3.5 w-3.5 text-slate-500 shrink-0" />
        <span className="truncate">{displayLabel}</span>
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label="Seleccionar fecha"
            style={{ top: coords.top, left: coords.left }}
            className="fixed z-[9999] w-[296px] rounded-2xl border border-[#E7E5DE] bg-white p-3.5 text-[#18181B] shadow-2xl print:hidden"
          >
            {/* Cabecera Mes / Ano */}
            <div className="mb-2.5 flex items-center justify-between">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                aria-label="Mes anterior"
                className="touch-manipulation flex h-8 w-8 items-center justify-center rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:bg-[#EFECE4] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="font-mono text-xs font-bold uppercase tracking-wider text-[#18181B]">
                {MONTH_NAMES_ES[viewMonth]} {viewYear}
              </span>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                aria-label="Mes siguiente"
                className="touch-manipulation flex h-8 w-8 items-center justify-center rounded-full border border-[#E7E5DE] bg-[#FAF9F5] text-[#18181B] hover:bg-[#EFECE4] cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {/* Encabezados Lu - Do */}
            <div className="mb-1 grid grid-cols-7 text-center font-mono text-[10px] font-semibold uppercase text-[#71717A]">
              {WEEKDAYS_ES.map((wd) => (
                <span key={wd} className="py-1">
                  {wd}
                </span>
              ))}
            </div>

            {/* Cuadricula de dias */}
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell) => {
                const selected = cell.iso === fecha;
                const cellIsToday = cell.iso === todayIso;
                const disabled = Boolean(minDate && cell.iso < minDate);

                return (
                  <button
                    key={cell.iso}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onChange(cell.iso);
                      setOpen(false);
                    }}
                    className={`touch-manipulation relative flex h-9 w-full flex-col items-center justify-center rounded-xl font-mono text-xs transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                      selected
                        ? "bg-[#11131A] font-bold text-white shadow-xs"
                        : cellIsToday
                          ? "border border-emerald-300 bg-emerald-50/70 font-bold text-emerald-950 hover:bg-emerald-100"
                          : cell.inMonth
                            ? "text-[#18181B] hover:bg-[#F6F5F0]"
                            : "text-[#A1A1AA] hover:bg-[#FAF9F5]"
                    }`}
                  >
                    <span>{cell.day}</span>
                    {cellIsToday && (
                      <span
                        className={`absolute bottom-1 h-1.5 w-1.5 rounded-full ${
                          selected ? "bg-emerald-400" : "bg-emerald-500"
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Pie rapido: Ir a Hoy */}
            <div className="mt-3 flex items-center justify-between border-t border-[#E7E5DE] pt-2.5">
              <button
                type="button"
                onClick={handleJumpToToday}
                className="touch-manipulation inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 font-mono text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 transition-colors cursor-pointer"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>Ir a Hoy ({formatSafeDateEs(todayIso)})</span>
              </button>

              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-full px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-[#71717A] hover:text-[#18181B] cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}