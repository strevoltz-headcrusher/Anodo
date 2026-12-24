//! Ânodo: lado nativo (Windows). Aqui ficam só as operações de arquivo da
//! pasta de notas. Toda a regra do app mora no frontend (src/), para que a
//! versão web reaproveite o mesmo código.

mod capture;
mod google;
mod reminders;

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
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

/// Histórico de versões: fica fora da listagem geral (pode ter milhares de arquivos).
const HISTORY_DIR: &str = ".anodo/historico";
/// Só nestas áreas algo pode ser apagado de vez.
const REMOVABLE: [&str; 2] = [".anodo/lixeira", HISTORY_DIR];

fn walk(root_path: &Path, start: &Path, skip_history: bool) -> Vec<Entry> {
    let mut out = Vec::new();
    let history = root_path.join(HISTORY_DIR);
    let walker = WalkDir::new(start)
        .max_depth(16)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| !(skip_history && e.path() == history));
    for item in walker {
        let Ok(item) = item else { continue };
        let Some(rel) = to_rel(root_path, item.path()) else { continue };
        if rel.ends_with(".anodo-tmp") {
            continue;
        }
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
    out
}

#[tauri::command]
fn vault_list(root: String) -> CmdResult<Vec<Entry>> {
    let root_path = PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err(format!("Pasta não encontrada: {root}"));
    }
    Ok(walk(&root_path, &root_path, true))
}

/// Tudo dentro de uma subpasta (usado para o histórico de uma nota).
#[tauri::command]
fn vault_list_under(root: String, path: String) -> CmdResult<Vec<Entry>> {
    let dir = resolve(&root, &path)?;
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let root_path = PathBuf::from(&root);
    Ok(walk(&root_path, &dir, false).into_iter().filter(|e| e.path != path).collect())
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
    write_atomic(&resolve(&root, &path)?, content.as_bytes())
}

/// Imagens e outros arquivos binários: devolve os bytes crus (sem JSON no caminho).
#[tauri::command]
fn vault_read_bytes(root: String, path: String) -> CmdResult<tauri::ipc::Response> {
    Ok(tauri::ipc::Response::new(fs::read(resolve(&root, &path)?).map_err(err)?))
}

/// Grava um arquivo binário (imagem). Os bytes vêm em base64 dentro do JSON:
/// funciona em qualquer caminho do IPC do Windows (o corpo cru nem sempre chega cru).
#[tauri::command]
fn vault_write_base64(root: String, path: String, data: String) -> CmdResult<()> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(err)?;
    write_atomic(&resolve(&root, &path)?, &bytes)
}

/// Lê uma imagem de fora da pasta de notas (foto escolhida no PC ou arrastada para o app).
#[tauri::command]
fn read_external_image(path: String) -> CmdResult<tauri::ipc::Response> {
    let p = PathBuf::from(&path);
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !["png", "jpg", "jpeg", "webp", "gif", "bmp"].contains(&ext.as_str()) {
        return Err("Escolha uma imagem (PNG, JPG, WEBP, GIF ou BMP).".into());
    }
    if !p.is_file() {
        return Err(format!("Arquivo não encontrado: {path}"));
    }
    Ok(tauri::ipc::Response::new(fs::read(p).map_err(err)?))
}

/// Tipos aceitos na biblioteca (a mesma lista de src/lib/library.ts). Fica de fora tudo que
/// o Windows executaria ao abrir: a pasta é sincronizada e pode receber arquivo de outro PC.
const LIBRARY_EXT: [&str; 35] = [
    "pdf", "png", "jpg", "jpeg", "webp", "gif", "bmp", "xlsx", "xlsm", "xls", "csv", "ods", "docx", "doc", "odt", "rtf",
    "pptx", "ppt", "txt", "md", "log", "cfg", "conf", "json", "xml", "yaml", "yml", "vsdx", "vsd", "drawio", "dwg", "dxf",
    "kml", "kmz", "zip",
];

