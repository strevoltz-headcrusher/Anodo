import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import {
  bounds,
  COLORS,
  constrain,
  copyShape,
  contrastText,
  drawDoc,
  fontSize,
  handles,
  moveShape,
  newId,
  normRect,
  pasteShape,
  resizeShape,
  shapeAt,
  textHeight,
  textPadding,
  textFont,
  textPad,
  fitFont,
  measurer,
  MIN_FONT,
  MAX_FONT,
  unit,
  FONT_FAMILY,
  type AnnotationDoc,
  type CopiedShape,
  type Handle,
  type Rect,
  type Shape,
  type Thickness,
  type Tool,
} from '../lib/annotate';

export type SaveTarget = 'diario' | 'nota' | 'mesmo';

interface Props {
  img: CanvasImageSource;
  initialDoc: AnnotationDoc;
  initialDescription: string;
  /** Imagem que já estava salva (reaberta da nota ou da Galeria). */
  existing: boolean;
  onSave: (doc: AnnotationDoc, description: string, target: SaveTarget) => Promise<void>;
  onCopy: (doc: AnnotationDoc) => Promise<void>;
  onDiscard: () => void;
  onClose: () => void;
}

const TOOLS: { id: Tool; label: string; key: string; icon: ReactNode }[] = [
  { id: 'selecionar', label: 'Selecionar e mover', key: 'V', icon: <path d="M5 3l14 8-6 2-2 6z" /> },
  { id: 'retangulo', label: 'Retângulo', key: 'R', icon: <rect x="4" y="6" width="16" height="12" rx="1" /> },
  { id: 'elipse', label: 'Círculo', key: 'C', icon: <ellipse cx="12" cy="12" rx="8" ry="6" /> },
  { id: 'linha', label: 'Linha', key: 'L', icon: <path d="M5 19 19 5" /> },
  { id: 'seta', label: 'Seta', key: 'A', icon: <path d="M5 19 19 5M10 5h9v9" /> },
  { id: 'caneta', label: 'Caneta', key: 'P', icon: <path d="M4 20c4-1 6-6 9-9l3 3c-3 3-8 5-9 9zM14 8l2-2 3 3-2 2" /> },
  { id: 'marcatexto', label: 'Marca-texto', key: 'M', icon: <path d="M4 20h7M9 16l-2-2 9-9 4 4-9 9z" /> },
  { id: 'texto', label: 'Texto (balão)', key: 'T', icon: <path d="M5 6h14M12 6v13M9 19h6" /> },
  { id: 'passo', label: 'Números de passo', key: 'N', icon: <><circle cx="12" cy="12" r="8" /><path d="M11 9l2-1v8" /></> },
  { id: 'desfocar', label: 'Desfocar (esconder dados)', key: 'B', icon: <><rect x="4" y="6" width="16" height="12" /><path d="M8 10h2v2H8zM12 12h2v2h-2zM14 8h2v2h-2z" /></> },
  { id: 'recortar', label: 'Recortar', key: 'X', icon: <path d="M7 3v14h14M3 7h14v14" /> },
];

const SIZES: { id: Thickness; label: string }[] = [
  { id: 1, label: 'Fino' },
  { id: 2, label: 'Médio' },
  { id: 3, label: 'Grosso' },
];

type Drag =
  | { kind: 'draw'; shape: Shape; x0: number; y0: number }
  | { kind: 'move'; start: Shape; x0: number; y0: number; moved: boolean }
  | { kind: 'resize'; start: Shape; handle: Handle }
  | { kind: 'crop'; x0: number; y0: number; mode: 'new' | Handle | 'move'; start: Rect };

/** Último elemento copiado. Fica fora do editor para poder ser colado em outra captura. */
let copied: { item: CopiedShape; pasted: number } | null = null;

const clone = (d: AnnotationDoc): AnnotationDoc => structuredClone(d);

