import { basename, dirname, joinPath, type Entry, type Storage } from './storage';

/** Pasta interna do Ânodo dentro da pasta de notas (modelos, assinaturas, tema). */
export const APP_DIR = '.anodo';
export const INBOX_DIR = 'Entrada';
export const DIARY_DIR = 'Diário';
export const IMPORT_DIR = 'Importados';

export const NOTE_EXT = ['.md', '.txt'];

export function isNote(path: string): boolean {
  const p = path.toLowerCase();
  return NOTE_EXT.some((e) => p.endsWith(e));
}

export function isHidden(path: string): boolean {
  return path.split('/').some((s) => s.startsWith('.'));
}

export function noteTitle(path: string): string {
  return basename(path).replace(/\.(md|txt)$/i, '');
}

export interface TreeNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  modified: number;
  children: TreeNode[];
}

/** Monta a árvore de pastas e notas, sem a pasta interna e sem arquivos que não são notas. */
/** Pastas de imagens (Galeria) e de arquivos (Artefatos): não aparecem na árvore de notas. */
export const TREE_HIDDEN = ['Anexos', 'Entrada do celular', 'Artefatos'];

export function buildTree(entries: Entry[]): TreeNode {
  const root: TreeNode = { name: '', path: '', kind: 'dir', modified: 0, children: [] };
  const dirs = new Map<string, TreeNode>([['', root]]);

  const ensureDir = (path: string): TreeNode => {
    const found = dirs.get(path);
    if (found) return found;
    const parent = ensureDir(dirname(path));
    const node: TreeNode = { name: basename(path), path, kind: 'dir', modified: 0, children: [] };
    parent.children.push(node);
    dirs.set(path, node);
    return node;
  };

  for (const e of entries) {
    if (isHidden(e.path) || TREE_HIDDEN.includes(e.path.split('/')[0])) continue;
    if (e.kind === 'dir') ensureDir(e.path);
    else if (isNote(e.path)) {
      ensureDir(dirname(e.path)).children.push({
        name: noteTitle(e.path),
        path: e.path,
        kind: 'file',
        modified: e.modified,
        children: [],
      });
    }
  }

  const sort = (n: TreeNode) => {
    n.children.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1;
      // Diário sempre no topo; o resto em ordem alfabética.
      if (a.name === DIARY_DIR) return -1;
      if (b.name === DIARY_DIR) return 1;
      return a.name.localeCompare(b.name, 'pt-BR', { numeric: true, sensitivity: 'base' });
    });
    n.children.forEach(sort);
  };
  sort(root);
  return root;
}

/** Tira do nome caracteres que o Windows não aceita em arquivos. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    // Começar com ponto esconderia a nota da árvore (é assim que as pastas internas ficam ocultas).
    .replace(/^[. ]+/, '')
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  // Nomes que o Windows reserva para dispositivos.
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned)) return `_${cleaned}`;
  return cleaned || 'Sem título';
}

/** Primeiro caminho livre: "Nota.md", "Nota 2.md", "Nota 3.md"... */
export async function freePath(storage: Storage, dir: string, name: string, ext = '.md'): Promise<string> {
  const base = safeFileName(name);
  for (let i = 1; i < 1000; i++) {
    const candidate = joinPath(dir, `${base}${i === 1 ? '' : ' ' + i}${ext}`);
    if (!(await storage.exists(candidate))) return candidate;
  }
  throw new Error('Não foi possível achar um nome livre.');
}

export async function createNote(storage: Storage, dir: string, title = 'Nova nota'): Promise<string> {
  const path = await freePath(storage, dir, title);
  await storage.write(path, `# ${title}\n\n`);
  return path;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function formatDate(d: Date): string {
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export function formatTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Diário/2026/12/2026-12-10.md */
export function diaryPath(d: Date): string {
  const y = d.getFullYear();
  const m = pad(d.getMonth() + 1);
  return `${DIARY_DIR}/${y}/${m}/${y}-${m}-${pad(d.getDate())}.md`;
}

/** Data da nota do diário pelo caminho (Diário/2026/12/2026-12-10.md), ou null se não for do diário. */
export function diaryDateOf(path: string): Date | null {
  const m = new RegExp(`^${DIARY_DIR}/(\\d{4})/(\\d{2})/(\\d{4})-(\\d{2})-(\\d{2})\\.md$`).exec(path);
  if (!m || m[1] !== m[3] || m[2] !== m[4]) return null;
  return new Date(+m[3], +m[4] - 1, +m[5]);
}
