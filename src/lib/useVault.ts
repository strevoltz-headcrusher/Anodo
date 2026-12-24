import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { basename, type Entry, type Storage } from './storage';
import { SearchIndex, fold } from './search';
import { CARDS_DIR, cardText, parseCard, serializeCard, sortCards, type Card } from './cards';
import { useLibrary } from './useLibrary';
import { LIBRARY_DIR, linkedArtifacts, metaPath, searchTerms, snippetAround, type LibraryFile } from './library';
import { afterExternalWrite, beforeExternalWrite } from './bus';
import { eidsIn } from './calendar';
import { collectTasks } from './dueTasks';
import { noteHref, remapNoteLinks } from './eventNotes';
import { ensureStarters } from './starter';
import { FAVORITES_PATH, moveToTrash, parseFavorites, purgeTrash, remapFavorites } from './noteOps';
import {
  parseSignature,
  parseTemplate,
  serializeSignature,
  serializeTemplate,
  sortTemplates,
  type Signature,
  type Template,
} from './templates';
import { parseTheme, type Theme } from './theme';
import { APP_DIR, buildTree, freePath, isHidden, isNote, noteTitle } from './vault';

const THEME_PATH = `${APP_DIR}/tema.json`;
const TEMPLATES_DIR = `${APP_DIR}/modelos/`;
const SIGNATURES_DIR = `${APP_DIR}/assinaturas/`;

export interface SearchHit {
  kind: 'nota' | 'cartao' | 'arquivo';
  path: string;
  title: string;
  snippet: string;
  score: number;
  /** Texto no lugar do caminho (cartões e arquivos). */
  where?: string;
  /** Página do PDF onde as palavras aparecem. */
  page?: number;
}

/** O que conta na busca de um arquivo além do que está dentro dele. */
export const fileLabel = (f: LibraryFile) => [f.title, basename(f.path), f.equipment, f.tags.join(' '), f.description].join('\n');

