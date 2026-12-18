import type { ComponentType } from 'react';
import type { Theme } from '../lib/theme';
import defaultLogo from '../assets/logo-am-branco.png';
import { Icon } from './icons';

export type View = 'notas' | 'diario' | 'modelos' | 'assinaturas' | 'agenda' | 'artefatos' | 'capturas' | 'cofre' | 'config';

const ITEMS: { id: View; label: string; icon: ComponentType; soon?: string }[] = [
  { id: 'notas', label: 'Notas', icon: Icon.notas },
  { id: 'diario', label: 'Diário', icon: Icon.diario },
  { id: 'modelos', label: 'Modelos', icon: Icon.modelos },
  { id: 'assinaturas', label: 'Assinaturas', icon: Icon.assinaturas },
  { id: 'agenda', label: 'Agenda', icon: Icon.agenda, soon: 'fase 5' },
  { id: 'artefatos', label: 'Artefatos', icon: Icon.artefatos, soon: 'fase 4' },
  { id: 'capturas', label: 'Galeria', icon: Icon.capturas },
  { id: 'cofre', label: 'Cofre', icon: Icon.cofre, soon: 'fase 6' },
];

interface Props {
  theme: Theme;
  view: View;
  onView: (v: View) => void;
  onNewNote: () => void;
  onSearch: () => void;
  folder: string;
  synced: boolean;
  /** Fotos esperando na Entrada do celular (contador discreto). */
  phoneCount?: number;
}

export function Sidebar({ theme, view, onView, onNewNote, onSearch, folder, synced, phoneCount = 0 }: Props) {
  const navClass = (v: View) => `nav-item${view === v ? ' active' : ''}`;
  return (
    <nav className="sidebar" aria-label="Menu principal">
      <div className="brand">
        <img src={theme.logoDark ?? defaultLogo} alt="" className="brand-logo" />
        <div className="brand-text">
          <span className="brand-name">{theme.appName}</span>
          {theme.subtitle && <span className="brand-sub">{theme.subtitle}</span>}
        </div>
      </div>

      <button className="new-note" onClick={onNewNote}>
        <Icon.plus /> Nova nota <span className="kbd">Ctrl+Alt+N</span>
      </button>

      <button className="search-trigger" onClick={onSearch}>
        <Icon.search /> Buscar em tudo <span className="kbd">Ctrl+K</span>
      </button>

      <div className="nav-list">
        {ITEMS.map((it) => (
          <button key={it.id} className={navClass(it.id)} onClick={() => onView(it.id)} aria-current={view === it.id ? 'page' : undefined}>
            <it.icon />
            <span>{it.label}</span>
            {it.soon && <span className="soon">{it.soon}</span>}
            {it.id === 'capturas' && phoneCount > 0 && (
              <span className="nav-count" title={`${phoneCount} foto(s) na Entrada do celular`}>
                {phoneCount}
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="spacer" />

      <div className="sync-box" title={folder}>
        <span className="sync-line">
          {synced ? <Icon.check /> : null}
          {synced ? 'Pasta de notas conectada' : 'Modo demonstração'}
        </span>
        <span className="sync-path">{folder}</span>
      </div>

      <button className={navClass('config')} onClick={() => onView('config')}>
        <Icon.config />
        <span>Aparência e configurações</span>
      </button>
    </nav>
  );
}
