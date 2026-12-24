//! Ligação com o Google Agenda. O login acontece no navegador da pessoa; a
//! chave de acesso fica no Gerenciador de Credenciais do Windows e nunca passa
//! pela interface nem pela pasta de notas. A interface só pede consultas à API
//! da Agenda, e este arquivo recusa qualquer outro endereço.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::AppHandle;

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const API: &str = "https://www.googleapis.com/calendar/v3";
const SCOPE_EVENTS: &str = "https://www.googleapis.com/auth/calendar.events";
const SCOPE_LIST: &str = "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
/// Tempo para a pessoa autorizar no navegador.
const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

/// Os erros começam com um código que a interface entende: "login:" (precisa
/// conectar de novo), "rede:" (sem internet) ou "erro:".
type R<T> = Result<T, String>;

fn net(e: impl std::fmt::Display) -> String {
    format!("rede: {e}")
}
fn bad(e: impl std::fmt::Display) -> String {
    format!("erro: {e}")
}

// ---------- Onde ficam as chaves ----------

#[derive(Serialize, Deserialize, Clone)]
struct Client {
    id: String,
    secret: String,
}

#[cfg(windows)]
mod vault {
    const SERVICE: &str = "br.com.amtech.anodo.google";
    fn entry(name: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, name).map_err(super::bad)
    }
    pub fn get(name: &str) -> Result<Option<String>, String> {
        match entry(name)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(super::bad(e)),
        }
    }
    pub fn set(name: &str, value: &str) -> Result<(), String> {
        entry(name)?.set_password(value).map_err(super::bad)
    }
    pub fn delete(name: &str) -> Result<(), String> {
        match entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(super::bad(e)),
        }
    }
}

/// Fora do Windows (só desenvolvimento e testes) as chaves ficam na memória.
#[cfg(not(windows))]
mod vault {
    use std::collections::HashMap;
    use std::sync::Mutex;
    static MEM: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
    pub fn get(name: &str) -> Result<Option<String>, String> {
        Ok(MEM.lock().unwrap().as_ref().and_then(|m| m.get(name).cloned()))
    }
    pub fn set(name: &str, value: &str) -> Result<(), String> {
        MEM.lock().unwrap().get_or_insert_with(HashMap::new).insert(name.into(), value.into());
        Ok(())
    }
    pub fn delete(name: &str) -> Result<(), String> {
        if let Some(m) = MEM.lock().unwrap().as_mut() {
            m.remove(name);
        }
        Ok(())
    }
}

fn load_client() -> R<Option<Client>> {
    Ok(vault::get("cliente")?.and_then(|s| serde_json::from_str(&s).ok()))
}

// ---------- HTTP ----------

fn agent() -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    ureq::Agent::config_builder()
        .https_only(true)
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(30)))
        // Certificados do Windows: funciona também atrás de antivírus e proxy de empresa.
        .tls_config(TlsConfig::builder().provider(TlsProvider::NativeTls).root_certs(RootCerts::PlatformVerifier).build())
        .build()
        .new_agent()
}

fn read_json(mut resp: ureq::http::Response<ureq::Body>) -> R<(u16, Value)> {
    let status = resp.status().as_u16();
    let text = resp.body_mut().with_config().limit(32 * 1024 * 1024).read_to_string().map_err(net)?;
    Ok((status, serde_json::from_str(&text).unwrap_or(Value::Null)))
}

fn post_form(url: &str, form: &[(&str, &str)]) -> R<(u16, Value)> {
    read_json(agent().post(url).send_form(form.iter().copied()).map_err(net)?)
}

// ---------- Token de acesso ----------

struct Access {
    token: String,
    until: Instant,
}
static ACCESS: Mutex<Option<Access>> = Mutex::new(None);

fn remember(v: &Value) -> R<String> {
    let token = v["access_token"].as_str().ok_or_else(|| bad("o Google não devolveu o acesso"))?.to_string();
    let secs = v["expires_in"].as_u64().unwrap_or(3600).saturating_sub(120).max(30);
    *ACCESS.lock().unwrap() = Some(Access { token: token.clone(), until: Instant::now() + Duration::from_secs(secs) });
    Ok(token)
}

fn access_token(force: bool) -> R<String> {
    if !force {
        if let Some(a) = ACCESS.lock().unwrap().as_ref() {
            if a.until > Instant::now() {
                return Ok(a.token.clone());
            }
        }
    }
    let (Some(client), Some(refresh)) = (load_client()?, vault::get("acesso")?) else {
        return Err("login: não conectado".into());
    };
    let (status, v) = post_form(
        TOKEN_URL,
        &[("client_id", &client.id), ("client_secret", &client.secret), ("refresh_token", &refresh), ("grant_type", "refresh_token")],
    )?;
    if status == 200 {
        return remember(&v);
    }
    let code = v["error"].as_str().unwrap_or("");
    if is_login_error(code) {
        // Acesso retirado na conta Google ou vencido: só conectando de novo.
        vault::delete("acesso")?;
        return Err("login: o Google pediu para conectar de novo".into());
    }
    Err(if status >= 500 { net(format!("Google respondeu {status}")) } else { bad(format!("{code} ({status})")) })
}

