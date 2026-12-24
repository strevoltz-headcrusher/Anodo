//! Lembretes da Agenda. A interface manda a lista do que está por vir e este
//! lado avisa na hora certa, mesmo com a janela escondida na bandeja.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

#[derive(Deserialize, Clone, Debug)]
pub struct Reminder {
    /// Muda quando o evento muda de hora, para avisar de novo.
    id: String,
    /// Quando avisar (epoch em ms).
    at: u64,
    /// Depois disto não adianta mais avisar (PC ligado tarde).
    until: u64,
    title: String,
    text: String,
}

/// Já avisados: id -> quando. Fica no PC para não repetir ao reabrir o app.
#[derive(Serialize, Deserialize, Default)]
struct Fired(HashMap<String, u64>);

#[derive(Default)]
pub struct Shared {
    list: Mutex<Vec<Reminder>>,
}

const KEEP_MS: u64 = 45 * 86_400_000;

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// O que precisa ser avisado agora. Marca como avisado e esquece os muito antigos.
fn take_due(list: &[Reminder], fired: &mut Fired, now: u64) -> Vec<Reminder> {
    fired.0.retain(|_, t| *t + KEEP_MS > now);
    let mut out = Vec::new();
    for r in list {
        if r.at <= now && now < r.until && !fired.0.contains_key(&r.id) {
            fired.0.insert(r.id.clone(), now);
            out.push(r.clone());
        }
    }
    out
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("lembretes.json"))
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let path = file(&app);
        let mut fired: Fired = path.as_ref().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        loop {
            std::thread::sleep(Duration::from_secs(5));
            let list = app.state::<Shared>().list.lock().unwrap().clone();
            let due = take_due(&list, &mut fired, now_ms());
            if due.is_empty() {
                continue;
            }
            if let Some(p) = &path {
                if let Some(d) = p.parent() {
                    let _ = std::fs::create_dir_all(d);
                }
                let _ = std::fs::write(p, serde_json::to_vec(&fired).unwrap_or_default());
            }
            for r in due {
                if let Err(e) = show(&app, &r) {
                    eprintln!("lembrete não apareceu: {e}");
                }
            }
        }
    });
}

#[cfg(windows)]
fn show(app: &AppHandle, r: &Reminder) -> Result<(), String> {
    use tauri::Emitter;
    use tauri_winrt_notification::{Duration as Long, Toast};
    // O instalador registra o atalho com este identificador; rodando sem instalar usa o do PowerShell.
    let id = if tauri::is_dev() { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() };
    let app = app.clone();
    Toast::new(&id)
        .title(&r.title)
        .text1(&r.text)
        .duration(Long::Long)
        .on_activated(move |_| {
            crate::capture::show_main(&app);
            let _ = app.emit_to("main", "abrir-agenda", ());
            Ok(())
        })
        .show()
        .map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn show(_app: &AppHandle, r: &Reminder) -> Result<(), String> {
    println!("lembrete: {} · {}", r.title, r.text);
    Ok(())
}

/// Troca a lista de lembretes que estão por vir.
#[tauri::command]
pub fn reminders_set(state: tauri::State<'_, Shared>, list: Vec<Reminder>) {
    *state.list.lock().unwrap() = list;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(id: &str, at: u64, until: u64) -> Reminder {
        Reminder { id: id.into(), at, until, title: String::new(), text: String::new() }
    }

    #[test]
    fn avisa_uma_vez_na_hora_certa() {
        let list = [r("a", 100, 200), r("b", 150, 300), r("velho", 10, 90)];
        let mut fired = Fired::default();
        let ids = |v: Vec<Reminder>| v.into_iter().map(|x| x.id).collect::<Vec<_>>();
        assert!(ids(take_due(&list, &mut fired, 99)).is_empty());
        assert_eq!(ids(take_due(&list, &mut fired, 120)), ["a"]);
        assert_eq!(ids(take_due(&list, &mut fired, 160)), ["b"]);
        assert!(ids(take_due(&list, &mut fired, 170)).is_empty());
    }

    #[test]
    fn esquece_os_antigos() {
        let mut fired = Fired(HashMap::from([("x".into(), 1), ("y".into(), KEEP_MS)]));
        take_due(&[], &mut fired, KEEP_MS + 10);
        assert_eq!(fired.0.len(), 1);
    }
}
