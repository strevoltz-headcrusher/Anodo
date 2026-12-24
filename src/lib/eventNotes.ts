import { dateKey, eidOf, eidsIn, fromDateKey, plainText, startOfDay, addDays, type CalEvent } from './calendar';
import { diaryPath, formatDate, formatTime, freePath, noteTitle, APP_DIR } from './vault';
import { ensureDiary } from './diary';
import type { Storage } from './storage';

// Notas ligadas a eventos. A ligação é o próprio endereço do evento no Google, escrito
// na nota: ela continua valendo se a nota mudar de nome ou de pasta.

export const VISITS_DIR = 'Visitas';
export const PENDING_PATH = `${APP_DIR}/agenda/diario-pendente.json`;

const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** Texto comum dentro de Markdown, sem virar negrito, link ou lista. */
const md = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>|~]/g, '\\$&');

/** "quinta, 10/12/2026, 09:00 a 11:00" */
export function whenText(e: Pick<CalEvent, 'start' | 'end' | 'allDay'>): string {
  const day = (d: Date) => `${WEEKDAYS[d.getDay()]}, ${formatDate(d)}`;
  if (e.allDay) {
    const last = addDays(e.end, -1);
    return dateKey(last) === dateKey(e.start) ? `${day(e.start)}, dia inteiro` : `${day(e.start)} até ${day(last)}`;
  }
  const same = dateKey(e.start) === dateKey(e.end);
  return `${day(e.start)}, ${formatTime(e.start)} a ${same ? '' : `${day(e.end)}, `}${formatTime(e.end)}`;
}

/** Endereço curto e estável do evento, só com o código dele. */
export const eventHref = (e: Pick<CalEvent, 'link'>): string | null => {
  const id = eidOf(e.link);
  return id ? `https://www.google.com/calendar/event?eid=${id}` : null;
};

const linkLine = (e: CalEvent) => {
  const href = eventHref(e);
  return href ? `- Evento: [${md(e.title)}](${href})` : null;
};

export function eventNoteText(title: string, e: CalEvent): string {
  const about = md(plainText(e.description));
  return [
    `# ${title}`,
    '',
    `- Quando: ${whenText(e)}`,
    ...(e.location.trim() ? [`- Onde: ${md(e.location)}`] : []),
    ...(about ? [`- Descrição: ${about}`] : []),
    linkLine(e),
    '',
    '## Anotações',
    '',
    '',
  ]
    .filter((l) => l !== null)
    .join('\n');
}

/** Visitas/2026-12-10 Visita técnica.md, já com os dados do evento. */
export async function createEventNote(storage: Storage, e: CalEvent): Promise<string> {
  const path = await freePath(storage, VISITS_DIR, `${dateKey(e.start)} ${e.title}`);
  await storage.write(path, eventNoteText(noteTitle(path), e));
  return path;
}

/** Liga uma nota que já existe: a linha do evento entra logo abaixo do título. */
export function linkEvent(markdown: string, e: CalEvent): string {
  const id = eidOf(e.link);
  const line = linkLine(e);
  if (!id || !line || eidsIn(markdown).has(id)) return markdown;
  const m = /^(?:\s*\n)?# [^\n]*\n?/.exec(markdown);
  const head = m ? m[0].replace(/\n*$/, '\n') : '';
  const rest = markdown.slice(m?.[0].length ?? 0).replace(/^\n+/, '');
  // Já há uma lista logo abaixo do título (ex.: outro evento): entra nela.
  return `${head}${head ? '\n' : ''}${line}\n${/^- /.test(rest) ? '' : '\n'}${rest}`;
}

/** Desfaz a ligação: tira a linha que o Ânodo pôs; num link no meio do texto, deixa só o texto. */
export function unlinkEvent(markdown: string, eid: string): string {
  const own = (s: string) => eidsIn(s).has(eid);
  return markdown
    .split('\n')
    .filter((l) => !(/^\s*[-*] Evento: \[(?:\\.|[^\]\\])*\]\([^)]*\)\s*$/.test(l) && own(l)))
    .map((l) => (own(l) ? l.replace(/\[((?:\\.|[^\]\\])*)\]\(([^)]*)\)/g, (all, text: string, href: string) => (own(href) ? text : all)) : l))
    .join('\n');
}

// ---------- Link de uma nota para outra ----------

/** "/Visitas/2026-12-10%20Visita.md": mesmo formato das imagens e dos artefatos. */
export const noteHref = (path: string) => `/${path.split('/').map((p) => encodeURIComponent(p).replace(/[()'!*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/')}`;

