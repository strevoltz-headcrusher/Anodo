import { useEffect, useRef, useState } from 'react';
import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import CodeBlock from '@tiptap/extension-code-block';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import { Markdown } from 'tiptap-markdown';
import { copyText } from '../lib/clipboard';
import { Icon } from './icons';

/** Bloco de comando (código) com botão Copiar. */
function CommandBlock({ node }: NodeViewProps) {
  const [copied, setCopied] = useState(false);
  return (
    <NodeViewWrapper className="cmd-block">
      <button
        type="button"
        className="cmd-copy"
        contentEditable={false}
        onClick={async () => {
          await copyText(node.textContent);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        }}
      >
        <Icon.copy /> {copied ? 'Copiado' : 'Copiar'}
      </button>
      <pre>
        <NodeViewContent<'code'> as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

const CommandCodeBlock = CodeBlock.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CommandBlock);
  },
});

interface MdProps {
  initial: string;
  onChange: (markdown: string) => void;
  onReady?: (api: { insertText: (s: string) => void }) => void;
}

/** Editor visual que lê e grava Markdown. */
export function MarkdownEditor({ initial, onChange, onReady }: MdProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: false, link: { openOnClick: false } }),
      CommandCodeBlock,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: 'Comece a escrever…' }),
      Markdown.configure({ html: false, tightLists: true, linkify: true, breaks: true }),
    ],
    content: initial,
    editorProps: { attributes: { class: 'prose', spellcheck: 'true', lang: 'pt-BR' } },
    onUpdate: ({ editor }) => {
      // tiptap-markdown guarda o serializador em editor.storage.markdown
      const md = (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
      onChangeRef.current(md);
    },
  });

  useEffect(() => {
    if (editor && onReady) {
      onReady({ insertText: (s) => editor.chain().focus().insertContent(s).run() });
    }
  }, [editor, onReady]);

  if (!editor) return null;
  return (
    <div className="editor-wrap">
      <div className="toolbar" role="toolbar" aria-label="Formatação">
        <button type="button" aria-label="Negrito" className={editor.isActive('bold') ? 'on' : ''} onClick={() => editor.chain().focus().toggleBold().run()}>
          <b>B</b>
        </button>
        <button type="button" aria-label="Itálico" className={editor.isActive('italic') ? 'on' : ''} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <i>I</i>
        </button>
        <button type="button" className={editor.isActive('heading', { level: 2 }) ? 'on' : ''} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>
          Título
        </button>
        <button type="button" className={editor.isActive('bulletList') ? 'on' : ''} onClick={() => editor.chain().focus().toggleBulletList().run()}>
          Lista
        </button>
        <button type="button" className={editor.isActive('taskList') ? 'on' : ''} onClick={() => editor.chain().focus().toggleTaskList().run()}>
          Tarefa
        </button>
        <button type="button" className={editor.isActive('codeBlock') ? 'on' : ''} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>
          Bloco de comando
        </button>
        <span className="toolbar-spacer" />
        <span className="toolbar-hint">Visual · salva em .md</span>
      </div>
      <EditorContent editor={editor} className="editor-surface" />
    </div>
  );
}

interface TxtProps {
  initial: string;
  onChange: (text: string) => void;
  onConvert: () => void;
}

/** Arquivos .txt antigos abrem como texto puro, sem mexer em nada do conteúdo. */
export function PlainEditor({ initial, onChange, onConvert }: TxtProps) {
  const [value, setValue] = useState(initial);
  return (
    <div className="editor-wrap">
      <div className="toolbar">
        <span className="toolbar-hint">Arquivo .txt aberto como texto puro</span>
        <span className="toolbar-spacer" />
        <button type="button" onClick={onConvert}>
          Converter para nota .md
        </button>
      </div>
      <textarea
        className="plain-editor"
        value={value}
        spellCheck
        aria-label="Conteúdo da nota"
        onChange={(e) => {
          setValue(e.target.value);
          onChange(e.target.value);
        }}
      />
    </div>
  );
}
