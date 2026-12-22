import { useCallback, useEffect, useRef } from 'react';
import type { Storage } from './storage';
import { saveVersion, type Version } from './history';

export const IDLE_MS = 2 * 60_000; // 2 minutos sem mexer
export const MAX_MS = 10 * 60_000; // no máximo uma versão a cada 10 minutos digitando

interface State {
  path: string | null;
  /** Texto da nota quando foi aberta (vira a primeira versão se ainda não houver). */
  base: string | null;
  latest: string;
  dirty: boolean;
  lastSnapAt: number;
  timer: number | null;
}

/**
 * Decide quando guardar uma versão da nota aberta: depois de 2 minutos sem mexer,
 * ao trocar de nota, ao esconder ou fechar o app, e no máximo a cada 10 minutos
 * enquanto se digita sem parar. As versões iguais à anterior são ignoradas.
 */
export function useHistory(storage: Storage, onVersion?: (path: string, v: Version) => void) {
  const st = useRef<State>({ path: null, base: null, latest: '', dirty: false, lastSnapAt: 0, timer: null });
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const onVersionRef = useRef(onVersion);
  onVersionRef.current = onVersion;

  const enqueue = useCallback(
    (path: string, text: string) => {
      const job = queue.current.then(async () => {
        const v = await saveVersion(storage, path, text);
        if (v) onVersionRef.current?.(path, v);
      });
      queue.current = job.catch(() => undefined);
      return job.catch(() => undefined);
    },
    [storage],
  );

  /** Durante um renomear/mover, segura a primeira versão para ela não cair no caminho antigo. */
  const paused = useRef(false);
  const pause = useCallback((on: boolean) => {
    paused.current = on;
  }, []);

  const clearTimer = () => {
    if (st.current.timer !== null) window.clearTimeout(st.current.timer);
    st.current.timer = null;
  };

  /** Guarda agora o que estiver pendente da nota aberta. */
  const flush = useCallback(() => {
    clearTimer();
    const s = st.current;
    if (!s.path || !s.dirty) return queue.current;
    s.dirty = false;
    s.lastSnapAt = Date.now();
    return enqueue(s.path, s.latest);
  }, [enqueue]);

  /** A nota foi aberta (ou recarregada depois de restaurar). */
  const loaded = useCallback(
    (path: string | null, text: string | null) => {
      void flush();
      st.current = { path, base: text, latest: text ?? '', dirty: false, lastSnapAt: 0, timer: null };
    },
    [flush],
  );

  /** O texto mudou no editor. */
  const edited = useCallback(
    (text: string) => {
      const s = st.current;
      if (!s.path) return;
      if (s.base !== null && !paused.current) {
        // Primeira mudança desde que abriu: guarda como estava antes (se já não for a última versão).
        void enqueue(s.path, s.base);
        s.base = null;
        s.lastSnapAt = Date.now();
      }
      s.latest = text;
      s.dirty = true;
      clearTimer();
      if (Date.now() - s.lastSnapAt >= MAX_MS) void flush();
      else s.timer = window.setTimeout(() => void flush(), IDLE_MS);
    },
    [enqueue, flush],
  );

  /** A nota aberta (ou a pasta dela) mudou de lugar: o que vier depois vai para o caminho novo. */
  const moved = useCallback((from: string, to: string | null) => {
    const s = st.current;
    if (!s.path || !(s.path === from || s.path.startsWith(from + '/'))) return;
    if (to === null) {
      clearTimer();
      st.current = { path: null, base: null, latest: '', dirty: false, lastSnapAt: 0, timer: null };
    } else s.path = to + s.path.slice(from.length);
  }, []);

  // Esconder o app (ir para a bandeja) ou fechar: guarda o que estiver pendente.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    const onUnload = () => void flush();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('anodo:guardar', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('anodo:guardar', onUnload);
      void flush();
    };
  }, [flush]);

  return { loaded, edited, flush, moved, pause };
}
