import type { Storage } from './storage';
import { LEGACY_STARTER_HASHES, STARTER_CARDS, STARTER_FILES, STARTER_VERSION } from './seed';
import { moveToTrash } from './noteOps';
import { APP_DIR } from './vault';

const VERSION_PATH = `${APP_DIR}/versao-exemplos.txt`;

export function normalizeStarter(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/^usos: \d+$/m, 'usos: 0');
}

/** FNV-1a 32 bits: só para reconhecer um arquivo de exemplo intacto. */
export function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(text)) {
    h ^= c;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * Cria os exemplos que faltam e troca os exemplos de versões antigas que a
 * pessoa nunca editou. Os antigos vão para a Lixeira, nada é apagado.
 * Quem já tinha os exemplos recebe só os novos: um exemplo que a pessoa excluiu não volta.
 */
export async function ensureStarters(storage: Storage, firstTime: boolean): Promise<{ replaced: number; created: number }> {
  let current = 0;
  if (!firstTime && (await storage.exists(VERSION_PATH))) {
    current = Number.parseInt((await storage.read(VERSION_PATH)).trim(), 10) || 0;
  }
  if (current >= STARTER_VERSION) return { replaced: 0, created: 0 };

  let replaced = 0;
  if (!firstTime && current < 2) {
    const candidates = (await storage.list()).filter(
      (e) => e.kind === 'file' && /^\.anodo\/(modelos|assinaturas)\/[^/]+\.md$/.test(e.path),
    );
    for (const { path } of candidates) {
      if (LEGACY_STARTER_HASHES.has(fingerprint(normalizeStarter(await storage.read(path))))) {
        await moveToTrash(storage, path);
        replaced++;
      }
    }
  }
  let created = 0;
  for (const [path, content] of Object.entries(current < 2 ? { ...STARTER_FILES, ...STARTER_CARDS } : STARTER_CARDS)) {
    if (await storage.exists(path)) continue;
    await storage.write(path, content);
    created++;
  }
  await storage.write(VERSION_PATH, `${STARTER_VERSION}\n`);
  return { replaced, created };
}
