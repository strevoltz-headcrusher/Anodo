import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { exportPng, type AnnotationDoc } from '../lib/annotate';
import { afterExternalWrite, beforeExternalWrite, bumpImage, openImageHandler, pasteImageHandler, setImageStorage } from '../lib/bus';
import {
  PHONE_DIR,
  dirOf,
  docFromMeta,
  extOf,
  freeCaptureBase,
  imageMarkdown,
  metaFromDoc,
  metaPathOf,
  noteHasImage,
  readMeta,
  removeImageFromNote,
  updateCaptionInNote,
  type CaptureMeta,
} from '../lib/captures';
import { appendBlock, appendToDiary } from '../lib/diary';
import { moveToTrash } from '../lib/noteOps';
import { fold } from '../lib/search';
import { basename } from '../lib/storage';
import type { Vault } from '../lib/useVault';
import { diaryPath, isHidden, isNote, noteTitle } from '../lib/vault';
import { Annotator, type SaveTarget } from './Annotator';
import { Modal } from './Dialogs';

/** Uma imagem aberta no editor de anotação. */
interface Session {
  id: number;
  img: ImageBitmap;
  doc: AnnotationDoc;
  description: string;
  /** Já salva antes (reaberta): caminho da imagem pronta e os dados dela. */
  existing: { png: string; meta: CaptureMeta | null } | null;
  /** Original ainda não gravado: bytes e extensão (null = gerar PNG a partir da imagem). */
  original: { bytes: Uint8Array | null; ext: string };
  /** Foto da Entrada do celular: vai para Anexos ao salvar. */
  phonePath?: string;
}

let sessionSeq = 0;

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

async function blobBytes(b: Blob): Promise<Uint8Array> {
  return new Uint8Array(await b.arrayBuffer());
}

async function bitmapFromBytes(bytes: Uint8Array, ext: string): Promise<ImageBitmap> {
  const type = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : `image/${ext || 'png'}`;
  return createImageBitmap(new Blob([bytes as BlobPart], { type }));
}

function emptyDoc(img: ImageBitmap): AnnotationDoc {
  return { width: img.width, height: img.height, crop: null, shapes: [] };
}

/** PNG da imagem sem nada (para guardar como original quando ela não veio de um arquivo). */
async function plainPng(img: ImageBitmap): Promise<Uint8Array> {
  return blobBytes(await exportPng(emptyDoc(img), img));
}

async function copyImage(blob: Blob) {
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
}

/**
 * Tudo o que envolve capturas e imagens anotadas: abrir o editor, salvar na nota
 * do dia ou em outra nota, copiar, descartar e as imagens coladas nas notas.
 */
