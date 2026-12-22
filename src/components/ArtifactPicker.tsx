import { useMemo, useState } from 'react';
import { searchTerms } from '../lib/library';
import { fold } from '../lib/search';
import type { Vault } from '../lib/useVault';
import { Modal } from './Dialogs';

/** Escolher um cartão ou arquivo para ligar à nota. */
export function ArtifactPicker({ vault, onPick, onClose }: { vault: Vault; onPick: (path: string, title: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const { cards, library } = vault;
  const items = useMemo(() => {
    const terms = searchTerms(q);
    return [
      ...cards.map((c) => ({ path: c.path, title: c.name, sub: ['Comando', c.equipment, ...c.tags] })),
      ...library.files.map((f) => ({ path: f.path, title: f.title, sub: ['Arquivo', f.equipment, ...f.tags] })),
    ].filter((i) => {
      const text = fold([i.title, ...i.sub].join(' '));
      return terms.every((t) => text.includes(t));
    });
  }, [q, cards, library.files]);
  return (
    <Modal title="Ligar um artefato à nota" onClose={onClose}>
      <input
        className="modal-search"
        autoFocus
        placeholder="Filtrar cartões e arquivos"
        aria-label="Filtrar cartões e arquivos"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && items[0] && onPick(items[0].path, items[0].title)}
      />
      <ul className="folder-list art-pick">
        {items.map((i) => (
          <li key={i.path}>
            <button onClick={() => onPick(i.path, i.title)}>
              <span>{i.title}</span>
              <span className="muted small">{i.sub.filter(Boolean).join(' · ')}</span>
            </button>
          </li>
        ))}
        {!items.length && <li className="muted">Nada encontrado. Crie cartões e adicione arquivos na tela Artefatos.</li>}
      </ul>
    </Modal>
  );
}
