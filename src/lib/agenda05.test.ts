// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { bounds, copyShape, pasteShape, type AnnotationDoc, type Shape } from './annotate';
import {
  CalendarClient,
  CalendarError,
  addDays,
  changesDay,
  draftOf,
  eidOf,
  eventsOn,
  insertBody,
  layoutDay,
  mergeEvents,
  moveEvent,
  parseClientFile,
  parseEvent,
  patchBody,
  plainText,
  seriesTimes,
  startOfWeek,
  toCalendarError,
  upcomingReminders,
  type CalEvent,
  type Calendar,
} from './calendar';
import { collectTasks, dueEdit, dueGroup, dueOf, setTaskDone, tasksIn } from './dueTasks';
import { PENDING_PATH, addDiaryLink, createEventNote, eventNoteText, flushPendingLinks, hrefToNote, linkEvent, linkInDiary, noteHref, remapNoteLinks, unlinkEvent } from './eventNotes';
import { DemoBackend } from './googleBackend';
import { markdownExtensions } from './markdownExtensions';
import { MemoryStorage } from './storage';
import { diaryPath } from './vault';

const cal: Calendar = { id: 'eu@exemplo.com', name: 'Eu', color: '#2456c9', primary: true, writable: true, selected: true, defaultReminders: [10] };
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
const link = (id: string) => `https://www.google.com/calendar/event?eid=${btoa(`${id} eu@exemplo.com`).replace(/=+$/, '')}`;
const ev = (over: Partial<CalEvent> = {}): CalEvent => ({
  id: 'e1',
  calendarId: cal.id,
  title: 'Visita',
  start: at(10, 9),
  end: at(10, 11),
  allDay: false,
  location: '',
  description: '',
  link: link(over.id ?? 'e1'),
  seriesId: null,
  guests: [],
  editable: true,
  declined: false,
  reminders: null,
  ...over,
});
const roundTrip = (md: string) => {
  const e = new Editor({ extensions: markdownExtensions(), content: md });
  return (e.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
};

describe('ler eventos do Google', () => {
  const raw = { id: 'x', htmlLink: link('x'), summary: 'Reunião', start: { dateTime: '2026-12-10T09:00:00Z' }, end: { dateTime: '2026-12-10T10:00:00Z' }, reminders: { useDefault: true } };

  it('evento comum e de dia inteiro', () => {
    expect(parseEvent(raw, cal)).toMatchObject({ title: 'Reunião', allDay: false, editable: true, reminders: null });
    const d = parseEvent({ ...raw, start: { date: '2026-12-10' }, end: { date: '2026-12-12' } }, cal)!;
    expect([d.allDay, d.start, d.end]).toEqual([true, at(10, 0), at(12, 0)]);
  });

  it('só deixa mudar o que o Google deixa', () => {
    expect(parseEvent({ ...raw, organizer: { email: 'outro@exemplo.com' } }, cal)!.editable).toBe(false);
    expect(parseEvent({ ...raw, organizer: { email: 'outro@exemplo.com' }, guestsCanModify: true }, cal)!.editable).toBe(true);
    expect(parseEvent(raw, { ...cal, writable: false })!.editable).toBe(false);
    expect(parseEvent({ ...raw, eventType: 'birthday' }, cal)!.editable).toBe(false);
  });

  it('ignora cancelado; separa você dos convidados; lembrete só de tela', () => {
    expect(parseEvent({ ...raw, status: 'cancelled' }, cal)).toBeNull();
    const e = parseEvent({ ...raw, attendees: [{ self: true, responseStatus: 'declined' }, { email: 'a@exemplo.com', responseStatus: 'accepted' }], reminders: { useDefault: false, overrides: [{ method: 'email', minutes: 60 }, { method: 'popup', minutes: 5 }] } }, cal)!;
    expect(e).toMatchObject({ declined: true, guests: [{ name: 'a@exemplo.com', status: 'sim' }], reminders: [5] });
  });

  it('descrição em HTML vira texto', () => {
    expect(plainText('Levar <b>OTDR</b><br>a &amp; b')).toBe('Levar OTDR\na & b');
    expect(plainText('porta 1 < 2')).toBe('porta 1 < 2');
  });
});

describe('mandar mudanças', () => {
  it('evento novo leva título, horário e lembrete de 30 min', () => {
    const b = insertBody({ ...draftOf(ev()), reminders: [30] });
    expect(b).toMatchObject({ summary: 'Visita', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] } });
    expect(new Date((b.start as { dateTime: string }).dateTime)).toEqual(at(10, 9));
    expect(insertBody({ ...draftOf(ev()), allDay: true, start: at(10, 0), end: at(11, 0) }).start).toEqual({ date: '2026-12-10' });
  });

  it('edição manda só o que mudou', () => {
    const e = ev({ description: '<b>a</b>', location: 'Rua ' });
    expect(patchBody(e, draftOf(e))).toEqual({});
    expect(patchBody(e, { ...draftOf(e), title: 'Outra' })).toEqual({ summary: 'Outra' });
    expect(patchBody(e, { ...draftOf(e), allDay: true, start: at(10, 0), end: at(11, 0) }).start).toEqual({ date: '2026-12-10', dateTime: null, timeZone: null });
  });

  it('arrastar muda o dia e mantém a hora, ou muda a hora e mantém a duração', () => {
    expect(moveEvent(ev(), at(12, 0))).toMatchObject({ start: at(12, 9), end: at(12, 11) });
    expect(moveEvent(ev(), at(10, 0), 14 * 60 + 15)).toMatchObject({ start: at(10, 14, 15), end: at(10, 16, 15) });
    expect(moveEvent(ev({ allDay: true, start: at(10, 0), end: at(12, 0) }), at(20, 0))).toMatchObject({ start: at(20, 0), end: at(22, 0) });
  });

  it('série: muda a hora do primeiro, nunca o dia', () => {
    const e = ev({ seriesId: 's' });
    expect(changesDay(e, moveEvent(e, at(11, 0)))).toBe(true);
    expect(changesDay(e, moveEvent(e, at(10, 0), 600))).toBe(false);
    const t = seriesTimes({ start: { dateTime: at(3, 9).toISOString() } }, moveEvent(e, at(10, 0), 600)) as { start: { dateTime: string }; end: { dateTime: string } };
    expect([new Date(t.start.dateTime), new Date(t.end.dateTime)]).toEqual([at(3, 10), at(3, 12)]);
  });

  it('criar, mudar e excluir pela agenda de demonstração', async () => {
    const b = new DemoBackend();
    const c = new CalendarClient(b);
    const [first] = await c.calendars();
    const day = addDays(new Date(), 1);
    const made = await c.create(first, { ...draftOf(ev()), start: day, end: addDays(day, 1), title: 'Nova' });
    await c.update(first, made, { ...draftOf(made), title: 'Trocada' });
    const list = () => c.list(first, addDays(new Date(), -3), addDays(new Date(), 5));
    expect((await list()).map((e) => e.title)).toContain('Trocada');
    await c.remove(made);
    expect((await list()).map((e) => e.title)).not.toContain('Trocada');
    await c.remove(made); // já excluído em outro lugar: não é erro
  });

  it('erros do Google e do lado nativo viram frases', async () => {
    expect(toCalendarError('rede: dns')).toMatchObject({ kind: 'rede' });
    const reply = (status: number, body: unknown = {}) => new CalendarClient({ request: async () => ({ status, body }) } as unknown as DemoBackend).calendars();
    await expect(reply(401)).rejects.toMatchObject({ kind: 'login' });
    await expect(reply(503)).rejects.toMatchObject({ kind: 'rede' });
    await expect(reply(403, { error: { errors: [{ reason: 'accessNotConfigured' }] } })).rejects.toThrow(/ativar a Google Calendar API/);
    await expect(reply(400)).rejects.toBeInstanceOf(CalendarError);
  });

  it('lê o JSON do Google e explica quando é o tipo errado', () => {
    expect(parseClientFile('{"installed":{"client_id":"a","client_secret":"b"}}')).toEqual({ id: 'a', secret: 'b' });
    expect(() => parseClientFile('{"web":{}}')).toThrow(/tipo Web/);
    expect(() => parseClientFile('oi')).toThrow();
  });
});