export function useCaptureCenter({ vault, notify }: { vault: Vault; notify: (msg: string, ms?: number) => void }) {
  const { storage } = vault;
  const [session, setSession] = useState<Session | null>(null);
  const current = useRef<Session | null>(null);
  const waiting = useRef<Session[]>([]);
  const [picking, setPicking] = useState<((path: string | null) => void) | null>(null);
  const vaultRef = useRef(vault);
  vaultRef.current = vault;

  useEffect(() => setImageStorage(storage), [storage]);

  // ----- Abrir -----
  /** Abre no editor. Se já houver uma imagem aberta, a nova espera a vez, para não perder as anotações. */
  const present = useCallback(
    (s: Omit<Session, 'id'>) => {
      const next = { ...s, id: ++sessionSeq };
      if (current.current) {
        waiting.current.push(next);
        notify('Esta imagem abre assim que você terminar a que está no editor.', 5000);
        return;
      }
      current.current = next;
      setSession(next);
    },
    [notify],
  );
  const finish = useCallback(() => {
    current.current = waiting.current.shift() ?? null;
    setSession(current.current);
  }, []);

  const openRgba = useCallback(async (width: number, height: number, rgba: Uint8Array) => {
    const img = await createImageBitmap(new ImageData(new Uint8ClampedArray(rgba), width, height));
    present({ img, doc: emptyDoc(img), description: '', existing: null, original: { bytes: null, ext: 'png' } });
  }, [present]);

  const openBytes = useCallback(async (bytes: Uint8Array, ext: string, phonePath?: string) => {
    const img = await bitmapFromBytes(bytes, ext);
    present({ img, doc: emptyDoc(img), description: '', existing: null, original: { bytes, ext: ext === 'jpeg' ? 'jpg' : ext }, phonePath });
  }, [present]);

  const openExisting = useCallback(
    async (png: string) => {
      try {
        const meta = await readMeta(storage, png);
        const origPath = meta ? `${dirOf(png)}/${meta.original}` : png;
        const useOrig = meta && (await storage.exists(origPath));
        const bytes = await storage.readBytes(useOrig ? origPath : png);
        const img = await bitmapFromBytes(bytes, extOf(useOrig ? origPath : png));
        const doc = meta && useOrig ? docFromMeta(meta, img.width, img.height) : emptyDoc(img);
        present({ img, doc, description: meta?.descricao ?? '', existing: { png, meta: useOrig ? meta : null }, original: { bytes: useOrig ? null : bytes, ext: 'png' } });
      } catch (e) {
        notify(`Não foi possível abrir a imagem: ${errText(e)}`);
      }
    },
    [storage, notify, present],
  );

  const openPhone = useCallback(
    async (path: string) => {
      try {
        await openBytes(await storage.readBytes(path), extOf(path), path);
      } catch (e) {
        notify(`Não foi possível abrir a foto: ${errText(e)}`);
      }
    },
    [storage, openBytes, notify],
  );

  // ----- Notas que mostram a imagem -----
  const notesWith = useCallback(
    async (png: string, hint?: string): Promise<string[]> => {
      const out: string[] = [];
      const read = (p: string) => storage.read(p).catch(() => '');
      if (hint && (await storage.exists(hint)) && noteHasImage(await read(hint), png)) out.push(hint);
      for (const h of vaultRef.current.search(basename(png).replace(/\.png$/i, ''))) {
        if (!out.includes(h.path) && noteHasImage(await read(h.path), png)) out.push(h.path);
      }
      return out;
    },
    [storage],
  );

  const rewriteNote = useCallback(
    async (path: string, fn: (t: string) => string) => {
      await beforeExternalWrite(path);
      const before = await storage.read(path);
      const after = fn(before);
      if (after !== before) {
        await storage.write(path, after);
        vaultRef.current.updateIndex(path, after);
      }
      await afterExternalWrite(path);
    },
    [storage],
  );

  // ----- Salvar uma imagem nova em Anexos (sem colocar em nota) -----
  const writeNewCapture = useCallback(
    async (s: Omit<Session, 'id'>, doc: AnnotationDoc, description: string, now: Date, notePath?: string) => {
      const base = await freeCaptureBase(storage, now);
      const png = `${base}.png`;
      const ext = s.original.ext || 'png';
      const originalName = `${basename(base)}.original.${ext}`;
      const originalPath = `${dirOf(base)}/${originalName}`;
      if (!s.phonePath) await storage.writeBytes(originalPath, s.original.bytes ?? (await plainPng(s.img)));
      await storage.writeBytes(png, await blobBytes(await exportPng(doc, s.img)));
      await storage.write(metaPathOf(png), JSON.stringify(metaFromDoc(doc, originalName, description, now, notePath), null, 2));
      // Por último: se algo falhar antes, a foto continua na Entrada do celular.
      if (s.phonePath) await storage.rename(s.phonePath, originalPath);
      return png;
    },
    [storage],
  );

  const pickNote = () => new Promise<string | null>((resolve) => setPicking(() => resolve));

  const save = useCallback(
    async (doc: AnnotationDoc, description: string, target: SaveTarget) => {
      const s = session;
      if (!s) return;
      try {
        if (s.existing) {
          const { png, meta } = s.existing;
          const now = new Date();
          let originalName = meta?.original;
          if (!originalName) {
            // Imagem sem arquivo de edição: guarda a original agora para poder reeditar depois.
            originalName = `${basename(png).replace(/\.png$/i, '')}.original.png`;
            await storage.writeBytes(`${dirOf(png)}/${originalName}`, s.original.bytes ?? (await plainPng(s.img)));
          }
          await storage.writeBytes(png, await blobBytes(await exportPng(doc, s.img)));
          const created = meta?.criadaEm ? new Date(meta.criadaEm) : now;
          await storage.write(metaPathOf(png), JSON.stringify(metaFromDoc(doc, originalName, description, created, meta?.nota), null, 2));
          bumpImage(png);
          if ((meta?.descricao ?? '') !== description.trim()) {
            for (const n of await notesWith(png, meta?.nota)) await rewriteNote(n, (t) => updateCaptionInNote(t, png, description));
          }
          notify('Imagem salva');
        } else {
          const now = new Date();
          let note: string | null = null;
          if (target === 'nota') {
            note = await pickNote();
            if (!note) return; // desistiu de escolher: continua no editor
          }
          const png = await writeNewCapture(s, doc, description, now, note ?? undefined);
          const block = imageMarkdown(png, description);
          if (note) {
            await beforeExternalWrite(note);
            await appendBlock(storage, note, 'Captura', block, now);
            await afterExternalWrite(note);
          } else {
            const diary = diaryPath(now);
            await beforeExternalWrite(diary);
            await appendToDiary(storage, 'Captura', block, now);
            await afterExternalWrite(diary);
            note = diary;
          }
          // Guarda em qual nota ficou, para "Ir para a nota" e para atualizar a legenda.
          const meta = await readMeta(storage, png);
          if (meta) await storage.write(metaPathOf(png), JSON.stringify({ ...meta, nota: note }, null, 2));
          notify(target === 'nota' ? `Captura salva em "${noteTitle(note)}"` : 'Captura salva no diário de hoje');
        }
        await vaultRef.current.refresh();
        finish();
      } catch (e) {
        notify(`Não foi possível salvar: ${errText(e)}`, 6000);
      }
    },
    [session, storage, notify, notesWith, rewriteNote, writeNewCapture, finish],
  );

  const copy = useCallback(
    async (doc: AnnotationDoc) => {
      if (!session) return;
      try {
        await copyImage(await exportPng(doc, session.img));
        notify('Imagem copiada. É só colar (Ctrl+V) no WhatsApp, e-mail ou onde quiser.');
      } catch (e) {
        notify(`Não foi possível copiar: ${errText(e)}`);
      }
    },
    [session, notify],
  );

  const discard = useCallback(async () => {
    const s = session;
    finish();
    if (!s?.existing) return;
    const { png, meta } = s.existing;
    try {
      for (const n of await notesWith(png, meta?.nota)) await rewriteNote(n, (t) => removeImageFromNote(t, png));
      const companions = [metaPathOf(png)];
      if (meta?.original) companions.push(`${dirOf(png)}/${meta.original}`);
      await moveToTrash(storage, png, new Date(), companions);
      bumpImage(png);
      await vaultRef.current.refresh();
      notify('Imagem descartada. Os arquivos estão na Lixeira por 30 dias.');
    } catch (e) {
      notify(`Não foi possível descartar: ${errText(e)}`);
    }
  }, [session, storage, notesWith, rewriteNote, notify, finish]);

  /** Foto da Entrada do celular direto para o diário, sem anotar. */
  const phoneToDiary = useCallback(
    async (path: string) => {
      try {
        const bytes = await storage.readBytes(path);
        const ext = extOf(path);
        const img = await bitmapFromBytes(bytes, ext);
        const s = { img, doc: emptyDoc(img), description: '', existing: null, original: { bytes, ext: ext === 'jpeg' ? 'jpg' : ext }, phonePath: path };
        const now = new Date();
        const png = await writeNewCapture(s, s.doc, '', now);
        const diary = diaryPath(now);
        await beforeExternalWrite(diary);
        await appendToDiary(storage, 'Foto do celular', imageMarkdown(png, ''), now);
        await afterExternalWrite(diary);
        const meta = await readMeta(storage, png);
        if (meta) await storage.write(metaPathOf(png), JSON.stringify({ ...meta, nota: diary }, null, 2));
        await vaultRef.current.refresh();
        notify('Foto colocada no diário de hoje');
      } catch (e) {
        notify(`Não foi possível usar a foto: ${errText(e)}`);
      }
    },
    [storage, writeNewCapture, notify],
  );

  /** Para "Ir para a nota" da Galeria. */
  const noteOf = useCallback(
    async (png: string): Promise<string | null> => {
      const meta = await readMeta(storage, png);
      return (await notesWith(png, meta?.nota))[0] ?? null;
    },
    [storage, notesWith],
  );

  // Imagens coladas ou soltas dentro de uma nota: guarda em Anexos com tudo para reeditar.
  useEffect(() => {
    pasteImageHandler.current = async (data, ext) => {
      try {
        const bytes = await blobBytes(data);
        const e = ext === 'jpeg' ? 'jpg' : ext;
        const img = await bitmapFromBytes(bytes, e);
        const s = { img, doc: emptyDoc(img), description: '', existing: null, original: { bytes, ext: e } };
        const png = await writeNewCapture(s, s.doc, '', new Date());
        void vaultRef.current.refresh();
        return { png, alt: 'Imagem' };
      } catch (err) {
        notify(`Não foi possível colar a imagem: ${errText(err)}`);
        return null;
      }
    };
    openImageHandler.current = (png) => void openExisting(png);
    return () => {
      pasteImageHandler.current = null;
      openImageHandler.current = null;
    };
  }, [writeNewCapture, openExisting, notify]);

  const ui: ReactNode = (
    <>
      {session && (
        <Annotator
          key={session.id}
          img={session.img}
          initialDoc={session.doc}
          initialDescription={session.description}
          existing={!!session.existing}
          onSave={save}
          onCopy={copy}
          onDiscard={() => void discard()}
          onClose={finish}
        />
      )}
      {picking && (
        <NotePicker
          vault={vault}
          onPick={(p) => {
            picking(p);
            setPicking(null);
          }}
        />
      )}
    </>
  );

  return { ui, openRgba, openBytes, openExisting, openPhone, phoneToDiary, noteOf, annotating: session !== null };
}

/** Escolher em qual nota salvar a captura. */
export function NotePicker({ vault, onPick, title = 'Salvar em qual nota?' }: { vault: Vault; title?: string; onPick: (path: string | null) => void }) {
  const [q, setQ] = useState('');
  const notes = useMemo(
    () =>
      vault.entries
        .filter((e) => e.kind === 'file' && isNote(e.path) && !isHidden(e.path) && !e.path.startsWith(PHONE_DIR + '/'))
        .sort((a, b) => b.modified - a.modified),
    [vault.entries],
  );
  const list = notes.filter((e) => fold(e.path).includes(fold(q))).slice(0, 80);
  return (
    <Modal title={title} onClose={() => onPick(null)}>
      <input className="modal-search" autoFocus placeholder="Procurar nota" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Procurar nota" />
      <ul className="folder-list">
        {list.map((e) => (
          <li key={e.path}>
            <button onClick={() => onPick(e.path)}>
              <span>{noteTitle(e.path)}</span>
              <span className="muted small">&nbsp;· {e.path.split('/').slice(0, -1).join(' / ') || 'raiz'}</span>
            </button>
          </li>
        ))}
        {!list.length && <li className="muted small">Nenhuma nota encontrada.</li>}
      </ul>
    </Modal>
  );
}
