// Keywords dos modelos. Cada uma vira um campo no formulário de preenchimento.
//
//   {{cliente}}                       texto curto
//   {{{descricao}}}                   texto longo (várias linhas)
//   {[urgente: URGENTE - ]}           caixa de seleção; marcada insere o texto após ":"
//   {(tipo: Rompimento | Atenuação)}  lista de opções
//   {#clientes_afetados}              número
//   {@data_visita}                    data (calendário); "=hoje" preenche com o dia
//   {@@abertura}                      data e hora; "=agora" preenche com o momento
//   {[itens: Fibra | ONT | Fonte]}    checklist: várias caixas; sai a lista dos marcados
//
// Modificadores (valem para texto, número e data; "!" vale para todos):
//   {{!protocolo}}            obrigatório
//   {{cliente=Padrão}}        valor que já vem preenchido
//   {{porta ? ex: 1/1/3/7}}   dica cinza dentro do campo
//
// Automáticas (só como texto curto): {{saudacao}} {{data}} {{hora}} {{dia_semana}} {{assinatura}}

import { formatDate, formatTime } from './vault';

export type FieldType = 'curto' | 'longo' | 'caixa' | 'lista' | 'numero' | 'data' | 'datahora' | 'checklist';

/** Nome do tipo para mostrar às pessoas. */
export const TYPE_LABEL: Record<FieldType, string> = {
  curto: 'texto curto',
  longo: 'texto longo',
  caixa: 'caixa',
  lista: 'lista',
  numero: 'número',
  data: 'data',
  datahora: 'data e hora',
  checklist: 'checklist',
};

export interface Field {
  name: string;
  type: FieldType;
  required: boolean;
  defaultValue: string;
  hint: string;
  options: string[]; // lista e checklist
  checkedText: string; // caixa
}

export const AUTO_VARS = ['saudacao', 'data', 'hora', 'dia_semana', 'assinatura'] as const;

// A ordem importa: {{{ }}} antes de {{ }} e {@@ } antes de {@ }.
const FIELD_RE =
  /\{\{\{([^{}]+?)\}\}\}|\{\{([^{}]+?)\}\}|\{\[([^[\]{}]+?)\]\}|\{\(([^(){}]+?)\)\}|\{#([^{}\s][^{}]*?)\}|\{@@([^{}\s@][^{}]*?)\}|\{@([^{}\s@][^{}]*?)\}/gu;
const NAME_RE = /^[\p{L}\p{N}_]+$/u;

interface Token {
  raw: string;
  field: Field;
}

/** "!nome=padrão ? dica" -> partes. */
function parseSpec(spec: string): { name: string; required: boolean; defaultValue: string; hint: string } {
  let s = spec.trim();
  let hint = '';
  const q = s.indexOf('?');
  if (q >= 0) {
    hint = s.slice(q + 1).trim();
    s = s.slice(0, q).trim();
  }
  let defaultValue = '';
  const eq = s.indexOf('=');
  if (eq >= 0) {
    defaultValue = s.slice(eq + 1).trim();
    s = s.slice(0, eq).trim();
  }
  const required = s.startsWith('!');
  return { name: (required ? s.slice(1) : s).trim(), required, defaultValue, hint };
}

/** "!nome: resto" -> partes. */
function splitColon(spec: string): { name: string; required: boolean; rest: string } {
  const i = spec.indexOf(':');
  const head = (i >= 0 ? spec.slice(0, i) : spec).trim();
  const required = head.startsWith('!');
  return { name: (required ? head.slice(1) : head).trim(), required, rest: i >= 0 ? spec.slice(i + 1) : '' };
}

function tokenize(body: string): Token[] {
  const out: Token[] = [];
  for (const m of body.matchAll(FIELD_RE)) {
    const [raw, longS, shortS, boxS, listS, numS, dateTimeS, dateS] = m;
    const base = { required: false, defaultValue: '', hint: '', options: [] as string[], checkedText: '' };
    let field: Field | null = null;
    if (longS !== undefined || shortS !== undefined || numS !== undefined || dateS !== undefined || dateTimeS !== undefined) {
      const p = parseSpec((longS ?? shortS ?? numS ?? dateTimeS ?? dateS) as string);
      const type: FieldType =
        longS !== undefined ? 'longo' : shortS !== undefined ? 'curto' : numS !== undefined ? 'numero' : dateTimeS !== undefined ? 'datahora' : 'data';
      field = { ...base, ...p, type };
    } else if (boxS !== undefined) {
      const c = splitColon(boxS);
      if (c.rest.includes('|')) {
        // Com "|" vira checklist: várias caixas, uma por opção.
        const options = c.rest.split('|').map((o) => o.trim()).filter(Boolean);
        field = { ...base, name: c.name, required: c.required, type: 'checklist', options };
      } else field = { ...base, name: c.name, required: c.required, type: 'caixa', checkedText: c.rest.replace(/^ /, '') || 'Sim' };
    } else if (listS !== undefined) {
      const c = splitColon(listS);
      const options = c.rest.split('|').map((o) => o.trim()).filter(Boolean);
      field = { ...base, name: c.name, required: c.required, type: 'lista', options };
    }
    if (field && NAME_RE.test(field.name)) out.push({ raw, field });
  }
  return out;
}

const isAuto = (f: Field) => f.type === 'curto' && (AUTO_VARS as readonly string[]).includes(f.name);

/** Campos do formulário, na ordem do texto, sem repetir e sem as automáticas. O primeiro uso de um nome define o campo. */
export function templateFields(body: string): Field[] {
  const seen = new Map<string, Field>();
  for (const { field } of tokenize(body)) {
    if (isAuto(field)) continue;
    const prev = seen.get(field.name);
    if (!prev) seen.set(field.name, field);
    else if (field.required) prev.required = true; // basta um "!" para ser obrigatório
  }
  return [...seen.values()];
}

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoDateTime = (d: Date) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Valores iniciais do formulário (padrões e "hoje" nas datas). */
export function initialValues(fields: Field[], now = new Date()): Record<string, string> {
  const v: Record<string, string> = {};
  for (const f of fields) {
    if (f.type === 'data' && f.defaultValue.toLowerCase() === 'hoje') v[f.name] = isoDate(now);
    else if (f.type === 'datahora' && ['agora', 'hoje'].includes(f.defaultValue.toLowerCase())) v[f.name] = isoDateTime(now);
    else if (f.type === 'caixa' || f.type === 'checklist') v[f.name] = '';
    else v[f.name] = f.defaultValue;
  }
  return v;
}

export function greeting(d: Date): string {
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'Bom dia';
  if (h >= 12 && h < 18) return 'Boa tarde';
  return 'Boa noite';
}

const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export function autoValues(d: Date, signature = ''): Record<string, string> {
  return { saudacao: greeting(d), data: formatDate(d), hora: formatTime(d), dia_semana: WEEKDAYS[d.getDay()], assinatura: signature };
}

function formatValue(f: Field, value: string): string {
  if (f.type === 'caixa') return value ? f.checkedText : '';
  if (f.type === 'checklist') return checklistItems(value).map((o) => `- ${o}`).join('\n');
  if (f.type === 'datahora') {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
    return m ? `${m[3]}/${m[2]}/${m[1]} às ${m[4]}:${m[5]}` : value;
  }
  if (f.type === 'data') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : value;
  }
  return value;
}