describe('telas e lembretes', () => {
  it('semana começa na segunda', () => {
    expect(startOfWeek(at(13, 15))).toEqual(at(7, 0)); // domingo
    expect(startOfWeek(at(7, 1))).toEqual(at(7, 0));
  });

  it('dia inteiro termina na véspera do fim', () => {
    const e = ev({ allDay: true, start: at(10, 0), end: at(12, 0) });
    expect([10, 11, 12].map((d) => eventsOn([e], at(d, 0)).length)).toEqual([1, 1, 0]);
  });

  it('horários que se cruzam dividem a largura', () => {
    const s = layoutDay([ev(), ev({ id: 'b', start: at(10, 10), end: at(10, 12) }), ev({ id: 'c', start: at(10, 13), end: at(10, 14) })], at(10, 0));
    expect(s.map((x) => [x.col, x.cols])).toEqual([[0, 2], [1, 2], [0, 1]]);
  });

  it('recarregar tira o excluído e não mexe em agenda que falhou', () => {
    const other = ev({ id: 'o', calendarId: 'outra' });
    const out = mergeEvents([ev(), other], [ev({ id: 'novo' })], at(1, 0), at(20, 0), new Set([cal.id]));
    expect(out.map((e) => e.id).sort()).toEqual(['novo', 'o']);
  });

  it('avisa conforme o lembrete de cada evento', () => {
    const now = at(10, 8);
    const list = [ev(), ev({ id: 'b', reminders: [30] }), ev({ id: 'c', reminders: [] }), ev({ id: 'd', declined: true }), ev({ id: 'f', allDay: true, start: at(11, 0), end: at(12, 0) })];
    expect(upcomingReminders(list, [cal], now).map((r) => new Date(r.at))).toEqual([at(10, 8, 30), at(10, 8, 50)]);
  });
});

