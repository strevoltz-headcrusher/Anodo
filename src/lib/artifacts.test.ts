import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { FieldMemory, cardFields, diaryBlock, newCard, parseCard, parseTags, selectionToField, serializeCard, type Card } from './cards';
import { renderTemplate, templateFields } from './keywords';
import { ContentIndex, artifactHref, artifactLink, hrefToArtifact, libraryEntries, linkedArtifacts, metaPath, parseMeta, searchTerms, serializeMeta } from './library';
import { deleteForever, listTrash, moveToTrash, restoreFromTrash } from './noteOps';
import { decodeText, docxSegments, xlsxSegments } from './office';
import { STARTER_CARDS } from './seed';
import { ensureStarters } from './starter';
import { MemoryStorage } from './storage';
import { SIGNATURE_SLOT, emailBody } from './templates';
import { buildTree } from './vault';

const card = (c: Partial<Card>): Card => ({ ...newCard(), path: '.anodo/comandos/x.md', name: 'X', ...c });

describe('cartões de comando', () => {
  it('grava e relê sem mudar nada', () => {
    const c = card({
      name: 'Sinal: ONT',
      equipment: 'Nokia ISAM',
      tags: ['ONT', 'sinal óptico'],
      description: 'Duas linhas\nde descrição',
      uses: 4,
      steps: [
        { title: 'Ver', command: 'show a {{porta}}\n\n  show b' },
        { title: '', command: 'echo ```\n## não é título' },
        { title: 'Fim', command: 'exit' },
      ],
    });
    expect(parseCard(c.path, serializeCard(c))).toEqual(c);
  });

  it('descrição com cara de passo não vira passo', () => {
    const c = parseCard('x.md', serializeCard(card({ description: '## Nota\n```\noi', steps: [{ title: '', command: 'show' }] })));
    expect(c.steps).toEqual([{ title: '', command: 'show' }]);
  });

  it('o mesmo campo em dois passos é pedido uma vez', () => {
    const c = card({ steps: [{ title: '', command: 'a {{!porta}}' }, { title: '', command: 'b {{porta}} {{vlan}}' }] });
    expect(cardFields(c).map((f) => f.name)).toEqual(['porta', 'vlan']);
  });

  it('etiquetas sem repetir', () => expect(parseTags('ONT, sinal; ont,, #gpon ')).toEqual(['ONT', 'sinal', 'gpon']));

  it('valor passa para outro cartão, e Limpar apaga', () => {
    const m = new FieldMemory();
    m.set('porta', '1/1/3/7', 'a');
    m.set('tipo', 'corretiva', 'a');
    m.set('qtd', 'abc', 'a');
    const fields = templateFields('{{porta}} {(tipo: preventiva | outra)} {#qtd} {{vazio}}');
    expect(m.fill(fields, 'b')).toEqual({ values: { porta: '1/1/3/7' }, reused: ['porta'] });
    expect(m.fill(fields, 'a').reused).toEqual([]);
    m.clear();
    expect(m.fill(fields, 'b').values).toEqual({});
  });

  it('seleção vira campo já com o valor', () => {
    expect(selectionToField('1/1/3/7')).toBe('{{campo=1/1/3/7}}');
    expect(selectionToField('a=b')).toBe('{{campo}}');
    expect(selectionToField('')).toBe('{{campo}}');
  });

  it('kit inicial só tem consultas e os campos preenchem', () => {
    for (const [path, text] of Object.entries(STARTER_CARDS)) {
      for (const s of parseCard(path, text).steps) {
        expect(s.command).toMatch(/^show /);
        expect(renderTemplate(s.command, { porta_PON: '1/1/3/7', ONT: '12', serial: 'ABCD' })).not.toMatch(/[{}[\]]/);
      }
    }
  });

  it('registro no diário tem o link e o lugar do retorno', () => {
    const b = diaryBlock([{ title: 'Ver', command: 'show' }], `Cartão: ${artifactLink('X', '.anodo/comandos/x.md')}`);
    expect(linkedArtifacts(b)).toEqual(new Set(['.anodo/comandos/x.md']));
    expect(b.endsWith('Retorno:\n\n```\n```')).toBe(true);
  });
});

