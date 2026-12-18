import { describe, expect, it } from 'vitest';
import { MemoryStorage, cleanPath } from './storage';
import { SearchIndex } from './search';
import { parseSignature, parseTemplate, serializeSignature, serializeTemplate, signatureHtml, sortTemplates } from './templates';
import { greeting, initialValues, missingRequired, renderTemplate, templateFields } from './keywords';
import { parseTheme, DEFAULT_THEME } from './theme';
import { buildTree, createNote, diaryPath, safeFileName } from './vault';
import { appendToDiary, ensureDiary } from './diary';

const at = (h: number, m = 0) => new Date(2026, 11, 10, h, m); // 10/12/2026, quinta-feira

describe('modelos', () => {
  const body = '{{saudacao}}, equipe {{cliente}}. Protocolo {{protocolo}} em {{data}} às {{hora}}.\n{{cliente}}\n{{assinatura}}';

  it('lista só os campos que a pessoa precisa preencher, sem repetir', () => {
    expect(templateFields(body).map((f) => f.name)).toEqual(['cliente', 'protocolo']);
  });

  it('preenche automáticas e mostra [campo] no que faltou', () => {
    const out = renderTemplate(body, { cliente: 'Cliente X' }, at(14, 5), 'Fulano · AM TECH');
    expect(out).toBe('Boa tarde, equipe Cliente X. Protocolo [protocolo] em 10/12/2026 às 14:05.\nCliente X\nFulano · AM TECH');
  });

  it('saudação pelo horário', () => {
    expect(greeting(at(5))).toBe('Bom dia');
    expect(greeting(at(11, 59))).toBe('Bom dia');
    expect(greeting(at(12))).toBe('Boa tarde');
    expect(greeting(at(18))).toBe('Boa noite');
    expect(greeting(at(2))).toBe('Boa noite');
  });

  it('aceita acentos no nome do campo', () => {
    expect(templateFields('{{endereço}} {{ nº }}').map((f) => f.name)).toEqual(['endereço', 'nº']);
  });

  it('lê e grava o arquivo do modelo sem perder nada', () => {
    const t = parseTemplate('.anodo/modelos/x.md', '---\nnome: Bom dia\natalho: ;bd\nusos: 7\n---\n{{saudacao}}!\n');
    expect(t).toMatchObject({ name: 'Bom dia', shortcut: ';bd', uses: 7, body: '{{saudacao}}!\n' });
    expect(parseTemplate(t.path, serializeTemplate(t))).toEqual(t);
  });

  it('modelo sem cabeçalho usa o nome do arquivo', () => {
    expect(parseTemplate('.anodo/modelos/Encerramento.md', 'texto').name).toBe('Encerramento');
  });

  it('mais usados primeiro', () => {
    const a = parseTemplate('a.md', '---\nnome: A\nusos: 1\n---\n');
    const b = parseTemplate('b.md', '---\nnome: B\nusos: 9\n---\n');
    expect(sortTemplates([a, b]).map((t) => t.name)).toEqual(['B', 'A']);
  });
});

describe('keywords', () => {
  const tpl = [
    '{[urgente: URGENTE - ]}{{saudacao}}, {{!cliente=Cliente X}}.',
    'Tipo: {(tipo: corretiva | preventiva)}. Porta {{porta ? ex: 1/1/3/7}}.',
    'Afetados: {#afetados}. Visita: {@visita=hoje}. Prazo {@!prazo}.',
    '{{{obs}}}',
  ].join('\n');
  const fields = templateFields(tpl);

  it('reconhece cada tipo e modificador', () => {
    const by = Object.fromEntries(fields.map((f) => [f.name, f]));
    expect(fields.map((f) => f.name)).toEqual(['urgente', 'cliente', 'tipo', 'porta', 'afetados', 'visita', 'prazo', 'obs']);
    expect(by.urgente).toMatchObject({ type: 'caixa', checkedText: 'URGENTE - ' });
    expect(by.cliente).toMatchObject({ type: 'curto', required: true, defaultValue: 'Cliente X' });
    expect(by.tipo).toMatchObject({ type: 'lista', options: ['corretiva', 'preventiva'] });
    expect(by.porta).toMatchObject({ type: 'curto', hint: 'ex: 1/1/3/7' });
    expect(by.afetados.type).toBe('numero');
    expect(by.visita).toMatchObject({ type: 'data', defaultValue: 'hoje' });
    expect(by.prazo).toMatchObject({ type: 'data', required: true });
    expect(by.obs.type).toBe('longo');
  });

  it('valores iniciais: padrões e hoje', () => {
    const v = initialValues(fields, at(9));
    expect(v.cliente).toBe('Cliente X');
    expect(v.visita).toBe('2026-12-10');
    expect(v.urgente).toBe('');
  });

  it('obrigatórios travam até preencher', () => {
    const v = initialValues(fields, at(9));
    expect(missingRequired(fields, v).map((f) => f.name)).toEqual(['prazo']);
    expect(missingRequired(fields, { ...v, prazo: '2026-12-11' })).toEqual([]);
  });

  it('monta o texto final', () => {
    const v = { ...initialValues(fields, at(9)), urgente: '1', tipo: 'corretiva', afetados: '32', prazo: '2026-12-11', obs: 'linha 1\nlinha 2' };
    expect(renderTemplate(tpl, v, at(9))).toBe(
      'URGENTE - Bom dia, Cliente X.\nTipo: corretiva. Porta [porta].\nAfetados: 32. Visita: 10/12/2026. Prazo 11/12/2026.\nlinha 1\nlinha 2',
    );
  });

  it('caixa desmarcada some e texto comum com chaves fica intacto', () => {
    expect(renderTemplate('{[urgente: URGENTE - ]}Oi {x} {{ }}', {}, at(9))).toBe('Oi {x} {{ }}');
  });
});

