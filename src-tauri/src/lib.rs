//! Ânodo: lado nativo (Windows). Aqui ficam só as operações de arquivo da
//! pasta de notas. Toda a regra do app mora no frontend (src/), para que a
//! versão web reaproveite o mesmo código.

use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    path: String,
    kind: &'static str,
    modified: u64,
}

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Junta a raiz com um caminho relativo, recusando qualquer coisa que saia da pasta.
pub fn resolve(root: &str, rel: &str) -> CmdResult<PathBuf> {
    let root = PathBuf::from(root);
    if !root.is_absolute() {
        return Err("A pasta de notas precisa ser um caminho absoluto.".into());
    }
    let rel_path = Path::new(rel);
    for c in rel_path.components() {
        match c {
            Component::Normal(_) => {}
            Component::CurDir => {}
            _ => return Err(format!("Caminho inválido: {rel}")),
        }
    }
    Ok(root.join(rel_path))
}

fn to_rel(root: &Path, p: &Path) -> Option<String> {
    let rel = p.strip_prefix(root).ok()?;
    let parts: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[tauri::command]
fn vault_list(root: String) -> CmdResult<Vec<Entry>> {
    let root_path = PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err(format!("Pasta não encontrada: {root}"));
    }
    let mut out = Vec::new();
    for item in WalkDir::new(&root_path).max_depth(16).follow_links(false) {
        let Ok(item) = item else { continue };
        let Some(rel) = to_rel(&root_path, item.path()) else { continue };
        let Ok(meta) = item.metadata() else { continue };
        let kind = if meta.is_dir() {
            "dir"
        } else if meta.is_file() {
            "file"
        } else {
            continue;
        };
        out.push(Entry { path: rel, kind, modified: modified_ms(&meta) });
    }
    Ok(out)
}

#[tauri::command]
fn vault_read(root: String, path: String) -> CmdResult<String> {
    let p = resolve(&root, &path)?;
    let bytes = fs::read(&p).map_err(err)?;
    // Muitos .txt antigos do Bloco de Notas estão em ANSI (Windows-1252), não UTF-8.
    Ok(match String::from_utf8(bytes) {
        Ok(s) => s.trim_start_matches('\u{feff}').to_string(),
        Err(e) => e.into_bytes().iter().map(|&b| cp1252(b)).collect(),
    })
}

/// Grava de forma segura: escreve num arquivo temporário e troca no final,
/// para nunca deixar uma nota pela metade se a energia cair.
#[tauri::command]
fn vault_write(root: String, path: String, content: String) -> CmdResult<()> {
    let p = resolve(&root, &path)?;
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    let tmp = p.with_extension(format!(
        "{}.anodo-tmp",
        p.extension().and_then(|e| e.to_str()).unwrap_or("")
    ));
    {
        let mut f = fs::File::create(&tmp).map_err(err)?;
        f.write_all(content.as_bytes()).map_err(err)?;
        f.sync_all().map_err(err)?;
    }
    fs::rename(&tmp, &p).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        err(e)
    })
}

#[tauri::command]
fn vault_mkdir(root: String, path: String) -> CmdResult<()> {
    fs::create_dir_all(resolve(&root, &path)?).map_err(err)
}

#[tauri::command]
fn vault_rename(root: String, from: String, to: String) -> CmdResult<()> {
    let a = resolve(&root, &from)?;
    let b = resolve(&root, &to)?;
    if b.exists() {
        return Err(format!("Já existe: {to}"));
    }
    if let Some(parent) = b.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    fs::rename(a, b).map_err(err)
}

#[tauri::command]
fn vault_exists(root: String, path: String) -> CmdResult<bool> {
    Ok(resolve(&root, &path)?.exists())
}

/// Apaga de vez, mas só dentro da Lixeira do Ânodo. Excluir uma nota é sempre
/// mover para a Lixeira; daqui nada sai sem passar por lá.
#[tauri::command]
fn vault_remove(root: String, path: String) -> CmdResult<()> {
    let norm = path.replace('\\', "/");
    if !norm.starts_with(".anodo/lixeira/") || norm.trim_end_matches('/') == ".anodo/lixeira" {
        return Err("Só é possível apagar de vez itens da Lixeira.".into());
    }
    let p = resolve(&root, &path)?;
    if p.is_dir() {
        fs::remove_dir_all(p).map_err(err)
    } else if p.exists() {
        fs::remove_file(p).map_err(err)
    } else {
        Ok(())
    }
}

