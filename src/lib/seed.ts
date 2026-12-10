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

/**
 * Exemplos da versão 0.1, identificados pela impressão digital do conteúdo.
 * Se ainda estiverem intactos, a 0.2 manda para a Lixeira e cria os novos.
 */
export const LEGACY_STARTER_HASHES: ReadonlySet<string> = new Set(['00f054bb', 'ce476270', 'e8b7c28f', '36bb506e']);

/** Sobe quando os exemplos mudam. */
export const STARTER_VERSION = 2;

/** Notas de exemplo para a demonstração no navegador. */
export const DEMO_FILES: Record<string, string> = {
  ...STARTER_FILES,
  'Clientes/Cliente Exemplo/Abertura OS 1234 - rompimento.md': `# Abertura OS 1234 - rompimento

Boa tarde, equipe do Cliente Exemplo. Solicito abertura de OS corretiva para a porta **1/1/3/7**, com 32 clientes sem sinal desde 16:10.

- CEO HUB Centro, cabo de 48 FO
- Atenuação na CTO 12 acima de -27 dBm

\`\`\`
show equipment ont status pon 1/1/3/7
\`\`\`
`,
  'Clientes/Cliente Exemplo/Contatos técnicos.md': '# Contatos técnicos\n\n- NOC: [preencher]\n',
  'Clientes/Outro Cliente/Reunião.md': '# Reunião\n\n- [ ] Pauta\n',
  'Pessoal/Ideias.md': '# Ideias\n\n',
  'Importados/bloco antigo.txt': 'texto antigo do bloco de notas\nlogin: (mover para o cofre)\n',
};
