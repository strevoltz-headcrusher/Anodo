// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { markdownExtensions } from './markdownExtensions';

const open = (content: string) => new Editor({ extensions: markdownExtensions(), content });
const save = (e: Editor) => (e.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
const roundTrip = (md: string) => save(open(md));

describe('abrir e gravar uma nota no editor visual', () => {
  it.each([
    ['imagem com legenda', '## 11:04 · Captura\n\n![ONT](/Anexos/2026/12/2026-12-18_110412.png)\n\n*ONT*\n\ndepois'],
    ['itálico e negrito em parágrafos', 'um\n\n*dois*\n\n**três** quatro'],
    ['lista e texto', '- a\n- b\n\ntexto'],
    ['lista numerada', '1. a\n2. b'],
    ['bloco de comando', '```\nshow equipment ont status pon 1/1/3/7\n  recuo\n```'],
    ['link para artefato', 'veja [Manual ONT](/Artefatos/Manual%20%28ONT%29.pdf) e [Sinal](/.anodo/comandos/Sinal%20%C3%B3ptico.md) fim'],
    ['bloco vazio para colar o retorno', 'Retorno:\n\n```\n```'],
    ['tabela', '| Porta | ONT |\n| --- | --- |\n| 1/1/3/7 | **12** |\n| a \\| b |  |\n\ndepois'],
  ])('não muda: %s', (_n, md) => {
    expect(roundTrip(md).trim()).toBe(md);
  });

  it('quebra de linha não gruda no título nem embaralha as linhas', () => {
    const out = roundTrip('# Título\n\nlinha 1\nlinha 2\n\nfim');
    expect(out).toBe('# Título\n\nlinha 1\\\nlinha 2\n\nfim');
    expect(roundTrip(out)).toBe(out);
  });

  it('quebra de linha dentro do título não vira outra linha solta', () => {
    const e = open('# Título');
    e.chain().setTextSelection(7).setHardBreak().insertContent('resto').run();
    expect(save(e).trim()).toBe('# Título resto');
  });

  it('tarefas continuam tarefas, inclusive as de dentro', () => {
    const out = roundTrip('- [ ] a\n- [x] b\n  - [ ] c');
    expect(out).toMatch(/- \[ \] a\n+- \[x\] b\n+ {2}- \[ \] c/);
    expect(roundTrip(out)).toBe(out);
  });

  it('sinais usados em comandos voltam iguais para a tela', () => {
    const t = 'porta <serial> a_b [protocolo] 2*3 C:\\pasta | fim';
    const e = open('');
    e.commands.insertContent({ type: 'text', text: t });
    expect(open(save(e)).getText()).toBe(t);
  });
});
