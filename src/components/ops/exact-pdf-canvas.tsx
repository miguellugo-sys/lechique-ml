"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  CopyPlus,
  Italic,
  Minus,
  Move,
  Plus,
  Trash2,
  Type,
} from "lucide-react";
import {
  PUBLISHER_FONT_OPTIONS,
  PUBLISHER_GOOGLE_FONTS_URL,
  type PublisherDocument,
  type PublisherTextBox,
} from "@/lib/menuPublisher";

const MM_TO_PX = 96 / 25.4;
const SNAP_MM = 0.8;
const NUDGE_MM = 0.5;

type ZoomMode = "fit" | 0.75 | 1 | 1.25;

const toolBtn =
  "inline-flex h-7 min-w-7 items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-40 cursor-pointer transition-colors";
const toolBtnActive = "bg-slate-900 text-white border-slate-900 hover:bg-slate-800";

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

interface ExactTextBoxViewProps {
  box: PublisherTextBox;
  offsetXmm: number;
  offsetYmm: number;
  selected: boolean;
  editable: boolean;
  onSelect: () => void;
  onLockedInteract: () => void;
  onText: (text: string) => void;
  onNudge: (dxMm: number, dyMm: number) => void;
  onDragStart: (event: ReactPointerEvent<HTMLElement>) => void;
}

