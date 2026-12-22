import { toBytes } from './ipcBytes';
import type { Storage } from './storage';
import { LIBRARY_DIR, LIBRARY_EXT, fileExt } from './library';
import { isTauri } from './tauriStorage';
import { freePath } from './vault';
// Integração com o Windows (bandeja, Print Screen, iniciar com o sistema).
// As preferências ficam neste computador (localStorage), porque valem por máquina.

export interface DesktopPrefs {
  /** Fechar no X manda o Ânodo para a bandeja (Sair fica no menu da bandeja). */
  closeToTray: boolean;
  /** Print Screen abre a captura do Ânodo. */
  printScreen: boolean;
  /** Iniciar junto com o Windows, já minimizado na bandeja. */
  autostart: boolean;
}

const KEY = 'anodo.windows';
export const DEFAULT_DESKTOP_PREFS: DesktopPrefs = { closeToTray: true, printScreen: true, autostart: true };

export function loadDesktopPrefs(): DesktopPrefs & { firstRun: boolean } {
  const raw = localStorage.getItem(KEY);
  if (!raw) return { ...DEFAULT_DESKTOP_PREFS, firstRun: true };
  try {
    const p = JSON.parse(raw) as Partial<DesktopPrefs>;
    return {
      closeToTray: p.closeToTray ?? DEFAULT_DESKTOP_PREFS.closeToTray,
      printScreen: p.printScreen ?? DEFAULT_DESKTOP_PREFS.printScreen,
      autostart: p.autostart ?? DEFAULT_DESKTOP_PREFS.autostart,
      firstRun: false,
    };
  } catch {
    return { ...DEFAULT_DESKTOP_PREFS, firstRun: true };
  }
}

export function saveDesktopPrefs(p: DesktopPrefs) {
  localStorage.setItem(KEY, JSON.stringify({ closeToTray: p.closeToTray, printScreen: p.printScreen, autostart: p.autostart }));
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export const setCloseToTray = (enabled: boolean) => invoke<void>('set_close_to_tray', { enabled });

/** Devolve se o Print Screen ficou com o Ânodo. */
export const setPrintScreen = (enabled: boolean) => invoke<boolean>('printscreen_set', { enabled });

export const openPrintScreenSettings = () => invoke<void>('open_windows_printscreen_settings');

export async function setAutostart(enabled: boolean) {
  const a = await import('@tauri-apps/plugin-autostart');
  if ((await a.isEnabled()) === enabled) return;
  if (enabled) await a.enable();
  else await a.disable();
}

/** Aplica tudo ao abrir o app. Devolve false se o Print Screen não pôde ser usado. */
export async function applyDesktopPrefs(): Promise<{ printScreenOk: boolean }> {
  const p = loadDesktopPrefs();
  if (p.firstRun) saveDesktopPrefs(p);
  await setCloseToTray(p.closeToTray).catch(() => undefined);
  if (p.firstRun) await setAutostart(p.autostart).catch(() => undefined);
  const ok = await setPrintScreen(p.printScreen).catch(() => false);
  return { printScreenOk: !p.printScreen || ok };
}

export const startCapture = () => invoke<void>('capture_start');

/** A captura recortada: 8 bytes (largura, altura) e depois os pixels RGBA. */
export async function takeCapture(): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const b = toBytes(await invoke<unknown>('capture_take'));
  if (b.byteLength < 8) throw new Error('Captura vazia.');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const width = view.getUint32(0, true);
  const height = view.getUint32(4, true);
  return { width, height, rgba: b.subarray(8) };
}

export const IMAGE_FILTER = { name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] };

/** Escolher uma imagem do computador e ler os bytes. */
export async function pickExternalImage(): Promise<{ bytes: Uint8Array; ext: string } | null> {
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: false, directory: false, title: 'Abrir imagem para anotar', filters: [IMAGE_FILTER] });
  if (typeof r !== 'string') return null;
  return readExternalImage(r);
}

export async function readExternalImage(path: string): Promise<{ bytes: Uint8Array; ext: string }> {
  const bytes = toBytes(await invoke<unknown>('read_external_image', { path }));
  const ext = (path.split('.').pop() ?? 'png').toLowerCase();
  return { bytes, ext };
}

export const quitApp = () => invoke<void>('app_quit');

// ---------- Biblioteca de arquivos (Artefatos) ----------

/** Acima disto, um arquivo solto na tela demoraria demais para passar pela memória; pelo botão não há limite. */
const DROP_LIMIT = 100 * 1024 * 1024;

/** Copia para Artefatos/ os arquivos soltos na tela (ou escolhidos no navegador). */
export async function addLibraryFiles(storage: Storage, files: File[]): Promise<string[]> {
  const big = files.find((f) => f.size > DROP_LIMIT);
  if (big) throw new Error(`"${big.name}" é grande demais para arrastar. Use o botão Adicionar arquivo.`);
  const out: string[] = [];
  for (const f of files) {
    const ext = `.${fileExt(f.name)}`;
    const path = await freePath(storage, LIBRARY_DIR, f.name.slice(0, -ext.length), ext);
    await storage.writeBytes(path, new Uint8Array(await f.arrayBuffer()));
    out.push(path);
  }
  return out;
}

/** Botão Adicionar arquivo. Devolve os caminhos dentro da pasta de notas (vazio se a pessoa desistiu). */
export async function addLibraryPick(storage: Storage, desktop: boolean): Promise<string[]> {
  if (!desktop) {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = LIBRARY_EXT.map((e) => `.${e}`).join(',');
      input.oncancel = () => resolve([]);
      input.onchange = () => addLibraryFiles(storage, [...(input.files ?? [])]).then(resolve, reject);
      input.click();
    });
  }
  const { open } = await import('@tauri-apps/plugin-dialog');
  const r = await open({ multiple: true, directory: false, title: 'Adicionar à biblioteca (o original fica onde está)', filters: [{ name: 'Arquivos de consulta', extensions: LIBRARY_EXT }] });
  const sources = Array.isArray(r) ? r : typeof r === 'string' ? [r] : [];
  if (!sources.length) return [];
  return invoke<string[]>('library_add', { root: storage.root, sources, dest: LIBRARY_DIR });
}

/** Abre no programa padrão do Windows (Excel, Word, leitor de PDF...). */
export async function openLibraryFile(storage: Storage, path: string): Promise<void> {
  if (isTauri()) return invoke<void>('library_open', { root: storage.root, path });
  const url = URL.createObjectURL(new Blob([(await storage.readBytes(path)) as BlobPart]));
  const a = document.createElement('a');
  a.href = url;
  a.download = path.slice(path.lastIndexOf('/') + 1);
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
