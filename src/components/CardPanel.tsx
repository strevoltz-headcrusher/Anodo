import { useMemo, useRef, useState } from 'react';
import { fieldMemory } from '../lib/artifactBus';
import { cardBody, cardFields, diaryBlock, parseTags, selectionToField, type Card, type Step } from '../lib/cards';
import { copyText } from '../lib/clipboard';
import { appendToDiary } from '../lib/diary';
import { TYPE_LABEL, KEYWORD_GUIDE, fieldLabel, initialValues, missingRequired, renderTemplate, templateFields } from '../lib/keywords';
import { artifactLink } from '../lib/library';
import type { Vault } from '../lib/useVault';
import { FieldInput } from './FieldInput';
import { Icon } from './icons';

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

interface DetailProps {
  vault: Vault;
  card: Card;
  notify: (msg: string) => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

/** Preencher os campos, copiar cada passo e registrar no diário. Uma instância por cartão (key = caminho). */
export function CardDetail({ vault, card, notify, onEdit, onDuplicate, onDelete }: DetailProps) {
  const body = cardBody(card);
  const fields = useMemo(() => templateFields(body), [body]);
  const start = () => {
    const kept = fieldMemory.fill(fields, card.path);
    return { values: { ...initialValues(fields), ...kept.values }, reused: kept.reused };
  };
  const [{ values, reused }, setForm] = useState(start);

  const set = (name: string, value: string) => {
    fieldMemory.set(name, value, card.path);
    setForm((f) => ({ values: { ...f.values, [name]: value }, reused: f.reused.filter((r) => r !== name) }));
  };
  const clear = () => {
    fieldMemory.clear();
    setForm({ values: initialValues(fields), reused: [] });
  };

  const now = new Date();
  const steps: Step[] = card.steps.map((s) => ({ title: s.title, command: renderTemplate(s.command, values, now) }));
  const missing = missingRequired(fields, values);
  const missingIn = (i: number) => {
    const names = new Set(templateFields(card.steps[i].command).map((f) => f.name));
    return missing.some((f) => names.has(f.name));
  };
  const blocked = missing.length > 0;
  const many = steps.length > 1;

  const run = (fn: () => Promise<void>) => void fn().catch((e) => notify(`Não deu certo: ${errText(e)}`));
  const count = () => vault.saveCard({ ...card, uses: card.uses + 1 });

  const copy = (list: Step[], msg: string) =>
    run(async () => {
      await copyText(list.map((s) => s.command).join('\n'));
      notify(msg);
      await count();
    });
  const register = (list: Step[]) =>
    run(async () => {
      await appendToDiary(vault.storage, card.name, diaryBlock(list, `Cartão: ${artifactLink(card.name, card.path)}`));
      await count();
      await vault.refresh();
      notify('Registrado no Diário de hoje. O retorno pode ser colado lá.');
    });

  return (
    <>
      <div className="box">
        <div className="box-head">
          <strong className="art-title">{card.name}</strong>
          {card.equipment && <span className="pill">{card.equipment}</span>}
          {card.tags.map((t) => (
            <span key={t} className="art-tag">
              {t}
            </span>
          ))}
          <span className="spacer" />
          <button className="ghost small" onClick={onEdit}>
            Editar
          </button>
          <button className="ghost small" onClick={onDuplicate}>
            Duplicar
          </button>
          <button className="ghost small danger-text" onClick={onDelete}>
            Excluir
          </button>
        </div>
        {card.description && <p className="art-desc">{card.description}</p>}
        {fields.length > 0 && (
          <>
            <div className="box-head">
              <strong>Preencher</strong>
              {reused.length > 0 && <span className="warn small">Destacado: veio de outro cartão, confira antes de copiar</span>}
              <span className="spacer" />
              <button className="ghost small" onClick={clear} title="Esvazia os campos de todos os cartões">
                Limpar
              </button>
            </div>
            <div className="grid-2">
              {fields.map((f, i) => (
                <div key={f.name} className={`art-field${reused.includes(f.name) ? ' reused' : ''}${f.type === 'longo' || f.type === 'checklist' ? ' span-2' : ''}`}>
                  <FieldInput
                    field={f}
                    autoFocus={i === 0}
                    value={values[f.name] ?? ''}
                    onChange={(v) => set(f.name, v)}
                    onSubmit={() => !blocked && copy(steps, many ? 'Todos os passos copiados' : 'Comando copiado')}
                  />
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="box">
        <div className="box-head">
          <strong>{many ? 'Passos' : 'Comando'}</strong>
          {blocked && <span className="warn small">Obrigatório: {missing.map((f) => fieldLabel(f.name)).join(', ')}</span>}
        </div>
        {steps.map((s, i) => (
          <div key={i} className="art-step">
            {(many || s.title) && (
              <div className="box-head">
                <span className="art-step-title">
                  {many ? `${i + 1}. ` : ''}
                  {s.title || 'Passo'}
                </span>
                <span className="spacer" />
                {many && (
                  <>
                    <button className="small" disabled={missingIn(i)} onClick={() => copy([s], `Passo ${i + 1} copiado`)}>
                      <Icon.copy /> Copiar
                    </button>
                    <button className="ghost small" disabled={missingIn(i)} onClick={() => register([s])} title="Registrar só este passo no diário">
                      Registrar
                    </button>
                  </>
                )}
              </div>
            )}
            <pre className="art-command">{s.command}</pre>
          </div>
        ))}
        <div className="actions">
          <button className="primary" disabled={blocked} title="Ctrl+Enter" onClick={() => copy(steps, many ? 'Todos os passos copiados' : 'Comando copiado')}>
            {many ? 'Copiar tudo' : 'Copiar comando'}
          </button>
          <button disabled={blocked} onClick={() => register(steps)}>
            {many ? 'Registrar tudo no diário' : 'Registrar no diário'}
          </button>
        </div>
      </div>
    </>
  );
}

interface EditorProps {
  card: Card;
  equipments: string[];
  tags: string[];
  onSave: (c: Card) => Promise<void>;
  onCancel: () => void;
  notify: (msg: string) => void;
}

export function CardEditor({ card, equipments, tags, onSave, onCancel, notify }: EditorProps) {
  const [c, setC] = useState(card);
  const [tagText, setTagText] = useState(card.tags.join(', '));
  const [active, setActive] = useState(0);
  const [saving, setSaving] = useState(false);
  const areas = useRef<(HTMLTextAreaElement | null)[]>([]);
  const fields = cardFields(c);

  const setStep = (i: number, s: Partial<Step>) => setC((cur) => ({ ...cur, steps: cur.steps.map((x, j) => (j === i ? { ...x, ...s } : x)) }));
  const move = (i: number, d: number) =>
    setC((cur) => {
      const steps = [...cur.steps];
      [steps[i], steps[i + d]] = [steps[i + d], steps[i]];
      return { ...cur, steps };
    });

  /** Troca a seleção do comando pelo trecho. Com `mark`, deixa essa parte selecionada para já digitar por cima. */
  const insert = (make: (selected: string) => string, mark?: string) => {
    const i = Math.min(active, c.steps.length - 1);
    const el = areas.current[i];
    const text = c.steps[i].command;
    const from = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? text.length;
    const snippet = make(text.slice(from, to));
    setStep(i, { command: text.slice(0, from) + snippet + text.slice(to) });
    requestAnimationFrame(() => {
      const at = mark ? snippet.indexOf(mark) : -1;
      el?.focus();
      if (at >= 0 && mark) el?.setSelectionRange(from + at, from + at + mark.length);
      else el?.setSelectionRange(from + snippet.length, from + snippet.length);
    });
  };

  const ready = c.name.trim() !== '' && c.steps.some((s) => s.command.trim());
  const save = async () => {
    setSaving(true);
    try {
      await onSave({ ...c, name: c.name.trim(), equipment: c.equipment.trim(), tags: parseTags(tagText), steps: c.steps.filter((s) => s.command.trim()) });
    } catch (e) {
      notify(`Não foi possível salvar o cartão: ${errText(e)}`);
      setSaving(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>{card.path ? 'Editar cartão' : 'Novo cartão'}</h1>
        <span className="spacer" />
        <button onClick={onCancel}>Cancelar</button>
        <button className="primary" disabled={!ready || saving} onClick={() => void save()}>
          Salvar cartão
        </button>
      </header>
      <div className="page-body two-cols">
        <div className="col-main">
          <div className="box">
            <label className="field">
              Nome
              <input autoFocus value={c.name} placeholder="Ex.: Sinal óptico da ONT" onChange={(e) => setC({ ...c, name: e.target.value })} />
            </label>
            <div className="grid-2">
              <label className="field">
                Equipamento
                <input list="art-equip" value={c.equipment} placeholder="Ex.: Nokia ISAM" onChange={(e) => setC({ ...c, equipment: e.target.value })} />
              </label>
              <label className="field">
                Etiquetas (opcional, separadas por vírgula)
                <input value={tagText} placeholder={tags.length ? `Ex.: ${tags.slice(0, 3).join(', ')}` : 'Ex.: ONT, sinal'} onChange={(e) => setTagText(e.target.value)} />
              </label>
            </div>
            <datalist id="art-equip">
              {equipments.map((e) => (
                <option key={e} value={e} />
              ))}
            </datalist>
            <label className="field">
              Descrição (opcional)
              <textarea rows={2} value={c.description} onChange={(e) => setC({ ...c, description: e.target.value })} />
            </label>
          </div>

          {c.steps.map((s, i) => (
            <div key={i} className="box">
              <div className="box-head">
                <strong>{c.steps.length > 1 ? `Passo ${i + 1}` : 'Comando'}</strong>
                <span className="spacer" />
                {c.steps.length > 1 && (
                  <>
                    <button className="ghost small" disabled={i === 0} onClick={() => move(i, -1)}>
                      Subir
                    </button>
                    <button className="ghost small" disabled={i === c.steps.length - 1} onClick={() => move(i, 1)}>
                      Descer
                    </button>
                    <button className="ghost small danger-text" onClick={() => setC({ ...c, steps: c.steps.filter((_, j) => j !== i) })}>
                      Remover
                    </button>
                  </>
                )}
              </div>
              {c.steps.length > 1 && (
                <label className="field">
                  Título do passo (opcional)
                  <input value={s.title} onChange={(e) => setStep(i, { title: e.target.value })} />
                </label>
              )}
              <label className="field">
                Texto do comando
                <textarea
                  ref={(el) => {
                    areas.current[i] = el;
                  }}
                  className="mono"
                  rows={Math.min(14, Math.max(4, s.command.split('\n').length + 1))}
                  spellCheck={false}
                  value={s.command}
                  onFocus={() => setActive(i)}
                  onChange={(e) => setStep(i, { command: e.target.value })}
                />
              </label>
            </div>
          ))}
          <div className="actions">
            <button onClick={() => setC({ ...c, steps: [...c.steps, { title: '', command: '' }] })}>+ Adicionar passo</button>
          </div>
          <p className="small muted">
            Campos que este cartão vai pedir:{' '}
            {fields.length ? fields.map((f) => `${fieldLabel(f.name)} (${TYPE_LABEL[f.type]}${f.required ? ', obrigatório' : ''})`).join(' · ') : 'nenhum'}
          </p>
        </div>
        <aside className="col-side guide" aria-label="Campos">
          <div className="box">
            <strong>Campos</strong>
            <span className="muted small">Selecione no comando o que muda a cada uso (a porta, por exemplo) e clique abaixo. Depois troque a palavra "campo" pelo nome.</span>
            <button className="primary" onMouseDown={(e) => e.preventDefault()} onClick={() => insert((sel) => selectionToField(sel), 'campo')}>
              Transformar seleção em campo
            </button>
            <span className="muted small">Ou insira um tipo pronto. São as mesmas keywords dos Modelos.</span>
            {KEYWORD_GUIDE.filter((k) => !/saudacao|assinatura/.test(k.snippet)).map((k) => (
              <button key={k.label} className="guide-item" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(() => k.snippet)}>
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
