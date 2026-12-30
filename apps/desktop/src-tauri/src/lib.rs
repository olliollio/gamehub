//! GameHub's backend for the Tauri trial: the commands behind `window.gamehub` that are
//! the interface calls (see src/bridge.ts for the full list).

mod a2s;
mod download_speed;
mod discord;
mod dzsa;
mod friends;
mod game_version;
mod launch;
mod local_servers;
mod migrate;
mod mod_downloads;
mod mod_health;
mod mod_reports;
mod mod_updates;
mod mod_usage;
mod mods;
mod ping;
mod process;
mod profiles;
mod rust_game;
mod game_list;
mod player_history;
mod pz;
mod scum;
mod ark;
mod sevendays;
mod sevendays_worlds;
mod server_list;
mod settings;
mod wipe_alerts;
mod setup;
mod steam;
mod steam_ugc;
mod suspicion;
mod update_status;
#[cfg_attr(not(feature = "self-update"), path = "updates_nexus.rs")]
mod updates;
mod workshop_api;
mod workshop_local;

use ping::{PingSnapshot, PingStatus, PingSweeper};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use server_list::{BrowseList, ListClient};
use settings::{SavedServer, Settings, SettingsPatch, SettingsStore};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use workshop_local::InstalledModScan;
use tauri::{Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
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

pub(crate) struct AppState {
    settings: Mutex<SettingsStore>,
    list: tokio::sync::Mutex<ListClient>,
    last_browse: Mutex<Option<BrowseList>>,
    /// Rust's list, kept apart so the DayZ list (mods, prefetch, details) stays as it is.
    rust_list: tokio::sync::Mutex<game_list::GameListClient>,
    rust_browse: Mutex<Option<BrowseList>>,
    /// 7 Days to Die's list, likewise apart.
    sevendays_list: tokio::sync::Mutex<game_list::GameListClient>,
    sevendays_browse: Mutex<Option<BrowseList>>,
    /// SCUM's list, likewise apart.
    scum_list: tokio::sync::Mutex<game_list::GameListClient>,
    scum_browse: Mutex<Option<BrowseList>>,
    /// Project Zomboid's list, likewise apart.
    pz_list: tokio::sync::Mutex<game_list::GameListClient>,
    pz_browse: Mutex<Option<BrowseList>>,
    /// ARK: Survival Ascended's list, likewise apart.
    asa_list: tokio::sync::Mutex<game_list::GameListClient>,
    asa_browse: Mutex<Option<BrowseList>>,
    pings: PingSweeper,
    /// Mod lists read on this PC, shown at once and shared with the service (see mod_reports.rs).
    reports: mod_reports::ModReports,
    http: reqwest::Client,
    updates: Mutex<mod_updates::ModUpdateChecker>,
    scan_cache: Mutex<Option<ScanCache>>,
    /// DayZ runs (or GameHub is starting it): background network work pauses meanwhile.
    playing: AtomicBool,
    launching: AtomicBool,
    /// Unix ms of GameHub's last DayZ start.
    launch_started_at: AtomicU64,
    mods: mods::ModManager,
    /// Documents folder: DayZ keeps its profiles there.
    documents: Option<PathBuf>,
    dzsa: dzsa::ImportFiles,
    /// GameHub's own updates.
    app_updates: updates::AppUpdates,
    /// Server address from a `gamehub://connect/...` link, until the interface picks it up.
    open_request: Mutex<Option<OpenRequest>>,
    discord: discord::DiscordStatus,
    /// Mods GameHub started DayZ with; checked once the game closes.
    session_mods: Mutex<Vec<String>>,
    /// Mods that looked damaged after the last game, until the interface asks for them.
    damaged_mods: Mutex<Vec<DamagedMod>>,
}

/// A mod of the last game whose files look broken (or that Steam wants to update).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DamagedMod {
    workshop_id: String,
    name: String,
    problems: Vec<String>,
}

static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

pub(crate) fn now_ms() -> u64 {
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

    /// The installed mods as a join sees them: mods unsubscribed through GameHub are left out (Steam
    /// deletes them when GameHub quits), so servers that need them show those mods as missing again.
    async fn join_scan(&self, force: bool) -> Arc<InstalledModScan> {
        let scan = self.scan(force).await;
        let gone = self.mods.pending_removal();
        if !scan.mods.iter().any(|m| gone.contains(&m.workshop_id)) {
            return scan;
        }
        Arc::new(InstalledModScan {
            mods: scan.mods.iter().filter(|m| !gone.contains(&m.workshop_id)).cloned().collect(),
            junction_map: scan.junction_map.iter().filter(|(_, id)| !gone.contains(*id)).map(|(k, v)| (k.clone(), v.clone())).collect(),
        })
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
            // Discord's pipe is blocking I/O: off the async threads.
            if APP.get().is_some() {
                tauri::async_runtime::spawn_blocking(|| {
                    if let Some(app) = APP.get() {
                        app.state::<AppState>().discord.stop();
                    }
                });
            }
            if let Some(app) = APP.get() {
                tauri::async_runtime::spawn(check_mods_after_game(app.clone()));
            }
            // A speed test or update check skipped because the game ran gets its turn now.
            if let Some(app) = APP.get() {
                self.app_updates.catch_up(app);
                let app = app.clone();
                tauri::async_runtime::spawn(async move { app.state::<AppState>().mods.speed_test_if_needed().await });
            }
        }
        log::info!("{}", if playing { "[GameMode] DayZ is running: pings paused" } else { "[GameMode] DayZ closed: background work resumes" });
    }
}

/// Games a shared link can name (`gamehub://connect/rust/1.2.3.4:28015`); DayZ links name none.
const LINK_GAMES: [&str; 5] = ["rust", "7dtd", "scum", "pz", "asa"];

/// What a share link or a click on a Windows notice asks to open.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenRequest {
    game: String,
    address: String,
    /// Join it once it is open: only from GameHub's own notice "a slot is free", never from a link.
    join: bool,
}

/// Game and `1.2.3.4:2302` from a share link (`gamehub://connect/1.2.3.4:2302` for DayZ,
/// `gamehub://connect/<game>/1.2.3.4:28015` for the others); None for anything else.
fn link_address(url: &str) -> Option<OpenRequest> {
    let rest = url.trim().strip_prefix("gamehub://connect/")?.trim_end_matches('/');
    let (game, rest) = match rest.split_once('/') {
        Some((g, r)) => (LINK_GAMES.iter().find(|x| **x == g)?.to_string(), r),
        None => ("dayz".to_string(), rest),
    };
    let (host, port) = parse_address(rest)?;
    host.parse::<std::net::Ipv4Addr>().ok()?;
    Some(OpenRequest { game, address: format!("{host}:{port}"), join: false })
}

/// The server a clicked notice is about (what `show_notification` stored with it); checked like a link.
fn notice_target(game: &str, address: &str) -> Option<OpenRequest> {
    let link = if game == "dayz" { format!("gamehub://connect/{address}") } else { format!("gamehub://connect/{game}/{address}") };
    link_address(&link).map(|request| OpenRequest { join: true, ..request })
}

/// Keeps the address for the interface and tells it to look (it asks with `take_open_request`).
fn request_open(app: &tauri::AppHandle, request: OpenRequest) {
    log::info!("[Link] {} {} {}", if request.join { "join" } else { "open" }, request.game, request.address);
    if let Some(state) = app.try_state::<AppState>() {
        *state.open_request.lock().unwrap_or_else(|e| e.into_inner()) = Some(request);
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    let _ = app.emit("open-request", ());
}

#[tauri::command]
fn take_open_request(state: State<'_, AppState>) -> Option<OpenRequest> {
    state.open_request.lock().unwrap_or_else(|e| e.into_inner()).take()
}

/// Link to share a server: opens as a card in Discord and as a page with "Open in GameHub".
/// DayZ links stay `/s/<ip:port>` (links shared before); other games add theirs: `/s/rust/<ip:port>`.
/// None in the version for Nexus Mods: the page behind the link offers the version that updates itself.
#[tauri::command]
fn share_link(address: String, game: Option<String>) -> Option<String> {
    if cfg!(not(feature = "self-update")) {
        return None;
    }
    let (host, port) = parse_address(&address)?;
    host.parse::<std::net::Ipv4Addr>().ok()?;
    let prefix = match game.as_deref() {
        None | Some("dayz") => String::new(),
        Some(g) => format!("{}/", LINK_GAMES.iter().find(|x| **x == g)?),
    };
    Some(format!("{}/s/{prefix}{host}:{port}", server_list::share_base_url()))
}

/// `host[:port]` with DayZ's default game port; None for anything that is not a host name or IPv4.
fn parse_address(address: &str) -> Option<(String, u16)> {
    let t = address.trim();
    let (host, port) = match t.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok().filter(|p| *p > 0)?),
        None => (t, DEFAULT_GAME_PORT),
    };
    launch::is_valid_host(host).then(|| (host.to_string(), port))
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
    /// GameHub was built with a Discord application id, so the Discord status can be offered.
    discord_available: bool,
}

fn path_of(p: &Option<String>) -> Option<PathBuf> {
    p.as_ref().map(PathBuf::from)
}

#[tauri::command]
fn list_games() -> Vec<GameMeta> {
    [
        GameMeta { id: "dayz", name: "DayZ", steam_app_id: 221100, client_mods: true },
        GameMeta { id: "rust", name: "Rust", steam_app_id: 252490, client_mods: false },
        GameMeta { id: "7dtd", name: "7 Days to Die", steam_app_id: sevendays::STEAM_APP_ID, client_mods: false },
        GameMeta { id: "scum", name: "SCUM", steam_app_id: scum::STEAM_APP_ID, client_mods: false },
        GameMeta { id: "pz", name: "Project Zomboid", steam_app_id: pz::STEAM_APP_ID, client_mods: false },
        GameMeta { id: "asa", name: "ARK: Survival Ascended", steam_app_id: ark::STEAM_APP_ID, client_mods: false },
    ]
    .into()
}

/// Ids of the games of `list_games` that Steam has installed on this PC (start screen offers only
/// those). Empty when Steam cannot be found: then nothing can be told and every game is offered.
#[tauri::command]
fn installed_games(state: State<'_, AppState>) -> Vec<&'static str> {
    let s = state.settings().get();
    let Some(steam_dir) = path_of(&s.steam_path).filter(|p| steam::is_steam_dir(p)).or_else(steam::find_steam_path) else {
        return Vec::new();
    };
    let dayz_folder = path_of(&s.dayz_path).is_some_and(|p| p.join("DayZ_x64.exe").is_file());
    list_games()
        .into_iter()
        .filter(|g| steam::is_app_installed(&steam_dir, g.steam_app_id) || (g.id == "dayz" && dayz_folder))
        .map(|g| g.id)
        .collect()
}

/// Players online right now per game (`dayz`, `rust`, `7dtd`, `scum`, …) from LauncherDB's public
/// /v1/stats, shown under the game names in the top bar. Empty when it cannot be reached, while the
/// game runs (background work pauses) or when the build reads its list elsewhere (`GAMEHUB_LIST_URL=off`).
#[tauri::command]
async fn get_players_online(state: State<'_, AppState>) -> Result<std::collections::HashMap<String, u64>, ()> {
    let mut out = std::collections::HashMap::new();
    if state.playing.load(Ordering::SeqCst) || server_list::list_primary_url().is_none() {
        return Ok(out);
    }
    #[derive(serde::Deserialize)]
    struct Stats {
        games: std::collections::HashMap<String, GameStats>,
    }
    #[derive(serde::Deserialize)]
    struct GameStats {
        players: Option<u64>,
    }
    let url = format!("{}/v1/stats", server_list::LAUNCHERDB_URL);
    let res = state.http.get(url).timeout(std::time::Duration::from_secs(10)).send().await;
    if let Ok(stats) = match res.and_then(|r| r.error_for_status()) {
        Ok(r) => r.json::<Stats>().await,
        Err(e) => Err(e),
    } {
        out.extend(stats.games.into_iter().filter_map(|(id, g)| Some((id, g.players?))));
    }
    Ok(out)
}

const UNKNOWN_GAME: &str = "GameHub supports DayZ, Rust, 7 Days to Die, SCUM, Project Zomboid and ARK: Survival Ascended.";

/// The browse list kept for a game (DayZ's for anything else).
fn browse_of<'a>(state: &'a AppState, game: Option<&str>) -> &'a Mutex<Option<BrowseList>> {
    match game {
        Some("rust") => &state.rust_browse,
        Some("7dtd") => &state.sevendays_browse,
        Some("scum") => &state.scum_browse,
        Some("pz") => &state.pz_browse,
        Some("asa") => &state.asa_browse,
        _ => &state.last_browse,
    }
}

