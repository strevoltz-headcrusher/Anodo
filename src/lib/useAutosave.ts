import { useEffect, useMemo, useState } from 'react';
import { Autosaver, type AutosaverEvents, type SaveState } from './autosaver';
import type { Storage } from './storage';

export type { SaveState } from './autosaver';

/** Liga o salvamento automático (autosaver.ts) à nota aberta: grava também ao trocar de nota e ao fechar ou esconder o app. */
export function useAutosave(storage: Storage, path: string | null, events: Omit<AutosaverEvents, 'onState'>) {
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const saver = useMemo(() => new Autosaver(storage), [storage]);
  saver.events = { ...events, onState: setState };

  useEffect(() => {
    saver.open(path);
    setState({ kind: 'idle' });
    return () => {
      void saver.flush();
    };
  }, [path, saver]);

  useEffect(() => {
    const onHide = () => void saver.flush();
    window.addEventListener('beforeunload', onHide);
    window.addEventListener('anodo:guardar', onHide);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('beforeunload', onHide);
      window.removeEventListener('anodo:guardar', onHide);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [saver]);

  return { state, saver };
}