function ExactTextBoxView({
  box,
  offsetXmm,
  offsetYmm,
  selected,
  editable,
  onSelect,
  onLockedInteract,
  onText,
  onNudge,
  onDragStart,
}: ExactTextBoxViewProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  // Contenido no controlado mientras tiene foco: evita saltos del cursor al escribir o pulsar Enter.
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
      className={`group ${
        selected
          ? "outline outline-[1.5px] outline-blue-600 z-20"
          : "hover:outline hover:outline-1 hover:outline-sky-500/80 z-10"
      }`}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (!editable) {
          e.preventDefault();
          onLockedInteract();
          return;
        }
        onSelect();
      }}
    >
      {selected && editable && (
        <button
          type="button"
          aria-label="Arrastrar caja"
          title="Arrastra para mover (Alt + flechas: 0.5 mm)"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onDragStart(e);
          }}
          className="absolute -top-[18px] left-1/2 z-30 inline-flex h-[15px] -translate-x-1/2 cursor-move items-center gap-0.5 rounded-full bg-blue-600 px-1.5 font-sans text-[9px] font-bold leading-none text-white shadow"
          style={{ letterSpacing: 0, fontStyle: "normal", fontWeight: 700 }}
        >
          <Move className="h-2.5 w-2.5" />
          <span>Mover</span>
        </button>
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
        onInput={(e) => onText((e.currentTarget as HTMLDivElement).innerText.replace(/\n$/, ""))}
        onBlur={(e) => onText(e.currentTarget.innerText.replace(/\n$/, ""))}
        onKeyDown={(e) => {
          if (!e.altKey) return;
          const map: Record<string, [number, number]> = {
            ArrowLeft: [-NUDGE_MM, 0],
            ArrowRight: [NUDGE_MM, 0],
            ArrowUp: [0, -NUDGE_MM],
            ArrowDown: [0, NUDGE_MM],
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

/**
 * Lienzo Réplica Exacta 1:1 estilo Acrobat «Editar PDF» / Publisher.
 * Fondo vectorial original sin texto + cajas de texto editables en su posición milimétrica exacta.
 * Ningún botón ni marcador invasivo dentro del papel: toda la edición vive en la barra superior.
 */
export function ExactPdfPublisherCanvas({
  doc,
  editable,
  onChangeBoxes,
  onLockedInteract,
}: ExactPdfPublisherCanvasProps) {
  const boxes = doc.textBoxes ?? [];
  const { widthMm, heightMm, offsetXmm, offsetYmm } = doc.paper;
  const [zoom, setZoom] = useState<ZoomMode>("fit");
  const [fitScale, setFitScale] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const boxesRef = useRef(boxes);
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

  const selected = boxes.find((b) => b.id === selectedId) ?? null;

  const patchBox = useCallback(
    (id: string, patch: Partial<PublisherTextBox>) => {
      onChangeBoxes(boxesRef.current.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    },
    [onChangeBoxes]
  );

  function addBox() {
    const box: PublisherTextBox = {
      id: `xb-new-${crypto.randomUUID()}`,
      xMm: round2(widthMm / 2 - 30),
      yMm: round2(heightMm / 2 - 4),
      widthMm: 60,
      text: "Nuevo texto",
      fontSizePt: selected?.fontSizePt ?? 11,
      fontFamily: selected?.fontFamily ?? PUBLISHER_FONT_OPTIONS[0].value,
      fontWeight: selected?.fontWeight ?? "400",
      fontStyle: selected?.fontStyle ?? "normal",
      letterSpacingEm: 0,
      color: selected?.color ?? "#000000",
      align: "center",
      lineHeight: 1.2,
    };
    onChangeBoxes([...boxesRef.current, box]);
    setSelectedId(box.id);
  }

  function duplicateSelected() {
    if (!selected) return;
    const copy: PublisherTextBox = {
      ...selected,
      id: `xb-dup-${crypto.randomUUID()}`,
      xMm: round2(selected.xMm + 3),
      yMm: round2(selected.yMm + 3),
    };
    onChangeBoxes([...boxesRef.current, copy]);
    setSelectedId(copy.id);
  }

  function deleteSelected() {
    if (!selected) return;
    onChangeBoxes(boxesRef.current.filter((b) => b.id !== selected.id));
    setSelectedId(null);
  }

  function startDrag(box: PublisherTextBox, event: ReactPointerEvent<HTMLElement>) {
    const startX = event.clientX;
    const startY = event.clientY;
    const origX = box.xMm;
    const origY = box.yMm;
    const pxPerMm = MM_TO_PX * scale;
    const axesX = [widthMm / 2, widthMm / 4, widthMm * 0.75];

    const move = (e: PointerEvent) => {
      let nextX = origX + (e.clientX - startX) / pxPerMm;
      const nextY = origY + (e.clientY - startY) / pxPerMm;
      let guideX: number | null = null;
      const centerX = nextX + box.widthMm / 2;
      for (const axis of axesX) {
        if (Math.abs(centerX - axis) <= SNAP_MM) {
          nextX = axis - box.widthMm / 2;
          guideX = axis;
          break;
        }
      }
      setGuides({ x: guideX, y: null });
      patchBox(box.id, { xMm: round2(nextX), yMm: round2(nextY) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGuides({ x: null, y: null });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  return (
    <div className="space-y-2">
      {/* Fuentes editoriales (React 19 las eleva al <head>) */}
      <link rel="stylesheet" href={PUBLISHER_GOOGLE_FONTS_URL} precedence="default" />

      {/* Barra flotante Publisher (fuera del papel) */}
      <div className="sticky top-0 z-30 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-300 bg-white/95 p-2 shadow-sm backdrop-blur">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5">
          {(["fit", 0.75, 1, 1.25] as const).map((z) => (
            <button
              key={String(z)}
              type="button"
              onClick={() => setZoom(z)}
              className={`rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer ${
                zoom === z ? "bg-slate-900 text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {z === "fit" ? "Ajustar a pantalla" : `${Math.round(z * 100)}%`}
            </button>
          ))}
        </div>

        {editable && (
          <button type="button" className={toolBtn} onClick={addBox}>
            <Type className="h-3.5 w-3.5" />
            <span>+ Nuevo cuadro de texto</span>
          </button>
        )}

        {editable && selected && (
          <>
            <span className="mx-1 h-5 w-px bg-slate-300" />
            <select
              aria-label="Tipografía"
              className="h-7 max-w-[190px] rounded-md border border-slate-300 bg-white px-1.5 text-[11px]"
              value={
                PUBLISHER_FONT_OPTIONS.some((o) => o.value === selected.fontFamily)
                  ? selected.fontFamily
                  : "__custom"
              }
              onChange={(e) => {
                if (e.target.value !== "__custom") patchBox(selected.id, { fontFamily: e.target.value });
              }}
            >
              {!PUBLISHER_FONT_OPTIONS.some((o) => o.value === selected.fontFamily) && (
                <option value="__custom">{selected.fontFamily.split(",")[0].replace(/'/g, "")}</option>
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
              onClick={() => patchBox(selected.id, { fontSizePt: Math.max(3, round2(selected.fontSizePt - 0.5)) })}
            >
              <Minus className="h-3 w-3" />
            </button>
            <input
              aria-label="Tamaño en puntos"
              type="number"
              min={3}
              max={96}
              step={0.5}
              value={selected.fontSizePt}
              onChange={(e) => {
                const v = Number(e.target.value);
                if (Number.isFinite(v) && v >= 3 && v <= 96) patchBox(selected.id, { fontSizePt: v });
              }}
              className="h-7 w-14 rounded-md border border-slate-300 px-1 text-center text-[11px]"
            />
            <span className="text-[10px] text-slate-500">pt</span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Aumentar tamaño"
              onClick={() => patchBox(selected.id, { fontSizePt: Math.min(96, round2(selected.fontSizePt + 0.5)) })}
            >
              <Plus className="h-3 w-3" />
            </button>

            <button
              type="button"
              aria-label="Negrita"
              className={`${toolBtn} ${Number(selected.fontWeight) >= 600 || selected.fontWeight === "bold" ? toolBtnActive : ""}`}
              onClick={() =>
                patchBox(selected.id, {
                  fontWeight: Number(selected.fontWeight) >= 600 || selected.fontWeight === "bold" ? "400" : "700",
                })
              }
            >
              <Bold className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Cursiva"
              className={`${toolBtn} ${selected.fontStyle === "italic" ? toolBtnActive : ""}`}
              onClick={() =>
                patchBox(selected.id, { fontStyle: selected.fontStyle === "italic" ? "normal" : "italic" })
              }
            >
              <Italic className="h-3.5 w-3.5" />
            </button>

            <span className="ml-1 text-[10px] font-semibold text-slate-500">Tracking</span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Menos espaciado"
              onClick={() =>
                patchBox(selected.id, {
                  letterSpacingEm: Math.max(-0.25, Math.round((selected.letterSpacingEm - 0.02) * 1000) / 1000),
                })
              }
            >
              <Minus className="h-3 w-3" />
            </button>
            <span className="w-10 text-center font-mono text-[10px]">{selected.letterSpacingEm.toFixed(2)}</span>
            <button
              type="button"
              className={toolBtn}
              aria-label="Más espaciado"
              onClick={() =>
                patchBox(selected.id, {
                  letterSpacingEm: Math.min(1.5, Math.round((selected.letterSpacingEm + 0.02) * 1000) / 1000),
                })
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
                  title={label}
                  aria-label={`Alinear ${label}`}
                  className={`${toolBtn} ${selected.align === value ? toolBtnActive : ""}`}
                  onClick={() => patchBox(selected.id, { align: value })}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              ))}
            </div>

            <input
              type="color"
              aria-label="Color"
              value={/^#[0-9a-fA-F]{6}$/.test(selected.color) ? selected.color : "#000000"}
              onChange={(e) => patchBox(selected.id, { color: e.target.value })}
              className="h-7 w-8 cursor-pointer rounded-md border border-slate-300 bg-white p-0.5"
            />

            <button type="button" className={toolBtn} onClick={duplicateSelected}>
              <CopyPlus className="h-3.5 w-3.5" />
              <span>Duplicar caja</span>
            </button>
            <button
              type="button"
              className={`${toolBtn} border-rose-300 text-rose-700 hover:bg-rose-50`}
              onClick={deleteSelected}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Eliminar caja</span>
            </button>
            <span className="font-mono text-[10px] text-slate-500">
              X {selected.xMm.toFixed(1)} · Y {selected.yMm.toFixed(1)} mm
            </span>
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
        className="max-w-full overflow-auto rounded-2xl border border-slate-300 bg-slate-200/90 p-5"
        onPointerDown={() => setSelectedId(null)}
      >
        <div className="mb-2 flex items-center justify-between px-1 font-mono text-[11px] text-slate-600">
          <span>
            Réplica exacta 1:1 · {widthMm} × {heightMm} mm · {boxes.length} cajas de texto
          </span>
          <span>{Math.round(scale * 100)}%</span>
        </div>
        <div
          className="relative mx-auto"
          style={{ width: sheetWidthPx * scale, height: sheetHeightPx * scale }}
        >
          <div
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

            {boxes.map((box) => (
              <ExactTextBoxView
                key={box.id}
                box={box}
                offsetXmm={offsetXmm}
                offsetYmm={offsetYmm}
                selected={box.id === selectedId}
                editable={editable}
                onSelect={() => setSelectedId(box.id)}
                onLockedInteract={onLockedInteract}
                onText={(text) => {
                  if (text !== box.text) patchBox(box.id, { text });
                }}
                onNudge={(dx, dy) =>
                  patchBox(box.id, { xMm: round2(box.xMm + dx), yMm: round2(box.yMm + dy) })
                }
                onDragStart={(e) => startDrag(box, e)}
              />
            ))}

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