#[tauri::command]
async fn list_servers(app: tauri::AppHandle, state: State<'_, AppState>, game: String) -> Result<ApiResult<BrowseList>, ()> {
    if game == "rust" || game == "7dtd" || game == "scum" || game == "pz" || game == "asa" {
        let result = match game.as_str() {
            "rust" => state.rust_list.lock().await.fetch().await,
            "7dtd" => state.sevendays_list.lock().await.fetch().await,
            "pz" => state.pz_list.lock().await.fetch().await,
            "asa" => state.asa_list.lock().await.fetch().await,
            _ => state.scum_list.lock().await.fetch().await,
        };
        if let Ok(list) = &result {
            *browse_of(&state, Some(&game)).lock().unwrap_or_else(|e| e.into_inner()) = Some(list.clone());
        }
        return Ok(result.into());
    }
    if game != "dayz" {
        return Ok(Err(UNKNOWN_GAME.to_string()).into());
    }
    let installed = state.join_scan(false).await.ids();
    let mut client = state.list.lock().await;
    let mut result = client.fetch().await.map(|list| list.to_browse(&installed));
    if let Ok(list) = &mut result {
        // Lists this PC read itself are newer than (or missing from) the service's.
        state.reports.overlay(list, &installed);
        *state.last_browse.lock().unwrap_or_else(|e| e.into_inner()) = Some(list.clone());
        start_mod_prefetch(app);
    } else if let Err(e) = &result {
        log::warn!("[ServerList] {e}");
    }
    Ok(result.into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModListUpdates {
    version: u64,
    /// Rows whose mod list this PC read since the version the interface had.
    servers: Vec<server_list::BrowseServer>,
    mod_names: std::collections::BTreeMap<String, String>,
    prefetch: mod_reports::PrefetchStatus,
}

/// Mod lists read since `since` (details, background reads), as updated list rows.
#[tauri::command]
async fn get_mod_list_updates(state: State<'_, AppState>, since: u64) -> Result<ModListUpdates, ()> {
    let version = state.reports.version();
    let prefetch = state.reports.prefetch_status();
    let changed = state.reports.changed_since(since);
    let mut out = ModListUpdates { version, servers: Vec::new(), mod_names: Default::default(), prefetch };
    if changed.is_empty() {
        return Ok(out);
    }
    let installed = state.join_scan(false).await.ids();
    let mut browse = state.last_browse.lock().unwrap_or_else(|e| e.into_inner());
    let Some(list) = browse.as_mut() else { return Ok(out) };
    state.reports.overlay(list, &installed);
    out.servers = list.servers.iter().filter(|s| changed.contains(&s.address)).cloned().collect();
    for id in out.servers.iter().flat_map(|s| s.mod_ids.iter().flatten()) {
        if let Some(name) = list.mod_names.get(id) {
            out.mod_names.insert(id.clone(), name.clone());
        }
    }
    Ok(out)
}

/// Reads, in the background, mod lists the service lacks or has only old ones of (mod_reports.rs).
/// Waits for the ping sweep (it tells which servers answer, and its timing must stay clean) and
/// stops while DayZ runs.
fn start_mod_prefetch(app: tauri::AppHandle) {
    if !app.state::<AppState>().reports.begin_prefetch(0) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        tokio::time::sleep(Duration::from_secs(5)).await;
        while state.pings.status().running || state.playing.load(Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
        let targets = {
            let browse = state.last_browse.lock().unwrap_or_else(|e| e.into_inner());
            match browse.as_ref() {
                Some(list) => mod_reports::prefetch_targets(list, &state.pings.answered(), &state.reports.known_addresses(), &state.pings.priority(), now_ms() as f64),
                None => Vec::new(),
            }
        };
        state.reports.set_prefetch_total(targets.len());
        let started = Instant::now();
        let total = targets.len();
        let sem = Arc::new(tokio::sync::Semaphore::new(mod_reports::PREFETCH_IN_FLIGHT));
        let mut jobs = tokio::task::JoinSet::new();
        let mut stopped = false;
        for (address, host, query_port) in targets {
            if state.playing.load(Ordering::SeqCst) {
                stopped = true;
                break;
            }
            let Ok(permit) = sem.clone().acquire_owned().await else { break };
            let reports = state.reports.clone();
            jobs.spawn(async move {
                let _permit = permit;
                let port = address.rsplit_once(':').and_then(|(_, p)| p.parse::<u16>().ok()).unwrap_or(DEFAULT_GAME_PORT);
                if let Ok(q) = a2s::query_dayz_server(&host, port, Some(query_port), Duration::from_millis(2500)).await {
                    if let Some(report) = mod_reports::Report::from_query(&address, &q) {
                        reports.record(report);
                    }
                }
                reports.prefetch_step();
            });
            tokio::time::sleep(Duration::from_millis(1000 / mod_reports::PREFETCH_PER_SECOND)).await;
        }
        while jobs.join_next().await.is_some() {}
        state.reports.end_prefetch();
        if stopped {
            state.reports.allow_prefetch_again();
        }
        if total > 0 {
            log::info!("[ModLists] read {total} servers in the background in {} s{}", started.elapsed().as_secs(), if stopped { " (stopped: DayZ started)" } else { "" });
        }
    });
}

/// Sends queued mod lists to the service every few seconds (not while DayZ runs).
fn send_mod_reports(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let state = app.state::<AppState>();
            if state.playing.load(Ordering::SeqCst) {
                continue;
            }
            loop {
                let batch = state.reports.take_batch(mod_reports::BATCH);
                if batch.is_empty() {
                    break;
                }
                match server_list::send_mod_reports(&state.http, &batch).await {
                    Ok(()) => {
                        state.reports.sent(&batch);
                        server_list::send_mod_reports_launcherdb(&state.http, &batch).await;
                    }
                    Err(wait) => {
                        log::info!("[ModLists] could not send {} lists, next try in {} s", batch.len(), wait.as_secs());
                        state.reports.failed(batch, wait);
                        break;
                    }
                }
            }
        }
    });
}

/// Games whose servers do not answer A2S: SCUM (own master server) and ARK (Epic Online Services).
fn icmp_only(game: Option<&str>) -> bool {
    matches!(game, Some("scum" | "asa"))
}

#[tauri::command]
fn start_ping_sweep(state: State<'_, AppState>, game: Option<String>) {
    if let Some(list) = browse_of(&state, game.as_deref()).lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        // SCUM and ARK servers do not answer A2S (tested Dec 2026): ICMP alone.
        if icmp_only(game.as_deref()) {
            state.pings.start_icmp(&list.servers);
        } else {
            state.pings.start(&list.servers);
        }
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

/// The servers on screen of the game just opened, measured at once (see `PingSweeper::ping_now`).
/// Answers once they are measured, so the page can take the values in.
#[tauri::command]
async fn ping_visible(state: State<'_, AppState>, game: Option<String>, addresses: Vec<String>) -> Result<(), ()> {
    let servers: Vec<server_list::BrowseServer> = {
        let guard = browse_of(&state, game.as_deref()).lock().unwrap_or_else(|e| e.into_inner());
        let Some(list) = guard.as_ref() else { return Ok(()) };
        let by_address: HashMap<&str, &server_list::BrowseServer> = list.servers.iter().map(|s| (s.address.as_str(), s)).collect();
        addresses.iter().take(80).filter_map(|a| by_address.get(a.as_str()).map(|s| (*s).clone())).collect()
    };
    state.pings.ping_now(&servers, icmp_only(game.as_deref())).await;
    Ok(())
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
        discord_available: discord::app_id().is_some(),
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings().get()
}

#[tauri::command]
fn update_settings(state: State<'_, AppState>, patch: SettingsPatch) -> Settings {
    state.invalidate_scan();
    let discord_changed = patch.discord_status.is_some() || patch.discord_show_server.is_some() || patch.streamer_mode.is_some();
    let settings = state.settings().update(patch);
    if discord_changed {
        let (enabled, show_server) = (settings.discord_status, settings.discord_names_server());
        tauri::async_runtime::spawn_blocking(move || {
            if let Some(app) = APP.get() {
                app.state::<AppState>().discord.apply(enabled, show_server);
            }
        });
    }
    settings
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

async fn pick_dir(app: &tauri::AppHandle, title: &str) -> Option<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app.dialog().file().set_title(title.chars().take(200).collect::<String>());
    if let Some(win) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&win);
    }
    dialog.pick_folder(move |folder| {
        let _ = tx.send(folder.and_then(|f| f.into_path().ok()).map(|p| p.to_string_lossy().to_string()));
    });
    rx.await.ok().flatten()
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, title: String) -> Result<Option<String>, ()> {
    Ok(pick_dir(&app, &title).await)
}

#[tauri::command]
fn toggle_favorite(state: State<'_, AppState>, server: SavedServer, game: Option<String>) -> Result<Settings, String> {
    state.settings().toggle_favorite(server, game.as_deref().unwrap_or("dayz"))
}

#[tauri::command]
fn set_server_note(state: State<'_, AppState>, address: String, text: String) -> Settings {
    state.settings().set_note(&address, &text)
}

#[tauri::command]
fn remove_recent(state: State<'_, AppState>, address: String, game: Option<String>) -> Settings {
    state.settings().remove_recent(&address, game.as_deref().unwrap_or("dayz"))
}

/// Opens a Workshop page; the id is checked here, as for the other fixed pages below.
#[tauri::command]
fn open_workshop_page(app: tauri::AppHandle, workshop_id: String) {
    if !workshop_id.is_empty() && workshop_id.len() <= 20 && workshop_id.bytes().all(|b| b.is_ascii_digit()) {
        let _ = app.opener().open_url(format!("https://steamcommunity.com/sharedfiles/filedetails/?id={workshop_id}"), None::<&str>);
    }
}

/// The Steam store page of a DayZ DLC (only the ones GameHub knows).
#[tauri::command]
fn open_dlc_store_page(app: tauri::AppHandle, dlc: String) {
    if let Some(d) = suspicion::dlc_by_id(&dlc) {
        let _ = app.opener().open_url(format!("https://store.steampowered.com/app/{}/", d.app_id), None::<&str>);
    }
}

#[tauri::command]
fn open_discord_invite(app: tauri::AppHandle, code: String) {
    if (2..=32).contains(&code.len()) && code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        let _ = app.opener().open_url(format!("https://discord.gg/{code}"), None::<&str>);
    }
}

/// Server a notice is about: a click on the notice joins it.
#[derive(Deserialize)]
struct NoticeServer {
    game: String,
    address: String,
}

/// A Windows notice (wipe alerts, free slots): text from the interface, which words it in the
/// player's language. With `join`, a click on it opens that server in GameHub and joins.
#[tauri::command]
fn show_notification(app: tauri::AppHandle, title: String, body: String, join: Option<NoticeServer>) {
    use tauri_plugin_notification::NotificationExt;
    let title: String = title.chars().take(120).collect();
    let body: String = body.chars().take(400).collect();
    let mut notice = app.notification().builder().title(title).body(body);
    if let Some(target) = join.and_then(|s| notice_target(&s.game, &s.address)) {
        notice = notice.extra(NOTICE_GAME, target.game).extra(NOTICE_ADDRESS, target.address);
    }
    if let Err(e) = notice.show() {
        log::warn!("[Notice] {e}");
    }
}

const NOTICE_GAME: &str = "game";
const NOTICE_ADDRESS: &str = "address";

/// A click on a notice that names a server joins it. Windows reports the click while the notice is on
/// screen, no longer once it moved to the notification center.
fn open_clicked_notices(app: &tauri::AppHandle) {
    use tauri_plugin_notification::NotificationExt;
    let handle = app.clone();
    let listening = app.notification().on_action(move |action| {
        let Some(extra) = action.notification().map(|n| n.extra()).filter(|_| action.action_id() == "tap") else { return };
        let text = |key: &str| extra.get(key).and_then(serde_json::Value::as_str);
        if let Some(request) = text(NOTICE_GAME).zip(text(NOTICE_ADDRESS)).and_then(|(game, address)| notice_target(game, address)) {
            request_open(&handle, request);
        }
    });
    if let Err(e) = listening {
        log::warn!("[Notice] clicks are not reported: {e}");
    }
}

/// Player counts of a listed server over time (see player_history.rs); `id` is the list row's `listId`.
/// None when LauncherDB has no history for it.
#[tauri::command]
async fn get_player_history(game: String, id: u64) -> Result<ApiResult<Option<player_history::PlayerHistory>>, ()> {
    Ok(player_history::get(&game, id).await.into())
}

/// Preview of a procedural Rust map (size + seed) from RustMaps.com, through the GameHub service,
/// which holds the RustMaps key. Asks the public service too when the one in use has no previews
/// (the local development API without a key). None when no service answered.
#[tauri::command]
async fn get_rust_map(size: u32, seed: u32) -> Option<Value> {
    static HTTP: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    let http = HTTP.get_or_init(|| {
        reqwest::Client::builder().timeout(Duration::from_secs(12)).user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client")
    });
    let ask = |base: String| async move {
        let res = http.get(format!("{base}/v1/games/rust/map?size={size}&seed={seed}")).send().await.ok()?;
        if !res.status().is_success() {
            return None;
        }
        rust_map_answer(&res.json::<Value>().await.ok()?)
    };
    let public = server_list::share_base_url();
    let base = server_list::api_base_url();
    let first = match base.clone() {
        Some(b) => ask(b).await,
        None => None,
    };
    let usable = |v: &Option<Value>| v.as_ref().is_some_and(|v| v["state"] != "unavailable");
    if usable(&first) || base.as_deref() == Some(public.as_str()) {
        return first;
    }
    ask(public).await.or(first)
}

/// The service's answer, checked: a state, and for a ready map RustMaps https links only.
fn rust_map_answer(v: &Value) -> Option<Value> {
    let link = |k: &str| v.get(k).and_then(Value::as_str).and_then(rust_game::https_url).filter(|u| is_rustmaps_url(u));
    match v.get("state")?.as_str()? {
        "ready" => Some(serde_json::json!({ "state": "ready", "imageUrl": link("imageUrl")?, "thumbnailUrl": link("thumbnailUrl"), "pageUrl": link("pageUrl") })),
        s @ ("generating" | "unavailable") => Some(serde_json::json!({ "state": s })),
        _ => None,
    }
}

fn is_rustmaps_url(url: &str) -> bool {
    reqwest::Url::parse(url).ok().and_then(|u| u.host_str().map(|h| h == "rustmaps.com" || h.ends_with(".rustmaps.com"))).unwrap_or(false)
}

/// Opens a map's page on RustMaps.com (monuments, zoom) in the browser.
#[tauri::command]
fn open_rust_map(app: tauri::AppHandle, url: String) {
    if let Some(u) = rust_game::https_url(&url).filter(|u| is_rustmaps_url(u)) {
        let _ = app.opener().open_url(u, None::<&str>);
    }
}