fn is_login_error(code: &str) -> bool {
    matches!(code, "invalid_grant" | "invalid_client" | "unauthorized_client" | "deleted_client")
}

// ---------- Login no navegador ----------

static CANCEL: AtomicBool = AtomicBool::new(false);
static CONNECTING: Mutex<()> = Mutex::new(());

fn random() -> R<String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(bad)?;
    Ok(URL_SAFE_NO_PAD.encode(b))
}

fn enc(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

fn dec(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = (b[i] == b'%').then(|| b.get(i + 1..i + 3)).flatten().and_then(|h| std::str::from_utf8(h).ok()).and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(v) => {
                out.push(v);
                i += 3;
            }
            None => {
                out.push(if b[i] == b'+' { b' ' } else { b[i] });
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn login_url(client_id: &str, redirect: &str, state: &str, verifier: &str) -> String {
    let scope = format!("{SCOPE_EVENTS} {SCOPE_LIST}");
    let q = [
        ("client_id", client_id),
        ("redirect_uri", redirect),
        ("response_type", "code"),
        ("scope", &scope),
        ("code_challenge", &challenge(verifier)),
        ("code_challenge_method", "S256"),
        ("state", state),
        ("access_type", "offline"),
        ("prompt", "consent"),
    ];
    let q: Vec<String> = q.iter().map(|(k, v)| format!("{k}={}", enc(v))).collect();
    format!("{AUTH_URL}?{}", q.join("&"))
}

#[derive(Debug, PartialEq)]
enum Callback {
    Code(String),
    Denied(String),
    /// Outra coisa bateu na porta (favicon, outra aba): ignora e continua esperando.
    Other,
}

/// Lê a volta do navegador: "GET /?state=…&code=… HTTP/1.1". Só vale com o nosso `state`.
fn parse_callback(first_line: &str, state: &str) -> Callback {
    let mut parts = first_line.split_whitespace();
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else { return Callback::Other };
    let Some((_, query)) = target.split_once('?') else { return Callback::Other };
    let get = |name: &str| query.split('&').find_map(|p| p.split_once('=').filter(|(k, _)| *k == name).map(|(_, v)| dec(v)));
    if get("state").as_deref() != Some(state) {
        return Callback::Other;
    }
    if let Some(e) = get("error") {
        return Callback::Denied(e);
    }
    get("code").map_or(Callback::Other, Callback::Code)
}

fn reply(mut s: TcpStream, ok: bool) {
    let (title, text) = if ok {
        ("Tudo certo", "O Google autorizou. Pode fechar esta aba e voltar ao app.")
    } else {
        ("Nada por aqui", "Volte ao app e clique em Conectar de novo.")
    };
    let body = format!(
        "<!doctype html><html lang=\"pt-BR\"><meta charset=\"utf-8\"><title>{title}</title><body style=\"font-family:'Segoe UI',sans-serif;text-align:center;padding-top:18vh;color:#142033\"><h1>{title}</h1><p>{text}</p></body></html>"
    );
    let _ = write!(
        s,
        "HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        if ok { "200 OK" } else { "404 Not Found" },
        body.len()
    );
}

fn first_line(s: &mut TcpStream) -> String {
    let _ = s.set_nonblocking(false);
    let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
    let mut buf = Vec::new();
    let mut chunk = [0u8; 2048];
    while buf.len() < 16 * 1024 && !buf.contains(&b'\n') {
        match s.read(&mut chunk) {
            Ok(n) if n > 0 => buf.extend_from_slice(&chunk[..n]),
            _ => break,
        }
    }
    String::from_utf8_lossy(&buf).lines().next().unwrap_or("").to_string()
}

fn wait_code(listener: &TcpListener, state: &str, timeout: Duration) -> R<String> {
    listener.set_nonblocking(true).map_err(bad)?;
    let end = Instant::now() + timeout;
    loop {
        if CANCEL.load(Ordering::SeqCst) {
            return Err("cancelado: conexão cancelada".into());
        }
        if Instant::now() > end {
            return Err(bad("o tempo para autorizar acabou, tente de novo"));
        }
        match listener.accept() {
            Ok((mut s, _)) => match parse_callback(&first_line(&mut s), state) {
                Callback::Code(c) => {
                    reply(s, true);
                    return Ok(c);
                }
                Callback::Denied(e) => {
                    reply(s, false);
                    return Err(bad(format!("o Google não autorizou ({e})")));
                }
                Callback::Other => reply(s, false),
            },
            Err(_) => std::thread::sleep(Duration::from_millis(150)),
        }
    }
}

fn connect(client: Client) -> R<()> {
    let _one = CONNECTING.try_lock().map_err(|_| bad("já há uma conexão em andamento"))?;
    CANCEL.store(false, Ordering::SeqCst);
    let listener = TcpListener::bind("127.0.0.1:0").map_err(bad)?;
    let redirect = format!("http://127.0.0.1:{}", listener.local_addr().map_err(bad)?.port());
    let (state, verifier) = (random()?, random()?);
    open::that_detached(login_url(&client.id, &redirect, &state, &verifier)).map_err(bad)?;
    let code = wait_code(&listener, &state, LOGIN_TIMEOUT)?;
    let (status, v) = post_form(
        TOKEN_URL,
        &[
            ("client_id", &client.id),
            ("client_secret", &client.secret),
            ("code", &code),
            ("code_verifier", &verifier),
            ("grant_type", "authorization_code"),
            ("redirect_uri", &redirect),
        ],
    )?;
    if status != 200 {
        let why = v["error_description"].as_str().or(v["error"].as_str()).unwrap_or("sem detalhe");
        return Err(bad(format!("o Google recusou o acesso: {why}")));
    }
    // Na tela do Google dá para desmarcar permissões: sem as duas a Agenda não funciona.
    let scopes = v["scope"].as_str().unwrap_or("");
    if ![SCOPE_EVENTS, SCOPE_LIST].iter().all(|s| scopes.split(' ').any(|x| x == *s)) {
        return Err(bad("faltou marcar as permissões da Agenda na tela do Google. Conecte de novo e deixe todas marcadas"));
    }
    let refresh = v["refresh_token"].as_str().ok_or_else(|| bad("o Google não devolveu o acesso permanente"))?;
    vault::set("cliente", &serde_json::to_string(&client).map_err(bad)?)?;
    vault::set("acesso", refresh)?;
    remember(&v)?;
    Ok(())
}

// ---------- Chamadas à API ----------

/// Só as partes da API que a Agenda usa.
fn allowed(method: &str, path: &str) -> bool {
    if path.contains("..") || path.contains(['?', '#', '\\']) || path.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    if path == "/users/me/calendarList" {
        return method == "GET";
    }
    let Some(rest) = path.strip_prefix("/calendars/") else { return false };
    let parts: Vec<&str> = rest.split('/').collect();
    match parts.as_slice() {
        [cal, "events"] => !cal.is_empty() && matches!(method, "GET" | "POST"),
        [cal, "events", id] => !cal.is_empty() && !id.is_empty() && matches!(method, "GET" | "PATCH" | "DELETE"),
        _ => false,
    }
}

#[derive(Serialize)]
pub struct ApiReply {
    status: u16,
    body: Value,
}

fn call(token: &str, method: &str, path: &str, query: &[(String, String)], body: &Option<Value>) -> R<(u16, Value)> {
    let url = format!("{API}{path}");
    let auth = format!("Bearer {token}");
    let q = query.iter().map(|(k, v)| (k.as_str(), v.as_str()));
    let a = agent();
    let sent = match method {
        "GET" => a.get(&url).header("Authorization", &auth).query_pairs(q).call(),
        "DELETE" => a.delete(&url).header("Authorization", &auth).query_pairs(q).call(),
        "POST" => a.post(&url).header("Authorization", &auth).query_pairs(q).send_json(body),
        _ => a.patch(&url).header("Authorization", &auth).query_pairs(q).send_json(body),
    };
    read_json(sent.map_err(net)?)
}

#[derive(Serialize)]
pub struct Status {
    connected: bool,
    /// Já existe um acesso guardado neste PC (basta clicar em Conectar).
    has_client: bool,
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(bad)?
}

#[tauri::command]
pub async fn google_status() -> R<Status> {
    blocking(|| {
        let has_client = load_client()?.is_some();
        Ok(Status { connected: has_client && vault::get("acesso")?.is_some(), has_client })
    })
    .await
}

/// Abre o navegador e espera a autorização. Sem id e segredo usa o que já está guardado.
#[tauri::command]
pub async fn google_connect(app: AppHandle, client_id: Option<String>, client_secret: Option<String>) -> R<()> {
    blocking(move || {
        let client = match (client_id, client_secret) {
            (Some(id), Some(secret)) => Client { id: id.trim().into(), secret: secret.trim().into() },
            _ => load_client()?.ok_or_else(|| bad("falta o acesso criado no Google"))?,
        };
        if !client.id.ends_with(".apps.googleusercontent.com") || client.secret.is_empty() {
            return Err(bad("o ID do cliente termina com .apps.googleusercontent.com, e a chave secreta não pode ficar vazia"));
        }
        let r = connect(client);
        crate::capture::show_main(&app);
        r
    })
    .await
}

#[tauri::command]
pub fn google_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

/// Tira o acesso deste PC e avisa o Google. `forget` apaga também o ID e a chave.
#[tauri::command]
pub async fn google_disconnect(forget: bool) -> R<()> {
    blocking(move || {
        if let Some(t) = vault::get("acesso")? {
            let _ = post_form(REVOKE_URL, &[("token", &t)]); // sem internet: o acesso sai do PC mesmo assim
        }
        vault::delete("acesso")?;
        if forget {
            vault::delete("cliente")?;
        }
        *ACCESS.lock().unwrap() = None;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn google_request(method: String, path: String, query: Vec<(String, String)>, body: Option<Value>) -> R<ApiReply> {
    if !allowed(&method, &path) {
        return Err(bad("pedido não permitido"));
    }
    blocking(move || {
        let (mut status, mut v) = call(&access_token(false)?, &method, &path, &query, &body)?;
        if status == 401 {
            (status, v) = call(&access_token(true)?, &method, &path, &query, &body)?;
        }
        Ok(ApiReply { status, body: v })
    })
    .await
}

fn link_ok(url: &str) -> bool {
    [
        "https://www.google.com/calendar/",
        "https://calendar.google.com/",
        "https://console.cloud.google.com/auth/overview/personal",
        "https://console.cloud.google.com/apis/library/calendar-json.googleapis.com",
    ]
    .iter()
    .any(|p| url.starts_with(p))
        && !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"')
}

/// Abre no navegador só páginas do Google Agenda e do cadastro do acesso.
#[tauri::command]
pub fn google_open(url: String) -> R<()> {
    if !link_ok(&url) {
        return Err(bad("endereço não permitido"));
    }
    open::that_detached(url).map_err(bad)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desafio_pkce_do_exemplo_da_rfc_7636() {
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn volta_do_navegador() {
        assert_eq!(parse_callback("GET /?state=abc&code=4%2F0Ab&scope=x HTTP/1.1", "abc"), Callback::Code("4/0Ab".into()));
        assert_eq!(parse_callback("GET /?state=outro&code=1 HTTP/1.1", "abc"), Callback::Other);
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1", "abc"), Callback::Other);
        assert_eq!(parse_callback("GET /?error=access_denied&state=abc HTTP/1.1", "abc"), Callback::Denied("access_denied".into()));
        assert_eq!(parse_callback("", "abc"), Callback::Other);
    }

    #[test]
    fn espera_o_codigo_e_ignora_o_resto() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap();
        let t = std::thread::spawn(move || {
            for path in ["/favicon.ico", "/?state=s1&code=ok"] {
                let mut s = TcpStream::connect(addr).unwrap();
                write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut out = String::new();
                let _ = s.read_to_string(&mut out);
            }
        });
        assert_eq!(wait_code(&l, "s1", Duration::from_secs(10)).unwrap(), "ok");
        t.join().unwrap();
    }

    #[test]
    fn so_aceita_a_api_da_agenda() {
        assert!(allowed("GET", "/users/me/calendarList"));
        assert!(allowed("GET", "/calendars/a%40b.com/events"));
        assert!(allowed("PATCH", "/calendars/a%40b.com/events/x1"));
        assert!(!allowed("DELETE", "/calendars/a%40b.com"));
        assert!(!allowed("DELETE", "/calendars/a%40b.com/events"));
        assert!(!allowed("GET", "/calendars/../../drive/v3/files"));
        assert!(!allowed("POST", "/calendars/a/events?x=1"));
        assert!(!allowed("POST", "/users/me/calendarList"));
    }

    #[test]
    fn so_abre_paginas_conhecidas() {
        assert!(link_ok("https://www.google.com/calendar/event?eid=abc"));
        assert!(!link_ok("https://www.google.com.evil.com/calendar/"));
        assert!(!link_ok("file:///c:/windows/system32/calc.exe"));
    }

    #[test]
    fn endereco_de_login() {
        let u = login_url("id.apps.googleusercontent.com", "http://127.0.0.1:5000", "st", "ver");
        assert!(u.contains("redirect_uri=http%3A%2F%2F127.0.0.1%3A5000&"));
        assert!(u.contains("code_challenge_method=S256") && u.contains("access_type=offline"));
    }
}
