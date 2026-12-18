import type { Entry, Storage } from './storage';
import { autoValues } from './keywords';
import { APP_DIR, diaryDateOf, diaryPath, formatTime } from './vault';

// Diário: uma nota por dia, criada sozinha a partir do "modelo do diário"
// (Configurações › Diário). As tarefas não marcadas do último dia passam para o
// dia novo; as anotações livres ficam no dia delas.

export const DIARY_CONFIG_PATH = `${APP_DIR}/diario.json`;

export const DEFAULT_DIARY_TEMPLATE = '# {{dia_semana}}, {{data}}\n\n## Tarefas\n\n## Anotações\n';

export interface DiaryConfig {
  template: string;
  carryTasks: boolean;
  tasksSection: string;
}

export const DEFAULT_DIARY_CONFIG: DiaryConfig = { template: DEFAULT_DIARY_TEMPLATE, carryTasks: true, tasksSection: 'Tarefas' };

export function parseDiaryConfig(json: string | null): DiaryConfig {
  const c = { ...DEFAULT_DIARY_CONFIG };
  if (!json) return c;
  try {
    const raw = JSON.parse(json) as Partial<DiaryConfig>;
    if (typeof raw.template === 'string' && raw.template.trim()) c.template = raw.template;
    if (typeof raw.carryTasks === 'boolean') c.carryTasks = raw.carryTasks;
    if (typeof raw.tasksSection === 'string' && raw.tasksSection.trim()) c.tasksSection = raw.tasksSection.trim().slice(0, 60);
  } catch {
    /* arquivo editado à mão e quebrado: usa o padrão */
  }
  return c;
}

export async function loadDiaryConfig(storage: Storage): Promise<DiaryConfig> {
  if (!(await storage.exists(DIARY_CONFIG_PATH))) return { ...DEFAULT_DIARY_CONFIG };
  return parseDiaryConfig(await storage.read(DIARY_CONFIG_PATH).catch(() => null));
}

export async function saveDiaryConfig(storage: Storage, c: DiaryConfig): Promise<void> {
  await storage.write(DIARY_CONFIG_PATH, JSON.stringify(c, null, 2));
}

/** Preenche o modelo do diário. Só as automáticas valem aqui; títulos começam com maiúscula. */
export function renderDiaryTemplate(template: string, d: Date): string {
  const auto = autoValues(d);
  const out = template.replace(/\{\{\s*(saudacao|data|hora|dia_semana)\s*\}\}/g, (_, k: keyof typeof auto) => auto[k]);
  return out
    .split('\n')
    .map((l) => l.replace(/^(#{1,6}\s+)(\p{Ll})/u, (_, h: string, c: string) => h + c.toUpperCase()))
    .join('\n');
}

const pad = (n: number) => String(n).padStart(2, '0');
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Datas (AAAA-MM-DD) que têm nota no diário, em ordem. */
export function diaryDays(entries: Entry[]): string[] {
  const out: string[] = [];
  for (const e of entries) {
    if (e.kind !== 'file') continue;
    const d = diaryDateOf(e.path);
    if (d) out.push(dayKey(d));
  }
  return [...new Set(out)].sort();
}

/** Tarefas ainda não marcadas (☐) de uma nota. */
export function openTasks(markdown: string): string[] {
  const out: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^\s*[-*+] \[ \] (.*\S)\s*$/.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

/** "Trocar ONT" -> "Trocar ONT (de 17/12)". Quem já veio de outro dia mantém a origem. */
export function carriedTask(task: string, from: Date): string {
  return /\(de \d{2}\/\d{2}\)$/.test(task) ? task : `${task} (de ${pad(from.getDate())}/${pad(from.getMonth() + 1)})`;
}

/** Coloca as tarefas logo abaixo do título da seção (ou cria a seção no fim). */
export function insertTasks(markdown: string, section: string, tasks: string[]): string {
  if (!tasks.length) return markdown;
  const block = tasks.map((t) => `- [ ] ${t}`);
  const lines = markdown.split('\n');
  const want = section.trim().toLowerCase();
  const i = lines.findIndex((l) => /^#{1,6}\s+/.test(l) && l.replace(/^#{1,6}\s+/, '').trim().toLowerCase() === want);
  if (i < 0) return `${markdown.replace(/\n*$/, '')}\n\n## ${section}\n\n${block.join('\n')}\n`;
  // Pula a linha em branco logo depois do título.
  let at = i + 1;
  if (lines[at] === '') at++;
  const after = lines.slice(at);
  const sep = after.length && after[0].trim() !== '' && !/^\s*[-*+] \[[ x]\]/.test(after[0]) ? [''] : [];
  return [...lines.slice(0, i + 1), '', ...block, ...sep, ...after].join('\n').replace(/\n{3,}/g, '\n\n');
}

/** Abre a nota do dia, criando se ainda não existe. */
export async function ensureDiary(storage: Storage, d = new Date(), now = new Date()): Promise<string> {
  const path = diaryPath(d);
  if (await storage.exists(path)) return path;
  const config = await loadDiaryConfig(storage);
  let text = renderDiaryTemplate(config.template, d);
  if (!text.endsWith('\n')) text += '\n';

  // Tarefas pendentes só passam para o dia de hoje, vindas da última nota anterior.
  if (config.carryTasks && sameDay(d, now)) {
    const today = dayKey(d);
    const before = diaryDays(await storage.list()).filter((k) => k < today);
    const last = before.at(-1);
    if (last) {
      const [y, m, day] = last.split('-').map(Number);
      const from = new Date(y, m - 1, day);
      const tasks = openTasks(await storage.read(diaryPath(from)).catch(() => ''));
      text = insertTasks(text, config.tasksSection, tasks.map((t) => carriedTask(t, from)));
    }
  }
  await storage.write(path, text);
  return path;
}

/** Acrescenta um bloco com horário no fim da nota do dia. */
export async function appendToDiary(storage: Storage, title: string, body: string, d = new Date()): Promise<string> {
  const path = await ensureDiary(storage, d, d);
  await appendBlock(storage, path, title, body, d);
  return path;
}

/** Acrescenta "## 11:04 · Título" + texto no fim de qualquer nota. */
export async function appendBlock(storage: Storage, path: string, title: string, body: string, d = new Date()): Promise<void> {
  const current = await storage.read(path);
  const sep = current.endsWith('\n\n') ? '' : current.endsWith('\n') ? '\n' : '\n\n';
  await storage.write(path, `${current}${sep}## ${formatTime(d)} · ${title}\n\n${body.trim()}\n\n`);
}
