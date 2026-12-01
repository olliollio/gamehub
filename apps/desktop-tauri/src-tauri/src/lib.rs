//! GameHub's backend for the Tauri trial: the commands behind `window.gamehub` that are
//! already ported from the Electron main process (see src/bridge.ts for the full list).

mod a2s;
mod download_speed;
mod mod_downloads;
mod mod_health;
mod mod_updates;
mod mod_usage;
mod mods;
mod ping;
mod process;
mod server_list;
mod settings;
mod steam;
mod steam_ugc;
mod workshop_api;
mod workshop_local;

use ping::{PingSnapshot, PingStatus, PingSweeper};
use serde::Serialize;
use server_list::{BrowseList, ListClient};
use settings::{SavedServer, Settings, SettingsPatch, SettingsStore};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use workshop_local::InstalledModScan;
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// `Result<T>` of ipc.ts: `{ ok: true, value }` or `{ ok: false, error }`.
#[derive(Serialize)]
#[serde(untagged)]
enum ApiResult<T: Serialize> {
    Ok { ok: bool, value: T },
    Err { ok: bool, error: String },
}

impl<T: Serialize> From<Result<T, String>> for ApiResult<T> {
    fn from(r: Result<T, String>) -> Self {
        match r {
            Ok(value) => ApiResult::Ok { ok: true, value },
            Err(error) => ApiResult::Err { ok: false, error },
        }
    }
}

/// A scan is reused without any disk access for this long.
const SCAN_TTL: Duration = Duration::from_secs(60);
/// After this a scan is redone even when the change marker looks the same.
const SCAN_MAX_AGE: Duration = Duration::from_secs(5 * 60);
/// How often GameHub looks whether DayZ runs (a local process list, no network).
const GAME_WATCH: Duration = Duration::from_secs(15);
/// How long after a launch a new start is refused while DayZ has not shown up yet.
const LAUNCH_GRACE_MS: u64 = 90_000;
const DEFAULT_GAME_PORT: u16 = 2302;

struct ScanCache {
    at: Instant,
    steam_path: Option<String>,
    fingerprint: String,
    scan: Arc<InstalledModScan>,
}

struct AppState {
    settings: Mutex<SettingsStore>,
    list: tokio::sync::Mutex<ListClient>,
    last_browse: Mutex<Option<BrowseList>>,
    pings: PingSweeper,
    http: reqwest::Client,
    updates: Mutex<mod_updates::ModUpdateChecker>,
    scan_cache: Mutex<Option<ScanCache>>,
    /// DayZ runs (or GameHub is starting it): background network work pauses meanwhile.
    playing: AtomicBool,
    launching: AtomicBool,
    /// Unix ms of GameHub's last DayZ start.
    launch_started_at: AtomicU64,
    mods: mods::ModManager,
}

