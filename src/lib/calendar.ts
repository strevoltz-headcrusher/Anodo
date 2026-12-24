// Google Agenda: tipos do app, leitura do que o Google devolve e as mudanças que
// mandamos para lá. Não sabe nada de telas nem de como o pedido viaja (googleBackend.ts).

export interface Calendar {
  id: string;
  name: string;
  color: string;
  primary: boolean;
  /** Dá para criar e mudar eventos nela. */
  writable: boolean;
  /** Marcada para aparecer no Google Agenda. */
  selected: boolean;
  /** Minutos antes, dos lembretes padrão desta agenda. */
  defaultReminders: number[];
}

export interface Guest {
  name: string;
  status: 'sim' | 'nao' | 'talvez' | 'pendente';
}

export interface CalEvent {
  id: string;
  calendarId: string;
  title: string;
  start: Date;
  /** Fim. Em evento de dia inteiro é a meia-noite do dia seguinte ao último. */
  end: Date;
  allDay: boolean;
  location: string;
  description: string;
  link: string;
  /** Evento que se repete: id da série. */
  seriesId: string | null;
  /** Outras pessoas convidadas (sem você). */
  guests: Guest[];
  editable: boolean;
  /** Você recusou o convite. */
  declined: boolean;
  /** Minutos antes; null = segue o padrão da agenda. */
  reminders: number[] | null;
}

/** O que o formulário preenche. */
export interface EventDraft {
  calendarId: string;
  title: string;
  start: Date;
  end: Date;
  allDay: boolean;
  location: string;
  description: string;
  reminders: number[] | null;
}

export const NEW_EVENT_REMINDER = 30;

export interface Reply {
  status: number;
  body: unknown;
}

/** Quem leva o pedido ao Google: o lado nativo no Windows, ou a demonstração no navegador. */
export interface CalendarBackend {
  status(): Promise<{ connected: boolean; hasClient: boolean }>;
  connect(client?: { id: string; secret: string }): Promise<void>;
  cancel(): Promise<void>;
  disconnect(forget: boolean): Promise<void>;
  request(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, query: [string, string][], body?: unknown): Promise<Reply>;
  setReminders(list: ReminderItem[]): Promise<void>;
  open(url: string): Promise<void>;
}

export type FailKind = 'login' | 'rede' | 'cancelado' | 'erro';

export class CalendarError extends Error {
  constructor(
    readonly kind: FailKind,
    message: string,
  ) {
    super(message);
  }
}

/** Erros do lado nativo chegam como "login: …", "rede: …", "cancelado: …" ou "erro: …". */
export function toCalendarError(e: unknown): CalendarError {
  if (e instanceof CalendarError) return e;
  const text = String(e instanceof Error ? e.message : e);
  const m = /^(login|rede|cancelado|erro): ?([\s\S]*)$/.exec(text);
  if (m) return new CalendarError(m[1] as FailKind, m[1] === 'rede' ? 'sem conexão com o Google' : m[2]);
  return new CalendarError('erro', text);
}

// ---------- Datas ----------

const pad = (n: number) => String(n).padStart(2, '0');
export const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fromDateKey = (k: string) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes(), d.getSeconds());

