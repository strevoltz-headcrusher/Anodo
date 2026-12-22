import { strFromU8, unzipSync } from 'fflate';
import type { Segment } from './library';

// Texto de planilhas (.xlsx) e documentos (.docx): os dois são um .zip com XML dentro.
// Lê com expressões regulares, sem montar a árvore do XML: planilha de rede passa fácil
// de 100 mil linhas, e isto roda num worker, onde não existe DOMParser.

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (raw, e: string) => {
    if (e[0] !== '#') return ENT[e.toLowerCase()] ?? raw;
    const n = /^#x/i.test(e) ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

const attr = (tag: string, name: string) => new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(tag)?.[1] ?? '';

/** Junta os <t> de um trecho (texto com formatação vem picado). */
function texts(xml: string): string {
  let out = '';
  for (const m of xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)) out += m[1];
  return unescapeXml(out);
}

export function xlsxSegments(bytes: Uint8Array): Segment[] {
  const files = unzipSync(bytes, { filter: (f) => /^xl\/(workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/i.test(f.name) });
  const get = (name: string) => {
    const key = Object.keys(files).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? strFromU8(files[key]) : '';
  };
  const shared = [...get('xl/sharedStrings.xml').matchAll(/<(?:\w+:)?si(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => texts(m[1]));
  const rels = new Map<string, string>();
  for (const m of get('xl/_rels/workbook.xml.rels').matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)) rels.set(attr(m[1], 'Id'), attr(m[1], 'Target'));

  const out: Segment[] = [];
  for (const m of get('xl/workbook.xml').matchAll(/<(?:\w+:)?sheet\s([^>]*)>/g)) {
    const name = unescapeXml(attr(m[1], 'name'));
    const target = rels.get(/r:id="([^"]*)"/.exec(m[1])?.[1] ?? attr(m[1], 'id')) ?? '';
    const xml = get(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
    if (!xml) continue;
    const rows: string[] = [];
    for (const row of xml.matchAll(/<(?:\w+:)?row(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const cells: string[] = [];
      for (const c of row[1].matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const inner = c[2] ?? '';
        const type = attr(c[1] ?? '', 't');
        let v: string;
        if (type === 'inlineStr') v = texts(inner);
        else {
          v = unescapeXml(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(inner)?.[1] ?? '');
          if (type === 's') v = shared[Number(v)] ?? '';
        }
        if (v) cells.push(v);
      }
      if (cells.length) rows.push(cells.join('  '));
    }
    out.push({ label: `aba ${name}`, text: rows.join('\n') });
  }
  return out;
}

export function docxSegments(bytes: Uint8Array): Segment[] {
  const files = unzipSync(bytes, { filter: (f) => f.name === 'word/document.xml' });
  const xml = files['word/document.xml'] ? strFromU8(files['word/document.xml']) : '';
  const text = [...xml.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g)]
    .map((m) => texts(m[1].replace(/<w:(?:tab|br|cr)\b[^>]*\/>/g, '<w:t> </w:t>')))
    .filter((t) => t.trim())
    .join('\n');
  return [{ label: '', text }];
}

/** Texto puro: UTF-8, UTF-16 (com marca) ou ANSI do Windows. */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function officeSegments(ext: string, bytes: Uint8Array): Segment[] {
  if (ext === 'xlsx' || ext === 'xlsm') return xlsxSegments(bytes);
  if (ext === 'docx') return docxSegments(bytes);
  return [{ label: '', text: decodeText(bytes) }];
}