/// Opens a link from a server's description or its website in the browser, after a click on it. The
/// text comes from the server's owner, so only web pages: no files, programs or other apps' links.
#[tauri::command]
fn open_server_link(app: tauri::AppHandle, url: String) {
    if let Some(u) = rust_game::web_url(&url) {
        let _ = app.opener().open_url(u, None::<&str>);
    }
}

/// Credits for the IP data behind server regions (their licences ask for a link).
#[tauri::command]
fn open_ip_data_credit(app: tauri::AppHandle, source: String) {
    let url = if source == "gamehubdb" { "https://ipinfo.io" } else { "https://db-ip.com" };
    let _ = app.opener().open_url(url, None::<&str>);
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
    players: u32,
    max_players: u32,
    queue: Option<u32>,
    version: String,
    /// DayZ version of the installed game, when it could be read.
    client_version: Option<String>,
    /// The server runs another DayZ build than the installed game: DayZ will likely refuse the join.
    version_mismatch: bool,
    password_protected: bool,
    #[serde(rename = "battlEye")]
    battl_eye: bool,
    perspective: Option<&'static str>,
    game_time: Option<String>,
    mods: Vec<ServerMod>,
    mod_list_incomplete: bool,
    /// The server answered but did not send its mod list at all: mods unknown, not "vanilla".
    mod_list_unavailable: bool,
    ping_ms: u64,
    discord: Option<server_list::Discord>,
    /// Why this may be a fake server: the service's reasons plus the live bot check.
    suspect: Vec<String>,
    /// Paid DLCs the server needs, and whether this player owns them.
    dlcs: Vec<DlcNeed>,
    /// Mods the server runs in an older version than the Workshop's (from LauncherDB): joining may fail.
    server_outdated_mods: Vec<String>,
    /// Built from the server list and local caches only (`preview_server`): the live query is still on its way.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    preview: bool,
    /// Rust servers only.
    #[serde(skip_serializing_if = "Option::is_none")]
    rust: Option<rust_game::RustInfo>,
    /// 7 Days to Die servers only.
    #[serde(skip_serializing_if = "Option::is_none")]
    seven_days: Option<sevendays::SevenDaysInfo>,
    /// SCUM servers only.
    #[serde(skip_serializing_if = "Option::is_none")]
    scum: Option<scum::ScumInfo>,
    /// Project Zomboid servers only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pz: Option<pz::PzInfo>,
    /// ARK: Survival Ascended servers only.
    #[serde(skip_serializing_if = "Option::is_none")]
    ark: Option<ark::ArkInfo>,
}

/// Status of each server mod on this PC: missing, outdated (known from the last update check) or installed.
fn mod_status(id: &str, installed: &HashSet<String>, outdated: &HashSet<&String>) -> &'static str {
    if !installed.contains(id) {
        "missing"
    } else if outdated.iter().any(|o| o.as_str() == id) {
        "outdated"
    } else {
        "installed"
    }
}

/// Details of a listed server at once, from the server list and what GameHub already knows locally
/// (installed mods, the last update check, DLC ownership). No network: the details column shows this
/// while `query_server` asks the server itself. None when the server is not in the list.
#[tauri::command]
async fn preview_server(state: State<'_, AppState>, address: String) -> Result<Option<ServerDetails>, ()> {
    let (listed, names, sizes) = {
        let browse = state.last_browse.lock().unwrap_or_else(|e| e.into_inner());
        let Some(list) = browse.as_ref() else { return Ok(None) };
        let Some(s) = list.servers.iter().find(|s| s.address == address).cloned() else { return Ok(None) };
        let ids = s.mod_ids.clone().unwrap_or_default();
        let names: Vec<String> = ids.iter().map(|id| list.mod_names.get(id).cloned().unwrap_or_default()).collect();
        let sizes: Vec<Option<u64>> = ids.iter().map(|id| list.mod_sizes.get(id).copied()).collect();
        (s, names, sizes)
    };
    // Forced: only two file dates are compared, so mods downloaded a moment ago show as installed.
    let scan = state.join_scan(true).await;
    let ids = listed.mod_ids.clone().unwrap_or_default();
    let matched = workshop_local::match_required(&ids, &scan);
    let installed_ids: HashSet<String> = matched.installed.iter().map(|(_, id)| id.clone()).collect();
    let installed_mods: Vec<_> = scan.mods.iter().filter(|m| installed_ids.contains(&m.workshop_id)).cloned().collect();
    let report = state.updates.lock().unwrap_or_else(|e| e.into_inner()).report(&installed_mods, false);
    let outdated: HashSet<&String> = report.outdated.iter().collect();
    let mods = ids
        .iter()
        .zip(names)
        .zip(sizes)
        .map(|((id, name), size)| ServerMod {
            workshop_id: id.clone(),
            name,
            status: mod_status(id, &installed_ids, &outdated),
            size: size.or_else(|| scan.mods.iter().find(|x| &x.workshop_id == id).map(|x| x.size)),
        })
        .collect();
    let client_version = state.settings().get().dayz_path.and_then(|d| game_version::read_dayz_version(Path::new(&d)));
    let dlcs = listed
        .dlcs
        .iter()
        .filter_map(|id| suspicion::dlc_by_id(id))
        .map(|d| DlcNeed { id: d.id, name: d.name, steam_app_id: d.app_id, owned: state.mods.workshop.owns_dlc(d.app_id) })
        .collect();
    let perspective = match listed.perspective.as_deref() {
        Some("1PP") => Some("1PP"),
        Some("3PP") => Some("3PP"),
        _ => None,
    };
    Ok(Some(ServerDetails {
        host: listed.host,
        port: listed.port,
        query_port: listed.query_port,
        name: listed.name,
        map: listed.map,
        players: listed.players,
        max_players: listed.max_players,
        queue: listed.queue,
        version_mismatch: game_version::is_mismatch(Some(&listed.version), client_version.as_deref()),
        client_version,
        version: listed.version,
        password_protected: listed.password_protected.unwrap_or(false),
        battl_eye: false,
        perspective,
        game_time: listed.game_time,
        mods,
        mod_list_incomplete: false,
        // Not known yet (the list has no mod ids for it): the live query fills it in.
        mod_list_unavailable: false,
        ping_ms: 0,
        discord: listed.discord,
        suspect: listed.suspect,
        dlcs,
        server_outdated_mods: listed.mods_outdated,
        preview: true,
        rust: None,
        seven_days: None,
        scum: None,
        pz: None,
        ark: None,
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DlcNeed {
    id: &'static str,
    name: &'static str,
    steam_app_id: u32,
    /// Null while Steam is not running (then GameHub cannot tell).
    owned: Option<bool>,
}

/// Bot-check reasons are replaced by the live check: it is newer than the list's.
fn is_player_reason(reason: &str) -> bool {
    reason.contains("likely bots") || (reason.starts_with("Shows ") && reason.contains(" are connected"))
}

fn merge_suspect(listed: &[String], live: Option<&[f32]>, reported: u32) -> Vec<String> {
    let Some(durations) = live else { return listed.to_vec() };
    let mut out: Vec<String> = listed.iter().filter(|r| !is_player_reason(r)).cloned().collect();
    if let Some(reason) = suspicion::judge_players(reported, durations) {
        out.insert(0, reason);
    }
    out
}

#[tauri::command]
async fn query_server(state: State<'_, AppState>, address: String, query_port: Option<u16>, game: Option<String>) -> Result<ApiResult<ServerDetails>, ()> {
    if game.as_deref() == Some("rust") {
        return Ok(query_rust_server(&state, &address, query_port).await.into());
    }
    if game.as_deref() == Some("7dtd") {
        return Ok(query_sevendays_server(&state, &address, query_port).await.into());
    }
    if game.as_deref() == Some("scum") {
        return Ok(query_scum_server(&state, &address).await.into());
    }
    if game.as_deref() == Some("pz") {
        return Ok(query_pz_server(&state, &address, query_port).await.into());
    }
    if game.as_deref() == Some("asa") {
        return Ok(query_asa_server(&state, &address).await.into());
    }
    if game.as_deref().is_some_and(|g| g != "dayz") {
        return Ok(Err(UNKNOWN_GAME.to_string()).into());
    }
    let Some((host, port)) = parse_address(&address) else {
        return Ok(Err("Enter a server address like 1.2.3.4:2302.".to_string()).into());
    };
    let started = Instant::now();
    // UDP gets dropped now and then (busy routers, rate limits): one slower retry before giving up.
    // The local mod scan runs meanwhile instead of after the answer.
    let query = async {
        match a2s::query_dayz_server(&host, port, query_port, Duration::from_secs(3)).await {
            Ok(r) => Ok(r),
            Err(_) => a2s::query_dayz_server(&host, port, query_port, Duration::from_secs(6)).await,
        }
    };
    let (result, scan) = tokio::join!(query, state.join_scan(true));
    let q = match result {
        Ok(q) => q,
        Err(e) => {
            log::warn!("[Query] {address} {e}");
            return Ok(Err("The server did not answer. It may be offline, or its query port is blocked.".to_string()).into());
        }
    };
    if let Some(e) = &q.rules_error {
        log::warn!("[Query] {address}: no mod list ({e})");
    }
    // Typed with the query port (as server sites often post it): join on the game port it reports.
    let port = a2s::join_port(q.query_port, port, q.info.game_port);
    if let Some(report) = mod_reports::Report::from_query(&format!("{host}:{port}"), &q) {
        state.reports.record(report);
    }
    // The full query takes several round trips, so its duration is not the ping. The list's own
    // measurement (A2S round trip, ICMP where it answers) is used instead, and stored for the list too.
    let elapsed_ms = started.elapsed().as_millis() as u64;
    let pings = state.pings.clone();
    let ping_key = format!("{host}:{port}");
    let ping = pings.ping_one(&ping_key, &host, q.query_port);
    // Only for the bot check: servers that never answer A2S_PLAYER should not hold the details up long.
    let players = a2s::query_players(&host, q.query_port, Duration::from_millis(1500));
    let server_mods = q.dayz.as_ref().map(|d| d.mods.clone()).unwrap_or_default();
    let ids: Vec<String> = server_mods.iter().map(|m| m.workshop_id.clone()).collect();
    let matched = workshop_local::match_required(&ids, &scan);
    let installed_ids: HashSet<String> = matched.installed.iter().map(|(_, id)| id.clone()).collect();
    let installed_mods: Vec<_> = scan.mods.iter().filter(|m| installed_ids.contains(&m.workshop_id)).cloned().collect();
    // Sizes the server list already knows need no Workshop request.
    let list_sizes: std::collections::HashMap<String, u64> = {
        let browse = state.last_browse.lock().unwrap_or_else(|e| e.into_inner());
        browse.as_ref().map(|b| ids.iter().filter_map(|id| b.mod_sizes.get(id).map(|s| (id.clone(), *s))).collect()).unwrap_or_default()
    };
    let unknown_sizes: Vec<String> = matched.missing.iter().filter(|id| !list_sizes.contains_key(*id)).cloned().collect();
    let (report, details, measured, players) =
        tokio::join!(mod_updates::check(&state.updates, &state.http, &installed_mods), workshop_api::fetch_details(&state.http, &unknown_sizes), ping, players);
    let ping_ms = measured.map(u64::from).unwrap_or(elapsed_ms);
    let outdated: HashSet<&String> = report.outdated.iter().collect();
    let k = a2s::parse_keywords(&q.info.keywords);
    let client_version = state.settings().get().dayz_path.and_then(|d| game_version::read_dayz_version(Path::new(&d)));
    let key = format!("{host}:{port}");
    state.mods.remember_server_mods(&key, Some(q.info.name.clone()), &ids);
    let listed = state.last_browse.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    let discord = listed.as_ref().and_then(|s| s.discord.clone());
    let server_outdated_mods: Vec<String> = listed.as_ref().map(|s| s.mods_outdated.iter().filter(|id| ids.contains(id)).cloned().collect()).unwrap_or_default();
    let suspect = merge_suspect(listed.as_ref().map(|s| s.suspect.as_slice()).unwrap_or_default(), players.ok().as_deref(), q.info.players as u32);
    let dlc_flags = q.dayz.as_ref().map(|d| d.dlc_flags).unwrap_or(0);
    let dlcs = suspicion::required_dlcs(&q.info.keywords, dlc_flags)
        .into_iter()
        .map(|d| DlcNeed { id: d.id, name: d.name, steam_app_id: d.app_id, owned: state.mods.workshop.owns_dlc(d.app_id) })
        .collect();
    let mods = server_mods
        .iter()
        .map(|m| ServerMod {
            workshop_id: m.workshop_id.clone(),
            name: m.name.clone(),
            status: mod_status(&m.workshop_id, &installed_ids, &outdated),
            size: details
                .details
                .get(&m.workshop_id)
                .and_then(|d| d.file_size)
                .or_else(|| list_sizes.get(&m.workshop_id).copied())
                .or_else(|| scan.mods.iter().find(|x| x.workshop_id == m.workshop_id).map(|x| x.size)),
        })
        .collect();
    Ok(Ok(ServerDetails {
        host,
        port,
        query_port: q.query_port,
        name: q.info.name,
        map: q.info.map,
        players: q.info.players.into(),
        max_players: q.info.max_players.into(),
        queue: k.queue,
        version_mismatch: game_version::is_mismatch(Some(&q.info.version), client_version.as_deref()),
        client_version,
        version: q.info.version,
        password_protected: q.info.password_protected,
        battl_eye: k.battl_eye,
        perspective: k.perspective,
        game_time: k.game_time,
        mods,
        mod_list_incomplete: q.dayz.map(|d| d.truncated).unwrap_or(false),
        mod_list_unavailable: q.rules_error.is_some(),
        ping_ms,
        discord,
        suspect,
        dlcs,
        server_outdated_mods,
        preview: false,
        rust: None,
        seven_days: None,
        scum: None,
        pz: None,
        ark: None,
    })
    .into())
}

/// `ip[:port]` of a Rust server (Rust's default game port when none is given); public IPv4 only.
fn parse_rust_address(address: &str) -> Option<(String, u16)> {
    let t = address.trim();
    let (host, port) = match t.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok().filter(|p| *p > 0)?),
        None => (t, rust_game::DEFAULT_GAME_PORT),
    };
    server_list::is_public_ipv4(host).then(|| (host.to_string(), port))
}

/// Live details of a Rust server: A2S on its likely query ports, the rest from its Steam tags.
async fn query_rust_server(state: &AppState, address: &str, query_port: Option<u16>) -> Result<ServerDetails, String> {
    let (host, port) = parse_rust_address(address).ok_or("Enter a server address like 1.2.3.4:28015.")?;
    let answer = match rust_game::query(&host, port, query_port, Duration::from_secs(3)).await {
        Some(a) => a,
        None => rust_game::query(&host, port, query_port, Duration::from_secs(6))
            .await
            .ok_or("The server did not answer. It may be offline, or its query port is blocked.")?,
    };
    let key = format!("{host}:{port}");
    // The map (seed, size, picture), description and website are in the A2S rules: read beside the ping, never fatal.
    let rules = async {
        let addr = a2s::resolve(&host, answer.query_port).await.ok()?;
        a2s::request(addr, a2s::A2S_RULES, Duration::from_secs(2)).await.ok().and_then(|raw| a2s::parse_rules(&raw).ok())
    };
    let (measured, rules) = tokio::join!(state.pings.ping_one(&key, &host, answer.query_port), rules);
    let info = answer.info;
    let mut tags = answer.tags;
    if let Some(r) = &rules {
        tags.info.world = rust_game::world_from_rules(r, &info.map);
        (tags.info.description, tags.info.website) = rust_game::about_from_rules(r);
    }
    {
        let browse = state.rust_browse.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(listed) = browse.as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key)).and_then(|s| s.rust.as_ref()) {
            tags.keep_listed(listed);
        }
    }
    Ok(ServerDetails {
        host,
        port,
        query_port: answer.query_port,
        name: info.name,
        map: info.map,
        players: tags.players.unwrap_or(info.players.into()),
        max_players: tags.max_players.unwrap_or(info.max_players.into()),
        queue: Some(tags.info.queue).filter(|q| *q > 0),
        version: info.version,
        client_version: None,
        version_mismatch: false,
        password_protected: info.password_protected,
        battl_eye: false,
        perspective: None,
        game_time: None,
        mods: Vec::new(),
        mod_list_incomplete: false,
        mod_list_unavailable: false,
        ping_ms: measured.map(u64::from).unwrap_or(answer.ms),
        discord: None,
        suspect: Vec::new(),
        dlcs: Vec::new(),
        server_outdated_mods: Vec::new(),
        preview: false,
        rust: Some(tags.info),
        seven_days: None,
        scum: None,
        pz: None,
        ark: None,
    })
}

