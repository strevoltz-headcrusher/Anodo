import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { copyText } from '../lib/clipboard';
import { diffLines } from '../lib/diff';
import { changeLabel, dayLabel, listVersions, type Version } from '../lib/history';
import type { Storage } from '../lib/storage';
import { formatTime } from '../lib/vault';

interface Props {
  /** Painel aberto. Fechado, só mostra o editor (que nunca é desmontado, para não perder o que foi digitado). */
  open: boolean;
  storage: Storage;
  notePath: string;
  /** Texto atual da nota (o que está no editor). */
  currentText: () => string;
  /** Muda quando uma versão nova é guardada, para recarregar a lista. */
  refreshKey: number;
  onRestore: (v: Version, text: string) => void;
  onClose: () => void;
  notify: (msg: string) => void;
  /** O editor da nota, mostrado enquanto nenhuma versão está selecionada. */
  children: ReactNode;
}

export function HistoryPanel({ open, storage, notePath, currentText, refreshKey, onRestore, onClose, notify, children }: Props) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [selected, setSelected] = useState<Version | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [clean, setClean] = useState(false);

  useEffect(() => {
    if (!open) {
      setSelected(null);
      return;
    }
    let alive = true;
    listVersions(storage, notePath)
      .then((v) => alive && setVersions(v))
      .catch(() => alive && setVersions([]));
    return () => {
      alive = false;
    };
  }, [open, storage, notePath, refreshKey]);

  useEffect(() => {
    setSelected(null);
    setText(null);
  }, [notePath]);

  useEffect(() => {
    if (!selected) return;
    let alive = true;
    setText(null);
    storage
      .read(selected.path)
      .then((t) => alive && setText(t))
      .catch((e) => alive && notify(`Não foi possível abrir a versão: ${String(e)}`));
    return () => {
      alive = false;
    };
  }, [selected, storage, notify]);

  const groups = useMemo(() => {
    const out: { label: string; items: Version[] }[] = [];
    for (const v of versions ?? []) {
      const label = dayLabel(v.at);
      if (out.at(-1)?.label === label) out.at(-1)!.items.push(v);
      else out.push({ label, items: [v] });
    }
    return out;
  }, [versions]);

  const diff = useMemo(() => (text === null ? [] : diffLines(text, currentText())), [text, currentText]);
  const changed = diff.some((d) => d.kind !== 'same');

  return (
    <div className="history-layout">
      <div className="history-main">
        <div className="history-editor" hidden={!!selected}>
          {children}
        </div>
        {selected && (
          <div className="version-view">
            <div className="version-bar">
              <strong>
                Versão de {dayLabel(selected.at).replace(/^(Hoje|Ontem)$/, (m) => m.toLowerCase())} às {formatTime(selected.at)}
              </strong>
              <div className="segmented small" role="radiogroup" aria-label="Como mostrar">
                <button role="radio" aria-checked={!clean} className={!clean ? 'on' : ''} onClick={() => setClean(false)}>
                  O que mudou
                </button>
                <button role="radio" aria-checked={clean} className={clean ? 'on' : ''} onClick={() => setClean(true)}>
                  Como era
                </button>
              </div>
              <span className="spacer" />
              <button className="ghost small" onClick={() => setSelected(null)}>
                Voltar à nota
              </button>
              <button
                className="small"
                disabled={text === null}
                onClick={async () => {
                  await copyText(text ?? '');
                  notify('Texto da versão copiado');
                }}
              >
                Copiar texto
              </button>
              <button className="primary small" disabled={text === null} onClick={() => {
                  if (text === null) return;
                  onRestore(selected, text);
                  setSelected(null);
                }}>
                Restaurar esta versão
              </button>
            </div>
            {!clean && text !== null && !changed && <p className="muted small version-note">Esta versão é igual à nota de agora.</p>}
            {!clean && changed && (
              <p className="muted small version-note">
                <span className="legend del">Vermelho riscado</span>: estava nesta versão e foi apagado depois. <span className="legend add">Verde</span>: foi
                acrescentado depois.
              </p>
            )}
            <div className="version-text" aria-busy={text === null}>
              {text === null && <span className="muted">Abrindo…</span>}
              {text !== null && clean && <pre>{text}</pre>}
              {text !== null &&
                !clean &&
                diff.map((d, i) => (
                  <div key={i} className={`diff-line ${d.kind}`}>
                    {d.text || '\u00a0'}
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>

      {open && (
      <aside className="history-side" aria-label="Histórico de versões">
        <div className="panel-head">
          <strong>Histórico</strong>
          <span className="spacer" />
          <button className="ghost small" onClick={onClose} aria-label="Fechar histórico">
            Fechar
          </button>
        </div>
        <p className="muted small history-help">Uma versão é guardada depois de 2 minutos sem mexer, ao trocar de nota e ao fechar o app.</p>
        {versions === null && <p className="muted small">Carregando…</p>}
        {versions?.length === 0 && <p className="muted small">Ainda não há versões. A primeira é guardada quando você editar a nota.</p>}
        <div className="history-list">
          {groups.map((g) => (
            <div key={g.label} className="history-group">
              <span className="history-day">{g.label}</span>
              {g.items.map((v) => (
                <button key={v.path} className={`history-item${selected?.path === v.path ? ' selected' : ''}`} onClick={() => setSelected(v)}>
                  <strong>{formatTime(v.at)}</strong>
                  <span className="muted small">{changeLabel(v)}</span>
                </button>
              ))}
            </div>
          ))}
        </div>
      </aside>
      )}
    </div>
  );
}
