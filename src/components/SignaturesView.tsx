import { useState } from 'react';
import { copyRich, copyText } from '../lib/clipboard';
import { signatureHtml, type Signature } from '../lib/templates';
import { SIGNATURES_DIR, type Vault } from '../lib/useVault';
import { freePath } from '../lib/vault';
import defaultLogo from '../assets/logo-am-branco.png';

interface Props {
  vault: Vault;
  notify: (msg: string) => void;
}

export function SignaturesView({ vault, notify }: Props) {
  const { signatures, theme } = vault;
  const [editing, setEditing] = useState<Signature | null>(null);

  const logoForEmail = theme.logoLight ?? theme.logoDark;

  const copyPlain = async (s: Signature) => {
    await copyText(s.text);
    notify('Assinatura copiada (texto)');
  };
  const copyEmail = async (s: Signature) => {
    await copyRich(signatureHtml(s, logoForEmail, theme.primary), s.text);
    notify('Assinatura copiada com formatação para e-mail');
  };

  const create = async () => {
    const path = await freePath(vault.storage, SIGNATURES_DIR, 'Nova assinatura');
    setEditing({ path, name: 'Nova assinatura', isDefault: signatures.length === 0, withLogo: false, text: '' });
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>Assinaturas</h1>
        <span className="spacer" />
        <button className="primary" onClick={() => void create()}>
          Nova assinatura
        </button>
      </header>
      <div className="page-body">
        {editing && (
          <div className="box">
            <div className="grid-2">
              <label className="field">
                Nome
                <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
              </label>
              <div className="field checks">
                <label>
                  <input type="checkbox" checked={editing.isDefault} onChange={(e) => setEditing({ ...editing, isDefault: e.target.checked })} /> Assinatura padrão
                </label>
                <label>
                  <input type="checkbox" checked={editing.withLogo} onChange={(e) => setEditing({ ...editing, withLogo: e.target.checked })} /> Versão de e-mail com logo
                </label>
              </div>
            </div>
            <label className="field">
              Texto (a primeira linha sai em destaque no e-mail)
              <textarea rows={5} value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} />
            </label>
            <div className="actions">
              <button onClick={() => setEditing(null)}>Cancelar</button>
              <button
                className="primary"
                disabled={!editing.name.trim() || !editing.text.trim()}
                onClick={async () => {
                  await vault.saveSignature(editing);
                  setEditing(null);
                  notify('Assinatura salva');
                }}
              >
                Salvar
              </button>
            </div>
          </div>
        )}

        <div className="sig-grid">
          {signatures.map((s) => (
            <div key={s.path} className={`box sig-card${s.isDefault ? ' selected' : ''}`}>
              <div className="box-head">
                <strong>{s.name}</strong>
                {s.isDefault && <span className="pill">Padrão</span>}
                <span className="spacer" />
                <button className="ghost small" onClick={() => setEditing(s)}>
                  Editar
                </button>
              </div>
              <div className="sig-preview">
                {s.withLogo && (
                  <span className="sig-logo">
                    <img src={logoForEmail ?? defaultLogo} alt="" />
                  </span>
                )}
                <span className="sig-text">
                  {s.text.split('\n').map((l, i) => (i === 0 ? <strong key={i}>{l}</strong> : <span key={i}>{l}</span>))}
                </span>
              </div>
              <div className="actions">
                <button onClick={() => void copyPlain(s)}>Copiar texto</button>
                <button className="primary" onClick={() => void copyEmail(s)}>
                  Copiar para e-mail
                </button>
              </div>
            </div>
          ))}
        </div>
        {!logoForEmail && (
          <p className="muted small">Dica: em Aparência, envie o logo para fundo claro. Ele é o que vai na assinatura de e-mail.</p>
        )}
      </div>
    </div>
  );
}
