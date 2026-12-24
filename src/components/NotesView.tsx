import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { dirname } from '../lib/storage';
import { useAutosave } from '../lib/useAutosave';
import { useHistory } from '../lib/useHistory';
import { saveFileVersion, saveVersion, type Version } from '../lib/history';
import type { Vault } from '../lib/useVault';
import {
  deleteForever,
  duplicateNote,
  listTrash,
  moveItem,
  moveToTrash,
  renameFolder,
  restoreFromTrash,
  retitleNote,
  type TrashItem,
} from '../lib/noteOps';
import { TREE_HIDDEN, diaryDateOf, diaryPath, formatDate, formatTime, freePath, isHidden, noteTitle } from '../lib/vault';
import { LIBRARY_DIR } from '../lib/library';
import { diaryDays, ensureDiary } from '../lib/diary';
import { ArtifactPicker } from './ArtifactPicker';
import type { CalEvent } from '../lib/calendar';
import type { Agenda } from '../lib/useAgenda';
import { DayStrip } from './AgendaView';
import { DiaryNav } from './DiaryNav';
import { ConfirmDialog, ContextMenu, FolderPicker, PromptDialog, type MenuItem } from './Dialogs';
import { HistoryPanel } from './HistoryPanel';
import { Icon } from './icons';
import { MarkdownEditor, PlainEditor, type EditorApi } from './NoteEditor';
import { activeNote } from '../lib/bus';
import { NoteTree } from './NoteTree';

interface Props {
  vault: Vault;
  openPath: string | null;
  /** Nota recém-criada: já posiciona o cursor no título. */
  focusTitle: boolean;
  onOpen: (path: string | null) => void;
  /** A nota aberta mudou de caminho (renomeada, movida) ou foi excluída: não troca de tela. */
  onMoved: (path: string | null) => void;
  onNewNote: (dir: string) => void;
  onImport: () => void;
  onOpenDiary: () => void;
  canImport: boolean;
  notify: (msg: string) => void;
  /** Botão Capturar na barra da nota (só no app do Windows). */
  onCapture?: () => void;
  agenda: Agenda;
  onOpenEvent: (e: CalEvent) => void;
  onCreateEventNote: (e: CalEvent) => void;
}

type DialogState =
  | { kind: 'none' }
  | { kind: 'move'; path: string }
  | { kind: 'rename-folder'; path: string }
  | { kind: 'new-folder'; dir: string }
  | { kind: 'empty-trash' }
  | { kind: 'artifact' }
  | { kind: 'delete-forever'; item: TrashItem };

const isUnder = (p: string, dir: string) => p === dir || p.startsWith(dir + '/');
const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

