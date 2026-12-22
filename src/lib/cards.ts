import { templateFields, type Field } from './keywords';
import { parseFrontmatter, stringifyFrontmatter } from './templates';
import { APP_DIR } from './vault';

// Cartões de comando: um arquivo .md por cartão em .anodo/comandos.
//
//   ---
//   nome: Sinal óptico da ONT
//   equipamento: Nokia ISAM
//   etiquetas: ONT, sinal
//   usos: 3
//   ---
//   Descrição livre (opcional).
//
//   ## Ver a potência
//
//   ```
//   show equipment ont optics {{!porta_pon ? ex: 1/1/3/7}}/{{!ont ? ex: 12}}
//   ```
//
// Cada bloco de código é um passo; o "## título" antes dele é opcional.
// Os campos usam as mesmas keywords dos Modelos e valem para o cartão inteiro.

export const CARDS_DIR = `${APP_DIR}/comandos/`;

export interface Step {
  title: string;
  command: string;
}

export interface Card {
  /** Vazio enquanto o cartão ainda não foi salvo. */
  path: string;
  name: string;
  equipment: string;
  tags: string[];
  description: string;
  uses: number;
  steps: Step[];
}

/** "ONT, sinal; ONT" -> ["ONT", "sinal"]. Repetidas (mesmo com outra caixa) saem uma vez só. */
export function parseTags(text: string): string[] {
  const out: string[] = [];
  for (const t of text.split(/[,;]/)) {
    const tag = t.replace(/\s+/g, ' ').trim().replace(/^#/, '');
    if (tag && !out.some((x) => x.toLowerCase() === tag.toLowerCase())) out.push(tag);
  }
  return out;
}

export function parseCard(path: string, text: string): Card {
  const { meta, body } = parseFrontmatter(text);
  const steps: Step[] = [];
  const description: string[] = [];
  let title = '';
  let fence: string | null = null;
  let lines: string[] = [];
  for (const line of body.split(/\r?\n/)) {
    if (fence !== null) {
      if (/^`+$/.test(line.trim()) && line.trim().length >= fence.length) {
        steps.push({ title, command: lines.join('\n') });
        title = '';
        fence = null;
      } else lines.push(line);
      continue;
    }
    const open = /^(`{3,})[^`]*$/.exec(line);
    if (open) {
      fence = open[1];
      lines = [];
    } else if (/^##\s+/.test(line)) title = line.replace(/^##\s+/, '').trim();
    else if (!steps.length && !title) description.push(line);
  }
  if (fence !== null) steps.push({ title, command: lines.join('\n') }); // arquivo cortado: não perde o último passo
  return {
    path,
    name: meta.nome || path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, ''),
    equipment: meta.equipamento || '',
    tags: parseTags(meta.etiquetas || ''),
    description: description.join('\n').trim(),
    uses: Number.parseInt(meta.usos || '0', 10) || 0,
    steps: steps.length ? steps : [{ title: '', command: '' }],
  };
}

export function serializeCard(c: Card): string {
  const parts: string[] = [];
  // "## " ou bloco de código na descrição virariam passos ao reler.
  const description = c.description.trim().replace(/^(##\s|`{3,})/gm, ' $1');
  if (description) parts.push(description);
  for (const s of c.steps) {
    const longest = Math.max(2, ...[...s.command.matchAll(/`+/g)].map((m) => m[0].length));
    const fence = '`'.repeat(longest + 1);
    const title = s.title.replace(/\s+/g, ' ').trim();
    parts.push(`${title ? `## ${title}\n\n` : ''}${fence}\n${s.command}\n${fence}`);
  }
  return stringifyFrontmatter(
    { nome: c.name, equipamento: c.equipment, etiquetas: c.tags.join(', '), usos: String(c.uses) },
    parts.join('\n\n') + '\n',
  );
}

export function sortCards(list: Card[]): Card[] {
  return [...list].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
}

export const newCard = (command = ''): Card => ({
  path: '',
  name: '',
  equipment: '',
  tags: [],
  description: '',
  uses: 0,
  steps: [{ title: '', command }],
});

/** Os passos juntos, para achar os campos do cartão inteiro. */
export const cardBody = (c: Card) => c.steps.map((s) => s.command).join('\n');
export const cardFields = (c: Card): Field[] => templateFields(cardBody(c));

/** Texto para a busca: nome, equipamento, etiquetas, descrição, passos. */
export const cardText = (c: Card) =>
  [c.equipment, c.tags.join(' '), c.description, ...c.steps.flatMap((s) => [s.title, s.command])].filter(Boolean).join('\n');

/** Bloco que vai para o diário, com lugar para colar a resposta do equipamento. */
export function diaryBlock(commands: Step[], link: string): string {
  const fence = (s: string) => '`'.repeat(Math.max(2, ...[...s.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  const steps = commands.map((s) => {
    const f = fence(s.command);
    return `${s.title ? `${s.title}\n\n` : ''}${f}\n${s.command}\n${f}`;
  });
  return `${link}\n\n${steps.join('\n\n')}\n\nRetorno:\n\n\`\`\`\n\`\`\``;
}

/**
 * Valores digitados neste uso do Ânodo, por nome de campo. Passam de um cartão para o
 * outro e somem ao clicar em Limpar ou fechar o app (ficam só na memória).
 */
export class FieldMemory {
  private values = new Map<string, { value: string; card: string }>();

  set(name: string, value: string, card: string) {
    if (value) this.values.set(name, { value, card });
    else this.values.delete(name);
  }

  clear() {
    this.values.clear();
  }

  /** Valores que servem nos campos deste cartão, e quais vieram de outro cartão. */
  fill(fields: Field[], card: string): { values: Record<string, string>; reused: string[] } {
    const values: Record<string, string> = {};
    const reused: string[] = [];
    for (const f of fields) {
      const m = this.values.get(f.name);
      if (!m || !fits(f, m.value)) continue;
      values[f.name] = m.value;
      if (m.card !== card) reused.push(f.name);
    }
    return { values, reused };
  }
}

/** O valor de um cartão só entra no outro se couber no tipo do campo. */
function fits(f: Field, value: string): boolean {
  switch (f.type) {
    case 'lista':
      return f.options.includes(value);
    case 'checklist':
      return value.split('\n').every((v) => f.options.includes(v));
    case 'caixa':
      return value === '1';
    case 'numero':
      return /^-?\d+([.,]\d+)?$/.test(value);
    case 'data':
      return /^\d{4}-\d{2}-\d{2}$/.test(value);
    case 'datahora':
      return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value);
    case 'curto':
      return !value.includes('\n');
    default:
      return true;
  }
}

/** Trecho selecionado que vira campo: "1/1/3/7" -> "{{campo=1/1/3/7}}". */
export function selectionToField(selected: string, name = 'campo'): string {
  const s = selected.trim();
  return !s || /[{}=?\n]/.test(s) ? `{{${name}}}` : `{{${name}=${s}}}`;
}
