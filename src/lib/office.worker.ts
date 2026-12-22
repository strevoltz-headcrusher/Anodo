import { officeSegments } from './office';

// Planilhas grandes demoram para ler: aqui não trava a tela.
self.onmessage = (e: MessageEvent<{ ext: string; bytes: Uint8Array }>) => {
  try {
    self.postMessage({ ok: true, segments: officeSegments(e.data.ext, e.data.bytes) });
  } catch (err) {
    self.postMessage({ ok: false, error: String(err) });
  }
};