export function NotesView({ vault, openPath, focusTitle, onOpen, onMoved, onNewNote, onImport, onOpenDiary, canImport, notify, onCapture, agenda, onOpenEvent, onCreateEventNote }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [rev, setRev] = useState(0); // força recarregar o editor (outra nota, ou o arquivo mudou por fora)
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dir, setDir] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [dialog, setDialog] = useState<DialogState>({ kind: 'none' });
  const [showTrash, setShowTrash] = useState(false);
  const { storage } = vault;
  const { state, saver } = useAutosave(storage, openPath, {
    onSaved: vault.updateIndex,
    onConflict: async (path, disk) => {
      await saveVersion(storage, path, disk);
      if (path === openPathRef.current) setHistoryKey((k) => k + 1);
      notify(`"${noteTitle(path)}" também mudou em outro lugar. A outra versão ficou guardada no Histórico.`);
    },
  });
  const flush = useCallback(() => saver.flush(), [saver]);
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyKey, setHistoryKey] = useState(0);
  const latestText = useRef('');
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;
  const history = useHistory(storage, (p) => {
    if (p === openPathRef.current) setHistoryKey((k) => k + 1);
  });
  const currentText = useCallback(() => latestText.current, []);
  const editorApi = useRef<EditorApi | null>(null);
  /** Nota que já está carregada no editor. */
  const loadedPath = useRef<string | null>(null);

  /** Coloca no editor um texto que acabou de vir do disco. */
  const showText = useCallback(
    (path: string, t: string) => {
      latestText.current = t;
      loadedPath.current = path;
      saver.loaded(path, t);
      history.loaded(path, t);
      setContent(t);
      setRev((r) => r + 1);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [saver],
  );

  // Carrega a nota escolhida.
  useEffect(() => {
    if (openPath && openPath === loadedPath.current) {
      // Só mudou de nome ou de pasta: o editor continua como está, com o cursor no lugar.
      setDir(dirname(openPath));
      if (document.activeElement !== titleRef.current) setTitle(noteTitle(openPath));
      return;
    }
    let alive = true;
    loadedPath.current = null;
    setContent(null);
    setLoadError(null);
    setTitle(openPath ? noteTitle(openPath) : '');
    history.loaded(null, null);
    if (!openPath) return;
    setShowTrash(false);
    setDir(dirname(openPath));
    // Se ainda houver algo desta nota esperando para gravar, grava antes de ler.
    saver
      .flush()
      .then(() => storage.read(openPath))
      .then((t) => {
        if (!alive) return;
        showText(openPath, t);
      })
      .catch((e) => alive && setLoadError(String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openPath, storage]);

  useEffect(() => {
    if (focusTitle && openPath) window.setTimeout(() => titleRef.current?.select(), 80);
  }, [focusTitle, openPath]);

  // A pasta foi relida: se a nota aberta mudou em outro PC, mostra o texto novo (o que estava aqui vai para o Histórico).
  useEffect(() => {
    if (!openPath || loadedPath.current !== openPath) return;
    void saver.checkExternal(openPath).then(async (disk) => {
      if (disk === null || openPathRef.current !== openPath) return;
      const before = latestText.current;
      await history.flush();
      await saveVersion(storage, openPath, before).catch(() => null);
      if (openPathRef.current !== openPath || latestText.current !== before) return; // voltou a digitar: vale o que está na tela
      showText(openPath, disk);
      vault.updateIndex(openPath, disk);
      notify('Esta nota mudou em outro lugar e foi atualizada. A versão anterior está no Histórico.');
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault.entries]);

  const folders = useMemo(
    () =>
      vault.entries
        .filter((e) => e.kind === 'dir' && !isHidden(e.path) && !TREE_HIDDEN.includes(e.path.split('/')[0]))
        .map((e) => e.path)
        .sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [vault.entries],
  );
  const trash = useMemo(() => listTrash(vault.entries), [vault.entries]);
  const days = useMemo(() => diaryDays(vault.entries), [vault.entries]);
  const diaryDate = openPath ? diaryDateOf(openPath) : null;

  /** Abre a nota do diário de um dia (criando se for hoje ou se pedirem). */
  const openDay = (d: Date, create = false) =>
    run(async () => {
      const isToday = d.toDateString() === new Date().toDateString();
      const p = isToday || create ? await ensureDiary(storage, d) : diaryPath(d);
      if (isToday || create) await vault.refresh();
      onOpen(p);
    })();
  const isDir = (p: string) => vault.entries.some((e) => e.path === p && e.kind === 'dir');

  // Uma mudança de caminho por vez. Se a pessoa clicou em Excluir enquanto o título novo ainda
  // estava sendo aplicado, a segunda operação já usa o nome novo.
  const moves = useRef<{ from: string; to: string | null }[]>([]);
  const moveQueue = useRef<Promise<unknown>>(Promise.resolve());

  /** Operação que muda caminhos: grava antes; depois acerta favoritas e a nota aberta. */
  const relocate = (asked: string, op: (path: string) => Promise<string | null>, message?: string): Promise<string | null> => {
    const seen = moves.current.length;
    const job = moveQueue.current.then(async () => {
      let from: string | null = asked;
      for (const m of moves.current.slice(seen)) if (from !== null && isUnder(from, m.from)) from = m.to === null ? null : m.to + from.slice(m.from.length);
      if (from === null) return null;
      const src = from;
      try {
        await flush();
        await history.flush();
        history.pause(true);
        const to = await saver.relocate(src, () => op(src));
        history.moved(src, to);
        moves.current.push({ from: src, to });
        await vault.remapAfter(src, to);
        const open = openPathRef.current;
        if (to !== src && open && isUnder(open, src)) {
          const next = to === null ? null : to + open.slice(src.length);
          if (loadedPath.current === open) loadedPath.current = next;
          onMoved(next);
        }
        if (to !== null) setDialog((d) => ('path' in d && isUnder(d.path, src) ? { ...d, path: to + d.path.slice(src.length) } : d));
        await vault.refresh();
        if (message) notify(message);
        return to;
      } catch (e) {
        notify(errText(e));
        return null;
      } finally {
        history.pause(false);
      }
    });
    moveQueue.current = job;
    return job;
  };

  // Quem grava nesta nota por fora (ex.: salvar captura) avisa antes e depois.
  useEffect(() => {
    if (!openPath || content === null) return;
    const path = openPath;
    activeNote.current = {
      path,
      flush: async () => {
        await flush();
      },
      reload: async () => {
        const t = await storage.read(path);
        showText(path, t);
        vault.updateIndex(path, t);
      },
      insertImage: (png, alt) => editorApi.current?.insertImage(png, alt),
    };
    return () => {
      if (activeNote.current?.path === path) activeNote.current = null;
    };
  }, [openPath, content === null, flush, storage, showText, vault]); // eslint-disable-line react-hooks/exhaustive-deps

  const onEdit = useCallback(
    (text: string) => {
      latestText.current = text;
      saver.change(text);
      history.edited(text);
    },
    [saver, history],
  );

  /** Volta a nota para uma versão antiga. A de agora vira uma versão antes, então nada se perde. */
  const restoreVersion = async (v: Version, text: string) => {
    if (!openPath) return;
    try {
      await flush();
      await history.flush();
      await saveFileVersion(storage, openPath);
      await storage.write(openPath, text);
      showText(openPath, text);
      vault.updateIndex(openPath, text);
      setHistoryKey((k) => k + 1);
      notify(`Versão das ${formatTime(v.at)} restaurada. A anterior ficou guardada no histórico.`);
    } catch (e) {
      notify(errText(e));
    }
  };

  const toTrash = (path: string) =>
    void relocate(
      path,
      async (p) => {
        await moveToTrash(storage, p);
        return null;
      },
      `"${noteTitle(path)}" foi para a Lixeira`,
    );

  const moveTo = (path: string, dest: string) =>
    void relocate(path, (p) => moveItem(storage, p, dest), `Movido para ${dest ? dest.split('/').join(' / ') : 'a raiz'}`);

  const toggleFavorite = (path: string) => void vault.toggleFavorite(path).catch((e) => notify(errText(e)));

  const run = (fn: () => Promise<void>) => () => void fn().catch((e) => notify(errText(e)));

  const openMenu = (e: MouseEvent, path: string, kind: 'file' | 'dir') => {
    e.preventDefault();
    const items: MenuItem[] =
      kind === 'file'
        ? [
            { label: 'Abrir', onClick: () => onOpen(path) },
            {
              label: 'Renomear',
              onClick: () => {
                onOpen(path);
                window.setTimeout(() => titleRef.current?.select(), 80);
              },
            },
            { label: 'Mover para…', onClick: () => setDialog({ kind: 'move', path }) },
            {
              label: 'Histórico de versões',
              onClick: () => {
                onOpen(path);
                setHistoryOpen(true);
              },
            },
            {
              label: 'Duplicar',
              onClick: run(async () => {
                await flush();
                const p = await duplicateNote(storage, path);
                await vault.refresh();
                onOpen(p);
              }),
            },
            { label: vault.favorites.includes(path) ? 'Tirar das favoritas' : 'Fixar nas favoritas', onClick: () => toggleFavorite(path) },
            { label: 'Excluir (vai para a Lixeira)', danger: true, onClick: () => toTrash(path) },
          ]
        : [
            { label: 'Nova nota aqui', onClick: () => onNewNote(path) },
            { label: 'Nova pasta aqui', onClick: () => setDialog({ kind: 'new-folder', dir: path }) },
            { label: 'Renomear pasta', onClick: () => setDialog({ kind: 'rename-folder', path }) },
            { label: 'Mover para…', onClick: () => setDialog({ kind: 'move', path }) },
            { label: 'Excluir pasta (vai para a Lixeira)', danger: true, onClick: () => toTrash(path) },
          ];
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  // ----- Título da nota: manda no nome do arquivo -----
  const commitTitle = async () => {
    if (!openPath) return;
    const t = title.trim();
    if (!t || t === noteTitle(openPath)) {
      setTitle(noteTitle(openPath));
      return;
    }
    const oldTitle = noteTitle(openPath);
    const to = await relocate(openPath, (p) => retitleNote(storage, p, t));
    if (to && loadedPath.current === to) {
      // O arquivo já tem o "# Título" novo; o editor continua aberto e só troca esse trecho.
      if (to !== openPath) editorApi.current?.retitle(oldTitle, t);
      setTitle(noteTitle(to));
    } else if (!to && openPathRef.current === openPath) setTitle(oldTitle);
  };

  const convertToMd = async () => {
    if (!openPath) return;
    await flush();
    const text = await storage.read(openPath);
    const target = await freePath(storage, dirname(openPath), noteTitle(openPath), '.md');
    // Mantém o .txt original; a nota nova recebe o texto num bloco para não perder formatação.
    await storage.write(target, `# ${noteTitle(openPath)}\n\n\`\`\`\n${text}\n\`\`\`\n`);
    await vault.refresh();
    onOpen(target);
  };

  const isTxt = openPath?.toLowerCase().endsWith('.txt') ?? false;
  const isFav = openPath ? vault.favorites.includes(openPath) : false;

  return (
    <div className="notes-view">
      <section className="panel tree-panel" aria-label="Pastas">
        <div className="panel-head">
          <strong>Pastas</strong>
          <span className="spacer" />
          <button className="ghost small" onClick={() => setDialog({ kind: 'new-folder', dir })} title="Nova pasta dentro da pasta selecionada">
            + Pasta
          </button>
          <button className="ghost small" onClick={() => onNewNote(dir)} title="Nova nota na pasta selecionada">
            + Nota
          </button>
        </div>
        <div className="panel-sub">
          Pasta selecionada: <b>{dir || 'raiz'}</b>
        </div>
        <NoteTree
          root={vault.tree}
          favorites={vault.favorites}
          selected={openPath}
          selectedDir={dir}
          onOpen={onOpen}
          onSelectDir={setDir}
          onContext={openMenu}
          onDrop={moveTo}
        />
        <div className="tree-foot">
          <button className={`ghost${showTrash ? ' on' : ''}`} onClick={() => setShowTrash((v) => !v)}>
            🗑 Lixeira{trash.length ? ` (${trash.length})` : ''}
          </button>
          {canImport && (
            <button className="ghost" onClick={onImport}>
              Importar .txt antigos
            </button>
          )}
        </div>
      </section>

      {showTrash ? (
        <TrashPanel
          items={trash}
          onRestore={(it) =>
            run(async () => {
              const p = await restoreFromTrash(storage, it);
              await vault.refresh();
              notify(`Restaurado em ${p.split('/').join(' / ')}`);
            })()
          }
          onDelete={(it) => setDialog({ kind: 'delete-forever', item: it })}
          onEmpty={() => setDialog({ kind: 'empty-trash' })}
          onClose={() => setShowTrash(false)}
        />
      ) : (
        <article className="note-area">
          <header className="note-head">
            {openPath ? (
              <>
                <span className="crumbs">{dirname(openPath).split('/').filter(Boolean).join(' / ') || 'raiz'} /</span>
                <input
                  ref={titleRef}
                  className="title-input"
                  aria-label="Título da nota (também é o nome do arquivo)"
                  title="O título é também o nome do arquivo"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onBlur={() => void commitTitle()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      setTitle(noteTitle(openPath));
                      window.setTimeout(() => titleRef.current?.blur());
                    }
                  }}
                />
                <SaveBadge state={state} />
                <button
                  className={`ghost small${historyOpen ? ' on' : ''}`}
                  onClick={() => setHistoryOpen((v) => !v)}
                  aria-pressed={historyOpen}
                  title="Versões anteriores desta nota"
                >
                  <Icon.clock /> Histórico
                </button>
                {onCapture && (
                  <button className="ghost small" onClick={onCapture} title="Capturar a tela (Print Screen)">
                    Capturar
                  </button>
                )}
                <button className="ghost small" onClick={() => toggleFavorite(openPath)} aria-pressed={isFav} title="Fixar no topo da árvore">
                  {isFav ? '★ Favorita' : '☆ Fixar'}
                </button>
                <button className="ghost small" onClick={() => setDialog({ kind: 'move', path: openPath })}>
                  Mover
                </button>
                <button className="ghost small danger-text" onClick={() => toTrash(openPath)}>
                  Excluir
                </button>
              </>
            ) : (
              <strong className="note-title">Nenhuma nota aberta</strong>
            )}
          </header>

          {!openPath && (
            <div className="empty">
              <p>Escolha uma nota na árvore, abra o Diário de hoje ou crie uma nota nova.</p>
              <button className="primary" onClick={onOpenDiary}>
                Abrir o Diário de hoje
              </button>
            </div>
          )}
          {diaryDate && <DiaryNav date={diaryDate} days={days} onOpen={(d) => openDay(d)} onCreate={(d) => openDay(d, true)} />}
          {diaryDate && <DayStrip day={diaryDate} agenda={agenda} vault={vault} onOpenEvent={onOpenEvent} onOpenNote={onOpen} onCreateNote={onCreateEventNote} />}
          {loadError && <div className="error-box">Não foi possível abrir: {loadError}</div>}
          {openPath && content !== null && (
            <HistoryPanel
              open={historyOpen}
              storage={storage}
              notePath={openPath}
              currentText={currentText}
              refreshKey={historyKey}
              onRestore={(v, t) => void restoreVersion(v, t)}
              onClose={() => setHistoryOpen(false)}
              notify={notify}
            >
              {isTxt ? (
                <PlainEditor key={rev} initial={content} onChange={onEdit} onConvert={run(convertToMd)} />
              ) : (
                <MarkdownEditor key={rev} initial={content} onChange={onEdit} onReady={(api) => (editorApi.current = api)} onPickArtifact={() => setDialog({ kind: 'artifact' })} />
              )}
            </HistoryPanel>
          )}
        </article>
      )}

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {dialog.kind === 'artifact' && (
        <ArtifactPicker
          vault={vault}
          onClose={() => setDialog({ kind: 'none' })}
          onPick={(path, name) => {
            setDialog({ kind: 'none' });
            editorApi.current?.insertArtifact(path, name);
          }}
        />
      )}
      {dialog.kind === 'move' && (
        <FolderPicker
          folders={folders}
          exclude={isDir(dialog.path) ? dialog.path : undefined}
          onClose={() => setDialog({ kind: 'none' })}
          onPick={(dest) => {
            const path = dialog.path;
            setDialog({ kind: 'none' });
            moveTo(path, dest);
          }}
        />
      )}
      {dialog.kind === 'rename-folder' && (
        <PromptDialog
          title="Renomear pasta"
          label="Novo nome"
          initial={noteTitle(dialog.path)}
          confirmLabel="Renomear"
          onClose={() => setDialog({ kind: 'none' })}
          onConfirm={(name) => {
            const path = dialog.path;
            setDialog({ kind: 'none' });
            void relocate(path, (p) => renameFolder(storage, p, name)).then((to) => to && dir.startsWith(path) && setDir(to + dir.slice(path.length)));
          }}
        />
      )}
      {dialog.kind === 'new-folder' && (
        <PromptDialog
          title="Nova pasta"
          label={`Dentro de: ${dialog.dir ? dialog.dir.split('/').join(' / ') : 'raiz'}`}
          confirmLabel="Criar"
          onClose={() => setDialog({ kind: 'none' })}
          onConfirm={(name) => {
            const parent = dialog.dir;
            setDialog({ kind: 'none' });
            run(async () => {
              const p = await freePath(storage, parent, name, '');
              await storage.mkdir(p);
              await vault.refresh();
              setDir(p);
            })();
          }}
        />
      )}
      {dialog.kind === 'delete-forever' && (
        <ConfirmDialog
          title="Excluir de vez?"
          text={`"${noteTitle(dialog.item.originalPath)}" será apagado e não poderá ser recuperado.`}
          confirmLabel="Excluir de vez"
          danger
          onClose={() => setDialog({ kind: 'none' })}
          onConfirm={() => {
            const it = dialog.item;
            setDialog({ kind: 'none' });
            run(async () => {
              await deleteForever(storage, it);
              await vault.refresh();
            })();
          }}
        />
      )}
      {dialog.kind === 'empty-trash' && (
        <ConfirmDialog
          title="Esvaziar a Lixeira?"
          text={`${trash.length} item(ns) serão apagados e não poderão ser recuperados.`}
          confirmLabel="Esvaziar"
          danger
          onClose={() => setDialog({ kind: 'none' })}
          onConfirm={() => {
            const items = trash;
            setDialog({ kind: 'none' });
            run(async () => {
              for (const it of items) await deleteForever(storage, it);
              await vault.refresh();
              notify('Lixeira esvaziada');
            })();
          }}
        />
      )}
    </div>
  );
}

/** "Nota · estava em Clientes", ou o tipo e a tela de onde o item saiu. */
function trashKind(it: TrashItem): string {
  const p = it.originalPath;
  if (p.startsWith('.anodo/comandos/')) return 'Cartão de comando · estava em Artefatos';
  if (p.startsWith('.anodo/modelos/')) return 'Modelo · estava em Modelos';
  if (p.startsWith('.anodo/assinaturas/')) return 'Assinatura · estava em Assinaturas';
  if (p.startsWith(`${LIBRARY_DIR}/`)) return 'Arquivo · estava em Artefatos';
  const kind = it.kind === 'dir' ? 'Pasta' : /\.(png|jpe?g|webp|gif|bmp)$/i.test(p) ? 'Imagem' : 'Nota';
  return `${kind} · estava em ${dirname(p).split('/').join(' / ') || 'raiz'}`;
}

function TrashPanel(props: {
  items: TrashItem[];
  onRestore: (it: TrashItem) => void;
  onDelete: (it: TrashItem) => void;
  onEmpty: () => void;
  onClose: () => void;
}) {
  return (
    <article className="note-area">
      <header className="note-head">
        <strong className="note-title">Lixeira</strong>
        <span className="muted small">Os itens ficam aqui por 30 dias e depois são apagados sozinhos.</span>
        <span className="spacer" />
        <button className="ghost small" onClick={props.onClose}>
          Fechar
        </button>
        <button className="danger small" disabled={!props.items.length} onClick={props.onEmpty}>
          Esvaziar
        </button>
      </header>
      <div className="trash-list">
        {!props.items.length && <p className="muted">A Lixeira está vazia.</p>}
        {props.items.map((it) => (
          <div key={it.bucket} className="trash-row">
            <div className="trash-info">
              <strong>{noteTitle(it.originalPath)}</strong>
              <span className="muted small">
                {trashKind(it)} · excluído em{' '}
                {formatDate(it.deletedAt)} às {formatTime(it.deletedAt)}
              </span>
            </div>
            <button className="primary small" onClick={() => props.onRestore(it)}>
              Restaurar
            </button>
            <button className="ghost small danger-text" onClick={() => props.onDelete(it)}>
              Excluir de vez
            </button>
          </div>
        ))}
      </div>
    </article>
  );
}

function SaveBadge({ state }: { state: ReturnType<typeof useAutosave>['state'] }) {
  if (state.kind === 'pending') return <span className="save-badge">Salvando…</span>;
  if (state.kind === 'saved') return <span className="save-badge ok">Salvo às {formatTime(state.at)}</span>;
  if (state.kind === 'error') return <span className="save-badge err">Erro ao salvar: {state.message}</span>;
  return <span className="save-badge">Tudo salvo</span>;
}
