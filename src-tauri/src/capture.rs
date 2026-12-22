//! Captura de tela: congela as telas, abre uma janela de recorte por monitor e
//! entrega a área escolhida para o editor de anotação (na janela principal).
//!
//! As imagens passam para a interface como bytes crus (RGBA), sem PNG no meio,
//! para a tela de recorte abrir rápido.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder};

type CmdResult<T> = Result<T, String>;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

/// Uma janela aberta no momento da captura, em pixels da imagem do monitor.
#[derive(Serialize, Clone, Debug)]
pub struct WinInfo {
    pub rect: Rect,
    pub title: String,
}

pub struct Shot {
    /// Posição e tamanho do monitor na área de trabalho (pixels físicos).
    pub area: Rect,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub windows: Vec<WinInfo>,
}

#[derive(Default)]
pub struct CaptureState {
    shots: Vec<Shot>,
    result: Option<(u32, u32, Vec<u8>)>,
    main_was_visible: bool,
}

pub type SharedCapture = Mutex<CaptureState>;

static BUSY: AtomicBool = AtomicBool::new(false);

#[derive(Serialize)]
pub struct OverlayInfo {
    width: u32,
    height: u32,
    windows: Vec<WinInfo>,
    monitors: usize,
}

/// Começa uma captura (Print Screen, botão Capturar ou bandeja). Roda fora da thread principal.
pub fn start(app: &AppHandle) {
    if BUSY.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = run_start(&app) {
            clear_shots(&app);
            close_overlays(&app);
            BUSY.store(false, Ordering::SeqCst);
            show_main(&app);
            let _ = app.emit_to("main", "captura-erro", e);
        }
    });
}

fn run_start(app: &AppHandle) -> CmdResult<()> {
    let main = app.get_webview_window("main");
    let was_visible = main
        .as_ref()
        .map(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false))
        .unwrap_or(false);
    if was_visible {
        if let Some(w) = &main {
            let _ = w.hide();
        }
        // Dá tempo de o Windows tirar o Ânodo da tela antes de fotografar.
        std::thread::sleep(Duration::from_millis(250));
    }

    let shots = grab_screens()?;
    let count = shots.len();
    let areas: Vec<Rect> = shots.iter().map(|s| s.area.clone()).collect();
    {
        let state = app.state::<SharedCapture>();
        let mut st = state.lock().map_err(|e| e.to_string())?;
        st.shots = shots;
        st.result = None;
        st.main_was_visible = was_visible;
    }

    for (i, area) in areas.iter().enumerate() {
        let label = format!("recorte-{i}");
        let win = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(format!("index.html?recorte={i}").into()))
            .title("Ânodo: captura")
            .decorations(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .visible(false)
            .build()
            .map_err(|e| e.to_string())?;
        let _ = win.set_position(PhysicalPosition::new(area.x, area.y));
        let _ = win.set_size(PhysicalSize::new(area.w, area.h));
    }
    // Se a tela de recorte não avisar que já desenhou, mostra assim mesmo.
    let app2 = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1500));
        for i in 0..count {
            if let Some(w) = app2.get_webview_window(&format!("recorte-{i}")) {
                if !w.is_visible().unwrap_or(true) {
                    let _ = w.show();
                }
            }
        }
    });
    Ok(())
}