/**
 * Monta o texto final. Campo vazio aparece como [nome] (a caixa desmarcada some),
 * para ninguém mandar um texto com buraco sem perceber.
 */
export function renderTemplate(body: string, values: Record<string, string>, d = new Date(), signature = ''): string {
  const auto = autoValues(d, signature);
  const defs = new Map(templateFields(body).map((f) => [f.name, f]));
  return body.replace(FIELD_RE, (raw) => {
    const [tok] = tokenize(raw);
    if (!tok) return raw;
    if (isAuto(tok.field)) return values[tok.field.name] || auto[tok.field.name];
    const f = defs.get(tok.field.name) ?? tok.field;
    const v = formatValue(f, values[f.name] ?? '');
    if (f.type === 'caixa' || f.type === 'checklist') return v;
    return v.trim() ? v : `[${f.name}]`;
  });
}

/** Valor da checklist: os itens marcados, um por linha. */
export const checklistItems = (value: string) => value.split('\n').filter(Boolean);

/** Marca ou desmarca um item, mantendo a ordem das opções. */
export function toggleChecklist(f: Field, value: string, option: string): string {
  const set = new Set(checklistItems(value));
  if (set.has(option)) set.delete(option);
  else set.add(option);
  return f.options.filter((o) => set.has(o)).join('\n');
}

/** Obrigatórios ainda vazios. */
export function missingRequired(fields: Field[], values: Record<string, string>): Field[] {
  return fields.filter((f) => f.required && !(values[f.name] ?? '').trim());
}

/** Rótulo legível: "clientes_afetados" -> "Clientes afetados". */
export function fieldLabel(name: string): string {
  const s = name.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Guia exibido no editor de modelos, com o trecho que o botão insere. */
export const KEYWORD_GUIDE: { label: string; snippet: string; help: string }[] = [
  { label: 'Texto curto', snippet: '{{cliente}}', help: 'Uma linha. Ex.: nome do cliente, protocolo.' },
  { label: 'Texto longo', snippet: '{{{descricao}}}', help: 'Várias linhas. Ex.: descrição do problema.' },
  { label: 'Caixa de seleção', snippet: '{[urgente: URGENTE - ]}', help: 'Marcada, insere o texto depois dos dois-pontos. Desmarcada, some.' },
  { label: 'Lista', snippet: '{(tipo: Rompimento | Atenuação | Manutenção)}', help: 'Escolha uma opção. Separe as opções com |.' },
  { label: 'Número', snippet: '{#clientes_afetados}', help: 'Só aceita números.' },
  { label: 'Data', snippet: '{@data_visita=hoje}', help: 'Abre um calendário. "=hoje" já vem com o dia de hoje.' },
  { label: 'Data e hora', snippet: '{@@abertura=agora}', help: 'Dia e horário. "=agora" já vem com o momento atual.' },
  { label: 'Checklist', snippet: '{[itens: Fibra | ONT | Fonte]}', help: 'Várias caixas; no texto sai a lista só com as marcadas.' },
  { label: 'Obrigatório', snippet: '{{!protocolo}}', help: 'Com "!" o botão Copiar só libera depois de preenchido.' },
  { label: 'Valor padrão', snippet: '{{cidade=Rio de Janeiro}}', help: 'Já vem preenchido; dá para trocar.' },
  { label: 'Dica', snippet: '{{porta ? ex: 1/1/3/7}}', help: 'Texto cinza dentro do campo, para lembrar o formato.' },
  { label: 'Saudação', snippet: '{{saudacao}}', help: 'Automático: Bom dia, Boa tarde ou Boa noite pelo horário.' },
  { label: 'Agora (automático)', snippet: '{{data}} às {{hora}}', help: 'Automático: dia e horário de agora.' },
  { label: 'Assinatura', snippet: '{{assinatura}}', help: 'Automático: a assinatura escolhida no formulário.' },
];
