import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MemoryStorage, type Storage } from './lib/storage';
import { DEMO_FILES } from './lib/seed';
import { TauriStorage, isTauri } from './lib/tauriStorage';
import { themeCssVars, type Theme } from './lib/theme';
import { useVault } from './lib/useVault';
import { basename } from './lib/storage';
import { IMPORT_DIR, INBOX_DIR, createNote, diaryDateOf, noteTitle } from './lib/vault';
import { ensureDiary } from './lib/diary';
import { PHONE_DIR, extOf, isImagePath, listPhoneInbox } from './lib/captures';
import { makeCardHandler, openArtifactHandler, openEventHandler, openNoteHandler } from './lib/artifactBus';
import { eidOf, type CalEvent } from './lib/calendar';
import { createEventNote, flushPendingLinks, linkInDiary } from './lib/eventNotes';
import { useAgenda } from './lib/useAgenda';
import { applyDesktopPrefs, pickExternalImage, quitApp, startCapture, takeCapture } from './lib/desktop';
import { useCaptureCenter } from './components/CaptureCenter';
import { GalleryView } from './components/GalleryView';
import { ArtifactsView, type ArtifactTarget } from './components/ArtifactsView';
import { AgendaView } from './components/AgendaView';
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
  const [target, setTarget] = useState<ArtifactTarget | null>(null); // o que abrir em Artefatos
  const started = useRef(false);

  const theme = preview ?? vault.theme;
  const notify = useCallback((msg: string, ms = 2500) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), ms);
  }, []);

  // ----- Captura e imagens -----
  const capture = useCaptureCenter({ vault, notify });
  const captureRef = useRef(capture);
  captureRef.current = capture;
  const phoneCount = useMemo(() => listPhoneInbox(vault.entries).length, [vault.entries]);

  const doCapture = useCallback(() => {
    window.dispatchEvent(new Event('anodo:guardar'));
    startCapture().catch((e) => notify(`Não foi possível capturar: ${String(e)}`, 6000));
  }, [notify]);

  const openImageFile = useCallback(async () => {
    try {
      if (desktop) {
        const r = await pickExternalImage();
        if (r) await captureRef.current.openBytes(r.bytes, r.ext);
        return;
      }
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.onchange = async () => {
        const f = input.files?.[0];
        if (f) await captureRef.current.openBytes(new Uint8Array(await f.arrayBuffer()), extOf(f.name) || 'png');
      };
      input.click();
    } catch (e) {
      notify(`Não foi possível abrir a imagem: ${String(e)}`, 6000);
    }
  }, [desktop, notify]);

  const open = useCallback((path: string | null) => {
    setOpenPath(path);
    setView('notas');
    setSearching(false);
    if (path) localStorage.setItem(LAST_KEY, path);
  }, []);

  // ----- Artefatos -----
  const openArtifact = useCallback((t: ArtifactTarget) => {
    setTarget(t);
    setView('artefatos');
    setSearching(false);
  }, []);
  const targetDone = useCallback(() => setTarget(null), []);
  useEffect(() => {
    openArtifactHandler.current = (path) => openArtifact({ path });
    makeCardHandler.current = (draft) => openArtifact({ draft });
    return () => {
      openArtifactHandler.current = null;
      makeCardHandler.current = null;
    };
  }, [openArtifact]);

  // ----- Agenda -----
  const agenda = useAgenda();
  const [eventTarget, setEventTarget] = useState<string | null>(null); // evento a mostrar na Agenda
  const eventTargetDone = useCallback(() => setEventTarget(null), []);
  const showEvent = useCallback((eid: string) => {
    setEventTarget(eid);
    setView('agenda');
    setSearching(false);
  }, []);
  const vaultRef = useRef(vault);
  vaultRef.current = vault;
  /** Pedidos que mexem no diário, um por vez: dois juntos gravariam um por cima do outro. */
  const diaryJobs = useRef<Promise<unknown>>(Promise.resolve());
  const diaryDeps = useMemo(() => ({ storage, rewrite: (p: string, fn: (t: string) => string) => vaultRef.current.rewriteNote(p, fn) }), [storage]);

  const createNoteFor = useCallback(
    async (e: CalEvent) => {
      const p = await createEventNote(storage, e);
      const job = diaryJobs.current.then(() => linkInDiary(diaryDeps, e, p));
      diaryJobs.current = job.catch(() => undefined);
      await job.catch((err) => notify(`A nota foi criada, mas o link no diário não: ${String(err)}`, 6000));
      await vaultRef.current.refresh();
      open(p);
      notify(`Nota "${noteTitle(p)}" criada na pasta Visitas`);
    },
    [storage, diaryDeps, open, notify],
  );

  // Links que esperavam o dia do evento: entram quando o diário do dia existe.
  const dayNow = new Date().toDateString();
  useEffect(() => {
    if (vault.loading || vault.error || agenda.phase === 'carregando') return;
    const job = diaryJobs.current.then(() =>
      flushPendingLinks(diaryDeps, agenda.allEvents, (eid) => (vaultRef.current.eventNotes.get(eid) ?? []).map((n) => n.path)),
    );
    diaryJobs.current = job.catch(() => undefined);
  }, [vault.loading, vault.error, agenda.phase, agenda.allEvents, dayNow, diaryDeps]);

  useEffect(() => {
    openEventHandler.current = showEvent;
    openNoteHandler.current = (path) => {
      const files = vaultRef.current.entries.filter((e) => e.kind === 'file');
      if (files.some((e) => e.path === path)) return open(path);
      // A nota mudou de pasta por fora do Ânodo: procura pelo nome.
      const same = files.filter((e) => basename(e.path) === basename(path) && !e.path.startsWith('.'));
      if (same.length === 1) open(same[0].path);
      else notify('A nota deste link não foi encontrada. Ela pode ter sido renomeada ou excluída.', 5000);
    };
    return () => {
      openEventHandler.current = null;
      openNoteHandler.current = null;
    };
  }, [showEvent, open, notify]);

  /** Troca o caminho da nota aberta sem mudar de tela (renomear, mover, virada do dia). */
  const follow = useCallback((path: string | null) => {
    setOpenPath(path);
    if (path) localStorage.setItem(LAST_KEY, path);
  }, []);

  const fail = useCallback((what: string) => (e: unknown) => notify(`${what}: ${String(e instanceof Error ? e.message : e)}`, 6000), [notify]);

  const openDiary = useCallback(async () => {
    try {
      const p = await ensureDiary(storage);
      await vault.refresh();
      open(p);
      setView('diario');
    } catch (e) {
      fail('Não foi possível abrir o diário')(e);
    }
  }, [storage, vault, open, fail]);

  const newNote = useCallback(
    async (dir: string = INBOX_DIR) => {
      try {
        const p = await createNote(storage, dir);
        await vault.refresh();
        open(p);
        setFresh(p);
      } catch (e) {
        fail('Não foi possível criar a nota')(e);
      }
    },
    [storage, vault, open, fail],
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
    // Ao ligar o PC o Ânodo pode abrir antes de o Google Drive montar a pasta: espera ela responder.
    if (vault.loading || vault.error || started.current) return;
    started.current = true;
    const last = localStorage.getItem(LAST_KEY);
    if (vault.theme.openOnStart === 'diario') {
      void openDiary();
      return;
    }
    // A nota do dia nasce sozinha mesmo quando o app abre em outra tela.
    void ensureDiary(storage)
      .then(() => vault.refresh())
      .catch(fail('Não foi possível criar a nota do dia'));
    if (vault.theme.openOnStart === 'modelos') setView('modelos');
    else if (vault.theme.openOnStart === 'galeria') setView('capturas');
    else if (vault.theme.openOnStart === 'ultima' && last && vault.entries.some((e) => e.path === last)) open(last);
  }, [vault.loading, vault.error, vault.theme.openOnStart, vault.entries, open, openDiary, storage, vault, fail]);

  // Virada do dia com o app aberto: cria a nota nova e, se o diário de ontem estava na tela, passa para ela.
  const openPathRef = useRef(openPath);
  openPathRef.current = openPath;
  const refresh = vault.refresh;
  const dayRef = useRef(new Date().toDateString());
  useEffect(() => {
    let turning = false;
    const t = window.setInterval(() => {
      const now = new Date();
      if (now.toDateString() === dayRef.current || turning) return;
      turning = true;
      window.dispatchEvent(new Event('anodo:guardar')); // as tarefas de ontem precisam estar no arquivo
      window.setTimeout(() => {
        ensureDiary(storage, now)
          .then(async (p) => {
            const yesterday = dayRef.current;
            dayRef.current = now.toDateString();
            await refresh();
            const showing = openPathRef.current;
            const day = showing ? diaryDateOf(showing) : null;
            if (day && day.toDateString() === yesterday) follow(p);
          })
          .catch(() => undefined) // pasta fora do ar: tenta de novo em 30 s
          .finally(() => (turning = false));
      }, 1500);
    }, 30_000);
    return () => window.clearInterval(t);
  }, [storage, refresh, follow]);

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

  // Windows: preferências da bandeja/Print Screen e avisos vindos do lado nativo.
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    const offs: (() => void)[] = [];
    void (async () => {
      const { printScreenOk } = await applyDesktopPrefs();
      if (!printScreenOk) notify('O Windows está segurando a tecla Print Screen. Veja Aparência e configurações > Captura e Windows.', 9000);
      const { listen } = await import('@tauri-apps/api/event');
      const add = (off: () => void) => (alive ? offs.push(off) : off());
      add(
        await listen('captura-pronta', async () => {
          try {
            const c = await takeCapture();
            await captureRef.current.openRgba(c.width, c.height, c.rgba);
          } catch (e) {
            notify(`Não foi possível abrir a captura: ${String(e)}`, 6000);
          }
        }),
      );
      add(await listen<string>('captura-erro', (e) => notify(`A captura falhou: ${e.payload}`, 8000)));
      add(await listen('abrir-agenda', () => setView('agenda')));
      add(await listen('bandeja-abrir-imagem', () => void openImageFile()));
      add(await listen('janela-escondida', () => window.dispatchEvent(new Event('anodo:guardar'))));
      add(
        await listen('sair-pedido', () => {
          window.dispatchEvent(new Event('anodo:guardar'));
          window.setTimeout(() => void quitApp(), 700);
        }),
      );
      // Pasta discreta onde o celular deixa fotos (aparece só na Galeria).
      if (!(await storage.exists(PHONE_DIR))) await storage.mkdir(PHONE_DIR).catch(() => undefined);
    })().catch((e) => notify(`Integração com o Windows incompleta: ${String(e)}`, 8000));
    return () => {
      alive = false;
      offs.forEach((off) => off());
    };
  }, [desktop, notify, openImageFile, storage]);

  // Imagem arrastada do Windows: dentro do texto da nota quem cuida é o editor da nota; fora, abre o editor de anotação.
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      const handled = e.defaultPrevented;
      e.preventDefault(); // senão a janela abre o arquivo no lugar do app
      const f = [...(e.dataTransfer?.files ?? [])].find((x) => isImagePath(x.name));
      if (handled || !f) return;
      f.arrayBuffer()
        .then((b) => captureRef.current.openBytes(new Uint8Array(b), extOf(f.name)))
        .catch(fail('Não foi possível abrir a imagem'));
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, [fail]);

  const goToNote = useCallback(
    async (png: string) => {
      const n = await captureRef.current.noteOf(png);
      if (n) open(n);
      else notify('Esta imagem não está em nenhuma nota.');
    },
    [open, notify],
  );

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
        phoneCount={phoneCount}
      />
      <main className="main">
        {vault.error && <div className="error-box">Problema ao ler a pasta de notas: {vault.error}</div>}
        {(view === 'notas' || view === 'diario') && (
          <NotesView
            vault={vault}
            openPath={openPath}
            onOpen={open}
            onMoved={follow}
            onNewNote={(d) => void newNote(d)}
            focusTitle={fresh !== null && fresh === openPath}
            notify={notify}
            onImport={() => void importOld().catch(fail('Não foi possível importar'))}
            onOpenDiary={() => void openDiary()}
            canImport={desktop}
            onCapture={desktop ? doCapture : undefined}
            agenda={agenda}
            onOpenEvent={(e) => {
              const id = eidOf(e.link);
              if (id) showEvent(id);
              else setView('agenda');
            }}
            onCreateEventNote={(e) => void createNoteFor(e).catch(fail('Não foi possível criar a nota'))}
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
        {view === 'capturas' && (
          <GalleryView
            vault={vault}
            desktop={desktop}
            onCapture={doCapture}
            onOpenImage={() => void openImageFile()}
            onEdit={(png) => void capture.openExisting(png)}
            onGoToNote={(png) => void goToNote(png)}
            onPhoneAnnotate={(p) => void capture.openPhone(p)}
            onPhoneToDiary={(p) => void capture.phoneToDiary(p)}
          />
        )}
        {view === 'artefatos' && <ArtifactsView vault={vault} desktop={desktop} target={target} onTargetDone={targetDone} onOpenNote={open} notify={notify} />}
        {view === 'agenda' && (
          <AgendaView agenda={agenda} vault={vault} notify={notify} target={eventTarget} onTargetDone={eventTargetDone} onOpenNote={open} onCreateNote={createNoteFor} />
        )}
        {view === 'cofre' && <ComingSoon view={view} />}
      </main>
      {capture.ui}
      {searching && <SearchPalette search={vault.search} onOpen={(h, q) => (h.kind === 'nota' ? open(h.path) : openArtifact({ path: h.path, page: h.page, query: h.kind === 'arquivo' ? q : '' }))} onClose={() => setSearching(false)} />}
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

const SOON: Record<string, { title: string; phase: string; text: string }> = {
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
