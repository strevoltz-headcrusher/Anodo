import type { PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { Segment } from './library';

// Leitura de PDF (pdf.js). Só é carregado quando existe um PDF para abrir ou indexar.

const lib = () =>
  import('pdfjs-dist/legacy/build/pdf.mjs').then((m) => {
    m.GlobalWorkerOptions.workerSrc = workerUrl;
    return m;
  });

export async function openPdf(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const { getDocument } = await lib();
  const base = new URL('pdfjs/', document.baseURI).href;
  return getDocument({
    data: bytes,
    // Copiados pelo vite.config: fontes padrão, alfabetos asiáticos (manuais de fabricante) e imagens de escâner.
    standardFontDataUrl: `${base}standard_fonts/`,
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    wasmUrl: `${base}wasm/`,
  }).promise;
}

export const pdfTextLayer = async () => (await lib()).TextLayer;

/** Texto de cada página. PDF escaneado devolve páginas vazias. */
export async function pdfSegments(bytes: Uint8Array): Promise<Segment[]> {
  const doc = await openPdf(bytes);
  try {
    const out: Segment[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const text = content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('');
      page.cleanup();
      if (text.trim()) out.push({ label: `p. ${n}`, page: n, text });
    }
    return out;
  } finally {
    await doc.loadingTask.destroy();
  }
}
