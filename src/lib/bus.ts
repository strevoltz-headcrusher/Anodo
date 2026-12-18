import type { Storage } from './storage';
import { extOf } from './captures';

// Ligações entre partes do app que não ficam na mesma árvore de componentes:
// o editor de notas (imagens dentro da nota) e o editor de anotação.

let imageStorage: Storage | null = null;
const cache = new Map<string, Promise<string>>();
const listeners = new Set<(path: string) => void>();

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };

export function setImageStorage(s: Storage) {
  if (s === imageStorage) return;
  imageStorage = s;
  for (const p of cache.values()) void p.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  cache.clear();
}

/** Endereço para mostrar uma imagem da pasta de notas (lido uma vez e guardado). */
export function imageUrl(path: string): Promise<string> {
  let p = cache.get(path);
  if (!p) {
    const s = imageStorage;
    if (!s) return Promise.reject(new Error('Pasta de notas não carregada.'));
    p = s.readBytes(path).then((bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type: MIME[extOf(path)] ?? 'image/png' })));
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p;
}

/** A imagem mudou no disco: quem estiver mostrando recarrega. */
export function bumpImage(path: string) {
  const old = cache.get(path);
  cache.delete(path);
  void old?.then((u) => window.setTimeout(() => URL.revokeObjectURL(u), 5000)).catch(() => undefined);
  for (const l of listeners) l(path);
}

export function onImageChange(cb: (path: string) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Duplo clique numa imagem dentro da nota: abre o editor de anotação. */
export const openImageHandler: { current: ((png: string) => void) | null } = { current: null };

/** Imagem colada ou solta dentro da nota: guarda em Anexos e devolve o que inserir. */
export const pasteImageHandler: { current: ((data: Blob, ext: string) => Promise<{ png: string; alt: string } | null>) | null } = { current: null };

/** A nota aberta no editor, para quem precisa gravar nela por fora (ex.: salvar captura). */
export interface ActiveNote {
  path: string;
  /** Grava o que ainda está pendente no editor. */
  flush: () => Promise<void>;
  /** Relê o arquivo do disco (depois de uma gravação por fora). */
  reload: () => Promise<void>;
  /** Coloca uma imagem no ponto do cursor. */
  insertImage: (png: string, alt: string) => void;
}

export const activeNote: { current: ActiveNote | null } = { current: null };

/** Antes de gravar numa nota por fora do editor: se ela estiver aberta, grava o que está pendente. */
export async function beforeExternalWrite(path: string) {
  if (activeNote.current?.path === path) await activeNote.current.flush();
}

export async function afterExternalWrite(path: string) {
  if (activeNote.current?.path === path) await activeNote.current.reload();
}
