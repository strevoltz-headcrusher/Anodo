export { AUTO_VARS, autoValues, fieldLabel, greeting, renderTemplate, templateFields } from './keywords';

// Modelos de texto: arquivos .md em .anodo/modelos, com cabeçalho simples
//
//   ---
//   nome: Abertura de OS
//   atalho: ;os
//   usos: 12
//   ---
//   {{saudacao}}, equipe {{cliente}}. ...
//
// Os campos (keywords) estão descritos em keywords.ts.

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

/** Marca o lugar da assinatura enquanto o e-mail é montado. */
export const SIGNATURE_SLOT = '\uE000assinatura\uE000';

/**
 * Modelo pronto para colar no e-mail. `text` é o resultado com SIGNATURE_SLOT no lugar de
 * {{assinatura}}; se o modelo não tem esse campo, a assinatura entra no fim.
 */
export function emailBody(text: string, sig: Signature | undefined, sigHtml: string): { html: string; plain: string } {
  const full = !sig || text.includes(SIGNATURE_SLOT) ? text : `${text.trimEnd()}\n\n${SIGNATURE_SLOT}`;
  const html = full
    .split(SIGNATURE_SLOT)
    .map((part, i, all) => {
      // As quebras coladas na assinatura já viram espaço em volta da tabela dela.
      const lines = (i ? part.replace(/^\r?\n/, '') : part).replace(i < all.length - 1 ? /\r?\n$/ : /\s+$/, '');
      return lines ? `<div>${escapeHtml(lines).replace(/ {2}/g, ' &nbsp;').replace(/\r?\n/g, '<br>')}</div>` : '';
    })
    .join(sig ? sigHtml : '');
  return { html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;line-height:1.5">${html}</div>`, plain: full.replaceAll(SIGNATURE_SLOT, sig?.text ?? '') };
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Versão com logo, para colar no e-mail (Outlook, Gmail). `logoOnBrand`: o logo é o de
 * fundo escuro, então vai sobre a cor da marca (branco no branco não apareceria).
 */
export function signatureHtml(sig: Signature, logoDataUrl: string | null, color: string, logoOnBrand = false): string {
  const lines = sig.text.split(/\r?\n/).map(escapeHtml);
  const textHtml = lines
    .map((l, i) => (i === 0 ? `<strong style="color:${color}">${l}</strong>` : `<span style="color:#5A6678">${l}</span>`))
    .join('<br>');
  const logo =
    sig.withLogo && logoDataUrl
      ? logoOnBrand
        ? `<td bgcolor="${color}" style="background:${color};padding:8px 10px;vertical-align:middle"><img src="${logoDataUrl}" alt="" height="32"></td><td width="12"></td>`
        : `<td style="padding-right:12px;vertical-align:middle"><img src="${logoDataUrl}" alt="" height="48"></td>`
      : '';
  return `<table cellpadding="0" cellspacing="0" style="font-family:Segoe UI,Arial,sans-serif;font-size:13px;line-height:1.4"><tr>${logo}<td style="vertical-align:middle">${textHtml}</td></tr></table>`;
}
