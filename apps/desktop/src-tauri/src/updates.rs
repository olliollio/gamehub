//! GameHub's own updates (port of the Electron app's updater.ts, on Tauri's updater).
//!
//! Installed builds look at `<server list address>/updates/win/latest.json` shortly after start
//! and then every hour. A newer version downloads quietly; every download is checked against
//! the minisign signature in latest.json with the public key in tauri.conf.json before it runs.
//! An update found right after start installs at once (GameHub restarts within seconds, like
//! Discord), unless DayZ runs or something is busy. One found later waits for "Restart now", or
//! installs when GameHub closes.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Update, UpdaterExt};

/// First check right after start: latest.json is tiny, and players open GameHub expecting to see
/// a new version at once (30 s was long enough for them to give up and press the button).
const FIRST_CHECK: Duration = Duration::from_secs(3);
/// Event that tells the interface the update status changed (no waiting for its next poll).
pub const STATUS_EVENT: &str = "update-status";
/// Then every hour for people who leave GameHub open (latest.json is a tiny file).
const CHECK_EVERY: Duration = Duration::from_secs(60 * 60);

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    /// disabled | idle | checking | up-to-date | downloading | ready | installing | error
    pub state: &'static str,
    pub current_version: String,
    pub version: Option<String>,
    pub percent: Option<u32>,
    pub error: Option<String>,
    pub checked_at: Option<u64>,
}

/// Release notes of the version just installed, shown once after the update ("What's new").
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct WhatsNew {
    pub version: String,
    pub notes: String,
}

/// Where installed builds look for updates; None (updates off) without an https server address.
pub fn feed_url(api_base: Option<&str>) -> Option<String> {
    let base = api_base?.trim_end_matches('/');
    base.starts_with("https://").then(|| format!("{base}/updates/win/latest.json"))
}

pub struct AppUpdates {
    status: Mutex<UpdateStatus>,
    feed: Option<tauri::Url>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// A scheduled check was skipped while DayZ ran; it runs once the game has closed.
    postponed: AtomicBool,
    /// File that carries the new version's notes across the install and restart.
    notes_file: PathBuf,
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

impl AppUpdates {
    pub fn new(current_version: String, feed: Option<String>, has_pubkey: bool, data_dir: &std::path::Path) -> Self {
        let disabled_reason = if cfg!(debug_assertions) {
            Some("Updates are off in development builds.")
        } else if feed.is_none() || !has_pubkey {
            Some("Updates are not set up in this build.")
        } else {
            None
        };
        AppUpdates {
            status: Mutex::new(UpdateStatus {
                state: if disabled_reason.is_some() { "disabled" } else { "idle" },
                current_version,
                version: None,
                percent: None,
                error: disabled_reason.map(String::from),
                checked_at: None,
            }),
            feed: if disabled_reason.is_none() { feed.and_then(|f| f.parse().ok()) } else { None },
            ready: Mutex::new(None),
            postponed: AtomicBool::new(false),
            notes_file: data_dir.join("whats-new.json"),
        }
    }

    pub fn get(&self) -> UpdateStatus {
        self.status.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn patch(&self, f: impl FnOnce(&mut UpdateStatus)) {
        f(&mut self.status.lock().unwrap_or_else(|e| e.into_inner()));
    }

    /// Checks now and downloads a newer version. Returns the status after the check.
    pub async fn check(&self, app: &AppHandle) -> UpdateStatus {
        let status = self.check_and_download(app).await;
        let _ = app.emit(STATUS_EVENT, ());
        status
    }

    async fn check_and_download(&self, app: &AppHandle) -> UpdateStatus {
        let Some(feed) = self.feed.clone() else { return self.get() };
        {
            let mut s = self.status.lock().unwrap_or_else(|e| e.into_inner());
            if matches!(s.state, "checking" | "downloading" | "ready" | "installing") {
                return s.clone();
            }
            s.state = "checking";
            s.error = None;
            log::info!("[Update] checking (this is {})", s.current_version);
        }
        let found = async {
            let updater = app.updater_builder().endpoints(vec![feed])?.timeout(Duration::from_secs(30)).build()?;
            updater.check().await
        }
        .await;
        let update = match found {
            Ok(Some(update)) => update,
            Ok(None) => {
                log::info!("[Update] up to date");
                self.patch(|s| {
                    s.state = "up-to-date";
                    s.checked_at = Some(now_ms());
                });
                return self.get();
            }
            Err(e) => return self.fail(e),
        };
        log::info!("[Update] downloading {}", update.version);
        self.patch(|s| {
            s.state = "downloading";
            s.version = Some(update.version.clone());
            s.percent = Some(0);
            s.checked_at = Some(now_ms());
        });
        let _ = app.emit(STATUS_EVENT, ());
        let mut done: u64 = 0;
        // download() also checks the signature: a damaged or forged file never gets this far.
        let bytes = update
            .download(
                |chunk, total| {
                    done += chunk as u64;
                    if let Some(total) = total.filter(|t| *t > 0) {
                        self.patch(|s| s.percent = Some((done * 100 / total).min(100) as u32));
                    }
                },
                || {},
            )
            .await;
        match bytes {
            Ok(bytes) => {
                *self.ready.lock().unwrap_or_else(|e| e.into_inner()) = Some((update, bytes));
                self.patch(|s| {
                    s.state = "ready";
                    s.percent = Some(100);
                });
                log::info!("[Update] ready to install");
                self.get()
            }
            Err(e) => self.fail(e),
        }
    }

    fn fail(&self, e: tauri_plugin_updater::Error) -> UpdateStatus {
        log::warn!("[Update] {e}");
        self.patch(|s| {
            s.state = "error";
            s.error = Some(short_error(&e.to_string()));
            s.checked_at = Some(now_ms());
        });
        self.get()
    }

    /// Closes GameHub, installs the downloaded version and starts it again.
    pub fn install(&self, restart: bool) -> bool {
        let Some((update, bytes)) = self.ready.lock().unwrap_or_else(|e| e.into_inner()).take() else { return false };
        log::info!("[Update] installing {}", update.version);
        self.patch(|s| s.state = "installing");
        let notes = update.body.as_deref().map(str::trim).unwrap_or_default();
        if !notes.is_empty() {
            let whats_new = WhatsNew { version: update.version.clone(), notes: notes.chars().take(4000).collect() };
            if let Ok(json) = serde_json::to_vec(&whats_new) {
                let _ = std::fs::write(&self.notes_file, json);
            }
        }
        match update.restart_after_install(restart).install(bytes) {
            Ok(()) => true,
            Err(e) => {
                self.fail(e);
                false
            }
        }
    }

    /// The notes of the update that was just installed, once: only when this is that version.
    pub fn take_whats_new(&self) -> Option<WhatsNew> {
        let saved = std::fs::read(&self.notes_file).ok()?;
        let _ = std::fs::remove_file(&self.notes_file);
        let whats_new: WhatsNew = serde_json::from_slice(&saved).ok()?;
        (whats_new.version == self.get().current_version).then_some(whats_new)
    }

    pub fn enabled(&self) -> bool {
        self.feed.is_some()
    }

    /// Runs a check that was skipped while the game ran.
    pub fn catch_up(&self, app: &AppHandle) {
        if self.postponed.swap(false, Ordering::SeqCst) {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                use tauri::Manager;
                app.state::<crate::AppState>().app_updates.check(&app).await;
            });
        }
    }
}

