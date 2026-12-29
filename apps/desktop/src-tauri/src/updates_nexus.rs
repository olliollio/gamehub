//! Updates in the version for Nexus Mods (built without the `self-update` feature).
//!
//! Nexus Mods does not allow tools that update themselves, so this version has no updater: it never
//! downloads or installs a new GameHub, and neither the updater plugin nor its key is in the program.
//! Players get new versions from GameHub's page on Nexus Mods.
//!
//! Two things are set when the program is built:
//! - `GAMEHUB_NEXUS_PAGE_URL`: that page. Settings then has a button that opens it in the browser.
//! - `GAMEHUB_NEXUS_NOTICE=on`: also look once per start for the number of the newest version there
//!   (`<GameHub service>/updates/win/nexus.json`, `{"version":"0.1.16"}`) and say so if it is newer.
//!   Only the number is read; the notice does nothing but open the page. Off unless set.

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::update_status::UpdateStatus;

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

/// GameHub's page on Nexus Mods, if this build knows it. Only an address there counts.
fn nexus_page(baked: Option<&str>) -> Option<String> {
    let url = baked?.trim();
    url.starts_with("https://www.nexusmods.com/").then(|| url.to_string())
}

/// Where the newest version number is read; None while the notice is switched off.
pub fn feed_url(api_base: Option<&str>) -> Option<String> {
    if option_env!("GAMEHUB_NEXUS_NOTICE") != Some("on") {
        return None;
    }
    let base = api_base?.trim_end_matches('/');
    base.starts_with("https://").then(|| format!("{base}/updates/win/nexus.json"))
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
}

pub struct AppUpdates {
    status: Mutex<UpdateStatus>,
    /// Set only when the page is known too: a notice without a place to go helps nobody.
    feed: Option<String>,
}

impl AppUpdates {
    /// `_has_pubkey` and `_data_dir` are for the version that updates itself.
    pub fn new(current_version: String, feed: Option<String>, _has_pubkey: bool, _data_dir: &std::path::Path) -> Self {
        Self::with_page(current_version, feed, nexus_page(option_env!("GAMEHUB_NEXUS_PAGE_URL")))
    }

    fn with_page(current_version: String, feed: Option<String>, page: Option<String>) -> Self {
        AppUpdates {
            feed: feed.filter(|_| page.is_some()),
            status: Mutex::new(UpdateStatus { state: "manual", current_version, version: None, percent: None, error: None, checked_at: None, page }),
        }
    }

    pub fn get(&self) -> UpdateStatus {
        self.status.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn patch(&self, f: impl FnOnce(&mut UpdateStatus)) {
        f(&mut self.status.lock().unwrap_or_else(|e| e.into_inner()));
    }

    /// Reads the newest version number (nothing else). Without the notice it does nothing.
    pub async fn check(&self, app: &AppHandle) -> UpdateStatus {
        use tauri::Manager;
        let Some(feed) = &self.feed else { return self.get() };
        let http = app.state::<crate::AppState>().http.clone();
        let found = async { http.get(feed).timeout(Duration::from_secs(15)).send().await?.error_for_status()?.json::<Newest>().await }.await;
        self.found(found.map(|n| n.version).map_err(|e| e.to_string()));
        let _ = app.emit(STATUS_EVENT, ());
        self.get()
    }

    fn found(&self, newest: Result<String, String>) {
        match newest {
            Ok(v) if is_newer(&v, &self.get().current_version) => {
                log::info!("[Update] {v} is on Nexus Mods");
                self.patch(|s| {
                    s.state = "available";
                    s.version = Some(v);
                });
            }
            Ok(_) => log::info!("[Update] no newer version on Nexus Mods"),
            // Not worth a message: the player can always look at the page.
            Err(e) => log::warn!("[Update] {e}"),
        }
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

/// One look per start when the notice is on. `hold` (DayZ runs) skips it.
pub fn start(app: AppHandle, hold: impl Fn(&AppHandle) -> bool + Send + 'static, _busy: impl Fn(&AppHandle) -> bool + Send + 'static) {
    use tauri::Manager;
    let updates = &app.state::<crate::AppState>().app_updates;
    log::info!("[Update] GameHub {} for Nexus Mods: does not update itself (notice {})", updates.get().current_version, if updates.feed.is_some() { "on" } else { "off" });
    if updates.feed.is_none() {
        return;
    }
    let app = app.clone();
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

    #[test]
    fn only_a_nexus_mods_address_is_a_page() {
        assert_eq!(nexus_page(Some(PAGE)).as_deref(), Some(PAGE));
        assert_eq!(nexus_page(Some("https://www.gamehubdb.io")), None);
        assert_eq!(nexus_page(Some("https://www.nexusmods.com.evil.example/")), None);
        assert_eq!(nexus_page(Some("")), None);
        assert_eq!(nexus_page(None), None);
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
        let u = AppUpdates::with_page("0.1.15".into(), Some("https://x/updates/win/nexus.json".into()), Some(PAGE.into()));
        assert_eq!((u.get().state, u.get().page.as_deref()), ("manual", Some(PAGE)));
        u.found(Err("timed out".into()));
        u.found(Ok("0.1.15".into()));
        assert_eq!(u.get().state, "manual");
        u.found(Ok("0.1.16".into()));
        assert_eq!((u.get().state, u.get().version.as_deref()), ("available", Some("0.1.16")));
        assert!(!u.install(true));
    }

    #[test]
    fn no_notice_without_a_page() {
        assert!(AppUpdates::with_page("0.1.15".into(), Some("https://x/updates/win/nexus.json".into()), None).feed.is_none());
    }
}
