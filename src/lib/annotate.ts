// Editor de anotação: o modelo dos desenhos (tudo continua editável) e o desenho
// em canvas, usado tanto na tela quanto na imagem final.
//
// Coordenadas sempre em pixels da imagem original.

export type Tool = 'selecionar' | 'retangulo' | 'elipse' | 'linha' | 'seta' | 'caneta' | 'marcatexto' | 'texto' | 'passo' | 'desfocar' | 'recortar';

export type Thickness = 1 | 2 | 3;

interface Base {
  id: string;
  color: string;
  size: Thickness;
}

export type Shape =
  | (Base & { kind: 'retangulo' | 'elipse' | 'desfocar'; x: number; y: number; w: number; h: number })
  | (Base & { kind: 'linha' | 'seta'; x1: number; y1: number; x2: number; y2: number })
  | (Base & { kind: 'caneta' | 'marcatexto'; points: [number, number][] })
  | (Base & { kind: 'texto'; x: number; y: number; w: number; h: number; text: string; fill: boolean; font?: number })
  | (Base & { kind: 'passo'; x: number; y: number });

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AnnotationDoc {
  width: number;
  height: number;
  crop: Rect | null;
  shapes: Shape[];
}

export const COLORS: { name: string; hex: string }[] = [
  { name: 'Vermelho', hex: '#E53935' },
  { name: 'Amarelo', hex: '#FFC400' },
  { name: 'Verde', hex: '#2E9E4F' },
  { name: 'Azul marinho', hex: '#0E2340' },
  { name: 'Preto', hex: '#111111' },
  { name: 'Branco', hex: '#FFFFFF' },
];

