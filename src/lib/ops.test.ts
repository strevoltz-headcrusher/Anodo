import { describe, expect, it } from 'vitest';
import { MemoryStorage } from './storage';
import {
  duplicateNote,
  listTrash,
  moveItem,
  moveToTrash,
  purgeTrash,
  remapFavorites,
  renameFolder,
  restoreFromTrash,
  retitleNote,
} from './noteOps';
import { STARTER_FILES, STARTER_VERSION } from './seed';
import { ensureStarters, fingerprint, normalizeStarter } from './starter';

const at = new Date(2026, 11, 10, 9, 30, 0, 5);

describe('título e nome do arquivo', () => {
  it('renomeia o arquivo e o "# Título" da primeira linha', async () => {
    const s = new MemoryStorage({ 'Entrada/Nova nota.md': '# Nova nota\n\ntexto' });
    const p = await retitleNote(s, 'Entrada/Nova nota.md', 'Visita técnica');
    expect(p).toBe('Entrada/Visita técnica.md');
    expect(await s.read(p)).toBe('# Visita técnica\n\ntexto');
    expect(await s.exists('Entrada/Nova nota.md')).toBe(false);
  });

  it('não sobrescreve outra nota com o mesmo nome', async () => {
    const s = new MemoryStorage({ 'a/Um.md': '# Um\n', 'a/Dois.md': '# Dois\n' });
    expect(await retitleNote(s, 'a/Um.md', 'Dois')).toBe('a/Dois 2.md');
    expect(await s.read('a/Dois.md')).toBe('# Dois\n');
  });

  it('troca só maiúsculas sem criar cópia', async () => {
    const s = new MemoryStorage({ 'a/nota.md': '# nota\n' });
    expect(await retitleNote(s, 'a/nota.md', 'Nota')).toBe('a/Nota.md');
    expect(await s.read('a/Nota.md')).toBe('# Nota\n');
    expect((await s.list()).filter((e) => e.kind === 'file')).toHaveLength(1);
  });

  it('em .txt muda só o nome', async () => {
    const s = new MemoryStorage({ 'x/velho.txt': 'conteúdo' });
    expect(await retitleNote(s, 'x/velho.txt', 'novo')).toBe('x/novo.txt');
    expect(await s.read('x/novo.txt')).toBe('conteúdo');
  });
});

describe('mover, renomear pasta e duplicar', () => {
  it('move nota e pasta inteira', async () => {
    const s = new MemoryStorage({ 'A/n.md': '1', 'B/sub/m.md': '2', 'C/x.md': '3' });
    expect(await moveItem(s, 'A/n.md', 'C')).toBe('C/n.md');
    expect(await moveItem(s, 'B/sub', 'C')).toBe('C/sub');
    expect(await s.read('C/sub/m.md')).toBe('2');
    await expect(moveItem(s, 'C', 'C/sub')).rejects.toThrow(/dentro dela mesma/);
  });

  it('renomeia pasta e duplica nota', async () => {
    const s = new MemoryStorage({ 'Velha/n.md': '# n\nabc' });
    expect(await renameFolder(s, 'Velha', 'Nova')).toBe('Nova');
    const d = await duplicateNote(s, 'Nova/n.md');
    expect(d).toBe('Nova/n (cópia).md');
    expect(await s.read(d)).toBe('# n (cópia)\nabc');
  });
});