describe('notas ligadas a eventos', () => {
  const e = ev({ title: 'Visita [CTO_12] *norte*', location: 'Rua Exemplo, 100', description: 'Levar <b>OTDR</b>' });

  it('a nota do evento sobrevive ao editor sem mudar', () => {
    const text = eventNoteText('2026-12-10 Visita', e);
    expect(text).toContain('- Quando: quinta, 10/12/2026, 09:00 a 11:00');
    // O editor só dispensa a barra do sublinhado no meio da palavra, que dá no mesmo.
    expect(roundTrip(text).trim()).toBe(text.trim().replace('CTO\\_12', 'CTO_12'));
  });

  it('ligar é uma vez só; desligar volta ao que era', () => {
    const base = '# Nota\n\ntexto\n';
    const on = linkEvent(base, e);
    expect(on).toContain('- Evento: [');
    expect(linkEvent(on, e)).toBe(on);
    expect(unlinkEvent(on, eidOf(e.link)!)).not.toContain('eid=');
    expect(unlinkEvent(on, eidOf(e.link)!)).toContain('texto');
  });

  it('links entre notas acompanham renomear e mover', () => {
    const p = 'Visitas/2026-12-10 Visita (a).md';
    expect(hrefToNote(noteHref(p))).toBe(p);
    expect(hrefToNote('/../x.md')).toBeNull();
    const t = `- [v](${noteHref(p)})`;
    expect(remapNoteLinks(t, 'Visitas', 'Campo')).toBe(`- [v](${noteHref('Campo/2026-12-10 Visita (a).md')})`);
    expect(remapNoteLinks(t, 'Visita', 'Campo')).toBe(t);
  });

  it('o link do diário entra na seção Visitas, uma vez, e sobrevive ao editor', () => {
    const one = addDiaryLink('# Dia\n\n## Visitas\n\n## Anotações\n\noi\n', 'Visitas/a.md', '09:00');
    const two = addDiaryLink(one, 'Visitas/b.md', '');
    expect(two).toBe('# Dia\n\n## Visitas\n\n- 09:00 · [a](/Visitas/a.md)\n- [b](/Visitas/b.md)\n\n## Anotações\n\noi\n');
    expect(addDiaryLink(two, 'Visitas/a.md', '09:00')).toBe(two);
    expect(roundTrip(two).trim()).toBe(two.trim());
  });

  it('evento futuro não cria o diário antes da hora; o link entra no dia', async () => {
    const s = new MemoryStorage({});
    const deps = { storage: s, rewrite: async (p: string, fn: (t: string) => string) => void (await s.write(p, fn(await s.read(p)))) };
    const note = await createEventNote(s, e);
    await linkInDiary(deps, e, note, at(8, 10));
    expect(await s.exists(diaryPath(at(10, 0)))).toBe(false);
    const notesOf = () => [note];
    // O evento foi adiado para o dia 11.
    const moved = { ...e, start: at(11, 14), end: at(11, 15) };
    await flushPendingLinks(deps, [moved], notesOf, at(10, 8));
    expect(await s.exists(diaryPath(at(10, 0)))).toBe(false);
    await flushPendingLinks(deps, [moved], notesOf, at(11, 8));
    expect(await s.read(diaryPath(at(11, 0)))).toContain(`- 14:00 · [`);
    expect(JSON.parse(await s.read(PENDING_PATH))).toEqual([]);
  });
});

