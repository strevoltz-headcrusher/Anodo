import type { CalEvent, Calendar } from './calendar';

// O último estado da Agenda, guardado neste computador (IndexedDB) para aparecer
// sem internet. Não vai para a pasta de notas.

export interface AgendaCache {
  calendars: Calendar[];
  events: CalEvent[];
  at: Date;
}

const STORE = 'agenda';
const KEY = 'ultima';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('anodo-agenda', 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await open();
    const store = db.transaction(STORE, mode).objectStore(STORE);
    return await new Promise<T>((resolve, reject) => {
      const r = fn(store);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return null; // sem cache a Agenda só demora um pouco mais para aparecer
  } finally {
    db?.close();
  }
}

export const loadAgendaCache = () => run<AgendaCache | undefined>('readonly', (s) => s.get(KEY));
export const saveAgendaCache = (c: AgendaCache) => run('readwrite', (s) => s.put(c, KEY));
export const clearAgendaCache = () => run('readwrite', (s) => s.delete(KEY));