#[cfg(windows)]
fn grab_screens() -> CmdResult<Vec<Shot>> {
    let own_pid = std::process::id();
    let monitors = xcap::Monitor::all().map_err(|e| e.to_string())?;
    // Janelas na ordem da frente para trás.
    let windows: Vec<(Rect, String)> = xcap::Window::all()
        .unwrap_or_default()
        .into_iter()
        .filter(|w| w.pid().map(|p| p != own_pid).unwrap_or(true))
        .filter(|w| !w.is_minimized().unwrap_or(false))
        .filter_map(|w| {
            let r = Rect { x: w.x().ok()?, y: w.y().ok()?, w: w.width().ok()?, h: w.height().ok()? };
            (r.w >= 40 && r.h >= 30).then(|| (r, w.title().unwrap_or_default()))
        })
        .collect();

    let mut out = Vec::new();
    for m in monitors {
        let area = Rect {
            x: m.x().map_err(|e| e.to_string())?,
            y: m.y().map_err(|e| e.to_string())?,
            w: m.width().map_err(|e| e.to_string())?,
            h: m.height().map_err(|e| e.to_string())?,
        };
        let img = m.capture_image().map_err(|e| e.to_string())?;
        let (width, height) = img.dimensions();
        // Se a imagem vier em escala diferente da área (DPI), converte as janelas para a escala da imagem.
        let sx = width as f64 / area.w.max(1) as f64;
        let sy = height as f64 / area.h.max(1) as f64;
        let wins = windows
            .iter()
            .filter_map(|(r, title)| clip_to(&area, r).map(|c| (c, title)))
            .map(|(c, title)| WinInfo {
                rect: Rect {
                    x: ((c.x - area.x) as f64 * sx) as i32,
                    y: ((c.y - area.y) as f64 * sy) as i32,
                    w: (c.w as f64 * sx) as u32,
                    h: (c.h as f64 * sy) as u32,
                },
                title: title.clone(),
            })
            .collect();
        out.push(Shot { area, width, height, rgba: img.into_raw(), windows: wins });
    }
    if out.is_empty() {
        return Err("Nenhum monitor encontrado.".into());
    }
    Ok(out)
}

#[cfg(not(windows))]
fn grab_screens() -> CmdResult<Vec<Shot>> {
    Err("A captura de tela só funciona no Windows.".into())
}

/// Parte de `r` que cai dentro de `area` (ou None se não aparece nela).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn clip_to(area: &Rect, r: &Rect) -> Option<Rect> {
    let x1 = r.x.max(area.x);
    let y1 = r.y.max(area.y);
    let x2 = (r.x + r.w as i32).min(area.x + area.w as i32);
    let y2 = (r.y + r.h as i32).min(area.y + area.h as i32);
    (x2 > x1 && y2 > y1).then(|| Rect { x: x1, y: y1, w: (x2 - x1) as u32, h: (y2 - y1) as u32 })
}

/// Recorta uma área de uma imagem RGBA.
pub fn crop_rgba(rgba: &[u8], width: u32, height: u32, x: u32, y: u32, w: u32, h: u32) -> Option<Vec<u8>> {
    if w == 0 || h == 0 || x >= width || y >= height {
        return None;
    }
    let w = w.min(width - x);
    let h = h.min(height - y);
    let mut out = Vec::with_capacity((w * h * 4) as usize);
    for row in y..y + h {
        let start = ((row * width + x) * 4) as usize;
        out.extend_from_slice(rgba.get(start..start + (w * 4) as usize)?);
    }
    Some(out)
}

fn close_overlays(app: &AppHandle) {
    for (label, w) in app.webview_windows() {
        if label.starts_with("recorte-") {
            let _ = w.close();
        }
    }
}

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

#[tauri::command]
pub fn capture_start(app: AppHandle) {
    start(&app);
}

#[tauri::command]
pub fn capture_overlay_info(state: tauri::State<'_, SharedCapture>, index: usize) -> CmdResult<OverlayInfo> {
    let st = state.lock().map_err(|e| e.to_string())?;
    let shot = st.shots.get(index).ok_or("Captura não encontrada.")?;
    Ok(OverlayInfo { width: shot.width, height: shot.height, windows: shot.windows.clone(), monitors: st.shots.len() })
}

#[tauri::command]
pub fn capture_overlay_image(state: tauri::State<'_, SharedCapture>, index: usize) -> CmdResult<tauri::ipc::Response> {
    let st = state.lock().map_err(|e| e.to_string())?;
    let shot = st.shots.get(index).ok_or("Captura não encontrada.")?;
    Ok(tauri::ipc::Response::new(shot.rgba.clone()))
}

/// A tela de recorte já desenhou a imagem: pode aparecer.
#[tauri::command]
pub fn capture_overlay_ready(app: AppHandle, index: usize) {
    if let Some(w) = app.get_webview_window(&format!("recorte-{index}")) {
        let _ = w.show();
        if index == 0 {
            let _ = w.set_focus();
        }
    }
}

