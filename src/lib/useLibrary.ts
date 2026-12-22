import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Entry, Storage } from './storage';
import { cacheText, cachedText, dropCachedText } from './textCache';
import {
  ContentIndex,
  LIBRARY_META_DIR,
  fileExt,
  isSearchable,
  libraryEntries,
  metaPath,
  parseMeta,
  serializeMeta,
  type LibraryFile,
  type LibraryMeta,
  type Segment,
} from './library';

async function extract(path: string, bytes: Uint8Array): Promise<Segment[]> {
  const ext = fileExt(path);
  if (ext === 'pdf') return (await import('./pdf')).pdfSegments(bytes);
  const worker = new Worker(new URL('./office.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<Segment[]>((resolve, reject) => {
      worker.onmessage = (e: MessageEvent<{ ok: boolean; segments: Segment[]; error?: string }>) => (e.data.ok ? resolve(e.data.segments) : reject(new Error(e.data.error)));
      worker.onerror = (e) => reject(new Error(e.message || 'Falha ao ler o arquivo.'));
      worker.postMessage({ ext, bytes }, [bytes.buffer]);
    });
  } finally {
    worker.terminate();
  }
}

/** Biblioteca de arquivos: lista, dados de cada arquivo e o texto de dentro deles, lido aos poucos. */
export function useLibrary(storage: Storage, entries: Entry[]) {
  const [metas, setMetas] = useState<Record<string, LibraryMeta>>({});
  const metaSeen = useRef(new Map<string, number>());
  const content = useRef(new ContentIndex());
  const indexed = useRef(new Map<string, number>());
  const [version, setVersion] = useState(0);
  const [reading, setReading] = useState(0); // arquivos ainda na fila de leitura
  const busy = useRef(false);
  const latest = useRef<Entry[]>([]);
  const alive = useRef(true);

  const list = useMemo(() => libraryEntries(entries), [entries]);
  latest.current = list;

  // Dados de cada arquivo: só relê o que mudou.
  useEffect(() => {
    let current = true;
    void (async () => {
      const found = new Map(entries.filter((e) => e.kind === 'file' && e.path.startsWith(LIBRARY_META_DIR)).map((e) => [e.path, e.modified]));
      const next: Record<string, LibraryMeta | null> = {};
      for (const f of list) {
        const p = metaPath(f.path);
        const modified = found.get(p);
        if (modified === metaSeen.current.get(f.path)) continue;
        if (modified === undefined) next[f.path] = null;
        else {
          const text = await storage.read(p).catch(() => null);
          if (text === null) continue; // tenta de novo na próxima leitura da pasta
          next[f.path] = parseMeta(f.path, text);
        }
        if (!current) return;
        if (modified === undefined) metaSeen.current.delete(f.path);
        else metaSeen.current.set(f.path, modified);
      }
      if (!current || !Object.keys(next).length) return;
      setMetas((m) => {
        const out = { ...m };
        for (const [p, v] of Object.entries(next)) {
          if (v) out[p] = v;
          else delete out[p];
        }
        return out;
      });
    })();
    return () => {
      current = false;
    };
  }, [entries, list, storage]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Texto de dentro dos arquivos, um por vez, em segundo plano.
  const pump = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const failed = new Set<string>(); // não deu para ler agora: tenta na próxima leitura da pasta
    try {
      for (;;) {
        const todo = latest.current.filter((f) => isSearchable(f.path) && indexed.current.get(f.path) !== f.modified && !failed.has(f.path));
        if (!alive.current) return;
        setReading(todo.length);
        const f = todo[0];
        if (!f) return;
        let segments = await cachedText(storage.root, f.path, f.modified);
        if (!segments) {
          const bytes = await storage.readBytes(f.path).catch(() => null);
          if (!bytes) {
            failed.add(f.path);
            continue;
          }
          // Arquivo com senha ou quebrado: fica achável pelo nome.
          // Só guarda o que leu de verdade: uma falha é tentada de novo quando o Ânodo abrir.
          segments = await extract(f.path, bytes).catch(() => null);
          if (segments) await cacheText(storage.root, f.path, f.modified, segments);
          else segments = [];
        }
        if (!alive.current) return;
        content.current.set(f.path, segments);
        indexed.current.set(f.path, f.modified);
        setVersion((v) => v + 1);
      }
    } finally {
      busy.current = false;
      if (alive.current) setReading(0);
    }
  }, [storage]);

  useEffect(() => {
    const here = new Set(list.map((f) => f.path));
    for (const p of content.current.paths()) {
      if (here.has(p)) continue;
      content.current.delete(p);
      indexed.current.delete(p);
      void dropCachedText(storage.root, p);
    }
    void pump();
  }, [list, pump, storage]);

  const files = useMemo<LibraryFile[]>(
    () =>
      list
        .map((e) => ({ path: e.path, modified: e.modified, ...(metas[e.path] ?? parseMeta(e.path, null)) }))
        .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { numeric: true })),
    [list, metas],
  );

  const saveMeta = useCallback(
    async (path: string, m: LibraryMeta) => {
      await storage.write(metaPath(path), serializeMeta(m));
      setMetas((all) => ({ ...all, [path]: m }));
    },
    [storage],
  );

  return { files, saveMeta, content: content.current, version, reading };
}

export type Library = ReturnType<typeof useLibrary>;