describe('exemplos em quem já usa o Ânodo', () => {
  it('chegam os cartões, e o exemplo excluído não volta', async () => {
    const s = new MemoryStorage({ '.anodo/versao-exemplos.txt': '2\n' });
    const r = await ensureStarters(s, false);
    expect(r).toEqual({ replaced: 0, created: Object.keys(STARTER_CARDS).length });
    expect(await s.exists('.anodo/modelos/Bom dia (equipe).md')).toBe(false);
    expect(await ensureStarters(s, false)).toEqual({ replaced: 0, created: 0 });
  });
});

describe('biblioteca', () => {
  it('links com espaço, acento e parênteses vão e voltam', () => {
    const p = 'Artefatos/Manual (ONT) ção 100%.pdf';
    expect(hrefToArtifact(artifactHref(p))).toBe(p);
    expect(linkedArtifacts(`veja ${artifactLink('Manual [novo]', p)} e [site](https://a.com)`)).toEqual(new Set([p]));
    expect(hrefToArtifact('/Anexos/a.png')).toBeNull();
    expect(hrefToArtifact('/Artefatos/../x')).toBeNull();
    expect(hrefToArtifact('https://exemplo.com/Artefatos/a.pdf')).toBeNull();
  });

  it('lista só arquivos de verdade e some da árvore de notas', async () => {
    const s = new MemoryStorage({ 'Artefatos/a.pdf': '', 'Artefatos/~$a.xlsx': '', 'Artefatos/desktop.ini': '', 'nota.md': '' });
    const list = await s.list();
    expect(libraryEntries(list).map((e) => e.path)).toEqual(['Artefatos/a.pdf']);
    expect(buildTree(list).children.map((c) => c.name)).toEqual(['nota']);
  });

  it('dados quebrados não derrubam a lista', () => {
    expect(parseMeta('Artefatos/a.pdf', '{x').title).toBe('a.pdf');
    const m = { title: 'Manual', equipment: 'Nokia', tags: ['ONT'], description: 'd' };
    expect(parseMeta('Artefatos/a.pdf', serializeMeta(m))).toEqual(m);
  });

  it('acha a página, junta título com conteúdo e exige todas as palavras', () => {
    const c = new ContentIndex();
    c.set('a', [
      { label: 'p. 1', page: 1, text: 'Introdução à fibra' },
      { label: 'p. 2', page: 2, text: 'Potência óptica da fibra' },
    ]);
    expect(c.match('a', searchTerms('potencia fibra'), 'Manual')?.hit?.page).toBe(2);
    expect(c.match('a', searchTerms('manual óptica'), 'Manual')?.hit?.page).toBe(2);
    expect(c.match('a', searchTerms('manual'), 'Manual')).toEqual({ hit: null, inLabel: 1 });
    expect(c.match('a', searchTerms('fibra vlan'), 'Manual')).toBeNull();
    expect(c.match('a', [], 'Manual')).toEqual({ hit: null, inLabel: 0 });
    c.set('b', []);
    expect(c.isEmpty('b')).toBe(true);
  });

  it('Lixeira: o arquivo volta com os dados, mesmo com o nome ocupado', async () => {
    const s = new MemoryStorage({ [metaPath('Artefatos/a.pdf')]: '{"titulo":"A"}' });
    await s.writeBytes('Artefatos/a.pdf', new Uint8Array([1, 2]));
    await moveToTrash(s, 'Artefatos/a.pdf', new Date(), [metaPath('Artefatos/a.pdf')]);
    expect(await s.listUnder('.anodo/historico')).toEqual([]);
    const [item, ...rest] = listTrash(await s.list());
    expect(rest).toEqual([]);
    expect(item.originalPath).toBe('Artefatos/a.pdf');
    await s.writeBytes('Artefatos/a.pdf', new Uint8Array([9]));
    await s.write(metaPath('Artefatos/a.pdf'), '{"titulo":"B"}');
    expect(await restoreFromTrash(s, item)).toBe('Artefatos/a 2.pdf');
    expect(await s.readBytes('Artefatos/a 2.pdf')).toEqual(new Uint8Array([1, 2]));
    expect(await s.read(metaPath('Artefatos/a 2.pdf'))).toContain('"A"');
    expect(await s.read(metaPath('Artefatos/a.pdf'))).toContain('"B"');
  });

  it('Lixeira aceita cartão, modelo e assinatura, e nada mais do Ânodo', async () => {
    const s = new MemoryStorage({ '.anodo/comandos/a.md': 'x', '.anodo/assinaturas/a.md': 'x', '.anodo/tema.json': '{}' });
    await moveToTrash(s, '.anodo/comandos/a.md');
    await moveToTrash(s, '.anodo/assinaturas/a.md');
    await expect(moveToTrash(s, '.anodo/tema.json')).rejects.toThrow();
    const items = listTrash(await s.list());
    expect(items.map((i) => i.originalPath).sort()).toEqual(['.anodo/assinaturas/a.md', '.anodo/comandos/a.md']);
    await deleteForever(s, items[0]);
  });
});

