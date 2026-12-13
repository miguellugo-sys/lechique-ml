"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowUpToLine,
  Bold,
  CopyPlus,
  Italic,
  Layers,
  Minus,
  Move,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import {
  PUBLISHER_FONT_OPTIONS,
  PUBLISHER_GOOGLE_FONTS_URL,
  type PublisherDocument,
  type PublisherTextBox,
} from "@/lib/menuPublisher";

const MM_TO_PX = 96 / 25.4;
const PT_TO_MM = 25.4 / 72;
const SNAP_MM = 0.8;
const NUDGE_MM = 0.5;

type ZoomMode = "fit" | 0.75 | 1 | 1.25 | 1.5;

const toolBtn =
  "inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 cursor-pointer transition-colors";
const toolBtnActive = "bg-slate-900 text-white border-slate-900 hover:bg-slate-800";

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function estimateBoxHeightMm(box: PublisherTextBox): number {
  const lines = Math.max(1, box.text.split("\n").length);
  return Math.max(3, lines * box.fontSizePt * PT_TO_MM * box.lineHeight);
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .replace(/(^|[\s/+(-])([a-z\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1])/g, (_, sep, ch) => {
      return `${sep}${String(ch).toUpperCase()}`;
    });
}

interface ExactTextBoxViewProps {
  box: PublisherTextBox;
  offsetXmm: number;
  offsetYmm: number;
  selected: boolean;
  multiCount: number;
  editable: boolean;
  onSelect: (additive: boolean) => void;
  onLockedInteract: () => void;
  onTextFocus: () => void;
  onText: (text: string) => void;
  onNudge: (dxMm: number, dyMm: number) => void;
  onDragStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeStart: (side: "left" | "right", event: ReactPointerEvent<HTMLElement>) => void;
}

function ExactTextBoxView({
  box,
  offsetXmm,
  offsetYmm,
  selected,
  multiCount,
  editable,
  onSelect,
  onLockedInteract,
  onTextFocus,
  onText,
  onNudge,
  onDragStart,
  onResizeStart,
}: ExactTextBoxViewProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (document.activeElement === el) return;
    if (el.innerText !== box.text) el.innerText = box.text;
  }, [box.id, box.text]);

  const style: CSSProperties = {
    position: "absolute",
    left: `${box.xMm + offsetXmm}mm`,
    top: `${box.yMm + offsetYmm}mm`,
    width: `${box.widthMm}mm`,
    fontSize: `${box.fontSizePt}pt`,
    fontFamily: box.fontFamily,
    fontWeight: box.fontWeight,
    fontStyle: box.fontStyle,
    letterSpacing: `${box.letterSpacingEm}em`,
    color: box.color,
    textAlign: box.align,
    lineHeight: box.lineHeight,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    margin: 0,
    padding: 0,
    minHeight: "1em",
  };

  return (
    <div
      style={style}
      className={`group ${selected
          ? "outline outline-[1.5px] outline-blue-600 bg-blue-500/[0.04] z-20"
          : "hover:outline hover:outline-1 hover:outline-sky-500/80 z-10"
        }`}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (!editable) {
          e.preventDefault();
          onLockedInteract();
          return;
        }
        const additive = e.shiftKey || e.ctrlKey || e.metaKey;
        if (additive) {
          e.preventDefault();
        }
        onSelect(additive);
      }}
    >
      {selected && editable && (
        <>
          <button
            type="button"
            aria-label="Arrastrar caja"
            title={
              multiCount > 1
                ? `Arrastra para mover las ${multiCount} cajas juntas (Alt + flechas: 0.5 mm)`
                : "Arrastra para mover (Alt + flechas: 0.5 mm · Shift+Alt: 2 mm)"
            }
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onDragStart(e);
            }}
            className="absolute -top-[19px] left-1/2 z-30 inline-flex h-[16px] -translate-x-1/2 cursor-move items-center gap-0.5 rounded-full bg-blue-600 px-1.5 font-sans text-[9px] font-bold leading-none text-white shadow whitespace-nowrap"
            style={{ letterSpacing: 0, fontStyle: "normal", fontWeight: 700 }}
          >
            <Move className="h-2.5 w-2.5" />
            <span>{multiCount > 1 ? `Mover (${multiCount})` : "Mover"}</span>
          </button>

          {multiCount === 1 && (
            <>
              <div
                role="separator"
                aria-label="Ajustar ancho izquierdo"
                title="Arrastra para ajustar el borde izquierdo"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  onResizeStart("left", e);
                }}
                className="absolute -left-[4px] top-1/2 z-30 h-4 w-[7px] -translate-y-1/2 cursor-ew-resize rounded-sm border border-blue-600 bg-white shadow-xs hover:bg-blue-100"
              />
              <div
                role="separator"
                aria-label="Ajustar ancho derecho"
                title="Arrastra para ensanchar o angostar el cuadro de texto"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  onResizeStart("right", e);
                }}
                className="absolute -right-[4px] top-1/2 z-30 h-4 w-[7px] -translate-y-1/2 cursor-ew-resize rounded-sm border border-blue-600 bg-white shadow-xs hover:bg-blue-100"
              />
            </>
          )}
        </>
      )}

      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label="Texto del PDF"
        contentEditable={editable ? "plaintext-only" : false}
        suppressContentEditableWarning
        spellCheck={false}
        className="outline-none cursor-text"
        onFocus={onTextFocus}
        onInput={(e) =>
          onText((e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, ""))
        }
        onBlur={(e) => onText(e.currentTarget.innerText.replace(/\n$/, ""))}
        onKeyDown={(e) => {
          if (!e.altKey) return;
          const step = e.shiftKey ? 2 : NUDGE_MM;
          const map: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
          };
          const delta = map[e.key];
          if (delta) {
            e.preventDefault();
            onNudge(delta[0], delta[1]);
          }
        }}
      />
    </div>
  );
}

