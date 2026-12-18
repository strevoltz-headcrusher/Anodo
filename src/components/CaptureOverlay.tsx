import { toBytes } from '../lib/ipcBytes';
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

// Tela de recorte: aparece por cima de um monitor com a imagem congelada da tela.
// Arrastar recorta uma área; também dá para escolher uma janela ou a tela inteira.

type Mode = 'area' | 'janela' | 'tela';

interface WinInfo {
  rect: { x: number; y: number; w: number; h: number };
  title: string;
}

interface Info {
  width: number;
  height: number;
  windows: WinInfo[];
  monitors: number;
}

interface Sel {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function CaptureOverlay({ index }: { index: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const bitmap = useRef<ImageBitmap | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [mode, setMode] = useState<Mode>('area');
  const [sel, setSel] = useState<Sel | null>(null);
  const [hover, setHover] = useState<Sel | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Carrega a imagem congelada deste monitor.
  useEffect(() => {
    void (async () => {
      try {
        const i = await invoke<Info>('capture_overlay_info', { index });
        const px = toBytes(await invoke<unknown>('capture_overlay_image', { index }));
        const data = new ImageData(new Uint8ClampedArray(px), i.width, i.height);
        bitmap.current = await createImageBitmap(data);
        setInfo(i);
      } catch (e) {
        setError(String(e));
        void invoke('capture_cancel');
      }
    })();
  }, [index]);

  // Escala da imagem para a janela (a janela tem o tamanho do monitor).
  const scale = () => (info ? info.width / window.innerWidth : 1);
  const toImg = (e: { clientX: number; clientY: number }) => {
    const s = scale();
    return { x: Math.round(e.clientX * s), y: Math.round(e.clientY * s) };
  };

  useEffect(() => {
    const c = canvas.current;
    const bmp = bitmap.current;
    if (!c || !bmp || !info) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(window.innerWidth * dpr);
    c.height = Math.round(window.innerHeight * dpr);
    const ctx = c.getContext('2d')!;
    const k = c.width / info.width;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.drawImage(bmp, 0, 0);
    ctx.fillStyle = 'rgba(8, 16, 30, 0.45)';
    ctx.fillRect(0, 0, info.width, info.height);
    const r = sel ?? hover;
    if (r && r.w > 0 && r.h > 0) {
      ctx.drawImage(bmp, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      ctx.strokeStyle = '#2E8BFF';
      ctx.lineWidth = 2 / k;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
  }, [info, sel, hover]);

  // Avisa que já desenhou: a janela pode aparecer.
  useEffect(() => {
    if (info) requestAnimationFrame(() => void invoke('capture_overlay_ready', { index }));
  }, [info, index]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void invoke('capture_cancel');
      if (e.key.toLowerCase() === 'a') setMode('area');
      if (e.key.toLowerCase() === 'j') setMode('janela');
      if (e.key.toLowerCase() === 't') setMode('tela');
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const finish = (r: Sel) => {
    if (r.w < 4 || r.h < 4) return;
    void invoke('capture_finish', { index, x: Math.max(0, r.x), y: Math.max(0, r.y), w: r.w, h: r.h });
  };

  const windowAt = (x: number, y: number): Sel | null => {
    const w = info?.windows.find((wi) => x >= wi.rect.x && x <= wi.rect.x + wi.rect.w && y >= wi.rect.y && y <= wi.rect.y + wi.rect.h);
    return w ? { ...w.rect } : null;
  };

  const full = (): Sel => ({ x: 0, y: 0, w: info?.width ?? 0, h: info?.height ?? 0 });

  if (error) return <div className="cap-error">Não foi possível capturar a tela: {error}</div>;

  return (
    <div className="cap-root">
      <canvas
        ref={canvas}
        className="cap-canvas"
        style={{ cursor: mode === 'area' ? 'crosshair' : 'pointer' }}
        onContextMenu={(e) => {
          e.preventDefault();
          void invoke('capture_cancel');
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const p = toImg(e);
          if (mode === 'area') {
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            start.current = p;
            setSel({ x: p.x, y: p.y, w: 0, h: 0 });
          } else if (mode === 'janela') {
            const w = windowAt(p.x, p.y);
            if (w) finish(w);
          } else finish(full());
        }}
        onPointerMove={(e) => {
          const p = toImg(e);
          if (mode === 'area' && start.current) {
            const s = start.current;
            setSel({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) });
          } else if (mode === 'janela') setHover(windowAt(p.x, p.y));
          else if (mode === 'tela') setHover(full());
        }}
        onPointerUp={() => {
          if (mode !== 'area' || !start.current) return;
          start.current = null;
          if (sel && sel.w >= 4 && sel.h >= 4) finish(sel);
          else setSel(null);
        }}
      />
      {info && (
        <div className="cap-bar" onPointerDown={(e) => e.stopPropagation()}>
          {(
            [
              ['area', 'Área', 'A'],
              ['janela', 'Janela', 'J'],
              ['tela', 'Tela inteira', 'T'],
            ] as [Mode, string, string][]
          ).map(([m, label, key]) => (
            <button
              key={m}
              className={mode === m ? 'on' : ''}
              title={`${label} (${key})`}
              onClick={() => {
                setMode(m);
                setSel(null);
                setHover(m === 'tela' ? full() : null);
              }}
            >
              {label}
            </button>
          ))}
          <span className="cap-hint">{mode === 'area' ? 'Arraste para recortar' : mode === 'janela' ? 'Clique numa janela' : 'Clique para capturar a tela'}</span>
          <button onClick={() => void invoke('capture_cancel')} title="Esc">
            Cancelar
          </button>
        </div>
      )}
      {sel && sel.w > 0 && (
        <div className="cap-size" style={{ left: sel.x / scale(), top: Math.max(0, sel.y / scale() - 26) }}>
          {sel.w} × {sel.h}
        </div>
      )}
    </div>
  );
}