export function Annotator({ img, initialDoc, initialDescription, existing, onSave, onCopy, onDiscard, onClose }: Props) {
  const [doc, setDoc] = useState<AnnotationDoc>(() => clone(initialDoc));
  const [past, setPast] = useState<AnnotationDoc[]>([]);
  const [future, setFuture] = useState<AnnotationDoc[]>([]);
  const [tool, setTool] = useState<Tool>('seta');
  const [color, setColor] = useState(COLORS[0].hex);
  const [highlight, setHighlight] = useState(COLORS[1].hex);
  const [size, setSize] = useState<Thickness>(2);
  const [fill, setFill] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [description, setDescription] = useState(initialDescription);
  const [cropRect, setCropRect] = useState<Rect | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const live = useRef<AnnotationDoc>(doc); // documento durante o arrasto (sem passar pelo React)
  const view = useRef({ s: 1, ox: 0, oy: 0, vx: 0, vy: 0, dpr: 1 });
  const [box, setBox] = useState({ w: 800, h: 600 });

  const u = unit(doc);
  const dirty = past.length > 0 || description !== initialDescription;
  const sel = doc.shapes.find((s) => s.id === selected) ?? null;

  // ----- Histórico de desfazer -----
  const commit = useCallback(
    (next: AnnotationDoc) => {
      setPast((p) => [...p.slice(-199), clone(doc)]);
      setFuture([]);
      setDoc(next);
      live.current = next;
    },
    [doc],
  );
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [clone(doc), ...f]);
    const prev = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setDoc(prev);
    live.current = prev;
    setSelected(null);
    setEditingText(null);
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, clone(doc)]);
    const next = future[0];
    setFuture((f) => f.slice(1));
    setDoc(next);
    live.current = next;
    setSelected(null);
  };

  useEffect(() => {
    live.current = doc;
  }, [doc]);

  // ----- Tamanho da área de desenho -----
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const visibleArea = (d: AnnotationDoc): Rect => (tool === 'recortar' || !d.crop ? { x: 0, y: 0, w: d.width, h: d.height } : d.crop);

  // ----- Desenho -----
  const draw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const d = live.current;
    const dpr = window.devicePixelRatio || 1;
    const area = visibleArea(d);
    const margin = 24;
    const s = Math.min((box.w - margin * 2) / area.w, (box.h - margin * 2) / area.h, 4);
    const cw = area.w * s;
    const ch = area.h * s;
    const ox = (box.w - cw) / 2;
    const oy = (box.h - ch) / 2;
    view.current = { s, ox, oy, vx: area.x, vy: area.y, dpr };
    if (c.width !== Math.round(box.w * dpr) || c.height !== Math.round(box.h * dpr)) {
      c.width = Math.round(box.w * dpr);
      c.height = Math.round(box.h * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.save();
    ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (ox - area.x * s), dpr * (oy - area.y * s));
    ctx.beginPath();
    ctx.rect(area.x, area.y, area.w, area.h);
    ctx.clip();
    drawDoc(ctx, d, img, { hideTextOf: editingText });
    ctx.restore();

    // Por cima: seleção, alças e recorte (em pixels de tela).
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const toScreen = (x: number, y: number): [number, number] => [ox + (x - area.x) * s, oy + (y - area.y) * s];
    const selShape = d.shapes.find((x) => x.id === selected);
    if (selShape && tool !== 'recortar' && !editingText) {
      const b = normRect(bounds(selShape, unit(d)));
      const [x1, y1] = toScreen(b.x, b.y);
      ctx.strokeStyle = '#2456C9';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(x1 - 4, y1 - 4, b.w * s + 8, b.h * s + 8);
      ctx.setLineDash([]);
      if (tool === 'selecionar') {
        for (const h of handles(selShape, unit(d))) {
          const [hx, hy] = toScreen(h.x, h.y);
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = '#2456C9';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.rect(hx - 5, hy - 5, 10, 10);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    if (tool === 'recortar') {
      const r = cropRect ?? d.crop ?? { x: 0, y: 0, w: d.width, h: d.height };
      const [x1, y1] = toScreen(r.x, r.y);
      const w = r.w * s;
      const h = r.h * s;
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.beginPath();
      ctx.rect(ox, oy, cw, ch);
      ctx.rect(x1, y1, w, h);
      ctx.fill('evenodd');
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.strokeRect(x1, y1, w, h);
      for (const [hx, hy] of [
        [x1, y1],
        [x1 + w, y1],
        [x1, y1 + h],
        [x1 + w, y1 + h],
      ]) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(hx - 6, hy - 6, 12, 12);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [box, img, editingText, selected, tool, cropRect]);

  useEffect(() => {
    draw();
  }, [draw, doc]);

  // ----- Coordenadas -----
  const toImage = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvasRef.current!.getBoundingClientRect();
    const v = view.current;
    return [(e.clientX - r.left - v.ox) / v.s + v.vx, (e.clientY - r.top - v.oy) / v.s + v.vy];
  };
  const tol = () => 6 / view.current.s;

  const handleAt = (s: Shape, x: number, y: number): Handle | null => {
    const t = 8 / view.current.s;
    for (const h of handles(s, u)) if (Math.abs(h.x - x) <= t && Math.abs(h.y - y) <= t) return h.id;
    return null;
  };

  const colorFor = (t: Tool) => (t === 'marcatexto' ? highlight : color);

  // ----- Mouse -----
  const onPointerDown = (e: RPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || busy) return;
    if (editingText) {
      finishText();
      return;
    }
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const [x, y] = toImage(e);
    const d = live.current;

    if (tool === 'recortar') {
      const r = cropRect ?? d.crop ?? { x: 0, y: 0, w: d.width, h: d.height };
      const t = 10 / view.current.s;
      const corners: [Handle, number, number][] = [
        ['nw', r.x, r.y],
        ['ne', r.x + r.w, r.y],
        ['sw', r.x, r.y + r.h],
        ['se', r.x + r.w, r.y + r.h],
      ];
      const corner = corners.find(([, cx, cy]) => Math.abs(cx - x) <= t && Math.abs(cy - y) <= t);
      const insideCrop = x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h && (cropRect || d.crop);
      drag.current = { kind: 'crop', x0: x, y0: y, mode: corner ? corner[0] : insideCrop ? 'move' : 'new', start: r };
      return;
    }

    if (tool === 'selecionar') {
      if (sel) {
        const h = handleAt(sel, x, y);
        if (h) {
          drag.current = { kind: 'resize', start: sel, handle: h };
          return;
        }
      }
      const hit = shapeAt(d.shapes, x, y, tol(), u);
      setSelected(hit?.id ?? null);
      if (hit) drag.current = { kind: 'move', start: hit, x0: x, y0: y, moved: false };
      return;
    }

    const base = { id: newId(), color: colorFor(tool), size };
    let shape: Shape;
    switch (tool) {
      case 'retangulo':
      case 'elipse':
      case 'desfocar':
        shape = { ...base, kind: tool, x, y, w: 0, h: 0 };
        break;
      case 'linha':
      case 'seta':
        shape = { ...base, kind: tool, x1: x, y1: y, x2: x, y2: y };
        break;
      case 'caneta':
      case 'marcatexto':
        shape = { ...base, kind: tool, points: [[x, y]] };
        break;
      case 'passo':
        shape = { ...base, kind: 'passo', x, y };
        commit({ ...d, shapes: [...d.shapes, shape] });
        setSelected(shape.id);
        return;
      case 'texto': {
        const existingText = shapeAt(d.shapes, x, y, tol(), u);
        if (existingText?.kind === 'texto') {
          setSelected(existingText.id);
          setEditingText(existingText.id);
          return;
        }
        shape = { ...base, kind: 'texto', x, y, w: 0, h: 0, text: '', fill };
        break;
      }
      default:
        return;
    }
    live.current = { ...d, shapes: [...d.shapes, shape] };
    drag.current = { kind: 'draw', shape, x0: x, y0: y };
    draw();
  };

  const onPointerMove = (e: RPointerEvent<HTMLCanvasElement>) => {
    const g = drag.current;
    const [x, y] = toImage(e);
    const c = canvasRef.current!;
    if (!g) {
      // Cursor: alça, desenho ou cruz.
      if (tool === 'selecionar') {
        const h = sel ? handleAt(sel, x, y) : null;
        c.style.cursor = h ? (h === 'nw' || h === 'se' ? 'nwse-resize' : h === 'ne' || h === 'sw' ? 'nesw-resize' : 'move') : shapeAt(live.current.shapes, x, y, tol(), u) ? 'move' : 'default';
      } else c.style.cursor = tool === 'texto' ? 'text' : 'crosshair';
      return;
    }
    const d = live.current;
    const replace = (s: Shape) => {
      live.current = { ...d, shapes: d.shapes.map((o) => (o.id === s.id ? s : o)) };
    };
    if (g.kind === 'draw') {
      const s = g.shape;
      let [px, py] = [x, y];
      if (e.shiftKey && (s.kind === 'retangulo' || s.kind === 'elipse' || s.kind === 'linha' || s.kind === 'seta' || s.kind === 'desfocar')) [px, py] = constrain(s.kind, g.x0, g.y0, x, y);
      let next: Shape = s;
      if (s.kind === 'retangulo' || s.kind === 'elipse' || s.kind === 'desfocar' || s.kind === 'texto') next = { ...s, w: px - g.x0, h: py - g.y0 };
      else if (s.kind === 'linha' || s.kind === 'seta') next = { ...s, x2: px, y2: py };
      else if (s.kind === 'caneta' || s.kind === 'marcatexto') {
        const cur = live.current.shapes.find((o) => o.id === s.id) as typeof s;
        next = { ...s, points: [...cur.points, [x, y]] };
      }
      g.shape = next;
      replace(next);
    } else if (g.kind === 'move') {
      g.moved = true;
      replace(moveShape(g.start, x - g.x0, y - g.y0));
    } else if (g.kind === 'resize') {
      let next = resizeShape(g.start, g.handle, x, y, u);
      if (next.kind === 'texto') {
        // A letra acompanha o tamanho da caixa.
        const ctx = canvasRef.current!.getContext('2d')!;
        next = { ...next, font: fitFont(measurer(ctx), next, u) };
        next = { ...next, h: Math.max(next.h, textHeight(ctx, next, u)) };
      }
      replace(next);
    } else if (g.kind === 'crop') {
      const W = d.width;
      const H = d.height;
      const cx = Math.max(0, Math.min(W, x));
      const cy = Math.max(0, Math.min(H, y));
      let r: Rect;
      if (g.mode === 'new') {
        // Começou a arrastar fora da imagem: vale a partir da borda.
        const x0 = Math.max(0, Math.min(W, g.x0));
        const y0 = Math.max(0, Math.min(H, g.y0));
        r = normRect({ x: x0, y: y0, w: cx - x0, h: cy - y0 });
      }
      else if (g.mode === 'move') {
        const dx = Math.max(-g.start.x, Math.min(W - g.start.x - g.start.w, x - g.x0));
        const dy = Math.max(-g.start.y, Math.min(H - g.start.y - g.start.h, y - g.y0));
        r = { ...g.start, x: g.start.x + dx, y: g.start.y + dy };
      } else {
        const s0 = g.start;
        let [x1, y1, x2, y2] = [s0.x, s0.y, s0.x + s0.w, s0.y + s0.h];
        if (g.mode === 'nw' || g.mode === 'sw') x1 = cx;
        else x2 = cx;
        if (g.mode === 'nw' || g.mode === 'ne') y1 = cy;
        else y2 = cy;
        r = normRect({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
      }
      setCropRect(r);
      return;
    }
    draw();
  };

  const onPointerUp = () => {
    const g = drag.current;
    drag.current = null;
    if (!g) return;
    const d = live.current;
    if (g.kind === 'draw') {
      const s = d.shapes.find((o) => o.id === g.shape.id)!;
      const b = bounds(s, u);
      const tiny = Math.max(b.w, b.h) * view.current.s < 4;
      if (s.kind === 'texto') {
        // Clique sem arrastar: caixa no tamanho padrão.
        const fs = fontSize(s.size, u);
        const r = tiny ? { x: s.x, y: s.y, w: fs * 12, h: fs * 1.25 + textPadding(s.size, u) * 2 } : normRect(s);
        const t: Shape = { ...s, ...r, h: Math.max(r.h, fs * 1.25 + textPadding(s.size, u) * 2) };
        commit({ ...d, shapes: d.shapes.map((o) => (o.id === s.id ? t : o)) });
        setSelected(t.id);
        setEditingText(t.id);
        return;
      }
      if (tiny && s.kind !== 'caneta' && s.kind !== 'marcatexto') {
        live.current = doc;
        draw();
        return;
      }
      const fixed = s.kind === 'retangulo' || s.kind === 'elipse' || s.kind === 'desfocar' ? { ...s, ...normRect(s) } : s;
      commit({ ...d, shapes: d.shapes.map((o) => (o.id === s.id ? fixed : o)) });
      setSelected(s.id);
    } else if (g.kind === 'move') {
      if (g.moved) commit(d);
    } else if (g.kind === 'resize') {
      commit(d);
    }
  };

  const onDoubleClick = (e: RMouseEvent<HTMLCanvasElement>) => {
    const [x, y] = toImage(e);
    const hit = shapeAt(live.current.shapes, x, y, tol(), u);
    if (!hit) return;
    setSelected(hit.id);
    if (hit.kind === 'texto') setEditingText(hit.id);
    else setTool('selecionar');
  };

  // ----- Texto -----
  const textShape = doc.shapes.find((s) => s.id === editingText && s.kind === 'texto') as Extract<Shape, { kind: 'texto' }> | undefined;
  const textRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (editingText) textRef.current?.focus();
  }, [editingText]);

  const updateText = (text: string) => {
    if (!textShape) return;
    const ctx = canvasRef.current!.getContext('2d')!;
    const next = { ...textShape, text };
    const h = Math.max(next.h, textHeight(ctx, next, u));
    const d = { ...doc, shapes: doc.shapes.map((s) => (s.id === next.id ? { ...next, h } : s)) };
    setDoc(d); // sem entrar no desfazer a cada letra
    live.current = d;
  };

  // Como estava o documento ao começar a digitar (para o desfazer e para saber que mudou).
  const textStart = useRef<{ id: string; text: string; doc: AnnotationDoc } | null>(null);
  useLayoutEffect(() => {
    const s = live.current.shapes.find((o) => o.id === editingText);
    if (s?.kind === 'texto') textStart.current = { id: s.id, text: s.text, doc: clone(live.current) };
  }, [editingText]);

  const finishText = useCallback(() => {
    const id = editingText;
    const before = textStart.current;
    textStart.current = null;
    setEditingText(null);
    if (!id) return;
    const s = live.current.shapes.find((o) => o.id === id);
    if (s?.kind === 'texto' && !s.text.trim()) {
      const d = { ...live.current, shapes: live.current.shapes.filter((o) => o.id !== id) };
      setDoc(d);
      live.current = d;
      setSelected(null);
    }
    // Balão que já tinha texto: a mudança entra no desfazer (no balão novo, desfazer volta para antes de criar a caixa).
    if (before?.id === id && before.text && (s?.kind !== 'texto' || s.text !== before.text)) {
      setPast((p) => [...p.slice(-199), before.doc]);
      setFuture([]);
    }
  }, [editingText]);

  // ----- Mudar cor/espessura do selecionado -----
  const applyToSelected = (patch: Partial<Shape>) => {
    if (!sel) return;
    commit({ ...doc, shapes: doc.shapes.map((s) => (s.id === sel.id ? ({ ...s, ...patch } as Shape) : s)) });
  };
  const pickColor = (hex: string) => {
    if (tool === 'marcatexto' || sel?.kind === 'marcatexto') setHighlight(hex);
    else setColor(hex);
    applyToSelected({ color: hex });
  };
  const pickSize = (s: Thickness) => {
    setSize(s);
    if (sel) {
      if (sel.kind === 'texto') {
        const ctx = canvasRef.current!.getContext('2d')!;
        const next = { ...sel, size: s, font: undefined };
        applyToSelected({ size: s, font: undefined, h: Math.max(sel.h, textHeight(ctx, next, u)) } as Partial<Shape>);
      } else applyToSelected({ size: s });
    }
  };
  /** A− / A+: muda só a letra do balão; a caixa cresce ou encolhe na altura para caber. */
  const textTarget = textShape ?? (sel?.kind === 'texto' ? sel : undefined);
  const stepFont = (dir: 1 | -1) => {
    const t = textTarget;
    if (!t) return;
    const ctx = canvasRef.current!.getContext('2d')!;
    const cur = textFont(t, u);
    const font = Math.min(MAX_FONT * u, Math.max(MIN_FONT * u, Math.round(cur * (dir > 0 ? 1.15 : 1 / 1.15) * 10) / 10));
    const next = { ...t, font };
    const need = textHeight(ctx, next, u);
    const h = dir > 0 ? Math.max(t.h, need) : need;
    const d = { ...live.current, shapes: live.current.shapes.map((o) => (o.id === t.id ? { ...next, h } : o)) };
    commit(d);
    if (textShape) window.setTimeout(() => textRef.current?.focus(), 0);
  };
  const deleteSelected = () => {
    if (!sel) return;
    commit({ ...doc, shapes: doc.shapes.filter((s) => s.id !== sel.id) });
    setSelected(null);
  };

  // ----- Recorte -----
  const chooseTool = (t: Tool) => {
    if (editingText) finishText();
    if (t === 'recortar') setCropRect(doc.crop);
    setTool(t);
  };
  const applyCrop = () => {
    const r = cropRect;
    if (r && r.w >= 8 && r.h >= 8) commit({ ...doc, crop: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } });
    setCropRect(null);
    setTool('selecionar');
  };
  const clearCrop = () => {
    if (doc.crop) commit({ ...doc, crop: null });
    setCropRect(null);
    setTool('selecionar');
  };

  // ----- Ações -----
  const run = async (fn: () => Promise<void>) => {
    if (editingText) finishText();
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const save = (target: SaveTarget) => run(() => onSave(live.current, description, target));
  const paste = () => {
    if (!copied || drag.current) return;
    copied.pasted++;
    const s = pasteShape(copied.item, live.current, copied.pasted);
    commit({ ...live.current, shapes: [...live.current.shapes, s] });
    chooseTool('selecionar');
    setSelected(s.id);
  };
  const copy = () => run(() => onCopy(live.current));

  const requestClose = () => {
    if (dirty || (!existing && doc.shapes.length)) setConfirmClose(true);
    else onClose();
  };

  // ----- Teclado -----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.tagName === 'TEXTAREA' || (e.target as HTMLElement)?.tagName === 'INPUT';
      if (confirmClose || confirmDiscard || busy) return;
      if (e.key === 'Escape') {
        if (editingText) finishText();
        else if (tool === 'recortar') {
          setCropRect(null);
          setTool('selecionar');
        } else if (selected) setSelected(null);
        else requestClose();
        e.preventDefault();
        return;
      }
      const ctrl = e.ctrlKey || e.metaKey;
      // Ctrl + / Ctrl − mudam a letra do balão, inclusive enquanto digita nele.
      if (ctrl && textTarget && (e.key === '+' || e.key === '=' || e.key === '-')) {
        e.preventDefault();
        stepFont(e.key === '-' ? -1 : 1);
        return;
      }
      if (typing) return;
      if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo();
      } else if (ctrl && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        // Com um elemento selecionado copia só ele; sem seleção, a imagem pronta.
        if (sel) copied = { item: copyShape(sel, doc), pasted: 0 };
        else void copy();
      } else if (ctrl && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        paste();
      } else if (ctrl && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save(existing ? 'mesmo' : 'diario');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        e.preventDefault();
        deleteSelected();
      } else if (tool === 'recortar' && e.key === 'Enter') {
        applyCrop();
      } else if (!ctrl && !e.altKey && e.key.length === 1) {
        const t = TOOLS.find((x) => x.key === e.key.toUpperCase());
        if (t) chooseTool(t.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ----- Caixa de digitar o texto, por cima do canvas -----
  let textBox: ReactNode = null;
  if (textShape) {
    const v = view.current;
    const r = normRect(textShape);
    const fs = textFont(textShape, u) * v.s;
    const pad = textPad(textShape, u) * v.s;
    textBox = (
      <textarea
        ref={textRef}
        className="annot-text"
        value={textShape.text}
        placeholder="Digite o texto"
        onChange={(e) => updateText(e.target.value)}
        onBlur={finishText}
        style={{
          left: v.ox + (r.x - v.vx) * v.s,
          top: v.oy + (r.y - v.vy) * v.s,
          width: r.w * v.s,
          height: Math.max(r.h * v.s, fs * 1.25 + pad * 2),
          fontSize: fs,
          padding: pad,
          lineHeight: 1.25,
          fontFamily: FONT_FAMILY,
          color: textShape.fill ? contrastText(textShape.color) : textShape.color,
        }}
      />
    );
  }

  const activeColor = tool === 'marcatexto' || sel?.kind === 'marcatexto' ? highlight : (sel?.color ?? color);
  const activeSize = sel?.size ?? size;

  return (
    <div className="annotator" role="dialog" aria-label="Editor de anotação">
      <header className="annot-bar">
        <div className="annot-tools" role="toolbar" aria-label="Ferramentas">
          {TOOLS.map((t) => (
            <button key={t.id} className={`annot-tool${tool === t.id ? ' on' : ''}`} title={`${t.label} (${t.key})`} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => chooseTool(t.id)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {t.icon}
              </svg>
            </button>
          ))}
        </div>
        <span className="annot-sep" />
        <div className="annot-colors" role="radiogroup" aria-label="Cor">
          {COLORS.map((c) => (
            <button key={c.hex} role="radio" aria-checked={activeColor.toLowerCase() === c.hex.toLowerCase()} className={`annot-color${activeColor.toLowerCase() === c.hex.toLowerCase() ? ' on' : ''}`} title={c.name} aria-label={c.name} style={{ background: c.hex }} onClick={() => pickColor(c.hex)} />
          ))}
          <label className="annot-color other" title="Outra cor" style={{ background: COLORS.some((c) => c.hex.toLowerCase() === activeColor.toLowerCase()) ? undefined : activeColor }}>
            <span aria-hidden="true">+</span>
            <input type="color" aria-label="Outra cor" value={activeColor} onChange={(e) => pickColor(e.target.value.toUpperCase())} />
          </label>
        </div>
        <span className="annot-sep" />
        <div className="annot-sizes" role="radiogroup" aria-label="Espessura">
          {SIZES.map((s) => (
            <button key={s.id} role="radio" aria-checked={activeSize === s.id} className={`annot-size${activeSize === s.id ? ' on' : ''}`} title={s.label} aria-label={s.label} onClick={() => pickSize(s.id)}>
              <span style={{ width: 4 + s.id * 4, height: 4 + s.id * 4 }} />
            </button>
          ))}
        </div>
        {(tool === 'texto' || sel?.kind === 'texto') && (
          <label className="annot-fill">
            <input
              type="checkbox"
              checked={sel?.kind === 'texto' ? sel.fill : fill}
              onChange={(e) => {
                setFill(e.target.checked);
                if (sel?.kind === 'texto') applyToSelected({ fill: e.target.checked } as Partial<Shape>);
              }}
            />
            Balão com fundo
          </label>
        )}
        {(tool === 'texto' || sel?.kind === 'texto') && (
          <span className="annot-font" role="group" aria-label="Tamanho da letra">
            <button className="annot-tool" title="Diminuir a letra (Ctrl+-)" aria-label="Diminuir a letra" disabled={!textTarget} onMouseDown={(e) => e.preventDefault()} onClick={() => stepFont(-1)}>
              A−
            </button>
            <button className="annot-tool" title="Aumentar a letra (Ctrl++)" aria-label="Aumentar a letra" disabled={!textTarget} onMouseDown={(e) => e.preventDefault()} onClick={() => stepFont(1)}>
              A+
            </button>
          </span>
        )}
        <span className="annot-sep" />
        <button className="annot-tool" title="Desfazer (Ctrl+Z)" aria-label="Desfazer" disabled={!past.length} onClick={undo}>
          ↶
        </button>
        <button className="annot-tool" title="Refazer (Ctrl+Y)" aria-label="Refazer" disabled={!future.length} onClick={redo}>
          ↷
        </button>
        {sel && (
          <button className="annot-tool" title="Apagar o desenho selecionado (Delete)" aria-label="Apagar desenho" onClick={deleteSelected}>
            🗑
          </button>
        )}
        <span className="spacer" />
        <span className="annot-hint">Ctrl+C e Ctrl+V copiam o elemento · duplo clique edita · Delete apaga</span>
        <button className="ghost annot-close" aria-label="Fechar" title="Fechar (Esc)" onClick={requestClose}>
          ✕
        </button>
      </header>

      {tool === 'recortar' && (
        <div className="annot-crop-bar">
          <span>Arraste para escolher a parte que fica. Os cantos ajustam.</span>
          <button className="primary small" onClick={applyCrop}>
            Aplicar recorte (Enter)
          </button>
          {doc.crop && (
            <button className="small" onClick={clearCrop}>
              Voltar à imagem inteira
            </button>
          )}
          <button className="ghost small" onClick={() => chooseTool('selecionar')}>
            Cancelar
          </button>
        </div>
      )}

      <div className="annot-stage" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          style={{ width: box.w, height: box.h }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onDoubleClick={onDoubleClick}
        />
        {textBox}
      </div>

      <footer className="annot-foot">
        <label className="annot-desc">
          <span>Descrição</span>
          <input value={description} maxLength={200} placeholder="Opcional. Ex.: ONT sem sinal na porta 3. Vira a legenda embaixo da imagem e entra na busca." onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div className="annot-actions">
          {existing ? (
            <button className="primary" disabled={busy} onClick={() => void save('mesmo')} title="Ctrl+S">
              Salvar
            </button>
          ) : (
            <>
              <button className="primary" disabled={busy} onClick={() => void save('diario')} title="Ctrl+S">
                Salvar no diário
              </button>
              <button disabled={busy} onClick={() => void save('nota')}>
                Salvar em…
              </button>
            </>
          )}
          <button disabled={busy} onClick={() => void copy()} title="Copia a imagem com as anotações (Ctrl+C sem nada selecionado)">
            Copiar
          </button>
          <button className="danger-outline" disabled={busy} onClick={() => setConfirmDiscard(true)}>
            Descartar
          </button>
        </div>
      </footer>

      {confirmClose && (
        <div className="overlay" onMouseDown={() => setConfirmClose(false)}>
          <div className="modal" role="dialog" aria-label="Fechar sem salvar?" onMouseDown={(e) => e.stopPropagation()}>
            <h2>Fechar sem salvar?</h2>
            <p>{existing ? 'As mudanças nesta imagem ainda não foram salvas.' : 'Esta captura ainda não foi salva em nenhuma nota.'}</p>
            <div className="actions end">
              <button onClick={() => setConfirmClose(false)} autoFocus>
                Continuar editando
              </button>
              <button className="danger" onClick={onClose}>
                Fechar sem salvar
              </button>
              <button
                className="primary"
                onClick={() => {
                  setConfirmClose(false);
                  void save(existing ? 'mesmo' : 'diario');
                }}
              >
                {existing ? 'Salvar' : 'Salvar no diário'}
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmDiscard && (
        <div className="overlay" onMouseDown={() => setConfirmDiscard(false)}>
          <div className="modal" role="dialog" aria-label="Descartar?" onMouseDown={(e) => e.stopPropagation()}>
            <h2>{existing ? 'Descartar esta imagem?' : 'Descartar esta captura?'}</h2>
            <p>
              {existing
                ? 'A imagem sai da nota e os arquivos dela vão para a Lixeira do Ânodo (dá para restaurar por 30 dias).'
                : 'A captura será fechada sem salvar nenhum arquivo.'}
            </p>
            <div className="actions end">
              <button onClick={() => setConfirmDiscard(false)} autoFocus>
                Cancelar
              </button>
              <button
                className="danger"
                onClick={() => {
                  setConfirmDiscard(false);
                  onDiscard();
                }}
              >
                Descartar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