/// Re-reads one Rust server and updates its row in the cached Rust list.
async fn refresh_rust_server(state: &AppState, address: &str, query_port: u16) -> Result<server_list::BrowseServer, String> {
    let (host, port) = parse_rust_address(address).ok_or("Invalid server address.")?;
    let answer = rust_game::query(&host, port, Some(query_port), Duration::from_secs(3)).await.ok_or("The server did not answer.")?;
    let mut tags = answer.tags;
    let key = format!("{host}:{port}");
    let mut browse = state.rust_browse.lock().unwrap_or_else(|e| e.into_inner());
    let previous = browse.as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    if let Some(listed) = previous.as_ref().and_then(|p| p.rust.as_ref()) {
        tags.keep_listed(listed);
    }
    let server = server_list::BrowseServer {
        address: key.clone(),
        host,
        port,
        query_port: answer.query_port,
        name: answer.info.name,
        map: answer.info.map,
        players: tags.players.unwrap_or(answer.info.players.into()),
        max_players: tags.max_players.unwrap_or(answer.info.max_players.into()),
        queue: Some(tags.info.queue).filter(|q| *q > 0),
        perspective: None,
        game_time: None,
        version: answer.info.version,
        modded: tags.info.modes.iter().any(|m| m == "modded"),
        mod_count: None,
        missing_mods: None,
        missing_bytes: None,
        discord: previous.as_ref().and_then(|p| p.discord.clone()),
        mod_ids: None,
        password_protected: Some(answer.info.password_protected),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        region: previous.as_ref().and_then(|p| p.region.clone()),
        country: previous.as_ref().and_then(|p| p.country.clone()),
        list_id: previous.as_ref().and_then(|p| p.list_id),
        restart: previous.as_ref().map(|p| p.restart).unwrap_or_default(),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust: Some(tags.info),
        seven_days: None,
        scum: None,
        pz: None,
        ark: None,
    };
    if let Some(b) = browse.as_mut() {
        for s in b.servers.iter_mut().filter(|s| s.address == key) {
            *s = server.clone();
        }
    }
    Ok(server)
}

/// Rust needs no mods from GameHub: Steam starts Rust (or offers to install it) and connects.
fn join_rust_server(app: &tauri::AppHandle, request: &JoinRequest) -> Result<Launched, String> {
    // Only public servers go to Steam; the URL is built from checked parts.
    let (host, port) = parse_rust_address(&format!("{}:{}", request.host, request.port)).ok_or("This server address cannot be joined.")?;
    // `steam://connect` makes Steam query the server first, and Rust servers
    // answer with an app id Steam rejects ("app id specified by server is
    // invalid"). Starting Rust with `+connect` skips that check.
    let extra = steam_run_args(&state_extra_args(app, "rust"));
    let url = format!("steam://run/{}//{extra}+connect%20{host}:{port}", rust_game::STEAM_APP_ID);
    app.opener().open_url(url, None::<&str>).map_err(|e| {
        log::warn!("[Rust] join: {e}");
        "Steam could not be started. Is Steam installed?".to_string()
    })?;
    log::info!("[Rust] join {host}:{port}");
    Ok(Launched { launched_mods: 0 })
}

/// `ip[:port]` of a 7 Days to Die server (default port 26900 when none is given); public IPv4 only.
fn parse_sevendays_address(address: &str) -> Option<(String, u16)> {
    let t = address.trim();
    let (host, port) = match t.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok().filter(|p| *p > 0)?),
        None => (t, sevendays::DEFAULT_GAME_PORT),
    };
    server_list::is_public_ipv4(host).then(|| (host.to_string(), port))
}

/// Live details of a 7 Days to Die server: A2S info and its rules (every setting by name).
async fn query_sevendays_server(state: &AppState, address: &str, query_port: Option<u16>) -> Result<ServerDetails, String> {
    let (host, port) = parse_sevendays_address(address).ok_or("Enter a server address like 1.2.3.4:26900.")?;
    let answer = match sevendays::query(&host, port, query_port, Duration::from_secs(3), true).await {
        Some(a) => a,
        None => sevendays::query(&host, port, query_port, Duration::from_secs(6), true)
            .await
            .ok_or("The server did not answer. It may be offline, or its query port is blocked.")?,
    };
    let key = format!("{host}:{port}");
    let measured = state.pings.ping_one(&key, &host, answer.query_port).await;
    let info = answer.info;
    let settings = answer.settings;
    let version = settings.as_ref().and_then(|s| s.server_version.clone()).unwrap_or_else(|| sevendays::display_version(&info.version));
    Ok(ServerDetails {
        host,
        port,
        query_port: answer.query_port,
        name: info.name,
        map: info.map,
        players: info.players.into(),
        max_players: info.max_players.into(),
        queue: None,
        version,
        client_version: None,
        version_mismatch: false,
        password_protected: info.password_protected || settings.as_ref().and_then(|s| s.password).unwrap_or(false),
        battl_eye: false,
        perspective: None,
        game_time: None,
        mods: Vec::new(),
        mod_list_incomplete: false,
        mod_list_unavailable: false,
        ping_ms: measured.map(u64::from).unwrap_or(answer.ms),
        discord: None,
        suspect: Vec::new(),
        dlcs: Vec::new(),
        server_outdated_mods: Vec::new(),
        preview: false,
        rust: None,
        seven_days: settings,
        scum: None,
        pz: None,
        ark: None,
    })
}

/// Re-reads one 7 Days to Die server and updates its row in the cached list.
async fn refresh_sevendays_server(state: &AppState, address: &str, query_port: u16) -> Result<server_list::BrowseServer, String> {
    let (host, port) = parse_sevendays_address(address).ok_or("Invalid server address.")?;
    let answer = sevendays::query(&host, port, Some(query_port), Duration::from_secs(3), false).await.ok_or("The server did not answer.")?;
    let key = format!("{host}:{port}");
    let mut browse = state.sevendays_browse.lock().unwrap_or_else(|e| e.into_inner());
    let previous = browse.as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    let info = answer.info;
    // The keywords may not carry the settings: then the list's stay.
    let settings = answer.settings.or_else(|| previous.as_ref().and_then(|p| p.seven_days.clone()));
    let server = server_list::BrowseServer {
        address: key.clone(),
        host,
        port,
        query_port: answer.query_port,
        name: info.name,
        map: info.map,
        players: info.players.into(),
        max_players: info.max_players.into(),
        queue: None,
        perspective: None,
        game_time: None,
        version: previous.as_ref().map(|p| p.version.clone()).filter(|v| !v.is_empty()).unwrap_or_else(|| sevendays::display_version(&info.version)),
        modded: previous.as_ref().is_some_and(|p| p.modded),
        mod_count: None,
        missing_mods: None,
        missing_bytes: None,
        discord: previous.as_ref().and_then(|p| p.discord.clone()),
        mod_ids: None,
        password_protected: Some(info.password_protected),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        region: previous.as_ref().and_then(|p| p.region.clone()),
        country: previous.as_ref().and_then(|p| p.country.clone()),
        list_id: previous.as_ref().and_then(|p| p.list_id),
        restart: previous.as_ref().map(|p| p.restart).unwrap_or_default(),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust: None,
        seven_days: settings,
        scum: None,
        pz: None,
        ark: None,
    };
    if let Some(b) = browse.as_mut() {
        for s in b.servers.iter_mut().filter(|s| s.address == key) {
            *s = server.clone();
        }
    }
    Ok(server)
}

/// 7 Days to Die needs no mods from GameHub: Steam starts the game (or offers to install it) and connects.
/// Joins a 7 Days to Die server through Steam. The game ignores the `+connect` that `steam://connect`
/// passes on a cold start (it lands in the main menu, Olli 2026-12-18), but it reads its own invite
/// argument `-SessionInvite=STM<ip>:<port>` ("STM" = its Steam invite listener) and connects once the
/// main menu shows. While the game runs, `steam://connect` reaches it as a server-change request, which
/// does connect (and carries a password). Both read from the game's code (InviteManager).
async fn join_sevendays_server(app: &tauri::AppHandle, request: &JoinRequest) -> Result<Launched, String> {
    let (host, port) = parse_sevendays_address(&format!("{}:{}", request.host, request.port)).ok_or("This server address cannot be joined.")?;
    let running = process::is_process_running("7DaysToDie.exe").await;
    let extra = steam_run_args(&state_extra_args(app, "7dtd"));
    let url = sevendays_join_url(&host, port, running, request.password.as_deref(), &extra);
    app.opener().open_url(url, None::<&str>).map_err(|e| {
        log::warn!("[7DTD] join: {e}");
        "Steam could not be started. Is Steam installed?".to_string()
    })?;
    log::info!("[7DTD] join {host}:{port} (game running: {running})");
    Ok(Launched { launched_mods: 0 })
}

/// Steam link that joins a 7 Days to Die server; see join_sevendays_server.
/// `extra`: the player's own launch parameters, ready for the link (see steam_run_args); only used
/// when the game starts.
fn sevendays_join_url(host: &str, port: u16, game_running: bool, password: Option<&str>, extra: &str) -> String {
    if game_running {
        match password.map(str::trim).filter(|p| !p.is_empty()) {
            Some(pw) => format!("steam://connect/{host}:{port}/{}", percent_encode(pw)),
            None => format!("steam://connect/{host}:{port}"),
        }
    } else {
        format!("steam://run/{}//{extra}-SessionInvite=STM{host}:{port}/", sevendays::STEAM_APP_ID)
    }
}

/// Launch parameters the player set for Rust, 7 Days to Die, SCUM, Project Zomboid or ARK (Settings → game tab).
fn state_extra_args(app: &tauri::AppHandle, game: &str) -> String {
    let s = app.state::<AppState>().settings().get();
    match game {
        "rust" => s.rust_extra_args,
        "scum" => s.scum_extra_args,
        "pz" => s.pz_extra_args,
        "asa" => s.asa_extra_args,
        _ => s.seven_days_extra_args,
    }
}

/// Details of a SCUM server: what the list knows (SCUM servers do not answer A2S) and a fresh ping.
async fn query_scum_server(state: &AppState, address: &str) -> Result<ServerDetails, String> {
    let (host, port) = scum::parse_address(address).ok_or("Enter a server address like 1.2.3.4:7002.")?;
    let key = format!("{host}:{port}");
    let listed = state
        .scum_browse
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .and_then(|b| b.servers.iter().find(|s| s.address == key).cloned())
        .ok_or("This server is not in the SCUM list right now. It may be offline.")?;
    let ping = state.pings.ping_one(&key, &host, listed.query_port).await;
    Ok(ServerDetails {
        host,
        port,
        query_port: listed.query_port,
        name: listed.name,
        map: listed.map,
        players: listed.players,
        max_players: listed.max_players,
        queue: None,
        version: listed.version,
        client_version: None,
        version_mismatch: false,
        password_protected: listed.password_protected.unwrap_or(false),
        battl_eye: false,
        perspective: None,
        game_time: None,
        mods: Vec::new(),
        mod_list_incomplete: false,
        mod_list_unavailable: false,
        ping_ms: ping.map(u64::from).unwrap_or(0),
        discord: listed.discord,
        suspect: Vec::new(),
        dlcs: Vec::new(),
        server_outdated_mods: Vec::new(),
        preview: false,
        rust: None,
        seven_days: None,
        scum: listed.scum,
        pz: None,
        ark: None,
    })
}

