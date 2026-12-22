import { useEffect, useMemo, useState } from 'react';
import { imageUrl, onImageChange } from '../lib/bus';
import { listGallery, listPhoneInbox, readMeta } from '../lib/captures';
import { dayLabel } from '../lib/history';
import type { Vault } from '../lib/useVault';
import { basename } from '../lib/storage';
import { fold } from '../lib/search';
import { Icon } from './icons';

interface Props {
  vault: Vault;
  desktop: boolean;
  onCapture: () => void;
  onOpenImage: () => void;
  onEdit: (png: string) => void;
  onGoToNote: (png: string) => void;
  onPhoneAnnotate: (path: string) => void;
  onPhoneToDiary: (path: string) => void;
}

/** Miniatura que carrega a imagem da pasta de notas e recarrega quando ela muda. */
export function Thumb({ path, alt }: { path: string; alt: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [rev, setRev] = useState(0);
  useEffect(() => onImageChange((p) => p === path && setRev((r) => r + 1)), [path]);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    imageUrl(path)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [path, rev]);
  if (failed) return <div className="thumb-missing">Imagem não encontrada</div>;
  return url ? <img src={url} alt={alt} loading="lazy" /> : <div className="thumb-loading" />;
}

export function GalleryView({ vault, desktop, onCapture, onOpenImage, onEdit, onGoToNote, onPhoneAnnotate, onPhoneToDiary }: Props) {
  const [tab, setTab] = useState<'galeria' | 'celular'>('galeria');
  const [q, setQ] = useState('');
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const items = useMemo(() => listGallery(vault.entries), [vault.entries]);
  const phone = useMemo(() => listPhoneInbox(vault.entries), [vault.entries]);

  // Legendas para mostrar e buscar.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const out: Record<string, string> = {};
      for (const it of items) {
        const m = await readMeta(vault.storage, it.png).catch(() => null);
        out[it.png] = m?.descricao ?? '';
      }
      if (alive) setCaptions(out);
    })();
    return () => {
      alive = false;
    };
  }, [items, vault.storage]);

  const term = fold(q.trim());
  const shown = term ? items.filter((it) => fold(captions[it.png] ?? '').includes(term)) : items;
  const groups = useMemo(() => {
    const g: { label: string; items: typeof shown }[] = [];
    for (const it of shown) {
      const label = dayLabel(it.at);
      const last = g[g.length - 1];
      if (last && last.label === label) last.items.push(it);
      else g.push({ label, items: [it] });
    }
    return g;
  }, [shown]);

  const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  return (
    <div className="page gallery">
      <header className="gallery-head">
        <div>
          <h1>Galeria</h1>
          <p className="muted small">Capturas e imagens anotadas. Clique numa imagem para editar.</p>
        </div>
        <div className="gallery-actions">
          {desktop && (
            <button className="primary" onClick={onCapture} title="Print Screen também abre a captura">
              <Icon.capturas /> Capturar
            </button>
          )}
          <button onClick={onOpenImage}>Abrir imagem…</button>
        </div>
      </header>

      <div className="gallery-bar">
        <div className="gallery-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'galeria'} className={tab === 'galeria' ? 'on' : ''} onClick={() => setTab('galeria')}>
            Imagens
          </button>
          <button role="tab" aria-selected={tab === 'celular'} className={`quiet${tab === 'celular' ? ' on' : ''}`} onClick={() => setTab('celular')}>
            Entrada do celular{phone.length > 0 && <span className="count">{phone.length}</span>}
          </button>
        </div>
        {tab === 'galeria' && (
          <label className="gallery-search">
            <Icon.search />
            <input placeholder="Buscar pela legenda" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar pela legenda" />
          </label>
        )}
      </div>

      {tab === 'galeria' &&
        (groups.length ? (
          groups.map((g) => (
            <section key={g.label} className="gallery-day">
              <h2>{g.label}</h2>
              <div className="gallery-grid">
                {g.items.map((it) => (
                  <figure key={it.png} className="gallery-item">
                    <button className="gallery-thumb" onClick={() => onEdit(it.png)} title="Abrir no editor">
                      <Thumb path={it.png} alt={captions[it.png] || 'Captura'} />
                    </button>
                    <figcaption>
                      <span className="gallery-caption">{captions[it.png] || <span className="muted">Sem legenda</span>}</span>
                      <span className="gallery-meta">
                        <span className="muted small">{hhmm(it.at)}</span>
                        <button className="link small" onClick={() => onGoToNote(it.png)}>
                          Ir para a nota
                        </button>
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          ))
        ) : (
          <div className="empty">
            <h2>{term ? 'Nada com essa legenda' : 'Nenhuma captura ainda'}</h2>
            {!term && (
              <p className="muted">
                {desktop ? 'Aperte Print Screen ou o botão Capturar.' : 'No app do Windows, Print Screen abre a captura.'} Você também pode colar (Ctrl+V) uma imagem
                dentro de uma nota.
              </p>
            )}
          </div>
        ))}

      {tab === 'celular' && (
        <>
          <p className="muted small phone-hint">
            Fotos que você colocar na pasta <b>Entrada do celular</b> do Drive aparecem aqui. Anote ou mande direto para o diário; depois elas vão para Anexos.
          </p>
          {phone.length ? (
            <div className="gallery-grid">
              {phone.map((e) => (
                <figure key={e.path} className="gallery-item">
                  <button className="gallery-thumb" onClick={() => onPhoneAnnotate(e.path)} title="Anotar">
                    <Thumb path={e.path} alt={basename(e.path)} />
                  </button>
                  <figcaption>
                    <span className="gallery-caption small">{basename(e.path)}</span>
                    <span className="gallery-meta">
                      <button className="small" onClick={() => onPhoneAnnotate(e.path)}>
                        Anotar
                      </button>
                      <button className="small" onClick={() => onPhoneToDiary(e.path)}>
                        Mandar para o diário
                      </button>
                    </span>
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <div className="empty">
              <p className="muted">Nenhuma foto esperando.</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