let seq = 0;
export const newId = () => `s${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Escala da imagem: traços e textos acompanham o tamanho da captura. */
export function unit(doc: { width: number; height: number }): number {
  return Math.max(1, Math.min(doc.width, doc.height) / 900);
}

export const strokeWidth = (s: Thickness, u: number) => [3, 6, 10][s - 1] * u;
export const fontSize = (s: Thickness, u: number) => [18, 26, 38][s - 1] * u;
export const stepRadius = (s: Thickness, u: number) => [14, 19, 26][s - 1] * u;

export function normRect(r: Rect): Rect {
  return { x: Math.min(r.x, r.x + r.w), y: Math.min(r.y, r.y + r.h), w: Math.abs(r.w), h: Math.abs(r.h) };
}

/** Caixa que envolve o desenho. */
export function bounds(s: Shape, u: number): Rect {
  switch (s.kind) {
    case 'retangulo':
    case 'elipse':
    case 'desfocar':
    case 'texto':
      return normRect(s);
    case 'linha':
    case 'seta':
      return normRect({ x: s.x1, y: s.y1, w: s.x2 - s.x1, h: s.y2 - s.y1 });
    case 'caneta':
    case 'marcatexto': {
      const xs = s.points.map((p) => p[0]);
      const ys = s.points.map((p) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
    }
    case 'passo': {
      const r = stepRadius(s.size, u);
      return { x: s.x - r, y: s.y - r, w: 2 * r, h: 2 * r };
    }
  }
}

function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

const inside = (r: Rect, x: number, y: number, pad = 0) => x >= r.x - pad && x <= r.x + r.w + pad && y >= r.y - pad && y <= r.y + r.h + pad;

/** O ponto (x, y) acerta o desenho? `tol` é a folga em pixels da imagem. */
export function hits(s: Shape, x: number, y: number, tol: number, u: number): boolean {
  switch (s.kind) {
    case 'linha':
    case 'seta':
      return distToSegment(x, y, s.x1, s.y1, s.x2, s.y2) <= tol + strokeWidth(s.size, u) / 2;
    case 'caneta':
    case 'marcatexto': {
      const w = strokeWidth(s.size, u) * (s.kind === 'marcatexto' ? 3 : 1);
      for (let i = 1; i < s.points.length; i++) {
        const [a, b] = [s.points[i - 1], s.points[i]];
        if (distToSegment(x, y, a[0], a[1], b[0], b[1]) <= tol + w / 2) return true;
      }
      return s.points.length === 1 && Math.hypot(x - s.points[0][0], y - s.points[0][1]) <= tol + w;
    }
    default:
      return inside(bounds(s, u), x, y, tol);
  }
}

/** O desenho mais de cima no ponto. */
export function shapeAt(shapes: Shape[], x: number, y: number, tol: number, u: number): Shape | null {
  for (let i = shapes.length - 1; i >= 0; i--) if (hits(shapes[i], x, y, tol, u)) return shapes[i];
  return null;
}

export function moveShape(s: Shape, dx: number, dy: number): Shape {
  switch (s.kind) {
    case 'linha':
    case 'seta':
      return { ...s, x1: s.x1 + dx, y1: s.y1 + dy, x2: s.x2 + dx, y2: s.y2 + dy };
    case 'caneta':
    case 'marcatexto':
      return { ...s, points: s.points.map(([px, py]) => [px + dx, py + dy] as [number, number]) };
    default:
      return { ...s, x: s.x + dx, y: s.y + dy };
  }
}

/** Elemento copiado com Ctrl+C no editor, com a escala da imagem de onde veio. */
export interface CopiedShape {
  shape: Shape;
  unit: number;
}

export function copyShape(s: Shape, doc: AnnotationDoc): CopiedShape {
  const u = unit(doc);
  const shape = structuredClone(s);
  // A letra padrão depende do tamanho da imagem: fixa o valor para colar igual em outra captura.
  if (shape.kind === 'texto') shape.font = textFont(shape, u);
  return { shape, unit: u };
}

/**
 * Cópia nova do elemento, `times` passos para o lado do original e sempre dentro da parte
 * visível da imagem. Um elemento maior que a imagem de destino é reduzido para caber.
 */
export function pasteShape(c: CopiedShape, doc: AnnotationDoc, times = 1): Shape {
  const u = unit(doc);
  const area = doc.crop ?? { x: 0, y: 0, w: doc.width, h: doc.height };
  let s = structuredClone(c.shape);
  s.id = newId();
  const size = bounds(s, u);
  const k = Math.min(1, (area.w * 0.95) / Math.max(1, size.w), (area.h * 0.95) / Math.max(1, size.h));
  if (k < 1) s = scaleShape(s, k);
  const step = 24 * u * times;
  s = moveShape(s, step, step);
  const b = bounds(s, u);
  const into = (at: number, len: number, start: number, room: number) => Math.min(Math.max(at, start), Math.max(start, start + room - len)) - at;
  return moveShape(s, into(b.x, b.w, area.x, area.w), into(b.y, b.h, area.y, area.h));
}

function scaleShape(s: Shape, k: number): Shape {
  switch (s.kind) {
    case 'linha':
    case 'seta':
      return { ...s, x1: s.x1 * k, y1: s.y1 * k, x2: s.x2 * k, y2: s.y2 * k };
    case 'caneta':
    case 'marcatexto':
      return { ...s, points: s.points.map(([x, y]) => [x * k, y * k] as [number, number]) };
    case 'passo':
      return s; // o tamanho já segue a imagem de destino
    case 'texto':
      return { ...s, x: s.x * k, y: s.y * k, w: s.w * k, h: s.h * k, font: s.font && Math.max(MIN_FONT, s.font * k) };
    default:
      return { ...s, x: s.x * k, y: s.y * k, w: s.w * k, h: s.h * k };
  }
}

export type Handle = 'nw' | 'ne' | 'sw' | 'se' | 'p1' | 'p2';

/** Alças de redimensionar de cada desenho. */
export function handles(s: Shape, u: number): { id: Handle; x: number; y: number }[] {
  if (s.kind === 'linha' || s.kind === 'seta') {
    return [
      { id: 'p1', x: s.x1, y: s.y1 },
      { id: 'p2', x: s.x2, y: s.y2 },
    ];
  }
  if (s.kind === 'passo') return [];
  const b = bounds(s, u);
  return [
    { id: 'nw', x: b.x, y: b.y },
    { id: 'ne', x: b.x + b.w, y: b.y },
    { id: 'sw', x: b.x, y: b.y + b.h },
    { id: 'se', x: b.x + b.w, y: b.y + b.h },
  ];
}

/** Arrasta uma alça até (x, y). `start` é o desenho como estava ao começar a arrastar. */
export function resizeShape(start: Shape, h: Handle, x: number, y: number, u: number): Shape {
  if (start.kind === 'linha' || start.kind === 'seta') {
    return h === 'p1' ? { ...start, x1: x, y1: y } : { ...start, x2: x, y2: y };
  }
  if (start.kind === 'passo') return start;
  const b = bounds(start, u);
  let x1 = b.x;
  let y1 = b.y;
  let x2 = b.x + b.w;
  let y2 = b.y + b.h;
  if (h === 'nw' || h === 'sw') x1 = x;
  else x2 = x;
  if (h === 'nw' || h === 'ne') y1 = y;
  else y2 = y;
  const r = normRect({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 });
  if (start.kind === 'caneta' || start.kind === 'marcatexto') {
    const sx = b.w ? r.w / b.w : 1;
    const sy = b.h ? r.h / b.h : 1;
    return { ...start, points: start.points.map(([px, py]) => [r.x + (px - b.x) * sx, r.y + (py - b.y) * sy] as [number, number]) };
  }
  if (start.kind === 'texto') return { ...start, x: r.x, y: r.y, w: Math.max(24 * u, r.w), h: Math.max(18 * u, r.h) };
  return { ...start, x: r.x, y: r.y, w: Math.max(4, r.w), h: Math.max(4, r.h) } as Shape;
}

/** Com Shift: retângulo vira quadrado, elipse vira círculo, linha anda de 45 em 45 graus. */
export function constrain(kind: Tool, x0: number, y0: number, x: number, y: number): [number, number] {
  const dx = x - x0;
  const dy = y - y0;
  if (kind === 'linha' || kind === 'seta') {
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dy);
    return [x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len];
  }
  const m = Math.max(Math.abs(dx), Math.abs(dy));
  return [x0 + Math.sign(dx || 1) * m, y0 + Math.sign(dy || 1) * m];
}

/** Número de cada passo, pela ordem em que foram criados. */
export function stepNumbers(shapes: Shape[]): Map<string, number> {
  const out = new Map<string, number>();
  let n = 0;
  for (const s of shapes) if (s.kind === 'passo') out.set(s.id, ++n);
  return out;
}

/** Quebra o texto em linhas que caibam na largura. */
export function wrapText(measure: (s: string) => number, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      const next = line + word;
      if (line.trim() && measure(next.trimEnd()) > maxWidth) {
        out.push(line.trimEnd());
        line = word.trimStart();
      } else line = next;
      // Palavra maior que a caixa: quebra no meio.
      while (line.trimEnd().length > 1 && measure(line.trimEnd()) > maxWidth) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > maxWidth) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** Texto escuro ou claro conforme a cor de fundo. */
export function contrastText(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111111' : '#FFFFFF';
}

export const FONT_FAMILY = "'Segoe UI', Inter, system-ui, sans-serif";

export interface DrawOptions {
  /** Desenho em edição de texto: não desenha o texto (a caixa de digitar fica por cima). */
  hideTextOf?: string | null;
}

/**
 * Desenha a imagem e os desenhos. O contexto já deve estar com a transformação de
 * "pixels da imagem" para a tela (ou identidade, na exportação).
 */
export function drawDoc(ctx: CanvasRenderingContext2D, doc: AnnotationDoc, img: CanvasImageSource, opts: DrawOptions = {}) {
  const u = unit(doc);
  ctx.drawImage(img, 0, 0, doc.width, doc.height);
  const steps = stepNumbers(doc.shapes);
  for (const s of doc.shapes) drawShape(ctx, s, img, u, steps.get(s.id) ?? 0, opts.hideTextOf === s.id);
}

function arrowHead(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, w: number) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const len = Math.max(12, w * 4);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - len * Math.cos(ang - Math.PI / 7), y2 - len * Math.sin(ang - Math.PI / 7));
  ctx.lineTo(x2 - len * Math.cos(ang + Math.PI / 7), y2 - len * Math.sin(ang + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

function drawShape(ctx: CanvasRenderingContext2D, s: Shape, img: CanvasImageSource, u: number, step: number, hideText: boolean) {
  const w = strokeWidth(s.size, u);
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  switch (s.kind) {
    case 'retangulo': {
      const r = normRect(s);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      break;
    }
    case 'elipse': {
      const r = normRect(s);
      ctx.beginPath();
      ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, Math.max(1, r.w / 2), Math.max(1, r.h / 2), 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'linha':
    case 'seta': {
      let { x2, y2 } = s;
      if (s.kind === 'seta') {
        // A linha para antes da ponta, para a ponta ficar fina.
        const ang = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
        const back = Math.max(12, w * 4) * 0.6;
        x2 = s.x2 - Math.cos(ang) * back;
        y2 = s.y2 - Math.sin(ang) * back;
      }
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (s.kind === 'seta') arrowHead(ctx, s.x1, s.y1, s.x2, s.y2, w);
      break;
    }
    case 'caneta':
    case 'marcatexto': {
      if (s.kind === 'marcatexto') {
        ctx.globalAlpha = 0.38;
        ctx.globalCompositeOperation = 'multiply';
        ctx.lineWidth = w * 3;
        ctx.lineCap = 'square';
      }
      ctx.beginPath();
      s.points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      if (s.points.length === 1) ctx.lineTo(s.points[0][0] + 0.1, s.points[0][1]);
      ctx.stroke();
      break;
    }
    case 'desfocar':
      pixelate(ctx, img, normRect(s), u);
      break;
    case 'passo': {
      const r = stepRadius(s.size, u);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = Math.max(2, r * 0.14);
      ctx.strokeStyle = contrastText(s.color) === '#FFFFFF' ? '#FFFFFF' : '#111111';
      ctx.stroke();
      ctx.fillStyle = contrastText(s.color);
      ctx.font = `700 ${Math.round(r * 1.15)}px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(step), s.x, s.y + r * 0.06);
      break;
    }
    case 'texto':
      drawText(ctx, s, u, hideText);
      break;
  }
  ctx.restore();
}

