import { useEffect, useMemo, useRef, useState } from 'react';
import { cardText, newCard, type Card } from '../lib/cards';
import { addLibraryFiles, addLibraryPick } from '../lib/desktop';
import { LIBRARY_EXT, fileExt, fileKind, searchTerms, snippetAround, type FileKind, type SegmentHit } from '../lib/library';
import { fold } from '../lib/search';
import { fileLabel, type Vault } from '../lib/useVault';
import { CardDetail, CardEditor } from './CardPanel';
import { FileDetail } from './FilePanel';

/** O que abrir ao entrar na tela: um item (vindo da busca ou de uma nota) ou um cartão novo com o comando da nota. */
export interface ArtifactTarget {
  path?: string;
  page?: number;
  query?: string;
  draft?: string;
}

interface Props {
  vault: Vault;
  desktop: boolean;
  target: ArtifactTarget | null;
  onTargetDone: () => void;
  onOpenNote: (path: string) => void;
  notify: (msg: string, ms?: number) => void;
}

type Kind = 'todos' | 'cartoes' | 'arquivos';

interface Item {
  path: string;
  title: string;
  kind: 'cartao' | 'arquivo';
  type: string;
  equipment: string;
  tags: string[];
  hit: SegmentHit | null;
}

const TYPE: Record<FileKind, string> = { pdf: 'PDF', image: 'Imagem', sheet: 'Planilha', doc: 'Documento', text: 'Texto', other: 'Arquivo' };
const errText = (e: unknown) => String(e instanceof Error ? e.message : e);
const uniq = (list: string[]) => {
  const seen = new Map<string, string>();
  for (const x of list) if (x && !seen.has(fold(x))) seen.set(fold(x), x);
  return [...seen.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
};
const same = (a: string, b: string) => fold(a) === fold(b);

export function ArtifactsView({ vault, desktop, target, onTargetDone, onOpenNote, notify }: Props) {
  const { cards, library } = vault;
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('todos');
  const [equipment, setEquipment] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<{ path: string; page: number } | null>(null);
  const [editing, setEditing] = useState<Card | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // arquivo recém-adicionado
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const detail = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!target) return;
    if (target.draft !== undefined) setEditing(newCard(target.draft));
    if (target.path) {
      setEditing(null);
      setKind('todos');
      setEquipment(null);
      setTags([]);
      setQuery(target.query ?? '');
      setSelected(target.path);
      if (target.page) setPage({ path: target.path, page: target.page });
    }
    onTargetDone();
  }, [target, onTargetDone]);

  const equipments = useMemo(() => uniq([...cards.map((c) => c.equipment), ...library.files.map((f) => f.equipment)]), [cards, library.files]);
  const allTags = useMemo(() => uniq([...cards.flatMap((c) => c.tags), ...library.files.flatMap((f) => f.tags)]), [cards, library.files]);

  const terms = useMemo(() => searchTerms(query), [query]);
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    if (kind !== 'arquivos') {
      for (const c of cards) {
        const text = cardText(c);
        const folded = fold(text);
        const title = fold(c.name);
        if (!terms.every((t) => title.includes(t) || folded.includes(t))) continue;
        const inText = terms.find((t) => !title.includes(t));
        out.push({ path: c.path, title: c.name, kind: 'cartao', type: 'Comando', equipment: c.equipment, tags: c.tags, hit: inText ? { label: '', snippet: snippetAround(text, folded, inText) } : null });
      }
    }
    if (kind !== 'cartoes') {
      for (const f of library.files) {
        const m = library.content.match(f.path, terms, fileLabel(f));
        if (!m) continue;
        out.push({ path: f.path, title: f.title, kind: 'arquivo', type: TYPE[fileKind(f.path)], equipment: f.equipment, tags: f.tags, hit: terms.length ? m.hit : null });
      }
    }
    return out.filter((i) => (!equipment || same(i.equipment, equipment)) && tags.every((t) => i.tags.some((x) => same(x, t))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cards, library.files, library.version, terms, kind, equipment, tags]);

  // O item aberto continua aberto mesmo se o filtro mudar.
  const card = cards.find((c) => c.path === selected) ?? null;
  const file = library.files.find((f) => f.path === selected) ?? null;
  const usedIn = useMemo(
    () => (selected ? vault.usedIn(selected) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, vault.indexVersion],
  );

  const choose = (i: Item) => {
    setSelected(i.path);
    setPage(i.hit?.page ? { path: i.path, page: i.hit.page } : null);
    detail.current?.scrollTo({ top: 0 });
  };

  const discard = async (path: string, name: string) => {
    try {
      await vault.discard(path);
      setSelected(null);
      notify(`"${name}" foi para a Lixeira`);
    } catch (e) {
      notify(`Não foi possível excluir: ${errText(e)}`);
    }
  };

  const added = async (work: () => Promise<string[]>) => {
    setBusy(true);
    try {
      const paths = await work();
      if (!paths.length) return;
      await vault.refresh();
      setQuery('');
      setKind('todos');
      setEquipment(null);
      setTags([]);
      setSelected(paths[0]);
      setFresh(paths[0]);
      notify(paths.length === 1 ? 'Arquivo copiado para a pasta Artefatos' : `${paths.length} arquivos copiados para a pasta Artefatos`);
    } catch (e) {
      notify(`Não foi possível adicionar: ${errText(e)}`, 6000);
      await vault.refresh(); // parte dos arquivos pode ter entrado
    } finally {
      setBusy(false);
    }
  };

  const onDrop = (e: React.DragEvent) => {
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    e.preventDefault();
    setDragging(false);
    const ok = files.filter((f) => LIBRARY_EXT.includes(fileExt(f.name)));
    if (ok.length < files.length) notify(`${files.length - ok.length} item(ns) de um tipo que a biblioteca não aceita ficaram de fora`, 6000);
    if (ok.length) void added(() => addLibraryFiles(vault.storage, ok));
  };

  if (editing) {
    return (
      <CardEditor
        key={editing.path}
        card={editing}
        equipments={equipments}
        tags={allTags}
        notify={notify}
        onCancel={() => setEditing(null)}
        onSave={async (c) => {
          const saved = await vault.saveCard(c);
          await vault.refresh();
          setSelected(saved.path);
          setEditing(null);
          notify('Cartão salvo');
        }}
      />
    );
  }

  const nothingYet = !cards.length && !library.files.length;

  return (
    <div
      className={`page${dragging ? ' art-dragging' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={onDrop}
    >
      <header className="page-head">
        <h1>Artefatos</h1>
        <label className="inline-search art-search">
          <span className="sr-only">Buscar nos artefatos</span>
          <input type="search" placeholder="Buscar em cartões e dentro dos arquivos" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {library.reading > 0 && <span className="muted small">Lendo {library.reading} arquivo(s) para a busca…</span>}
        <span className="spacer" />
        <button disabled={busy} onClick={() => void added(() => addLibraryPick(vault.storage, desktop))}>
          {busy ? 'Copiando…' : 'Adicionar arquivo'}
        </button>
        <button className="primary" onClick={() => setEditing(newCard())}>
          Novo cartão
        </button>
      </header>

      <div className="art-body">
        <aside className="art-filters" aria-label="Filtros">
          <div className="segmented art-kinds">
            {(
              [
                ['todos', 'Todos'],
                ['cartoes', 'Comandos'],
                ['arquivos', 'Arquivos'],
              ] as const
            ).map(([k, label]) => (
              <button key={k} className={kind === k ? 'on' : ''} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {label}
              </button>
            ))}
          </div>
          {equipments.length > 0 && (
            <>
              <h2 className="col-title">Equipamento</h2>
              <div className="art-chips">
                {equipments.map((e) => (
                  <button key={e} className={`art-chip${equipment === e ? ' on' : ''}`} aria-pressed={equipment === e} onClick={() => setEquipment(equipment === e ? null : e)}>
                    {e}
                  </button>
                ))}
              </div>
            </>
          )}
          {allTags.length > 0 && (
            <>
              <h2 className="col-title">Etiquetas</h2>
              <div className="art-chips">
                {allTags.map((t) => (
                  <button key={t} className={`art-chip${tags.includes(t) ? ' on' : ''}`} aria-pressed={tags.includes(t)} onClick={() => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}>
                    {t}
                  </button>
                ))}
              </div>
            </>
          )}
          {(equipment || tags.length > 0) && (
            <button
              className="ghost small"
              onClick={() => {
                setEquipment(null);
                setTags([]);
              }}
            >
              Limpar filtros
            </button>
          )}
        </aside>

        <section className="art-list" aria-label="Lista de artefatos">
          {items.map((i) => (
            <button key={i.path} className={`card-btn${selected === i.path ? ' selected' : ''}`} onClick={() => choose(i)}>
              <strong>{i.title}</strong>
              <span className="muted small">{[i.type, i.equipment, ...i.tags].filter(Boolean).join(' · ')}</span>
              {i.hit && (
                <span className="small art-hit">
                  {i.hit.label && <b>{i.hit.label}: </b>}
                  {i.hit.snippet}
                </span>
              )}
            </button>
          ))}
          {!items.length && <p className="muted">{nothingYet ? 'Nenhum artefato ainda.' : 'Nada encontrado com esta busca e estes filtros.'}</p>}
        </section>

        <section className="art-detail" ref={detail} aria-label="Artefato aberto">
          {card && (
            <CardDetail
              key={card.path}
              vault={vault}
              card={card}
              notify={notify}
              onEdit={() => setEditing(card)}
              onDuplicate={() => setEditing({ ...card, path: '', name: `${card.name} (cópia)`, uses: 0 })}
              onDelete={() => void discard(card.path, card.name)}
            />
          )}
          {file && (
            <FileDetail
              key={file.path}
              vault={vault}
              file={file}
              page={page?.path === file.path ? page.page : 1}
              terms={terms}
              equipments={equipments}
              startEditing={fresh === file.path}
              onDelete={() => void discard(file.path, file.title)}
              notify={notify}
            />
          )}
          {(card || file) && (
            <div className="box">
              <strong>Usado em</strong>
              {usedIn.length ? (
                <div className="art-chips">
                  {usedIn.map((n) => (
                    <button key={n.path} className="art-chip" title={n.path} onClick={() => onOpenNote(n.path)}>
                      {n.title}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="muted small">Nenhuma nota aponta para este item. Na nota, use o botão Artefato.</span>
              )}
            </div>
          )}
          {!card && !file && (
            <div className="empty">
              {selected ? <p>Este item não está mais aqui. Ele pode estar na Lixeira.</p> : <p>Escolha um cartão ou arquivo na lista. Para adicionar arquivos, você também pode arrastá-los para esta tela.</p>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
