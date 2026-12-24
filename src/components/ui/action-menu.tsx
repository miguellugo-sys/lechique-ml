"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";

export interface ActionMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/**
 * Menú de acciones secundarias (⋯). Solo presentación: cada ítem ejecuta el mismo handler
 * que antes vivía como botón suelto. Se cierra con clic fuera o Escape.
 */
export function ActionMenu({
  items,
  label = "Más acciones",
  align = "right",
  trigger,
}: {
  items: ActionMenuItem[];
  label?: string;
  align?: "left" | "right";
  trigger?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        onClick={() => setOpen((prev) => !prev)}
        className="transition-studio flex min-h-10 min-w-10 cursor-pointer items-center justify-center gap-1.5 rounded-full border border-line bg-white px-3 text-[#52525B] hover:bg-[#FAF9F5] hover:text-[#18181B]"
      >
        {trigger ?? <MoreHorizontal className="h-4 w-4" />}
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute ${align === "right" ? "right-0" : "left-0"} top-full z-50 mt-2 w-60 space-y-0.5 rounded-2xl border border-line bg-white p-1.5 shadow-card`}
        >
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={`transition-studio flex min-h-10 w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${
                item.danger
                  ? "text-rose-800 hover:bg-rose-50"
                  : "text-[#18181B] hover:bg-[#FAF9F5]"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