export const textPadding = (size: Thickness, u: number) => fontSize(size, u) * 0.45;

type TextShape = Extract<Shape, { kind: 'texto' }>;

/** Tamanho da letra do balão: o que a pessoa ajustou ou o padrão da espessura. */
export const textFont = (s: TextShape, u: number) => s.font ?? fontSize(s.size, u);
export const textPad = (s: TextShape, u: number) => textFont(s, u) * 0.45;
export const MIN_FONT = 9;
export const MAX_FONT = 260;

/** Maior letra que cabe na caixa (largura e altura) sem quebrar palavra no meio. */
export function fitFont(measure: (text: string, font: number) => number, s: TextShape, u: number): number {
  const r = normRect(s);
  const words = (s.text || ' ').split(/\s+/).filter(Boolean);
  const fits = (f: number) => {
    const pad = f * 0.45;
    const inner = r.w - pad * 2;
    if (inner <= 0) return false;
    if (words.some((w) => measure(w, f) > inner)) return false;
    const lines = wrapText((t) => measure(t, f), s.text || ' ', inner).length;
    return lines * f * 1.25 + pad * 2 <= r.h + 0.5;
  };
  let lo = MIN_FONT * u;
  let hi = MAX_FONT * u;
  if (!fits(lo)) return lo;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 10) / 10;
}

