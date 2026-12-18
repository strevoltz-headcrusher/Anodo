import { useEffect, useMemo, useState } from 'react';
import { initialValues, renderTemplate, templateFields } from '../lib/keywords';
import { EXAMPLE_TEMPLATES, KEYWORD_AUTOS, KEYWORD_FIELDS, KEYWORD_TWEAKS, type ExampleTemplate, type KeywordHelpItem } from '../lib/keywordHelp';
import { FieldInput } from './FieldInput';

interface Props {
  onInsert: (snippet: string) => void;
  onUseExample: (t: ExampleTemplate) => void;
  onClose: () => void;
}

/** Ajuda de keywords: o que cada uma faz, um campo de verdade para testar e modelos de exemplo. */
export function KeywordHelp({ onInsert, onUseExample, onClose }: Props) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  return (
    <div className="overlay help-overlay" onMouseDown={onClose}>
      <div className="help-panel" role="dialog" aria-label="Ajuda de keywords" onMouseDown={(e) => e.stopPropagation()}>
        <header className="help-head">
          <div>
            <h2>Ajuda: como montar modelos</h2>
            <p className="muted small">
              Keywords são marcações entre chaves. Na hora de usar o modelo, cada uma vira um campo para preencher. Teste os campos abaixo e clique em
              Inserir para colocar no seu modelo.
            </p>
          </div>
          <button className="ghost" onClick={onClose}>
            Fechar
          </button>
        </header>
        <div className="help-body">
          <h3>Campos para preencher</h3>
          <div className="help-grid">
            {KEYWORD_FIELDS.map((k) => (
              <HelpCard key={k.snippet} item={k} onInsert={onInsert} />
            ))}
          </div>

          <h3>Ajustes que valem para os campos</h3>
          <p className="muted small">Podem ser combinados, por exemplo {'{{!porta=1/1/1/1 ? ex: 1/1/3/7}}'}.</p>
          <div className="help-grid">
            {KEYWORD_TWEAKS.map((k) => (
              <HelpCard key={k.snippet} item={k} onInsert={onInsert} />
            ))}
          </div>

          <h3>Automáticas (entram sozinhas, sem campo)</h3>
          <div className="help-autos">
            {KEYWORD_AUTOS.map((k) => (
              <div key={k.snippet} className="help-auto">
                <code>{k.snippet}</code>
                <span>{k.what}</span>
                <button className="small" onClick={() => onInsert(k.snippet)}>
                  Inserir
                </button>
              </div>
            ))}
          </div>

          <h3>Modelos de exemplo</h3>
          <p className="muted small">Use como ponto de partida e troque o que quiser. Os dados são fictícios.</p>
          <div className="help-grid">
            {EXAMPLE_TEMPLATES.map((t) => (
              <div key={t.name} className="help-card">
                <strong>{t.name}</strong>
                <span className="muted small">{t.description}</span>
                <pre className="help-example">{t.body}</pre>
                <div className="actions">
                  <button className="primary small" onClick={() => onUseExample(t)}>
                    Usar como base
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function HelpCard({ item, onInsert }: { item: KeywordHelpItem; onInsert: (s: string) => void }) {
  const fields = useMemo(() => templateFields(item.snippet), [item.snippet]);
  const [values, setValues] = useState(() => initialValues(fields));
  const out = renderTemplate(item.snippet, values);
  return (
    <div className="help-card">
      <div className="help-card-head">
        <strong>{item.title}</strong>
        <code>{item.snippet}</code>
      </div>
      <span className="small">{item.what}</span>
      {item.example && <span className="muted small">Bom para: {item.example}</span>}
      <div className="help-try">
        {fields.map((f) => (
          <FieldInput key={f.name} field={f} value={values[f.name] ?? ''} onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))} onSubmit={() => undefined} />
        ))}
      </div>
      <div className="help-out">
        <span className="muted small">No texto fica:</span>
        <pre>{out || '(nada)'}</pre>
      </div>
      <div className="actions">
        <button className="small" onClick={() => onInsert(item.snippet)}>
          Inserir no modelo
        </button>
      </div>
    </div>
  );
}
