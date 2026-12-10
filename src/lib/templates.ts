import { formatDate, formatTime } from './vault';

// Modelos de texto: arquivos .md em .anodo/modelos, com cabeçalho simples
//
//   ---
//   nome: Abertura de OS · NexRio
//   atalho: ;osnex
//   usos: 12
//   ---
//   {{saudacao}}, equipe {{cliente}}. ...
//
// Variáveis entre chaves duplas. As automáticas são preenchidas sozinhas.

export const AUTO_VARS = ['saudacao', 'data', 'hora', 'dia_semana', 'assinatura'] as const;

export interface Frontmatter {
  meta: Record<string, string>;
  body: string;
}

export function parseFrontmatter(text: string): Frontmatter {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!m) return { meta: {}, body: text };
  const meta: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: text.slice(m[0].length) };
}

export function stringifyFrontmatter(meta: Record<string, string>, body: string): string {
  const lines = Object.entries(meta)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${String(v).replace(/\r?\n/g, ' ')}`);
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

const VAR_RE = /\{\{\s*([\p{L}\p{N}_]+)\s*\}\}/gu;

/** Variáveis que o usuário precisa preencher, na ordem em que aparecem, sem repetir e sem as automáticas. */
export function templateVariables(body: string): string[] {
  const seen = new Set<string>();
  for (const m of body.matchAll(VAR_RE)) {
    const name = m[1];
    if (!(AUTO_VARS as readonly string[]).includes(name)) seen.add(name);
  }
  return [...seen];
}

export function greeting(d: Date): string {
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'Bom dia';
  if (h >= 12 && h < 18) return 'Boa tarde';
  return 'Boa noite';
}

const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

export function autoValues(d: Date, signature = ''): Record<string, string> {
  return {
    saudacao: greeting(d),
    data: formatDate(d),
    hora: formatTime(d),
    dia_semana: WEEKDAYS[d.getDay()],
    assinatura: signature,
  };
}

/**
 * Preenche o modelo. Variável sem valor fica visível como [nome], para ninguém
 * enviar um texto com buraco sem perceber.
 */
export function renderTemplate(body: string, values: Record<string, string>, d = new Date(), signature = ''): string {
  const all = { ...autoValues(d, signature), ...values };
  return body.replace(VAR_RE, (_, name: string) => {
    const v = all[name];
    return v !== undefined && v !== '' ? v : `[${name}]`;
  });
}

/** Rótulo legível para o formulário: "dia_semana" -> "Dia semana". */
export function variableLabel(name: string): string {
  const s = name.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export interface Template {
  path: string;
  name: string;
  shortcut: string;
  uses: number;
  body: string;
}

export function parseTemplate(path: string, text: string): Template {
  const { meta, body } = parseFrontmatter(text);
  const fallback = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  return {
    path,
    name: meta.nome || fallback,
    shortcut: meta.atalho || '',
    uses: Number.parseInt(meta.usos || '0', 10) || 0,
    body: body.replace(/^\n+/, ''),
  };
}

export function serializeTemplate(t: Template): string {
  return stringifyFrontmatter({ nome: t.name, atalho: t.shortcut, usos: String(t.uses) }, t.body);
}

/** Mais usados primeiro; empate em ordem alfabética. */
export function sortTemplates(list: Template[]): Template[] {
  return [...list].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name, 'pt-BR'));
}

export interface Signature {
  path: string;
  name: string;
  isDefault: boolean;
  withLogo: boolean;
  text: string;
}

export function parseSignature(path: string, text: string): Signature {
  const { meta, body } = parseFrontmatter(text);
  return {
    path,
    name: meta.nome || path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, ''),
    isDefault: meta.padrao === 'sim',
    withLogo: meta.logo === 'sim',
    text: body.trim(),
  };
}

export function serializeSignature(s: Signature): string {
  return stringifyFrontmatter(
    { nome: s.name, padrao: s.isDefault ? 'sim' : 'nao', logo: s.withLogo ? 'sim' : 'nao' },
    s.text + '\n',
  );
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Versão com logo, para colar no e-mail (Outlook, Gmail). */
export function signatureHtml(sig: Signature, logoDataUrl: string | null, color: string): string {
  const lines = sig.text.split(/\r?\n/).map(escapeHtml);
  const textHtml = lines
    .map((l, i) => (i === 0 ? `<strong style="color:${color}">${l}</strong>` : `<span style="color:#5A6678">${l}</span>`))
    .join('<br>');
  const logo =
    sig.withLogo && logoDataUrl
      ? `<td style="padding-right:12px;vertical-align:middle"><img src="${logoDataUrl}" alt="" height="48"></td>`
      : '';
  return `<table cellpadding="0" cellspacing="0" style="font-family:Segoe UI,Arial,sans-serif;font-size:13px;line-height:1.4"><tr>${logo}<td style="vertical-align:middle">${textHtml}</td></tr></table>`;
}
