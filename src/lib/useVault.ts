import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Entry, Storage } from './storage';
import { SearchIndex } from './search';
import { ensureStarters } from './starter';
import { FAVORITES_PATH, parseFavorites, purgeTrash, remapFavorites } from './noteOps';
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
import { APP_DIR, buildTree, isHidden, isNote, noteTitle } from './vault';

const THEME_PATH = `${APP_DIR}/tema.json`;
const TEMPLATES_DIR = `${APP_DIR}/modelos/`;
const SIGNATURES_DIR = `${APP_DIR}/assinaturas/`;

/** Estado da pasta de notas aberta: árvore, busca, tema, modelos e assinaturas. */
export function useVault(storage: Storage) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [theme, setThemeState] = useState<Theme>(() => parseTheme(null));
  const [templates, setTemplates] = useState<Template[]>([]);
  const [signatures, setSignatures] = useState<Signature[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const index = useRef(new SearchIndex());
  const [indexVersion, setIndexVersion] = useState(0);
  const indexedAt = useRef(new Map<string, string>());
  const startersChecked = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [favorites, setFavorites] = useState<string[]>([]);

  const refresh = useCallback(async () => {
    try {
      const list = await storage.list();
      setEntries(list);

      // Exemplos: cria na primeira vez e atualiza os de versões antigas (uma vez por sessão).
      if (!startersChecked.current) {
        startersChecked.current = true;
        const firstTime = !list.some((e) => e.path === APP_DIR);
        const replaced = await ensureStarters(storage, firstTime);
        if (replaced) setNotice(`${replaced} exemplo(s) antigo(s) trocado(s) pelos novos. Os antigos estão na Lixeira.`);
        const purged = await purgeTrash(storage, list);
        if (firstTime || replaced || purged) return refresh();
      }

      const files = list.filter((e) => e.kind === 'file');
      const read = (p: string) => storage.read(p).catch(() => '');

      setFavorites(parseFavorites(files.some((e) => e.path === FAVORITES_PATH) ? await read(FAVORITES_PATH) : null));

      const themeEntry = files.find((e) => e.path === THEME_PATH);
      setThemeState(parseTheme(themeEntry ? await read(THEME_PATH) : null));

      const tpl = files.filter((e) => e.path.startsWith(TEMPLATES_DIR) && e.path.endsWith('.md'));
      setTemplates(sortTemplates(await Promise.all(tpl.map(async (e) => parseTemplate(e.path, await read(e.path))))));

      const sig = files.filter((e) => e.path.startsWith(SIGNATURES_DIR) && e.path.endsWith('.md'));
      setSignatures(await Promise.all(sig.map(async (e) => parseSignature(e.path, await read(e.path)))));

      // Índice de busca: só lê de novo o que mudou desde a última vez.
      const notes = files.filter((e) => isNote(e.path) && !isHidden(e.path));
      const seen = new Set<string>();
      for (const e of notes) {
        seen.add(e.path);
        const key = `${e.path}@${e.modified}`;
        if (indexedAt.current.get(e.path) === key) continue;
        index.current.set({ path: e.path, title: noteTitle(e.path), text: await read(e.path) });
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
  }, []);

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
      setFavorites(list);
      await storage.write(FAVORITES_PATH, JSON.stringify(list, null, 2));
    },
    [storage],
  );

  /** Depois de renomear, mover ou excluir: mantém favoritas apontando para o lugar certo. */
  const remapAfter = useCallback(
    async (from: string, to: string | null) => {
      const next = remapFavorites(favorites, from, to);
      if (JSON.stringify(next) !== JSON.stringify(favorites)) await saveFavorites(next);
    },
    [favorites, saveFavorites],
  );

  return {
    storage,
    favorites,
    saveFavorites,
    remapAfter,
    notice,
    clearNotice: () => setNotice(null),
    entries,
    tree,
    theme,
    templates,
    signatures,
    loading,
    error,
    refresh,
    search: (q: string) => index.current.search(q),
    indexSize: index.current.size,
    indexVersion,
    updateIndex,
    saveTheme,
    saveTemplate,
    saveSignature,
  };
}

export type Vault = ReturnType<typeof useVault>;
export { TEMPLATES_DIR, SIGNATURES_DIR };
