export interface WidgetPosition { x: number; y: number }

export function clampWidgetPosition(
  position: WidgetPosition,
  viewport: { width: number; height: number },
  size: { width: number; height: number },
  margin = 12,
  topInset = 0
): WidgetPosition {
  return {
    x: Math.max(margin, Math.min(position.x, Math.max(margin, viewport.width - size.width - margin))),
    y: Math.max(margin + topInset, Math.min(position.y, Math.max(margin + topInset, viewport.height - size.height - margin))),
  };
}
