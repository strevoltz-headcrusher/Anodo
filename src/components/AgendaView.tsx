import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent } from 'react';
import {
  NEW_EVENT_REMINDER,
  addDays,
  changesDay,
  dateKey,
  draftOf,
  eidOf,
  eventKey,
  eventsOn,
  layoutDay,
  moveEvent,
  patchBody,
  plainText,
  startOfDay,
  startOfWeek,
  toCalendarError,
  type CalEvent,
  type Calendar,
  type EventDraft,
  type Guest,
} from '../lib/calendar';
import { dueGroup, setTaskDone, type DueTask } from '../lib/dueTasks';
import { linkEvent, unlinkEvent, whenText } from '../lib/eventNotes';
import type { Agenda } from '../lib/useAgenda';
import type { Vault } from '../lib/useVault';
import { formatDate, formatTime, noteTitle } from '../lib/vault';
import { AgendaConnect } from './AgendaConnect';
import { NotePicker } from './CaptureCenter';
import { ConfirmDialog, Modal } from './Dialogs';
import { EventForm, reminderLabel } from './EventForm';
import { Icon } from './icons';

type Mode = 'dia' | 'semana' | 'mes';
const MODE_KEY = 'anodo.agendaVisao';
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const LONG = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const HOUR = 48; // altura de uma hora na visão do dia, em pixels
const ANSWERS: Record<Guest['status'], string> = { sim: 'vai', nao: 'não vai', talvez: 'talvez', pendente: 'sem resposta' };

const errText = (e: unknown) => toCalendarError(e).message;

interface Props {
  agenda: Agenda;
  vault: Vault;
  notify: (msg: string, ms?: number) => void;
  /** Evento a mostrar (clique no link de uma nota). */
  target: string | null;
  onTargetDone: () => void;
  onOpenNote: (path: string) => void;
  onCreateNote: (e: CalEvent) => Promise<void>;
}

type Ask =
  | { kind: 'mudar'; event: CalEvent; draft: EventDraft }
  | { kind: 'excluir'; event: CalEvent }
  | { kind: 'desconectar' }
  | null;

/** Dias mostrados em cada visão. */
function rangeOf(mode: Mode, day: Date): { from: Date; days: number } {
  if (mode === 'dia') return { from: startOfDay(day), days: 1 };
  if (mode === 'semana') return { from: startOfWeek(day), days: 7 };
  const from = startOfWeek(new Date(day.getFullYear(), day.getMonth(), 1));
  const last = new Date(day.getFullYear(), day.getMonth() + 1, 0);
  const span = Math.round((startOfDay(last).getTime() - from.getTime()) / 86_400_000) + 1;
  return { from, days: Math.ceil(span / 7) * 7 };
}

