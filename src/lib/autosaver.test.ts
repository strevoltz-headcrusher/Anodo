import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Autosaver, type SaveState } from './autosaver';
import { retitleNote } from './noteOps';
import { MemoryStorage } from './storage';

let storage: MemoryStorage;
let saver: Autosaver;
let states: SaveState['kind'][];

beforeEach(() => {
  vi.useFakeTimers();
  storage = new MemoryStorage({ 'a.md': '# a\n', 'b.md': '# b\n' });
  saver = new Autosaver(storage);
  states = [];
  saver.events = { onState: (s) => states.push(s.kind) };
});
afterEach(() => vi.useRealTimers());

const open = async (p: string) => {
  saver.open(p);
  saver.loaded(p, await storage.read(p));
};

describe('salvamento automático', () => {
  it('grava depois da pausa', async () => {
    await open('a.md');
    saver.change('# a\n\noi');
    expect(await storage.read('a.md')).toBe('# a\n');
    await vi.advanceTimersByTimeAsync(700);
    expect(await storage.read('a.md')).toBe('# a\n\noi');
    expect(states).toEqual(['pending', 'saved']);
  });

  it('se a gravação falha, tenta de novo mesmo depois de trocar de nota', async () => {
    await open('a.md');
    const write = vi.spyOn(storage, 'write').mockRejectedValueOnce(new Error('Drive fora do ar'));
    saver.change('texto de a');
    await saver.flush();
    expect(states.at(-1)).toBe('error');
    await open('b.md');
    saver.change('texto de b');
    await vi.advanceTimersByTimeAsync(6000);
    expect(await storage.read('a.md')).toBe('texto de a');
    expect(await storage.read('b.md')).toBe('texto de b');
    write.mockRestore();
  });

  it('o que foi digitado durante o renomear vai para a nota renomeada, sem recriar a antiga', async () => {
    await open('a.md');
    const to = await saver.relocate('a.md', async () => {
      saver.change('# a\n\ndigitado no meio');
      await vi.advanceTimersByTimeAsync(2000); // Drive lento: a pausa vence durante a troca
      return retitleNote(storage, 'a.md', 'Nova');
    });
    expect(to).toBe('Nova.md');
    await vi.advanceTimersByTimeAsync(700);
    expect(await storage.exists('a.md')).toBe(false);
    expect(await storage.read('Nova.md')).toContain('digitado no meio');
  });

  it('mover a pasta leva junto a nota aberta dentro dela', async () => {
    await storage.write('X/n.md', 'n');
    await open('X/n.md');
    await saver.relocate('X', async () => {
      await storage.rename('X', 'Y');
      return 'Y';
    });
    saver.change('n2');
    await saver.flush();
    expect(await storage.read('Y/n.md')).toBe('n2');
    expect(await storage.exists('X/n.md')).toBe(false);
  });

  it('avisa antes de gravar por cima de uma mudança feita em outro PC', async () => {
    await open('a.md');
    const seen: string[] = [];
    saver.events = { onConflict: async (_p, disk) => void seen.push(disk) };
    await storage.write('a.md', 'do outro PC');
    saver.change('daqui');
    await saver.flush();
    expect(seen).toEqual(['do outro PC']);
    expect(await storage.read('a.md')).toBe('daqui');
    saver.change('daqui 2');
    await saver.flush();
    expect(seen).toHaveLength(1);
  });

  it('checkExternal só devolve texto quando mudou por fora e não há nada digitado', async () => {
    await open('a.md');
    expect(await saver.checkExternal('a.md')).toBeNull();
    await storage.write('a.md', 'novo');
    saver.change('digitando');
    expect(await saver.checkExternal('a.md')).toBeNull();
    await saver.flush();
    await storage.write('a.md', 'novo 2');
    expect(await saver.checkExternal('a.md')).toBe('novo 2');
    expect(await saver.checkExternal('a.md')).toBeNull();
  });
});