/// Copia os .txt e .md de uma pasta qualquer para dentro da pasta de notas,
/// sem apagar nada da origem e sem sobrescrever nada do destino.
#[tauri::command]
fn vault_import(root: String, source: String, dest: String) -> CmdResult<u32> {
    let src = PathBuf::from(&source);
    if !src.is_dir() {
        return Err(format!("Pasta não encontrada: {source}"));
    }
    let name = src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Importados".into());
    let target_root = resolve(&root, &dest)?.join(name);
    let mut count = 0;
    for item in WalkDir::new(&src).max_depth(16).follow_links(false) {
        let Ok(item) = item else { continue };
        if !item.file_type().is_file() {
            continue;
        }
        let ext = item.path().extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
        if ext != "txt" && ext != "md" {
            continue;
        }
        let Ok(rel) = item.path().strip_prefix(&src) else { continue };
        let target = free_target(&target_root.join(rel));
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(err)?;
        }
        fs::copy(item.path(), &target).map_err(err)?;
        count += 1;
    }
    Ok(count)
}

fn free_target(p: &Path) -> PathBuf {
    if !p.exists() {
        return p.to_path_buf();
    }
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    for i in 2.. {
        let candidate = p.with_file_name(format!("{stem} ({i}).{ext}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    unreachable!()
}

/// Windows-1252 para Unicode (só a faixa 0x80–0x9F difere do Latin-1).
fn cp1252(b: u8) -> char {
    const HIGH: [char; 32] = [
        '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘',
        '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
    ];
    if (0x80..0xA0).contains(&b) {
        HIGH[(b - 0x80) as usize]
    } else {
        b as char
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            vault_list,
            vault_read,
            vault_write,
            vault_mkdir,
            vault_rename,
            vault_exists,
            vault_remove,
            vault_import
        ])
        .run(tauri::generate_context!())
        .expect("erro ao iniciar o Ânodo");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> (tempfile::TempDir, String) {
        let d = tempfile::tempdir().unwrap();
        let s = d.path().to_string_lossy().into_owned();
        (d, s)
    }

    #[test]
    fn recusa_caminho_que_sai_da_pasta() {
        let (_d, r) = root();
        assert!(resolve(&r, "../fora.md").is_err());
        assert!(resolve(&r, "a/../../fora.md").is_err());
        assert!(resolve(&r, "Clientes/Cliente X/OS.md").is_ok());
    }

    #[test]
    fn grava_le_e_lista() {
        let (_d, r) = root();
        vault_write(r.clone(), "Clientes/Cliente X/OS 4471.md".into(), "# OS\n".into()).unwrap();
        assert_eq!(vault_read(r.clone(), "Clientes/Cliente X/OS 4471.md".into()).unwrap(), "# OS\n");
        let list = vault_list(r.clone()).unwrap();
        assert!(list.iter().any(|e| e.path == "Clientes/Cliente X/OS 4471.md" && e.kind == "file"));
        assert!(list.iter().any(|e| e.path == "Clientes" && e.kind == "dir"));
        assert!(!list.iter().any(|e| e.path.ends_with(".anodo-tmp")));
    }

    #[test]
    fn le_txt_em_ansi() {
        let (d, r) = root();
        fs::write(d.path().join("velho.txt"), [b'a', 0xE7, 0xE3, b'o', 0x96]).unwrap();
        assert_eq!(vault_read(r, "velho.txt".into()).unwrap(), "a\u{e7}\u{e3}o\u{2013}");
    }

    #[test]
    fn so_apaga_dentro_da_lixeira() {
        let (_d, r) = root();
        vault_write(r.clone(), "nota.md".into(), "x".into()).unwrap();
        vault_write(r.clone(), ".anodo/lixeira/20261210-1000/nota.md".into(), "x".into()).unwrap();
        assert!(vault_remove(r.clone(), "nota.md".into()).is_err());
        assert!(vault_remove(r.clone(), ".anodo/lixeira".into()).is_err());
        assert!(vault_remove(r.clone(), ".anodo/lixeira/../../nota.md".into()).is_err());
        vault_remove(r.clone(), ".anodo/lixeira/20261210-1000".into()).unwrap();
        assert!(!vault_exists(r.clone(), ".anodo/lixeira/20261210-1000".into()).unwrap());
        assert!(vault_exists(r, "nota.md".into()).unwrap());
    }

    #[test]
    fn importa_sem_sobrescrever() {
        let (_d, r) = root();
        let src = tempfile::tempdir().unwrap();
        fs::create_dir_all(src.path().join("sub")).unwrap();
        fs::write(src.path().join("a.txt"), "1").unwrap();
        fs::write(src.path().join("sub/b.md"), "2").unwrap();
        fs::write(src.path().join("foto.jpg"), "x").unwrap();
        let s = src.path().to_string_lossy().into_owned();
        assert_eq!(vault_import(r.clone(), s.clone(), "Importados".into()).unwrap(), 2);
        assert_eq!(vault_import(r.clone(), s, "Importados".into()).unwrap(), 2);
        let name = src.path().file_name().unwrap().to_string_lossy().into_owned();
        assert!(vault_exists(r.clone(), format!("Importados/{name}/a (2).txt")).unwrap());
    }
}