export interface ExactPdfPublisherCanvasProps {
  doc: PublisherDocument;
  editable: boolean;
  onChangeBoxes: (boxes: PublisherTextBox[]) => void;
  onLockedInteract: () => void;
}

export function ExactPdfPublisherCanvas({
  doc,
  editable,
  onChangeBoxes,
  onLockedInteract,
}: ExactPdfPublisherCanvasProps) {
  const boxes = useMemo(() => doc.textBoxes ?? [], [doc.textBoxes]);
  const { widthMm, heightMm, offsetXmm, offsetYmm } = doc.paper;
  const [zoom, setZoom] = useState<ZoomMode>("fit");
  const [fitScale, setFitScale] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({
    x: null,
    y: null,
  });
  const [marquee, setMarquee] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  const [past, setPast] = useState<PublisherTextBox[][]>([]);
  const [future, setFuture] = useState<PublisherTextBox[][]>([]);

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const boxesRef = useRef(boxes);
  const textFocusSnapRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    boxesRef.current = boxes;
  }, [boxes]);

  const sheetWidthPx = widthMm * MM_TO_PX;
  const sheetHeightPx = heightMm * MM_TO_PX;
  const scale = zoom === "fit" ? fitScale : zoom;

  useEffect(() => {
    const el = workspaceRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const compute = () => {
      const available = Math.max(200, el.clientWidth - 40);
      const availableH = Math.max(320, window.innerHeight - 230);
      const next = Math.min(1.5, available / sheetWidthPx, availableH / sheetHeightPx);
      setFitScale(Math.max(0.2, Number(next.toFixed(3))));
    };
    compute();
    const observer = new ResizeObserver(compute);
    observer.observe(el);
    return () => observer.disconnect();
  }, [sheetWidthPx, sheetHeightPx]);

  const activeSelectedIds = useMemo(
    () => selectedIds.filter((id) => boxes.some((b) => b.id === id)),
    [boxes, selectedIds]
  );

  const selectedBoxes = useMemo(
    () => boxes.filter((b) => activeSelectedIds.includes(b.id)),
    [activeSelectedIds, boxes]
  );

  const primarySelected = selectedBoxes[0] ?? null;
  const multiCount = selectedBoxes.length;

  const documentColors = useMemo(() => {
    const found = new Set<string>();
    for (const b of boxes) {
      if (/^#[0-9a-fA-F]{6}$/.test(b.color)) {
        found.add(b.color.toLowerCase());
      }
    }
    found.add("#000000");
    found.add("#7c2d12");
    found.add("#52525b");
    return Array.from(found).slice(0, 7);
  }, [boxes]);

  const pushHistory = useCallback((snapshot?: PublisherTextBox[]) => {
    const snap = snapshot ?? boxesRef.current;
    setPast((prev) => [...prev.slice(-49), snap]);
    setFuture([]);
  }, []);

  const commitBoxes = useCallback(
    (next: PublisherTextBox[], recordHistory = true) => {
      if (recordHistory) pushHistory(boxesRef.current);
      onChangeBoxes(next);
    },
    [onChangeBoxes, pushHistory]
  );

  const undo = useCallback(() => {
    setPast((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setFuture((f) => [boxesRef.current, ...f.slice(0, 49)]);
      onChangeBoxes(previous);
      return prev.slice(0, -1);
    });
  }, [onChangeBoxes]);

  const redo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setPast((p) => [...p.slice(-49), boxesRef.current]);
      onChangeBoxes(next);
      return prev.slice(1);
    });
  }, [onChangeBoxes]);

  const patchSelected = useCallback(
    (
      patch:
        | Partial<PublisherTextBox>
        | ((box: PublisherTextBox) => Partial<PublisherTextBox>),
      recordHistory = true
    ) => {
      if (activeSelectedIds.length === 0) return;
      const idSet = new Set(activeSelectedIds);
      const next = boxesRef.current.map((b) => {
        if (!idSet.has(b.id)) return b;
        const delta = typeof patch === "function" ? patch(b) : patch;
        return { ...b, ...delta };
      });
      commitBoxes(next, recordHistory);
    },
    [activeSelectedIds, commitBoxes]
  );

  const addBox = useCallback(() => {
    const refBox = primarySelected;
    const box: PublisherTextBox = {
      id: `xb-new-${crypto.randomUUID()}`,
      xMm: round2(refBox ? refBox.xMm : widthMm / 2 - 30),
      yMm: round2(refBox ? refBox.yMm + 8 : heightMm / 2 - 4),
      widthMm: refBox ? Math.max(40, refBox.widthMm) : 65,
      text: "Nuevo texto",
      fontSizePt: refBox?.fontSizePt ?? 11,
      fontFamily: refBox?.fontFamily ?? PUBLISHER_FONT_OPTIONS[0].value,
      fontWeight: refBox?.fontWeight ?? "400",
      fontStyle: refBox?.fontStyle ?? "normal",
      letterSpacingEm: 0,
      color: refBox?.color ?? "#000000",
      align: refBox?.align ?? "left",
      lineHeight: refBox?.lineHeight ?? 1.25,
    };
    commitBoxes([...boxesRef.current, box]);
    setSelectedIds([box.id]);
  }, [commitBoxes, heightMm, primarySelected, widthMm]);

  const duplicateSelected = useCallback(() => {
    if (selectedBoxes.length === 0) return;
    const copies = selectedBoxes.map((b) => ({
      ...b,
      id: `xb-dup-${crypto.randomUUID()}`,
      xMm: round2(b.xMm + 3),
      yMm: round2(b.yMm + 3),
    }));
    commitBoxes([...boxesRef.current, ...copies]);
    setSelectedIds(copies.map((c) => c.id));
  }, [commitBoxes, selectedBoxes]);

  const deleteSelected = useCallback(() => {
    if (activeSelectedIds.length === 0) return;
    const idSet = new Set(activeSelectedIds);
    commitBoxes(boxesRef.current.filter((b) => !idSet.has(b.id)));
    setSelectedIds([]);
  }, [activeSelectedIds, commitBoxes]);

  const mergeSelected = useCallback(
    (joinWith: "\n" | " ") => {
      if (selectedBoxes.length < 2) return;
      const sorted = [...selectedBoxes].sort((a, b) =>
        Math.abs(a.yMm - b.yMm) <= 2 ? a.xMm - b.xMm : a.yMm - b.yMm
      );
      const first = sorted[0];
      const minX = Math.min(...sorted.map((b) => b.xMm));
      const minY = Math.min(...sorted.map((b) => b.yMm));
      const maxRight = Math.max(...sorted.map((b) => b.xMm + b.widthMm));
      const mergedWidth = clamp(
        round2(Math.max(maxRight - minX + 2, first.widthMm)),
        10,
        Math.max(20, widthMm - minX + 10)
      );

      let lineHeight = first.lineHeight;
      if (joinWith === "\n") {
        const steps: number[] = [];
        for (let i = 1; i < sorted.length; i += 1) {
          const dy = sorted[i].yMm - sorted[i - 1].yMm;
          if (dy > 0.8) steps.push(dy);
        }
        if (steps.length > 0) {
          const avgStep = steps.reduce((a, b) => a + b, 0) / steps.length;
          const fontMm = first.fontSizePt * PT_TO_MM;
          if (fontMm > 0) {
            lineHeight = clamp(round2(avgStep / fontMm), 0.9, 2.8);
          }
        }
      }

      const merged: PublisherTextBox = {
        ...first,
        id: `xb-merge-${crypto.randomUUID()}`,
        xMm: round2(minX),
        yMm: round2(minY),
        widthMm: mergedWidth,
        text: sorted.map((b) => b.text).join(joinWith),
        lineHeight,
      };

      const idSet = new Set(sorted.map((b) => b.id));
      const firstIdx = boxesRef.current.findIndex((b) => idSet.has(b.id));
      const remaining = boxesRef.current.filter((b) => !idSet.has(b.id));
      const next = [...remaining];
      next.splice(Math.max(0, firstIdx), 0, merged);
      commitBoxes(next);
      setSelectedIds([merged.id]);
    },
    [commitBoxes, selectedBoxes, widthMm]
  );

  const splitSelected = useCallback(() => {
    if (!primarySelected || multiCount !== 1) return;
    const rawLines = primarySelected.text.split("\n");
    if (rawLines.length < 2) return;
    const stepMm =
      primarySelected.fontSizePt * PT_TO_MM * primarySelected.lineHeight;
    const created: PublisherTextBox[] = rawLines.map((lineText, idx) => ({
      ...primarySelected,
      id: `xb-split-${crypto.randomUUID()}`,
      yMm: round2(primarySelected.yMm + idx * stepMm),
      text: lineText,
    }));
    const idx = boxesRef.current.findIndex((b) => b.id === primarySelected.id);
    const next = [...boxesRef.current];
    next.splice(idx, 1, ...created);
    commitBoxes(next);
    setSelectedIds(created.map((c) => c.id));
  }, [commitBoxes, multiCount, primarySelected]);

  const alignSelected = useCallback(
    (mode: "left" | "center" | "right" | "top" | "distributeY") => {
      if (selectedBoxes.length < 2) return;
      const minX = Math.min(...selectedBoxes.map((b) => b.xMm));
      const maxR = Math.max(...selectedBoxes.map((b) => b.xMm + b.widthMm));
      const minY = Math.min(...selectedBoxes.map((b) => b.yMm));
      const centerX = (minX + maxR) / 2;

      if (mode === "distributeY") {
        if (selectedBoxes.length < 3) return;
        const sorted = [...selectedBoxes].sort((a, b) => a.yMm - b.yMm);
        const firstY = sorted[0].yMm;
        const lastY = sorted[sorted.length - 1].yMm;
        const yById = new Map<string, number>();
        sorted.forEach((b, idx) => {
          const nextY =
            firstY + ((lastY - firstY) * idx) / (sorted.length - 1);
          yById.set(b.id, round2(nextY));
        });
        patchSelected((b) => ({ yMm: yById.get(b.id) ?? b.yMm }));
        return;
      }

      patchSelected((b) => {
        if (mode === "left") return { xMm: round2(minX) };
        if (mode === "right") return { xMm: round2(maxR - b.widthMm) };
        if (mode === "center") return { xMm: round2(centerX - b.widthMm / 2) };
        return { yMm: round2(minY) };
      });
    },
    [patchSelected, selectedBoxes]
  );

  // Atajos globales de teclado (cuando no se está escribiendo dentro de un input/texto)
  useEffect(() => {
    if (!editable) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && !inEditable) {
        const key = e.key.toLowerCase();
        if (key === "z" && !e.shiftKey) {
          e.preventDefault();
          undo();
          return;
        }
        if (key === "y" || (key === "z" && e.shiftKey)) {
          e.preventDefault();
          redo();
          return;
        }
        if (key === "d" && activeSelectedIds.length > 0) {
          e.preventDefault();
          duplicateSelected();
          return;
        }
      }

      if (e.key === "Escape") {
        setSelectedIds([]);
        return;
      }

      if (
        !inEditable &&
        (e.key === "Delete" || e.key === "Backspace") &&
        activeSelectedIds.length > 0
      ) {
        e.preventDefault();
        deleteSelected();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeSelectedIds.length, deleteSelected, duplicateSelected, editable, redo, undo]);

  function startDrag(box: PublisherTextBox, event: ReactPointerEvent<HTMLElement>) {
    const startX = event.clientX;
    const startY = event.clientY;
    const dragIds = activeSelectedIds.includes(box.id)
      ? activeSelectedIds
      : [box.id];
    const idSet = new Set(dragIds);
    const origins = new Map(
      boxesRef.current
        .filter((b) => idSet.has(b.id))
        .map((b) => [b.id, { xMm: b.xMm, yMm: b.yMm }])
    );
    const anchorOrigin = origins.get(box.id) ?? { xMm: box.xMm, yMm: box.yMm };
    const pxPerMm = MM_TO_PX * scale;
    const axesX = [widthMm / 2, widthMm / 4, widthMm * 0.75];
    let moved = false;

    const move = (e: PointerEvent) => {
      if (!moved) {
        pushHistory(boxesRef.current);
        moved = true;
      }
      let dxMm = (e.clientX - startX) / pxPerMm;
      const dyMm = (e.clientY - startY) / pxPerMm;
      let guideX: number | null = null;
      const anchorCenter = anchorOrigin.xMm + dxMm + box.widthMm / 2;
      for (const axis of axesX) {
        if (Math.abs(anchorCenter - axis) <= SNAP_MM) {
          dxMm = axis - box.widthMm / 2 - anchorOrigin.xMm;
          guideX = axis;
          break;
        }
      }
      setGuides({ x: guideX, y: null });
      onChangeBoxes(
        boxesRef.current.map((b) => {
          const orig = origins.get(b.id);
          if (!orig) return b;
          return {
            ...b,
            xMm: round2(orig.xMm + dxMm),
            yMm: round2(orig.yMm + dyMm),
          };
        })
      );
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGuides({ x: null, y: null });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function startResize(
    box: PublisherTextBox,
    side: "left" | "right",
    event: ReactPointerEvent<HTMLElement>
  ) {
    const startX = event.clientX;
    const origX = box.xMm;
    const origW = box.widthMm;
    const pxPerMm = MM_TO_PX * scale;
    let moved = false;

    const move = (e: PointerEvent) => {
      if (!moved) {
        pushHistory(boxesRef.current);
        moved = true;
      }
      const dxMm = (e.clientX - startX) / pxPerMm;
      if (side === "right") {
        const nextW = clamp(round2(origW + dxMm), 6, 440);
        onChangeBoxes(
          boxesRef.current.map((b) =>
            b.id === box.id ? { ...b, widthMm: nextW } : b
          )
        );
      } else {
        const maxDx = origW - 6;
        const appliedDx = Math.min(dxMm, maxDx);
        const nextX = round2(origX + appliedDx);
        const nextW = clamp(round2(origW - appliedDx), 6, 440);
        onChangeBoxes(
          boxesRef.current.map((b) =>
            b.id === box.id ? { ...b, xMm: nextX, widthMm: nextW } : b
          )
        );
      }
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function startMarquee(event: ReactPointerEvent<HTMLDivElement>) {
    if (!editable || event.button !== 0 || !sheetRef.current) {
      setSelectedIds([]);
      return;
    }
    const rect = sheetRef.current.getBoundingClientRect();
    const pxPerMm = MM_TO_PX * scale;
    const startXmm = (event.clientX - rect.left) / pxPerMm - offsetXmm;
    const startYmm = (event.clientY - rect.top) / pxPerMm - offsetYmm;
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    const baseSelection = additive ? activeSelectedIds : [];
    let currentRect = { x1: startXmm, y1: startYmm, x2: startXmm, y2: startYmm };

    const move = (e: PointerEvent) => {
      const curXmm = (e.clientX - rect.left) / pxPerMm - offsetXmm;
      const curYmm = (e.clientY - rect.top) / pxPerMm - offsetYmm;
      currentRect = { x1: startXmm, y1: startYmm, x2: curXmm, y2: curYmm };
      setMarquee(currentRect);
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setMarquee(null);
      const left = Math.min(currentRect.x1, currentRect.x2);
      const right = Math.max(currentRect.x1, currentRect.x2);
      const top = Math.min(currentRect.y1, currentRect.y2);
      const bottom = Math.max(currentRect.y1, currentRect.y2);

      if (right - left < 1.5 && bottom - top < 1.5) {
        if (!additive) setSelectedIds([]);
        return;
      }

      const hitIds = boxesRef.current
        .filter((b) => {
          const bRight = b.xMm + b.widthMm;
          const bBottom = b.yMm + estimateBoxHeightMm(b);
          return b.xMm <= right && bRight >= left && b.yMm <= bottom && bBottom >= top;
        })
        .map((b) => b.id);

      setSelectedIds(Array.from(new Set([...baseSelection, ...hitIds])));
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <div className="space-y-2">
      <link rel="stylesheet" href={PUBLISHER_GOOGLE_FONTS_URL} precedence="default" />

      {/* Barra flotante Publisher (fuera del papel) */}
      <div className="sticky top-0 z-30 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-300 bg-white/95 p-2 shadow-sm backdrop-blur">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5">
          {(["fit", 0.75, 1, 1.25, 1.5] as const).map((z) => (
            <button
              key={String(z)}
              type="button"
              onClick={() => setZoom(z)}
              className={`rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer ${zoom === z
                  ? "bg-slate-900 text-white"
                  : "text-slate-600 hover:text-slate-900"
                }`}
            >
              {z === "fit" ? "Ajustar" : `${Math.round(z * 100)}%`}
            </button>
          ))}
        </div>

        {editable && (
          <>
            <button
              type="button"
              className={toolBtn}
              disabled={past.length === 0}
              onClick={undo}
              title="Deshacer (Ctrl + Z)"
              aria-label="Deshacer"
            >
              <Undo2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className={toolBtn}
              disabled={future.length === 0}
              onClick={redo}
              title="Rehacer (Ctrl + Y)"
              aria-label="Rehacer"
            >
              <Redo2 className="h-3.5 w-3.5" />
            </button>
            <button type="button" className={toolBtn} onClick={addBox}>
              <Type className="h-3.5 w-3.5" />
              <span>+ Cuadro de texto</span>
            </button>
          </>
        )}

        {/* Acciones de bloque múltiple: Unir / Alinear / Distribuir */}
        {editable && multiCount >= 2 && (
          <>
            <span className="mx-0.5 h-5 w-px bg-slate-300" />
            <span className="rounded-full bg-blue-100 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-800">
              {multiCount} seleccionadas
            </span>
            <button
              type="button"
              className={`${toolBtn} border-blue-600 bg-blue-600 text-white hover:bg-blue-700`}
              onClick={() => mergeSelected("\n")}
              title="Une las cajas seleccionadas en un solo cuadro de texto multilínea"
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Unir en bloque</span>
            </button>
            <button
              type="button"
              className={`${toolBtn} border-blue-300 text-blue-800 hover:bg-blue-50`}
              onClick={() => mergeSelected(" ")}
              title="Junta el texto de las cajas seleccionadas en una sola línea continua"
            >
              <span>Unir en 1 línea</span>
            </button>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                className={toolBtn}
                onClick={() => alignSelected("left")}
                title="Alinear cajas a la izquierda"
              >
                <AlignLeft className="h-3 w-3" />
              </button>
              <button
                type="button"
                className={toolBtn}
                onClick={() => alignSelected("center")}
                title="Centrar cajas entre sí"
              >
                <AlignCenter className="h-3 w-3" />
              </button>
              <button
                type="button"
                className={toolBtn}
                onClick={() => alignSelected("right")}
                title="Alinear cajas a la derecha"
              >
                <AlignRight className="h-3 w-3" />
              </button>
              <button
                type="button"
                className={toolBtn}
                onClick={() => alignSelected("top")}
                title="Alinear en la misma fila superior"
              >
                <ArrowUpToLine className="h-3 w-3" />
              </button>
              {multiCount >= 3 && (
                <button
                  type="button"
                  className={toolBtn}
                  onClick={() => alignSelected("distributeY")}
                  title="Repartir con el mismo espacio vertical"
                >
                  <span>Distribuir</span>
                </button>
              )}
            </div>
          </>
        )}

        {/* Controles tipográficos y de caja */}
        {editable && primarySelected && (
          <>
            <span className="mx-0.5 h-5 w-px bg-slate-300" />
            <select
              aria-label="Tipografía"
              className="h-7 max-w-[175px] rounded-md border border-slate-300 bg-white px-1.5 text-[11px]"
              value={
                PUBLISHER_FONT_OPTIONS.some(
                  (o) => o.value === primarySelected.fontFamily
                )
                  ? primarySelected.fontFamily
                  : "__custom"
              }
              onChange={(e) => {
                if (e.target.value !== "__custom") {
                  patchSelected({ fontFamily: e.target.value });
                }
              }}
            >
              {!PUBLISHER_FONT_OPTIONS.some(
                (o) => o.value === primarySelected.fontFamily
              ) && (
                  <option value="__custom">
                    {primarySelected.fontFamily.split(",")[0].replace(/'/g, "")}
                  </option>
                )}
              {PUBLISHER_FONT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>

            <button
              type="button"
              className={toolBtn}
              aria-label="Reducir tamaño"
              onClick={() =>
                patchSelected((b) => ({
                  fontSizePt: Math.max(3, round2(b.fontSizePt - 0.5)),
                }))
              }
            >
              <Minus className="h-3 w-3" />
            </button>
            <input
              aria-label="Tamaño en puntos"
              type="number"
              min={3}
              max={96}
              step={0.5}
              value={primarySelected.fontSizePt}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 3 && v <= 96) {
                  patchSelected({ fontSizePt: v });
                }
              }}
              className="h-7 w-13 rounded-md border border-slate-300 px-1 text-center text-[11px]"
            />
            <span className="text-[10px] text-slate-500">pt</span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Aumentar tamaño"
              onClick={() =>
                patchSelected((b) => ({
                  fontSizePt: Math.min(96, round2(b.fontSizePt + 0.5)),
                }))
              }
            >
              <Plus className="h-3 w-3" />
            </button>

            <button
              type="button"
              aria-label="Negrita"
              className={`${toolBtn} ${Number(primarySelected.fontWeight) >= 600 ||
                  primarySelected.fontWeight === "bold"
                  ? toolBtnActive
                  : ""
                }`}
              onClick={() => {
                const isBold =
                  Number(primarySelected.fontWeight) >= 600 ||
                  primarySelected.fontWeight === "bold";
                patchSelected({ fontWeight: isBold ? "400" : "700" });
              }}
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Cursiva"
              className={`${toolBtn} ${primarySelected.fontStyle === "italic" ? toolBtnActive : ""
                }`}
              onClick={() =>
                patchSelected({
                  fontStyle:
                    primarySelected.fontStyle === "italic" ? "normal" : "italic",
                })
              }
            >
              <Italic className="h-3.5 w-3.5" />
            </button>

            <span className="ml-0.5 text-[10px] font-semibold text-slate-500">
              Interl.
            </span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Menos interlineado"
              onClick={() =>
                patchSelected((b) => ({
                  lineHeight: Math.max(0.7, round2(b.lineHeight - 0.05)),
                }))
              }
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-8 text-center font-mono text-[10px]">
              {primarySelected.lineHeight.toFixed(2)}
            </span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Más interlineado"
              onClick={() =>
                patchSelected((b) => ({
                  lineHeight: Math.min(3.5, round2(b.lineHeight + 0.05)),
                }))
              }
            >
              <Plus className="h-3 w-3" />
            </button>

            <span className="ml-0.5 text-[10px] font-semibold text-slate-500">
              Tracking
            </span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Menos espaciado"
              onClick={() =>
                patchSelected((b) => ({
                  letterSpacingEm: Math.max(
                    -0.25,
                    Math.round((b.letterSpacingEm - 0.02) * 1000) / 1000
                  ),
                }))
              }
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-9 text-center font-mono text-[10px]">
              {primarySelected.letterSpacingEm.toFixed(2)}
            </span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Más espaciado"
              onClick={() =>
                patchSelected((b) => ({
                  letterSpacingEm: Math.min(
                    1.5,
                    Math.round((b.letterSpacingEm + 0.02) * 1000) / 1000
                  ),
                }))
              }
            >
              <Plus className="h-3 w-3" />
            </button>

            <div className="flex items-center gap-0.5">
              {(
                [
                  ["left", AlignLeft, "Izq"],
                  ["center", AlignCenter, "Centro"],
                  ["right", AlignRight, "Der"],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  key={value}
                  type="button"
                  title={`Alinear texto ${label}`}
                  aria-label={`Alinear ${label}`}
                  className={`${toolBtn} ${primarySelected.align === value ? toolBtnActive : ""
                    }`}
                  onClick={() => patchSelected({ align: value })}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>

            <div className="flex items-center gap-0.5">
              <button
                type="button"
                className={toolBtn}
                title="Convertir a MAYÚSCULAS"
                onClick={() =>
                  patchSelected((b) => ({ text: b.text.toUpperCase() }))
                }
              >
                AA
              </button>
              <button
                type="button"
                className={toolBtn}
                title="Convertir a Tipo Título"
                onClick={() =>
                  patchSelected((b) => ({ text: toTitleCase(b.text) }))
                }
              >
                Aa
              </button>
            </div>

            <div className="flex items-center gap-1">
              <input
                type="color"
                aria-label="Color"
                value={
                  /^#[0-9a-fA-F]{6}$/.test(primarySelected.color)
                    ? primarySelected.color
                    : "#000000"
                }
                onChange={(e) => patchSelected({ color: e.target.value })}
                className="h-7 w-7 cursor-pointer rounded-md border border-slate-300 bg-white p-0.5"
              />
              {documentColors.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  title={`Aplicar color ${hex}`}
                  onClick={() => patchSelected({ color: hex })}
                  style={{ backgroundColor: hex }}
                  className={`h-4 w-4 rounded-full border cursor-pointer ${primarySelected.color.toLowerCase() === hex
                      ? "ring-2 ring-blue-600 ring-offset-1 border-white"
                      : "border-slate-300"
                    }`}
                />
              ))}
            </div>

            {multiCount === 1 && primarySelected.text.includes("\n") && (
              <button
                type="button"
                className={toolBtn}
                onClick={splitSelected}
                title="Separar cada salto de línea en su propia caja"
              >
                <Scissors className="h-3.5 w-3.5" />
                <span>Separar líneas</span>
              </button>
            )}

            <button
              type="button"
              className={toolBtn}
              onClick={duplicateSelected}
              title="Duplicar selección (Ctrl + D)"
            >
              <CopyPlus className="h-3.5 w-3.5" />
              <span>Duplicar</span>
            </button>
            <button
              type="button"
              className={`${toolBtn} border-rose-300 text-rose-700 hover:bg-rose-50`}
              onClick={deleteSelected}
              title="Eliminar selección (Supr)"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Eliminar</span>
            </button>

            {multiCount === 1 && (
              <div className="flex items-center gap-1 font-mono text-[10px] text-slate-600">
                <span>X</span>
                <input
                  type="number"
                  step={0.5}
                  value={primarySelected.xMm}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) patchSelected({ xMm: round2(v) });
                  }}
                  className="h-6 w-12 rounded border border-slate-300 px-1 text-center text-[10px]"
                />
                <span>Y</span>
                <input
                  type="number"
                  step={0.5}
                  value={primarySelected.yMm}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) patchSelected({ yMm: round2(v) });
                  }}
                  className="h-6 w-12 rounded border border-slate-300 px-1 text-center text-[10px]"
                />
                <span>Ancho</span>
                <input
                  type="number"
                  min={5}
                  max={440}
                  step={1}
                  value={primarySelected.widthMm}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v) && v >= 5 && v <= 440) {
                      patchSelected({ widthMm: round2(v) });
                    }
                  }}
                  className="h-6 w-12 rounded border border-slate-300 px-1 text-center text-[10px]"
                />
                <span>mm</span>
              </div>
            )}
          </>
        )}

        {!editable && (
          <span className="text-[11px] font-medium text-amber-700">
            🔒 Plantilla maestra protegida: haz clic en cualquier texto para clonar y editar.
          </span>
        )}
      </div>

      {/* Mesa de montaje gris */}
      <div
        ref={workspaceRef}
        className="max-w-full overflow-auto rounded-2xl border border-slate-300 bg-slate-200/90 p-5 select-none"
        onPointerDown={() => setSelectedIds([])}
      >
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[11px] text-slate-600">
          <span>
            Réplica exacta 1:1 · {widthMm} × {heightMm} mm · {boxes.length} cajas
            {editable &&
              " · Tip: arrastra en blanco o usa Shift+Clic para seleccionar varias líneas y unirlas"}
          </span>
          <span>{Math.round(scale * 100)}%</span>
        </div>
        <div
          className="relative mx-auto"
          style={{ width: sheetWidthPx * scale, height: sheetHeightPx * scale }}
        >
          <div
            ref={sheetRef}
            onPointerDown={(e) => {
              e.stopPropagation();
              startMarquee(e);
            }}
            className="absolute left-0 top-0 overflow-hidden bg-white shadow-xl ring-1 ring-black/5"
            style={{
              width: `${widthMm}mm`,
              height: `${heightMm}mm`,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
            }}
          >
            {doc.backgroundDataUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={doc.backgroundDataUrl}
                alt=""
                draggable={false}
                className="pointer-events-none absolute left-0 top-0 select-none"
                style={{
                  width: `${widthMm}mm`,
                  height: `${heightMm}mm`,
                  transform: `translate(${offsetXmm}mm, ${offsetYmm}mm)`,
                }}
              />
            )}

            {boxes.map((box) => {
              const isSelected = activeSelectedIds.includes(box.id);
              return (
                <ExactTextBoxView
                  key={box.id}
                  box={box}
                  offsetXmm={offsetXmm}
                  offsetYmm={offsetYmm}
                  selected={isSelected}
                  multiCount={isSelected ? multiCount : 0}
                  editable={editable}
                  onSelect={(additive) => {
                    if (additive) {
                      setSelectedIds((prev) =>
                        prev.includes(box.id)
                          ? prev.filter((id) => id !== box.id)
                          : [...prev, box.id]
                      );
                    } else {
                      setSelectedIds([box.id]);
                    }
                  }}
                  onLockedInteract={onLockedInteract}
                  onTextFocus={() => {
                    textFocusSnapRef.current = box.text;
                  }}
                  onText={(text) => {
                    if (text === box.text) return;
                    const shouldRecord = textFocusSnapRef.current !== null;
                    if (shouldRecord) {
                      pushHistory(boxesRef.current);
                      textFocusSnapRef.current = null;
                    }
                    onChangeBoxes(
                      boxesRef.current.map((b) =>
                        b.id === box.id ? { ...b, text } : b
                      )
                    );
                  }}
                  onNudge={(dx, dy) => {
                    const targetIds = activeSelectedIds.includes(box.id)
                      ? activeSelectedIds
                      : [box.id];
                    const idSet = new Set(targetIds);
                    commitBoxes(
                      boxesRef.current.map((b) =>
                        idSet.has(b.id)
                          ? {
                            ...b,
                            xMm: round2(b.xMm + dx),
                            yMm: round2(b.yMm + dy),
                          }
                          : b
                      )
                    );
                  }}
                  onDragStart={(e) => startDrag(box, e)}
                  onResizeStart={(side, e) => startResize(box, side, e)}
                />
              );
            })}

            {/* Marco visual de selección múltiple (arrastrando en blanco) */}
            {marquee && (
              <div
                className="pointer-events-none absolute z-40 border border-blue-600 bg-blue-500/15"
                style={{
                  left: `${Math.min(marquee.x1, marquee.x2) + offsetXmm}mm`,
                  top: `${Math.min(marquee.y1, marquee.y2) + offsetYmm}mm`,
                  width: `${Math.abs(marquee.x2 - marquee.x1)}mm`,
                  height: `${Math.abs(marquee.y2 - marquee.y1)}mm`,
                }}
              />
            )}

            {guides.x !== null && (
              <div
                className="pointer-events-none absolute top-0 z-40 h-full w-px bg-cyan-500"
                style={{ left: `${guides.x + offsetXmm}mm` }}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}