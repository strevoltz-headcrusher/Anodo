import { useEffect, useMemo, useRef, useState } from 'react';
import { copyRich, copyText } from '../lib/clipboard';
import { emailSignature } from '../lib/signatureEmail';
import { KEYWORD_GUIDE, TYPE_LABEL, fieldLabel, initialValues, missingRequired, renderTemplate, templateFields } from '../lib/keywords';
import { FieldInput } from './FieldInput';
import { ConfirmDialog } from './Dialogs';
import { KeywordHelp } from './KeywordHelp';
import type { ExampleTemplate } from '../lib/keywordHelp';
import { SIGNATURE_SLOT, emailBody, type Template } from '../lib/templates';
import { TEMPLATES_DIR, type Vault } from '../lib/useVault';
import { createNote, freePath } from '../lib/vault';
import { appendToDiary } from '../lib/diary';
import { fold } from '../lib/search';

interface Props {
  vault: Vault;
  onOpenNote: (path: string) => void;
  notify: (msg: string) => void;
}

export function TemplatesView({ vault, onOpenNote, notify }: Props) {
  const { templates, signatures } = vault;
  const [selected, setSelected] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [sigPath, setSigPath] = useState<string>('');
  const [editing, setEditing] = useState<Template | null>(null);
  const [filter, setFilter] = useState('');

  const current = templates.find((t) => t.path === selected) ?? templates[0] ?? null;
  const defaultSig = signatures.find((s) => s.isDefault) ?? signatures[0];
  const sig = signatures.find((s) => s.path === sigPath) ?? defaultSig;

  // Só recomeça o formulário ao trocar de modelo (ou de texto do modelo). A lista é relida
  // a cada 30 segundos e ao voltar para a janela, e isso não pode apagar o que já foi preenchido.
  const body = current?.body ?? '';
  const fields = useMemo(() => templateFields(body), [body]);
  useEffect(() => setValues(initialValues(fields)), [fields, current?.path]);

  const result = current ? renderTemplate(current.body, values, new Date(), sig?.text ?? '') : '';
  const missing = missingRequired(fields, values);
  const blocked = missing.length > 0;

  const visible = templates.filter((t) => {
    const q = fold(filter.trim());
    return !q || fold(t.name).includes(q) || fold(t.shortcut).includes(q);
  });

  const countUse = async (t: Template) => {
    setSelected(t.path); // a ordem por uso pode mudar: continua no mesmo modelo
    await vault.saveTemplate({ ...t, uses: t.uses + 1 });
  };
  const run = (fn: () => Promise<void>) => void fn().catch((e) => notify(`Não deu certo: ${String(e instanceof Error ? e.message : e)}`));

  const doCopy = async () => {
    if (!current) return;
    await copyText(result);
    await countUse(current);
    notify('Texto copiado');
  };

  /** Com formatação e a assinatura escolhida (com logo, se ela tiver). */
  const doEmail = async () => {
    if (!current) return;
    const text = renderTemplate(current.body, values, new Date(), SIGNATURE_SLOT);
    const mail = emailBody(text, sig, sig ? await emailSignature(sig, vault.theme) : '');
    await copyRich(mail.html, mail.plain);
    await countUse(current);
    notify(sig ? `Copiado para e-mail com a assinatura "${sig.name}"` : 'Copiado para e-mail');
  };

  const remove = async () => {
    if (!current) return;
    await vault.discard(current.path);
    setSelected(null);
    notify(`Modelo "${current.name}" foi para a Lixeira`);
  };

  const doDiary = async () => {
    if (!current) return;
    await copyText(result);
    await appendToDiary(vault.storage, current.name, result);
    await countUse(current);
    await vault.refresh();
    notify('Copiado e salvo no Diário de hoje');
  };

  const doNote = async () => {
    if (!current) return;
    const title = values.cliente ? `${current.name} - ${values.cliente}` : current.name;
    const path = await createNote(vault.storage, 'Entrada', title);
    await vault.storage.write(path, `# ${title}\n\n${result}\n`);
    await countUse(current);
    await vault.refresh();
    onOpenNote(path);
  };

  const newTemplate = async () => {
    const path = await freePath(vault.storage, TEMPLATES_DIR, 'Novo modelo');
    setEditing({ path, name: 'Novo modelo', shortcut: '', uses: 0, body: '{{saudacao}}, {{cliente}}.\n\n' });
  };

  if (editing) {
    return (
      <TemplateEditor
        template={editing}
        onCancel={() => setEditing(null)}
        onSave={async (t) => {
          await vault.saveTemplate(t);
          setSelected(t.path);
          setEditing(null);
          notify('Modelo salvo');
        }}
      />
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <h1>Modelos</h1>
        <label className="inline-search">
          <span className="sr-only">Filtrar modelos</span>
          <input placeholder="Filtrar por nome ou atalho" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
        <span className="spacer" />
        <button className="primary" onClick={() => void newTemplate()}>
          Novo modelo
        </button>
      </header>

      <div className="page-body three-cols">
        <section className="col-list" aria-label="Lista de modelos">
          <h2 className="col-title">Mais usados</h2>
          {visible.map((t) => (
            <button key={t.path} className={`card-btn${current?.path === t.path ? ' selected' : ''}`} onClick={() => setSelected(t.path)}>
              <strong>{t.name}</strong>
              <span className="muted small">
                Usado {t.uses} {t.uses === 1 ? 'vez' : 'vezes'}
                {t.shortcut ? ` · atalho ${t.shortcut}` : ''}
              </span>
            </button>
          ))}
          {!visible.length && <p className="muted">Nenhum modelo encontrado.</p>}
        </section>

        {current && (
          <section className="col-main" aria-label="Preencher e copiar">
            <div className="box">
              <div className="box-head">
                <strong>Preencher variáveis</strong>
                <span className="muted small">saudação, data, hora e assinatura entram sozinhas</span>
                <span className="spacer" />
                <button className="ghost small" onClick={() => setEditing(current)}>
                  Editar modelo
                </button>
                <button className="ghost small danger-text" onClick={() => run(remove)}>
                  Excluir
                </button>
              </div>
              {fields.length ? (
                <div className="grid-2">
                  {fields.map((f, i) => (
                    <FieldInput
                      key={f.name}
                      field={f}
                      autoFocus={i === 0}
                      value={values[f.name] ?? ''}
                      onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))}
                      onSubmit={() => !blocked && run(doCopy)}
                    />
                  ))}
                </div>
              ) : (
                <p className="muted small">Este modelo não pede nenhum campo.</p>
              )}
              {signatures.length > 0 && (
                <label className="field narrow">
                  Assinatura
                  <select value={sig?.path ?? ''} onChange={(e) => setSigPath(e.target.value)}>
                    {signatures.map((s) => (
                      <option key={s.path} value={s.path}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            <div className="box">
              <div className="box-head">
                <strong>Resultado</strong>
                {blocked && <span className="warn small">Obrigatório: {missing.map((f) => fieldLabel(f.name)).join(', ')}</span>}
              </div>
              <pre className="result">{result}</pre>
              <div className="actions">
                <button className="primary" disabled={blocked} onClick={() => run(doCopy)} title="Ctrl+Enter">
                  Copiar
                </button>
                <button disabled={blocked} onClick={() => run(doEmail)} title="Cola no e-mail já com a assinatura escolhida acima">
                  Copiar para e-mail
                </button>
                <button disabled={blocked} onClick={() => run(doDiary)}>Copiar e salvar na nota do dia</button>
                <button disabled={blocked} onClick={() => run(doNote)}>Criar nota com este texto</button>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function TemplateEditor({ template, onSave, onCancel }: { template: Template; onSave: (t: Template) => void; onCancel: () => void }) {
  const [t, setT] = useState(template);
  const area = useRef<HTMLTextAreaElement>(null);
  const fields = templateFields(t.body);
  const [help, setHelp] = useState(false);
  const [pendingExample, setPendingExample] = useState<ExampleTemplate | null>(null);

  const applyExample = (ex: ExampleTemplate) => {
    setT((cur) => ({ ...cur, body: ex.body, name: cur.name === 'Novo modelo' || !cur.name.trim() ? ex.name : cur.name }));
    setPendingExample(null);
    setHelp(false);
  };
  const chooseExample = (ex: ExampleTemplate) => {
    const trivial = !t.body.trim() || t.body.trim() === '{{saudacao}}, {{cliente}}.';
    if (trivial) applyExample(ex);
    else setPendingExample(ex);
  };

  const insert = (snippet: string) => {
    const el = area.current;
    const start = el?.selectionStart ?? t.body.length;
    const end = el?.selectionEnd ?? t.body.length;
    const body = t.body.slice(0, start) + snippet + t.body.slice(end);
    setT({ ...t, body });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + snippet.length, start + snippet.length);
    });
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>Editar modelo</h1>
        <span className="spacer" />
        <button onClick={() => setHelp(true)} title="O que cada keyword faz, com exemplos">
          ? Ajuda
        </button>
        <button onClick={onCancel}>Cancelar</button>
        <button className="primary" onClick={() => onSave(t)} disabled={!t.name.trim()}>
          Salvar modelo
        </button>
      </header>
      <div className="page-body two-cols">
        <div className="col-main">
          <div className="box">
            <div className="grid-2">
              <label className="field">
                Nome
                <input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} />
              </label>
              <label className="field">
                Atalho (opcional)
                <input value={t.shortcut} placeholder=";bd" onChange={(e) => setT({ ...t, shortcut: e.target.value })} />
              </label>
            </div>
            <label className="field">
              Texto do modelo
              <textarea ref={area} rows={16} className="mono" value={t.body} onChange={(e) => setT({ ...t, body: e.target.value })} />
            </label>
            <p className="small">
              Campos que este modelo vai pedir:{' '}
              {fields.length
                ? fields.map((f) => `${fieldLabel(f.name)} (${TYPE_LABEL[f.type]}${f.required ? ', obrigatório' : ''})`).join(' · ')
                : 'nenhum'}
            </p>
          </div>
        </div>
        <aside className="col-side guide" aria-label="Como montar">
          <div className="box">
            <strong>Como montar</strong>
            <span className="muted small">Clique para inserir no ponto onde está o cursor. Troque o nome do campo como quiser (sem espaços, use _).</span>
            <button className="ghost small help-link" onClick={() => setHelp(true)}>
              Ver a Ajuda completa, com exemplos →
            </button>
            {KEYWORD_GUIDE.map((k) => (
              <button key={k.label} className="guide-item" onClick={() => insert(k.snippet)}>
                <span className="guide-top">
                  <strong>{k.label}</strong>
                  <code>{k.snippet}</code>
                </span>
                <span className="muted small">{k.help}</span>
              </button>
            ))}
          </div>
        </aside>
      </div>
      {help && <KeywordHelp onInsert={insert} onUseExample={chooseExample} onClose={() => setHelp(false)} />}
      {pendingExample && (
        <ConfirmDialog
          title="Trocar o texto do modelo?"
          text={`O texto atual será substituído pelo exemplo "${pendingExample.name}".`}
          confirmLabel="Trocar"
          onClose={() => setPendingExample(null)}
          onConfirm={() => applyExample(pendingExample)}
        />
      )}
    </div>
  );
}
