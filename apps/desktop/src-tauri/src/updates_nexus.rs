//! Updates in the version for Nexus Mods (built without the `self-update` feature).
//!
//! Nexus Mods does not allow tools that update themselves, so this version has no updater: it never
//! downloads or installs a new GameHub, and neither the updater plugin nor its key is in the program.
//! Players get new versions from GameHub's page on Nexus Mods.
//!
//! Once per start it looks up which version is the newest there and says so if this one is older
//! (allowed by Nexus Mods, 30 December 2026: the player has to see and check the download). It only
//! reads `nexus/latest.json` in the public source repository, `{"version":"0.1.16","page":"https://…"}`,
//! and the notice does nothing but open that page. Without a page in the file it stays quiet.
//!
//! Nexus Mods also allows no way to the version that updates itself, not even over another page: this
//! version has no share links, because their page offers that download (share_link in lib.rs).

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::update_status::UpdateStatus;

const NEWEST_URL: &str = "https://raw.githubusercontent.com/olliollio/gamehub/main/apps/desktop/nexus/latest.json";
/// Event that tells the interface the update status changed (no waiting for its next poll).
pub const STATUS_EVENT: &str = "update-status";
/// After the start-up rush (server list, pings).
const FIRST_CHECK: Duration = Duration::from_secs(5);

/// Release notes after an update; the Nexus Mods version has none to show (see `take_whats_new`).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WhatsNew {
    pub version: String,
    pub notes: String,
}

/// GameHub's page on Nexus Mods as the file names it. Only an address there counts.
fn nexus_page(url: &str) -> Option<String> {
    let url = url.trim();
    url.starts_with("https://www.nexusmods.com/").then(|| url.to_string())
}

/// This version has no update address (the other one does).
pub fn feed_url(_api_base: Option<&str>) -> Option<String> {
    None
}

/// `1.2.3` as numbers; None for anything else, so odd answers never count as a new version.
fn numbers(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.trim().split('.').map(|p| p.parse::<u32>().ok());
    let v = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(v)
}

fn is_newer(found: &str, current: &str) -> bool {
    matches!((numbers(found), numbers(current)), (Some(f), Some(c)) if f > c)
}

#[derive(serde::Deserialize)]
struct Newest {
    version: String,
    page: String,
}

pub struct AppUpdates {
    status: Mutex<UpdateStatus>,
}

impl AppUpdates {
    /// The other arguments are for the version that updates itself.
    pub fn new(current_version: String, _feed: Option<String>, _has_pubkey: bool, _data_dir: &std::path::Path) -> Self {
        AppUpdates { status: Mutex::new(UpdateStatus { state: "manual", current_version, version: None, percent: None, error: None, checked_at: None, page: None }) }
    }

    pub fn get(&self) -> UpdateStatus {
        self.status.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn patch(&self, f: impl FnOnce(&mut UpdateStatus)) {
        f(&mut self.status.lock().unwrap_or_else(|e| e.into_inner()));
    }

    /// Reads which version is the newest on Nexus Mods (nothing else).
    pub async fn check(&self, app: &AppHandle) -> UpdateStatus {
        use tauri::Manager;
        let http = app.state::<crate::AppState>().http.clone();
        let newest = async { http.get(NEWEST_URL).timeout(Duration::from_secs(15)).send().await?.error_for_status()?.json::<Newest>().await }.await;
        match newest {
            Ok(newest) => self.found(newest),
            // Not worth a message: the player can always look at the page.
            Err(e) => log::warn!("[Update] {e}"),
        }
        let _ = app.emit(STATUS_EVENT, ());
        self.get()
    }

    fn found(&self, newest: Newest) {
        let Some(page) = nexus_page(&newest.page) else {
            log::info!("[Update] no page on Nexus Mods yet");
            return;
        };
        let newer = is_newer(&newest.version, &self.get().current_version);
        log::info!("[Update] newest on Nexus Mods: {}{}", newest.version, if newer { " (newer)" } else { "" });
        self.patch(|s| {
            s.page = Some(page);
            if newer {
                s.state = "available";
                s.version = Some(newest.version);
            }
        });
    }

    /// Never installs anything.
    pub fn install(&self, _restart: bool) -> bool {
        false
    }

    pub fn take_whats_new(&self) -> Option<WhatsNew> {
        None
    }

    pub fn catch_up(&self, _app: &AppHandle) {}
}

/// One look per start. `hold` (DayZ runs) skips it.
pub fn start(app: AppHandle, hold: impl Fn(&AppHandle) -> bool + Send + 'static, _busy: impl Fn(&AppHandle) -> bool + Send + 'static) {
    use tauri::Manager;
    log::info!("[Update] GameHub {} for Nexus Mods: does not update itself", app.state::<crate::AppState>().app_updates.get().current_version);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        if !hold(&app) {
            app.state::<crate::AppState>().app_updates.check(&app).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAGE: &str = "https://www.nexusmods.com/site/mods/1";

    fn newest(version: &str, page: &str) -> Newest {
        Newest { version: version.into(), page: page.into() }
    }

    #[test]
    fn only_a_nexus_mods_address_is_a_page() {
        assert_eq!(nexus_page(PAGE).as_deref(), Some(PAGE));
        for other in ["", "https://www.gamehubdb.io", "https://www.nexusmods.com.evil.example/", "http://www.nexusmods.com/site/mods/1"] {
            assert_eq!(nexus_page(other), None, "{other}");
        }
    }

    #[test]
    fn compares_version_numbers() {
        assert!(is_newer("0.1.16", "0.1.15"));
        assert!(is_newer("0.2.0", "0.1.99"));
        assert!(!is_newer("0.1.15", "0.1.15"));
        assert!(!is_newer("0.1.9", "0.1.15"));
        for odd in ["", "1", "0.2", "0.2.0.1", "v0.2.0", "0.2.x"] {
            assert!(!is_newer(odd, "0.1.15"), "{odd}");
        }
    }

    #[test]
    fn says_so_but_never_installs() {
        let u = AppUpdates::new("0.1.15".into(), None, true, &std::env::temp_dir());
        u.found(newest("0.1.16", ""));
        assert_eq!((u.get().state, u.get().page), ("manual", None));
        u.found(newest("0.1.15", PAGE));
        assert_eq!((u.get().state, u.get().page.as_deref()), ("manual", Some(PAGE)));
        u.found(newest("0.1.16", PAGE));
        assert_eq!((u.get().state, u.get().version.as_deref()), ("available", Some("0.1.16")));
        assert!(!u.install(true));
    }

    #[test]
    fn the_file_in_the_repository_is_readable() {
        let file: Newest = serde_json::from_str(include_str!("../../nexus/latest.json")).unwrap();
        assert!(numbers(&file.version).is_some());
        assert!(file.page.is_empty() || nexus_page(&file.page).is_some());
    }
}