static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl AppState {
    fn settings(&self) -> std::sync::MutexGuard<'_, SettingsStore> {
        self.settings.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn libraries(&self) -> Vec<PathBuf> {
        steam::library_paths(path_of(&self.settings().get().steam_path).as_deref())
    }

    /// Installed mods. Reading every mod folder is slow, so a scan is reused: without `force` for
    /// up to a minute, with `force` as long as Steam's workshop files show no change.
    async fn scan(&self, force: bool) -> Arc<InstalledModScan> {
        let steam_path = self.settings().get().steam_path;
        let libraries = self.libraries();
        {
            let cache = self.scan_cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(c) = cache.as_ref().filter(|c| c.steam_path == steam_path && !force && c.at.elapsed() < SCAN_TTL) {
                return c.scan.clone();
            }
        }
        let libs = libraries.clone();
        let fingerprint = tauri::async_runtime::spawn_blocking(move || workshop_local::fingerprint(&libs)).await.unwrap_or_default();
        {
            let cache = self.scan_cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(c) = cache.as_ref().filter(|c| c.steam_path == steam_path && c.fingerprint == fingerprint && c.at.elapsed() < SCAN_MAX_AGE) {
                return c.scan.clone();
            }
        }
        let scan = Arc::new(tauri::async_runtime::spawn_blocking(move || workshop_local::scan(&libraries)).await.unwrap_or_default());
        *self.scan_cache.lock().unwrap_or_else(|e| e.into_inner()) = Some(ScanCache { at: Instant::now(), steam_path, fingerprint, scan: scan.clone() });
        scan
    }

    fn invalidate_scan(&self) {
        *self.scan_cache.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    fn starting(&self) -> bool {
        self.launching.load(Ordering::SeqCst) || now_ms().saturating_sub(self.launch_started_at.load(Ordering::SeqCst)) < LAUNCH_GRACE_MS
    }

    fn set_playing(&self, playing: bool) {
        if self.playing.swap(playing, Ordering::SeqCst) == playing {
            return;
        }
        self.pings.set_paused(playing);
        if !playing {
            // A speed test skipped because the game ran at start-up gets its turn now.
            if let Some(app) = APP.get() {
                let app = app.clone();
                tauri::async_runtime::spawn(async move { app.state::<AppState>().mods.speed_test_if_needed().await });
            }
        }
        log::info!("{}", if playing { "[GameMode] DayZ is running: pings paused" } else { "[GameMode] DayZ closed: background work resumes" });
    }
}

/// `host[:port]` with DayZ's default game port; None for anything that is not a host name or IPv4.
fn parse_address(address: &str) -> Option<(String, u16)> {
    let t = address.trim();
    let (host, port) = match t.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok().filter(|p| *p > 0)?),
        None => (t, DEFAULT_GAME_PORT),
    };
    valid_host(host).then(|| (host.to_string(), port))
}

fn valid_host(host: &str) -> bool {
    if host.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return host.parse::<std::net::Ipv4Addr>().is_ok();
    }
    host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty() && label.len() <= 63 && !label.starts_with('-') && !label.ends_with('-') && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GameMeta {
    id: &'static str,
    name: &'static str,
    steam_app_id: u32,
    client_mods: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnvironmentStatus {
    steam_path: Option<String>,
    dayz_path: Option<String>,
    steam_found: bool,
    dayz_found: bool,
    steam_api_ready: bool,
    local_build: Option<String>,
    app_version: String,
}

fn path_of(p: &Option<String>) -> Option<PathBuf> {
    p.as_ref().map(PathBuf::from)
}

#[tauri::command]
fn list_games() -> Vec<GameMeta> {
    vec![GameMeta { id: "dayz", name: "DayZ", steam_app_id: 221100, client_mods: true }]
}

#[tauri::command]
async fn list_servers(state: State<'_, AppState>, game: String) -> Result<ApiResult<BrowseList>, ()> {
    if game != "dayz" {
        return Ok(Err("Only DayZ is available in the Tauri trial.".to_string()).into());
    }
    let installed = state.scan(false).await.ids();
    let mut client = state.list.lock().await;
    let result = client.fetch().await.map(|list| list.to_browse(&installed));
    if let Ok(list) = &result {
        *state.last_browse.lock().unwrap_or_else(|e| e.into_inner()) = Some(list.clone());
    } else if let Err(e) = &result {
        log::warn!("[ServerList] {e}");
    }
    Ok(result.into())
}

#[tauri::command]
fn start_ping_sweep(state: State<'_, AppState>) {
    if let Some(list) = state.last_browse.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        state.pings.start(&list.servers);
    }
}

#[tauri::command]
fn get_pings(state: State<'_, AppState>, since: Option<u64>) -> PingSnapshot {
    state.pings.snapshot(since)
}

#[tauri::command]
fn get_ping_status(state: State<'_, AppState>) -> PingStatus {
    state.pings.status()
}

#[tauri::command]
fn prioritize_pings(state: State<'_, AppState>, addresses: Vec<String>) {
    state.pings.prioritize(addresses);
}

