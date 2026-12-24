import { useState } from 'react';
import { parseClientFile } from '../lib/calendar';
import type { Agenda } from '../lib/useAgenda';

const PERSONAL = 'https://console.cloud.google.com/auth/overview/personal';
const API = 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com';

/** Primeira conexão: criar o acesso na conta Google (uma vez) e autorizar neste PC. */
export function AgendaConnect({ agenda, notify }: { agenda: Agenda; notify: (msg: string, ms?: number) => void }) {
  const [id, setId] = useState('');
  const [secret, setSecret] = useState('');
  const [again, setAgain] = useState(false);
  const { phase, hasClient, problem } = agenda;
  const waiting = phase === 'conectando';
  const open = (url: string) => void agenda.openLink(url).catch((e) => notify(String(e), 6000));

  const pick = async (f: File | undefined) => {
    if (!f) return;
    try {
      const c = parseClientFile(await f.text());
      setId(c.id);
      setSecret(c.secret);
    } catch (e) {
      notify(String(e instanceof Error ? e.message : e), 8000);
    }
  };

  if (waiting) {
    return (
      <section className="box ag-connect" aria-live="polite">
        <h2>Autorize no navegador</h2>
        <p>O Google abriu uma página no seu navegador. Escolha a conta da sua agenda e aceite todas as permissões. Esta tela muda sozinha quando terminar.</p>
        <div className="actions">
          <button onClick={() => void agenda.cancelConnect()}>Cancelar</button>
        </div>
      </section>
    );
  }

  const error = problem && <div className="error-box ag-error">Não foi possível conectar: {problem.message}.</div>;

  if (hasClient && !again) {
    return (
      <section className="box ag-connect">
        <h2>Conectar ao Google Agenda</h2>
        <p>O acesso já está guardado neste PC. Falta só autorizar de novo com a sua conta Google.</p>
        {error}
        <div className="actions">
          <button className="primary" onClick={() => void agenda.connect()}>
            Conectar
          </button>
          <button className="ghost" onClick={() => setAgain(true)}>
            Usar outro acesso
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="box ag-connect">
      <h2>Conectar ao Google Agenda</h2>
      <p>São quatro passos, uma vez só. O acesso é seu: criado na sua conta Google e guardado no Windows deste PC, fora da pasta de notas.</p>
      <ol className="ag-steps">
        <li>
          <strong>Crie o acesso pessoal</strong>
          <span>
            Entre com a conta Google da sua agenda. Em tipo de aplicativo, escolha <b>App para computador</b> (Desktop app), aceite os termos e clique em Continuar.
          </span>
          <button className="small" onClick={() => open(PERSONAL)}>
            Abrir a página do Google
          </button>
        </li>
        <li>
          <strong>Baixe o arquivo</strong>
          <span>
            Na janela do cliente criado, clique em <b>Fazer o download do JSON</b> (Download JSON). A chave só aparece nessa hora, então baixe antes de fechar.
          </span>
        </li>
        <li>
          <strong>Ative a Google Calendar API</strong>
          <span>Confira se o projeto no topo da página é o que você acabou de criar e clique em Ativar (Enable).</span>
          <button className="small" onClick={() => open(API)}>
            Abrir a página da API
          </button>
        </li>
        <li>
          <strong>Escolha o arquivo e conecte</strong>
          <span>O navegador abre mais uma vez para você autorizar.</span>
          <div className="actions">
            <label className="button-like">
              Escolher o arquivo JSON
              <input type="file" accept=".json,application/json" hidden onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
          </div>
          <div className="grid-2">
            <label className="field">
              ID do cliente
              <input value={id} spellCheck={false} placeholder="….apps.googleusercontent.com" onChange={(e) => setId(e.target.value)} />
            </label>
            <label className="field">
              Chave secreta
              <input type="password" value={secret} autoComplete="off" onChange={(e) => setSecret(e.target.value)} />
            </label>
          </div>
          {error}
          <div className="actions">
            <button className="primary" disabled={!id.trim() || !secret.trim()} onClick={() => void agenda.connect({ id: id.trim(), secret: secret.trim() })}>
              Conectar
            </button>
            {again && (
              <button className="ghost" onClick={() => setAgain(false)}>
                Voltar
              </button>
            )}
          </div>
        </li>
      </ol>
    </section>
  );
}