/** 2026-12-10T09:00:00-03:00, no horário deste computador. */
export function localIso(d: Date): string {
  const off = -d.getTimezoneOffset();
  const s = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return `${dateKey(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${s}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

// ---------- Ler o que o Google devolve ----------

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(obj) : []);

/** Só os avisos na tela contam; os de e-mail o Google manda sozinho. */
const popups = (v: unknown): number[] =>
  arr(v)
    .filter((r) => r.method === 'popup' && typeof r.minutes === 'number')
    .map((r) => r.minutes as number);

export function parseCalendar(v: unknown): Calendar {
  const c = obj(v);
  return {
    id: str(c.id),
    name: str(c.summaryOverride) || str(c.summary) || str(c.id),
    color: /^#[0-9a-f]{6}$/i.test(str(c.backgroundColor)) ? str(c.backgroundColor) : '#2456c9',
    primary: c.primary === true,
    writable: c.accessRole === 'owner' || c.accessRole === 'writer',
    selected: c.selected === true || c.primary === true,
    defaultReminders: popups(c.defaultReminders),
  };
}

/** Descrições do Google podem vir com HTML: na tela mostramos só o texto. */
export function plainText(html: string): string {
  if (!/<[a-z/][^>]*>|&[a-z#0-9]+;/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(
    html
      .replace(/<(br|\/p|\/div|\/h\d)\s*\/?>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<\/li>/gi, '\n'),
    'text/html',
  );
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}

const ANSWER: Record<string, Guest['status']> = { accepted: 'sim', declined: 'nao', tentative: 'talvez' };

export function parseEvent(v: unknown, cal: Pick<Calendar, 'id' | 'writable'>): CalEvent | null {
  const e = obj(v);
  const s = obj(e.start);
  const f = obj(e.end);
  const type = str(e.eventType) || 'default';
  if (e.status === 'cancelled' || type === 'workingLocation' || !e.id) return null;
  const allDay = typeof s.date === 'string';
  const start = allDay ? fromDateKey(str(s.date)) : new Date(str(s.dateTime));
  let end = allDay ? fromDateKey(str(f.date) || str(s.date)) : new Date(str(f.dateTime) || str(s.dateTime));
  if (Number.isNaN(start.getTime())) return null;
  if (Number.isNaN(end.getTime()) || end < start) end = start;
  if (allDay && end <= start) end = addDays(start, 1);
  const people = arr(e.attendees).filter((a) => a.resource !== true);
  const organizer = obj(e.organizer);
  const mine = !e.organizer || organizer.self === true || e.guestsCanModify === true;
  const rem = obj(e.reminders);
  return {
    id: str(e.id),
    calendarId: cal.id,
    title: str(e.summary) || (e.visibility === 'private' || !e.htmlLink ? 'Ocupado' : '(sem título)'),
    start,
    end,
    allDay,
    location: str(e.location),
    description: str(e.description),
    link: str(e.htmlLink),
    seriesId: str(e.recurringEventId) || null,
    guests: people.filter((a) => a.self !== true).map((a) => ({ name: str(a.displayName) || str(a.email), status: ANSWER[str(a.responseStatus)] ?? 'pendente' })),
    editable: cal.writable && mine && e.locked !== true && type === 'default',
    declined: people.some((a) => a.self === true && a.responseStatus === 'declined'),
    reminders: rem.useDefault === true ? null : popups(rem.overrides),
  };
}

// ---------- Mandar para o Google ----------

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** O outro formato vai como null: sem isso, trocar entre "dia inteiro" e "com hora" é recusado. */
const when = (d: Date, allDay: boolean) => (allDay ? { date: dateKey(d), dateTime: null, timeZone: null } : { date: null, dateTime: localIso(d), timeZone: zone() });

const reminderBody = (r: number[] | null) => (r === null ? { useDefault: true } : { useDefault: false, overrides: r.map((minutes) => ({ method: 'popup', minutes })) });

export function insertBody(d: EventDraft): Raw {
  const w = (x: Date) => (d.allDay ? { date: dateKey(x) } : { dateTime: localIso(x), timeZone: zone() });
  return {
    summary: d.title.trim(),
    start: w(d.start),
    end: w(d.end),
    ...(d.location.trim() ? { location: d.location.trim() } : {}),
    ...(d.description.trim() ? { description: d.description.trim() } : {}),
    reminders: reminderBody(d.reminders),
  };
}

export function draftOf(e: CalEvent): EventDraft {
  return {
    calendarId: e.calendarId,
    title: e.title,
    start: e.start,
    end: e.end,
    allDay: e.allDay,
    location: e.location,
    description: plainText(e.description),
    reminders: e.reminders,
  };
}

const sameTime = (a: Pick<EventDraft, 'start' | 'end' | 'allDay'>, b: Pick<EventDraft, 'start' | 'end' | 'allDay'>) =>
  a.allDay === b.allDay && a.start.getTime() === b.start.getTime() && a.end.getTime() === b.end.getTime();

/** Só o que mudou. Assim a formatação da descrição e os avisos por e-mail continuam como estavam. */
export function patchBody(e: CalEvent, d: EventDraft): Raw {
  const before = draftOf(e);
  const out: Raw = {};
  if (d.title.trim() !== before.title.trim()) out.summary = d.title.trim();
  if (d.location.trim() !== before.location.trim()) out.location = d.location.trim();
  if (d.description.trim() !== before.description.trim()) out.description = d.description.trim();
  if (JSON.stringify(d.reminders) !== JSON.stringify(before.reminders)) out.reminders = reminderBody(d.reminders);
  if (!sameTime(before, d)) {
    out.start = when(d.start, d.allDay);
    out.end = when(d.end, d.allDay);
  }
  return out;
}

/** Numa série, mudar o dia de todos mexeria na regra de repetição: isso fica com o Google Agenda. */
export function changesDay(e: CalEvent, d: EventDraft): boolean {
  return d.allDay !== e.allDay || dateKey(d.start) !== dateKey(e.start) || (d.allDay && dateKey(d.end) !== dateKey(e.end));
}

/** Hora nova aplicada ao primeiro evento da série (o Google repete para os outros). */
export function seriesTimes(master: unknown, d: EventDraft): Raw {
  const m = obj(master);
  const s = obj(m.start);
  const first = new Date(str(s.dateTime));
  if (d.allDay || Number.isNaN(first.getTime())) return {};
  first.setHours(d.start.getHours(), d.start.getMinutes(), 0, 0);
  const last = new Date(first.getTime() + (d.end.getTime() - d.start.getTime()));
  const timeZone = str(s.timeZone) || zone();
  return { start: { dateTime: localIso(first), timeZone }, end: { dateTime: localIso(last), timeZone } };
}

export class CalendarClient {
  constructor(private backend: CalendarBackend) {}

  private async send(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, query: [string, string][] = [], body?: unknown): Promise<Raw> {
    let r: Reply;
    try {
      r = await this.backend.request(method, path, query, body);
    } catch (e) {
      throw toCalendarError(e);
    }
    if (r.status >= 200 && r.status < 300) return obj(r.body);
    if (method === 'DELETE' && (r.status === 404 || r.status === 410)) return {}; // já tinha sido excluído
    throw googleError(r);
  }

  private async pages(path: string, query: [string, string][]): Promise<Raw[]> {
    const out: Raw[] = [];
    let token = '';
    for (let i = 0; i < 40; i++) {
      const r = await this.send('GET', path, token ? [...query, ['pageToken', token]] : query);
      out.push(...arr(r.items));
      token = str(r.nextPageToken);
      if (!token) return out;
    }
    return out;
  }

  private events = (cal: string, id = '') => `/calendars/${encodeURIComponent(cal)}/events${id ? `/${encodeURIComponent(id)}` : ''}`;

  async calendars(): Promise<Calendar[]> {
    const list = (await this.pages('/users/me/calendarList', [['maxResults', '250']])).map(parseCalendar);
    return list.sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name, 'pt-BR'));
  }

  async list(cal: Calendar, from: Date, to: Date): Promise<CalEvent[]> {
    const items = await this.pages(this.events(cal.id), [
      ['singleEvents', 'true'],
      ['orderBy', 'startTime'],
      ['timeMin', localIso(from)],
      ['timeMax', localIso(to)],
      ['maxResults', '1000'],
    ]);
    return items.map((e) => parseEvent(e, cal)).filter((e) => e !== null);
  }

  async create(cal: Calendar, d: EventDraft): Promise<CalEvent> {
    return this.parsed(await this.send('POST', this.events(cal.id), [], insertBody(d)), cal);
  }

  async update(cal: Calendar, e: CalEvent, d: EventDraft, scope: 'este' | 'todos' = 'este'): Promise<void> {
    const body = patchBody(e, d);
    if (!Object.keys(body).length) return;
    const query: [string, string][] = [['sendUpdates', 'all']];
    if (scope === 'todos' && e.seriesId) {
      if (body.start) {
        if (changesDay(e, d)) throw new CalendarError('erro', 'para mudar o dia de todos os eventos da série, use o Google Agenda');
        delete body.start;
        delete body.end;
        Object.assign(body, seriesTimes(await this.send('GET', this.events(cal.id, e.seriesId)), d));
      }
      await this.send('PATCH', this.events(cal.id, e.seriesId), query, body);
      return;
    }
    await this.send('PATCH', this.events(cal.id, e.id), query, body);
  }

  async remove(e: CalEvent, scope: 'este' | 'todos' = 'este'): Promise<void> {
    await this.send('DELETE', this.events(e.calendarId, scope === 'todos' && e.seriesId ? e.seriesId : e.id), [['sendUpdates', 'all']]);
  }

  private parsed(raw: Raw, cal: Calendar): CalEvent {
    const e = parseEvent(raw, cal);
    if (!e) throw new CalendarError('erro', 'resposta inesperada do Google');
    return e;
  }
}

function googleError(r: Reply): CalendarError {
  const err = obj(obj(r.body).error);
  const reason = str(arr(err.errors)[0]?.reason) || str(arr(err.details)[0]?.reason);
  if (r.status === 401) return new CalendarError('login', 'o Google pediu para conectar de novo');
  if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') return new CalendarError('erro', 'falta ativar a Google Calendar API no projeto criado no Google (passo 3 da conexão)');
  if (r.status === 429 || /rateLimit|quota/i.test(reason)) return new CalendarError('rede', 'o Google pediu para esperar um pouco');
  if (r.status === 403) return new CalendarError('erro', 'o Google não permite mudar este evento');
  if (r.status === 404 || r.status === 410) return new CalendarError('erro', 'este evento não existe mais no Google Agenda');
  if (r.status >= 500) return new CalendarError('rede', 'o Google Agenda está fora do ar no momento');
  return new CalendarError('erro', str(err.message) || `o Google respondeu ${r.status}`);
}

// ---------- Consultas ----------

export const eventKey = (e: Pick<CalEvent, 'calendarId' | 'id'>) => `${e.calendarId}|${e.id}`;

/** O evento toca o intervalo [from, to)? Evento sem duração conta no instante dele. */
export const touches = (e: CalEvent, from: Date, to: Date) => e.start < to && (e.end > from || (e.end.getTime() === e.start.getTime() && e.start >= from));

export const compareEvents = (a: CalEvent, b: CalEvent) => {
  const da = startOfDay(a.start).getTime() - startOfDay(b.start).getTime();
  return da || Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title, 'pt-BR');
};

/** Eventos de um dia: os de dia inteiro primeiro, depois por hora. */
export function eventsOn(events: CalEvent[], day: Date): CalEvent[] {
  const from = startOfDay(day);
  const to = addDays(from, 1);
  return events
    .filter((e) => touches(e, from, to))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.getTime() - b.start.getTime() || a.title.localeCompare(b.title, 'pt-BR'));
}

/**
 * Troca o que estava carregado no intervalo pelo que acabou de chegar. Só mexe nas
 * agendas que responderam: a que falhou continua com o que tinha.
 */
export function mergeEvents(old: CalEvent[], fresh: CalEvent[], from: Date, to: Date, calendars: Set<string>): CalEvent[] {
  const news = new Set(fresh.map(eventKey));
  const kept = old.filter((e) => !news.has(eventKey(e)) && !(calendars.has(e.calendarId) && touches(e, from, to)));
  return [...kept, ...fresh].sort(compareEvents);
}

/** Muda só o lugar do evento: outro dia (mesma hora) ou outra hora (`minutes` desde a meia-noite). */
export function moveEvent(e: CalEvent, day: Date, minutes?: number): EventDraft {
  const d = draftOf(e);
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, minutes ?? e.start.getHours() * 60 + e.start.getMinutes());
  if (e.allDay) {
    const days = Math.round((startOfDay(e.end).getTime() - startOfDay(e.start).getTime()) / 86_400_000);
    return { ...d, start: startOfDay(day), end: addDays(startOfDay(day), days) };
  }
  return { ...d, start, end: new Date(start.getTime() + (e.end.getTime() - e.start.getTime())) };
}

// ---------- Lembretes ----------

export interface ReminderItem {
  id: string;
  at: number;
  until: number;
  title: string;
  text: string;
}

const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Avisos dos próximos dias, seguindo o lembrete de cada evento no Google. */
export function upcomingReminders(events: CalEvent[], calendars: Calendar[], now = new Date(), days = 3): ReminderItem[] {
  const defaults = new Map(calendars.map((c) => [c.id, c.defaultReminders]));
  const limit = now.getTime() + days * 86_400_000;
  const out: ReminderItem[] = [];
  for (const e of events) {
    if (e.declined) continue;
    // O lembrete padrão da agenda só vale para evento com hora.
    const minutes = e.reminders ?? (e.allDay ? [] : (defaults.get(e.calendarId) ?? []));
    for (const m of new Set(minutes)) {
      const at = e.start.getTime() - m * 60_000;
      const until = e.allDay ? startOfDay(addDays(e.start, 1)).getTime() : e.start.getTime() + 10 * 60_000;
      if (at > limit || until <= now.getTime()) continue;
      const day = dateKey(e.start) === dateKey(new Date(at)) ? '' : `${pad(e.start.getDate())}/${pad(e.start.getMonth() + 1)} `;
      const time = e.allDay ? `${day}dia inteiro`.trim() : `${day}${clock(e.start)} a ${clock(e.end)}`;
      out.push({ id: `${eventKey(e)}|${e.start.getTime()}|${m}`, at, until, title: e.title, text: e.location ? `${time} · ${e.location}` : time });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// ---------- Ligação com as notas ----------

/** Cada evento tem um código no endereço dele no Google (eid). É ele que liga a nota ao evento. */
export function eidOf(link: string): string | null {
  return /[?&]eid=([A-Za-z0-9_\-=%]+)/.exec(link)?.[1].replace(/%3D/gi, '=').replace(/=+$/, '') ?? null;
}

export function eidsIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/https:\/\/(?:www\.google\.com\/calendar|calendar\.google\.com\/calendar)[^\s)>"]*?[?&]eid=[A-Za-z0-9_\-=%]+/g)) {
    const id = eidOf(m[0]);
    if (id) out.add(id);
  }
  return out;
}

// ---------- Desenho do dia em horas ----------

export interface Slot {
  event: CalEvent;
  /** Minutos desde a meia-noite, já cortados para caber no dia. */
  top: number;
  height: number;
  /** Eventos no mesmo horário dividem a largura. */
  col: number;
  cols: number;
}

const MIN_SLOT = 24;

export function layoutDay(events: CalEvent[], day: Date): Slot[] {
  const from = startOfDay(day);
  const to = addDays(from, 1);
  const minutes = (d: Date) => d.getHours() * 60 + d.getMinutes();
  const slots: Slot[] = eventsOn(events, day)
    .filter((e) => !e.allDay)
    .map((event) => {
      const top = Math.min(event.start < from ? 0 : minutes(event.start), 1440 - MIN_SLOT);
      const bottom = event.end >= to ? 1440 : minutes(event.end);
      return { event, top, height: Math.max(MIN_SLOT, bottom - top), col: 0, cols: 1 };
    })
    .sort((a, b) => a.top - b.top || b.height - a.height);
  let group: Slot[] = [];
  let end = -1;
  const close = () => {
    const cols = Math.max(0, ...group.map((s) => s.col)) + 1;
    for (const s of group) s.cols = cols;
    group = [];
  };
  for (const s of slots) {
    if (s.top >= end) close();
    const busy = new Set(group.filter((o) => o.top + o.height > s.top).map((o) => o.col));
    while (busy.has(s.col)) s.col++;
    group.push(s);
    end = Math.max(group.length === 1 ? 0 : end, s.top + s.height);
  }
  close();
  return slots;
}

/** Segunda-feira da semana. */
export const startOfWeek = (d: Date) => addDays(startOfDay(d), -((d.getDay() + 6) % 7));

/** Lê o arquivo JSON que o Google entrega ao criar o acesso. */
export function parseClientFile(text: string): { id: string; secret: string } {
  let raw: Raw;
  try {
    raw = obj(JSON.parse(text));
  } catch {
    throw new Error('Este arquivo não é o JSON baixado do Google.');
  }
  if (raw.web) throw new Error('Este acesso é do tipo Web. Crie outro escolhendo App para computador (Desktop app).');
  const c = obj(raw.installed);
  if (!str(c.client_id) || !str(c.client_secret)) throw new Error('Este arquivo não tem o ID do cliente e a chave secreta. Baixe o JSON de novo no Google.');
  return { id: str(c.client_id), secret: str(c.client_secret) };
}