/** Mede texto com a fonte do balão. */
export function measurer(ctx: CanvasRenderingContext2D) {
  return (text: string, font: number) => {
    ctx.font = `600 ${font}px ${FONT_FAMILY}`;
    return ctx.measureText(text).width;
  };
}

function drawText(ctx: CanvasRenderingContext2D, s: Extract<Shape, { kind: 'texto' }>, u: number, hideText: boolean) {
  const r = normRect(s);
  const fs = textFont(s, u);
  const pad = textPad(s, u);
  if (s.fill) {
    ctx.beginPath();
    ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(12 * u, r.h / 3));
    ctx.fill();
  }
  if (hideText) return;
  ctx.font = `600 ${fs}px ${FONT_FAMILY}`;
  ctx.textBaseline = 'top';
  const color = s.fill ? contrastText(s.color) : s.color;
  const lines = wrapText((t) => ctx.measureText(t).width, s.text, Math.max(10, r.w - pad * 2));
  const lh = fs * 1.25;
  lines.forEach((line, i) => {
    const y = r.y + pad + i * lh;
    if (!s.fill) {
      // Contorno claro para o texto aparecer sobre qualquer fundo.
      ctx.lineWidth = Math.max(2, fs * 0.16);
      ctx.strokeStyle = contrastText(s.color) === '#111111' ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.85)';
      ctx.strokeText(line, r.x + pad, y);
    }
    ctx.fillStyle = color;
    ctx.fillText(line, r.x + pad, y);
  });
}

/** Altura que o texto precisa dentro da largura da caixa. */
export function textHeight(ctx: CanvasRenderingContext2D, s: Extract<Shape, { kind: 'texto' }>, u: number): number {
  const fs = textFont(s, u);
  const pad = textPad(s, u);
  ctx.save();
  ctx.font = `600 ${fs}px ${FONT_FAMILY}`;
  const lines = wrapText((t) => ctx.measureText(t).width, s.text || ' ', Math.max(10, Math.abs(s.w) - pad * 2));
  ctx.restore();
  return lines.length * fs * 1.25 + pad * 2;
}

let pixelCanvas: HTMLCanvasElement | null = null;

/** Pixeliza a área (para esconder senhas e dados de cliente). */
function pixelate(ctx: CanvasRenderingContext2D, img: CanvasImageSource, r: Rect, u: number) {
  if (r.w < 2 || r.h < 2) return;
  const block = Math.max(6, 12 * u);
  const sw = Math.max(1, Math.round(r.w / block));
  const sh = Math.max(1, Math.round(r.h / block));
  pixelCanvas ??= document.createElement('canvas');
  pixelCanvas.width = sw;
  pixelCanvas.height = sh;
  const p = pixelCanvas.getContext('2d')!;
  p.imageSmoothingEnabled = true;
  p.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, sw, sh);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(pixelCanvas, 0, 0, sw, sh, r.x, r.y, r.w, r.h);
  ctx.imageSmoothingEnabled = true;
}

/** Imagem final (com recorte e desenhos) em PNG. */
export async function exportPng(doc: AnnotationDoc, img: CanvasImageSource): Promise<Blob> {
  const crop = doc.crop ?? { x: 0, y: 0, w: doc.width, h: doc.height };
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(crop.w));
  c.height = Math.max(1, Math.round(crop.h));
  const ctx = c.getContext('2d')!;
  ctx.translate(-crop.x, -crop.y);
  drawDoc(ctx, doc, img);
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Não foi possível gerar a imagem.'))), 'image/png'));
}