/// A SCUM row as the newest list has it (the list is asked again; it answers from cache when unchanged).
async fn refresh_scum_server(state: &AppState, address: &str) -> Result<server_list::BrowseServer, String> {
    let (host, port) = scum::parse_address(address).ok_or("Invalid server address.")?;
    let key = format!("{host}:{port}");
    if let Ok(list) = state.scum_list.lock().await.fetch().await {
        *state.scum_browse.lock().unwrap_or_else(|e| e.into_inner()) = Some(list);
    }
    let row = state.scum_browse.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    let row = row.ok_or("This server is not in the SCUM list right now. It may be offline.")?;
    state.pings.ping_one(&key, &host, row.query_port).await;
    Ok(row)
}

/// SCUM has no documented way to join a server from outside the game: Steam starts SCUM (unless it
/// runs already) and the interface copies the address for the player to paste under "Multiplay".
async fn join_scum_server(app: &tauri::AppHandle, request: &JoinRequest) -> Result<Launched, String> {
    let (host, port) = scum::parse_address(&format!("{}:{}", request.host, request.port)).ok_or("This server address cannot be joined.")?;
    if !process::is_process_running(scum::GAME_EXE).await {
        let url = scum::start_url(&steam_run_args(&state_extra_args(app, "scum")));
        app.opener().open_url(url, None::<&str>).map_err(|e| {
            log::warn!("[SCUM] start: {e}");
            "Steam could not be started. Is Steam installed?".to_string()
        })?;
    }
    log::info!("[SCUM] join {host}:{port} (address copied, player pastes it in the game)");
    Ok(Launched { launched_mods: 0 })
}

/// Details of an ARK server: what the list knows (ASA servers cannot be asked by address) and a fresh ping.
async fn query_asa_server(state: &AppState, address: &str) -> Result<ServerDetails, String> {
    let (host, port) = ark::parse_address(address).ok_or("Enter a server address like 1.2.3.4:7777.")?;
    let key = format!("{host}:{port}");
    let listed = state
        .asa_browse
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .and_then(|b| b.servers.iter().find(|s| s.address == key).cloned())
        .ok_or("This server is not in the ARK list right now. It may be offline.")?;
    let ping = state.pings.ping_one(&key, &host, listed.query_port).await;
    Ok(ServerDetails {
        host,
        port,
        query_port: listed.query_port,
        name: listed.name,
        map: listed.map,
        players: listed.players,
        max_players: listed.max_players,
        queue: None,
        version: listed.version,
        client_version: None,
        version_mismatch: false,
        password_protected: listed.password_protected.unwrap_or(false),
        battl_eye: listed.ark.as_ref().and_then(|a| a.battleye).unwrap_or(false),
        perspective: None,
        game_time: None,
        mods: Vec::new(),
        mod_list_incomplete: false,
        mod_list_unavailable: false,
        ping_ms: ping.map(u64::from).unwrap_or(0),
        discord: listed.discord,
        suspect: Vec::new(),
        dlcs: Vec::new(),
        server_outdated_mods: Vec::new(),
        preview: false,
        rust: None,
        seven_days: None,
        scum: None,
        pz: None,
        ark: listed.ark,
    })
}

/// An ARK row as the newest list has it (the list is asked again; it answers from cache when unchanged).
async fn refresh_asa_server(state: &AppState, address: &str) -> Result<server_list::BrowseServer, String> {
    let (host, port) = ark::parse_address(address).ok_or("Invalid server address.")?;
    let key = format!("{host}:{port}");
    if let Ok(list) = state.asa_list.lock().await.fetch().await {
        *state.asa_browse.lock().unwrap_or_else(|e| e.into_inner()) = Some(list);
    }
    let row = state.asa_browse.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    let row = row.ok_or("This server is not in the ARK list right now. It may be offline.")?;
    state.pings.ping_one(&key, &host, row.query_port).await;
    Ok(row)
}

/// ARK: Survival Ascended has no Steam connect link or launch parameter for a server: Steam starts
/// the game (unless it runs already) and the interface copies `open ip:port` for its console.
async fn join_asa_server(app: &tauri::AppHandle, request: &JoinRequest) -> Result<Launched, String> {
    let (host, port) = ark::parse_address(&format!("{}:{}", request.host, request.port)).ok_or("This server address cannot be joined.")?;
    if !process::is_process_running(ark::GAME_EXE).await {
        let url = ark::start_url(&steam_run_args(&state_extra_args(app, "asa")));
        app.opener().open_url(url, None::<&str>).map_err(|e| {
            log::warn!("[ARK] start: {e}");
            "Steam could not be started. Is Steam installed?".to_string()
        })?;
    }
    log::info!("[ARK] join {host}:{port} (console command copied, player pastes it in the game)");
    Ok(Launched { launched_mods: 0 })
}

/// Live details of a Project Zomboid server: A2S info and its rules (description, mods, last wipe);
/// what the list knows (region, Discord, wipe) fills the gaps.
async fn query_pz_server(state: &AppState, address: &str, query_port: Option<u16>) -> Result<ServerDetails, String> {
    let (host, port) = pz::parse_address(address).ok_or("Enter a server address like 1.2.3.4:16261.")?;
    let answer = match pz::query(&host, port, query_port, Duration::from_secs(3), true).await {
        Some(a) => a,
        None => pz::query(&host, port, query_port, Duration::from_secs(6), true)
            .await
            .ok_or("The server did not answer. It may be offline, or its query port is blocked.")?,
    };
    let key = format!("{host}:{port}");
    let measured = state.pings.ping_one(&key, &host, answer.query_port).await;
    let listed = state.pz_browse.lock().unwrap_or_else(|e| e.into_inner()).as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    let mut info = answer.pz;
    if info.wipe_date.is_none() {
        info.wipe_date = listed.as_ref().and_then(|l| l.pz.as_ref()).and_then(|p| p.wipe_date.clone());
    }
    let version = answer.build.or_else(|| listed.as_ref().map(|l| l.version.clone()).filter(|v| !v.is_empty())).unwrap_or(answer.info.version.clone());
    Ok(ServerDetails {
        host,
        port,
        query_port: answer.query_port,
        name: answer.info.name,
        map: answer.info.map,
        players: answer.info.players.into(),
        max_players: answer.info.max_players.into(),
        queue: None,
        version,
        client_version: None,
        version_mismatch: false,
        password_protected: answer.info.password_protected,
        battl_eye: false,
        perspective: None,
        game_time: None,
        mods: Vec::new(),
        mod_list_incomplete: false,
        mod_list_unavailable: false,
        ping_ms: measured.map(u64::from).unwrap_or(answer.ms),
        discord: listed.and_then(|l| l.discord),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        server_outdated_mods: Vec::new(),
        preview: false,
        rust: None,
        seven_days: None,
        scum: None,
        pz: Some(info),
        ark: None,
    })
}

/// Re-reads one Project Zomboid server (A2S info, no rules) and updates its row in the cached list.
async fn refresh_pz_server(state: &AppState, address: &str, query_port: u16) -> Result<server_list::BrowseServer, String> {
    let (host, port) = pz::parse_address(address).ok_or("Invalid server address.")?;
    let answer = pz::query(&host, port, Some(query_port), Duration::from_secs(3), false).await.ok_or("The server did not answer.")?;
    let key = format!("{host}:{port}");
    let mut browse = state.pz_browse.lock().unwrap_or_else(|e| e.into_inner());
    let previous = browse.as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    let before = previous.as_ref().and_then(|p| p.pz.clone()).unwrap_or_default();
    // Without the rules only the keywords and the password are new; mod count and wipe stay.
    let info = pz::PzInfo { mod_count: before.mod_count, wipe_date: before.wipe_date.clone(), ..answer.pz };
    let server = server_list::BrowseServer {
        address: key.clone(),
        host,
        port,
        query_port: answer.query_port,
        name: answer.info.name,
        map: answer.info.map,
        players: answer.info.players.into(),
        max_players: answer.info.max_players.into(),
        queue: None,
        perspective: None,
        game_time: None,
        version: answer.build.or_else(|| previous.as_ref().map(|p| p.version.clone())).unwrap_or_default(),
        modded: info.modded.unwrap_or(false),
        mod_count: info.mod_count.map(|n| n as usize),
        missing_mods: None,
        missing_bytes: None,
        discord: previous.as_ref().and_then(|p| p.discord.clone()),
        mod_ids: None,
        password_protected: Some(answer.info.password_protected),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        region: previous.as_ref().and_then(|p| p.region.clone()),
        country: previous.as_ref().and_then(|p| p.country.clone()),
        list_id: previous.as_ref().and_then(|p| p.list_id),
        restart: previous.as_ref().map(|p| p.restart).unwrap_or_default(),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust: None,
        seven_days: None,
        scum: None,
        pz: Some(info),
        ark: None,
    };
    if let Some(b) = browse.as_mut() {
        for s in b.servers.iter_mut().filter(|s| s.address == key) {
            *s = server.clone();
        }
    }
    Ok(server)
}

/// Project Zomboid downloads a server's mods itself: Steam starts the game with `+connect` (and
/// `+password`), or hands the server to the game when it runs already (see pz::join_url).
async fn join_pz_server(app: &tauri::AppHandle, request: &JoinRequest) -> Result<Launched, String> {
    let (host, port) = pz::parse_address(&format!("{}:{}", request.host, request.port)).ok_or("This server address cannot be joined.")?;
    let running = process::is_process_running(pz::GAME_EXE).await;
    let extra = steam_run_args(&state_extra_args(app, "pz"));
    let url = pz::join_url(&host, port, running, request.password.as_deref(), &extra);
    app.opener().open_url(url, None::<&str>).map_err(|e| {
        log::warn!("[PZ] join: {e}");
        "Steam could not be started. Is Steam installed?".to_string()
    })?;
    log::info!("[PZ] join {host}:{port} (game running: {running})");
    Ok(Launched { launched_mods: 0 })
}