/// Área escolhida (em pixels da imagem daquele monitor).
#[tauri::command]
pub fn capture_finish(app: AppHandle, state: tauri::State<'_, SharedCapture>, index: usize, x: u32, y: u32, w: u32, h: u32) -> CmdResult<()> {
    {
        let mut st = state.lock().map_err(|e| e.to_string())?;
        let shot = st.shots.get(index).ok_or("Captura não encontrada.")?;
        let rgba = crop_rgba(&shot.rgba, shot.width, shot.height, x, y, w, h).ok_or("Área inválida.")?;
        let (cw, ch) = (w.min(shot.width - x), h.min(shot.height - y));
        st.result = Some((cw, ch, rgba));
        st.shots.clear();
    }
    close_overlays(&app);
    BUSY.store(false, Ordering::SeqCst);
    show_main(&app);
    app.emit_to("main", "captura-pronta", ()).map_err(|e| e.to_string())
}

/// Esvazia as fotos das telas. Devolve se havia captura em andamento e se a janela principal estava visível.
fn clear_shots(app: &AppHandle) -> (bool, bool) {
    let state = app.state::<SharedCapture>();
    let mut st = match state.lock() {
        Ok(s) => s,
        Err(e) => e.into_inner(),
    };
    let had = !st.shots.is_empty();
    st.shots.clear();
    (had, st.main_was_visible)
}

#[tauri::command]
pub fn capture_cancel(app: AppHandle) {
    let (_, was_visible) = clear_shots(&app);
    close_overlays(&app);
    BUSY.store(false, Ordering::SeqCst);
    if was_visible {
        show_main(&app);
    }
}

/// Uma tela de recorte foi fechada sem escolher nada. Quando é o próprio Ânodo que
/// fecha (fim ou cancelamento), as fotos já foram esvaziadas e não há o que fazer.
pub fn closed_by_user(app: &AppHandle) {
    let (had, was_visible) = clear_shots(app);
    if had {
        close_overlays(app);
        BUSY.store(false, Ordering::SeqCst);
        if was_visible {
            show_main(app);
        }
    }
}

/// Entrega a área recortada ao editor: 8 bytes (largura e altura) + RGBA.
#[tauri::command]
pub fn capture_take(state: tauri::State<'_, SharedCapture>) -> CmdResult<tauri::ipc::Response> {
    let mut st = state.lock().map_err(|e| e.to_string())?;
    let (w, h, rgba) = st.result.take().ok_or("Nenhuma captura pendente.")?;
    let mut out = Vec::with_capacity(8 + rgba.len());
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.extend_from_slice(&rgba);
    Ok(tauri::ipc::Response::new(out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recorta_area_da_imagem() {
        // Imagem 3x2: cada pixel guarda o próprio índice no canal R.
        let rgba: Vec<u8> = (0..6u8).flat_map(|i| [i, 0, 0, 255]).collect();
        let c = crop_rgba(&rgba, 3, 2, 1, 0, 2, 2).unwrap();
        assert_eq!(c.chunks(4).map(|p| p[0]).collect::<Vec<_>>(), vec![1, 2, 4, 5]);
        // Área que passa da borda é cortada; fora da imagem não vale.
        assert_eq!(crop_rgba(&rgba, 3, 2, 2, 1, 5, 5).unwrap().len(), 4);
        assert!(crop_rgba(&rgba, 3, 2, 3, 0, 1, 1).is_none());
    }

    #[test]
    fn janela_so_conta_a_parte_dentro_do_monitor() {
        let tela = Rect { x: 1920, y: 0, w: 1920, h: 1080 };
        let janela = Rect { x: 1800, y: 100, w: 400, h: 300 };
        assert_eq!(clip_to(&tela, &janela), Some(Rect { x: 1920, y: 100, w: 280, h: 300 }));
        assert_eq!(clip_to(&tela, &Rect { x: 0, y: 0, w: 100, h: 100 }), None);
    }
}
