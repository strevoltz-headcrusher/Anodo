import { useCallback, useEffect, useRef, useState } from 'react';
import type { Storage } from './storage';

export type SaveState = { kind: 'idle' } | { kind: 'pending' } | { kind: 'saved'; at: Date } | { kind: 'error'; message: string };

/**
 * Salva sozinho depois de uma pausa curta na digitação, e na hora ao trocar
 * de nota ou fechar o app. É o que acaba com as notas "sem salvar".
 */
export function useAutosave(storage: Storage, path: string | null, onSaved?: (path: string, text: string) => void, delay = 700) {
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const pending = useRef<{ path: string; text: string } | null>(null);
  const timer = useRef<number | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const flush = useCallback(async () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    try {
      await storage.write(job.path, job.text);
      setState({ kind: 'saved', at: new Date() });
      onSavedRef.current?.(job.path, job.text);
    } catch (e) {
      // Devolve para a fila para tentar de novo na próxima alteração.
      pending.current ??= job;
      setState({ kind: 'error', message: String(e) });
    }
  }, [storage]);

  const change = useCallback(
    (text: string) => {
      if (!path) return;
      pending.current = { path, text };
      setState({ kind: 'pending' });
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), delay);
    },
    [path, flush, delay],
  );

  // Trocou de nota: grava o que ficou da anterior.
  useEffect(() => {
    setState({ kind: 'idle' });
    return () => {
      void flush();
    };
  }, [path, flush]);

  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener('beforeunload', onHide);
    window.addEventListener('anodo:guardar', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      window.removeEventListener('anodo:guardar', onHide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flush]);

  return { state, change, flush };
}