/// The player's launch parameters for a `steam://run/<app>//` link: each word encoded, each followed
/// by `%20`, so GameHub's own connect part comes right after. Parameters GameHub sets itself
/// (`+connect`, `-SessionInvite`) are left out, so they cannot send the game somewhere else.
fn steam_run_args(extra: &str) -> String {
    let mut out = String::new();
    let mut words = extra.split_whitespace();
    while let Some(word) = words.next() {
        let lower = word.to_ascii_lowercase();
        if lower == "+connect" || lower == "+password" {
            words.next();
            continue;
        }
        if lower.starts_with("+connect") || lower.starts_with("-sessioninvite") {
            continue;
        }
        let encoded: String = word
            .bytes()
            .map(|b| if b.is_ascii_alphanumeric() || b"-._~=+:,".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
            .collect();
        out.push_str(&encoded);
        out.push_str("%20");
    }
    out
}

/// Percent-encodes everything but unreserved URL characters.
pub(crate) fn percent_encode(text: &str) -> String {
    text.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b"-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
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
    if game.as_deref() == Some("rust") {
        return Ok(refresh_rust_server(&state, &address, query_port).await.into());
    }
    if game.as_deref() == Some("7dtd") {
        return Ok(refresh_sevendays_server(&state, &address, query_port).await.into());
    }
    if game.as_deref() == Some("scum") {
        return Ok(refresh_scum_server(&state, &address).await.into());
    }
    if game.as_deref() == Some("pz") {
        return Ok(refresh_pz_server(&state, &address, query_port).await.into());
    }
    if game.as_deref() == Some("asa") {
        return Ok(refresh_asa_server(&state, &address).await.into());
    }
    if game.as_deref().is_some_and(|g| g != "dayz") {
        return Ok(Err(UNKNOWN_GAME.to_string()).into());
    }
    let Some((host, port)) = parse_address(&address) else { return Ok(Err("Invalid server address.".to_string()).into()) };
    let Ok(q) = a2s::query_dayz_server(&host, port, Some(query_port), Duration::from_secs(3)).await else {
        return Ok(Err("The server did not answer.".to_string()).into());
    };
    if let Some(report) = mod_reports::Report::from_query(&format!("{host}:{port}"), &q) {
        state.reports.record(report);
    }
    let k = a2s::parse_keywords(&q.info.keywords);
    let installed = state.join_scan(false).await.ids();
    let key = format!("{host}:{port}");
    let mut browse = state.last_browse.lock().unwrap_or_else(|e| e.into_inner());
    let sizes = browse.as_ref().map(|b| b.mod_sizes.clone()).unwrap_or_default();
    let previous = browse.as_ref().and_then(|b| b.servers.iter().find(|s| s.address == key).cloned());
    // Mod list withheld: keep what the list knew instead of turning the row into "vanilla".
    let mod_ids: Option<Vec<String>> = if q.rules_error.is_some() {
        previous.as_ref().and_then(|p| p.mod_ids.clone())
    } else {
        Some(q.dayz.as_ref().map(|d| d.mods.iter().map(|m| m.workshop_id.clone()).collect()).unwrap_or_default())
    };
    let missing: Option<Vec<&String>> = mod_ids.as_ref().map(|ids| ids.iter().filter(|id| !installed.contains(*id)).collect());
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
        modded: k.modded || mod_ids.as_ref().is_some_and(|m| !m.is_empty()),
        mod_count: mod_ids.as_ref().map(Vec::len),
        missing_mods: missing.as_ref().map(Vec::len),
        missing_bytes: missing.as_ref().and_then(|m| m.iter().map(|id| sizes.get(*id).copied()).sum()),
        dlcs: suspicion::required_dlcs(&q.info.keywords, q.dayz.as_ref().map(|d| d.dlc_flags).unwrap_or(0)).iter().map(|d| d.id.to_string()).collect(),
        suspect: previous.as_ref().map(|p| p.suspect.clone()).unwrap_or_default(),
        region: previous.as_ref().and_then(|p| p.region.clone()),
        country: previous.as_ref().and_then(|p| p.country.clone()),
        list_id: previous.as_ref().and_then(|p| p.list_id),
        restart: previous.as_ref().map(|p| p.restart).unwrap_or_default(),
        // Still flagged only while the server runs that mod at all; clears with LauncherDB's next list.
        mods_outdated: previous
            .as_ref()
            .map(|p| p.mods_outdated.iter().filter(|id| mod_ids.as_ref().is_some_and(|m| m.contains(id))).cloned().collect())
            .unwrap_or_default(),
        discord: previous.and_then(|p| p.discord),
        mod_ids,
        password_protected: Some(q.info.password_protected),
        mods_checked_at: None,
        rust: None,
        seven_days: None,
        scum: None,
        pz: None,
        ark: None,
    };
    if let Some(b) = browse.as_mut() {
        for s in b.servers.iter_mut().filter(|s| s.address == key) {
            *s = server.clone();
        }
    }
    Ok(Ok(server).into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SevenDaysWorlds {
    /// 7 Days to Die runs: deleting waits until it is closed.
    game_running: bool,
    /// Where the worlds are, for the page's hint; None when %APPDATA% is unknown.
    folder: Option<String>,
    worlds: Vec<sevendays_worlds::LocalWorld>,
}

const SEVEN_DAYS_RUNNING: &str = "Close 7 Days to Die first. It uses its worlds while it runs.";

/// Worlds 7 Days to Die downloaded from servers (see sevendays_worlds.rs).
#[tauri::command]
async fn list_sevendays_worlds() -> Result<SevenDaysWorlds, ()> {
    let game_running = process::is_process_running("7DaysToDie.exe").await;
    let dir = sevendays_worlds::saves_local_dir();
    let worlds = match dir.clone() {
        Some(d) => tauri::async_runtime::spawn_blocking(move || sevendays_worlds::list(&d)).await.unwrap_or_default(),
        None => Vec::new(),
    };
    Ok(SevenDaysWorlds { game_running, folder: dir.map(|d| d.display().to_string()), worlds })
}

/// Deletes downloaded 7 Days to Die worlds; the game downloads one again on the next join. Bytes freed.
#[tauri::command]
async fn delete_sevendays_worlds(ids: Vec<String>) -> Result<ApiResult<u64>, ()> {
    if process::is_process_running("7DaysToDie.exe").await {
        return Ok(Err(SEVEN_DAYS_RUNNING.to_string()).into());
    }
    let Some(dir) = sevendays_worlds::saves_local_dir() else {
        return Ok(Err("The folder of 7 Days to Die was not found.".to_string()).into());
    };
    let result = tauri::async_runtime::spawn_blocking(move || sevendays_worlds::delete(&dir, &ids))
        .await
        .unwrap_or_else(|_| Err("A world could not be deleted. Close 7 Days to Die and try again.".to_string()));
    Ok(result.into())
}

/// Friends playing `game` (DayZ when None; see friends.rs). Empty and `enabled: false` until the player turns it on.
#[tauri::command]
fn get_friends(state: State<'_, AppState>, game: Option<String>) -> friends::FriendsView {
    let app_id = match game.as_deref() {
        Some("rust") => rust_game::STEAM_APP_ID,
        Some("7dtd") => sevendays::STEAM_APP_ID,
        Some("scum") => scum::STEAM_APP_ID,
        Some("pz") => pz::STEAM_APP_ID,
        Some("asa") => ark::STEAM_APP_ID,
        _ => crate::steam::DAYZ_APP_ID.parse().unwrap_or(221_100),
    };
    let enabled = state.settings().get().show_friends;
    if !enabled {
        return friends::FriendsView { enabled, steam_ready: false, playing: Vec::new() };
    }
    #[cfg(windows)]
    {
        match state.mods.workshop.client() {
            Some(client) => {
                let playing = friends::playing(&client, app_id);
                friends::FriendsView { enabled, steam_ready: true, playing }
            }
            None => friends::FriendsView { enabled, steam_ready: false, playing: Vec::new() },
        }
    }
    #[cfg(not(windows))]
    {
        let _ = app_id;
        friends::FriendsView { enabled, steam_ready: false, playing: Vec::new() }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JoinCheck {
    /// The server answered right now; false = the join goes ahead with what the panel showed.
    answered: bool,
    /// The server's mod list right now, in load order; None when it did not send one.
    mod_ids: Option<Vec<String>>,
    /// Mods in that list that differ from the ones the panel showed.
    changed: bool,
    /// Mods of the live list that are not installed.
    missing: Vec<String>,
    password_protected: Option<bool>,
}

/// Asks the server once more right before DayZ starts: servers change mods or set a password while
/// the details sit open, and DayZ then fails with a cryptic message instead of a clear one here.
#[tauri::command]
async fn check_join(state: State<'_, AppState>, host: String, port: u16, query_port: u16, mod_ids: Vec<String>) -> Result<JoinCheck, ()> {
    let none = JoinCheck { answered: false, mod_ids: None, changed: false, missing: Vec::new(), password_protected: None };
    if !launch::is_valid_host(&host) {
        return Ok(none);
    }
    let Ok(q) = a2s::query_dayz_server(&host, port, Some(query_port), Duration::from_millis(2500)).await else { return Ok(none) };
    if let Some(report) = mod_reports::Report::from_query(&format!("{host}:{port}"), &q) {
        state.reports.record(report);
    }
    let live: Option<Vec<String>> = if q.rules_error.is_some() { None } else { Some(q.dayz.map(|d| d.mods.into_iter().map(|m| m.workshop_id).collect()).unwrap_or_default()) };
    let (changed, missing) = match &live {
        Some(ids) => {
            let before: HashSet<&String> = mod_ids.iter().collect();
            let now: HashSet<&String> = ids.iter().collect();
            let scan = state.join_scan(true).await;
            (before != now, workshop_local::match_required(ids, &scan).missing)
        }
        None => (false, Vec::new()),
    };
    if changed {
        log::info!("[Join] {host}:{port} changed its mods since the details opened ({} now, {} missing)", live.as_ref().map_or(0, Vec::len), missing.len());
    }
    Ok(JoinCheck { answered: true, mod_ids: live, changed, missing, password_protected: Some(q.info.password_protected) })
}

/// The exe that shows the game's window; None for DayZ, which has its own checks (BattlEye hand-over).
fn other_game_exe(game: &str) -> Option<&'static str> {
    match game {
        "rust" => Some("RustClient.exe"),
        "7dtd" => Some("7DaysToDie.exe"),
        "scum" => Some(scum::GAME_EXE),
        "pz" => Some(pz::GAME_EXE),
        "asa" => Some(ark::GAME_EXE),
        _ => None,
    }
}

#[derive(Serialize)]
struct GameStatus {
    running: bool,
    starting: bool,
    /// The game's own window is open (its loading screen or menu), not only its process.
    window: bool,
}

#[tauri::command]
async fn get_game_status(state: State<'_, AppState>, game: Option<String>) -> Result<GameStatus, ()> {
    if let Some(exe) = game.as_deref().and_then(other_game_exe) {
        let running = process::is_process_running(exe).await;
        let window = running && process::is_window_open(exe).await;
        return Ok(GameStatus { running, starting: false, window });
    }
    let running = process::is_dayz_running().await;
    let window = running && process::is_window_open("DayZ_x64.exe").await;
    Ok(GameStatus { running, starting: !running && state.starting(), window })
}

/// The launch screen saw the game's window: brings it to the front, unless the player is in another program.
#[tauri::command]
async fn focus_game(game: String) {
    process::focus_game(other_game_exe(&game).unwrap_or("DayZ_x64.exe")).await;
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

/// Of these mods, the ones GameHub subscribed itself: after a cancelled join, "Undo" unsubscribes them.
#[tauri::command]
fn get_new_subscriptions(state: State<'_, AppState>, workshop_ids: Vec<String>) -> Vec<String> {
    state.mods.subscribed_by_gamehub(&workshop_ids)
}

/// A server's downloads ended: remembers the mods GameHub subscribed for it (see `get_server_only_mods`).
#[tauri::command]
fn remember_server_downloads(state: State<'_, AppState>, address: String, workshop_ids: Vec<String>) {
    state.mods.remember_downloads_for(&address, &workshop_ids)
}

/// Mods GameHub downloaded for this server that no other joined or favourite server needs.
#[tauri::command]
fn get_server_only_mods(state: State<'_, AppState>, address: String) -> Vec<String> {
    let settings = state.settings().get();
    state.mods.server_only_mods(&address, &settings)
}

/// Servers that have mods only they need ("Remove this server's mods" in their menu).
#[tauri::command]
fn get_servers_with_only_mods(state: State<'_, AppState>) -> Vec<String> {
    let settings = state.settings().get();
    state.mods.servers_with_only_mods(&settings)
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
async fn get_mod_previews(state: State<'_, AppState>, workshop_ids: Vec<String>) -> Result<std::collections::HashMap<String, String>, ()> {
    Ok(workshop_api::previews(&state.http, &workshop_ids).await)
}

/// DayZ closed: the mods it ran with get the quick file check, so a mod that broke (an update
/// cut short, files removed while playing) is offered for repair before the next join fails.
async fn check_mods_after_game(app: tauri::AppHandle) {
    let state = app.state::<AppState>();
    let ids = std::mem::take(&mut *state.session_mods.lock().unwrap_or_else(|e| e.into_inner()));
    if ids.is_empty() {
        return;
    }
    let scan = state.scan(true).await;
    let damaged: Vec<DamagedMod> = state
        .mods
        .check(&ids, &scan)
        .into_iter()
        .filter(|c| !c.ok)
        .map(|c| {
            let name = scan.mods.iter().find(|m| m.workshop_id == c.workshop_id).and_then(|m| m.name.clone()).unwrap_or_else(|| c.workshop_id.clone());
            DamagedMod { workshop_id: c.workshop_id, name, problems: c.problems }
        })
        .collect();
    log::info!("[Mods] after the game: {} of {} mods need a repair", damaged.len(), ids.len());
    if damaged.is_empty() {
        return;
    }
    *state.damaged_mods.lock().unwrap_or_else(|e| e.into_inner()) = damaged;
    let _ = app.emit("damaged-mods", ());
}

/// The player's Steam name, offered as the in-game name (null while Steam is not running).
#[tauri::command]
fn get_steam_name(state: State<'_, AppState>) -> Option<String> {
    state.mods.workshop.persona_name().map(|n| n.trim().chars().take(32).collect())
}

/// Mods found damaged after the last game, once (empty when there are none).
#[tauri::command]
fn take_damaged_mods(state: State<'_, AppState>) -> Vec<DamagedMod> {
    std::mem::take(&mut *state.damaged_mods.lock().unwrap_or_else(|e| e.into_inner()))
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

// --- Playing: join, close DayZ, profiles, servers on this PC / LAN, setup check, DZSA import ---

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JoinRequest {
    host: String,
    port: u16,
    query_port: Option<u16>,
    name: Option<String>,
    mod_ids: Vec<String>,
    password: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Launched {
    launched_mods: usize,
}

/// Clears the "DayZ is starting" flag however the join ends.
struct LaunchingGuard<'a>(&'a AtomicBool);

impl Drop for LaunchingGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

const STEAM_NOT_RUNNING_FOR_JOIN: &str = "Steam is not running. Start Steam and sign in, then press Join again. DayZ needs Steam to connect to a server.";

#[tauri::command]
async fn join_server(app: tauri::AppHandle, state: State<'_, AppState>, request: JoinRequest, game: Option<String>) -> Result<ApiResult<Launched>, ()> {
    if let Some(other @ ("rust" | "7dtd" | "scum" | "pz" | "asa")) = game.as_deref() {
        let result = match other {
            "rust" => join_rust_server(&app, &request),
            "7dtd" => join_sevendays_server(&app, &request).await,
            "pz" => join_pz_server(&app, &request).await,
            "asa" => join_asa_server(&app, &request).await,
            _ => join_scum_server(&app, &request).await,
        };
        if result.is_ok() {
            let server = SavedServer { host: request.host.clone(), port: request.port, query_port: request.query_port, name: request.name.clone(), last_joined: None };
            state.settings().remember_join(server, now_ms() as f64, other);
        }
        return Ok(result.into());
    }
    if game.as_deref().is_some_and(|g| g != "dayz") {
        return Ok(Err(UNKNOWN_GAME.to_string()).into());
    }
    let s = state.settings().get();
    let Some(dayz_dir) = s.dayz_path.clone() else {
        return Ok(Err("DayZ folder is not set. Open the settings and select it.".to_string()).into());
    };
    // A second DayZ start while the first one is still loading crashes with 0xc000009a.
    // The flag is taken before any await so two quick clicks cannot both get through.
    if state.launching.swap(true, Ordering::SeqCst) {
        return Ok(Err("DayZ is already starting. Give it a moment.".to_string()).into());
    }
    let _guard = LaunchingGuard(&state.launching);
    if process::is_dayz_running().await {
        return Ok(Err("DayZ is already running. Close it first to join another server.".to_string()).into());
    }
    // Checked again on every click: Steam may have been closed since GameHub started, and DayZ
    // started without Steam cannot connect to the server.
    if cfg!(windows) && !process::is_process_running("steam.exe").await {
        return Ok(Err(STEAM_NOT_RUNNING_FOR_JOIN.to_string()).into());
    }
    if now_ms().saturating_sub(state.launch_started_at.load(Ordering::SeqCst)) < LAUNCH_GRACE_MS {
        return Ok(Err("DayZ is already starting. Give it a moment.".to_string()).into());
    }
    let libraries = state.libraries();
    let options = launch::LaunchOptions {
        dayz_dir: &dayz_dir,
        libraries: &libraries,
        host: &request.host,
        port: request.port,
        mod_ids: &request.mod_ids,
        password: request.password.as_deref(),
        profile_name: Some(s.profile_name.as_str()),
        extra_args: &s.extra_args,
        windowed: s.windowed,
        empty_world: s.empty_world,
    };
    let plan = match launch::plan_launch(&options) {
        Ok(plan) => plan,
        Err(e) => {
            if !e.unresolved_mods.is_empty() {
                log::info!("[Launch] not installed: {}", e.unresolved_mods.join(", "));
            }
            return Ok(Err(e.error).into());
        }
    };
    log::info!(
        "[Launch] {} {} mods{}",
        plan.executable.display(),
        plan.launched_mods.len(),
        if plan.injected_mods.is_empty() { String::new() } else { format!(" (injected {})", plan.injected_mods.join(", ")) }
    );
    if let Err(e) = launch::spawn(&plan, &dayz_dir) {
        return Ok(Err(e).into());
    }
    state.launch_started_at.store(now_ms(), Ordering::SeqCst);
    state.set_playing(true);
    let server = SavedServer { host: request.host.clone(), port: request.port, query_port: request.query_port, name: request.name.clone(), last_joined: None };
    state.settings().remember_join(server, now_ms() as f64, "dayz");
    let address = format!("{}:{}", request.host, request.port);
    let playing = discord::Playing::now(request.name.clone(), share_link(address.clone(), None));
    let (enabled, show_server) = (s.discord_status, s.discord_names_server());
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(app) = APP.get() {
            app.state::<AppState>().discord.start(playing, enabled, show_server);
        }
    });
    state.mods.record_join(&address, request.name, &plan.launched_mods);
    *state.session_mods.lock().unwrap_or_else(|e| e.into_inner()) = plan.launched_mods.clone();
    Ok(Ok(Launched { launched_mods: plan.launched_mods.len() }).into())
}

#[derive(Serialize)]
struct Closed {
    closed: bool,
}

#[tauri::command]
async fn close_dayz() -> Result<ApiResult<Closed>, ()> {
    if !process::is_dayz_running().await {
        return Ok(Ok(Closed { closed: false }).into());
    }
    log::info!("[Launch] closing the running DayZ for a new join");
    process::close_dayz().await;
    Ok(if process::wait_for_dayz_exit(Duration::from_secs(15)).await {
        Ok(Closed { closed: true })
    } else {
        Err("DayZ did not close. Close it yourself, then join again.".to_string())
    }
    .into())
}

/// Cancel on the launch screen: ends the game that is still loading. The interface shows that screen
/// only for a game it started itself, never for one that was already running.
#[tauri::command]
async fn cancel_game_start(game: String) -> Result<ApiResult<Closed>, ()> {
    let Some(exe) = other_game_exe(&game) else { return close_dayz().await };
    if !process::is_process_running(exe).await {
        return Ok(Ok(Closed { closed: false }).into());
    }
    log::info!("[Launch] start cancelled, closing {exe}");
    process::close_process(exe).await;
    Ok(if process::wait_for_exit(exe, Duration::from_secs(15)).await {
        Ok(Closed { closed: true })
    } else {
        Err("The game did not close. Close it yourself.".to_string())
    }
    .into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProfilesView {
    profiles_dir: String,
    profiles: Vec<profiles::Profile>,
}

fn profiles_view(state: &AppState) -> ProfilesView {
    let Some(docs) = state.documents.as_deref() else { return ProfilesView { profiles_dir: String::new(), profiles: Vec::new() } };
    ProfilesView { profiles_dir: docs.join(profiles::MAIN_PROFILE_DIR).to_string_lossy().to_string(), profiles: profiles::list_profiles(docs) }
}

#[tauri::command]
fn list_profiles(state: State<'_, AppState>) -> ProfilesView {
    profiles_view(&state)
}

#[tauri::command]
fn clone_profile(state: State<'_, AppState>, source_name: String, new_name: String) -> ApiResult<ProfilesView> {
    let Some(docs) = state.documents.as_deref() else { return Err("The Documents folder was not found.".to_string()).into() };
    match profiles::clone_profile(docs, &source_name, new_name.trim()) {
        Ok(p) => {
            log::info!("[Profiles] copied \"{source_name}\" to \"{}\"", p.name);
            Ok(profiles_view(&state)).into()
        }
        Err(e) => Err(e).into(),
    }
}

#[tauri::command]
fn open_profiles_folder(app: tauri::AppHandle, state: State<'_, AppState>) {
    if let Some(docs) = state.documents.as_deref() {
        let dir = docs.join(profiles::MAIN_PROFILE_DIR);
        let _ = std::fs::create_dir_all(&dir);
        let _ = app.opener().open_path(dir.to_string_lossy().to_string(), None::<&str>);
    }
}

/// Folder where 7 Days to Die keeps the worlds it downloaded from servers (Settings → 7 Days to Die).
#[tauri::command]
fn open_sevendays_worlds_folder(app: tauri::AppHandle) {
    if let Some(dir) = sevendays_worlds::saves_local_dir().filter(|d| d.is_dir()) {
        let _ = app.opener().open_path(dir.to_string_lossy().to_string(), None::<&str>);
    }
}

/// Steam's own download settings, with its speed limit. Steam fetches the mods and offers apps no way to limit it.
#[tauri::command]
fn open_steam_download_settings(app: tauri::AppHandle) {
    let _ = app.opener().open_url("steam://settings/downloads", None::<&str>);
}

/// Folder with GameHub's own log files (tauri-plugin-log writes them there).
#[tauri::command]
fn open_log_folder(app: tauri::AppHandle) {
    if let Ok(dir) = app.path().app_log_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = app.opener().open_path(dir.to_string_lossy().to_string(), None::<&str>);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalServer {
    address: String,
    host: String,
    port: u16,
    query_port: u16,
    source: &'static str,
    name: String,
    map: Option<String>,
    players: Option<u8>,
    max_players: Option<u8>,
    password_protected: bool,
    version: Option<String>,
    answering: bool,
}

#[tauri::command]
async fn discover_local_servers(include_lan: bool) -> Result<Vec<LocalServer>, ()> {
    let (processes, answered) =
        tokio::join!(local_servers::find_local_server_processes(), local_servers::scan_lan(include_lan, &local_servers::LAN_QUERY_PORTS, Duration::from_millis(1500)));
    let mut out: Vec<LocalServer> = Vec::new();
    for s in answered {
        let port = s.info.game_port.unwrap_or(DEFAULT_GAME_PORT);
        let address = format!("{}:{port}", s.host);
        if out.iter().any(|o| o.address == address) {
            continue;
        }
        let empty = |v: String| (!v.is_empty()).then_some(v);
        out.push(LocalServer {
            address,
            source: if s.host == "127.0.0.1" { "pc" } else { "lan" },
            host: s.host,
            port,
            query_port: s.query_port,
            name: s.info.name,
            map: empty(s.info.map),
            players: Some(s.info.players),
            max_players: Some(s.info.max_players),
            password_protected: s.info.password_protected,
            version: empty(s.info.version),
            answering: true,
        });
    }
    // Servers on this PC whose query port is outside the scanned range, or not answering yet.
    for p in processes {
        let address = format!("127.0.0.1:{}", p.game_port);
        if out.iter().any(|o| o.address == address) {
            continue;
        }
        let info = a2s::query_info("127.0.0.1", p.query_port, Duration::from_millis(1200)).await.ok();
        out.push(LocalServer {
            address,
            host: "127.0.0.1".into(),
            port: p.game_port,
            query_port: p.query_port,
            source: "pc",
            name: info.as_ref().map(|i| i.name.clone()).or(p.name).unwrap_or_else(|| "DayZ server on this PC".into()),
            map: info.as_ref().map(|i| i.map.clone()),
            players: info.as_ref().map(|i| i.players),
            max_players: info.as_ref().map(|i| i.max_players),
            password_protected: info.as_ref().map_or(p.password_protected, |i| i.password_protected),
            version: info.as_ref().map(|i| i.version.clone()),
            answering: info.is_some(),
        });
    }
    out.sort_by(|a, b| (a.source != "pc", &a.name).cmp(&(b.source != "pc", &b.name)));
    Ok(out)
}

#[derive(Serialize)]
struct SetupStatus {
    problems: Vec<setup::SetupProblem>,
    report: String,
}

#[tauri::command]
async fn get_setup_status(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<SetupStatus, ()> {
    let s = state.settings().get();
    let steam_path = path_of(&s.steam_path);
    let steam_dir_valid = steam_path.as_deref().is_some_and(steam::is_steam_dir);
    let (steam_process_running, elevated) = tokio::join!(process::is_process_running("steam.exe"), process::is_elevated());
    let steamworks_ready = state.mods.workshop.ready();
    let build = if steam_dir_valid { steam::local_dayz_build(steam_path.as_deref()) } else { None };
    let facts = setup::SetupFacts {
        app_version: app.package_info().version.to_string(),
        steam_dir_valid,
        steam_path: s.steam_path.clone(),
        steam_process_running,
        steamworks_ready,
        steamworks_error: state.mods.workshop.last_error.lock().unwrap_or_else(|e| e.into_inner()).clone(),
        steamworks_disabled: steam_ugc::SteamWorkshop::disabled(),
        elevated,
        dayz_exe_found: s.dayz_path.as_deref().is_some_and(|d| launch::resolve_dayz_executable(d).is_some()),
        dayz_path: s.dayz_path.clone(),
        dayz_installed_in_steam: build.is_some(),
        dayz_build: build,
    };
    let problems = setup::diagnose(&facts);
    let report = setup::report(&facts, &problems, &setup::home_dir(), setup::user_name().as_deref());
    Ok(SetupStatus { problems, report })
}

#[tauri::command]
fn find_dzsa_import(state: State<'_, AppState>) -> dzsa::Preview {
    state.dzsa.preview()
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
enum DzsaFolderPick {
    Canceled,
    Invalid { dir: String },
    Ok { preview: dzsa::Preview },
}

#[tauri::command]
async fn pick_dzsa_folder(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<DzsaFolderPick, ()> {
    let Some(picked) = pick_dir(&app, "Choose the DZSA Launcher data folder (contains settings.json)").await else {
        return Ok(DzsaFolderPick::Canceled);
    };
    Ok(match state.dzsa.choose(Path::new(&picked)) {
        Some(dir) => {
            log::info!("[DZSA] using folder picked by the user: {}", dir.display());
            DzsaFolderPick::Ok { preview: state.dzsa.preview() }
        }
        None => DzsaFolderPick::Invalid { dir: picked },
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DzsaImportResult {
    favourites: usize,
    recent: usize,
    /// Found and reachable, but already in GameHub.
    favourites_known: usize,
    recent_known: usize,
    skipped: usize,
}

/// DZSA stores query endpoints (ip:queryPort); joining needs the game port. Each endpoint is
/// resolved, cheapest first: DZSA's own server cache, GameHub's server list, and a live query
/// (the server reports its game port). Servers that answer none of these are skipped.
#[tauri::command]
async fn run_dzsa_import(state: State<'_, AppState>) -> Result<DzsaImportResult, ()> {
    let data = state.dzsa.read();
    if !data.found {
        return Ok(DzsaImportResult { favourites: 0, recent: 0, favourites_known: 0, recent_known: 0, skipped: 0 });
    }
    let from_list = match state.list.lock().await.fetch().await {
        Ok(list) => list.game_ports(),
        Err(e) => {
            log::warn!("[DZSA] server list unavailable, resolving by query only: {e}");
            Default::default()
        }
    };
    let mut endpoints: Vec<dzsa::Endpoint> = Vec::new();
    for e in data.favourites.iter().cloned().chain(data.recent.iter().map(|r| r.endpoint.clone())) {
        if !endpoints.contains(&e) {
            endpoints.push(e);
        }
    }
    let mut resolved: std::collections::HashMap<String, (u16, String)> = std::collections::HashMap::new();
    let sem = Arc::new(tokio::sync::Semaphore::new(32));
    let mut jobs = tokio::task::JoinSet::new();
    for e in &endpoints {
        if let Some(hit) = data.known.get(&e.key()).or_else(|| from_list.get(&e.key())) {
            resolved.insert(e.key(), hit.clone());
            continue;
        }
        let (e, sem) = (e.clone(), sem.clone());
        jobs.spawn(async move {
            let _permit = sem.acquire_owned().await;
            // One slower retry: the background ping sweep can make single UDP answers go missing.
            for timeout in [2000, 4000] {
                if let Ok(info) = a2s::query_info(&e.ip, e.query_port, Duration::from_millis(timeout)).await {
                    return info.game_port.map(|p| (e.key(), (p, info.name)));
                }
            }
            None
        });
    }
    while let Some(r) = jobs.join_next().await {
        if let Ok(Some((k, v))) = r {
            resolved.insert(k, v);
        }
    }
    let to_saved = |e: &dzsa::Endpoint, last_joined: Option<f64>| {
        let (port, name) = resolved.get(&e.key())?;
        Some(SavedServer {
            host: e.ip.clone(),
            port: *port,
            query_port: Some(e.query_port),
            name: (!name.is_empty()).then(|| name.chars().take(256).collect()),
            last_joined: last_joined.filter(|t| *t > 0.0),
        })
    };
    let favourites: Vec<SavedServer> = data.favourites.iter().filter_map(|e| to_saved(e, None)).collect();
    let recent: Vec<SavedServer> = data.recent.iter().filter_map(|r| to_saved(&r.endpoint, Some(r.joined))).collect();
    let (fav_found, recent_found) = (favourites.len(), recent.len());
    let (fav_added, recent_added) = state.settings().import_servers(favourites, recent);
    let skipped = endpoints.iter().filter(|e| !resolved.contains_key(&e.key())).count();
    state.dzsa.mark_imported(now_ms() as f64);
    let (fav_known, recent_known) = (fav_found.saturating_sub(fav_added), recent_found.saturating_sub(recent_added));
    log::info!("[DZSA] imported {fav_added} favourites, {recent_added} recent ({fav_known} + {recent_known} already in GameHub), {skipped} offline skipped");
    Ok(DzsaImportResult { favourites: fav_added, recent: recent_added, favourites_known: fav_known, recent_known, skipped })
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

/// The updater's public key is set in tauri.conf.json once the signing key exists.
fn has_updater_key(app: &tauri::App) -> bool {
    app.config().plugins.0.get("updater").and_then(|u| u.get("pubkey")).and_then(|p| p.as_str()).is_some_and(|p| !p.trim().is_empty())
}

/// Notes of the update GameHub just installed, once ("What's new"); null otherwise.
#[tauri::command]
fn take_whats_new(state: State<'_, AppState>) -> Option<updates::WhatsNew> {
    state.app_updates.take_whats_new()
}

#[tauri::command]
fn get_update_status(state: State<'_, AppState>) -> update_status::UpdateStatus {
    state.app_updates.get()
}

#[tauri::command]
async fn check_for_updates(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<update_status::UpdateStatus, ()> {
    Ok(state.app_updates.check(&app).await)
}

/// Closes GameHub and installs the downloaded update; false when none is ready.
#[tauri::command]
fn install_update(state: State<'_, AppState>) -> bool {
    state.app_updates.install(true)
}

/// Opens GameHub's page on Nexus Mods (only the version for Nexus Mods knows one).
#[tauri::command]
fn open_nexus_page(app: tauri::AppHandle, state: State<'_, AppState>) {
    if let Some(page) = state.app_updates.get().page {
        let _ = app.opener().open_url(page, None::<&str>);
    }
}

fn documents_dir(app: &tauri::App) -> Option<PathBuf> {
    // Test hook (debug builds only): a throw-away Documents folder for automated tests.
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("GAMEHUB_DOCUMENTS_DIR").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    app.path().document_dir().ok()
}

fn data_dir(app: &tauri::App) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| Path::new(".").join("gamehub-data"))
}

/// Makes Windows open gamehub:// links with this GameHub. The installer does that too; doing it on
/// every start as well repairs links that lead to another copy. A development build leaves them to
/// the installed GameHub: started by a link, it has no dev server and shows only an error page.
/// (While it runs, a clicked link still reaches it, see the single-instance plugin.)
fn claim_links(app: &tauri::App) {
    if cfg!(debug_assertions) && installed_exe().is_some_and(|exe| exe.exists()) {
        return;
    }
    if matches!(app.deep_link().is_registered("gamehub"), Ok(true)) {
        return;
    }
    match app.deep_link().register_all() {
        Ok(()) => log::info!("[Link] gamehub:// links now open this GameHub"),
        Err(e) => log::warn!("[Link] could not register gamehub:// ({e})"),
    }
}

/// Where the installer puts GameHub (for the current user, see tauri.conf.json).
fn installed_exe() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|dir| PathBuf::from(dir).join("GameHub").join("GameHub.exe"))
}

/// First start (nothing saved yet): 1680 × 1000, but at most 90 % of the screen's free area
/// (laptops with 125–150 % scaling have only 1280–1536 usable pixels), centred.
fn first_start_window_size(app: &tauri::App) {
    let saved = app.path().app_config_dir().map(|d| d.join(tauri_plugin_window_state::DEFAULT_FILENAME).exists()).unwrap_or(false);
    let Some(win) = app.get_webview_window("main") else { return };
    if saved {
        return;
    }
    if let Ok(Some(monitor)) = win.current_monitor() {
        let scale = monitor.scale_factor();
        let area = monitor.work_area().size;
        let width = (1680.0f64).min(area.width as f64 / scale * 0.9).max(960.0);
        let height = (1000.0f64).min(area.height as f64 / scale * 0.9).max(640.0);
        let _ = win.set_size(tauri::LogicalSize::new(width, height));
    }
    let _ = win.center();
}

pub fn run() {
    let app = tauri::Builder::default()
        // First: a second start (or a clicked gamehub:// link) is handed to the running GameHub.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepSome(2))
                .timezone_strategy(tauri_plugin_log::TimezoneStrategy::UseLocal)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        // Size, position and "maximised" come back as they were last time.
        .plugin(tauri_plugin_window_state::Builder::default().build());
    // Not in the version for Nexus Mods (see Cargo.toml).
    #[cfg(feature = "self-update")]
    let app = app.plugin(tauri_plugin_updater::Builder::new().build());
    app.setup(|app| {
            first_start_window_size(app);
            migrate::from_electron(&migrate::electron_dirs(), &data_dir(app));
            let mut store = SettingsStore::open(&data_dir(app));
            let s = store.get();
            if s.steam_path.is_none() || s.dayz_path.is_none() {
                detect(&mut store);
            }
            let dir = data_dir(app);
            let documents = documents_dir(app);
            let _ = APP.set(app.handle().clone());
            app.manage(AppState {
                settings: Mutex::new(store),
                list: tokio::sync::Mutex::new(ListClient::new()),
                last_browse: Mutex::new(None),
                rust_list: tokio::sync::Mutex::new(game_list::GameListClient::new("rust", "Rust", rust_game::parse_list).from_launcherdb()),
                rust_browse: Mutex::new(None),
                sevendays_list: tokio::sync::Mutex::new(game_list::GameListClient::new("7dtd", "7 Days to Die", sevendays::parse_list).from_launcherdb()),
                sevendays_browse: Mutex::new(None),
                scum_list: tokio::sync::Mutex::new(game_list::GameListClient::new("scum", "SCUM", scum::parse_list).from_launcherdb()),
                scum_browse: Mutex::new(None),
                pz_list: tokio::sync::Mutex::new(game_list::GameListClient::new("pz", "Project Zomboid", pz::parse_list).from_launcherdb()),
                pz_browse: Mutex::new(None),
                asa_list: tokio::sync::Mutex::new(game_list::GameListClient::new("asa", "ARK", ark::parse_list).from_launcherdb()),
                asa_browse: Mutex::new(None),
                pings: PingSweeper::default(),
                reports: mod_reports::ModReports::default(),
                http: reqwest::Client::builder().user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client"),
                updates: Mutex::new(mod_updates::ModUpdateChecker::new(dir.join("mod-update-stamps.json"))),
                scan_cache: Mutex::new(None),
                playing: AtomicBool::new(false),
                launching: AtomicBool::new(false),
                launch_started_at: AtomicU64::new(0),
                mods: mods::ModManager::new(&dir),
                dzsa: dzsa::ImportFiles::new(&dir, documents.clone()),
                app_updates: updates::AppUpdates::new(
                    app.package_info().version.to_string(),
                    updates::feed_url(server_list::api_base_url().as_deref()),
                    has_updater_key(app),
                    &dir,
                ),
                documents,
                open_request: Mutex::new(None),
                discord: discord::DiscordStatus::default(),
                session_mods: Mutex::new(Vec::new()),
                damaged_mods: Mutex::new(Vec::new()),
            });
            claim_links(app);
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                for request in event.urls().iter().filter_map(|url| link_address(url.as_str())) {
                    request_open(&handle, request);
                }
            });
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for request in urls.iter().filter_map(|url| link_address(url.as_str())) {
                    request_open(app.handle(), request);
                }
            }
            open_clicked_notices(app.handle());
            watch_game(app.handle().clone());
            send_mod_reports(app.handle().clone());
            wipe_alerts::start(app.handle().clone());
            updates::start(
                app.handle().clone(),
                |app| app.state::<AppState>().playing.load(Ordering::SeqCst),
                |app| {
                    let state = app.state::<AppState>();
                    state.starting() || state.mods.busy()
                },
            );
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
            installed_games,
            get_rust_map,
            get_player_history,
            open_rust_map,
            open_server_link,
            get_players_online,
            list_servers,
            get_mod_list_updates,
            start_ping_sweep,
            get_pings,
            get_ping_status,
            prioritize_pings,
            ping_visible,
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
            get_mod_previews,
            open_discord_invite,
            show_notification,
            open_ip_data_credit,
            open_dlc_store_page,
            take_open_request,
            take_damaged_mods,
            get_steam_name,
            take_whats_new,
            share_link,
            query_server,
            query_servers,
            preview_server,
            refresh_server,
            get_game_status,
            focus_game,
            list_installed_mods,
            download_mods,
            queue_mod_downloads,
            get_download_progress,
            get_download_estimate,
            get_download_queue,
            control_downloads,
            cancel_downloads,
            unsubscribe_mods,
            get_new_subscriptions,
            remember_server_downloads,
            get_server_only_mods,
            get_servers_with_only_mods,
            get_mod_overview,
            check_mods,
            open_mod_folder,
            join_server,
            check_join,
            get_friends,
            list_sevendays_worlds,
            delete_sevendays_worlds,
            close_dayz,
            cancel_game_start,
            list_profiles,
            clone_profile,
            open_profiles_folder,
            open_steam_download_settings,
            open_log_folder,
            open_sevendays_worlds_folder,
            discover_local_servers,
            get_setup_status,
            find_dzsa_import,
            pick_dzsa_folder,
            run_dzsa_import,
            get_update_status,
            check_for_updates,
            install_update,
            open_nexus_page,
        ])
        .build(tauri::generate_context!())
        .expect("error while starting GameHub")
        .run(|app, event| {
            // A downloaded update installs when GameHub closes, without restarting it.
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<AppState>() {
                    state.app_updates.install(false);
                }
            }
        });
}

#[cfg(test)]
mod link_tests {
    use super::*;

    #[test]
    fn reads_share_links() {
        let open = |url: &str| link_address(url).map(|r| format!("{} {}", r.game, r.address));
        assert_eq!(open("gamehub://connect/1.2.3.4:2402/").as_deref(), Some("dayz 1.2.3.4:2402"));
        assert_eq!(open("gamehub://connect/1.2.3.4").as_deref(), Some("dayz 1.2.3.4:2302"));
        assert_eq!(open("gamehub://connect/rust/1.2.3.4:28015").as_deref(), Some("rust 1.2.3.4:28015"));
        assert_eq!(open("gamehub://connect/7dtd/1.2.3.4:26900/").as_deref(), Some("7dtd 1.2.3.4:26900"));
        assert_eq!(link_address("gamehub://connect/minecraft/1.2.3.4:25565"), None);
        assert_eq!(link_address("gamehub://connect/evil.example:2302"), None);
        assert_eq!(link_address("gamehub://other/1.2.3.4:2302"), None);
        assert_eq!(link_address("https://x/1.2.3.4:2302"), None);
        // A link only opens a server; the notice about a free slot joins it.
        assert!(!link_address("gamehub://connect/1.2.3.4:2302").unwrap().join);
        assert_eq!(notice_target("rust", "1.2.3.4:28015"), Some(OpenRequest { game: "rust".into(), address: "1.2.3.4:28015".into(), join: true }));
        assert_eq!(notice_target("dayz", "1.2.3.4:2302").map(|r| r.game), Some("dayz".into()));
        assert_eq!(notice_target("minecraft", "1.2.3.4:25565"), None);
    }

    #[cfg(feature = "self-update")]
    #[test]
    fn makes_share_links() {
        assert_eq!(share_link("1.2.3.4:28015".into(), Some("rust".into())).map(|l| l.ends_with("/s/rust/1.2.3.4:28015")), Some(true));
        assert_eq!(share_link("1.2.3.4:2302".into(), None).map(|l| l.ends_with("/s/1.2.3.4:2302")), Some(true));
        assert_eq!(share_link("1.2.3.4:2302".into(), Some("other".into())), None);
    }

    #[cfg(not(feature = "self-update"))]
    #[test]
    fn no_share_links_on_nexus_mods() {
        assert_eq!(share_link("1.2.3.4:28015".into(), Some("rust".into())), None);
    }

    #[test]
    fn steam_run_args_are_encoded_and_cannot_redirect() {
        assert_eq!(steam_run_args(""), "");
        assert_eq!(steam_run_args("  -high   -maxMem=16384 "), "-high%20-maxMem=16384%20");
        assert_eq!(steam_run_args("-logfile \"C:/a b\""), "-logfile%20%22C:%2Fa%20b%22%20");
        assert_eq!(steam_run_args("+connect 1.2.3.4:5 -high +password x"), "-high%20");
        assert_eq!(steam_run_args("-SessionInvite=STM1.2.3.4:5/ +connect=1.2.3.4"), "");
        assert_eq!(steam_run_args("a//b ?x&y"), "a%2F%2Fb%20%3Fx%26y%20");
    }

    #[test]
    fn sevendays_join_urls() {
        assert_eq!(sevendays_join_url("5.83.132.91", 26900, false, None, ""), "steam://run/251570//-SessionInvite=STM5.83.132.91:26900/");
        assert_eq!(sevendays_join_url("5.83.132.91", 26900, false, Some("x"), ""), "steam://run/251570//-SessionInvite=STM5.83.132.91:26900/");
        assert_eq!(sevendays_join_url("5.83.132.91", 26900, true, None, ""), "steam://connect/5.83.132.91:26900");
        assert_eq!(sevendays_join_url("5.83.132.91", 26900, true, Some("a b/c"), ""), "steam://connect/5.83.132.91:26900/a%20b%2Fc");
        let extra = steam_run_args("-screen-fullscreen 0");
        assert_eq!(sevendays_join_url("5.83.132.91", 26900, false, None, &extra), "steam://run/251570//-screen-fullscreen%200%20-SessionInvite=STM5.83.132.91:26900/");
        assert_eq!(sevendays_join_url("5.83.132.91", 26900, true, None, &extra), "steam://connect/5.83.132.91:26900");
    }
}
