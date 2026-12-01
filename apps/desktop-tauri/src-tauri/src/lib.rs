//! GameHub's backend for the Tauri trial: the commands behind `window.gamehub` that are
//! already ported from the Electron main process (see src/bridge.ts for the full list).

mod ping;
mod server_list;
mod settings;
mod steam;

use ping::{PingSnapshot, PingStatus, PingSweeper};
use serde::Serialize;
use server_list::{BrowseList, ListClient};
use settings::{SavedServer, Settings, SettingsPatch, SettingsStore};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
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

struct AppState {
    settings: Mutex<SettingsStore>,
    list: tokio::sync::Mutex<ListClient>,
    last_browse: Mutex<Option<BrowseList>>,
    pings: PingSweeper,
}

impl AppState {
    fn settings(&self) -> std::sync::MutexGuard<'_, SettingsStore> {
        self.settings.lock().unwrap_or_else(|e| e.into_inner())
    }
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
    let steam = path_of(&state.settings().get().steam_path);
    let installed = tauri::async_runtime::spawn_blocking(move || steam::installed_mod_ids(steam.as_deref())).await.unwrap_or_default();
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
    let Some((host, _)) = address.rsplit_once(':') else { return Ok(None) };
    let host = host.to_string();
    let pings = state.pings.clone();
    Ok(pings.ping_one(&address, &host, query_port).await)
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
        steam_api_ready: false,
        app_version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings().get()
}

#[tauri::command]
fn update_settings(state: State<'_, AppState>, patch: SettingsPatch) -> Settings {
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
            app.manage(AppState {
                settings: Mutex::new(store),
                list: tokio::sync::Mutex::new(ListClient::new()),
                last_browse: Mutex::new(None),
                pings: PingSweeper::default(),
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running GameHub");
}
