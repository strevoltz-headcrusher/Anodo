import { useCallback, useEffect, useState } from 'react';
import { dirname } from '../lib/storage';
import { useAutosave } from '../lib/useAutosave';
import type { Vault } from '../lib/useVault';
import { formatTime, freePath, noteTitle } from '../lib/vault';
import { MarkdownEditor, PlainEditor } from './NoteEditor';
import { NoteTree } from './NoteTree';

interface Props {
  vault: Vault;
  openPath: string | null;
  onOpen: (path: string | null) => void;
  onNewNote: (dir: string) => void;
  onNewFolder: (dir: string) => void;
  onImport: () => void;
  onOpenDiary: () => void;
  canImport: boolean;
}

export function NotesView({ vault, openPath, onOpen, onNewNote, onNewFolder, onImport, onOpenDiary, canImport }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dir, setDir] = useState('');
  const { state, change, flush } = useAutosave(vault.storage, openPath, vault.updateIndex);

  // Carrega a nota escolhida.
  useEffect(() => {
    let alive = true;
    setContent(null);
    setLoadError(null);
    if (!openPath) return;
    setDir(dirname(openPath));
    vault.storage
      .read(openPath)
      .then((t) => alive && setContent(t))
      .catch((e) => alive && setLoadError(String(e)));
    return () => {
      alive = false;
    };
  }, [openPath, vault.storage]);

  const convertToMd = useCallback(async () => {
    if (!openPath) return;
    await flush();
    const text = await vault.storage.read(openPath);
    const target = await freePath(vault.storage, dirname(openPath), noteTitle(openPath), '.md');
    // Mantém o .txt original; a nota nova recebe o texto num bloco para não perder formatação.
    await vault.storage.write(target, `# ${noteTitle(openPath)}\n\n\`\`\`\n${text}\n\`\`\`\n`);
    await vault.refresh();
    onOpen(target);
  }, [openPath, flush, vault, onOpen]);

  const isTxt = openPath?.toLowerCase().endsWith('.txt') ?? false;

  return (
    <div className="notes-view">
      <section className="panel tree-panel" aria-label="Pastas">
        <div className="panel-head">
          <strong>Pastas</strong>
          <span className="spacer" />
          <button className="ghost small" onClick={() => onNewFolder(dir)} title="Nova pasta dentro da pasta selecionada">
            + Pasta
          </button>
          <button className="ghost small" onClick={() => onNewNote(dir)} title="Nova nota na pasta selecionada">
            + Nota
          </button>
        </div>
        <div className="panel-sub">
          Pasta selecionada: <b>{dir || 'raiz'}</b>
        </div>
        <NoteTree root={vault.tree} selected={openPath} selectedDir={dir} onOpen={onOpen} onSelectDir={setDir} />
        {canImport && (
          <button className="ghost import-btn" onClick={onImport}>
            Importar pasta de .txt antigos
          </button>
        )}
      </section>

      <article className="note-area">
        <header className="note-head">
          <span className="crumbs">{openPath ? dirname(openPath).split('/').filter(Boolean).join(' / ') || 'raiz' : ''}</span>
          <strong className="note-title">{openPath ? noteTitle(openPath) : 'Nenhuma nota aberta'}</strong>
          <span className="spacer" />
          <SaveBadge state={state} />
        </header>

        {!openPath && (
          <div className="empty">
            <p>Escolha uma nota na árvore, abra o Diário de hoje ou crie uma nota nova.</p>
            <button className="primary" onClick={onOpenDiary}>
              Abrir o Diário de hoje
            </button>
          </div>
        )}
        {loadError && <div className="error-box">Não foi possível abrir: {loadError}</div>}
        {openPath && content !== null &&
          (isTxt ? (
            <PlainEditor key={openPath} initial={content} onChange={change} onConvert={() => void convertToMd()} />
          ) : (
            <MarkdownEditor key={openPath} initial={content} onChange={change} />
          ))}
      </article>
    </div>
  );
}

function SaveBadge({ state }: { state: ReturnType<typeof useAutosave>['state'] }) {
  if (state.kind === 'pending') return <span className="save-badge">Salvando…</span>;
  if (state.kind === 'saved') return <span className="save-badge ok">Salvo automaticamente às {formatTime(state.at)}</span>;
  if (state.kind === 'error') return <span className="save-badge err">Erro ao salvar: {state.message}</span>;
  return <span className="save-badge">Tudo salvo</span>;
}
