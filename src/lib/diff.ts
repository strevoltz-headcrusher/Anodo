// Comparação linha a linha entre duas versões de uma nota.

export interface DiffLine {
  kind: 'same' | 'add' | 'del';
  text: string;
}

/** Acima disso (linhas × linhas do trecho que mudou) não compara em detalhe: mostra como trocado. */
const MAX_CELLS = 4_000_000;

const lines = (s: string) => (s === '' ? [] : s.replace(/\r\n/g, '\n').split('\n'));

/** O que mudou de `before` para `after`: linhas iguais, apagadas (del) e acrescentadas (add). */
export function diffLines(before: string, after: string): DiffLine[] {
  const a = lines(before);
  const b = lines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const out: DiffLine[] = a.slice(0, start).map((text) => ({ kind: 'same', text }));
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const n = midA.length;
  const m = midB.length;

  if (n * m > MAX_CELLS) {
    for (const text of midA) out.push({ kind: 'del', text });
    for (const text of midB) out.push({ kind: 'add', text });
  } else {
    // Maior subsequência comum, calculada de trás para frente para andar do início.
    const w = m + 1;
    const L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        L[i * w + j] = midA[i] === midB[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (midA[i] === midB[j]) {
        out.push({ kind: 'same', text: midA[i] });
        i++;
        j++;
      } else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) out.push({ kind: 'del', text: midA[i++] });
      else out.push({ kind: 'add', text: midB[j++] });
    }
    while (i < n) out.push({ kind: 'del', text: midA[i++] });
    while (j < m) out.push({ kind: 'add', text: midB[j++] });
  }

  for (const text of a.slice(endA)) out.push({ kind: 'same', text });
  return out;
}

export function diffStats(before: string, after: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const d of diffLines(before, after)) {
    if (d.kind === 'add') added++;
    else if (d.kind === 'del') removed++;
  }
  return { added, removed };
}
