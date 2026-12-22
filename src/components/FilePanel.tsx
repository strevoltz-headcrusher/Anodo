import { Suspense, lazy, useEffect, useState } from 'react';
import { imageUrl } from '../lib/bus';
import { parseTags } from '../lib/cards';
import { openLibraryFile } from '../lib/desktop';
import { fileKind, isSearchable, isTextFile, type LibraryFile } from '../lib/library';
import { decodeText } from '../lib/office';
import { basename } from '../lib/storage';
import type { Vault } from '../lib/useVault';
import { formatDate } from '../lib/vault';

const PdfViewer = lazy(() => import('./PdfViewer').then((m) => ({ default: m.PdfViewer })));
const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

interface Props {
  vault: Vault;
  file: LibraryFile;
  page: number;
  terms: string[];
  equipments: string[];
  /** Arquivo recém-adicionado: já abre pedindo equipamento e etiquetas. */
  startEditing: boolean;
  onDelete: () => void;
  notify: (msg: string) => void;
}

/** Um arquivo da biblioteca: PDF, imagem e texto aparecem aqui; o resto abre no programa dele. */
export function FileDetail({ vault, file, page, terms, equipments, startEditing, onDelete, notify }: Props) {
  const [editing, setEditing] = useState(startEditing);
  const kind = fileKind(file.path);
  const { storage, library } = vault;
  const open = () => void openLibraryFile(storage, file.path).catch((e) => notify(`Não foi possível abrir: ${errText(e)}`));

  const noText = library.content.isEmpty(file.path);
  const searchNote = !isSearchable(file.path)
    ? kind === 'image'
      ? null
      : 'A busca acha este tipo de arquivo só pelo nome, equipamento, etiquetas e descrição.'
    : noText
      ? 'Este arquivo não tem texto que dê para ler (escaneado, com senha ou vazio). A busca acha só pelo nome, equipamento, etiquetas e descrição.'
      : null;

  return (
    <>
      <div className="box">
        <div className="box-head">
          <strong className="art-title">{file.title}</strong>
          {file.equipment && <span className="pill">{file.equipment}</span>}
          {file.tags.map((t) => (
            <span key={t} className="art-tag">
              {t}
            </span>
          ))}
          <span className="spacer" />
          <button className="small" onClick={open}>
            Abrir no programa
          </button>
          <button className="ghost small" onClick={() => setEditing((v) => !v)}>
            Editar dados
          </button>
          <button className="ghost small danger-text" onClick={onDelete}>
            Excluir
          </button>
        </div>
        <span className="muted small">
          {basename(file.path)} · alterado em {formatDate(new Date(file.modified))}
        </span>
        {file.description && !editing && <p className="art-desc">{file.description}</p>}
        {searchNote && <span className="muted small">{searchNote}</span>}
        {editing && (
          <MetaForm
            file={file}
            equipments={equipments}
            onCancel={() => setEditing(false)}
            onSave={async (m) => {
              try {
                await library.saveMeta(file.path, m);
                setEditing(false);
                notify('Dados do arquivo salvos');
              } catch (e) {
                notify(`Não foi possível salvar: ${errText(e)}`);
              }
            }}
          />
        )}
      </div>

      {kind === 'pdf' && (
        <Suspense fallback={<p className="muted">Abrindo o PDF…</p>}>
          <PdfViewer storage={storage} path={file.path} modified={file.modified} page={page} terms={terms} />
        </Suspense>
      )}
      {kind === 'image' && <ImagePreview path={file.path} title={file.title} />}
      {isTextFile(file.path) && <TextPreview vault={vault} file={file} />}
      {kind !== 'pdf' && kind !== 'image' && !isTextFile(file.path) && (
        <div className="box art-open">
          <p>Este tipo de arquivo abre no programa dele.</p>
          <button className="primary" onClick={open}>
            Abrir
          </button>
        </div>
      )}
    </>
  );
}

function MetaForm({ file, equipments, onSave, onCancel }: { file: LibraryFile; equipments: string[]; onSave: (m: { title: string; equipment: string; tags: string[]; description: string }) => void; onCancel: () => void }) {
  const [m, setM] = useState({ title: file.title, equipment: file.equipment, tags: file.tags.join(', '), description: file.description });
  return (
    <form
      className="art-meta"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ title: m.title.trim() || basename(file.path), equipment: m.equipment.trim(), tags: parseTags(m.tags), description: m.description.trim() });
      }}
    >
      <div className="grid-2">
        <label className="field span-2">
          Nome na lista
          <input value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} />
        </label>
        <label className="field">
          Equipamento
          <input list="art-equip-file" value={m.equipment} onChange={(e) => setM({ ...m, equipment: e.target.value })} />
        </label>
        <label className="field">
          Etiquetas (separadas por vírgula)
          <input value={m.tags} onChange={(e) => setM({ ...m, tags: e.target.value })} />
        </label>
        <label className="field span-2">
          Descrição
          <textarea rows={2} value={m.description} onChange={(e) => setM({ ...m, description: e.target.value })} />
        </label>
      </div>
      <datalist id="art-equip-file">
        {equipments.map((e) => (
          <option key={e} value={e} />
        ))}
      </datalist>
      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="primary">
          Salvar dados
        </button>
      </div>
    </form>
  );
}

function ImagePreview({ path, title }: { path: string; title: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    setFailed(false);
    imageUrl(path)
      .then((u) => alive && setUrl(u))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [path]);
  if (failed) return <p className="muted">Não foi possível mostrar a imagem.</p>;
  return url ? <img className="art-image" src={url} alt={title} /> : <p className="muted">Carregando a imagem…</p>;
}

const PREVIEW_LIMIT = 200_000;

function TextPreview({ vault, file }: { vault: Vault; file: LibraryFile }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    vault.storage
      .readBytes(file.path)
      .then((b) => alive && setText(decodeText(b)))
      .catch((e) => alive && setText(`Não foi possível ler o arquivo: ${errText(e)}`));
    return () => {
      alive = false;
    };
  }, [vault.storage, file.path, file.modified]);
  if (text === null) return <p className="muted">Carregando…</p>;
  return (
    <div className="box">
      <pre className="art-text">{text.slice(0, PREVIEW_LIMIT)}</pre>
      {text.length > PREVIEW_LIMIT && <span className="muted small">Mostrando só o começo. Abra no programa para ver tudo.</span>}
    </div>
  );
}
