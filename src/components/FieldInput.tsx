import { checklistItems, fieldLabel, toggleChecklist, type Field } from '../lib/keywords';

/** Um campo do formulário de preenchimento, no formato certo para o tipo da keyword. */
export function FieldInput({ field: f, value, onChange, onSubmit, autoFocus }: { field: Field; value: string; onChange: (v: string) => void; onSubmit: () => void; autoFocus?: boolean }) {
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
  if (f.type === 'checklist') {
    const marked = new Set(checklistItems(value));
    return (
      <fieldset className="field span-2 checklist-field">
        <legend>{label}</legend>
        <div className="checklist-options">
          {f.options.map((o, i) => (
            <label key={o} className="check-field">
              <input type="checkbox" autoFocus={autoFocus && i === 0} checked={marked.has(o)} onChange={() => onChange(toggleChecklist(f, value, o))} />
              <span>{o}</span>
            </label>
          ))}
        </div>
      </fieldset>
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
  const type = f.type === 'numero' ? 'number' : f.type === 'data' ? 'date' : f.type === 'datahora' ? 'datetime-local' : 'text';
  return (
    <label className="field">
      {label}
      <input type={type} autoFocus={autoFocus} placeholder={f.hint} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown} />
    </label>
  );
}
