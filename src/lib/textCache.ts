import type { Segment } from './library';

// Texto já extraído dos arquivos da biblioteca, guardado neste computador (IndexedDB),
// para não reler todos os PDFs cada vez que o Ânodo abre. Se faltar, lê de novo.

interface Row {
  key: string; // pasta de notas + caminho do arquivo
  modified: number;
  segments: Segment[];
}

const STORE = 'textos';
let db: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  db ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('anodo-artefatos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return db;
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const d = await open();
    return await new Promise<T>((resolve, reject) => {
      const r = fn(d.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return null; // sem cache é só mais lento
  }
}

const keyOf = (root: string, path: string) => `${root}\n${path}`;

export async function cachedText(root: string, path: string, modified: number): Promise<Segment[] | null> {
  const row = (await run('readonly', (s) => s.get(keyOf(root, path)))) as Row | null | undefined;
  return row && row.modified === modified ? row.segments : null;
}

export async function cacheText(root: string, path: string, modified: number, segments: Segment[]): Promise<void> {
  await run('readwrite', (s) => s.put({ key: keyOf(root, path), modified, segments } satisfies Row));
}

export async function dropCachedText(root: string, path: string): Promise<void> {
  await run('readwrite', (s) => s.delete(keyOf(root, path)));
}
