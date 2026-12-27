"use client";

/**
 * Esqueleto ligero para carga diferida (next/dynamic) de módulos operativos.
 * Mantiene el ritmo editorial de Le Chique Studio y evita saltos visuales.
 */
export function ModuleSkeleton({ label = "Cargando módulo..." }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="card-studio p-5 space-y-4 animate-pulse"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="h-4 w-44 rounded-full bg-track" />
        <div className="h-8 w-28 rounded-full bg-track" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="h-20 rounded-2xl bg-surface-2 border border-line" />
        <div className="h-20 rounded-2xl bg-surface-2 border border-line" />
        <div className="h-20 rounded-2xl bg-surface-2 border border-line" />
        <div className="h-20 rounded-2xl bg-surface-2 border border-line" />
      </div>
      <div className="space-y-2.5">
        <div className="h-12 rounded-2xl bg-surface-2 border border-line" />
        <div className="h-12 rounded-2xl bg-surface-2 border border-line" />
        <div className="h-12 rounded-2xl bg-surface-2 border border-line" />
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}