/** Estado da pasta de notas aberta: árvore, busca, tema, modelos e assinaturas. */
export function useVault(storage: Storage) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [theme, setThemeState] = useState<Theme>(() => parseTheme(null));
  const [templates, setTemplates] = useState<Template[]>([]);
  const [signatures, setSignatures] = useState<Signature[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const cardCache = useRef(new Map<string, { modified: number; card: Card }>());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const index = useRef(new SearchIndex());
  const [indexVersion, setIndexVersion] = useState(0);
  const indexedAt = useRef(new Map<string, string>());
  const startersChecked = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);
  const favoritesRef = useRef<string[]>([]);
  const templatesRef = useRef(templates);
  templatesRef.current = templates;
  const signaturesRef = useRef(signatures);
  signaturesRef.current = signatures;

  const load = useCallback(async (): Promise<void> => {
    try {
      const list = await storage.list();
      setEntries(list);

      // Exemplos: cria na primeira vez e atualiza os de versões antigas (uma vez por sessão).
      if (!startersChecked.current) {
        startersChecked.current = true;
        const firstTime = !list.some((e) => e.path === APP_DIR);
        const { replaced, created } = await ensureStarters(storage, firstTime);
        if (replaced) setNotice(`${replaced} exemplo(s) antigo(s) trocado(s) pelos novos. Os antigos estão na Lixeira.`);
        const purged = await purgeTrash(storage, list);
        if (firstTime || replaced || created || purged) return load();
      }

      const files = list.filter((e) => e.kind === 'file');
      // null = não deu para ler agora (Drive ocupado): fica valendo o que já estava na tela.
      const read = (p: string) => storage.read(p).catch(() => null);

      const favText = files.some((e) => e.path === FAVORITES_PATH) ? await read(FAVORITES_PATH) : '';
      if (favText !== null) {
        favoritesRef.current = parseFavorites(favText);
        setFavorites(favoritesRef.current);
      }

      const themeEntry = files.find((e) => e.path === THEME_PATH);
      const themeText = themeEntry ? await read(THEME_PATH) : '';
      if (themeText !== null) {
        // Mesmo tema: mantém o objeto, para não desfazer o que está sendo editado na Aparência.
        const next = parseTheme(themeText);
        setThemeState((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
      }

      const tpl = files.filter((e) => e.path.startsWith(TEMPLATES_DIR) && e.path.endsWith('.md'));
      const readTpl = await Promise.all(
        tpl.map(async (e) => {
          const text = await read(e.path);
          return text === null ? templatesRef.current.find((t) => t.path === e.path) : parseTemplate(e.path, text);
        }),
      );
      setTemplates(sortTemplates(readTpl.filter((t) => t !== undefined)));

      const sig = files.filter((e) => e.path.startsWith(SIGNATURES_DIR) && e.path.endsWith('.md'));
      const readSig = await Promise.all(
        sig.map(async (e) => {
          const text = await read(e.path);
          return text === null ? signaturesRef.current.find((s) => s.path === e.path) : parseSignature(e.path, text);
        }),
      );
      setSignatures(readSig.filter((s) => s !== undefined));

      // Cartões de comando: só lê de novo o que mudou.
      const cardFiles = files.filter((e) => e.path.startsWith(CARDS_DIR) && e.path.endsWith('.md'));
      const cache = cardCache.current;
      await Promise.all(
        cardFiles.map(async (e) => {
          if (cache.get(e.path)?.modified === e.modified) return;
          const text = await read(e.path);
          if (text !== null) cache.set(e.path, { modified: e.modified, card: parseCard(e.path, text) });
        }),
      );
      const here = new Set(cardFiles.map((e) => e.path));
      for (const p of [...cache.keys()]) if (!here.has(p)) cache.delete(p);
      setCards(sortCards([...cache.values()].map((c) => c.card)));

      // Índice de busca: só lê de novo o que mudou desde a última vez.
      const notes = files.filter((e) => isNote(e.path) && !isHidden(e.path) && !e.path.startsWith(LIBRARY_DIR + '/'));
      const seen = new Set<string>();
      for (const e of notes) {
        seen.add(e.path);
        const key = `${e.path}@${e.modified}`;
        if (indexedAt.current.get(e.path) === key) continue;
        const text = await read(e.path);
        if (text === null) continue; // tenta de novo na próxima
        index.current.set({ path: e.path, title: noteTitle(e.path), text });
        indexedAt.current.set(e.path, key);
      }
      for (const p of [...indexedAt.current.keys()]) {
        if (!seen.has(p)) {
          index.current.delete(p);
          indexedAt.current.delete(p);
        }
      }
      setIndexVersion((v) => v + 1);
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [storage]);

  // Uma leitura por vez: duas ao mesmo tempo podiam terminar fora de ordem e mostrar a pasta como estava antes.
  const running = useRef<Promise<void> | null>(null);
  const queued = useRef<Promise<void> | null>(null);
  const refresh = useCallback((): Promise<void> => {
    const start = () => {
      queued.current = null;
      const p = load().finally(() => {
        if (running.current === p) running.current = null;
      });
      running.current = p;
      return p;
    };
    if (!running.current) return start();
    queued.current ??= running.current.then(start);
    return queued.current;
  }, [load]);

  useEffect(() => {
    void refresh();
    // A pasta pode mudar por fora (Google Drive sincronizando de outro PC).
    const t = window.setInterval(() => void refresh(), 30_000);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  const tree = useMemo(() => buildTree(entries), [entries]);

  /** Mantém o índice em dia enquanto a pessoa digita, sem reler a pasta. */
  const updateIndex = useCallback((path: string, text: string) => {
    index.current.set({ path, title: noteTitle(path), text });
    setIndexVersion((v) => v + 1);
  }, []);

  /** Muda o texto de uma nota por fora do editor. Se ela estiver aberta, o editor acompanha. */
  const rewriteNote = useCallback(
    async (path: string, fn: (t: string) => string) => {
      await beforeExternalWrite(path);
      const before = await storage.read(path);
      const after = fn(before);
      if (after === before) return;
      await storage.write(path, after);
      updateIndex(path, after);
      await afterExternalWrite(path);
    },
    [storage, updateIndex],
  );

  /** Notas ligadas a cada evento do Google Agenda (pelo código do evento). */
  const eventNotes = useMemo(() => {
    const out = new Map<string, { path: string; title: string }[]>();
    for (const d of index.current.all()) {
      if (!d.text.includes('eid=')) continue;
      for (const id of eidsIn(d.text)) out.set(id, [...(out.get(id) ?? []), { path: d.path, title: d.title }]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [indexVersion]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dueTasks = useMemo(() => collectTasks(index.current.all()), [indexVersion]);

  const saveTheme = useCallback(
    async (t: Theme) => {
      setThemeState(t);
      await storage.write(THEME_PATH, JSON.stringify(t, null, 2));
    },
    [storage],
  );

  const saveTemplate = useCallback(
    async (t: Template) => {
      await storage.write(t.path, serializeTemplate(t));
      setTemplates((list) => sortTemplates([...list.filter((x) => x.path !== t.path), t]));
    },
    [storage],
  );

  /** Grava o cartão. O arquivo não muda de nome depois de criado, para os links das notas continuarem valendo. */
  const saveCard = useCallback(
    async (c: Card): Promise<Card> => {
      const saved = c.path ? c : { ...c, path: await freePath(storage, CARDS_DIR.slice(0, -1), c.name) };
      await storage.write(saved.path, serializeCard(saved));
      cardCache.current.set(saved.path, { modified: -1, card: saved });
      setCards((list) => sortCards([...list.filter((x) => x.path !== saved.path), saved]));
      return saved;
    },
    [storage],
  );

  /** Manda para a Lixeira um modelo, uma assinatura, um cartão ou um arquivo da biblioteca. */
  const discard = useCallback(
    async (path: string) => {
      await moveToTrash(storage, path, new Date(), path.startsWith(LIBRARY_DIR + '/') ? [metaPath(path)] : []);
      await refresh();
    },
    [storage, refresh],
  );

  const library = useLibrary(storage, entries);

  const search = useCallback(
    (q: string): SearchHit[] => {
      const terms = searchTerms(q);
      if (!terms.length) return [];
      const out: SearchHit[] = index.current.search(q).map((h) => ({ ...h, kind: 'nota' }));
      for (const c of cards) {
        const text = cardText(c);
        const title = fold(c.name);
        const folded = fold(text);
        if (!terms.every((t) => title.includes(t) || folded.includes(t))) continue;
        const inText = terms.find((t) => folded.includes(t));
        const score = terms.reduce((n, t) => n + (title.includes(t) ? 10 : 0) + (folded.includes(t) ? 1 : 0), 0);
        out.push({ kind: 'cartao', path: c.path, title: c.name, where: `Cartão${c.equipment ? ` · ${c.equipment}` : ''}`, snippet: inText ? snippetAround(text, folded, inText) : '', score });
      }
      for (const f of library.files) {
        const m = library.content.match(f.path, terms, fileLabel(f));
        if (!m) continue;
        out.push({
          kind: 'arquivo',
          path: f.path,
          title: f.title,
          where: `Arquivo${m.hit?.label ? ` · ${m.hit.label}` : ''}`,
          snippet: m.hit?.snippet ?? f.description,
          page: m.hit?.page,
          score: m.inLabel * 10 + (m.hit ? 1 : 0),
        });
      }
      return out.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'pt-BR')).slice(0, 60);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [cards, library.files, library.version, indexVersion],
  );

  /** "Usado em": notas com link para um cartão ou arquivo. */
  const usedIn = useCallback((path: string) => index.current.filter((t) => linkedArtifacts(t).has(path)), []);

  const saveSignature = useCallback(
    async (s: Signature) => {
      let list = [...signatures.filter((x) => x.path !== s.path), s];
      // Só uma assinatura pode ser a padrão.
      if (s.isDefault) {
        for (const other of list.filter((x) => x.path !== s.path && x.isDefault)) {
          const fixed = { ...other, isDefault: false };
          await storage.write(fixed.path, serializeSignature(fixed));
          list = list.map((x) => (x.path === fixed.path ? fixed : x));
        }
      }
      await storage.write(s.path, serializeSignature(s));
      setSignatures(list);
    },
    [storage, signatures],
  );

  const saveFavorites = useCallback(
    async (list: string[]) => {
      favoritesRef.current = list;
      setFavorites(list);
      await storage.write(FAVORITES_PATH, JSON.stringify(list, null, 2));
    },
    [storage],
  );

  /** Depois de renomear, mover ou excluir: mantém favoritas apontando para o lugar certo. */
  const remapAfter = useCallback(
    async (from: string, to: string | null) => {
      const cur = favoritesRef.current;
      const next = remapFavorites(cur, from, to);
      if (JSON.stringify(next) !== JSON.stringify(cur)) await saveFavorites(next);
      if (to === null || to === from) return;
      // Links de outras notas para esta (ex.: o do diário para a nota da visita).
      const href = noteHref(from);
      for (const { path } of index.current.filter((t) => t.includes(`](${href}`))) {
        const now = path === from || path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
        await rewriteNote(now, (t) => remapNoteLinks(t, from, to)).catch(() => undefined);
      }
    },
    [saveFavorites, rewriteNote],
  );

  const toggleFavorite = useCallback(
    (path: string) => {
      const cur = favoritesRef.current;
      return saveFavorites(cur.includes(path) ? cur.filter((p) => p !== path) : [...cur, path]);
    },
    [saveFavorites],
  );

  return {
    storage,
    favorites,
    toggleFavorite,
    remapAfter,
    notice,
    clearNotice: () => setNotice(null),
    entries,
    tree,
    theme,
    templates,
    signatures,
    cards,
    saveCard,
    library,
    discard,
    usedIn,
    loading,
    error,
    refresh,
    search,
    indexSize: index.current.size,
    indexVersion,
    updateIndex,
    rewriteNote,
    eventNotes,
    dueTasks,
    saveTheme,
    saveTemplate,
    saveSignature,
  };
}

export type Vault = ReturnType<typeof useVault>;
export { TEMPLATES_DIR, SIGNATURES_DIR };