describe('Lixeira', () => {
  it('exclui, lista e restaura uma nota', async () => {
    const s = new MemoryStorage({ 'Clientes/Cliente A/OS.md': 'os' });
    await moveToTrash(s, 'Clientes/Cliente A/OS.md', at);
    expect(await s.exists('Clientes/Cliente A/OS.md')).toBe(false);
    const [item] = listTrash(await s.list());
    expect(item).toMatchObject({ originalPath: 'Clientes/Cliente A/OS.md', kind: 'file' });
    expect(item.deletedAt.getTime()).toBe(at.getTime());
    expect(await restoreFromTrash(s, item)).toBe('Clientes/Cliente A/OS.md');
    expect(listTrash(await s.list())).toHaveLength(0);
  });

  it('pasta com uma nota só volta como pasta', async () => {
    const s = new MemoryStorage({ 'Proj/a.md': 'a' });
    await moveToTrash(s, 'Proj', at);
    const [item] = listTrash(await s.list());
    expect(item).toMatchObject({ originalPath: 'Proj', kind: 'dir' });
  });

  it('restaura ao lado se o nome já foi usado', async () => {
    const s = new MemoryStorage({ 'n.md': 'velha' });
    await moveToTrash(s, 'n.md', at);
    await s.write('n.md', 'nova');
    const [item] = listTrash(await s.list());
    expect(await restoreFromTrash(s, item)).toBe('n 2.md');
    expect(await s.read('n.md')).toBe('nova');
  });

  it('esvazia sozinha depois de 30 dias e protege a pasta do Ânodo', async () => {
    const s = new MemoryStorage({ 'velha.md': '1', 'recente.md': '2', '.anodo/tema.json': '{}' });
    await moveToTrash(s, 'velha.md', new Date(2026, 9, 1));
    await moveToTrash(s, 'recente.md', new Date(2026, 11, 1));
    expect(await purgeTrash(s, await s.list(), at)).toBe(1);
    expect(listTrash(await s.list()).map((i) => i.originalPath)).toEqual(['recente.md']);
    await expect(moveToTrash(s, '.anodo/tema.json')).rejects.toThrow();
    await expect(s.remove('recente.md')).rejects.toThrow(/Lixeira/);
  });
});

describe('favoritas', () => {
  it('acompanha renomear, mover e excluir', () => {
    const list = ['A/n.md', 'A/sub/m.md', 'B/x.md'];
    expect(remapFavorites(list, 'A', 'Z')).toEqual(['Z/n.md', 'Z/sub/m.md', 'B/x.md']);
    expect(remapFavorites(list, 'B/x.md', null)).toEqual(['A/n.md', 'A/sub/m.md']);
  });
});

// Modelo de exemplo da versão 0.1, como foi criado nas pastas.
const LEGACY_BOM_DIA = `---
nome: Bom dia (equipe)
atalho: ;bd
usos: 0
---
{{saudacao}}, pessoal! Seguem as pendências de hoje ({{data}}):

- {{pendencia}}
`;

describe('exemplos iniciais', () => {
  it('pasta nova recebe todos os exemplos', async () => {
    const s = new MemoryStorage();
    expect((await ensureStarters(s, true)).replaced).toBe(0);
    for (const p of Object.keys(STARTER_FILES)) expect(await s.exists(p)).toBe(true);
    expect(await s.read('.anodo/versao-exemplos.txt')).toBe(`${STARTER_VERSION}\n`);
  });

  it('troca exemplo antigo intacto (mesmo usado) e preserva o editado', async () => {
    const used = LEGACY_BOM_DIA.replace('usos: 0', 'usos: 7').replace(/\n/g, '\r\n');
    expect(fingerprint(normalizeStarter(used))).toBe('00f054bb');
    const s = new MemoryStorage({
      '.anodo/modelos/Bom dia (equipe).md': used,
      '.anodo/modelos/Meu.md': LEGACY_BOM_DIA.replace('pessoal', 'time'),
    });
    expect((await ensureStarters(s, false)).replaced).toBe(1);
    expect(await s.read('.anodo/modelos/Bom dia (equipe).md')).toBe(STARTER_FILES['.anodo/modelos/Bom dia (equipe).md']);
    expect(await s.exists('.anodo/modelos/Meu.md')).toBe(true);
    expect(listTrash(await s.list())).toHaveLength(1);
    // Segunda abertura: nada muda.
    expect((await ensureStarters(s, false)).replaced).toBe(0);
  });
});
