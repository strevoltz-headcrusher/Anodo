import type { Entry, Storage } from './storage';
import type { AnnotationDoc, Rect, Shape } from './annotate';

// Capturas e imagens anotadas.
//
// Cada captura vira três arquivos em Anexos/AAAA/MM/ (pasta do Drive):
//   2026-12-18_110412.png            a imagem pronta, com as anotações (é a que aparece na nota)
//   2026-12-18_110412.original.png   a imagem original, sem nada (ou .jpg, se veio de uma foto)
//   2026-12-18_110412.anodo.json     os desenhos separados, para reabrir e continuar editando
//
// Na nota a imagem entra como Markdown comum, com caminho a partir da pasta de notas:
//   ![ONT sem sinal](/Anexos/2026/12/2026-12-18_110412.png)

export const ATTACH_DIR = 'Anexos';
export const PHONE_DIR = 'Entrada do celular';

export const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'];

export interface CaptureMeta {
  versao: 1;
  original: string; // nome do arquivo original (na mesma pasta)
  largura: number;
  altura: number;
  recorte: Rect | null;
  desenhos: Shape[];
  descricao: string;
  criadaEm: string;
  /** Última nota em que a imagem foi colocada. */
  nota?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function captureStamp(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export function extOf(path: string): string {
  return (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? '').toLowerCase();
}

export const isImagePath = (p: string) => IMAGE_EXT.includes(extOf(p));

/** Caminho base livre: Anexos/2026/12/2026-12-18_110412 (ou com -2, -3...). */
export async function freeCaptureBase(storage: Storage, d = new Date()): Promise<string> {
  const base = `${ATTACH_DIR}/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${captureStamp(d)}`;
  for (let i = 1; i < 1000; i++) {
    const b = i === 1 ? base : `${base}-${i}`;
    if (!(await storage.exists(`${b}.png`)) && !(await storage.exists(`${b}.anodo.json`))) return b;
  }
  throw new Error('Não foi possível achar um nome livre para a captura.');
}

export const metaPathOf = (png: string) => png.replace(/\.png$/i, '.anodo.json');
export const dirOf = (p: string) => p.slice(0, p.lastIndexOf('/'));

/** É a imagem pronta de uma captura (não o original, não o arquivo de edição). */
export function isCapturePng(path: string): boolean {
  return path.startsWith(ATTACH_DIR + '/') && /\.png$/i.test(path) && !/\.original\.png$/i.test(path);
}

export function parseMeta(json: string): CaptureMeta | null {
  try {
    const m = JSON.parse(json) as CaptureMeta;
    if (!m || typeof m.original !== 'string' || !Array.isArray(m.desenhos)) return null;
    return { ...m, descricao: typeof m.descricao === 'string' ? m.descricao : '', recorte: m.recorte ?? null };
  } catch {
    return null;
  }
}

export async function readMeta(storage: Storage, png: string): Promise<CaptureMeta | null> {
  const p = metaPathOf(png);
  if (!(await storage.exists(p))) return null;
  return parseMeta(await storage.read(p).catch(() => ''));
}

export function metaFromDoc(doc: AnnotationDoc, original: string, descricao: string, criadaEm: Date, nota?: string): CaptureMeta {
  return { versao: 1, original, largura: doc.width, altura: doc.height, recorte: doc.crop, desenhos: doc.shapes, descricao: descricao.trim(), criadaEm: criadaEm.toISOString(), nota };
}

export function docFromMeta(m: CaptureMeta, width: number, height: number): AnnotationDoc {
  return { width, height, crop: m.recorte, shapes: m.desenhos };
}

// ---------- Markdown da nota ----------

const escAlt = (s: string) => s.replace(/[[\]\\]/g, '').replace(/\s+/g, ' ').trim();
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Imagem + legenda embaixo, como entram na nota. */
export function imageMarkdown(png: string, descricao: string): string {
  const d = escAlt(descricao);
  return `![${d || 'Captura'}](/${png})${d ? `\n\n*${d}*` : ''}`;
}

/** "/Anexos/2026/12/x.png" -> "Anexos/2026/12/x.png" (só caminhos dentro da pasta de notas). */
export function srcToPath(src: string): string | null {
  if (!src || /^[a-z]+:/i.test(src) || src.startsWith('//')) return null;
  let p = src;
  try {
    p = decodeURI(src);
  } catch {
    /* mantém */
  }
  p = p.replace(/^\/+/, '');
  if (!p || p.split('/').some((s) => s === '..')) return null;
  return p;
}

/**
 * Tira a imagem da nota: a linha da imagem, a legenda logo abaixo e, se o bloco
 * era só a captura, o título "## 11:04 · Captura".
 */
export function removeImageFromNote(text: string, png: string): string {
  const img = `!\\[[^\\]]*\\]\\(/?${escRe(png)}\\)`;
  const block = new RegExp(`(^|\\n)## \\d{2}:\\d{2} · (?:Captura|Foto do celular)\\n\\n${img}(\\n\\n\\*[^\\n]*\\*)?\\n*(?=\\n## |$)`, 'g');
  let out = text.replace(block, '$1');
  out = out.replace(new RegExp(`${img}(\\n\\n\\*[^\\n]*\\*)?\\n?`, 'g'), '');
  return out.replace(/\n{3,}/g, '\n\n');
}

/** Atualiza o texto alternativo e a legenda da imagem na nota. */
export function updateCaptionInNote(text: string, png: string, descricao: string): string {
  const re = new RegExp(`!\\[[^\\]]*\\]\\((/?${escRe(png)})\\)(\\n\\n\\*[^\\n]*\\*)?`, 'g');
  const d = escAlt(descricao);
  return text.replace(re, (_m, src: string) => `![${d || 'Captura'}](${src})${d ? `\n\n*${d}*` : ''}`);
}

export const noteHasImage = (text: string, png: string) => text.includes(`](/${png})`) || text.includes(`](${png})`);

// ---------- Galeria e Entrada do celular ----------

export interface GalleryItem {
  png: string;
  at: Date;
}

/** Capturas e imagens anotadas, das mais novas para as mais antigas. */
export function listGallery(entries: Entry[]): GalleryItem[] {
  const out: GalleryItem[] = [];
  for (const e of entries) {
    if (e.kind !== 'file' || !isCapturePng(e.path)) continue;
    const m = /(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})(?:-\d+)?\.png$/i.exec(e.path);
    const at = m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : new Date(e.modified);
    out.push({ png: e.path, at });
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime() || b.png.localeCompare(a.png));
}

/** Fotos esperando na Entrada do celular. */
export function listPhoneInbox(entries: Entry[]): Entry[] {
  return entries
    .filter((e) => e.kind === 'file' && e.path.startsWith(PHONE_DIR + '/') && isImagePath(e.path))
    .sort((a, b) => b.modified - a.modified);
}
