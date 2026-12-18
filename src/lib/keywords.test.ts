import { describe, expect, it } from 'vitest';
import { initialValues, missingRequired, renderTemplate, templateFields, toggleChecklist } from './keywords';
import { EXAMPLE_TEMPLATES, KEYWORD_FIELDS, KEYWORD_TWEAKS } from './keywordHelp';

const now = new Date(2026, 11, 18, 11, 4);

describe('keywords novas da 0.3', () => {
  it('data e hora: {@@x=agora} já vem preenchido e sai como dd/mm/aaaa às hh:mm', () => {
    const [f] = templateFields('Aberto em {@@abertura=agora}');
    expect(f).toMatchObject({ name: 'abertura', type: 'datahora' });
    const v = initialValues([f], now);
    expect(v.abertura).toBe('2026-12-18T11:04');
    expect(renderTemplate('Aberto em {@@abertura=agora}', v, now)).toBe('Aberto em 18/12/2026 às 11:04');
  });

  it('{@x} continua sendo data e não confunde com {@@x}', () => {
    expect(templateFields('{@visita} {@@inicio}').map((f) => f.type)).toEqual(['data', 'datahora']);
  });

  it('checklist: várias caixas, sai só a lista das marcadas, na ordem das opções', () => {
    const body = 'Materiais:\n{[materiais: ONT | Roteador | Fonte]}\nFim';
    const [f] = templateFields(body);
    expect(f).toMatchObject({ type: 'checklist', options: ['ONT', 'Roteador', 'Fonte'] });
    let v = toggleChecklist(f, '', 'Fonte');
    v = toggleChecklist(f, v, 'ONT');
    expect(renderTemplate(body, { materiais: v }, now)).toBe('Materiais:\n- ONT\n- Fonte\nFim');
    expect(renderTemplate(body, { materiais: toggleChecklist(f, v, 'ONT') }, now)).toBe('Materiais:\n- Fonte\nFim');
    expect(renderTemplate(body, {}, now)).toBe('Materiais:\n\nFim');
  });

  it('caixa única sem barra continua igual', () => {
    expect(templateFields('{[urgente: URGENTE - ]}')[0]).toMatchObject({ type: 'caixa', checkedText: 'URGENTE - ' });
  });

  it('checklist obrigatória bloqueia até marcar uma', () => {
    const fields = templateFields('{[!itens: A | B]}');
    expect(missingRequired(fields, { itens: '' })).toHaveLength(1);
    expect(missingRequired(fields, { itens: 'A' })).toHaveLength(0);
  });

  it('todos os exemplos da Ajuda são válidos e sem campo quebrado', () => {
    for (const k of [...KEYWORD_FIELDS, ...KEYWORD_TWEAKS]) expect(templateFields(k.snippet).length, k.title).toBe(1);
    for (const t of EXAMPLE_TEMPLATES) {
      expect(templateFields(t.body).length, t.name).toBeGreaterThan(0);
      // Nenhuma chave sobra no texto final: toda marcação foi reconhecida.
      expect(renderTemplate(t.body, {}, now), t.name).not.toMatch(/[{}]/);
    }
  });
});
