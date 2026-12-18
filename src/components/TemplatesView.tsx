import { useEffect, useMemo, useRef, useState } from 'react';
import { copyText } from '../lib/clipboard';
import { KEYWORD_GUIDE, fieldLabel, initialValues, missingRequired, renderTemplate, templateFields, type Field } from '../lib/keywords';
import type { Template } from '../lib/templates';
import { TEMPLATES_DIR, type Vault } from '../lib/useVault';
import { createNote, freePath } from '../lib/vault';
import { appendToDiary } from '../lib/diary';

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

  const fields = useMemo(() => (current ? templateFields(current.body) : []), [current]);
  useEffect(() => setValues(initialValues(fields)), [fields]);

  const result = current ? renderTemplate(current.body, values, new Date(), sig?.text ?? '') : '';
  const missing = missingRequired(fields, values);
  const blocked = missing.length > 0;

  const visible = templates.filter((t) => {
    const q = filter.trim().toLowerCase();
    return !q || t.name.toLowerCase().includes(q) || t.shortcut.toLowerCase().includes(q);
  });

  const countUse = async (t: Template) => vault.saveTemplate({ ...t, uses: t.uses + 1 });

  const doCopy = async () => {
    if (!current) return;
    await copyText(result);
    await countUse(current);
    notify('Texto copiado');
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
                      onSubmit={() => !blocked && void doCopy()}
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
                <button className="primary" disabled={blocked} onClick={() => void doCopy()} title="Ctrl+Enter">
                  Copiar
                </button>
                <button disabled={blocked} onClick={() => void doDiary()}>Copiar e salvar na nota do dia</button>
                <button disabled={blocked} onClick={() => void doNote()}>Criar nota com este texto</button>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function FieldInput({ field: f, value, onChange, onSubmit, autoFocus }: { field: Field; value: string; onChange: (v: string) => void; onSubmit: () => void; autoFocus?: boolean }) {
  const label = (
    <span>
      {fieldLabel(f.name)}
      {f.required && <span className="req" aria-label="obrigatório"> *</span>}
    </span>
  );
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && e.ctrlKey) onSubmit();
  };
  if (f.type === 'caixa') {
    return (
      <label className="field check-field">
        <input type="checkbox" autoFocus={autoFocus} checked={!!value} onChange={(e) => onChange(e.target.checked ? '1' : '')} />
        <span>
          {label} <span className="muted small">(insere “{f.checkedText}”)</span>
        </span>
      </label>
    );
  }
  if (f.type === 'lista') {
    return (
      <label className="field">
        {label}
        <select autoFocus={autoFocus} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Escolha…</option>
          {f.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (f.type === 'longo') {
    return (
      <label className="field span-2">
        {label}
        <textarea rows={4} autoFocus={autoFocus} placeholder={f.hint} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
      </label>
    );
  }
  const type = f.type === 'numero' ? 'number' : f.type === 'data' ? 'date' : 'text';
  return (
    <label className="field">
      {label}
      <input type={type} autoFocus={autoFocus} placeholder={f.hint} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
    </label>
  );
}

function TemplateEditor({ template, onSave, onCancel }: { template: Template; onSave: (t: Template) => void; onCancel: () => void }) {
  const [t, setT] = useState(template);
  const area = useRef<HTMLTextAreaElement>(null);
  const fields = templateFields(t.body);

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
                ? fields.map((f) => `${fieldLabel(f.name)} (${f.type}${f.required ? ', obrigatório' : ''})`).join(' · ')
                : 'nenhum'}
            </p>
          </div>
        </div>
        <aside className="col-side guide" aria-label="Como montar">
          <div className="box">
            <strong>Como montar</strong>
            <span className="muted small">Clique para inserir no ponto onde está o cursor. Troque o nome do campo como quiser (sem espaços, use _).</span>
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
    </div>
  );
}
