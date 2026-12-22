import { useEffect, useMemo, useRef, useState } from 'react';
import type { SearchHit } from '../lib/useVault';

interface Props {
  search: (q: string) => SearchHit[];
  onOpen: (hit: SearchHit, query: string) => void;
  onClose: () => void;
}

/** Busca em tudo (Ctrl+K): notas, cartões de comando e o texto dentro dos arquivos. */
export function SearchPalette({ search, onOpen, onClose }: Props) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const hits = useMemo(() => search(q), [q, search]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setActive(0), [q]);
  // Com as setas, a lista acompanha o item marcado.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => list.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' }), [active]);

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Buscar em tudo" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="palette-input"
          placeholder="Buscar em notas, cartões e arquivos…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.max(0, Math.min(a + 1, hits.length - 1)));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            }
            if (e.key === 'Enter' && hits[active]) onOpen(hits[active], q);
          }}
        />
        <ul className="palette-list" ref={list}>
          {hits.map((h, i) => (
            <li key={h.path}>
              <button className={i === active ? 'active' : ''} onMouseEnter={() => setActive(i)} onClick={() => onOpen(h, q)}>
                <strong>{h.title}</strong>
                <span className="muted small">{h.where ?? h.path}</span>
                <span className="small">{h.snippet}</span>
              </button>
            </li>
          ))}
          {q && !hits.length && <li className="muted palette-empty">Nada encontrado.</li>}
        </ul>
      </div>
    </div>
  );
}
