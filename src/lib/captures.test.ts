import { describe, expect, it } from 'vitest';
import { MAX_FONT, MIN_FONT, constrain, fitFont, resizeShape, shapeAt, stepNumbers, wrapText, type Shape } from './annotate';
import {
  freeCaptureBase,
  imageMarkdown,
  isCapturePng,
  listGallery,
  listPhoneInbox,
  metaFromDoc,
  noteHasImage,
  parseMeta,
  removeImageFromNote,
  srcToPath,
  updateCaptionInNote,
} from './captures';
import { appendToDiary } from './diary';
import { listTrash, moveToTrash, restoreFromTrash } from './noteOps';
import { MemoryStorage } from './storage';
import { buildTree } from './vault';

const at = (h: number, m = 0, s = 0) => new Date(2026, 11, 18, h, m, s);
const base = { id: 'a', color: '#E53935', size: 2 as const };

describe('desenhos', () => {
  it('Shift deixa a linha em 45 graus e o retângulo quadrado', () => {
    const [x, y] = constrain('linha', 0, 0, 100, 90);
    expect(Math.round(x)).toBe(Math.round(y));
    expect(constrain('retangulo', 10, 10, 50, 30)).toEqual([50, 50]);
  });

  it('balão de texto aumenta e diminui pelas alças, sem sumir', () => {
    const t: Shape = { ...base, kind: 'texto', x: 10, y: 10, w: 200, h: 60, text: 'oi', fill: true };
    const big = resizeShape(t, 'se', 400, 200, 1) as Extract<Shape, { kind: 'texto' }>;
    expect([big.w, big.h]).toEqual([390, 190]);
    const tiny = resizeShape(t, 'se', 12, 12, 1) as Extract<Shape, { kind: 'texto' }>;
    expect(tiny.w).toBeGreaterThanOrEqual(24);
    expect(tiny.h).toBeGreaterThanOrEqual(18);
  });

  it('acha o desenho de cima ao clicar', () => {
    const r: Shape = { ...base, id: 'r', kind: 'retangulo', x: 0, y: 0, w: 100, h: 100 };
    const l: Shape = { ...base, id: 'l', kind: 'linha', x1: 0, y1: 50, x2: 100, y2: 50 };
    expect(shapeAt([r, l], 50, 51, 6, 1)?.id).toBe('l');
    expect(shapeAt([r, l], 300, 300, 6, 1)).toBeNull();
  });

  it('números de passo seguem a ordem de criação', () => {
    const p = (id: string): Shape => ({ ...base, id, kind: 'passo', x: 0, y: 0 });
    const n = stepNumbers([p('x'), { ...base, id: 'r', kind: 'retangulo', x: 0, y: 0, w: 1, h: 1 }, p('y')]);
    expect([n.get('x'), n.get('y')]).toEqual([1, 2]);
  });

  it('quebra o texto na largura do balão', () => {
    const measure = (s: string) => s.length * 10;
    expect(wrapText(measure, 'porta três sem sinal', 100)).toEqual(['porta três', 'sem sinal']);
    expect(wrapText(measure, 'abcdefghijklmno', 50)).toEqual(['abcde', 'fghij', 'klmno']);
  });
});

describe('capturas na nota', () => {
  const png = 'Anexos/2026/12/2026-12-18_110412.png';

  it('imagem com legenda embaixo', () => {
    expect(imageMarkdown(png, 'ONT sem sinal')).toBe(`![ONT sem sinal](/${png})\n\n*ONT sem sinal*`);
    expect(imageMarkdown(png, '')).toBe(`![Captura](/${png})`);
    expect(srcToPath(`/${png}`)).toBe(png);
    expect(srcToPath('https://x.com/a.png')).toBeNull();
    expect(srcToPath('/../fora.png')).toBeNull();
  });

  it('salvar no diário cria o bloco com hora, e descartar tira o bloco inteiro', async () => {
    const s = new MemoryStorage({});
    const diary = await appendToDiary(s, 'Captura', imageMarkdown(png, 'ONT sem sinal'), at(11, 4));
    const text = await s.read(diary);
    expect(text).toContain(`## 11:04 · Captura\n\n![ONT sem sinal](/${png})\n\n*ONT sem sinal*\n`);
    expect(noteHasImage(text, png)).toBe(true);
    const after = removeImageFromNote(text, png);
    expect(after).not.toContain('Captura');
    expect(after).not.toContain('ONT sem sinal');
    expect(after).toContain('## Anotações');
  });

  it('descartar imagem colada no meio do texto mantém o resto', () => {
    const t = `Antes\n\n![Imagem](/${png})\n\nDepois\n`;
    expect(removeImageFromNote(t, png)).toBe('Antes\n\nDepois\n');
  });

  it('trocar a descrição atualiza a legenda', () => {
    const t = `x\n\n![Captura](/${png})\n\nfim`;
    const a = updateCaptionInNote(t, png, 'Nova legenda');
    expect(a).toBe(`x\n\n![Nova legenda](/${png})\n\n*Nova legenda*\n\nfim`);
    expect(updateCaptionInNote(a, png, '')).toBe(t);
  });

  it('nome livre para duas capturas no mesmo segundo', async () => {
    const s = new MemoryStorage({});
    const b1 = await freeCaptureBase(s, at(11, 4, 12));
    expect(b1).toBe('Anexos/2026/12/2026-12-18_110412');
    await s.writeBytes(`${b1}.png`, new Uint8Array([1]));
    expect(await freeCaptureBase(s, at(11, 4, 12))).toBe(`${b1}-2`);
  });

  it('arquivo de edição guarda desenhos e legenda', () => {
    const m = metaFromDoc({ width: 10, height: 20, crop: null, shapes: [] }, 'x.original.png', '  oi ', at(9), 'Diário/x.md');
    expect(parseMeta(JSON.stringify(m))).toMatchObject({ original: 'x.original.png', descricao: 'oi', nota: 'Diário/x.md' });
    expect(parseMeta('{}')).toBeNull();
  });
});

