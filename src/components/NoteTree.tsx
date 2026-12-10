import { useEffect, useState, type DragEvent, type MouseEvent } from 'react';
import { noteTitle, type TreeNode } from '../lib/vault';
import { Icon } from './icons';

interface Props {
  root: TreeNode;
  favorites: string[];
  selected: string | null;
  selectedDir: string;
  onOpen: (path: string) => void;
  onSelectDir: (path: string) => void;
  onContext: (e: MouseEvent, path: string, kind: 'file' | 'dir') => void;
  onDrop: (path: string, destDir: string) => void;
}

const DRAG_TYPE = 'application/x-anodo-path';

/** Árvore de pastas e notas, com favoritas no topo, menu do botão direito e arrastar para mover. */
export function NoteTree({ root, favorites, selected, selectedDir, onOpen, onSelectDir, onContext, onDrop }: Props) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(['']));
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const toggle = (p: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  // Abre as pastas até a nota selecionada.
  useEffect(() => {
    if (!selected) return;
    setOpen((s) => {
      const parts = selected.split('/').slice(0, -1);
      let acc = '';
      let changed = false;
      const n = new Set(s);
      for (const part of parts) {
        acc = acc ? `${acc}/${part}` : part;
        if (!n.has(acc)) {
          n.add(acc);
          changed = true;
        }
      }
      return changed ? n : s;
    });
  }, [selected]);

  const dragProps = (path: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, path);
      e.dataTransfer.effectAllowed = 'move';
    },
  });

  const dropProps = (dir: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      setDropTarget(dir);
    },
    onDragLeave: () => setDropTarget((t) => (t === dir ? null : t)),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setDropTarget(null);
      const path = e.dataTransfer.getData(DRAG_TYPE);
      if (path) onDrop(path, dir);
    },
  });

  const render = (node: TreeNode, depth: number) =>
    node.children.map((c) => {
      const pad = { paddingLeft: 8 + depth * 14 };
      if (c.kind === 'dir') {
        const isOpen = open.has(c.path);
        return (
          <li key={c.path}>
            <button
              className={`tree-row dir${selectedDir === c.path ? ' current' : ''}${dropTarget === c.path ? ' drop' : ''}`}
              style={pad}
              aria-expanded={isOpen}
              onClick={() => {
                toggle(c.path);
                onSelectDir(c.path);
              }}
              onContextMenu={(e) => onContext(e, c.path, 'dir')}
              {...dragProps(c.path)}
              {...dropProps(c.path)}
            >
              <Icon.chevron open={isOpen} />
              <Icon.folder />
              <span className="tree-name">{c.name}</span>
            </button>
            {isOpen && <ul>{render(c, depth + 1)}</ul>}
          </li>
        );
      }
      return (
        <li key={c.path}>
          <button
            className={`tree-row file${selected === c.path ? ' selected' : ''}`}
            style={pad}
            onClick={() => onOpen(c.path)}
            onContextMenu={(e) => onContext(e, c.path, 'file')}
            {...dragProps(c.path)}
          >
            <span className="tree-indent" />
            <Icon.file />
            <span className="tree-name">{c.name}</span>
            {favorites.includes(c.path) && <span className="fav-mark" aria-label="favorita">★</span>}
            {c.path.toLowerCase().endsWith('.txt') && <span className="tag">txt</span>}
          </button>
        </li>
      );
    });

  return (
    <div className={`tree-wrap${dropTarget === '' ? ' drop' : ''}`} {...dropProps('')}>
      {favorites.length > 0 && (
        <div className="favorites">
          <div className="col-title">Favoritas</div>
          <ul className="tree">
            {favorites.map((p) => (
              <li key={p}>
                <button
                  className={`tree-row file${selected === p ? ' selected' : ''}`}
                  onClick={() => onOpen(p)}
                  onContextMenu={(e) => onContext(e, p, 'file')}
                >
                  <span className="fav-mark">★</span>
                  <span className="tree-name">{noteTitle(p)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ul className="tree" aria-label="Pastas e notas">
        {render(root, 0)}
      </ul>
      <p className="drop-hint muted small">Arraste notas e pastas para mover. Solte aqui para levar à raiz.</p>
    </div>
  );
}