describe('texto de planilha e documento', () => {
  it('xlsx: abas, textos compartilhados, números e texto na célula', () => {
    const z = zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Rede &amp; CTO" sheetId="1" r:id="rId2"/><sheet name="Vazia" sheetId="2" r:id="rId3"/></sheets></workbook>'),
      'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId2" Type="x" Target="worksheets/sheet1.xml"/><Relationship Target="/xl/worksheets/sheet2.xml" Id="rId3"/></Relationships>'),
      'xl/sharedStrings.xml': strToU8('<sst><si><t>Porta</t></si><si><r><t>CT</t></r><r><t xml:space="preserve">O 12</t></r></si></sst>'),
      'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="3"/><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2"><v>1234</v></c><c r="B2" t="inlineStr"><is><t>ok</t></is></c></row></sheetData></worksheet>'),
      'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData/></worksheet>'),
    });
    expect(xlsxSegments(z)).toEqual([
      { label: 'aba Rede & CTO', text: 'Porta  CTO 12\n1234  ok' },
      { label: 'aba Vazia', text: '' },
    ]);
  });

  it('docx: parágrafos', () => {
    const z = zipSync({ 'word/document.xml': strToU8('<w:document><w:body><w:p><w:pPr><w:pStyle w:val="x"/></w:pPr><w:r><w:t>Pro</w:t></w:r><w:r><w:t>cedimento</w:t><w:tab/><w:t>1</w:t></w:r></w:p><w:p/><w:p><w:r><w:t>Fim</w:t></w:r></w:p></w:body></w:document>') });
    expect(docxSegments(z)[0].text).toBe('Procedimento 1\nFim');
  });

  it('texto em ANSI e UTF-8', () => {
    expect(decodeText(new Uint8Array([0x61, 0xe7, 0xe3, 0x6f]))).toBe('ação');
    expect(decodeText(strToU8('ação'))).toBe('ação');
  });
});

describe('modelo para e-mail', () => {
  const sig = { path: 's', name: 'S', isDefault: true, withLogo: true, text: 'Nome\nCargo' };
  it('assinatura no lugar do campo, texto escapado', () => {
    const r = emailBody(`Olá <a>\nlinha\n\n${SIGNATURE_SLOT}\n`, sig, '<table>S</table>');
    expect(r.html).toContain('<div>Olá &lt;a&gt;<br>linha<br></div><table>S</table></div>');
    expect(r.plain).toBe('Olá <a>\nlinha\n\nNome\nCargo\n');
  });
  it('sem o campo, a assinatura vai no fim; sem assinatura, só o texto', () => {
    expect(emailBody('Oi\n', sig, '<table>S</table>').plain).toBe('Oi\n\nNome\nCargo');
    expect(emailBody('Oi\n', undefined, '').html).toContain('<div>Oi</div></div>');
  });
});
