export type ElapsedTone = "normal" | "attention" | "delayed";
export interface ElapsedThresholds {
  attentionSeconds: number;
  delayedSeconds: number;
}

export const DEFAULT_TABLE_TIMER_THRESHOLDS = {
  attentionSeconds: 2 * 60 * 60,
  delayedSeconds: 3 * 60 * 60,
} as const;

export const DEFAULT_DESSERT_TIMER_THRESHOLDS = {
  attentionSeconds: 10 * 60,
  delayedSeconds: 20 * 60,
} as const;

export function getElapsedTone(
  seconds: number,
  attentionSeconds: number,
  delayedSeconds: number
): ElapsedTone {
  if (seconds >= delayedSeconds) return "delayed";
  if (seconds >= attentionSeconds) return "attention";
  return "normal";
}

export function formatElapsed(seconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`
    : `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
}
