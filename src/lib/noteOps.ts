import { TRASH_PREFIX, basename, dirname, joinPath, type Entry, type Storage } from './storage';
import { LIBRARY_META_DIR, metaPath } from './library';
import { APP_DIR, freePath, isNote, noteTitle, safeFileName } from './vault';
import { historyDir, moveHistory, moveHistoryTo, saveFileVersion } from './history';

// Operações de organização: título/nome, mover, duplicar, Lixeira e favoritas.

const ext = (p: string) => (/\.(md|txt)$/i.exec(p)?.[0] ?? '').toLowerCase();

/** Primeiro caminho livre para um item (nota ou pasta) dentro de uma pasta. */
async function freeTarget(storage: Storage, dir: string, name: string): Promise<string> {
  const e = ext(name);
  const stem = e ? name.slice(0, -e.length) : name;
  return freePath(storage, dir, stem, e);
}

/**
 * Troca o título da nota: o nome do arquivo acompanha, e o "# Título" da
 * primeira linha também, se ele era igual ao título antigo.
 */
export async function retitleNote(storage: Storage, path: string, newTitle: string): Promise<string> {
  const title = safeFileName(newTitle);
  const oldTitle = noteTitle(path);
  if (title === oldTitle) return path;
  const dir = dirname(path);
  const e = ext(path) || '.md';
  const sameName = joinPath(dir, title + e);
  // Mesmo nome só mudando maiúsculas: no Windows é o mesmo arquivo.
  const target = sameName.toLowerCase() === path.toLowerCase() ? sameName : await freePath(storage, dir, title, e);

  await saveFileVersion(storage, path);
  if (e === '.md') {
    const text = await storage.read(path);
    const first = text.split('\n', 1)[0];
    if (first.trim() === `# ${oldTitle}`) {
      await storage.write(path, `# ${newTitle.trim()}` + text.slice(first.length));
    }
  }
  if (target !== path) {
    if (target.toLowerCase() === path.toLowerCase()) await renameCase(storage, path, target);
    else {
      await storage.rename(path, target);
      await moveHistory(storage, path, target);
    }
  }
  return target;
}

/** No Windows "nota.md" e "Nota.md" são o mesmo arquivo: troca em dois passos (e o histórico junto). */
async function renameCase(storage: Storage, path: string, target: string): Promise<void> {
  const tmp = `${path}.renomeando`;
  await storage.rename(path, tmp);
  await storage.rename(tmp, target);
  const htmp = `${historyDir(path)}.renomeando`;
  await moveHistoryTo(storage, path, htmp);
  if (await storage.exists(htmp)) await storage.rename(htmp, historyDir(target));
}

/** Move nota ou pasta para outra pasta (sem sobrescrever). */
export async function moveItem(storage: Storage, path: string, destDir: string): Promise<string> {
  if (dirname(path) === destDir) return path;
  if (destDir === path || destDir.startsWith(path + '/')) throw new Error('Não dá para mover uma pasta para dentro dela mesma.');
  const target = await freeTarget(storage, destDir, basename(path));
  await saveFileVersion(storage, path).catch(() => null); // pasta: não há versão a guardar
  await storage.rename(path, target);
  await moveHistory(storage, path, target);
  return target;
}

/** Renomeia uma pasta. */
export async function renameFolder(storage: Storage, path: string, newName: string): Promise<string> {
  const name = safeFileName(newName);
  if (name === basename(path)) return path;
  if (name.toLowerCase() === basename(path).toLowerCase()) {
    const same = joinPath(dirname(path), name);
    await renameCase(storage, path, same);
    return same;
  }
  const target = await freePath(storage, dirname(path), name, '');
  await storage.rename(path, target);
  await moveHistory(storage, path, target);
  return target;
}

export async function duplicateNote(storage: Storage, path: string): Promise<string> {
  const e = ext(path) || '.md';
  const target = await freePath(storage, dirname(path), `${noteTitle(path)} (cópia)`, e);
  let text = await storage.read(path);
  if (e === '.md' && text.startsWith(`# ${noteTitle(path)}`)) text = `# ${noteTitle(target)}` + text.slice(`# ${noteTitle(path)}`.length);
  await storage.write(target, text);
  return target;
}

// ---------- Lixeira ----------
// Cada exclusão vira uma pasta .anodo/lixeira/AAAAMMDD-HHMMSS-mmm-<n|p><níveis>/ com o caminho
// original dentro, assim restaurar é só mover de volta. O sufixo diz se era nota (n) ou pasta (p)
// e quantos níveis tem o caminho original. O histórico de versões vai junto, em
// <balde>/.historico/<caminho original>, e volta ao restaurar.

