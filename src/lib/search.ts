// Busca em tudo: título e conteúdo, sem diferenciar maiúsculas nem acentos.
// Na fase 1 o índice fica em memória (algumas milhares de notas cabem com folga).

export interface Doc {
  path: string;
  title: string;
  text: string;
}

export interface Hit {
  path: string;
  title: string;
  snippet: string;
  score: number;
}

export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export class SearchIndex {
  private docs = new Map<string, Doc & { foldedTitle: string; foldedText: string }>();

  set(doc: Doc) {
    this.docs.set(doc.path, { ...doc, foldedTitle: fold(doc.title), foldedText: fold(doc.text) });
  }

  delete(path: string) {
    this.docs.delete(path);
  }

  /** Notas cujo texto atende a uma condição (ex.: aponta para um artefato). */
  filter(test: (text: string) => boolean): { path: string; title: string }[] {
    return [...this.docs.values()].filter((d) => test(d.text)).map(({ path, title }) => ({ path, title }));
  }

  all(): Iterable<Doc> {
    return this.docs.values();
  }

  get size() {
    return this.docs.size;
  }

  /** Todas as palavras precisam aparecer (no título ou no texto). Título pesa mais. */
  search(query: string, limit = 50): Hit[] {
    const terms = fold(query).split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    const hits: Hit[] = [];
    for (const d of this.docs.values()) {
      let score = 0;
      let ok = true;
      for (const t of terms) {
        const inTitle = d.foldedTitle.includes(t);
        const inText = d.foldedText.includes(t);
        if (!inTitle && !inText) {
          ok = false;
          break;
        }
        score += (inTitle ? 10 : 0) + (inText ? 1 : 0);
      }
      if (ok) hits.push({ path: d.path, title: d.title, snippet: snippet(d.text, d.foldedText, terms[0]), score });
    }
    return hits.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'pt-BR')).slice(0, limit);
  }
}

/** Trecho em volta da primeira ocorrência. O texto "dobrado" tem o mesmo tamanho que o original na maioria dos casos. */
function snippet(text: string, folded: string, term: string): string {
  const i = folded.indexOf(term);
  if (i < 0) return text.slice(0, 120).replace(/\s+/g, ' ').trim();
  const start = Math.max(0, i - 50);
  const end = Math.min(text.length, i + term.length + 70);
  return (start > 0 ? '…' : '') + text.slice(start, end).replace(/\s+/g, ' ').trim() + (end < text.length ? '…' : '');
}
