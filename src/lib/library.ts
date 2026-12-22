import { basename, type Entry } from './storage';
import { parseTags } from './cards';
import { fold } from './search';
import { APP_DIR, isHidden } from './vault';

// Biblioteca de arquivos de consulta (PDF, planilha, imagem...). Os arquivos ficam em
// Artefatos/, na pasta de notas. O equipamento, as etiquetas e a descrição de cada um
// ficam num arquivo próprio em .anodo/artefatos/, para dois PCs não brigarem pelo mesmo.

export const LIBRARY_DIR = 'Artefatos';
export const LIBRARY_META_DIR = `${APP_DIR}/artefatos/`;

export interface LibraryMeta {
  title: string;
  equipment: string;
  tags: string[];
  description: string;
}

export interface LibraryFile extends LibraryMeta {
  path: string;
  modified: number;
}

/** O que dá para adicionar e abrir. A mesma lista existe no lado nativo (lib.rs): nada que execute código. */
export const LIBRARY_EXT = [
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp',
  'xlsx', 'xlsm', 'xls', 'csv', 'ods', 'docx', 'doc', 'odt', 'rtf', 'pptx', 'ppt',
  'txt', 'md', 'log', 'cfg', 'conf', 'json', 'xml', 'yaml', 'yml',
  'vsdx', 'vsd', 'drawio', 'dwg', 'dxf', 'kml', 'kmz', 'zip',
];

const TEXT_EXT = ['txt', 'md', 'log', 'cfg', 'conf', 'json', 'xml', 'yaml', 'yml', 'csv', 'kml', 'drawio'];

export type FileKind = 'pdf' | 'image' | 'sheet' | 'doc' | 'text' | 'other';

export const fileExt = (p: string) => (/\.([a-z0-9]+)$/i.exec(p)?.[1] ?? '').toLowerCase();

export function fileKind(path: string): FileKind {
  const e = fileExt(path);
  if (e === 'pdf') return 'pdf';
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(e)) return 'image';
  if (['xlsx', 'xlsm', 'xls', 'ods', 'csv'].includes(e)) return 'sheet';
  if (['docx', 'doc', 'odt', 'rtf'].includes(e)) return 'doc';
  if (TEXT_EXT.includes(e)) return 'text';
  return 'other';
}

/** Dá para procurar dentro? (.xls e .doc antigos, não: só pelo nome.) */
export const isSearchable = (path: string) => ['pdf', 'xlsx', 'xlsm', 'docx', ...TEXT_EXT].includes(fileExt(path));
export const isTextFile = (path: string) => TEXT_EXT.includes(fileExt(path));

export const metaPath = (file: string) => `${LIBRARY_META_DIR}${file.slice(LIBRARY_DIR.length + 1)}.json`;

export function libraryEntries(entries: Entry[]): Entry[] {
  return entries.filter((e) => {
    const name = basename(e.path);
    // "~$plano.xlsx" é o arquivo de trava do Office; desktop.ini é do Windows/Drive.
    return e.kind === 'file' && e.path.startsWith(LIBRARY_DIR + '/') && !isHidden(e.path) && !name.startsWith('~$') && name.toLowerCase() !== 'desktop.ini';
  });
}

export function parseMeta(file: string, json: string | null): LibraryMeta {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const m: LibraryMeta = { title: basename(file), equipment: '', tags: [], description: '' };
  if (!json) return m;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    m.title = str(raw.titulo).trim() || m.title;
    m.equipment = str(raw.equipamento);
    m.tags = Array.isArray(raw.etiquetas) ? parseTags(raw.etiquetas.filter((t) => typeof t === 'string').join(',')) : [];
    m.description = str(raw.descricao);
  } catch {
    /* arquivo editado à mão e quebrado: vale o nome do arquivo */
  }
  return m;
}

export function serializeMeta(m: LibraryMeta): string {
  return JSON.stringify({ titulo: m.title, equipamento: m.equipment, etiquetas: m.tags, descricao: m.description }, null, 2);
}

