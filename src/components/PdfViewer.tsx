import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask, TextLayer } from 'pdfjs-dist';
import { openPdf, pdfTextLayer } from '../lib/pdf';
import { fold } from '../lib/search';
import type { Storage } from '../lib/storage';

interface Props {
  storage: Storage;
  path: string;
  modified: number;
  /** Página pedida (a que a busca achou). */
  page: number;
  /** Palavras da busca, para destacar na página. */
  terms: string[];
}

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

/** PDF dentro do Ânodo, uma página por vez, com texto que dá para selecionar e copiar. */
export function PdfViewer({ storage, path, modified, page: wanted, terms }: Props) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(wanted);
  const [zoom, setZoom] = useState(1); // 1 = largura da janela
  const [width, setWidth] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const marks = terms.join(' ');

  useEffect(() => setPage(wanted), [wanted, path]);

  useEffect(() => {
    let alive = true;
    let opened: PDFDocumentProxy | null = null;
    setDoc(null);
    setError(null);
    storage
      .readBytes(path)
      .then(openPdf)
      .then((d) => {
        opened = d;
        if (alive) setDoc(d);
        else void d.loadingTask.destroy();
      })
      .catch((e) => {
        if (!alive) return;
        const locked = e instanceof Error && e.name === 'PasswordException';
        setError(locked ? 'Este PDF pede senha. Use "Abrir no programa".' : `Não foi possível abrir o PDF: ${String(e instanceof Error ? e.message : e)}`);
      });
    return () => {
      alive = false;
      void opened?.loadingTask.destroy();
    };
  }, [storage, path, modified]);

  // Largura disponível: acompanha o tamanho da janela.
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const total = doc?.numPages ?? 0;
  const current = Math.min(Math.max(1, page), Math.max(1, total));

  useEffect(() => {
    if (!doc || width < 50) return;
    let alive = true;
    let task: RenderTask | null = null;
    let text: TextLayer | null = null;
    void (async () => {
      const p = await doc.getPage(current);
      const c = canvas.current;
      const l = layer.current;
      if (!alive || !c || !l) return;
      const scale = (width / p.getViewport({ scale: 1 }).width) * zoom;
      const viewport = p.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      c.width = Math.floor(viewport.width * ratio);
      c.height = Math.floor(viewport.height * ratio);
      c.style.width = `${viewport.width}px`;
      c.style.height = `${viewport.height}px`;
      task = p.render({ canvas: c, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      await task.promise;
      const Layer = await pdfTextLayer();
      if (!alive) return;
      l.replaceChildren();
      l.style.setProperty('--total-scale-factor', String(scale));
      l.style.setProperty('--scale-factor', String(scale));
      text = new Layer({ textContentSource: p.streamTextContent(), container: l, viewport });
      await text.render();
      if (!alive || !marks) return;
      let first: HTMLElement | null = null;
      for (const div of text.textDivs) {
        const t = fold(div.textContent ?? '');
        if (!marks.split(' ').some((m) => t.includes(m))) continue;
        div.classList.add('hit');
        first ??= div;
      }
      first?.scrollIntoView({ block: 'center' });
    })().catch((e) => {
      if (alive && (e as Error)?.name !== 'RenderingCancelledException') setError(`Não foi possível mostrar a página: ${String(e)}`);
    });
    return () => {
      alive = false;
      task?.cancel();
      text?.cancel();
      layer.current?.replaceChildren();
    };
  }, [doc, current, zoom, width, marks]);

  const step = (d: number) => setPage(Math.min(total, Math.max(1, current + d)));
  const zoomStep = (d: number) => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, ZOOMS.indexOf(z) + d))]);

  return (
    <div className="pdf">
      <div className="pdf-bar">
        <button className="small" disabled={current <= 1} onClick={() => step(-1)}>
          ‹ Anterior
        </button>
        <label className="pdf-page small">
          Página
          <input
            key={current}
            defaultValue={current}
            inputMode="numeric"
            aria-label="Página"
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onBlur={(e) => {
              const n = Number.parseInt(e.target.value, 10);
              if (n >= 1 && n <= total) setPage(n);
              else e.target.value = String(current);
            }}
          />
          de {total || '…'}
        </label>
        <button className="small" disabled={!total || current >= total} onClick={() => step(1)}>
          Próxima ›
        </button>
        <span className="spacer" />
        <button className="small" aria-label="Diminuir" disabled={zoom === ZOOMS[0]} onClick={() => zoomStep(-1)}>
          −
        </button>
        <span className="small pdf-zoom">{Math.round(zoom * 100)}%</span>
        <button className="small" aria-label="Aumentar" disabled={zoom === ZOOMS.at(-1)} onClick={() => zoomStep(1)}>
          +
        </button>
      </div>
      <div className="pdf-scroll" ref={wrap}>
        {error ? (
          <p className="pdf-msg">{error}</p>
        ) : (
          <>
            {!doc && <p className="pdf-msg muted">Abrindo o PDF…</p>}
            <div className="pdf-sheet" hidden={!doc}>
              <canvas ref={canvas} />
              <div ref={layer} className="textLayer" />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
