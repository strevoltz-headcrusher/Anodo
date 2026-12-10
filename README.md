# Ânodo

Notas, modelos, agenda e artefatos num lugar só. App para Windows (depois web) com a identidade AM TECH, toda configurável para whitelabel.

## Fase 1 (esta versão): Notas + Modelos

- **Pasta de notas** em qualquer lugar do PC, de preferência dentro do Google Drive. As notas são arquivos `.md` e `.txt` comuns.
- **Salva sozinho** enquanto você digita, com gravação segura (nunca deixa um arquivo pela metade).
- **Editor visual** que salva em Markdown: títulos, listas, tarefas e **blocos de comando com botão Copiar**.
- **.txt antigos** abrem como texto puro, sem alterar nada, com opção de converter para `.md`. Arquivos em ANSI (Bloco de Notas antigo) são lidos corretamente.
- **Importar pasta** de `.txt` antigos (copia, não apaga a origem e não sobrescreve nada).
- **Diário automático**: `Diário/AAAA/MM/AAAA-MM-DD.md`, criado ao abrir o app.
- **Busca em tudo** (Ctrl+K), sem diferenciar acentos e maiúsculas.
- **Nova nota de qualquer lugar do Windows**: Ctrl+Alt+N.
- **Modelos com variáveis**: `{{cliente}}`, `{{protocolo}}`… e automáticas `{{saudacao}}`, `{{data}}`, `{{hora}}`, `{{dia_semana}}`, `{{assinatura}}`. Copiar, copiar e salvar no diário, ou criar nota. Mais usados aparecem primeiro.
- **Assinaturas** em texto puro e em versão com logo para e-mail.
- **Aparência**: nome do app, subtítulo, logos, cores, tema claro/escuro e tela inicial. Fica em `.anodo/tema.json` dentro da pasta de notas.

Ainda não fazem parte desta fase: captura de tela (fase 2), artefatos e cartões de comando (fase 4), agenda Google (fase 5), cofre (fase 6).

## Onde ficam os arquivos

```
Pasta de notas/
├─ Diário/2026/12/2026-12-10.md
├─ Entrada/                 notas rápidas (Ctrl+Alt+N)
├─ Importados/              .txt antigos importados
├─ Clientes/…               suas pastas
└─ .anodo/
   ├─ modelos/*.md          um arquivo por modelo
   ├─ assinaturas/*.md      um arquivo por assinatura
   └─ tema.json             aparência e marca
```

## Instalar no Windows

A cada envio para `main`, o GitHub Actions gera o instalador. Em **Actions › Instalador Windows › (última execução) › Artifacts**, baixe `Anodo-instalador-windows` e rode o `.exe`.

## Desenvolvimento

Requisitos: Node 22, Rust estável e, no Windows, WebView2 (já vem no Windows 11).

```bash
npm install
npm run dev          # só a interface no navegador, com notas de exemplo em memória
npm run tauri dev    # app completo
npm test             # testes da lógica (modelos, diário, busca, tema)
cargo test --manifest-path src-tauri/Cargo.toml   # testes do acesso a arquivos
npm run tauri build  # instalador
```

Estrutura:

- `src/lib/` regras do app (pasta de notas, diário, modelos, busca, tema), sem depender do Windows, para reaproveitar na versão web.
- `src/components/` telas.
- `src-tauri/` lado nativo: só leitura e gravação de arquivos, com proteção contra caminhos fora da pasta.
