import { useState } from 'react';
import {
  loadDesktopPrefs,
  openPrintScreenSettings,
  saveDesktopPrefs,
  setAutostart,
  setCloseToTray,
  setPrintScreen,
  type DesktopPrefs,
} from '../lib/desktop';

/** Caixa "Captura e Windows" nas Configurações (só no app do Windows). */
export function WindowsSettings({ notify }: { notify: (msg: string, ms?: number) => void }) {
  const [p, setP] = useState<DesktopPrefs>(() => loadDesktopPrefs());
  const [psFailed, setPsFailed] = useState(false);

  const change = async (patch: Partial<DesktopPrefs>) => {
    const next = { ...p, ...patch };
    setP(next);
    saveDesktopPrefs(next);
    try {
      if (patch.closeToTray !== undefined) await setCloseToTray(next.closeToTray);
      if (patch.autostart !== undefined) await setAutostart(next.autostart);
      if (patch.printScreen !== undefined) {
        const ok = await setPrintScreen(next.printScreen);
        setPsFailed(next.printScreen && !ok);
      }
    } catch (e) {
      notify(`Não foi possível aplicar: ${String(e)}`, 6000);
    }
  };

  return (
    <section className="box" aria-label="Captura e Windows">
      <strong>Captura e Windows</strong>
      <label className="check-row">
        <input type="checkbox" checked={p.printScreen} onChange={(e) => void change({ printScreen: e.target.checked })} />
        <span>Usar a tecla Print Screen para capturar com o Ânodo</span>
      </label>
      {psFailed && <span className="warn small">O Windows não liberou a tecla Print Screen.</span>}
      <span className="muted small">
        Se o Print Screen abrir a Ferramenta de Captura do Windows, desligue a opção dela:
        <button className="link small" onClick={() => void openPrintScreenSettings()}>
          Abrir configuração do Windows
        </button>
      </span>
      <label className="check-row">
        <input type="checkbox" checked={p.autostart} onChange={(e) => void change({ autostart: e.target.checked })} />
        <span>Iniciar com o Windows (minimizado na bandeja)</span>
      </label>
      <label className="check-row">
        <input type="checkbox" checked={p.closeToTray} onChange={(e) => void change({ closeToTray: e.target.checked })} />
        <span>O X da janela manda o Ânodo para a bandeja (Sair fica no menu da bandeja)</span>
      </label>
    </section>
  );
}