describe('galeria', () => {
  it('lista só as imagens prontas, das mais novas para as mais antigas', () => {
    const e = (path: string) => ({ path, kind: 'file' as const, modified: 0 });
    const items = listGallery([
      e('Anexos/2026/12/2026-12-17_080000.png'),
      e('Anexos/2026/12/2026-12-17_080000.original.png'),
      e('Anexos/2026/12/2026-12-17_080000.anodo.json'),
      e('Anexos/2026/12/2026-12-18_090000.png'),
      e('Notas/foto.png'),
    ]);
    expect(items.map((i) => i.png)).toEqual(['Anexos/2026/12/2026-12-18_090000.png', 'Anexos/2026/12/2026-12-17_080000.png']);
    expect(isCapturePng('Anexos/a.original.png')).toBe(false);
    expect(listPhoneInbox([e('Entrada do celular/IMG_1.jpg'), e('Entrada do celular/leia.txt')]).map((x) => x.path)).toEqual(['Entrada do celular/IMG_1.jpg']);
  });

  it('Anexos e Entrada do celular não aparecem na árvore de notas', () => {
    const tree = buildTree([
      { path: 'Anexos', kind: 'dir', modified: 0 },
      { path: 'Entrada do celular', kind: 'dir', modified: 0 },
      { path: 'Notas/a.md', kind: 'file', modified: 0 },
    ]);
    expect(tree.children.map((c) => c.name)).toEqual(['Notas']);
  });

  it('descartar manda imagem, original e arquivo de edição juntos para a Lixeira', async () => {
    const png = 'Anexos/2026/12/2026-12-18_110412.png';
    const s = new MemoryStorage({});
    await s.writeBytes(png, new Uint8Array([1]));
    await s.writeBytes('Anexos/2026/12/2026-12-18_110412.original.png', new Uint8Array([2]));
    await s.write('Anexos/2026/12/2026-12-18_110412.anodo.json', '{}');
    await moveToTrash(s, png, at(12), ['Anexos/2026/12/2026-12-18_110412.anodo.json', 'Anexos/2026/12/2026-12-18_110412.original.png']);
    expect(await s.exists(png)).toBe(false);
    const trash = listTrash(await s.list());
    expect(trash).toHaveLength(1);
    expect(trash[0].originalPath).toBe(png);
    await restoreFromTrash(s, trash[0]);
    expect(await s.exists('Anexos/2026/12/2026-12-18_110412.original.png')).toBe(true);
    expect(await s.exists('Anexos/2026/12/2026-12-18_110412.anodo.json')).toBe(true);
  });
});

describe('letra do balão', () => {
  const measure = (t: string, f: number) => t.length * f * 0.6;
  const balao = (w: number, h: number): Extract<Shape, { kind: 'texto' }> => ({ ...base, kind: 'texto', x: 0, y: 0, w, h, text: 'Comunicação', fill: true });

  it('acompanha o tamanho da caixa: caixa menor, letra menor', () => {
    const grande = fitFont(measure, balao(400, 80), 1);
    const pequena = fitFont(measure, balao(150, 40), 1);
    expect(pequena).toBeLessThan(grande);
    // A palavra inteira cabe na largura (não quebra "Comunic/ação").
    expect(measure('Comunicação', pequena) + pequena * 0.9).toBeLessThanOrEqual(150);
  });

  it('não passa dos limites', () => {
    expect(fitFont(measure, balao(5, 5), 1)).toBe(MIN_FONT);
    expect(fitFont(measure, balao(100000, 100000), 1)).toBeLessThanOrEqual(MAX_FONT);
  });
});