/// How long the interface shows "Updating GameHub…" before the installer takes over.
const INSTALL_NOTICE: Duration = Duration::from_millis(1500);

/// Background schedule. `hold`: scheduled checks (and with them the download) are skipped while
/// it returns true, i.e. while DayZ runs; `catch_up` runs them once the game has closed.
/// `busy`: a restart now would cut something off (a game starting, mods downloading); an update
/// found by the first check then waits like one found later.
pub fn start(app: AppHandle, hold: impl Fn(&AppHandle) -> bool + Send + 'static, busy: impl Fn(&AppHandle) -> bool + Send + 'static) {
    use tauri::Manager;
    let status = app.state::<crate::AppState>().app_updates.get();
    if !app.state::<crate::AppState>().app_updates.enabled() {
        log::info!("[Update] GameHub {}: updates off ({})", status.current_version, status.error.unwrap_or_default());
        return;
    }
    log::info!("[Update] GameHub {}: first check in {} s, then every {} min", status.current_version, FIRST_CHECK.as_secs(), CHECK_EVERY.as_secs() / 60);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        let mut first = true;
        loop {
            let state = app.state::<crate::AppState>();
            if hold(&app) {
                state.app_updates.postponed.store(true, Ordering::SeqCst);
                log::info!("[Update] check postponed: DayZ is running");
            } else {
                let status = state.app_updates.check(&app).await;
                // Found right after start: install now, before the player is into anything.
                if first && status.state == "ready" {
                    if hold(&app) || busy(&app) {
                        log::info!("[Update] {} waits: GameHub is busy", status.version.unwrap_or_default());
                    } else {
                        log::info!("[Update] installing right after start");
                        state.app_updates.patch(|s| s.state = "installing");
                        let _ = app.emit(STATUS_EVENT, ());
                        tokio::time::sleep(INSTALL_NOTICE).await;
                        state.app_updates.install(true);
                        let _ = app.emit(STATUS_EVENT, ());
                    }
                }
            }
            first = false;
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

fn short_error(msg: &str) -> String {
    let lower = msg.to_lowercase();
    if ["dns", "connect", "timed out", "timeout", "unreachable"].iter().any(|k| lower.contains(k)) {
        return "The update server could not be reached.".into();
    }
    if lower.contains("404") {
        return "No update information on the server yet.".into();
    }
    if lower.contains("signature") {
        return "The downloaded update was damaged and has been discarded.".into();
    }
    msg.lines().next().unwrap_or("").chars().take(200).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feed_needs_https() {
        assert_eq!(feed_url(Some("https://gamehub.example/")).as_deref(), Some("https://gamehub.example/updates/win/latest.json"));
        assert_eq!(feed_url(Some("http://127.0.0.1:8787")), None);
        assert_eq!(feed_url(None), None);
    }

    #[test]
    fn off_without_feed_or_in_debug_builds() {
        let u = AppUpdates::new("0.1.0".into(), None, true, &std::env::temp_dir());
        assert_eq!(u.get().state, "disabled");
        assert!(!u.enabled());
        assert!(!u.install(true));
    }

    #[test]
    fn whats_new_shows_once_and_only_for_this_version() {
        let dir = std::env::temp_dir().join(format!("gamehub-whats-new-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let u = AppUpdates::new("0.2.0".into(), None, true, &dir);
        let save = |version: &str| std::fs::write(dir.join("whats-new.json"), serde_json::to_vec(&WhatsNew { version: version.into(), notes: "Friends tab".into() }).unwrap()).unwrap();
        save("0.2.0");
        assert_eq!(u.take_whats_new().map(|w| w.notes), Some("Friends tab".to_string()));
        assert_eq!(u.take_whats_new(), None);
        // The install failed and the old version started again: no notes for a version it is not.
        save("0.3.0");
        assert_eq!(u.take_whats_new(), None);
        assert!(!dir.join("whats-new.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn friendly_errors() {
        assert_eq!(short_error("error sending request: dns error"), "The update server could not be reached.");
        assert_eq!(short_error("the signature verification failed"), "The downloaded update was damaged and has been discarded.");
    }
}
