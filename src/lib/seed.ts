import { addDays } from './calendar';
import { dueText } from './dueTasks';
import { APP_DIR } from './vault';

// Conteúdo inicial que o Ânodo cria numa pasta nova. Os modelos são
// exemplos genéricos.

export const STARTER_FILES: Record<string, string> = {
  [`${APP_DIR}/modelos/Bom dia (equipe).md`]: `---
nome: Bom dia (equipe)
atalho: ;bd
usos: 0
---
{{saudacao}}, pessoal! Seguem as pendências de hoje ({{data}}):

{{{pendencias}}}
`,
  [`${APP_DIR}/modelos/Abertura de OS.md`]: `---
nome: Abertura de OS (exemplo)
atalho: ;os
usos: 0
---
{[urgente: URGENTE - ]}{{saudacao}}, equipe {{!cliente}}.

Solicito abertura de OS {(tipo: corretiva | preventiva | instalação)}, protocolo {{!protocolo}}, porta {{porta ? ex: 1/1/3/7}}, endereço {{endereço}}.
Clientes afetados: {#clientes_afetados}. Visita prevista para {@data_visita=hoje}.

Observações:
{{{observacoes}}}

{{assinatura}}
`,
  [`${APP_DIR}/assinaturas/Padrão.md`]: `---
nome: Padrão
padrao: sim
logo: sim
---
Seu nome
Sua empresa · Seu cargo
`,
  [`${APP_DIR}/assinaturas/Curta.md`]: `---
nome: Curta (WhatsApp)
padrao: nao
logo: nao
---
Seu nome · Sua empresa
`,
  ['Comandos ONT e OLT/Nokia ISAM - consultas.md']: `# Nokia ISAM - consultas

Kit inicial de comandos (confira antes de usar no seu ambiente).

Status das ONTs de uma porta PON:

\`\`\`
show equipment ont status pon 1/1/3/7
\`\`\`

Potência óptica de uma ONT:

\`\`\`
show equipment ont optics 1/1/3/7/12
\`\`\`
`,
};

/** Kit de cartões de comando: só consultas, nada que mude a configuração. */
export const STARTER_CARDS: Record<string, string> = {
  [`${APP_DIR}/comandos/Status das ONTs de uma PON.md`]: `---
nome: Status das ONTs de uma PON
equipamento: Nokia ISAM
etiquetas: ONT, status
usos: 0
---
Lista as ONTs da porta, com serial, estado e sinal.

\`\`\`
show equipment ont status pon {{!porta_PON ? ex: 1/1/3/7}}
\`\`\`
`,
  [`${APP_DIR}/comandos/Sinal óptico da ONT.md`]: `---
nome: Sinal óptico da ONT
equipamento: Nokia ISAM
etiquetas: ONT, sinal
usos: 0
---
Leituras ópticas de uma ONT.

\`\`\`
show equipment ont optics {{!porta_PON ? ex: 1/1/3/7}}/{{!ONT ? ex: 12}}
\`\`\`
`,
  [`${APP_DIR}/comandos/Achar ONT pelo serial.md`]: `---
nome: Achar ONT pelo serial
equipamento: Nokia ISAM
etiquetas: ONT, serial
usos: 0
---
Mostra em que porta está a ONT com este serial. Digite o serial como a OLT mostra.

\`\`\`
show equipment ont interface | match exact:{{!serial}}
\`\`\`
`,
  [`${APP_DIR}/comandos/ONTs sem cadastro.md`]: `---
nome: ONTs sem cadastro
equipamento: Nokia ISAM
etiquetas: ONT, serial
usos: 0
---
ONTs que a OLT enxerga na fibra e que ainda não foram cadastradas.

\`\`\`
show pon unprovision-onu
\`\`\`
`,
  [`${APP_DIR}/comandos/Diagnóstico completo da ONT.md`]: `---
nome: Diagnóstico completo da ONT
equipamento: Nokia ISAM
etiquetas: ONT, sinal, diagnóstico
usos: 0
---
Quatro consultas para o atendimento de um cliente. A porta LAN considerada é a 1/1.

## Dados da ONT

\`\`\`
show equipment ont interface {{!porta_PON ? ex: 1/1/3/7}}/{{!ONT ? ex: 12}} detail
\`\`\`

## Sinal óptico

\`\`\`
show equipment ont optics {{!porta_PON ? ex: 1/1/3/7}}/{{!ONT ? ex: 12}}
\`\`\`

## Link da porta LAN

\`\`\`
show ethernet ont operational-data {{!porta_PON ? ex: 1/1/3/7}}/{{!ONT ? ex: 12}}/1/1
\`\`\`

## MACs aprendidos

\`\`\`
show vlan bridge-port-fdb {{!porta_PON ? ex: 1/1/3/7}}/{{!ONT ? ex: 12}}/1/1
\`\`\`
`,
  [`${APP_DIR}/comandos/Alarmes atuais.md`]: `---
nome: Alarmes atuais
equipamento: Nokia ISAM
etiquetas: alarme
usos: 0
---
Alarmes ativos na OLT.

\`\`\`
show alarm current table
\`\`\`
`,
  [`${APP_DIR}/comandos/Placas e transceptores.md`]: `---
nome: Placas e transceptores
equipamento: Nokia ISAM
etiquetas: OLT, inventário
usos: 0
---
O que está instalado na OLT.

## Placas

\`\`\`
show equipment slot
\`\`\`

## Transceptores

\`\`\`
show equipment transceiver-inventory
\`\`\`
`,
};

/**
 * Exemplos da versão 0.1, identificados pela impressão digital do conteúdo.
 * Se ainda estiverem intactos, a 0.2 manda para a Lixeira e cria os novos.
 */
export const LEGACY_STARTER_HASHES: ReadonlySet<string> = new Set(['00f054bb', 'ce476270', 'e8b7c28f', '36bb506e']);

/** Sobe quando os exemplos mudam. */
export const STARTER_VERSION = 3;

const demoDue = (n: number) => dueText(addDays(new Date(), n));

/** Notas de exemplo para a demonstração no navegador. */
export const DEMO_FILES: Record<string, string> = {
  ...STARTER_FILES,
  ...STARTER_CARDS,
  'Artefatos/Plano de portas.csv': 'porta;cto;observacao\n1/1/3/7;CTO 12;atenuada\n1/1/3/8;CTO 14;ok\n',
  'Clientes/Cliente Exemplo/Abertura OS 1234 - rompimento.md': `# Abertura OS 1234 - rompimento

Boa tarde, equipe do Cliente Exemplo. Solicito abertura de OS corretiva para a porta **1/1/3/7**, com 32 clientes sem sinal desde 16:10.

- CEO HUB Centro, cabo de 48 FO
- Atenuação na CTO 12 acima de -27 dBm

\`\`\`
show equipment ont status pon 1/1/3/7
\`\`\`
`,
  'Clientes/Cliente Exemplo/Contatos técnicos.md': '# Contatos técnicos\n\n- NOC: [preencher]\n',
  'Clientes/Outro Cliente/Reunião.md': `# Reunião\n\n- [ ] Enviar a pauta ${demoDue(0)}\n- [ ] Atualizar a planilha de coleta ${demoDue(3)}\n- [ ] Cobrar o orçamento ${demoDue(-2)}\n- [x] Conferir atenuação da CTO 12 ${demoDue(0)}\n`,
  'Pessoal/Ideias.md': '# Ideias\n\n',
  'Importados/bloco antigo.txt': 'texto antigo do bloco de notas\nlogin: (mover para o cofre)\n',
};
