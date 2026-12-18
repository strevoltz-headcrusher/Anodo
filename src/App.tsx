import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MemoryStorage, type Storage } from './lib/storage';
import { DEMO_FILES } from './lib/seed';
import { TauriStorage, isTauri } from './lib/tauriStorage';
import { themeCssVars, type Theme } from './lib/theme';
import { useVault } from './lib/useVault';
import { IMPORT_DIR, INBOX_DIR, createNote, diaryDateOf } from './lib/vault';
import { ensureDiary } from './lib/diary';
import { AppearanceView } from './components/AppearanceView';
import { NotesView } from './components/NotesView';
import { SearchPalette } from './components/SearchPalette';
import { Sidebar, type View } from './components/Sidebar';
import { SignaturesView } from './components/SignaturesView';
import { TemplatesView } from './components/TemplatesView';
import defaultLogo from './assets/logo-am-branco.png';

const ROOT_KEY = 'anodo.pasta';
const LAST_KEY = 'anodo.ultimaNota';

async function pickFolder(title: string): Promise<string | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ directory: true, multiple: false, title });
  return typeof r === 'string' ? r : null;
}

export default function App() {
  const desktop = isTauri();
  const [root, setRoot] = useState<string | null>(() => (desktop ? localStorage.getItem(ROOT_KEY) : 'demo'));

  const choose = async () => {
    const r = await pickFolder('Escolha a pasta de notas (por exemplo, dentro do Google Drive)');
    if (r) {
      localStorage.setItem(ROOT_KEY, r);
      setRoot(r);
    }
  };

  if (!root) return <Welcome onChoose={() => void choose()} />;
  return <Workspace key={root} root={root} desktop={desktop} onChangeFolder={desktop ? () => void choose() : undefined} />;
}

function Welcome({ onChoose }: { onChoose: () => void }) {
  return (
    <div className="welcome">
      <div className="welcome-card">
        <div className="welcome-logo">
          <img src={defaultLogo} alt="" />
        </div>
        <h1>Bem-vindo ao Ânodo</h1>
        <p>
          Escolha a pasta onde ficarão as suas notas. O ideal é uma pasta dentro do Google Drive (por exemplo <b>G:\Meu Drive\Anodo</b>), assim tudo
          tem cópia na nuvem desde o primeiro dia.
        </p>
        <p className="muted small">As notas são arquivos .md e .txt comuns: você continua podendo abrir em qualquer programa.</p>
        <button className="primary big" onClick={onChoose}>
          Escolher pasta de notas
        </button>
      </div>
    </div>
  );
}

