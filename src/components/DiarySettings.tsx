import { useEffect, useState } from 'react';
import { DEFAULT_DIARY_CONFIG, loadDiaryConfig, renderDiaryTemplate, saveDiaryConfig, type DiaryConfig } from '../lib/diary';
import type { Storage } from '../lib/storage';

/** Configurações › Diário: o modelo da nota do dia e as tarefas pendentes. */
export function DiarySettings({ storage, notify }: { storage: Storage; notify: (msg: string) => void }) {
  const [saved, setSaved] = useState<DiaryConfig | null>(null);
  const [c, setC] = useState<DiaryConfig>(DEFAULT_DIARY_CONFIG);

  useEffect(() => {
    void loadDiaryConfig(storage).then((cfg) => {
      setSaved(cfg);
      setC(cfg);
    });
  }, [storage]);

  const dirty = saved !== null && JSON.stringify(saved) !== JSON.stringify(c);

  return (
    <section className="box" aria-label="Diário">
      <div className="box-head">
        <strong>Diário</strong>
        <span className="muted small">a nota de cada dia nasce sozinha a partir deste modelo</span>
        <span className="spacer" />
        <button className="ghost small" onClick={() => setC({ ...DEFAULT_DIARY_CONFIG })}>
          Voltar ao padrão
        </button>
        <button
          className="primary small"
          disabled={!dirty}
          onClick={async () => {
            await saveDiaryConfig(storage, c);
            setSaved(c);
            notify('Configurações do diário salvas. Valem a partir da próxima nota do dia.');
          }}
        >
          Salvar
        </button>
      </div>
      <div className="grid-2">
        <label className="field">
          Modelo da nota do dia
          <textarea rows={7} className="mono" value={c.template} onChange={(e) => setC({ ...c, template: e.target.value })} />
          <span className="muted small">
            Automáticas: <code>{'{{dia_semana}}'}</code> <code>{'{{data}}'}</code> <code>{'{{hora}}'}</code> <code>{'{{saudacao}}'}</code>
          </span>
        </label>
        <div className="field">
          Como fica hoje
          <pre className="result small-pre">{renderDiaryTemplate(c.template, new Date())}</pre>
        </div>
      </div>
      <label className="field check-field">
        <input type="checkbox" checked={c.carryTasks} onChange={(e) => setC({ ...c, carryTasks: e.target.checked })} />
        <span>Levar para o dia novo as tarefas que ficaram sem marcar (com “de 17/12” no fim)</span>
      </label>
      <label className="field narrow">
        Seção onde as tarefas entram
        <input value={c.tasksSection} disabled={!c.carryTasks} onChange={(e) => setC({ ...c, tasksSection: e.target.value })} />
      </label>
    </section>
  );
}
