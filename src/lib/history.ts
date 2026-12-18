import { HISTORY_PREFIX, basename, type Storage } from './storage';
import { diffStats } from './diff';

// Histórico de versões das notas.
//
// Cada nota tem uma pasta em .anodo/historico/ com o mesmo caminho da nota, e cada
// versão é uma cópia inteira do texto naquele momento:
//
//   .anodo/historico/Clientes/OS 4471.md/20261218-110412-031_+12-3.md
//
// O nome do arquivo guarda a hora e o tamanho da mudança em relação à versão
// anterior, assim a lista abre sem precisar ler cada versão.

export interface Version {
  path: string;
  at: Date;
  added: number;
  removed: number;
}

export const historyDir = (notePath: string) => HISTORY_PREFIX + notePath;

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function versionStamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;
}

const NAME_RE = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})_\+(\d+)-(\d+)\.md$/;

export function parseVersion(path: string): Version | null {
  const m = NAME_RE.exec(basename(path));
  if (!m) return null;
  return { path, at: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]), added: +m[8], removed: +m[9] };
}

/** Versões de uma nota, da mais nova para a mais antiga. */
export async function listVersions(storage: Storage, notePath: string): Promise<Version[]> {
  const dir = historyDir(notePath);
  const out: Version[] = [];
  for (const e of await storage.listUnder(dir)) {
    if (e.kind !== 'file' || e.path.slice(dir.length + 1).includes('/')) continue;
    const v = parseVersion(e.path);
    if (v) out.push(v);
  }
  return out.sort((a, b) => b.at.getTime() - a.at.getTime());
}

const DAY = 86_400_000;

/**
 * Quais versões apagar: nos últimos 30 dias fica tudo; de 30 dias a 1 ano fica a
 * última de cada dia; com mais de 1 ano, a última de cada mês.
 */
export function versionsToPrune(versions: { path: string; at: Date }[], now: Date): string[] {
  const sorted = [...versions].sort((a, b) => b.at.getTime() - a.at.getTime());
  const kept = new Set<string>();
  const drop: string[] = [];
  for (const v of sorted) {
    const age = now.getTime() - v.at.getTime();
    if (age <= 30 * DAY) continue;
    const d = v.at;
    const key = age <= 365 * DAY ? `d${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : `m${d.getFullYear()}-${d.getMonth()}`;
    if (kept.has(key)) drop.push(v.path);
    else kept.add(key);
  }
  return drop;
}

/**
 * Guarda uma versão com o texto atual, se ele for diferente da última versão.
 * `lastText` evita reler a última versão quando quem chama já sabe o texto dela.
 */
export async function saveVersion(storage: Storage, notePath: string, text: string, now = new Date(), lastText?: string): Promise<Version | null> {
  const versions = await listVersions(storage, notePath);
  const latest = versions[0];
  const previous = latest ? (lastText ?? (await storage.read(latest.path).catch(() => ''))) : '';
  if (latest && previous === text) return null;
  const { added, removed } = diffStats(previous, text);
  let t = now.getTime();
  // Nunca antes da última versão nem com o mesmo carimbo.
  if (latest && t <= latest.at.getTime()) t = latest.at.getTime() + 1;
  const at = new Date(t);
  const path = `${historyDir(notePath)}/${versionStamp(at)}_+${added}-${removed}.md`;
  await storage.write(path, text);
  for (const old of versionsToPrune([...versions, { path, at }], now)) await storage.remove(old).catch(() => undefined);
  return { path, at, added, removed };
}

/** Versão do arquivo como está no disco agora (antes de renomear, mover, excluir ou restaurar). */
export async function saveFileVersion(storage: Storage, notePath: string, now = new Date()): Promise<Version | null> {
  if (!(await storage.exists(notePath))) return null;
  return saveVersion(storage, notePath, await storage.read(notePath), now);
}

/**
 * Leva o histórico junto quando a nota (ou a pasta) muda de lugar.
 * `toDir` é a pasta de destino do histórico (normalmente historyDir(novoCaminho)).
 */
export async function moveHistoryTo(storage: Storage, fromNotePath: string, toDir: string): Promise<void> {
  const from = historyDir(fromNotePath);
  if (!(await storage.exists(from))) return;
  if (!(await storage.exists(toDir))) {
    await storage.rename(from, toDir);
    return;
  }
  // Já existe histórico no destino: junta as versões, arquivo por arquivo.
  for (const e of await storage.listUnder(from)) {
    if (e.kind !== 'file') continue;
    const target = toDir + e.path.slice(from.length);
    if (!(await storage.exists(target))) await storage.rename(e.path, target);
  }
}

export const moveHistory = (storage: Storage, from: string, to: string) => moveHistoryTo(storage, from, historyDir(to));

/** "Hoje", "Ontem" ou a data, para agrupar a lista. */
export function dayLabel(d: Date, now = new Date()): string {
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(now) - day(d)) / DAY);
  if (diff === 0) return 'Hoje';
  if (diff === 1) return 'Ontem';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function changeLabel(v: { added: number; removed: number }): string {
  if (!v.added && !v.removed) return 'sem mudança';
  const parts: string[] = [];
  if (v.added) parts.push(`+${v.added} ${v.added === 1 ? 'linha' : 'linhas'}`);
  if (v.removed) parts.push(`−${v.removed}`);
  return parts.join(', ');
}