export function hrefToNote(href: string): string | null {
  if (!href.startsWith('/') || href.startsWith('//')) return null;
  try {
    const p = decodeURIComponent(href.slice(1));
    return /\.(md|txt)$/i.test(p) && !/^(\.anodo|Artefatos|Anexos)\//.test(p) && !p.split('/').includes('..') ? p : null;
  } catch {
    return null;
  }
}

/** Depois de renomear ou mover: acerta os links que apontavam para o caminho antigo (nota ou pasta). */
export function remapNoteLinks(markdown: string, from: string, to: string): string {
  return markdown.replace(/\]\((\/[^)\s]+)\)/g, (all, href: string) => {
    const p = hrefToNote(href);
    if (!p || !(p === from || p.startsWith(`${from}/`))) return all;
    return `](${noteHref(to + p.slice(from.length))})`;
  });
}

// ---------- Link no diário do dia do evento ----------
// A nota do dia só nasce no dia (é quando as tarefas pendentes passam para ela). Se o
// evento é no futuro, o link espera aqui e entra quando o diário daquele dia existir.

export interface PendingLink {
  eid: string;
  day: string; // AAAA-MM-DD
}

export function parsePending(json: string | null): PendingLink[] {
  try {
    const v: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is PendingLink => typeof x?.eid === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x?.day)) : [];
  } catch {
    return [];
  }
}

const readPending = async (storage: Storage) => ((await storage.exists(PENDING_PATH)) ? parsePending(await storage.read(PENDING_PATH)) : []);

export function addDiaryLink(markdown: string, note: string, time: string): string {
  const href = noteHref(note);
  if (markdown.includes(`](${href})`)) return markdown;
  const line = `- ${time ? `${time} · ` : ''}[${md(noteTitle(note))}](${href})`;
  const lines = markdown.replace(/\n*$/, '').split('\n');
  const i = lines.findIndex((l) => /^## Visitas\s*$/.test(l));
  if (i < 0) return `${lines.join('\n')}\n\n## Visitas\n\n${line}\n`;
  let end = i + 1;
  for (let j = i + 1; j < lines.length && !/^#{1,6} /.test(lines[j]); j++) if (lines[j].trim()) end = j + 1;
  const gap = end === i + 1 ? [''] : [];
  const after = lines.slice(end);
  return [...lines.slice(0, end), ...gap, line, ...(after.length && after[0].trim() ? [''] : []), ...after].join('\n') + '\n';
}

export interface DiaryDeps {
  storage: Storage;
  /** Reescreve uma nota, inclusive se ela estiver aberta. */
  rewrite: (path: string, fn: (t: string) => string) => Promise<void>;
}

const timeOf = (e: CalEvent) => (e.allDay ? '' : formatTime(e.start));

/** Liga a nota ao diário do dia do evento, agora ou quando o dia chegar. */
export async function linkInDiary({ storage, rewrite }: DiaryDeps, e: CalEvent, note: string, now = new Date()): Promise<void> {
  const day = startOfDay(e.start);
  const future = day > startOfDay(now);
  if (!future || (await storage.exists(diaryPath(day)))) {
    await rewrite(await ensureDiary(storage, day, now), (t) => addDiaryLink(t, note, timeOf(e)));
    return;
  }
  const eid = eidOf(e.link);
  if (!eid) return;
  const list = (await readPending(storage)).filter((p) => p.eid !== eid);
  await storage.write(PENDING_PATH, JSON.stringify([...list, { eid, day: dateKey(day) }], null, 2));
}

/**
 * Põe no diário os links cujo dia chegou. Antes acompanha eventos que mudaram de dia.
 * `notesOf` devolve as notas ligadas ao evento; se a nota foi excluída, o link some.
 */
export async function flushPendingLinks(deps: DiaryDeps, events: CalEvent[], notesOf: (eid: string) => string[], now = new Date()): Promise<boolean> {
  const list = await readPending(deps.storage);
  if (!list.length) return false;
  const byEid = new Map(events.map((e) => [eidOf(e.link), e]));
  const today = dateKey(now);
  const left: PendingLink[] = [];
  let changed = false;
  for (const p of list) {
    const e = byEid.get(p.eid);
    const day = e ? dateKey(e.start) : p.day;
    if (day > today) {
      left.push({ eid: p.eid, day });
      changed ||= day !== p.day;
      continue;
    }
    changed = true;
    const note = notesOf(p.eid).find((n) => !n.startsWith('Diário/'));
    if (note) await deps.rewrite(await ensureDiary(deps.storage, fromDateKey(day), now), (t) => addDiaryLink(t, note, e ? timeOf(e) : ''));
  }
  if (changed) await deps.storage.write(PENDING_PATH, JSON.stringify(left, null, 2));
  return changed;
}
