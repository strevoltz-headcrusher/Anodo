import { describe, expect, it } from 'vitest';
import { removeImageFromNote } from './captures';
import { renameFolder } from './noteOps';
import { MemoryStorage } from './storage';
import { signatureHtml } from './templates';
import { safeFileName } from './vault';

/** Como o Windows: "Pasta" e "pasta" são o mesmo caminho. */
class WindowsLikeStorage extends MemoryStorage {
  async exists(path: string) {
    const all = [...(await this.list()), ...(await this.listUnder('.anodo'))];
    return all.some((e) => e.path.toLowerCase() === path.toLowerCase());
  }
}

describe('correções da revisão da 0.4', () => {
  it('trocar só maiúsculas no nome da pasta não cria "Pasta 2"', async () => {
    const s = new WindowsLikeStorage({ 'clientes/a.md': 'x' });
    expect(await renameFolder(s, 'clientes', 'Clientes')).toBe('Clientes');
    expect(await s.read('Clientes/a.md')).toBe('x');
  });

  it('nomes que sumiriam da árvore ou que o Windows recusa', () => {
    expect(safeFileName('.env do servidor')).toBe('env do servidor');
    expect(safeFileName('...')).toBe('Sem título');
    expect(safeFileName('CON')).toBe('_CON');
    expect(safeFileName('Contatos')).toBe('Contatos');
    expect(safeFileName('OS 1/2: teste')).toBe('OS 1 2 teste');
  });

  it('descartar foto do celular tira também o título do bloco', () => {
    const t = '# Dia\n\n## 10:00 · Foto do celular\n\n![Captura](/Anexos/2026/12/x.png)\n\n## 11:00 · Outro\n\noi\n';
    expect(removeImageFromNote(t, 'Anexos/2026/12/x.png')).toBe('# Dia\n\n## 11:00 · Outro\n\noi\n');
  });

  it('assinatura com o logo do menu leva a cor da marca no fundo', () => {
    const s = { path: 'p', name: 'n', isDefault: true, withLogo: true, text: 'Fulano' };
    expect(signatureHtml(s, 'data:x', '#0E2340', true)).toContain('bgcolor="#0E2340"');
    expect(signatureHtml(s, 'data:x', '#0E2340')).not.toContain('bgcolor');
  });
});
