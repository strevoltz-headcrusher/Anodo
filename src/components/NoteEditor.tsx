import { useEffect, useRef, useState } from 'react';
import { EditorContent, NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from '@tiptap/react';
import CodeBlock from '@tiptap/extension-code-block';
import Placeholder from '@tiptap/extension-placeholder';
import type { EditorView } from '@tiptap/pm/view';
import { copyText } from '../lib/clipboard';
import { makeCardHandler, openArtifactHandler } from '../lib/artifactBus';
import { artifactHref, hrefToArtifact } from '../lib/library';
import { imageUrl, onImageChange, openImageHandler, pasteImageHandler } from '../lib/bus';
import { NoteImageBase, markdownExtensions } from '../lib/markdownExtensions';
import { extOf, isCapturePng, srcToPath } from '../lib/captures';
import { Icon } from './icons';

/** Imagem dentro da nota: lida da pasta de notas; duplo clique abre o editor de anotação. */
function NoteImage({ node, selected }: NodeViewProps) {
  const src = String(node.attrs.src ?? '');
  const path = srcToPath(src);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => (path ? onImageChange((p) => p === path && setTick((t) => t + 1)) : undefined), [path]);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    if (!path) {
      setUrl(src);
      return;
    }
    imageUrl(path)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [path, src, tick]);

  const editable = path !== null && isCapturePng(path);
  return (
    <NodeViewWrapper className={`note-image${selected ? ' selected' : ''}`} data-drag-handle>
      {failed ? (
        <span className="note-image-missing">Imagem não encontrada: {src}</span>
      ) : url ? (
        <img
          src={url}
          alt={String(node.attrs.alt ?? '')}
          draggable={false}
          title={editable ? 'Duplo clique para editar as anotações' : undefined}
          onDoubleClick={() => editable && path && openImageHandler.current?.(path)}
        />
      ) : (
        <span className="muted small">Carregando imagem…</span>
      )}
    </NodeViewWrapper>
  );
}

const NoteImageExt = NoteImageBase.extend({
  addNodeView() {
    return ReactNodeViewRenderer(NoteImage);
  },
});

/** Imagem colada (Ctrl+V) ou arrastada para dentro da nota: guarda em Anexos e coloca no texto. */
function handleImageFiles(view: EditorView, files: File[], pos?: number): boolean {
  const imgs = files.filter((f) => f.type.startsWith('image/'));
  if (!imgs.length || !pasteImageHandler.current) return false;
  void (async () => {
    for (const f of imgs) {
      const saved = await pasteImageHandler.current?.(f, extOf(f.name) || f.type.split('/')[1] || 'png');
      if (!saved) continue;
      const node = view.state.schema.nodes.image.create({ src: `/${saved.png}`, alt: saved.alt });
      const tr = pos !== undefined ? view.state.tr.insert(Math.min(pos, view.state.doc.content.size), node) : view.state.tr.replaceSelectionWith(node);
      view.dispatch(tr.scrollIntoView());
    }
  })();
  return true;
}

/** Bloco de comando (código) com os botões Copiar e Virar cartão. */
function CommandBlock({ node }: NodeViewProps) {
  const [copied, setCopied] = useState(false);
  return (
    <NodeViewWrapper className="cmd-block">
      <div className="cmd-actions" contentEditable={false}>
        {node.textContent.trim() !== '' && (
          <button type="button" className="cmd-card" title="Criar um cartão de comando com este texto. A nota não muda." onClick={() => makeCardHandler.current?.(node.textContent)}>
            Virar cartão
          </button>
        )}
        <button
          type="button"
          className="cmd-copy"
          onClick={async () => {
            await copyText(node.textContent);
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          }}
        >
          <Icon.copy /> {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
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

export interface EditorApi {
  insertText: (s: string) => void;
  insertImage: (png: string, alt: string) => void;
  /** Link para um cartão ou arquivo, no ponto do cursor. */
  insertArtifact: (path: string, title: string) => void;
  /** Troca o título da primeira linha, se ele ainda for igual ao nome antigo da nota. */
  retitle: (from: string, to: string) => void;
}

interface MdProps {
  initial: string;
  onChange: (markdown: string) => void;
  onReady?: (api: EditorApi) => void;
  /** Botão Artefato da barra. */
  onPickArtifact?: () => void;
}

/** Editor visual que lê e grava Markdown. */
export function MarkdownEditor({ initial, onChange, onReady, onPickArtifact }: MdProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [
      ...markdownExtensions({ codeBlock: CommandCodeBlock, image: NoteImageExt }),
      Placeholder.configure({ placeholder: 'Comece a escrever…' }),
    ],
    content: initial,
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'true', lang: 'pt-BR' },
      handleDOMEvents: {
        click: (_view, event) => {
          const href = (event.target as HTMLElement).closest?.('a')?.getAttribute('href');
          const path = href ? hrefToArtifact(href) : null;
          if (!path) return false;
          event.preventDefault();
          openArtifactHandler.current?.(path);
          return true;
        },
      },
      handlePaste: (view, event) => handleImageFiles(view, [...(event.clipboardData?.files ?? [])]),
      handleDrop: (view, event) => {
        const files = [...((event as DragEvent).dataTransfer?.files ?? [])];
        const at = view.posAtCoords({ left: (event as DragEvent).clientX, top: (event as DragEvent).clientY });
        return handleImageFiles(view, files, at?.pos);
      },
    },
    onCreate: ({ editor }) => {
      // Nota nova só tem o título: garante uma linha embaixo dele, senão o clique cai dentro do título.
      const { doc, schema, tr } = editor.state;
      if (doc.lastChild?.type.name === 'paragraph') return;
      editor.view.dispatch(tr.insert(doc.content.size, schema.nodes.paragraph.create()).setMeta('preventUpdate', true).setMeta('addToHistory', false));
    },
    onUpdate: ({ editor }) => {
      // tiptap-markdown guarda o serializador em editor.storage.markdown
      const md = (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
      onChangeRef.current(md);
    },
  });

  useEffect(() => {
    if (editor && onReady) {
      onReady({
        insertText: (s) => editor.chain().focus().insertContent(s).run(),
        insertImage: (png, alt) => editor.chain().focus().setImage({ src: `/${png}`, alt }).run(),
        insertArtifact: (path, title) => {
          const before = editor.state.selection.$to.nodeBefore?.text ?? '';
          const link = [
            ...(before && !/\s$/.test(before) ? [{ type: 'text', text: ' ' }] : []),
            { type: 'text', text: title, marks: [{ type: 'link', attrs: { href: artifactHref(path) } }] },
            { type: 'text', text: ' ' },
          ];
          const { $to } = editor.state.selection;
          // Dentro de um comando ou do título não cabe link: vai para uma linha logo abaixo.
          const block = editor.isActive('codeBlock') || editor.isActive('heading');
          if (block) editor.chain().focus().insertContentAt($to.after($to.depth), { type: 'paragraph', content: link }).run();
          else editor.chain().focus().insertContentAt($to.pos, link).unsetMark('link').run();
        },
        retitle: (from, to) => {
          const first = editor.state.doc.firstChild;
          if (first?.type.name !== 'heading' || first.textContent.trim() !== from) return;
          editor.view.dispatch(editor.state.tr.insertText(to, 1, 1 + first.content.size));
        },
      });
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
        {onPickArtifact && (
          <button type="button" onClick={onPickArtifact} title="Ligar um cartão de comando ou arquivo a esta nota">
            Artefato
          </button>
        )}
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