fn library_ext_ok(p: &Path) -> bool {
    let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    LIBRARY_EXT.contains(&ext.as_str())
}

/// Copia arquivos escolhidos no PC para a biblioteca, sem sobrescrever nada. Devolve os caminhos novos.
#[tauri::command(async)]
fn library_add(root: String, sources: Vec<String>, dest: String) -> CmdResult<Vec<String>> {
    let root_path = PathBuf::from(&root);
    let dir = resolve(&root, &dest)?;
    fs::create_dir_all(&dir).map_err(err)?;
    let mut out = Vec::new();
    for source in sources {
        let src = PathBuf::from(&source);
        if !library_ext_ok(&src) || !src.is_file() {
            return Err(format!("Este arquivo não pode entrar na biblioteca: {source}"));
        }
        let Some(name) = src.file_name() else { continue };
        let target = free_target(&dir.join(name));
        let tmp = target.with_extension(format!("{}.anodo-tmp", target.extension().and_then(|e| e.to_str()).unwrap_or("")));
        fs::copy(&src, &tmp).and_then(|_| fs::rename(&tmp, &target)).map_err(|e| {
            let _ = fs::remove_file(&tmp);
            err(e)
        })?;
        out.extend(to_rel(&root_path, &target));
    }
    Ok(out)
}

/// Caminho de um arquivo da biblioteca, só se ele puder ser aberto.
fn library_file(root: &str, path: &str) -> CmdResult<PathBuf> {
    let p = resolve(root, path)?;
    if !path.replace('\\', "/").starts_with("Artefatos/") || !library_ext_ok(&p) {
        return Err("Só dá para abrir arquivos da biblioteca.".into());
    }
    if !p.is_file() {
        return Err(format!("Arquivo não encontrado: {path}"));
    }
    // Barras do próprio sistema: o Windows não abre um caminho com as duas misturadas.
    Ok(p.components().collect())
}

/// Abre um arquivo da biblioteca no programa padrão (Excel, Word, leitor de PDF...).
#[tauri::command(async)]
fn library_open(root: String, path: String) -> CmdResult<()> {
    open::that_detached(library_file(&root, &path)?).map_err(err)
}

