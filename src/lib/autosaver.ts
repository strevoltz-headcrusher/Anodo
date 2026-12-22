import type { Storage } from './storage';

export type SaveState = { kind: 'idle' } | { kind: 'pending' } | { kind: 'saved'; at: Date } | { kind: 'error'; message: string };

export interface AutosaverEvents {
  onState?: (s: SaveState) => void;
  onSaved?: (path: string, text: string) => void;
  /** O arquivo mudou por fora (outro PC) e vai ser gravado por cima: `disk` é o texto que estava lá. */
  onConflict?: (path: string, disk: string) => Promise<void>;
}

const under = (p: string, dir: string) => p === dir || p.startsWith(dir + '/');

/**
 * Salva as notas sozinho depois de uma pausa curta na digitação.
 *
 * - Se a gravação falhar (Drive fora do ar), o texto fica na fila e é tentado de novo,
 *   mesmo que a pessoa já esteja em outra nota.
 * - Enquanto a nota é renomeada ou movida nada é gravado; o que foi digitado nesse meio
 *   tempo vai para o caminho novo.
 * - Antes de gravar, confere se o arquivo não mudou por fora.
 */
export class Autosaver {
  events: AutosaverEvents = {};
  private path: string | null = null;
  private pending = new Map<string, string>();
  /** Último texto conhecido no disco, por nota. */
  private known = new Map<string, string>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private holds = 0;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private storage: Storage,
    private delay = 700,
    private retry = 5000,
  ) {}

  /** Nota que está no editor. */
  open(path: string | null) {
    this.path = path;
  }

  /** O texto que o editor recebeu do disco. */
  loaded(path: string, text: string) {
    this.known.set(path, text);
  }

  change(text: string) {
    if (!this.path) return;
    this.pending.set(this.path, text);
    this.events.onState?.({ kind: 'pending' });
    this.schedule(this.delay);
  }

  flush(): Promise<void> {
    this.clearTimer();
    this.chain = this.chain.then(() => this.writeAll());
    return this.chain;
  }

  /** Renomeia, move ou exclui sem corrida com a digitação. `op` devolve o caminho novo (null = excluída). */
  async relocate(from: string, op: () => Promise<string | null>): Promise<string | null> {
    await this.flush();
    this.holds++;
    try {
      const to = await op();
      const map = (p: string) => (under(p, from) ? (to === null ? null : to + p.slice(from.length)) : p);
      this.pending = this.remap(this.pending, map);
      this.known = this.remap(this.known, map);
      if (this.path) this.path = map(this.path);
      // Renomear também pode ter trocado o "# Título" dentro do arquivo.
      if (to !== null && this.known.has(to)) {
        const disk = await this.storage.read(to).catch(() => null);
        if (disk !== null) this.known.set(to, disk);
      }
      return to;
    } finally {
      this.holds--;
      if (this.pending.size) this.schedule(this.delay);
    }
  }

  /** Texto novo do disco se a nota mudou por fora e não há nada digitado esperando; senão, null. */
  async checkExternal(path: string): Promise<string | null> {
    let found: string | null = null;
    this.chain = this.chain.then(async () => {
      const base = this.known.get(path);
      if (base === undefined || this.holds || this.pending.has(path)) return;
      const disk = await this.storage.read(path).catch(() => null);
      if (disk === null || disk === base || this.pending.has(path) || this.holds || !this.known.has(path)) return;
      this.known.set(path, disk);
      found = disk;
    });
    await this.chain;
    return found;
  }

  private remap(m: Map<string, string>, f: (p: string) => string | null) {
    const out = new Map<string, string>();
    for (const [p, t] of m) {
      const n = f(p);
      if (n !== null) out.set(n, t);
    }
    return out;
  }

  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(ms: number) {
    this.clearTimer();
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private async writeAll(): Promise<void> {
    for (const path of [...this.pending.keys()]) {
      if (this.holds) return; // relocate agenda de novo ao terminar
      const text = this.pending.get(path);
      if (text === undefined) continue;
      try {
        const base = this.known.get(path);
        if (base !== undefined) {
          const disk = await this.storage.read(path).catch(() => null);
          if (disk !== null && disk !== base && disk !== text) await this.events.onConflict?.(path, disk);
        }
        await this.storage.write(path, text);
        this.known.set(path, text);
        if (this.pending.get(path) === text) this.pending.delete(path);
        if (path === this.path && !this.pending.has(path)) this.events.onState?.({ kind: 'saved', at: new Date() });
        this.events.onSaved?.(path, text);
      } catch (e) {
        this.events.onState?.({ kind: 'error', message: String(e) });
        this.schedule(this.retry);
      }
    }
  }
}
