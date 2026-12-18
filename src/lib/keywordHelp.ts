// Conteúdo da Ajuda de keywords: explicação simples de cada keyword e modelos
// de exemplo para servir de base. Tudo com dados fictícios.

export interface KeywordHelpItem {
  title: string;
  /** O que faz, numa frase simples. */
  what: string;
  /** Trecho que o botão Inserir coloca no modelo (e que a miniatura testa). */
  snippet: string;
  /** Quando usar. */
  example: string;
}

export const KEYWORD_FIELDS: KeywordHelpItem[] = [
  { title: 'Texto curto', what: 'Uma caixa de uma linha para escrever.', snippet: '{{cliente}}', example: 'Nome do cliente, protocolo, endereço.' },
  { title: 'Texto longo', what: 'Uma caixa grande, com várias linhas.', snippet: '{{{descricao}}}', example: 'Descrição do problema, observações.' },
  { title: 'Número', what: 'Só aceita números (inclusive negativos e com vírgula).', snippet: '{#clientes_afetados}', example: 'Quantidade de clientes, potência em dBm.' },
  { title: 'Lista de opções', what: 'Você escolhe uma opção. Separe as opções com uma barra |.', snippet: '{(tipo: Rompimento | Atenuação | Sem sinal)}', example: 'Tipo de ocorrência, prioridade, prazo.' },
  { title: 'Caixa de marcar', what: 'Uma caixinha. Marcada, coloca o texto depois dos dois-pontos; desmarcada, não coloca nada.', snippet: '{[urgente: URGENTE - ]}', example: 'Marcar urgência, acrescentar um aviso.' },
  { title: 'Checklist', what: 'Várias caixinhas. No texto sai a lista só com as que você marcou.', snippet: '{[itens: Fibra | ONT | Fonte | Roteador]}', example: 'Materiais usados, itens verificados.' },
  { title: 'Data', what: 'Abre um calendário. Com =hoje já vem com o dia de hoje.', snippet: '{@data_visita=hoje}', example: 'Data da visita, prazo.' },
  { title: 'Data e hora', what: 'Dia e horário. Com =agora já vem com o momento atual.', snippet: '{@@abertura=agora}', example: 'Hora da abertura do chamado, hora da queda.' },
];

export const KEYWORD_TWEAKS: KeywordHelpItem[] = [
  { title: 'Obrigatório', what: 'Com ! antes do nome, o botão Copiar só libera depois de preencher.', snippet: '{{!protocolo}}', example: 'Campos que não podem faltar.' },
  { title: 'Valor que já vem', what: 'Com = depois do nome, o campo já vem preenchido (dá para trocar).', snippet: '{{cidade=Rio de Janeiro}}', example: 'Quando quase sempre é o mesmo valor.' },
  { title: 'Dica no campo', what: 'Com ? depois do nome, aparece um texto cinza dentro do campo para lembrar o formato.', snippet: '{{porta ? ex: 1/1/3/7}}', example: 'Formatos fáceis de esquecer.' },
];

export const KEYWORD_AUTOS: KeywordHelpItem[] = [
  { title: 'Saudação', what: 'Bom dia, Boa tarde ou Boa noite, pelo horário.', snippet: '{{saudacao}}', example: 'Começo de mensagens.' },
  { title: 'Data de hoje', what: 'O dia de hoje, como 18/12/2026.', snippet: '{{data}}', example: '' },
  { title: 'Hora de agora', what: 'O horário atual, como 14:05.', snippet: '{{hora}}', example: '' },
  { title: 'Dia da semana', what: 'Segunda-feira, terça-feira…', snippet: '{{dia_semana}}', example: '' },
  { title: 'Assinatura', what: 'A assinatura escolhida no formulário.', snippet: '{{assinatura}}', example: 'Fim de e-mails e mensagens.' },
];

export interface ExampleTemplate {
  name: string;
  description: string;
  body: string;
}

export const EXAMPLE_TEMPLATES: ExampleTemplate[] = [
  {
    name: 'Abertura de chamado',
    description: 'Chamado completo com tipo, urgência, clientes afetados e horário.',
    body: `{{saudacao}}, equipe {{empresa=Provedor Exemplo}}.

{[urgente: URGENTE - ]}Abertura de chamado {{!protocolo ? ex: 2026-0001}}
Tipo: {(tipo: Rompimento | Atenuação | Sem sinal | Manutenção)}
Local: {{endereco ? rua, número e bairro}}
Clientes afetados: {#clientes_afetados}
Aberto em: {@@abertura=agora}

Descrição:
{{{descricao}}}

{{assinatura}}`,
  },
  {
    name: 'Bom dia da equipe',
    description: 'Mensagem do começo do dia com a agenda.',
    body: `{{saudacao}}, pessoal! Hoje é {{dia_semana}}, {{data}}.

Agenda de hoje:
{{{agenda}}}

Qualquer coisa, estou à disposição.`,
  },
  {
    name: 'Relatório de visita técnica',
    description: 'O que foi verificado e feito na visita.',
    body: `Relatório de visita - {{!cliente}}
Data: {@visita=hoje}
Serviço: {(servico: Instalação | Manutenção | Retirada de equipamento)}

Itens verificados:
{[verificado: Sinal da ONT | Cabo drop | Fonte | Wi-Fi]}

Observações:
{{{observacoes}}}

{{assinatura}}`,
  },
  {
    name: 'Checklist de instalação',
    description: 'Materiais usados e potência medida.',
    body: `Instalação - {{!cliente}}
Início: {@@inicio=agora}

Materiais usados:
{[materiais: ONT | Roteador | Cabo drop | Conectores | Fonte]}

Potência medida: {#potencia ? em dBm, ex: -19} dBm
{[orientado: Cliente orientado sobre o uso do Wi-Fi.]}`,
  },
  {
    name: 'Resposta de retorno',
    description: 'Resposta curta confirmando o pedido e o prazo.',
    body: `{{saudacao}}, {{nome}}!

Recebemos a sua solicitação {{protocolo}}. O retorno será {(prazo: hoje | até amanhã | em até 48 horas)}.

Obrigado pelo contato.
{{assinatura}}`,
  },
];