describe('assinaturas', () => {
  it('ida e volta do arquivo', () => {
    const s = parseSignature('s.md', '---\nnome: Padrão\npadrao: sim\nlogo: sim\n---\nFulano\nAM TECH\n');
    expect(s).toMatchObject({ name: 'Padrão', isDefault: true, withLogo: true, text: 'Fulano\nAM TECH' });
    expect(parseSignature('s.md', serializeSignature(s))).toEqual(s);
  });

  it('versão de e-mail escapa HTML e só põe logo quando pedido', () => {
    const s = parseSignature('s.md', '---\nlogo: sim\n---\n<Fulano>\nAM & TECH');
    const html = signatureHtml(s, 'data:image/png;base64,AAA', '#0E2340');
    expect(html).toContain('&lt;Fulano&gt;');
    expect(html).toContain('AM &amp; TECH');
    expect(html).toContain('<img src="data:image/png;base64,AAA"');
    expect(signatureHtml({ ...s, withLogo: false }, 'data:x', '#000')).not.toContain('<img');
  });
});

describe('pasta de notas', () => {
  it('recusa caminhos que saem da pasta', () => {
    expect(() => cleanPath('../fora.md')).toThrow();
    expect(() => cleanPath('C:/Windows/x.md')).toThrow();
    expect(cleanPath('Clientes\\Cliente X\\OS.md')).toBe('Clientes/Cliente X/OS.md');
  });

  it('nome de arquivo seguro para o Windows', () => {
    expect(safeFileName('OS 4471: rompimento / porta 1/1/3/7?')).toBe('OS 4471 rompimento porta 1 1 3 7');
    expect(safeFileName('   ')).toBe('Sem título');
  });

  it('cria nota sem sobrescrever outra com o mesmo nome', async () => {
    const s = new MemoryStorage({ 'Entrada/Nova nota.md': 'já existe' });
    const p = await createNote(s, 'Entrada');
    expect(p).toBe('Entrada/Nova nota 2.md');
    expect(await s.read('Entrada/Nova nota.md')).toBe('já existe');
  });

  it('árvore esconde a pasta interna e arquivos que não são notas, com Diário no topo', async () => {
    const s = new MemoryStorage({
      '.anodo/tema.json': '{}',
      'Clientes/Cliente X/OS.md': '',
      'Diário/2026/12/2026-12-10.md': '',
      'foto.jpg': '',
      'antigo.txt': '',
    });
    const tree = buildTree(await s.list());
    expect(tree.children.map((c) => c.name)).toEqual(['Diário', 'Clientes', 'antigo']);
  });

  it('diário do dia: cria uma vez e acrescenta blocos com horário', async () => {
    const s = new MemoryStorage();
    expect(diaryPath(at(9))).toBe('Diário/2026/12/2026-12-10.md');
    const p = await ensureDiary(s, at(9), at(9));
    const head = '# Quinta-feira, 10/12/2026\n\n## Tarefas\n\n## Anotações\n';
    expect(await s.read(p)).toBe(head);
    await ensureDiary(s, at(10));
    await appendToDiary(s, 'Bom dia', 'Bom dia, pessoal!', at(9, 3));
    expect(await s.read(p)).toBe(`${head}\n## 09:03 · Bom dia\n\nBom dia, pessoal!\n\n`);
  });
});

describe('busca', () => {
  const idx = new SearchIndex();
  idx.set({ path: 'a.md', title: 'Abertura OS Clientealfa', text: 'porta 1/1/3/7 rompimento na Tijuca' });
  idx.set({ path: 'b.md', title: 'Comandos', text: 'show equipment ont status — Clientealfa' });
  idx.set({ path: 'c.md', title: 'Diário', text: 'Reunião sobre atenuação' });

  it('ignora acentos e maiúsculas', () => {
    expect(idx.search('ATENUACAO').map((h) => h.path)).toEqual(['c.md']);
    expect(idx.search('reuniao').map((h) => h.path)).toEqual(['c.md']);
  });

  it('título pesa mais e todas as palavras precisam aparecer', () => {
    expect(idx.search('clientealfa').map((h) => h.path)).toEqual(['a.md', 'b.md']);
    expect(idx.search('clientealfa tijuca').map((h) => h.path)).toEqual(['a.md']);
    expect(idx.search('   ')).toEqual([]);
  });

  it('trecho mostra onde achou', () => {
    expect(idx.search('tijuca')[0].snippet).toContain('Tijuca');
  });
});

describe('tema', () => {
  it('arquivo ausente ou quebrado volta ao padrão AM TECH', () => {
    expect(parseTheme(null)).toEqual(DEFAULT_THEME);
    expect(parseTheme('{oops')).toEqual(DEFAULT_THEME);
  });

  it('ignora valores inválidos e mantém os válidos', () => {
    const t = parseTheme(JSON.stringify({ appName: 'Junção', primary: 'vermelho', accent: '#FF0000', logoDark: 'javascript:alert(1)', mode: 'escuro' }));
    expect(t.appName).toBe('Junção');
    expect(t.primary).toBe(DEFAULT_THEME.primary);
    expect(t.accent).toBe('#FF0000');
    expect(t.logoDark).toBeNull();
    expect(t.mode).toBe('escuro');
  });
});