#[tauri::command]
async fn ping_server(state: State<'_, AppState>, address: String, query_port: u16) -> Result<Option<u32>, ()> {
    let Some((host, port)) = parse_address(&address) else { return Ok(None) };
    let pings = state.pings.clone();
    Ok(pings.ping_one(&format!("{host}:{port}"), &host, query_port).await)
}

#[tauri::command]
fn get_environment(app: tauri::AppHandle, state: State<'_, AppState>) -> EnvironmentStatus {
    let s = state.settings().get();
    let steam_found = path_of(&s.steam_path).is_some_and(|p| steam::is_steam_dir(&p));
    let dayz_found = path_of(&s.dayz_path).is_some_and(|p| p.exists());
    EnvironmentStatus {
        local_build: if steam_found { steam::local_dayz_build(path_of(&s.steam_path).as_deref()) } else { None },
        steam_path: s.steam_path,
        dayz_path: s.dayz_path,
        steam_found,
        dayz_found,
        steam_api_ready: state.mods.workshop.ready(),
        app_version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings().get()
}

#[tauri::command]
fn update_settings(state: State<'_, AppState>, patch: SettingsPatch) -> Settings {
    state.invalidate_scan();
    state.settings().update(patch)
}

fn detect(store: &mut SettingsStore) -> Settings {
    let current = store.get();
    let steam = path_of(&current.steam_path).filter(|p| steam::is_steam_dir(p)).or_else(steam::find_steam_path);
    let dayz = path_of(&current.dayz_path).filter(|p| p.exists()).or_else(|| steam::find_dayz_path(steam.as_deref()));
    let as_string = |p: Option<PathBuf>| p.map(|p| p.to_string_lossy().to_string());
    store.update(SettingsPatch { steam_path: Some(as_string(steam)), dayz_path: Some(as_string(dayz)), ..Default::default() })
}

#[tauri::command]
fn detect_paths(state: State<'_, AppState>) -> Settings {
    state.invalidate_scan();
    detect(&mut state.settings())
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, title: String) -> Result<Option<String>, ()> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file().set_title(title.chars().take(200).collect::<String>());
    if let Some(win) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&win);
    }
    dialog.pick_folder(move |folder| {
        let _ = tx.send(folder.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string()));
    });
    Ok(rx.await.ok().flatten())
}

#[tauri::command]
fn toggle_favorite(state: State<'_, AppState>, server: SavedServer) -> Result<Settings, String> {
    state.settings().toggle_favorite(server)
}

#[tauri::command]
fn set_server_note(state: State<'_, AppState>, address: String, text: String) -> Settings {
    state.settings().set_note(&address, &text)
}

#[tauri::command]
fn remove_recent(state: State<'_, AppState>, address: String) -> Settings {
    state.settings().remove_recent(&address)
}

/// Only Steam and Discord pages ever open from GameHub, with ids checked here.
#[tauri::command]
fn open_workshop_page(app: tauri::AppHandle, workshop_id: String) {
    if !workshop_id.is_empty() && workshop_id.len() <= 20 && workshop_id.bytes().all(|b| b.is_ascii_digit()) {
        let _ = app.opener().open_url(format!("https://steamcommunity.com/sharedfiles/filedetails/?id={workshop_id}"), None::<&str>);
    }
}

#[tauri::command]
fn open_discord_invite(app: tauri::AppHandle, code: String) {
    if (2..=32).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        let _ = app.opener().open_url(format!("https://discord.gg/{code}"), None::<&str>);
    }
}


#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerMod {
    workshop_id: String,
    name: String,
    status: &'static str,
    size: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerDetails {
    host: String,
    port: u16,
    query_port: u16,
    name: String,
    map: String,
    players: u8,
    max_players: u8,
    queue: Option<u32>,
    version: String,
    password_protected: bool,
    #[serde(rename = "battlEye")]
    battl_eye: bool,
    perspective: Option<&'static str>,
    game_time: Option<String>,
    mods: Vec<ServerMod>,
    mod_list_incomplete: bool,
    ping_ms: u64,
    discord: Option<server_list::Discord>,
}