describe('tarefas com prazo', () => {
  it('põe, troca e tira o prazo sem estragar o "(de 17/12)"', () => {
    const apply = (t: string, d: Date | null) => {
      const x = dueEdit(t, d);
      return x ? t.slice(0, x.from) + x.insert + t.slice(x.to) : t;
    };
    const a = apply('Ligar (de 17/12)', at(30, 0));
    expect(a).toBe('Ligar (até 30/12/2026) (de 17/12)');
    expect(apply(a, at(31, 0))).toBe('Ligar (até 31/12/2026) (de 17/12)');
    expect(apply(a, null)).toBe('Ligar (de 17/12)');
    expect(dueOf('x (até 31/02/2026)')).toBeNull();
  });

  it('a tarefa que passou de dia aparece uma vez, a do diário mais novo', () => {
    const list = collectTasks([
      { path: diaryPath(at(9, 0)), text: '- [ ] Ligar (até 10/12/2026)\n' },
      { path: diaryPath(at(10, 0)), text: '- [ ] Ligar (até 10/12/2026) (de 09/12)\n' },
      { path: 'n.md', text: '- [ ] Outra (até 08/12/2026)\n```\n- [ ] código (até 08/12/2026)\n```\n' },
    ]);
    expect(list.map((t) => [t.text, t.path])).toEqual([['Outra', 'n.md'], ['Ligar', diaryPath(at(10, 0))]]);
    expect(list.map((t) => dueGroup(t, at(10, 12)))).toEqual(['atrasada', 'hoje']);
  });

  it('marca a linha certa entre iguais e avisa quando ela sumiu', () => {
    const md = '- [ ] a (até 08/12/2026)\r\n- [ ] a (até 08/12/2026)\r\n';
    const second = tasksIn('n.md', md)[1];
    expect(setTaskDone(md, second, true)).toBe('- [ ] a (até 08/12/2026)\r\n- [x] a (até 08/12/2026)\r\n');
    expect(setTaskDone('nada', second, true)).toBeNull();
  });

  it('o prazo sobrevive ao editor', () => {
    const md = '- [ ] Ligar para a CTO_12 (até 30/12/2026)\n- [x] b (até 08/12/2026)';
    expect(roundTrip(md).trim().replace(/\n+/g, '\n')).toBe(md);
    expect(tasksIn('n.md', roundTrip(md)).map((t) => t.text)).toEqual(['Ligar para a CTO_12', 'b']);
  });
});

describe('copiar e colar elementos da captura', () => {
  const doc = (width: number, height: number) => ({ width, height, shapes: [], crop: null }) as unknown as AnnotationDoc;
  const balloon: Shape = { id: 'a', color: '#E53935', size: 2, kind: 'texto', x: 100, y: 100, w: 200, h: 60, text: 'oi', fill: true };

  it('cola um igual, ao lado e com outro id', () => {
    const p = pasteShape(copyShape(balloon, doc(1000, 800)), doc(1000, 800));
    expect(p).toMatchObject({ kind: 'texto', text: 'oi', color: '#E53935', w: 200 });
    expect(p.id).not.toBe('a');
    expect(bounds(p, 1).x).toBeGreaterThan(100);
  });

  it('cabe numa captura menor', () => {
    const p = pasteShape(copyShape({ ...balloon, x: 900, y: 700 }, doc(1200, 800)), doc(150, 90));
    const b = bounds(p, 1);
    expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= 150.5 && b.y + b.h <= 90.5).toBe(true);
  });
});
