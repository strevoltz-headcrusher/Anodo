import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClient,
  CalendarError,
  addDays,
  eventKey,
  mergeEvents,
  startOfDay,
  toCalendarError,
  upcomingReminders,
  type CalEvent,
  type Calendar,
  type EventDraft,
} from './calendar';
import { clearAgendaCache, loadAgendaCache, saveAgendaCache } from './agendaCache';
import { createBackend } from './googleBackend';

const VISIBLE_KEY = 'anodo.agendas';
const EVERY = 5 * 60_000;

/** carregando: ainda não se sabe; conectando: esperando a pessoa autorizar no navegador. */
export type AgendaPhase = 'carregando' | 'desconectado' | 'conectando' | 'conectado';

interface Range {
  from: Date;
  to: Date;
}

/** Sempre carregado: cinco semanas para trás e dez para a frente. */
const baseRange = (): Range => ({ from: addDays(startOfDay(new Date()), -35), to: addDays(startOfDay(new Date()), 70) });
const inside = (r: Range, big: Range) => r.from >= big.from && r.to <= big.to;

function loadVisible(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(VISIBLE_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

/** Google Agenda no app inteiro: a tela Agenda, a faixa do diário e os lembretes usam o mesmo estado. */
export function useAgenda() {
  const backend = useMemo(() => createBackend(), []);
  const client = useMemo(() => new CalendarClient(backend), [backend]);
  const [phase, setPhaseState] = useState<AgendaPhase>('carregando');
  const phaseRef = useRef<AgendaPhase>('carregando');
  const setPhase = useCallback((p: AgendaPhase) => {
    phaseRef.current = p;
    setPhaseState(p);
  }, []);
  const [hasClient, setHasClient] = useState(false);
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [visible, setVisible] = useState(loadVisible);
  const [syncedAt, setSyncedAt] = useState<Date | null>(null);
  const [problem, setProblem] = useState<CalendarError | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [tick, setTick] = useState(0);

  const calendarsRef = useRef<Calendar[]>([]);
  const eventsRef = useRef<CalEvent[]>([]);
  const view = useRef<Range | null>(null);
  const writes = useRef(0); // mudanças feitas aqui: uma leitura começada antes delas não vale mais
  const last = useRef(0);

  const putEvents = useCallback((list: CalEvent[]) => {
    eventsRef.current = list;
    setEvents(list);
  }, []);
  const putCalendars = useCallback((list: Calendar[]) => {
    calendarsRef.current = list;
    setCalendars(list);
  }, []);

  const clear = useCallback(() => {
    putEvents([]);
    putCalendars([]);
    setSyncedAt(null);
    void clearAgendaCache();
  }, [putEvents, putCalendars]);

  const load = useCallback(async () => {
    if (phaseRef.current !== 'conectado') return;
    setSyncing(true);
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const started = writes.current;
        const cals = await client.calendars();
        const ranges = [baseRange()];
        if (view.current && !inside(view.current, ranges[0])) ranges.push(view.current);
        let failure: CalendarError | null = null;
        const parts = await Promise.all(
          ranges.map(async (r) => {
            const ok = new Set<string>();
            const fresh: CalEvent[] = [];
            await Promise.all(
              cals.map(async (c) => {
                try {
                  fresh.push(...(await client.list(c, r.from, r.to)));
                  ok.add(c.id);
                } catch (e) {
                  failure = toCalendarError(e);
                }
              }),
            );
            return { r, ok, fresh };
          }),
        );
        if (phaseRef.current !== 'conectado') return; // desconectou no meio
        if (started !== writes.current) continue;
        const known = new Set(cals.map((c) => c.id));
        let next = eventsRef.current.filter((e) => known.has(e.calendarId));
        for (const p of parts) next = mergeEvents(next, p.fresh, p.r.from, p.r.to, p.ok);
        putCalendars(cals);
        putEvents(next);
        if (failure) throw failure;
        const now = new Date();
        last.current = now.getTime();
        setSyncedAt(now);
        setProblem(null);
        void saveAgendaCache({ calendars: cals, events: next, at: now });
        return;
      }
    } catch (e) {
      const err = toCalendarError(e);
      if (err.kind === 'login') setPhase('desconectado');
      setProblem(err);
    } finally {
      setSyncing(false);
    }
  }, [client, putCalendars, putEvents, setPhase]);

  // Uma leitura por vez; quem pede no meio espera a próxima.
  const running = useRef<Promise<void> | null>(null);
  const queued = useRef<Promise<void> | null>(null);
  const refresh = useCallback((): Promise<void> => {
    const start = (): Promise<void> => {
      queued.current = null;
      const p = load().finally(() => {
        if (running.current === p) running.current = null;
      });
      running.current = p;
      return p;
    };
    if (!running.current) return start();
    queued.current ??= running.current.then(start);
    return queued.current;
  }, [load]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const s = await backend.status();
        if (!alive) return;
        setHasClient(s.hasClient);
        if (!s.connected) return setPhase('desconectado');
        const cached = await loadAgendaCache();
        if (!alive) return;
        if (cached && !eventsRef.current.length) {
          putCalendars(cached.calendars);
          putEvents(cached.events);
          setSyncedAt(cached.at);
        }
        setPhase('conectado');
        await refresh();
      } catch (e) {
        if (!alive) return;
        setProblem(toCalendarError(e));
        setPhase('desconectado');
      }
    })();
    const t = window.setInterval(() => {
      setTick((n) => n + 1);
      void refresh();
    }, EVERY);
    const onFocus = () => Date.now() - last.current > 60_000 && void refresh();
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    return () => {
      alive = false;
      window.clearInterval(t);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
    };
  }, [backend, refresh, putCalendars, putEvents, setPhase]);

  /** A tela mostra este intervalo: carrega se estiver fora do que já veio. */
  const showRange = useCallback(
    (from: Date, to: Date) => {
      const same = view.current && view.current.from.getTime() === from.getTime() && view.current.to.getTime() === to.getTime();
      view.current = { from, to };
      if (!same && !inside(view.current, baseRange())) void refresh();
    },
    [refresh],
  );

  const connect = useCallback(
    async (c?: { id: string; secret: string }) => {
      setPhase('conectando');
      setProblem(null);
      try {
        await backend.connect(c);
        setHasClient(true);
        // Pode ser outra conta: não mistura com o que estava guardado.
        clear();
        setPhase('conectado');
        await refresh();
      } catch (e) {
        const err = toCalendarError(e);
        setPhase('desconectado');
        if (err.kind !== 'cancelado') setProblem(err);
      }
    },
    [backend, clear, refresh, setPhase],
  );

  const disconnect = useCallback(
    async (forget: boolean) => {
      await backend.disconnect(forget);
      setPhase('desconectado');
      setProblem(null);
      if (forget) setHasClient(false);
      clear();
    },
    [backend, clear, setPhase],
  );

  const calendarOf = useCallback((id: string): Calendar => {
    const c = calendarsRef.current.find((x) => x.id === id);
    if (!c) throw new CalendarError('erro', 'esta agenda não está mais na sua conta');
    return c;
  }, []);

  /** Faz a mudança no Google e recarrega. Se falhar, a tela volta ao que está no Google. */
  const write = useCallback(
    async <T,>(op: () => Promise<T>): Promise<T> => {
      try {
        return await op();
      } catch (e) {
        const err = toCalendarError(e);
        if (err.kind === 'login') {
          setPhase('desconectado');
          setProblem(err);
        }
        throw err;
      } finally {
        writes.current++;
        void refresh();
      }
    },
    [refresh, setPhase],
  );

  const create = useCallback(
    (d: EventDraft) =>
      write(async () => {
        const e = await client.create(calendarOf(d.calendarId), d);
        putEvents([...eventsRef.current, e]);
        return e;
      }),
    [write, client, calendarOf, putEvents],
  );

  const update = useCallback(
    async (e: CalEvent, d: EventDraft, scope: 'este' | 'todos' = 'este') => {
      const before = eventsRef.current;
      // Mostra no lugar novo na hora, sem esperar a resposta.
      const key = eventKey(e);
      putEvents(before.map((x) => (eventKey(x) === key ? { ...x, title: d.title.trim(), start: d.start, end: d.end, allDay: d.allDay, location: d.location.trim(), reminders: d.reminders } : x)));
      try {
        await write(() => client.update(calendarOf(e.calendarId), e, d, scope));
      } catch (err) {
        putEvents(eventsRef.current.map((x) => (eventKey(x) === key ? e : x)));
        throw err;
      }
    },
    [write, client, calendarOf, putEvents],
  );

  const remove = useCallback(
    (e: CalEvent, scope: 'este' | 'todos' = 'este') =>
      write(async () => {
        await client.remove(e, scope);
        putEvents(eventsRef.current.filter((x) => eventKey(x) !== eventKey(e) && !(scope === 'todos' && e.seriesId && x.seriesId === e.seriesId)));
      }),
    [write, client, putEvents],
  );

  const isVisible = useCallback((c: Calendar) => visible[c.id] ?? c.selected, [visible]);
  const toggleCalendar = useCallback((c: Calendar) => {
    setVisible((v) => {
      const next = { ...v, [c.id]: !(v[c.id] ?? c.selected) };
      localStorage.setItem(VISIBLE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const shown = useMemo(() => {
    const on = new Set(calendars.filter(isVisible).map((c) => c.id));
    return events.filter((e) => on.has(e.calendarId));
  }, [events, calendars, isVisible]);

  // Os avisos seguem o que está na tela: agenda escondida não avisa.
  useEffect(() => {
    if (phase === 'carregando' || phase === 'conectando') return;
    void backend.setReminders(phase === 'conectado' ? upcomingReminders(shown, calendars) : []).catch(() => undefined);
  }, [backend, shown, calendars, phase, tick]);

  return {
    phase,
    hasClient,
    calendars,
    events: shown,
    allEvents: events,
    isVisible,
    toggleCalendar,
    syncedAt,
    syncing,
    problem,
    refresh,
    showRange,
    connect,
    cancelConnect: () => backend.cancel(),
    disconnect,
    create,
    update,
    remove,
    openLink: (url: string) => backend.open(url),
  };
}

export type Agenda = ReturnType<typeof useAgenda>;
