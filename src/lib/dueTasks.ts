import { fromDateKey, dateKey } from './calendar';
import { diaryDateOf } from './vault';

// Tarefas com prazo: caixinhas das notas com "(até 30/12/2026)" no texto. O prazo fica
// escrito na própria nota, então vale em qualquer editor e acompanha a nota.

const DUE = /\s*\(até (\d{2})\/(\d{2})\/(\d{4})\)/;
const FROM = /\s*\(de \d{2}\/\d{2}\)\s*$/;

export interface DueTask {
  path: string;
  /** Linha exata no arquivo e qual das iguais ela é, para marcar a certa. */
  line: string;
  nth: number;
  text: string;
  due: Date;
  done: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const dueText = (d: Date) => `(até ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()})`;

export function dueOf(text: string): Date | null {
  const m = DUE.exec(text);
  if (!m) return null;
  const d = new Date(+m[3], +m[2] - 1, +m[1]);
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[1] ? d : null; // 31/02 não existe
}

/**
 * O que trocar no texto da tarefa para pôr, mudar ou tirar o prazo. O "(de 17/12)" do
 * diário continua no fim, porque é assim que ele reconhece a tarefa que veio de outro dia.
 */
export function dueEdit(text: string, due: Date | null): { from: number; to: number; insert: string } | null {
  const old = DUE.exec(text);
  if (old) return { from: old.index, to: old.index + old[0].length, insert: due ? `${old.index ? ' ' : ''}${dueText(due)}` : '' };
  if (!due) return null;
  const at = FROM.exec(text)?.index ?? text.replace(/\s+$/, '').length;
  return { from: at, to: at, insert: `${at ? ' ' : ''}${dueText(due)}` };
}

/** Tira do texto o que é marcação de Markdown, para mostrar numa lista. */
export function plainTask(s: string): string {
  return s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)(.+?)\1/g, '$2')
    .replace(/(^|\s)[*_](\S(?:.*?\S)?)[*_](?=\s|$)/g, '$1$2')
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1')
    .trim();
}

const TASK = /^(\s*(?:[-*+]|\d+[.)]) \[)([ xX])(\] .*)$/;

export function tasksIn(path: string, markdown: string): DueTask[] {
  const out: DueTask[] = [];
  const seen = new Map<string, number>();
  let fence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (fence) continue;
    const m = TASK.exec(line);
    if (!m) continue;
    const nth = seen.get(line) ?? 0;
    seen.set(line, nth + 1);
    const raw = m[3].slice(2);
    const due = dueOf(raw);
    if (!due) continue;
    out.push({ path, line, nth, due, done: m[2] !== ' ', text: plainTask(raw.replace(DUE, '').replace(FROM, '')) || 'Tarefa sem texto' });
  }
  return out;
}

/**
 * Todas as tarefas com prazo. Uma tarefa que passou de um diário para o outro existe nas
 * duas notas: vale só a do diário mais novo.
 */
export function collectTasks(notes: Iterable<{ path: string; text: string }>): DueTask[] {
  const out: DueTask[] = [];
  const diary = new Map<string, { day: number; tasks: DueTask[] }>();
  for (const n of notes) {
    if (!n.path.toLowerCase().endsWith('.md') || !n.text.includes('(até ')) continue;
    const day = diaryDateOf(n.path)?.getTime();
    for (const t of tasksIn(n.path, n.text)) {
      if (day === undefined) {
        out.push(t);
        continue;
      }
      const key = `${t.text}|${dateKey(t.due)}`;
      const cur = diary.get(key);
      if (!cur || day > cur.day) diary.set(key, { day, tasks: [t] });
      else if (day === cur.day) cur.tasks.push(t);
    }
  }
  for (const d of diary.values()) out.push(...d.tasks);
  return out.sort((a, b) => a.due.getTime() - b.due.getTime() || a.text.localeCompare(b.text, 'pt-BR'));
}

/** Marca ou desmarca a tarefa no texto da nota. null = a linha não está mais lá. */
export function setTaskDone(markdown: string, t: Pick<DueTask, 'line' | 'nth'>, done: boolean): string | null {
  const lines = markdown.split('\n');
  let n = 0;
  for (let i = 0; i < lines.length; i++) {
    const cr = lines[i].endsWith('\r') ? '\r' : '';
    if (lines[i].slice(0, lines[i].length - cr.length) !== t.line || n++ !== t.nth) continue;
    lines[i] = t.line.replace(TASK, (_, a: string, _x: string, b: string) => `${a}${done ? 'x' : ' '}${b}`) + cr;
    return lines.join('\n');
  }
  return null;
}

export type DueGroup = 'atrasada' | 'hoje' | 'proxima';
export function dueGroup(t: DueTask, now = new Date()): DueGroup {
  const today = fromDateKey(dateKey(now)).getTime();
  return t.due.getTime() < today ? 'atrasada' : t.due.getTime() === today ? 'hoje' : 'proxima';
}
