import type { AnyExtension } from '@tiptap/core';
import CodeBlock from '@tiptap/extension-code-block';
import Heading from '@tiptap/extension-heading';
import Image from '@tiptap/extension-image';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import type { Node as PMNode } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from 'tiptap-markdown';

// O que o editor visual sabe ler e gravar em Markdown. Fica separado das telas
// para os testes conferirem que abrir e gravar uma nota não estraga o texto.
//
// O package.json fixa o prosemirror-markdown em 1.13: a partir da 1.14 ele monta
// as linhas de outro jeito e o tiptap-markdown 0.9 embaralha quebras de linha e itálico.

/** Só o que usamos do gravador de Markdown (prosemirror-markdown). */
interface MdState {
  out: string;
  write(s?: string): void;
  esc(s: string): string;
  ensureNewLine(): void;
  closeBlock(n: PMNode): void;
  renderInline(n: PMNode): void;
}

/** Imagem em bloco: fecha o bloco, senão o texto seguinte gruda nela. */
export const NoteImageBase = Image.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        serialize(state: MdState, node: PMNode) {
          const src = String(node.attrs.src ?? '').replace(/[()]/g, '\\$&');
          const title = node.attrs.title ? ` "${String(node.attrs.title).replace(/"/g, '\\"')}"` : '';
          state.write(`![${state.esc(String(node.attrs.alt ?? ''))}](${src}${title})`);
          state.closeBlock(node);
        },
      },
    };
  },
}).configure({ inline: false, allowBase64: false });

/** Título é uma linha só em Markdown: uma quebra de linha dentro dele (Shift+Enter) vira espaço. */
const NoteHeading = Heading.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        serialize(state: MdState, node: PMNode) {
          state.write(`${'#'.repeat(Number(node.attrs.level))} `);
          const start = state.out.length;
          state.renderInline(node);
          state.out = state.out.slice(0, start) + state.out.slice(start).replace(/\\?\n/g, ' ');
          state.closeBlock(node);
        },
      },
    };
  },
});

/** Tabela em Markdown comum. O que não couber numa célula (lista, quebra de linha) vira texto corrido. */
const NoteTable = Table.extend({
  addStorage() {
    return {
      ...this.parent?.(),
      markdown: {
        serialize(state: MdState, node: PMNode) {
          node.forEach((row, _p, i) => {
            state.write('|');
            row.forEach((cell) => {
              state.out += ' ';
              cell.forEach((block, _q, j) => {
                if (j) state.out += ' ';
                const start = state.out.length;
                if (block.inlineContent) state.renderInline(block);
                else state.out += state.esc(block.textBetween(0, block.content.size, ' '));
                state.out = state.out.slice(0, start) + state.out.slice(start).replace(/\\?\n/g, ' ').replace(/\|/g, '\\|');
              });
              state.out += ' |';
            });
            state.ensureNewLine();
            if (!i) {
              state.write(`|${' --- |'.repeat(row.childCount)}`);
              state.ensureNewLine();
            }
          });
          state.closeBlock(node);
        },
      },
    };
  },
});

export function markdownExtensions(views: { codeBlock?: AnyExtension; image?: AnyExtension } = {}): AnyExtension[] {
  return [
    StarterKit.configure({ codeBlock: false, heading: false, link: { openOnClick: false } }),
    NoteHeading,
    views.codeBlock ?? CodeBlock,
    TaskList,
    TaskItem.configure({ nested: true }),
    views.image ?? NoteImageBase,
    NoteTable,
    TableRow,
    TableHeader,
    TableCell,
    Markdown.configure({ html: false, tightLists: true, linkify: true, breaks: true }),
  ];
}
