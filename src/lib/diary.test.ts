import { describe, expect, it } from 'vitest';
import { MemoryStorage } from './storage';
import { DIARY_CONFIG_PATH, carriedTask, diaryDays, ensureDiary, insertTasks, openTasks, renderDiaryTemplate } from './diary';
import { diaryDateOf } from './vault';

const day = (d: number, h = 8) => new Date(2026, 11, d, h);

describe('diário', () => {
  it('modelo do diário com as automáticas e título com maiúscula', () => {
    expect(renderDiaryTemplate('# {{dia_semana}}, {{data}}\n\n{{saudacao}}!', day(18, 9))).toBe('# Sexta-feira, 18/12/2026\n\nBom dia!');
  });

  it('reconhece só notas do diário', () => {
    expect(diaryDateOf('Diário/2026/12/2026-12-18.md')).toEqual(new Date(2026, 11, 18));
    expect(diaryDateOf('Diário/2026/11/2026-12-18.md')).toBeNull();
    expect(diaryDateOf('Clientes/2026-12-18.md')).toBeNull();
  });

  it('acha as tarefas não marcadas e marca de onde vieram', () => {
    const md = '# Dia\n\n## Tarefas\n\n- [ ] Trocar ONT\n- [x] Feito\n  - [ ] Subtarefa\n\n- item comum\nTexto livre';
    expect(openTasks(md)).toEqual(['Trocar ONT', 'Subtarefa']);
    expect(carriedTask('Trocar ONT', day(17))).toBe('Trocar ONT (de 17/12)');
    expect(carriedTask('Trocar ONT (de 15/12)', day(17))).toBe('Trocar ONT (de 15/12)');
  });

  it('coloca as tarefas na seção certa ou cria a seção', () => {
    expect(insertTasks('# D\n\n## Tarefas\n\n## Anotações\n', 'tarefas', ['A', 'B'])).toBe('# D\n\n## Tarefas\n\n- [ ] A\n- [ ] B\n\n## Anotações\n');
    expect(insertTasks('# D\n', 'Pendências', ['A'])).toBe('# D\n\n## Pendências\n\n- [ ] A\n');
  });

  it('dia novo leva as tarefas pendentes da última nota (pulando o fim de semana)', async () => {
    const s = new MemoryStorage({
      'Diário/2026/12/2026-12-17.md': '# Quinta\n\n## Tarefas\n\n- [ ] Trocar ONT\n- [x] Ligar fornecedor\n\n## Anotações\n\nReunião às 10h\n',
      'Diário/2026/12/2026-12-10.md': '# Antiga\n\n- [ ] Não deve vir\n',
    });
    const p = await ensureDiary(s, day(21), day(21));
    expect(await s.read(p)).toBe('# Segunda-feira, 21/12/2026\n\n## Tarefas\n\n- [ ] Trocar ONT (de 17/12)\n\n## Anotações\n');
    expect(await s.read('Diário/2026/12/2026-12-17.md')).toContain('- [ ] Trocar ONT');
    expect(diaryDays(await s.list())).toEqual(['2026-12-10', '2026-12-17', '2026-12-21']);
  });

  it('respeita as configurações: modelo próprio e sem levar tarefas; dia passado não leva tarefas', async () => {
    const s = new MemoryStorage({
      'Diário/2026/12/2026-12-17.md': '- [ ] Pendente\n',
      [DIARY_CONFIG_PATH]: JSON.stringify({ template: '# {{data}}\n\n## Visitas\n', carryTasks: false, tasksSection: 'Visitas' }),
    });
    expect(await s.read(await ensureDiary(s, day(18), day(18)))).toBe('# 18/12/2026\n\n## Visitas\n');
    await s.write(DIARY_CONFIG_PATH, '{}');
    expect(await s.read(await ensureDiary(s, day(16), day(18)))).toBe('# Quarta-feira, 16/12/2026\n\n## Tarefas\n\n## Anotações\n');
  });
});
