import { APP_DIR } from './vault';

// Conteúdo inicial que o Ânodo cria numa pasta nova. Os modelos são
// exemplos provisórios: o Marcus vai trocar pelos textos reais.

export const STARTER_FILES: Record<string, string> = {
  [`${APP_DIR}/modelos/Bom dia (equipe).md`]: `---
nome: Bom dia (equipe)
atalho: ;bd
usos: 0
---
{{saudacao}}, pessoal! Seguem as pendências de hoje ({{data}}):

- {{pendencia}}
`,
  [`${APP_DIR}/modelos/Abertura de OS - NexRio.md`]: `---
nome: Abertura de OS · NexRio (exemplo)
atalho: ;osnex
usos: 0
---
{{saudacao}}, equipe {{cliente}}.

Solicito abertura de OS corretiva, protocolo {{protocolo}}, porta {{porta}}, endereço {{endereço}}.
Registro feito em {{data}} às {{hora}}.

{{assinatura}}
`,
  [`${APP_DIR}/assinaturas/Padrão AM TECH.md`]: `---
nome: Padrão AM TECH
padrao: sim
logo: sim
---
Marcus Augustus
AM TECH · Suporte técnico
`,
  [`${APP_DIR}/assinaturas/Curta.md`]: `---
nome: Curta (WhatsApp)
padrao: nao
logo: nao
---
Marcus · AM TECH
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

/** Notas de exemplo para a demonstração no navegador. */
export const DEMO_FILES: Record<string, string> = {
  ...STARTER_FILES,
  'Clientes/NexRio/Abertura OS 4471 - rompimento.md': `# Abertura OS 4471 - rompimento

Boa tarde, equipe NexRio. Solicito abertura de OS corretiva para a porta **1/1/3/7**, com 32 clientes sem sinal desde 16:10.

- CEO HUB Tijuca, cabo de 48 FO
- Atenuação na CTO 12 acima de -27 dBm

\`\`\`
show equipment ont status pon 1/1/3/7
\`\`\`
`,
  'Clientes/NexRio/Contatos técnicos.md': '# Contatos técnicos NexRio\n\n- NOC: [preencher]\n',
  'Clientes/Nosso Wi-Fi/Reunião.md': '# Reunião Nosso Wi-Fi\n\n- [ ] Pauta\n',
  'Pessoal/Ideias.md': '# Ideias\n\n',
  'Importados/bloco antigo.txt': 'texto antigo do bloco de notas\nlogin: (mover para o cofre)\n',
};
