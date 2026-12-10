import { useState } from 'react';
import type { TreeNode } from '../lib/vault';
import { Icon } from './icons';

interface Props {
  root: TreeNode;
  selected: string | null;
  selectedDir: string;
  onOpen: (path: string) => void;
  onSelectDir: (path: string) => void;
}

/** Árvore de pastas e notas, igual ao Explorador do Windows. */
export function NoteTree({ root, selected, selectedDir, onOpen, onSelectDir }: Props) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(['']));

  const toggle = (p: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });

  // Abre as pastas até a nota selecionada.
  if (selected) {
    const parts = selected.split('/');
    let acc = '';
    let changed = false;
    for (const part of parts.slice(0, -1)) {
      acc = acc ? `${acc}/${part}` : part;
      if (!open.has(acc)) changed = true;
    }
    if (changed) {
      const n = new Set(open);
      acc = '';
      for (const part of parts.slice(0, -1)) {
        acc = acc ? `${acc}/${part}` : part;
        n.add(acc);
      }
      setOpen(n);
    }
  }

  const render = (node: TreeNode, depth: number) =>
    node.children.map((c) => {
      const pad = { paddingLeft: 8 + depth * 14 };
      if (c.kind === 'dir') {
        const isOpen = open.has(c.path);
        return (
          <li key={c.path}>
            <button
              className={`tree-row dir${selectedDir === c.path ? ' current' : ''}`}
              style={pad}
              aria-expanded={isOpen}
              onClick={() => {
                toggle(c.path);
                onSelectDir(c.path);
              }}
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
          <button className={`tree-row file${selected === c.path ? ' selected' : ''}`} style={pad} onClick={() => onOpen(c.path)}>
            <span className="tree-indent" />
            <Icon.file />
            <span className="tree-name">{c.name}</span>
            {c.path.toLowerCase().endsWith('.txt') && <span className="tag">txt</span>}
          </button>
        </li>
      );
    });

  return (
    <ul className="tree" aria-label="Pastas e notas">
      {render(root, 0)}
    </ul>
  );
}