const TRASH_HISTORY = '.historico';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
export function trashStamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pad(d.getMilliseconds(), 3)}`;
}

function parseBucket(name: string): { at: Date; kind: 'file' | 'dir'; depth: number } | null {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})-([np])(\d+)$/.exec(name);
  if (!m) return null;
  return { at: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], +m[7]), kind: m[8] === 'p' ? 'dir' : 'file', depth: +m[9] };
}

/** Arquivos que acompanham uma imagem anotada (original e edição). */
const isCompanion = (p: string) => /\.(anodo\.json|original\.[a-z0-9]+)$/i.test(p);

/**
 * Manda para a Lixeira. `companions` vão no mesmo balde e voltam juntos ao restaurar
 * (ex.: o original e o arquivo de edição de uma captura).
 */
export async function moveToTrash(storage: Storage, path: string, now = new Date(), companions: string[] = []): Promise<string> {
  const own = path === APP_DIR || path.startsWith(APP_DIR + '/');
  if (own && !/^\.anodo\/(modelos|assinaturas|comandos)\/[^/]+$/.test(path)) throw new Error('Esta pasta é do próprio Ânodo.');
  const kind = (await storage.list()).some((e) => e.path === path && e.kind === 'dir') ? 'p' : 'n';
  const suffix = `-${kind}${path.split('/').length}`;
  let t = now.getTime();
  while (await storage.exists(TRASH_PREFIX + trashStamp(new Date(t)) + suffix)) t++;
  const bucket = `${TRASH_PREFIX}${trashStamp(new Date(t))}${suffix}`;
  const target = `${bucket}/${path}`;
  // Histórico é só de texto: PDF ou imagem não vira versão.
  if (kind === 'n' && isNote(path)) await saveFileVersion(storage, path, now).catch(() => null);
  await storage.rename(path, target);
  await moveHistoryTo(storage, path, `${bucket}/${TRASH_HISTORY}/${path}`);
  for (const c of companions) if (c !== path && (await storage.exists(c))) await storage.rename(c, `${bucket}/${c}`);
  return target;
}

export interface TrashItem {
  bucket: string; // .anodo/lixeira/<carimbo>
  originalPath: string;
  kind: 'file' | 'dir';
  deletedAt: Date;
}

/** Itens na Lixeira, do mais recente para o mais antigo. */
export function listTrash(entries: Entry[]): TrashItem[] {
  const seen = new Map<string, TrashItem>();
  for (const e of entries) {
    if (!e.path.startsWith(TRASH_PREFIX)) continue;
    const rest = e.path.slice(TRASH_PREFIX.length);
    const i = rest.indexOf('/');
    if (i < 0) continue;
    const name = rest.slice(0, i);
    if (rest.slice(i + 1).split('/')[0] === TRASH_HISTORY) continue;
    const info = parseBucket(name);
    const parts = rest.slice(i + 1).split('/');
    if (!info || parts.length < info.depth) continue;
    const originalPath = parts.slice(0, info.depth).join('/');
    if (`${parts.join('/')}/`.startsWith(LIBRARY_META_DIR)) continue; // dados de um arquivo da biblioteca, que está no mesmo balde
    const cur = seen.get(name);
    if (cur && !(isCompanion(cur.originalPath) && !isCompanion(originalPath))) continue;
    seen.set(name, { bucket: TRASH_PREFIX + name, originalPath, kind: info.kind, deletedAt: info.at });
  }
  return [...seen.values()].sort((a, b) => b.deletedAt.getTime() - a.deletedAt.getTime());
}

/** "Manual.pdf" ocupado -> "Manual 2.pdf" (a extensão continua no fim). */
function freeRestoreTarget(storage: Storage, item: TrashItem): Promise<string> {
  const name = basename(item.originalPath);
  const e = item.kind === 'file' ? (/\.[a-z0-9]+$/i.exec(name)?.[0] ?? '') : '';
  return freePath(storage, dirname(item.originalPath), name.slice(0, name.length - e.length), e);
}

/** Devolve ao lugar de origem (ou ao lado, se já existir algo com o mesmo nome). */
export async function restoreFromTrash(storage: Storage, item: TrashItem): Promise<string> {
  const target = (await storage.exists(item.originalPath))
    ? await freeRestoreTarget(storage, item)
    : item.originalPath;
  await storage.rename(`${item.bucket}/${item.originalPath}`, target);
  const hist = `${item.bucket}/${TRASH_HISTORY}/${item.originalPath}`;
  if (await storage.exists(hist)) {
    if (await storage.exists(historyDir(target))) {
      for (const e of await storage.listUnder(hist)) {
        const dest = historyDir(target) + e.path.slice(hist.length);
        if (e.kind === 'file' && !(await storage.exists(dest))) await storage.rename(e.path, dest);
      }
    } else await storage.rename(hist, historyDir(target));
  }
  // O que foi junto (original e edição de uma imagem) volta para o mesmo lugar.
  const meta = `${item.bucket}/${metaPath(item.originalPath)}`;
  for (const e of await storage.listUnder(item.bucket)) {
    // Os dados de um arquivo da biblioteca seguem o nome com que ele voltou.
    const rel = e.path === meta ? metaPath(target) : e.path.slice(item.bucket.length + 1);
    if (e.kind !== 'file' || rel.split('/')[0] === TRASH_HISTORY) continue;
    if (!(await storage.exists(rel))) await storage.rename(e.path, rel);
  }
  await storage.remove(item.bucket);
  return target;
}

export async function deleteForever(storage: Storage, item: TrashItem): Promise<void> {
  await storage.remove(item.bucket);
}

/** Esvazia sozinha o que está na Lixeira há mais de N dias. */
export async function purgeTrash(storage: Storage, entries: Entry[], now = new Date(), days = 30): Promise<number> {
  const limit = now.getTime() - days * 86_400_000;
  let n = 0;
  for (const item of listTrash(entries)) {
    if (item.deletedAt.getTime() < limit) {
      await storage.remove(item.bucket);
      n++;
    }
  }
  return n;
}

// ---------- Favoritas ----------

export const FAVORITES_PATH = `${APP_DIR}/favoritas.json`;

export function parseFavorites(json: string | null): string[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Ajusta a lista depois de renomear/mover (from -> to) ou excluir (to = null). */
export function remapFavorites(list: string[], from: string, to: string | null): string[] {
  const out: string[] = [];
  for (const p of list) {
    if (p === from || p.startsWith(from + '/')) {
      if (to !== null) out.push(to + p.slice(from.length));
    } else out.push(p);
  }
  return out;
}