function Workspace({ root, desktop, onChangeFolder }: { root: string; desktop: boolean; onChangeFolder?: () => void }) {
  const storage: Storage = useMemo(() => (desktop ? new TauriStorage(root) : new MemoryStorage(DEMO_FILES)), [desktop, root]);
  const vault = useVault(storage);
  const [view, setView] = useState<View>('notas');
  const [openPath, setOpenPath] = useState<string | null>(null);
  const [fresh, setFresh] = useState<string | null>(null); // nota recém-criada: foca o título
  const [searching, setSearching] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [preview, setPreview] = useState<Theme | null>(null);
  const started = useRef(false);

  const theme = preview ?? vault.theme;
  const notify = useCallback((msg: string, ms = 2500) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), ms);
  }, []);

  const open = useCallback((path: string | null) => {
    setOpenPath(path);
    setView('notas');
    setSearching(false);
    if (path) localStorage.setItem(LAST_KEY, path);
  }, []);

  const openDiary = useCallback(async () => {
    const p = await ensureDiary(storage);
    await vault.refresh();
    open(p);
    setView('diario');
  }, [storage, vault, open]);

  const newNote = useCallback(
    async (dir: string = INBOX_DIR) => {
      const p = await createNote(storage, dir);
      await vault.refresh();
      open(p);
      setFresh(p);
    },
    [storage, vault, open],
  );

  const importOld = useCallback(async () => {
    const src = await pickFolder('Escolha a pasta com os .txt antigos (nada será apagado)');
    if (!src) return;
    const n = await storage.importFolder(src, IMPORT_DIR);
    await vault.refresh();
    notify(`${n} arquivo(s) importado(s) para a pasta ${IMPORT_DIR}`);
  }, [storage, vault, notify]);

  // Avisos da pasta (ex.: modelos de exemplo atualizados).
  useEffect(() => {
    if (!vault.notice) return;
    notify(vault.notice, 8000);
    vault.clearNotice();
  }, [vault.notice, vault, notify]);

  // Tela inicial conforme a configuração de Aparência.
  useEffect(() => {
    if (vault.loading || started.current) return;
    started.current = true;
    const last = localStorage.getItem(LAST_KEY);
    if (vault.theme.openOnStart === 'diario') {
      void openDiary();
      return;
    }
    // A nota do dia nasce sozinha mesmo quando o app abre em outra tela.
    void ensureDiary(storage).then(() => vault.refresh());
    if (vault.theme.openOnStart === 'modelos') setView('modelos');
    else if (vault.theme.openOnStart === 'ultima' && last && vault.entries.some((e) => e.path === last)) open(last);
  }, [vault.loading, vault.theme.openOnStart, vault.entries, open, openDiary, storage, vault]);

  // Virada do dia com o app aberto: cria a nota nova e, se o diário de ontem estava na tela, passa para ela.
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;
  const refresh = vault.refresh;
  const dayRef = useRef(new Date().toDateString());
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = new Date();
      if (now.toDateString() === dayRef.current) return;
      dayRef.current = now.toDateString();
      void ensureDiary(storage, now).then(async (p) => {
        await refresh();
        const showing = openPathRef.current;
        if (showing && diaryDateOf(showing) && showing !== p) open(p);
      });
    }, 30_000);
    return () => window.clearInterval(t);
  }, [storage, refresh, open]);

  // Atalhos dentro do app.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearching(true);
      }
      if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'n' && !desktop) {
        e.preventDefault();
        void newNote();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [newNote, desktop]);

  // Ctrl+Alt+N em qualquer lugar do Windows: traz o Ânodo e abre uma nota nova em Entrada.
  const newNoteRef = useRef(newNote);
  newNoteRef.current = newNote;
  useEffect(() => {
    if (!desktop) return;
    let cancelled = false;
    const KEY = 'CommandOrControl+Alt+N';
    void (async () => {
      const gs = await import('@tauri-apps/plugin-global-shortcut');
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      if (cancelled || (await gs.isRegistered(KEY))) return;
      await gs.register(KEY, async (ev) => {
        if (ev.state !== 'Pressed') return;
        const w = getCurrentWindow();
        await w.unminimize();
        await w.show();
        await w.setFocus();
        await newNoteRef.current();
      });
    })().catch((e) => notify(`Atalho Ctrl+Alt+N indisponível: ${String(e)}`));
    return () => {
      cancelled = true;
      void import('@tauri-apps/plugin-global-shortcut').then((gs) => gs.unregister(KEY)).catch(() => undefined);
    };
  }, [desktop, notify]);

  const prefersDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const cssVars = themeCssVars(theme, prefersDark) as React.CSSProperties;

  const goView = (v: View) => {
    if (v !== 'config') setPreview(null); // saiu da Aparência sem salvar: volta ao tema salvo
    if (v === 'diario') void openDiary();
    else setView(v);
  };

  return (
    <div className="app" style={cssVars}>
      <Sidebar
        theme={theme}
        view={view}
        onView={goView}
        onNewNote={() => void newNote()}
        onSearch={() => setSearching(true)}
        folder={desktop ? root : 'Notas de exemplo (navegador)'}
        synced={desktop}
      />
      <main className="main">
        {vault.error && <div className="error-box">Problema ao ler a pasta de notas: {vault.error}</div>}
        {(view === 'notas' || view === 'diario') && (
          <NotesView
            vault={vault}
            openPath={openPath}
            onOpen={open}
            onNewNote={(d) => void newNote(d)}
            focusTitle={fresh !== null && fresh === openPath}
            notify={notify}
            onImport={() => void importOld()}
            onOpenDiary={() => void openDiary()}
            canImport={desktop}
          />
        )}
        {view === 'modelos' && <TemplatesView vault={vault} onOpenNote={open} notify={notify} />}
        {view === 'assinaturas' && <SignaturesView vault={vault} notify={notify} />}
        {view === 'config' && (
          <AppearanceView
            theme={vault.theme}
            onPreview={setPreview}
            onSave={async (t) => {
              await vault.saveTheme(t);
              setPreview(null);
            }}
            folder={desktop ? root : 'Notas de exemplo (navegador)'}
            onChangeFolder={onChangeFolder}
            notify={notify}
            storage={storage}
          />
        )}
        {(view === 'agenda' || view === 'artefatos' || view === 'capturas' || view === 'cofre') && <ComingSoon view={view} />}
      </main>
      {searching && <SearchPalette search={vault.search} onOpen={open} onClose={() => setSearching(false)} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

const SOON: Record<string, { title: string; phase: string; text: string }> = {
  capturas: { title: 'Captura e anotação', phase: 'Fase 2', text: 'Print Screen abre a captura; marque com círculos, setas e texto e salve na nota do dia.' },
  artefatos: { title: 'Artefatos', phase: 'Fase 4', text: 'Biblioteca de PDFs, planilhas e diagramas, e cartões de comando com o kit Nokia.' },
  agenda: { title: 'Agenda', phase: 'Fase 5', text: 'Google Agenda integrado, com eventos ligados às notas e lembretes no Windows.' },
  cofre: { title: 'Cofre', phase: 'Fase 6', text: 'Logins e senhas criptografados, com senha mestra e Windows Hello.' },
};

function ComingSoon({ view }: { view: string }) {
  const s = SOON[view];
  return (
    <div className="page">
      <div className="empty">
        <span className="pill">{s.phase}</span>
        <h1>{s.title}</h1>
        <p>{s.text}</p>
        <p className="muted small">Este módulo entra numa próxima fase do roadmap.</p>
      </div>
    </div>
  );
}
