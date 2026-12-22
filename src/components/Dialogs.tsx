import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fold } from '../lib/search';

/** Janela simples no centro da tela. Esc fecha. */
export function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="modal" role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

export function PromptDialog(props: { title: string; label: string; initial?: string; confirmLabel?: string; onConfirm: (v: string) => void; onClose: () => void }) {
  const [v, setV] = useState(props.initial ?? '');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const ok = () => v.trim() && props.onConfirm(v.trim());
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <label className="field">
        {props.label}
        <input ref={ref} value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ok()} />
      </label>
      <div className="actions end">
        <button onClick={props.onClose}>Cancelar</button>
        <button className="primary" disabled={!v.trim()} onClick={ok}>
          {props.confirmLabel ?? 'OK'}
        </button>
      </div>
    </Modal>
  );
}

export function ConfirmDialog(props: { title: string; text: string; confirmLabel: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <p>{props.text}</p>
      <div className="actions end">
        <button onClick={props.onClose} autoFocus>
          Cancelar
        </button>
        <button className={props.danger ? 'danger' : 'primary'} onClick={props.onConfirm}>
          {props.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

/** Escolher a pasta de destino ao mover. */
export function FolderPicker(props: { folders: string[]; exclude?: string; onPick: (dir: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = ['', ...props.folders]
    .filter((d) => !props.exclude || !(d === props.exclude || d.startsWith(props.exclude + '/')))
    .filter((d) => fold(d).includes(fold(q)));
  return (
    <Modal title="Mover para…" onClose={props.onClose}>
      <input className="modal-search" autoFocus placeholder="Filtrar pastas" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filtrar pastas" />
      <ul className="folder-list">
        {list.map((d) => (
          <li key={d || '/'}>
            <button onClick={() => props.onPick(d)}>{d ? d.split('/').join(' / ') : 'Raiz da pasta de notas'}</button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

export interface MenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
}

/** Menu do botão direito. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const close = () => onClose();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', k);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', k);
      window.removeEventListener('blur', close);
    };
  }, [onClose]);
  const top = Math.min(y, window.innerHeight - items.length * 34 - 16);
  const left = Math.min(x, window.innerWidth - 220);
  return (
    <div ref={ref} className="context-menu" role="menu" style={{ top, left }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it) => (
        <button
          key={it.label}
          role="menuitem"
          className={it.danger ? 'danger-text' : ''}
          onClick={() => {
            onClose();
            it.onClick();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