#[tauri::command]
async fn query_server(state: State<'_, AppState>, address: String, query_port: Option<u16>, game: Option<String>) -> Result<ApiResult<ServerDetails>, ()> {
    if game.as_deref().is_some_and(|g| g != "dayz") {
        return Ok(Err("Only DayZ is available in the Tauri trial.".to_string()).into());
    }
    let Some((host, port)) = parse_address(&address) else {
        return Ok(Err("Enter a server address like 1.2.3.4:2302.".to_string()).into());
    };
    let started = Instant::now();
    // UDP gets dropped now and then (busy routers, rate limits): one slower retry before giving up.
    let result = match a2s::query_dayz_server(&host, port, query_port, Duration::from_secs(3)).await {
        Ok(r) => Ok(r),
        Err(_) => a2s::query_dayz_server(&host, port, query_port, Duration::from_secs(6)).await,
    };
    let q = match result {
        Ok(q) => q,
        Err(e) => {
            log::warn!("[Query] {address} {e}");
            return Ok(Err("The server did not answer. It may be offline, or its query port is blocked.".to_string()).into());
        }
    };
    let ping_ms = started.elapsed().as_millis() as u64;
    let scan = state.scan(true).await;
    let server_mods = q.dayz.as_ref().map(|d| d.mods.clone()).unwrap_or_default();
    let ids: Vec<String> = server_mods.iter().map(|m| m.workshop_id.clone()).collect();
    let matched = workshop_local::match_required(&ids, &scan);
    let installed_ids: HashSet<String> = matched.installed.iter().map(|(_, id)| id.clone()).collect();
    let installed_mods: Vec<_> = scan.mods.iter().filter(|m| installed_ids.contains(&m.workshop_id)).cloned().collect();
    let (report, details) = tokio::join!(mod_updates::check(&state.updates, &state.http, &installed_mods), workshop_api::fetch_details(&state.http, &matched.missing));
    let outdated: HashSet<&String> = report.outdated.iter().collect();
    let k = a2s::parse_keywords(&q.info.keywords);
    let key = format!("{host}:{port}");
    state.mods.remember_server_mods(&key, Some(q.info.name.clone()), &ids);
    let discord = state.last_browse.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).and_then(|s| s.discord.clone()));
    let mods = server_mods
        .iter()
        .map(|m| ServerMod {
            workshop_id: m.workshop_id.clone(),
            name: m.name.clone(),
            status: if !installed_ids.contains(&m.workshop_id) {
                "missing"
            } else if outdated.contains(&m.workshop_id) {
                "outdated"
            } else {
                "installed"
            },
            size: details.details.get(&m.workshop_id).and_then(|d| d.file_size).or_else(|| scan.mods.iter().find(|x| x.workshop_id == m.workshop_id).map(|x| x.size)),
        })
        .collect();
    Ok(Ok(ServerDetails {
        host,
        port,
        query_port: q.query_port,
        name: q.info.name,
        map: q.info.map,
        players: q.info.players,
        max_players: q.info.max_players,
        queue: k.queue,
        version: q.info.version,
        password_protected: q.info.password_protected,
        battl_eye: k.battl_eye,
        perspective: k.perspective,
        game_time: k.game_time,
        mods,
        mod_list_incomplete: q.dayz.map(|d| d.truncated).unwrap_or(false),
        ping_ms,
        discord,
    })
    .into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServerSummary {
    host: String,
    port: u16,
    online: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    map: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    players: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    max_players: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    ping_ms: Option<u64>,
}

#[tauri::command]
async fn query_servers(servers: Vec<SavedServer>) -> Result<Vec<ServerSummary>, ()> {
    let sem = Arc::new(tokio::sync::Semaphore::new(16));
    let mut jobs = tokio::task::JoinSet::new();
    for (i, s) in servers.into_iter().take(500).enumerate() {
        let sem = sem.clone();
        jobs.spawn(async move {
            let _permit = sem.acquire_owned().await;
            let started = Instant::now();
            let timeout = Duration::from_millis(2500);
            let info = match s.query_port {
                Some(q) => a2s::query_info(&s.host, q, timeout).await,
                None => a2s::query_dayz_server(&s.host, s.port, None, timeout).await.map(|r| r.info),
            };
            let summary = match info {
                Ok(info) => ServerSummary {
                    host: s.host,
                    port: s.port,
                    online: true,
                    name: Some(info.name),
                    map: Some(info.map),
                    players: Some(info.players),
                    max_players: Some(info.max_players),
                    ping_ms: Some(started.elapsed().as_millis() as u64),
                },
                Err(_) => ServerSummary { host: s.host, port: s.port, online: false, name: None, map: None, players: None, max_players: None, ping_ms: None },
            };
            (i, summary)
        });
    }
    let mut out: Vec<(usize, ServerSummary)> = Vec::new();
    while let Some(Ok(r)) = jobs.join_next().await {
        out.push(r);
    }
    out.sort_by_key(|(i, _)| *i);
    Ok(out.into_iter().map(|(_, s)| s).collect())
}

/// Re-queries one server (players, mods) and updates the cached list.
#[tauri::command]
async fn refresh_server(state: State<'_, AppState>, address: String, query_port: u16, game: Option<String>) -> Result<ApiResult<server_list::BrowseServer>, ()> {
    if game.as_deref().is_some_and(|g| g != "dayz") {
        return Ok(Err("Only DayZ is available in the Tauri trial.".to_string()).into());
    }
    let Some((host, port)) = parse_address(&address) else { return Ok(Err("Invalid server address.".to_string()).into()) };
    let Ok(q) = a2s::query_dayz_server(&host, port, Some(query_port), Duration::from_secs(3)).await else {
        return Ok(Err("The server did not answer.".to_string()).into());
    };
    let k = a2s::parse_keywords(&q.info.keywords);
    let mod_ids: Vec<String> = q.dayz.as_ref().map(|d| d.mods.iter().map(|m| m.workshop_id.clone()).collect()).unwrap_or_default();
    let installed = state.scan(false).await.ids();
    let key = format!("{host}:{port}");
    let mut browse = state.last_browse.lock().unwrap_or_else(|e| e.into_inner());
    let sizes = browse.as_ref().map(|b| b.mod_sizes.clone()).unwrap_or_default();
    let missing: Vec<&String> = mod_ids.iter().filter(|id| !installed.contains(*id)).collect();
    let previous = browse.as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    let server = server_list::BrowseServer {
        address: key.clone(),
        host,
        port,
        query_port: q.query_port,
        name: q.info.name,
        map: q.info.map,
        players: q.info.players as u32,
        max_players: q.info.max_players as u32,
        queue: k.queue,
        perspective: k.perspective.map(String::from),
        game_time: k.game_time,
        version: q.info.version,
        modded: k.modded || !mod_ids.is_empty(),
        mod_count: Some(mod_ids.len()),
        missing_mods: Some(missing.len()),
        missing_bytes: missing.iter().map(|id| sizes.get(*id).copied()).sum(),
        discord: previous.and_then(|p| p.discord),
        mod_ids: Some(mod_ids),
        password_protected: Some(q.info.password_protected),
    };
    if let Some(b) = browse.as_mut() {
        for s in b.servers.iter_mut().filter(|s| s.address == key) {
            *s = server.clone();
        }
    }
    Ok(Ok(server).into())
}

#[derive(Serialize)]
struct GameStatus {
    running: bool,
    starting: bool,
}

#[tauri::command]
async fn get_game_status(state: State<'_, AppState>) -> Result<GameStatus, ()> {
    let running = process::is_dayz_running().await;
    Ok(GameStatus { running, starting: !running && state.starting() })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstalledModInfo {
    workshop_id: String,
    name: Option<String>,
    size: u64,
    time_updated: u64,
    status: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstalledModsReport {
    mods: Vec<InstalledModInfo>,
    total_size: u64,
    update_check_failed: bool,
}

#[tauri::command]
async fn list_installed_mods(state: State<'_, AppState>) -> Result<InstalledModsReport, ()> {
    let scan = state.scan(true).await;
    let report = mod_updates::check(&state.updates, &state.http, &scan.mods).await;
    let outdated: HashSet<&String> = report.outdated.iter().collect();
    let unknown: HashSet<&String> = report.unknown.iter().collect();
    let mut mods: Vec<InstalledModInfo> = scan
        .mods
        .iter()
        .map(|m| InstalledModInfo {
            workshop_id: m.workshop_id.clone(),
            name: m.name.clone(),
            size: m.size,
            time_updated: m.time_updated,
            status: if outdated.contains(&m.workshop_id) {
                "outdated"
            } else if unknown.contains(&m.workshop_id) {
                "unknown"
            } else {
                "up-to-date"
            },
        })
        .collect();
    mods.sort_by_key(|m| m.name.clone().unwrap_or_else(|| m.workshop_id.clone()).to_lowercase());
    let total_size = mods.iter().map(|m| m.size).sum();
    Ok(InstalledModsReport { mods, total_size, update_check_failed: report.api_error })
}


// --- DayZ mod manager ---

fn unique_workshop_ids(ids: Vec<String>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids.into_iter().filter(|i| workshop_local::is_workshop_id(i)) {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ViaSteamApp {
    via_steam_app: bool,
}

/// Queues mods. Without Steam the Workshop pages open in the Steam app, so the player can subscribe by hand.
async fn queue_downloads(app: &tauri::AppHandle, state: &AppState, ids: Vec<String>, priority: bool) -> ApiResult<ViaSteamApp> {
    let ids = unique_workshop_ids(ids);
    if ids.is_empty() {
        return Err("No valid Workshop ids.".to_string()).into();
    }
    let scan = state.scan(false).await;
    if !state.mods.enqueue(&ids, priority, &scan, &state.http).await {
        for id in &ids {
            let _ = app.opener().open_url(format!("steam://url/CommunityFilePage/{id}"), None::<&str>);
        }
        return Ok(ViaSteamApp { via_steam_app: true }).into();
    }
    mods::ensure_ticking(app.clone());
    Ok(ViaSteamApp { via_steam_app: false }).into()
}

/// Mods a join needs: they jump the download queue.
#[tauri::command]
async fn download_mods(app: tauri::AppHandle, state: State<'_, AppState>, workshop_ids: Vec<String>) -> Result<ApiResult<ViaSteamApp>, ()> {
    Ok(queue_downloads(&app, &state, workshop_ids, true).await)
}

#[tauri::command]
async fn queue_mod_downloads(app: tauri::AppHandle, state: State<'_, AppState>, workshop_ids: Vec<String>) -> Result<ApiResult<ViaSteamApp>, ()> {
    Ok(queue_downloads(&app, &state, workshop_ids, false).await)
}

#[tauri::command]
fn get_download_progress(state: State<'_, AppState>, workshop_ids: Vec<String>) -> Vec<mods::DownloadProgress> {
    state.mods.progress(&workshop_ids, &state.libraries())
}

#[tauri::command]
fn get_download_estimate(state: State<'_, AppState>) -> mods::DownloadEstimate {
    state.mods.estimate()
}

#[tauri::command]
fn get_download_queue(state: State<'_, AppState>) -> mods::QueueView {
    state.mods.view()
}

#[tauri::command]
fn control_downloads(app: tauri::AppHandle, state: State<'_, AppState>, action: String, workshop_id: Option<String>) -> mods::QueueView {
    let view = state.mods.control(&action, workshop_id.as_deref());
    if state.mods.busy() {
        mods::ensure_ticking(app);
    }
    view
}

#[tauri::command]
fn cancel_downloads(state: State<'_, AppState>, workshop_ids: Vec<String>) -> mods::QueueView {
    state.mods.cancel(&workshop_ids)
}

#[derive(Serialize)]
struct Unsubscribed {
    unsubscribed: usize,
}

#[tauri::command]
async fn unsubscribe_mods(state: State<'_, AppState>, workshop_ids: Vec<String>) -> Result<ApiResult<Unsubscribed>, ()> {
    let result = state.mods.unsubscribe(&workshop_ids).await.map(|n| Unsubscribed { unsubscribed: n });
    state.invalidate_scan();
    Ok(result.into())
}

#[tauri::command]
async fn get_mod_overview(state: State<'_, AppState>) -> Result<mods::Overview, ()> {
    let scan = state.scan(true).await;
    let settings = state.settings().get();
    let ctx = mods::Ctx { scan, http: &state.http, updates: &state.updates };
    Ok(state.mods.overview(ctx, &settings).await)
}

#[tauri::command]
async fn check_mods(state: State<'_, AppState>, workshop_ids: Vec<String>) -> Result<Vec<mods::ModCheckResult>, ()> {
    let scan = state.scan(false).await;
    Ok(state.mods.check(&workshop_ids, &scan))
}

#[tauri::command]
async fn open_mod_folder(app: tauri::AppHandle, state: State<'_, AppState>, workshop_id: String) -> Result<(), ()> {
    if !workshop_local::is_workshop_id(&workshop_id) {
        return Ok(());
    }
    let scan = state.scan(false).await;
    if let Some(m) = scan.mods.iter().find(|m| m.workshop_id == workshop_id) {
        let _ = app.opener().open_path(m.dir.to_string_lossy().to_string(), None::<&str>);
    }
    Ok(())
}

/// Watches whether DayZ runs; pings pause meanwhile so the game's connection stays clean.
fn watch_game(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let running = process::is_dayz_running().await;
            let state = app.state::<AppState>();
            let starting = state.starting();
            state.set_playing(running || starting);
            tokio::time::sleep(GAME_WATCH).await;
        }
    });
}

fn data_dir(app: &tauri::App) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| Path::new(".").join("gamehub-data"))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let mut store = SettingsStore::open(&data_dir(app));
            let s = store.get();
            if s.steam_path.is_none() || s.dayz_path.is_none() {
                detect(&mut store);
            }
            let dir = data_dir(app);
            let _ = APP.set(app.handle().clone());
            app.manage(AppState {
                settings: Mutex::new(store),
                list: tokio::sync::Mutex::new(ListClient::new()),
                last_browse: Mutex::new(None),
                pings: PingSweeper::default(),
                http: reqwest::Client::builder().user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client"),
                updates: Mutex::new(mod_updates::ModUpdateChecker::new(dir.join("mod-update-stamps.json"))),
                scan_cache: Mutex::new(None),
                playing: AtomicBool::new(false),
                launching: AtomicBool::new(false),
                launch_started_at: AtomicU64::new(0),
                mods: mods::ModManager::new(&dir),
            });
            watch_game(app.handle().clone());
            // After the start-up rush (server list, pings): a quick speed test for the time hints.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(8)).await;
                let state = handle.state::<AppState>();
                if !state.playing.load(Ordering::SeqCst) {
                    state.mods.speed_test_if_needed().await;
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_games,
            list_servers,
            start_ping_sweep,
            get_pings,
            get_ping_status,
            prioritize_pings,
            ping_server,
            get_environment,
            get_settings,
            update_settings,
            detect_paths,
            pick_folder,
            toggle_favorite,
            set_server_note,
            remove_recent,
            open_workshop_page,
            open_discord_invite,
            query_server,
            query_servers,
            refresh_server,
            get_game_status,
            list_installed_mods,
            download_mods,
            queue_mod_downloads,
            get_download_progress,
            get_download_estimate,
            get_download_queue,
            control_downloads,
            cancel_downloads,
            unsubscribe_mods,
            get_mod_overview,
            check_mods,
            open_mod_folder,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GameHub");
}
