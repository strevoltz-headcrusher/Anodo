import { addDays, dateKey, startOfDay, type CalendarBackend, type ReminderItem, type Reply } from './calendar';
import { isTauri } from './tauriStorage';

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

/** App do Windows: login, chaves e pedidos ficam no lado nativo (src-tauri/src/google.rs). */
class NativeBackend implements CalendarBackend {
  async status() {
    const s = await invoke<{ connected: boolean; has_client: boolean }>('google_status');
    return { connected: s.connected, hasClient: s.has_client };
  }
  connect(client?: { id: string; secret: string }) {
    return invoke<void>('google_connect', { clientId: client?.id ?? null, clientSecret: client?.secret ?? null });
  }
  cancel() {
    return invoke<void>('google_cancel');
  }
  disconnect(forget: boolean) {
    return invoke<void>('google_disconnect', { forget });
  }
  request(method: string, path: string, query: [string, string][], body?: unknown) {
    return invoke<Reply>('google_request', { method, path, query, body: body ?? null });
  }
  setReminders(list: ReminderItem[]) {
    return invoke<void>('reminders_set', { list });
  }
  open(url: string) {
    return invoke<void>('google_open', { url });
  }
}

type Raw = Record<string, unknown>;
type RawTime = { date?: string | null; dateTime?: string | null };

/** Demonstração no navegador: uma agenda de mentira que responde como o Google. */
export class DemoBackend implements CalendarBackend {
  private connected = true;
  private seq = 0;
  readonly events = new Map<string, Raw[]>();
  readonly calls: string[] = [];

  constructor(now = new Date()) {
    const at = (day: number, h: number, m = 0) => {
      const d = addDays(startOfDay(now), day);
      d.setHours(h, m);
      return { dateTime: d.toISOString() };
    };
    const day = (n: number) => ({ date: dateKey(addDays(startOfDay(now), n)) });
    this.add('voce@exemplo.com', { summary: 'Vistoria de poste', start: at(-1, 8), end: at(-1, 9) });
    this.add('voce@exemplo.com', { summary: 'Rompimento porta 1/1/3/7', location: 'Rua Exemplo, 100', start: at(0, 16, 10), end: at(0, 17, 30), reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] } });
    this.add('voce@exemplo.com', { summary: 'Ligar para o fornecedor de fibra', start: at(0, 18), end: at(0, 18, 30) });
    this.add('voce@exemplo.com', { summary: 'Visita técnica Cliente Exemplo', location: 'Rua Conde Exemplo, 800 · Centro', description: 'Levar <b>OTDR</b> e ONT reserva.<br>Falar com a portaria.', start: at(1, 9), end: at(1, 11), attendees: [{ email: 'voce@exemplo.com', self: true, responseStatus: 'accepted' }, { displayName: 'Contato do cliente', email: 'cliente@exemplo.com', responseStatus: 'needsAction' }], reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] } });
    this.add('equipe@exemplo.com', { summary: 'Reunião da equipe', recurringEventId: 'serie1', start: at(2, 10), end: at(2, 11) });
    this.add('equipe@exemplo.com', { summary: 'Plantão', start: day(3), end: day(5) });
    this.add('feriados', { summary: 'Feriado de exemplo', start: day(4), end: day(5) });
    this.events.get('equipe@exemplo.com')!.push({ ...this.events.get('equipe@exemplo.com')![0], id: 'serie1', recurringEventId: undefined, status: 'cancelled' });
  }

  private add(cal: string, e: Raw): Raw {
    const id = `ev${++this.seq}`;
    const raw = { id, status: 'confirmed', htmlLink: `https://www.google.com/calendar/event?eid=${btoa(`${id} ${cal}`).replace(/=+$/, '')}`, organizer: { self: true }, reminders: { useDefault: true }, ...e };
    this.events.set(cal, [...(this.events.get(cal) ?? []), raw]);
    return raw;
  }

  async status() {
    return { connected: this.connected, hasClient: this.connected };
  }
  async connect() {
    this.connected = true;
  }
  async cancel() {}
  async disconnect() {
    this.connected = false;
  }
  async setReminders() {}
  async open(url: string) {
    window.open(url, '_blank', 'noopener');
  }

  async request(method: string, path: string, query: [string, string][], body?: unknown): Promise<Reply> {
    this.calls.push(`${method} ${path}`);
    if (path === '/users/me/calendarList') {
      const c = (id: string, summary: string, backgroundColor: string, accessRole: string) => ({ id, summary, backgroundColor, accessRole, selected: true, primary: id === 'voce@exemplo.com', defaultReminders: [{ method: 'popup', minutes: 10 }] });
      return {
        status: 200,
        body: { items: [c('voce@exemplo.com', 'Minha agenda', '#2456c9', 'owner'), c('equipe@exemplo.com', 'Equipe', '#2e7d4f', 'writer'), c('feriados', 'Feriados', '#8a5a00', 'reader')] },
      };
    }
    const [, , cal, , id] = path.split('/').map(decodeURIComponent);
    const list = this.events.get(cal) ?? [];
    const time = (t: RawTime | undefined) => (t?.date ? new Date(`${t.date}T00:00:00`) : new Date(t?.dateTime ?? 0)).getTime();
    if (method === 'GET' && !id) {
      const q = Object.fromEntries(query);
      const items = list.filter((e) => e.status !== 'cancelled' && time(e.start as RawTime) < Date.parse(q.timeMax) && time(e.end as RawTime) > Date.parse(q.timeMin));
      return { status: 200, body: { items } };
    }
    if (method === 'POST') return { status: 200, body: this.add(cal, body as Raw) };
    const found = list.find((e) => e.id === id);
    if (!found) return { status: 404, body: { error: { code: 404 } } };
    if (method === 'DELETE') this.events.set(cal, list.filter((e) => e.id !== id && e.recurringEventId !== id));
    if (method === 'PATCH') Object.assign(found, body);
    return { status: method === 'DELETE' ? 204 : 200, body: method === 'DELETE' ? null : found };
  }
}

export const createBackend = (): CalendarBackend => (isTauri() ? new NativeBackend() : new DemoBackend());
