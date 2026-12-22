import { useEffect, useState } from 'react';
import { fileToDataUrl } from '../lib/clipboard';
import { DEFAULT_THEME, PRESET_COLORS, type Theme } from '../lib/theme';
import type { Storage } from '../lib/storage';
import { DiarySettings } from './DiarySettings';
import { WindowsSettings } from './WindowsSettings';
import { isTauri } from '../lib/tauriStorage';
import defaultLogo from '../assets/logo-am-branco.png';

interface Props {
  theme: Theme;
  onPreview: (t: Theme) => void;
  onSave: (t: Theme) => Promise<void>;
  folder: string;
  onChangeFolder?: () => void;
  notify: (msg: string) => void;
  storage: Storage;
}

const MAX_LOGO_BYTES = 400_000;

export function AppearanceView({ theme, onPreview, onSave, folder, onChangeFolder, notify, storage }: Props) {
  const [t, setT] = useState(theme);
  useEffect(() => setT(theme), [theme]);

  const update = (patch: Partial<Theme>) => {
    const next = { ...t, ...patch };
    setT(next);
    onPreview(next); // mostra na hora, antes de salvar
  };

  const pickLogo = async (key: 'logoDark' | 'logoLight', file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_LOGO_BYTES) {
      notify('Logo muito grande: use uma imagem de até 400 KB (PNG de fundo transparente é o ideal).');
      return;
    }
    update({ [key]: await fileToDataUrl(file) } as Partial<Theme>);
  };

  const dirty = JSON.stringify(t) !== JSON.stringify(theme);

  return (
    <div className="page">
      <header className="page-head">
        <h1>Aparência e configurações</h1>
        <span className="spacer" />
        <button onClick={() => update({ ...DEFAULT_THEME })}>Voltar ao padrão AM TECH</button>
        <button
          className="primary"
          disabled={!dirty}
          onClick={async () => {
            try {
              await onSave(t);
              notify('Aparência salva');
            } catch (e) {
              notify(`Não foi possível salvar: ${String(e instanceof Error ? e.message : e)}`);
            }
          }}
        >
          Salvar
        </button>
      </header>

      <div className="page-body two-cols">
        <div className="col-main">
          <section className="box" aria-label="Identidade">
            <strong>Identidade</strong>
            <div className="grid-2">
              <label className="field">
                Nome do app
                <input value={t.appName} maxLength={40} onChange={(e) => update({ appName: e.target.value })} />
              </label>
              <label className="field">
                Subtítulo
                <input value={t.subtitle} maxLength={60} onChange={(e) => update({ subtitle: e.target.value })} />
              </label>
            </div>
            <div className="logo-row">
              <LogoPicker label="Logo do menu (fundo escuro)" dark src={t.logoDark ?? defaultLogo} color={t.primary} onPick={(f) => void pickLogo('logoDark', f)} onClear={t.logoDark ? () => update({ logoDark: null }) : undefined} />
              <LogoPicker label="Logo para fundo claro (assinatura de e-mail)" src={t.logoLight} color={t.primary} onPick={(f) => void pickLogo('logoLight', f)} onClear={t.logoLight ? () => update({ logoLight: null }) : undefined} />
            </div>
          </section>

          <section className="box" aria-label="Cores">
            <strong>Cor principal</strong>
            <div className="swatches">
              {PRESET_COLORS.map((c) => (
                <button key={c.hex} className={`swatch${t.primary.toLowerCase() === c.hex.toLowerCase() ? ' selected' : ''}`} onClick={() => update({ primary: c.hex })}>
                  <span className="dot" style={{ background: c.hex }} />
                  {c.name}
                </button>
              ))}
            </div>
            <div className="grid-3">
              <ColorField label="Principal" value={t.primary} onChange={(v) => update({ primary: v })} />
              <ColorField label="Destaque" value={t.accent} onChange={(v) => update({ accent: v })} />
              <ColorField label="Fundo" value={t.background} onChange={(v) => update({ background: v })} />
            </div>
          </section>

          <DiarySettings storage={storage} notify={notify} />
          {isTauri() && <WindowsSettings notify={notify} />}
        </div>

        <div className="col-side">
          <section className="box" aria-label="Tema">
            <strong>Tema</strong>
            <div className="segmented" role="radiogroup" aria-label="Tema">
              {(['claro', 'escuro', 'auto'] as const).map((m) => (
                <button key={m} role="radio" aria-checked={t.mode === m} className={t.mode === m ? 'on' : ''} onClick={() => update({ mode: m })}>
                  {m === 'auto' ? 'Automático' : m[0].toUpperCase() + m.slice(1)}
                </button>
              ))}
            </div>
          </section>

          <section className="box" aria-label="Ao abrir">
            <strong>Ao abrir o app, mostrar</strong>
            <select value={t.openOnStart} onChange={(e) => update({ openOnStart: e.target.value as Theme['openOnStart'] })}>
              <option value="diario">Diário de hoje</option>
              <option value="ultima">Última nota aberta</option>
              <option value="modelos">Modelos</option>
              <option value="galeria">Galeria</option>
            </select>
          </section>

          <section className="box" aria-label="Pasta de notas">
            <strong>Pasta de notas</strong>
            <span className="small path">{folder}</span>
            {onChangeFolder && <button onClick={onChangeFolder}>Trocar pasta</button>}
            <span className="muted small">A aparência fica salva em .anodo/tema.json dentro desta pasta e acompanha o Google Drive.</span>
          </section>
        </div>
      </div>
    </div>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  // Guarda o que está sendo digitado: enquanto o código não fica completo, a cor não muda.
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <label className="field">
      {label}
      <span className="color-field">
        <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} aria-label={`${label}: escolher cor`} />
        <input
          value={text}
          maxLength={7}
          onChange={(e) => {
            setText(e.target.value);
            if (/^#[0-9a-fA-F]{6}$/.test(e.target.value)) onChange(e.target.value.toUpperCase());
          }}
          onBlur={() => setText(value)}
        />
      </span>
    </label>
  );
}

function LogoPicker(props: { label: string; src: string | null; dark?: boolean; color: string; onPick: (f: File | undefined) => void; onClear?: () => void }) {
  return (
    <div className="logo-picker">
      <span className="small muted">{props.label}</span>
      <div className="logo-preview" style={{ background: props.dark ? props.color : '#FFFFFF' }}>
        {props.src ? <img src={props.src} alt="" /> : <span className="muted small">Sem logo</span>}
      </div>
      <div className="actions">
        <label className="button-like">
          Escolher imagem
          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={(e) => props.onPick(e.target.files?.[0])} />
        </label>
        {props.onClear && (
          <button className="ghost small" onClick={props.onClear}>
            Remover
          </button>
        )}
      </div>
    </div>
  );
}