// ---------- Busca dentro dos arquivos ----------

/** Um pedaço do arquivo: página do PDF, aba da planilha, ou o texto todo. */
export interface Segment {
  label: string; // "p. 3", "aba Rede" ou vazio
  page?: number;
  text: string;
}

export interface SegmentHit {
  label: string;
  page?: number;
  snippet: string;
}

interface Folded extends Segment {
  folded: string;
}

/** Texto dos arquivos já lidos, na memória. */
export class ContentIndex {
  private docs = new Map<string, Folded[]>();

  set(path: string, segments: Segment[]) {
    this.docs.set(path, segments.map((s) => ({ ...s, folded: fold(s.text) })));
  }
  delete(path: string) {
    this.docs.delete(path);
  }
  has(path: string) {
    return this.docs.has(path);
  }
  /** Foi lido, mas não tem texto (PDF escaneado, com senha...). */
  isEmpty(path: string) {
    const d = this.docs.get(path);
    return !!d && d.every((s) => !s.text.trim());
  }
  paths() {
    return [...this.docs.keys()];
  }

  /**
   * Procura as palavras num arquivo. `label` é o texto de fora (título, etiquetas), que
   * também conta. Devolve null se alguma palavra não aparecer em lugar nenhum;
   * `hit` vem vazio quando tudo estava no título.
   */
  match(path: string, terms: string[], label: string): { hit: SegmentHit | null; inLabel: number } | null {
    if (!terms.length) return { hit: null, inLabel: 0 };
    const outside = fold(label);
    const missing = terms.filter((t) => !outside.includes(t));
    const inLabel = terms.length - missing.length;
    const segs = this.docs.get(path) ?? [];
    if (missing.some((t) => !segs.some((s) => s.folded.includes(t)))) return null;
    const has = (s: Folded, list: string[]) => list.every((t) => s.folded.includes(t));
    const best =
      segs.find((s) => has(s, terms)) ??
      (missing.length ? (segs.find((s) => has(s, missing)) ?? segs.find((s) => missing.some((t) => s.folded.includes(t)))) : undefined);
    if (!best) return { hit: null, inLabel };
    const term = (missing.length ? missing : terms).find((t) => best.folded.includes(t)) as string;
    return { hit: { label: best.label, page: best.page, snippet: snippetAround(best.text, best.folded, term) }, inLabel };
  }
}

export const searchTerms = (q: string) => fold(q).split(/\s+/).filter(Boolean);

export function snippetAround(text: string, folded: string, term: string): string {
  const i = Math.max(0, folded.indexOf(term));
  const start = Math.max(0, i - 50);
  const end = Math.min(text.length, i + term.length + 80);
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}

// ---------- Ligação com as notas ----------

/** Link gravado na nota: "/Artefatos/Manual%20ONT.pdf". */
export function artifactHref(path: string): string {
  return '/' + path.split('/').map((s) => encodeURIComponent(s).replace(/[()'*!]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/');
}

/** Caminho do artefato de um link, ou null se for outro tipo de link. */
export function hrefToArtifact(href: string): string | null {
  let p: string;
  try {
    p = decodeURIComponent(href);
  } catch {
    return null;
  }
  p = p.replace(/^\//, '');
  if (p.split('/').includes('..')) return null;
  return p.startsWith(LIBRARY_DIR + '/') || (p.startsWith(`${APP_DIR}/comandos/`) && p.endsWith('.md')) ? p : null;
}

/** Artefatos que uma nota aponta. */
export function linkedArtifacts(markdown: string): Set<string> {
  const out = new Set<string>();
  for (const m of markdown.matchAll(/\]\(<?(\/[^)\s>]+)/g)) {
    const p = hrefToArtifact(m[1]);
    if (p) out.add(p);
  }
  return out;
}

/** Link em Markdown para colocar no texto de uma nota. */
export const artifactLink = (title: string, path: string) => `[${title.replace(/([\\[\]*_`<>])/g, '\\$1')}](${artifactHref(path)})`;