function rangeTitle(mode: Mode, day: Date): string {
  if (mode === 'dia') return `${LONG[day.getDay()]}, ${day.getDate()} de ${MONTHS[day.getMonth()]} de ${day.getFullYear()}`;
  if (mode === 'mes') return `${MONTHS[day.getMonth()]} de ${day.getFullYear()}`;
  const a = startOfWeek(day);
  const b = addDays(a, 6);
  const tail = `${b.getDate()} de ${MONTHS[b.getMonth()]} de ${b.getFullYear()}`;
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} a ${tail}`;
  return `${a.getDate()} de ${MONTHS[a.getMonth()]}${a.getFullYear() === b.getFullYear() ? '' : ` de ${a.getFullYear()}`} a ${tail}`;
}

export function AgendaView({ agenda, vault, notify, target, onTargetDone, onOpenNote, onCreateNote }: Props) {
  const [mode, setModeState] = useState<Mode>(() => {
    const m = localStorage.getItem(MODE_KEY);
    return m === 'dia' || m === 'mes' ? m : 'semana';
  });
  const [day, setDay] = useState(() => startOfDay(new Date()));
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<{ event: CalEvent | null; draft: EventDraft } | null>(null);
  const [ask, setAsk] = useState<Ask>(null);
  const [linking, setLinking] = useState<CalEvent | null>(null);
  const [options, setOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const { events, calendars, phase, showRange } = agenda;
  const connected = phase === 'conectado';

  const setMode = (m: Mode) => {
    localStorage.setItem(MODE_KEY, m);
    setModeState(m);
  };

  const { from, days } = useMemo(() => rangeOf(mode, day), [mode, day]);
  const list = useMemo(() => Array.from({ length: days }, (_, i) => addDays(from, i)), [from, days]);
  useEffect(() => showRange(from, addDays(from, days)), [from, days, showRange]);

  const event = events.find((e) => eventKey(e) === selected) ?? null;
  const colors = useMemo(() => new Map(calendars.map((c) => [c.id, c.color])), [calendars]);
  const writable = useMemo(() => calendars.filter((c) => c.writable), [calendars]);

  // Clique no link do evento dentro de uma nota.
  const allEvents = agenda.allEvents;
  useEffect(() => {
    // Espera a primeira leitura: antes dela não dá para dizer que o evento não existe.
    if (!target || phase === 'carregando' || (phase === 'conectado' && !agenda.syncedAt && !agenda.problem)) return;
    const e = allEvents.find((x) => eidOf(x.link) === target);
    if (e) {
      setDay(startOfDay(e.start));
      setSelected(eventKey(e));
      if (!events.includes(e)) notify('Este evento está numa agenda escondida. Mostre a agenda dele em Opções.', 6000);
    } else {
      notify(phase === 'conectado' ? 'Este evento está fora do período carregado ou foi excluído. Abri no Google Agenda.' : 'A Agenda não está conectada. Abri o evento no Google Agenda.', 6000);
      void agenda.openLink(`https://www.google.com/calendar/event?eid=${target}`).catch(() => undefined);
    }
    onTargetDone();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, phase, agenda.syncedAt, agenda.problem]);

  const go = (n: number) => setDay((d) => (mode === 'mes' ? new Date(d.getFullYear(), d.getMonth() + n, 1) : addDays(d, n * (mode === 'semana' ? 7 : 1))));

  const run = async (op: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await op();
      if (done) notify(done);
    } catch (e) {
      const err = toCalendarError(e);
      notify(err.kind === 'rede' ? 'Sem conexão com o Google Agenda. Nada foi mudado.' : `Não deu certo: ${err.message}.`, 7000);
    } finally {
      setBusy(false);
    }
  };

  const newEvent = (start?: Date) => {
    const home = writable.find((c) => c.primary) ?? writable[0];
    if (!home) {
      notify('Nenhuma agenda desta conta aceita eventos novos.');
      return;
    }
    let s = start;
    if (!s) {
      const today = dateKey(day) === dateKey(new Date()) || (mode !== 'dia' && list.some((d) => dateKey(d) === dateKey(new Date())));
      const base = today ? new Date() : day;
      s = new Date(base.getFullYear(), base.getMonth(), base.getDate(), today ? Math.min(22, new Date().getHours() + 1) : 9);
    }
    setForm({
      event: null,
      draft: { calendarId: home.id, title: '', start: s, end: new Date(s.getTime() + 3_600_000), allDay: false, location: '', description: '', reminders: [NEW_EVENT_REMINDER] },
    });
  };

  const saveForm = (d: EventDraft) => {
    const f = form;
    setForm(null);
    if (!f) return;
    if (!f.event) {
      void run(async () => {
        const e = await agenda.create(d);
        setDay(startOfDay(e.start));
        setSelected(eventKey(e));
        if (!agenda.isVisible(calendars.find((c) => c.id === e.calendarId)!)) notify('Evento criado numa agenda escondida.');
      }, 'Evento criado');
    } else change(f.event, d);
  };

  /** Mudança num evento: com convidados ou repetido, pergunta antes. */
  const change = (e: CalEvent, draft: EventDraft) => {
    if (!Object.keys(patchBody(e, draft)).length) return;
    if (e.guests.length || e.seriesId) setAsk({ kind: 'mudar', event: e, draft });
    else void run(() => agenda.update(e, draft), 'Evento atualizado');
  };

  const drop = (e: CalEvent, to: Date, minutes?: number) => {
    if (!e.editable) {
      notify('Este evento não pode ser mudado por aqui. Só quem criou pode mudar.');
      return;
    }
    const d = moveEvent(e, to, minutes);
    if (d.start.getTime() !== e.start.getTime()) change(e, d);
  };

  const find = useCallback((key: string) => events.find((x) => eventKey(x) === key), [events]);
  const select = (e: CalEvent) => setSelected(eventKey(e));
  const colorOf = (e: CalEvent) => colors.get(e.calendarId) ?? 'var(--accent)';

  const status = agenda.problem ? (
    <span className="ag-status warn" title={agenda.problem.message}>
      {agenda.problem.kind === 'rede' ? 'Sem conexão' : 'Erro ao atualizar'}
      {agenda.syncedAt && ` · mostrando ${dateKey(agenda.syncedAt) === dateKey(new Date()) ? '' : `${formatDate(agenda.syncedAt)}, `}${formatTime(agenda.syncedAt)}`}
    </span>
  ) : (
    <span className="ag-status ok" title={agenda.syncedAt ? `Atualizado às ${formatTime(agenda.syncedAt)}` : undefined}>
      <Icon.check /> {agenda.syncedAt ? 'Google Agenda conectado' : 'Carregando…'}
    </span>
  );

  return (
    <div className="page">
      <header className="page-head ag-head">
        <h1>Agenda</h1>
        {connected && (
          <>
            <div className="ag-nav">
              <button className="ghost small" aria-label="Anterior" onClick={() => go(-1)}>
                ‹
              </button>
              <button className="small" onClick={() => setDay(startOfDay(new Date()))}>
                Hoje
              </button>
              <button className="ghost small" aria-label="Próximo" onClick={() => go(1)}>
                ›
              </button>
            </div>
            <strong className="ag-range" aria-live="polite">
              {rangeTitle(mode, day)}
            </strong>
            <div className="segmented ag-modes" role="radiogroup" aria-label="Visão">
              {(['dia', 'semana', 'mes'] as const).map((m) => (
                <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>
                  {m === 'mes' ? 'Mês' : m === 'dia' ? 'Dia' : 'Semana'}
                </button>
              ))}
            </div>
            <span className="spacer" />
            {status}
            <button className="ghost small" onClick={() => setOptions(true)}>
              Opções
            </button>
            <button className="primary" disabled={busy} onClick={() => newEvent()}>
              Novo evento
            </button>
          </>
        )}
      </header>

      <div className="ag-body">
        <div className="ag-main">
          {phase === 'carregando' && <p className="muted">Abrindo a Agenda…</p>}
          {(phase === 'desconectado' || phase === 'conectando') && <AgendaConnect agenda={agenda} notify={notify} />}
          {connected && mode === 'dia' && <DayGrid day={day} events={events} selected={selected} colorOf={colorOf} onSelect={select} onNew={newEvent} onMove={(e, m) => drop(e, day, m)} />}
          {connected && mode !== 'dia' && (
            <DayCells mode={mode} month={day.getMonth()} days={list} events={events} selected={selected} colorOf={colorOf} onSelect={select} onNew={(d) => newEvent(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9))} onDay={(d) => { setDay(d); setMode('dia'); }} onDrop={(key, d) => { const e = find(key); if (e) drop(e, d); }} />
          )}
          {phase !== 'carregando' && <TaskList vault={vault} notify={notify} onOpenNote={onOpenNote} />}
        </div>

        {event && connected && (
          <EventPanel
            event={event}
            calendar={calendars.find((c) => c.id === event.calendarId)}
            notes={vault.eventNotes.get(eidOf(event.link) ?? '') ?? []}
            busy={busy}
            onClose={() => setSelected(null)}
            onEdit={() => setForm({ event, draft: draftOf(event) })}
            onDelete={() => setAsk({ kind: 'excluir', event })}
            onGoogle={() => void agenda.openLink(event.link).catch((e) => notify(errText(e)))}
            onOpenNote={onOpenNote}
            onCreateNote={() => void run(() => onCreateNote(event))}
            onLinkNote={() => setLinking(event)}
            onUnlink={(path) => void run(() => vault.rewriteNote(path, (t) => unlinkEvent(t, eidOf(event.link) ?? '')), 'Ligação desfeita. A nota continua no lugar dela.')}
          />
        )}
      </div>

      {form && (
        <EventForm
          title={form.event ? 'Editar evento' : 'Novo evento'}
          initial={form.draft}
          calendars={writable}
          existing={!!form.event}
          onSave={saveForm}
          onClose={() => setForm(null)}
        />
      )}
      {linking && (
        <NotePicker
          vault={vault}
          title={`Ligar uma nota a "${linking.title}"`}
          onPick={(path) => {
            const e = linking;
            setLinking(null);
            if (!path) return;
            if (!path.toLowerCase().endsWith('.md')) {
              notify('Só notas .md podem ser ligadas. Abra o .txt e use Converter para nota .md.', 6000);
              return;
            }
            void run(() => vault.rewriteNote(path, (t) => linkEvent(t, e)), `"${noteTitle(path)}" ligada ao evento`);
          }}
        />
      )}
      {ask && ask.kind !== 'desconectar' && (
        <ChangeDialog
          ask={ask}
          onClose={() => setAsk(null)}
          onConfirm={(scope) => {
            const a = ask;
            setAsk(null);
            if (a.kind === 'mudar') void run(() => agenda.update(a.event, a.draft, scope), scope === 'todos' ? 'Todos os eventos da série atualizados' : 'Evento atualizado');
            else void run(() => agenda.remove(a.event, scope), 'Evento excluído. As notas ligadas a ele continuam.');
          }}
        />
      )}
      {ask?.kind === 'desconectar' && (
        <ConfirmDialog
          title="Desconectar o Google Agenda?"
          text="Os eventos saem deste PC e os lembretes param. Nada é apagado no Google nem nas suas notas."
          confirmLabel="Desconectar"
          onClose={() => setAsk(null)}
          onConfirm={() => {
            setAsk(null);
            setSelected(null);
            void run(() => agenda.disconnect(false), 'Google Agenda desconectado');
          }}
        />
      )}
      {options && (
        <Modal title="Opções da Agenda" onClose={() => setOptions(false)}>
          <strong className="small">Agendas mostradas</strong>
          <p className="muted small">Uma agenda escondida também não manda lembretes neste PC.</p>
          <div className="ag-cals">
            {calendars.map((c) => (
              <label key={c.id} className="check-row">
                <input type="checkbox" checked={agenda.isVisible(c)} onChange={() => agenda.toggleCalendar(c)} />
                <span className="ag-dot" style={{ background: c.color }} />
                <span>
                  {c.name}
                  {!c.writable && <span className="muted small"> · só leitura</span>}
                </span>
              </label>
            ))}
          </div>
          <div className="actions end">
            <button
              className="danger-outline"
              onClick={() => {
                setOptions(false);
                setAsk({ kind: 'desconectar' });
              }}
            >
              Desconectar
            </button>
            <button onClick={() => void agenda.refresh()} disabled={agenda.syncing}>
              {agenda.syncing ? 'Atualizando…' : 'Atualizar agora'}
            </button>
            <button className="primary" onClick={() => setOptions(false)}>
              Fechar
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const chipStyle = (color: string) => ({ '--ev': color }) as CSSProperties;

interface CellsProps {
  mode: Mode;
  month: number;
  days: Date[];
  events: CalEvent[];
  selected: string | null;
  colorOf: (e: CalEvent) => string;
  onSelect: (e: CalEvent) => void;
  onNew: (d: Date) => void;
  onDay: (d: Date) => void;
  onDrop: (key: string, d: Date) => void;
}

const MONTH_MAX = 3;

/** Semana e mês: um quadro por dia. Arrastar um evento muda o dia e mantém a hora. */
function DayCells({ mode, month, days, events, selected, colorOf, onSelect, onNew, onDay, onDrop }: CellsProps) {
  const [over, setOver] = useState<string | null>(null);
  const today = dateKey(new Date());
  const isMonth = mode === 'mes';
  const dropOn = (e: DragEvent, d: Date) => {
    e.preventDefault();
    setOver(null);
    const key = e.dataTransfer.getData('text/anodo-evento');
    if (key) onDrop(key, d);
  };
  return (
    <div className="ag-cells-wrap">
    <div className={`ag-cells${isMonth ? ' month' : ''}`}>
      {isMonth && days.slice(0, 7).map((d) => <span key={d.getDay()} className="ag-week-name">{SHORT[d.getDay()]}</span>)}
      {days.map((d) => {
        const k = dateKey(d);
        const all = eventsOn(events, d);
        const shown = isMonth && all.length > MONTH_MAX + 1 ? all.slice(0, MONTH_MAX) : all;
        const cls = ['ag-cell', k === today ? 'today' : '', isMonth && d.getMonth() !== month ? 'out' : '', over === k ? 'over' : ''].filter(Boolean).join(' ');
        return (
          <div
            key={k}
            className={cls}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('text/anodo-evento')) return;
              e.preventDefault();
              setOver(k);
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver((o) => (o === k ? null : o))}
            onDrop={(e) => dropOn(e, d)}
            onDoubleClick={(e) => e.target === e.currentTarget && onNew(d)}
          >
            <div className="ag-cell-head">
              <button className="ag-day-name" title="Ver este dia por hora" onClick={() => onDay(d)}>
                {isMonth ? d.getDate() : `${SHORT[d.getDay()]} ${d.getDate()}`}
                {!isMonth && k === today && <span className="ag-today-word"> · hoje</span>}
              </button>
              <button className="ag-add" aria-label={`Novo evento em ${formatDate(d)}`} title="Novo evento neste dia" onClick={() => onNew(d)}>
                +
              </button>
            </div>
            {shown.map((e) => (
              <button
                key={eventKey(e)}
                draggable={e.editable}
                className={`ag-ev${selected === eventKey(e) ? ' selected' : ''}${e.declined ? ' declined' : ''}${e.end < new Date() ? ' past' : ''}`}
                style={chipStyle(colorOf(e))}
                title={`${whenText(e)} · ${e.title}`}
                onClick={() => onSelect(e)}
                onDragStart={(ev) => {
                  ev.dataTransfer.setData('text/anodo-evento', eventKey(e));
                  ev.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => setOver(null)}
              >
                {!e.allDay && dateKey(e.start) === k && <b>{formatTime(e.start)}</b>} {e.title}
              </button>
            ))}
            {all.length > shown.length && (
              <button className="ghost small ag-more" onClick={() => onDay(d)}>
                +{all.length - shown.length} eventos
              </button>
            )}
          </div>
        );
      })}
    </div>
    </div>
  );
}

interface GridProps {
  day: Date;
  events: CalEvent[];
  selected: string | null;
  colorOf: (e: CalEvent) => string;
  onSelect: (e: CalEvent) => void;
  onNew: (start: Date) => void;
  onMove: (e: CalEvent, minutes: number) => void;
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Um dia por hora. Arrastar para cima ou para baixo muda a hora, de 15 em 15 minutos. */
function DayGrid({ day, events, selected, colorOf, onSelect, onNew, onMove }: GridProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const drag = useRef<{ key: string; y: number; top: number; moved: boolean } | null>(null);
  const [ghost, setGhost] = useState<{ key: string; top: number } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const slots = useMemo(() => layoutDay(events, day), [events, day]);
  const wholeDay = useMemo(() => eventsOn(events, day).filter((e) => e.allDay), [events, day]);
  const isToday = dateKey(day) === dateKey(now);
  const first = slots[0]?.top;

  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  // Abre na parte do dia que interessa: agora, ou o primeiro evento.
  useLayoutEffect(() => {
    const from = isToday ? Math.min(new Date().getHours() * 60 - 60, first ?? 1440) : Math.min(first ?? 480, 480);
    if (scroll.current) scroll.current.scrollTop = Math.max(0, (from / 60) * HOUR - 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

  const minutesAt = (d: { y: number; top: number }, y: number) => Math.max(0, Math.min(1425, Math.round((d.top + ((y - d.y) / HOUR) * 60) / 15) * 15));
  const down = (e: PointerEvent<HTMLButtonElement>, ev: CalEvent, top: number) => {
    // Evento que começou ontem não se arrasta por aqui: a hora mostrada não é a dele.
    if (e.button !== 0 || !ev.editable || dateKey(ev.start) !== dateKey(day)) return;
    drag.current = { key: eventKey(ev), y: e.clientY, top, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || (!d.moved && Math.abs(e.clientY - d.y) < 5)) return;
    d.moved = true;
    setGhost({ key: d.key, top: minutesAt(d, e.clientY) });
  };
  const suppressClick = useRef(false);
  const up = (e: PointerEvent, ev: CalEvent) => {
    const d = drag.current;
    drag.current = null;
    setGhost(null);
    if (!d?.moved) return;
    suppressClick.current = true;
    window.setTimeout(() => (suppressClick.current = false));
    const m = minutesAt(d, e.clientY);
    if (m !== d.top) onMove(ev, m);
  };

  return (
    <div className="ag-day">
      {wholeDay.length > 0 && (
        <div className="ag-whole">
          <span className="muted small">Dia inteiro</span>
          {wholeDay.map((e) => (
            <button key={eventKey(e)} className={`ag-ev${selected === eventKey(e) ? ' selected' : ''}`} style={chipStyle(colorOf(e))} onClick={() => onSelect(e)}>
              {e.title}
            </button>
          ))}
        </div>
      )}
      <div className="ag-hours" ref={scroll}>
        <div
          className="ag-hours-in"
          style={{ height: 24 * HOUR }}
          title="Duplo clique cria um evento nesta hora"
          onDoubleClick={(e) => {
            if (e.target !== e.currentTarget) return;
            const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
            const m = Math.min(1410, Math.floor((y / HOUR) * 2) * 30);
            onNew(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, m));
          }}
        >
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="ag-hour" style={{ top: h * HOUR }}>
              {hhmm(h * 60)}
            </span>
          ))}
          {isToday && <span className="ag-now" style={{ top: ((now.getHours() * 60 + now.getMinutes()) / 60) * HOUR }} />}
          <div className="ag-slots">
            {slots.map(({ event: e, top, height, col, cols }) => {
              const key = eventKey(e);
              const t = ghost?.key === key ? ghost.top : top;
              const length = Math.round((e.end.getTime() - e.start.getTime()) / 60_000);
              return (
                <button
                  key={key}
                  className={`ag-ev ag-slot${selected === key ? ' selected' : ''}${e.declined ? ' declined' : ''}${ghost?.key === key ? ' dragging' : ''}`}
                  style={{ ...chipStyle(colorOf(e)), top: (t / 60) * HOUR, height: (height / 60) * HOUR - 2, left: `${(col / cols) * 100}%`, width: `calc(${100 / cols}% - 4px)` }}
                  title={`${whenText(e)} · ${e.title}`}
                  onPointerDown={(p) => down(p, e, top)}
                  onPointerMove={move}
                  onPointerUp={(p) => up(p, e)}
                  onPointerCancel={() => {
                    drag.current = null;
                    setGhost(null);
                  }}
                  onClick={() => !suppressClick.current && onSelect(e)}
                >
                  <b>{ghost?.key === key ? `${hhmm(t)} a ${hhmm((t + length) % 1440)}` : `${formatTime(e.start)} a ${formatTime(e.end)}`}</b> {e.title}
                  {e.location && height >= 45 && <span className="ag-where">{e.location}</span>}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

interface PanelProps {
  event: CalEvent;
  calendar?: Calendar;
  notes: { path: string; title: string }[];
  busy: boolean;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onGoogle: () => void;
  onOpenNote: (path: string) => void;
  onCreateNote: () => void;
  onLinkNote: () => void;
  onUnlink: (path: string) => void;
}

function EventPanel({ event: e, calendar, notes, busy, onClose, onEdit, onDelete, onGoogle, onOpenNote, onCreateNote, onLinkNote, onUnlink }: PanelProps) {
  const minutes = e.reminders ?? (e.allDay ? [] : (calendar?.defaultReminders ?? []));
  const text = plainText(e.description);
  return (
    <aside className="ag-panel" aria-label="Evento selecionado">
      <div className="ag-panel-head">
        <strong className="ag-panel-title">{e.title}</strong>
        <button className="ghost small" aria-label="Fechar o evento" onClick={onClose}>
          ✕
        </button>
      </div>
      <span className="ag-panel-when">{whenText(e)}</span>
      {calendar && (
        <span className="small muted ag-panel-cal">
          <span className="ag-dot" style={{ background: calendar.color }} /> {calendar.name}
          {e.seriesId && ' · se repete'}
        </span>
      )}
      {e.location && <span>{e.location}</span>}
      {text && <p className="ag-desc">{text}</p>}
      {e.guests.length > 0 && (
        <div className="ag-guests">
          <strong className="small">Convidados</strong>
          {e.guests.slice(0, 8).map((g, i) => (
            <span key={i} className="small">
              {g.name} <span className="muted">· {ANSWERS[g.status]}</span>
            </span>
          ))}
          {e.guests.length > 8 && <span className="small muted">e mais {e.guests.length - 8}</span>}
        </div>
      )}
      <hr />
      <strong className="small">Notas vinculadas</strong>
      {notes.map((n) => (
        <div key={n.path} className="ag-note">
          <button className="link" onClick={() => onOpenNote(n.path)}>
            {n.title}
          </button>
          <button className="ghost small" aria-label={`Desligar ${n.title}`} title="Desfazer a ligação. A nota não é apagada." onClick={() => onUnlink(n.path)}>
            ✕
          </button>
        </div>
      ))}
      <div className="actions">
        <button className="small" disabled={busy || !eidOf(e.link)} onClick={onCreateNote}>
          Criar nota
        </button>
        <button className="small" disabled={busy || !eidOf(e.link)} onClick={onLinkNote}>
          Ligar nota que já existe
        </button>
      </div>
      <hr />
      <strong className="small">Lembrete</strong>
      <span className="small">{minutes.length ? `Aviso no Windows e no celular: ${[...minutes].sort((a, b) => a - b).map(reminderLabel).join(' e ').toLowerCase()}` : 'Sem lembrete'}</span>
      <hr />
      <div className="actions">
        {e.editable && (
          <>
            <button className="small" disabled={busy} onClick={onEdit}>
              Editar
            </button>
            <button className="small danger-text" disabled={busy} onClick={onDelete}>
              Excluir
            </button>
          </>
        )}
        {e.link && (
          <button className="ghost small" onClick={onGoogle}>
            Abrir no Google
          </button>
        )}
      </div>
      {!e.editable && <span className="muted small">Só para consulta: este evento é de outra pessoa ou de uma agenda só de leitura.</span>}
    </aside>
  );
}

/** Excluir, ou mudar um evento repetido ou com convidados. */
function ChangeDialog({ ask, onConfirm, onClose }: { ask: Exclude<NonNullable<Ask>, { kind: 'desconectar' }>; onConfirm: (scope: 'este' | 'todos') => void; onClose: () => void }) {
  const { event: e, kind } = ask;
  const del = kind === 'excluir';
  const n = e.guests.length;
  const dayOnly = ask.kind === 'mudar' && changesDay(e, ask.draft);
  const cls = del ? 'danger' : 'primary';
  return (
    <Modal title={del ? 'Excluir este evento?' : 'Mudar este evento?'} onClose={onClose}>
      <p>
        <b>{e.title}</b>
        <br />
        {ask.kind === 'mudar' ? `${whenText(ask.draft)}` : whenText(e)}
      </p>
      {n > 0 && <p>{n === 1 ? 'Há 1 convidado. O Google avisa essa pessoa por e-mail.' : `Há ${n} convidados. O Google avisa todos por e-mail.`}</p>}
      {e.seriesId && <p>Este evento se repete.{dayOnly && ' Para mudar o dia de todos, use o Google Agenda.'}</p>}
      {del && <p className="muted small">Ele sai do Google Agenda. As notas ligadas a ele não são apagadas.</p>}
      <div className="actions end">
        <button onClick={onClose} autoFocus>
          Cancelar
        </button>
        {e.seriesId && !dayOnly && <button onClick={() => onConfirm('todos')}>{del ? 'Excluir todos' : 'Todos da série'}</button>}
        <button className={cls} onClick={() => onConfirm('este')}>
          {e.seriesId ? 'Só este' : del ? 'Excluir' : 'Mudar'}
        </button>
      </div>
    </Modal>
  );
}

const GROUPS = { atrasada: 'Atrasadas', hoje: 'Hoje', proxima: 'Próximas' } as const;

/** Tarefas com prazo de todas as notas. */
function TaskList({ vault, notify, onOpenNote }: { vault: Vault; notify: (msg: string, ms?: number) => void; onOpenNote: (path: string) => void }) {
  const [showDone, setShowDone] = useState(false);
  const tasks = vault.dueTasks;
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done).reverse();

  const toggle = async (t: DueTask) => {
    try {
      let found = true;
      await vault.rewriteNote(t.path, (text) => {
        const next = setTaskDone(text, t, !t.done);
        found = next !== null;
        return next ?? text;
      });
      if (!found) {
        notify('Esta tarefa mudou na nota. A lista foi atualizada.');
        await vault.refresh();
      }
    } catch (e) {
      notify(`Não foi possível marcar: ${String(e instanceof Error ? e.message : e)}`, 6000);
    }
  };
  const row = (t: DueTask) => (
    <div key={`${t.path}|${t.nth}|${t.line}`} className={`ag-task${t.done ? ' done' : ''}`}>
      <input type="checkbox" checked={t.done} aria-label={t.text} onChange={() => void toggle(t)} />
      <button className="ag-task-text" title={`Abrir a nota: ${noteTitle(t.path)}`} onClick={() => onOpenNote(t.path)}>
        {t.text}
      </button>
      <span className={`small ${!t.done && dueGroup(t) !== 'proxima' ? 'danger-text' : 'muted'}`}>{dueGroup(t) === 'hoje' ? 'hoje' : `${SHORT[t.due.getDay()].toLowerCase()} ${formatDate(t.due).slice(0, t.due.getFullYear() === new Date().getFullYear() ? 5 : 10)}`}</span>
    </div>
  );

  return (
    <section className="box ag-tasks" aria-label="Tarefas com prazo">
      <div className="box-head">
        <strong>Tarefas com prazo</strong>
        <span className="spacer" />
        {done.length > 0 && (
          <button className="ghost small" aria-pressed={showDone} onClick={() => setShowDone((v) => !v)}>
            {showDone ? 'Esconder feitas' : `Mostrar feitas (${done.length})`}
          </button>
        )}
      </div>
      {!open.length && <p className="muted small ag-hint">Nenhuma tarefa com prazo em aberto. Numa nota ou no diário, ponha o cursor numa tarefa e clique em Prazo.</p>}
      {(['atrasada', 'hoje', 'proxima'] as const).map((g) => {
        const rows = open.filter((t) => dueGroup(t) === g);
        return rows.length ? (
          <div key={g} className="ag-task-group">
            <span className="col-title">{GROUPS[g]}</span>
            {rows.map(row)}
          </div>
        ) : null;
      })}
      {showDone && done.length > 0 && (
        <div className="ag-task-group">
          <span className="col-title">Feitas</span>
          {done.slice(0, 50).map(row)}
        </div>
      )}
    </section>
  );
}

/** Faixa no topo do diário: os eventos daquele dia, sempre atualizados. Nada é escrito na nota. */
export function DayStrip({ day, agenda, vault, onOpenEvent, onOpenNote, onCreateNote }: { day: Date; agenda: Agenda; vault: Vault; onOpenEvent: (e: CalEvent) => void; onOpenNote: (path: string) => void; onCreateNote: (e: CalEvent) => void }) {
  const { showRange, phase } = agenda;
  const key = dateKey(day);
  useEffect(() => {
    if (phase === 'conectado') showRange(startOfDay(day), addDays(startOfDay(day), 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, phase, showRange]);
  if (phase !== 'conectado') return null;
  const list = eventsOn(agenda.events, day).filter((e) => !e.declined);
  const color = (e: CalEvent) => agenda.calendars.find((c) => c.id === e.calendarId)?.color ?? 'var(--accent)';
  return (
    <div className="ag-strip" aria-label="Eventos do dia">
      {!list.length && <span className="muted small">{agenda.syncedAt ? 'Sem eventos neste dia' : 'Carregando eventos…'}</span>}
      {list.map((e) => {
        const note = vault.eventNotes.get(eidOf(e.link) ?? '')?.[0];
        return (
          <span key={eventKey(e)} className="ag-strip-item" style={chipStyle(color(e))}>
            <button className="ag-strip-ev" title={`${whenText(e)}${e.location ? ` · ${e.location}` : ''}`} onClick={() => onOpenEvent(e)}>
              {!e.allDay && <b>{dateKey(e.start) === key ? formatTime(e.start) : `até ${formatTime(e.end)}`}</b>} {e.title}
            </button>
            {eidOf(e.link) && (
              <button className="ag-strip-note" onClick={() => (note ? onOpenNote(note.path) : onCreateNote(e))}>
                {note ? 'Abrir nota' : 'Criar nota'}
              </button>
            )}
          </span>
        );
      })}
    </div>
  );
}
