// Acesso à pasta de notas (o "cofre de arquivos").
// Todos os caminhos são relativos à raiz da pasta e usam "/" como separador.
// No app Windows quem faz o trabalho é o Rust (src-tauri); no navegador
// (desenvolvimento e futura versão web) usamos um armazenamento em memória.

/** Lixeira do Ânodo: daqui as coisas podem ser apagadas de vez. */
export const TRASH_PREFIX = '.anodo/lixeira/';
/** Histórico de versões das notas: a limpeza automática apaga versões antigas daqui. */
export const HISTORY_PREFIX = '.anodo/historico/';

/** Só nestas áreas algo pode ser apagado de vez. */
export const REMOVABLE_PREFIXES = [TRASH_PREFIX, HISTORY_PREFIX];

export function isRemovable(path: string): boolean {
  return REMOVABLE_PREFIXES.some((p) => path.startsWith(p) && path.length > p.length);
}

export interface Entry {
  path: string; // relativo à raiz, ex.: "Clientes/Cliente X/OS 4471.md"
  kind: 'file' | 'dir';
  modified: number; // epoch ms
}

export interface Storage {
  readonly root: string;
  /** Tudo da pasta, menos o histórico de versões (que pode ter milhares de arquivos). */
  list(): Promise<Entry[]>;
  /** Tudo dentro de uma subpasta (recursivo). Pasta que não existe devolve lista vazia. */
  listUnder(dir: string): Promise<Entry[]>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
  /** Arquivos binários (imagens). */
  readBytes(path: string): Promise<Uint8Array>;
  writeBytes(path: string, data: Uint8Array): Promise<void>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /** Apaga de vez. Só é aceito dentro da Lixeira e do histórico (.anodo/lixeira, .anodo/historico). */
  remove(path: string): Promise<void>;
  /** Copia um arquivo de fora (ex.: foto escolhida no PC) para dentro da pasta de notas. */
  copyIn(source: string, dest: string): Promise<void>;
  /** Copia .txt e .md de uma pasta externa para dentro da pasta de notas. Retorna quantos arquivos vieram. */
  importFolder(source: string, dest: string): Promise<number>;
}

/** Normaliza e valida um caminho relativo: sem "..", sem raiz absoluta. */
export function cleanPath(p: string): string {
  const parts = p.replace(/\\/g, '/').split('/').filter((s) => s && s !== '.');
  if (parts.some((s) => s === '..')) throw new Error(`Caminho inválido: ${p}`);
  if (/^[a-zA-Z]:$/.test(parts[0] ?? '')) throw new Error(`Caminho absoluto não permitido: ${p}`);
  return parts.join('/');
}

export function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export function basename(p: string): string {
  return p.slice(p.lastIndexOf('/') + 1);
}

export function joinPath(...parts: string[]): string {
  return cleanPath(parts.filter(Boolean).join('/'));
}

/** Armazenamento em memória: usado no navegador e nos testes. */
export class MemoryStorage implements Storage {
  readonly root = 'memória';
  private files = new Map<string, { content: string; modified: number; bytes?: Uint8Array }>();
  private dirs = new Set<string>();

  constructor(seed: Record<string, string> = {}) {
    for (const [p, c] of Object.entries(seed)) this.put(cleanPath(p), c);
  }

  private put(path: string, content: string) {
    this.files.set(path, { content, modified: Date.now() });
    let d = dirname(path);
    while (d) {
      this.dirs.add(d);
      d = dirname(d);
    }
  }

  private all(): Entry[] {
    const out: Entry[] = [];
    for (const d of this.dirs) out.push({ path: d, kind: 'dir', modified: 0 });
    for (const [p, f] of this.files) out.push({ path: p, kind: 'file', modified: f.modified });
    return out;
  }

  async list(): Promise<Entry[]> {
    const hidden = HISTORY_PREFIX.slice(0, -1);
    return this.all().filter((e) => e.path !== hidden && !e.path.startsWith(HISTORY_PREFIX));
  }

  async listUnder(dir: string): Promise<Entry[]> {
    const d = cleanPath(dir);
    return this.all().filter((e) => e.path.startsWith(d + '/'));
  }

  async readBytes(path: string): Promise<Uint8Array> {
    const f = this.files.get(cleanPath(path));
    if (!f) throw new Error(`Arquivo não encontrado: ${path}`);
    return f.bytes ?? new TextEncoder().encode(f.content);
  }

  async writeBytes(path: string, data: Uint8Array): Promise<void> {
    const p = cleanPath(path);
    this.put(p, '');
    this.files.get(p)!.bytes = new Uint8Array(data);
  }

  async read(path: string): Promise<string> {
    const f = this.files.get(cleanPath(path));
    if (!f) throw new Error(`Arquivo não encontrado: ${path}`);
    return f.content;
  }

  async write(path: string, content: string): Promise<void> {
    this.put(cleanPath(path), content);
  }

  async mkdir(path: string): Promise<void> {
    let d = cleanPath(path);
    while (d) {
      this.dirs.add(d);
      d = dirname(d);
    }
  }

  async rename(from: string, to: string): Promise<void> {
    const a = cleanPath(from);
    const b = cleanPath(to);
    if (await this.exists(b)) throw new Error(`Já existe: ${to}`);
    for (const [p, f] of [...this.files]) {
      if (p === a || p.startsWith(a + '/')) {
        this.files.delete(p);
        this.put(b + p.slice(a.length), f.content);
        if (f.bytes) this.files.get(b + p.slice(a.length))!.bytes = f.bytes;
      }
    }
    for (const d of [...this.dirs]) {
      if (d === a || d.startsWith(a + '/')) {
        this.dirs.delete(d);
        this.dirs.add(b + d.slice(a.length));
      }
    }
  }

  async exists(path: string): Promise<boolean> {
    const p = cleanPath(path);
    return this.files.has(p) || this.dirs.has(p);
  }

  async remove(path: string): Promise<void> {
    const p = cleanPath(path);
    if (!isRemovable(p)) throw new Error('Só é possível apagar de vez itens da Lixeira.');
    for (const f of [...this.files.keys()]) if (f === p || f.startsWith(p + '/')) this.files.delete(f);
    for (const d of [...this.dirs]) if (d === p || d.startsWith(p + '/')) this.dirs.delete(d);
  }

  async importFolder(): Promise<number> {
    throw new Error('Importar pasta só funciona no app do Windows.');
  }

  async copyIn(): Promise<void> {
    throw new Error('Abrir arquivos do PC só funciona no app do Windows.');
  }
}