fn write_atomic(p: &Path, content: &[u8]) -> CmdResult<()> {
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    let tmp = p.with_extension(format!(
        "{}.anodo-tmp",
        p.extension().and_then(|e| e.to_str()).unwrap_or("")
    ));
    {
        let mut f = fs::File::create(&tmp).map_err(err)?;
        f.write_all(content).map_err(err)?;
        f.sync_all().map_err(err)?;
    }
    fs::rename(&tmp, p).map_err(|e| {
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
    // Erro de leitura (Drive fora do ar) não pode virar "não existe": alguém gravaria por cima.
    resolve(&root, &path)?.try_exists().map_err(err)
}

/// Apaga de vez, mas só dentro da Lixeira do Ânodo (e versões antigas do histórico).
/// Excluir uma nota é sempre mover para a Lixeira; daqui nada sai sem passar por lá.
#[tauri::command]
fn vault_remove(root: String, path: String) -> CmdResult<()> {
    let norm = path.replace('\\', "/");
    let inside = REMOVABLE.iter().any(|area| norm.starts_with(&format!("{area}/")) && norm.trim_end_matches('/') != *area);
    if !inside {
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

// ---------- Bandeja, fechar no X, Print Screen ----------

/// Fechar no X manda para a bandeja (o Ânodo continua rodando para o Print Screen).
static CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(true);
const PRINT_SCREEN: &str = "PrintScreen";
/// Argumento usado quando o Windows abre o Ânodo junto com o sistema.
const START_MINIMIZED: &str = "--minimizado";

#[tauri::command]
fn set_close_to_tray(enabled: bool) {
    CLOSE_TO_TRAY.store(enabled, Ordering::SeqCst);
}

/// Liga ou desliga o Print Screen. Devolve se a tecla ficou com o Ânodo
/// (o Windows 11 pode estar segurando a tecla para a Ferramenta de Captura).
#[tauri::command]
fn printscreen_set(app: AppHandle, enabled: bool) -> CmdResult<bool> {
    let gs = app.global_shortcut();
    if gs.is_registered(PRINT_SCREEN) {
        if enabled {
            return Ok(true);
        }
        gs.unregister(PRINT_SCREEN).map_err(err)?;
        return Ok(false);
    }
    if !enabled {
        return Ok(false);
    }
    Ok(gs
        .on_shortcut(PRINT_SCREEN, |app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                capture::start(app);
            }
        })
        .is_ok())
}

/// Abre a tela do Windows onde se desliga "Usar a tecla Print Screen para abrir a captura de tela".
#[tauri::command]
fn open_windows_printscreen_settings() -> CmdResult<()> {
    #[cfg(windows)]
    {
        std::process::Command::new("explorer").arg("ms-settings:easeofaccess-keyboard").spawn().map_err(err)?;
    }
    Ok(())
}

/// Sair de verdade (menu da bandeja), depois que a interface guardou tudo.
#[tauri::command]
fn app_quit(app: AppHandle) {
    app.exit(0);
}

fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "abrir", "Abrir o Ânodo", true, None::<&str>)?;
    let shot = MenuItem::with_id(app, "capturar", "Capturar tela", true, None::<&str>)?;
    let image = MenuItem::with_id(app, "abrir-imagem", "Abrir imagem para anotar…", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "sair", "Sair", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &shot, &image, &sep, &quit])?;
    let mut tray = TrayIconBuilder::with_id("anodo")
        .tooltip("Ânodo (Print Screen captura a tela)")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "abrir" => capture::show_main(app),
            "capturar" => capture::start(app),
            "abrir-imagem" => {
                capture::show_main(app);
                let _ = app.emit_to("main", "bandeja-abrir-imagem", ());
            }
            "sair" => {
                // A interface grava o que estiver pendente e chama app_quit; se não responder, sai assim mesmo.
                let _ = app.emit_to("main", "sair-pedido", ());
                let app = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(4));
                    app.exit(0);
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                capture::show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Abrir o Ânodo de novo (menu Iniciar) só traz a janela que já está na bandeja.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| capture::show_main(app)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec![START_MINIMIZED])))
        .manage(capture::SharedCapture::default())
        .manage(reminders::Shared::default())
        .setup(|app| {
            build_tray(app)?;
            reminders::start(app.handle().clone());
            // Print Screen ligado por padrão; a interface desliga se a pessoa preferir.
            let _ = printscreen_set(app.handle().clone(), true);
            let minimized = std::env::args().any(|a| a == START_MINIMIZED);
            if !minimized {
                capture::show_main(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // Tela de recorte fechada por fora (Alt+F4): cancela a captura, senão o Print Screen ficaria preso.
                if window.label().starts_with("recorte-") {
                    capture::closed_by_user(window.app_handle());
                }
                if window.label() == "main" && CLOSE_TO_TRAY.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.emit_to("main", "janela-escondida", ());
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            vault_list,
            vault_list_under,
            vault_read,
            vault_read_bytes,
            vault_write_base64,
            read_external_image,
            vault_write,
            vault_mkdir,
            vault_rename,
            vault_exists,
            vault_remove,
            vault_import,
            library_add,
            library_open,
            set_close_to_tray,
            printscreen_set,
            open_windows_printscreen_settings,
            app_quit,
            google::google_status,
            google::google_connect,
            google::google_cancel,
            google::google_disconnect,
            google::google_request,
            google::google_open,
            reminders::reminders_set,
            capture::capture_start,
            capture::capture_overlay_info,
            capture::capture_overlay_image,
            capture::capture_overlay_ready,
            capture::capture_finish,
            capture::capture_cancel,
            capture::capture_take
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
    fn historico_fica_fora_da_lista_geral_e_pode_ser_limpo() {
        let (_d, r) = root();
        vault_write(r.clone(), "nota.md".into(), "x".into()).unwrap();
        vault_write(r.clone(), ".anodo/historico/nota.md/20261218-110000-000_+1-0.md".into(), "x".into()).unwrap();
        let list = vault_list(r.clone()).unwrap();
        assert!(list.iter().any(|e| e.path == ".anodo"));
        assert!(!list.iter().any(|e| e.path.starts_with(".anodo/historico")));
        let hist = vault_list_under(r.clone(), ".anodo/historico/nota.md".into()).unwrap();
        assert_eq!(hist.len(), 1);
        assert!(vault_list_under(r.clone(), "nao-existe".into()).unwrap().is_empty());
        assert!(vault_remove(r.clone(), ".anodo/historico".into()).is_err());
        vault_remove(r.clone(), ".anodo/historico/nota.md/20261218-110000-000_+1-0.md".into()).unwrap();
        assert!(vault_list_under(r, ".anodo/historico/nota.md".into()).unwrap().is_empty());
    }

    #[test]
    fn grava_imagem_em_base64() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path().to_string_lossy().to_string();
        vault_write_base64(r.clone(), "Anexos/2026/12/a.png".into(), "AQID/w==".into()).unwrap();
        assert_eq!(fs::read(dir.path().join("Anexos/2026/12/a.png")).unwrap(), vec![1, 2, 3, 255]);
        assert!(vault_write_base64(r, "x.png".into(), "%%".into()).is_err());
    }

    #[test]
    fn so_le_imagens_de_fora() {
        let src = tempfile::tempdir().unwrap();
        let foto = src.path().join("foto.JPG");
        fs::write(&foto, [1u8, 2, 3]).unwrap();
        assert!(read_external_image(foto.to_string_lossy().into_owned()).is_ok());
        let txt = src.path().join("senhas.txt");
        fs::write(&txt, "x").unwrap();
        assert!(read_external_image(txt.to_string_lossy().into_owned()).is_err());
        assert!(read_external_image(src.path().join("nao.png").to_string_lossy().into_owned()).is_err());
    }

    #[test]
    fn biblioteca_copia_sem_sobrescrever() {
        let (_d, r) = root();
        let src = tempfile::tempdir().unwrap();
        let pdf = src.path().join("Manual.pdf");
        fs::write(&pdf, "1").unwrap();
        let exe = src.path().join("virus.exe");
        fs::write(&exe, "x").unwrap();
        let s = pdf.to_string_lossy().into_owned();
        assert_eq!(library_add(r.clone(), vec![s.clone()], "Artefatos".into()).unwrap(), vec!["Artefatos/Manual.pdf"]);
        assert_eq!(library_add(r.clone(), vec![s], "Artefatos".into()).unwrap(), vec!["Artefatos/Manual (2).pdf"]);
        assert!(pdf.is_file());
        assert!(library_add(r, vec![exe.to_string_lossy().into_owned()], "Artefatos".into()).is_err());
    }

    #[test]
    fn so_abre_arquivo_da_biblioteca() {
        let (_d, r) = root();
        for p in ["Artefatos/a.pdf", "Artefatos/a.bat", "fora.pdf"] {
            vault_write(r.clone(), p.into(), "x".into()).unwrap();
        }
        assert!(library_file(&r, "Artefatos/a.pdf").is_ok());
        assert!(library_file(&r, "Artefatos/a.bat").is_err());
        assert!(library_file(&r, "fora.pdf").is_err());
        assert!(library_file(&r, "Artefatos/../fora.pdf").is_err());
        assert!(library_file(&r, "Artefatos/nao.pdf").is_err());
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
