import { describe, expect, it } from 'vitest';
import { MemoryStorage } from './storage';
import { diffLines, diffStats } from './diff';
import { changeLabel, dayLabel, listVersions, saveVersion, versionsToPrune } from './history';
import { listTrash, moveItem, moveToTrash, renameFolder, restoreFromTrash, retitleNote } from './noteOps';

const at = (d: number, h = 10, m = 0) => new Date(2026, 11, d, h, m);

describe('comparação de versões', () => {
  it('marca linhas apagadas e acrescentadas', () => {
    const d = diffLines('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(d).toEqual([
      { kind: 'same', text: 'a' },
      { kind: 'del', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'same', text: 'c' },
      { kind: 'same', text: 'd' },
      { kind: 'add', text: 'e' },
    ]);
    expect(diffStats('a\nb\nc\nd', 'a\nB\nc\nd\ne')).toEqual({ added: 2, removed: 1 });
  });

  it('textos iguais não têm mudança; texto vazio conta só o que entrou', () => {
    expect(diffStats('x\ny', 'x\ny')).toEqual({ added: 0, removed: 0 });
    expect(diffStats('', 'x\ny')).toEqual({ added: 2, removed: 0 });
  });
});

describe('histórico de versões', () => {
  it('guarda só quando o texto muda, com o tamanho da mudança no nome', async () => {
    const s = new MemoryStorage({ 'Notas/OS.md': '# OS\n' });
    const v1 = await saveVersion(s, 'Notas/OS.md', '# OS\n', at(18, 10));
    expect(v1).toMatchObject({ added: 2, removed: 0 });
    expect(await saveVersion(s, 'Notas/OS.md', '# OS\n', at(18, 10, 5))).toBeNull();
    const v2 = await saveVersion(s, 'Notas/OS.md', '# OS\nlinha nova\n', at(18, 10, 9));
    expect(v2!.path).toBe('.anodo/historico/Notas/OS.md/20261218-100900-000_+1-0.md');
    const list = await listVersions(s, 'Notas/OS.md');
    expect(list.map((v) => v.path)).toEqual([v2!.path, v1!.path]);
    expect(await s.read(list[1].path)).toBe('# OS\n');
  });

  it('o histórico não aparece na listagem geral da pasta', async () => {
    const s = new MemoryStorage({ 'a.md': 'x' });
    await saveVersion(s, 'a.md', 'x', at(18));
    expect((await s.list()).some((e) => e.path.startsWith('.anodo/historico'))).toBe(false);
  });

  it('limpeza: tudo em 30 dias, uma por dia até 1 ano, uma por mês depois', () => {
    const now = new Date(2026, 11, 18, 12);
    const v = (y: number, mo: number, d: number, h: number) => ({ path: `${y}-${mo}-${d}-${h}`, at: new Date(y, mo, d, h) });
    const versions = [
      v(2026, 11, 17, 9), // ontem: fica
      v(2026, 11, 17, 10), // ontem: fica
      v(2026, 9, 1, 9), // outubro: só a última do dia
      v(2026, 9, 1, 15),
      v(2025, 5, 3, 9), // mais de 1 ano: só a última do mês
      v(2025, 5, 20, 9),
    ];
    expect(versionsToPrune(versions, now).sort()).toEqual(['2025-5-3-9', '2026-9-1-9']);
  });

  it('acompanha a nota ao renomear, mover e mudar a pasta de nome', async () => {
    const s = new MemoryStorage({ 'A/Nota.md': '# Nota\n\ntexto' });
    await saveVersion(s, 'A/Nota.md', 'antes', at(18));
    const p1 = await retitleNote(s, 'A/Nota.md', 'Visita');
    expect((await listVersions(s, p1)).length).toBe(2); // "antes" e o texto de logo antes de renomear
    const p2 = await moveItem(s, p1, 'B');
    expect(p2).toBe('B/Visita.md');
    expect((await listVersions(s, p2)).length).toBe(3); // + o texto com o título novo, antes de mover
    const dir = await renameFolder(s, 'B', 'C');
    expect((await listVersions(s, `${dir}/Visita.md`)).length).toBe(3);
    expect(await listVersions(s, 'A/Nota.md')).toEqual([]);
  });

  it('vai para a Lixeira junto e volta ao restaurar', async () => {
    const s = new MemoryStorage({ 'Nota.md': 'v2' });
    await saveVersion(s, 'Nota.md', 'v1', at(18, 9));
    await moveToTrash(s, 'Nota.md', at(18, 11));
    expect(await listVersions(s, 'Nota.md')).toEqual([]);
    const [item] = listTrash(await s.listUnder('.anodo'));
    expect(item.originalPath).toBe('Nota.md');
    const back = await restoreFromTrash(s, item);
    const list = await listVersions(s, back);
    expect(list.length).toBe(2);
    expect(await s.read(list[0].path)).toBe('v2');
  });

  it('rótulos da lista', () => {
    expect(dayLabel(at(18, 9), at(18, 20))).toBe('Hoje');
    expect(dayLabel(at(17, 23), at(18, 1))).toBe('Ontem');
    expect(dayLabel(at(5), at(18))).toBe('05/12/2026');
    expect(changeLabel({ added: 12, removed: 3 })).toBe('+12 linhas, −3');
    expect(changeLabel({ added: 1, removed: 0 })).toBe('+1 linha');
    expect(changeLabel({ added: 0, removed: 0 })).toBe('sem mudança');
  });
});
