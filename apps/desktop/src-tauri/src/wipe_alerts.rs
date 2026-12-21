//! Wipe alerts for Rust favourites (Olli, 2026-12-21): while GameHub runs it reads the Rust list
//! every 15 minutes, and when a favourite's last wipe (`born` tag) is newer than the one seen
//! before, the interface shows a Windows notice ("… just wiped"). Only when the player has Rust
//! favourites and has not turned the alerts off (Settings → Rust). The first look at a server
//! only notes its wipe: no notice for wipes from before it was watched.

use crate::server_list::BrowseList;
use crate::settings::SavedServer;
use crate::AppState;
use serde::Serialize;
use std::collections::BTreeMap;
use std::time::Duration;
use tauri::{Emitter, Manager};

/// Event the interface listens to (src/bridge.ts); payload: the wiped servers.
pub const EVENT: &str = "rust-wiped";
const FIRST_CHECK: Duration = Duration::from_secs(90);
const EVERY: Duration = Duration::from_secs(15 * 60);
/// A wipe older than this is old news (GameHub was closed): noted, not told.
const FRESH_MS: f64 = 12.0 * 3_600_000.0;
/// The `born` tag moves by seconds on restarts of some servers: a wipe is a jump of more than this.
const MIN_JUMP_MS: f64 = 10.0 * 60_000.0;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Wiped {
    pub address: String,
    pub name: String,
}

/// Favourites that wiped since they were last seen, and the new "last seen" map. Favourites missing
/// from the list keep what was seen of them.
pub fn new_wipes(favorites: &[SavedServer], list: &BrowseList, seen: &BTreeMap<String, f64>, now_ms: f64) -> (Vec<Wiped>, BTreeMap<String, f64>) {
    let mut wiped = Vec::new();
    let mut next = BTreeMap::new();
    for fav in favorites {
        let key = fav.key();
        let row = list.servers.iter().find(|s| s.address == key);
        let Some(last) = row.and_then(|s| s.rust.as_ref()).and_then(|r| r.last_wipe).filter(|t| t.is_finite()) else {
            if let Some(t) = seen.get(&key) {
                next.insert(key, *t);
            }
            continue;
        };
        if let Some(before) = seen.get(&key) {
            if last > before + MIN_JUMP_MS && now_ms - last < FRESH_MS {
                let name = row.map(|s| s.name.clone()).filter(|n| !n.trim().is_empty()).or_else(|| fav.name.clone()).unwrap_or_else(|| key.clone());
                wiped.push(Wiped { address: key.clone(), name: name.chars().take(120).collect() });
            }
        }
        next.insert(key, last);
    }
    (wiped, next)
}

pub fn start(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            check(&app).await;
            tokio::time::sleep(EVERY).await;
        }
    });
}

async fn check(app: &tauri::AppHandle) {
    let state = app.state::<AppState>();
    let settings = state.settings().get();
    if !settings.rust_wipe_alerts || settings.rust_favorites.is_empty() {
        return;
    }
    let list = match state.rust_list.lock().await.fetch().await {
        Ok(list) => list,
        Err(e) => {
            log::warn!("[WipeAlerts] Rust list: {e}");
            return;
        }
    };
    let (wiped, seen) = new_wipes(&settings.rust_favorites, &list, &settings.rust_wipes_seen, crate::now_ms() as f64);
    state.settings().set_rust_wipes_seen(seen);
    if !wiped.is_empty() {
        log::info!("[WipeAlerts] {} favourite(s) wiped", wiped.len());
        let _ = app.emit(EVENT, wiped);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fav(address: &str) -> SavedServer {
        let (host, port) = address.split_once(':').unwrap();
        SavedServer { host: host.into(), port: port.parse().unwrap(), query_port: None, name: Some("Saved name".into()), last_joined: None }
    }

    fn list(rows: &[(&str, &str, Option<f64>)]) -> BrowseList {
        let json = serde_json::json!({
            "game": "rust",
            "generatedAt": 1,
            "servers": rows.iter().map(|(a, n, w)| {
                serde_json::json!({ "address": a, "queryPort": 28016, "name": n, "map": "Procedural Map", "players": 1, "maxPlayers": 100, "rust": { "lastWipe": w, "modes": [] } })
            }).collect::<Vec<_>>(),
        });
        crate::rust_game::parse_list(&json).unwrap()
    }

    #[test]
    fn tells_each_fresh_wipe_once() {
        let now = 1_800_000_000_000.0;
        let favs = [fav("1.2.3.4:28015"), fav("5.6.7.8:28015"), fav("9.9.9.9:28015")];
        let l = list(&[("1.2.3.4:28015", "Rusty", Some(now - 3_600_000.0)), ("5.6.7.8:28015", "Old", Some(now - 5.0 * 86_400_000.0))]);

        // First look: only noted.
        let (wiped, seen) = new_wipes(&favs, &l, &BTreeMap::new(), now);
        assert!(wiped.is_empty());
        assert_eq!(seen.len(), 2);

        // A newer wipe on the first server: told once, then noted.
        let mut before = seen.clone();
        before.insert("1.2.3.4:28015".into(), now - 7.0 * 86_400_000.0);
        before.insert("9.9.9.9:28015".into(), 42.0);
        let (wiped, seen) = new_wipes(&favs, &l, &before, now);
        assert_eq!(wiped, vec![Wiped { address: "1.2.3.4:28015".into(), name: "Rusty".into() }]);
        assert_eq!(seen.get("9.9.9.9:28015"), Some(&42.0), "missing from the list: kept");
        assert!(new_wipes(&favs, &l, &seen, now).0.is_empty());

        // A wipe GameHub only sees a day later is old news; a restart that nudges `born` is no wipe.
        let mut stale = seen.clone();
        stale.insert("5.6.7.8:28015".into(), now - 12.0 * 86_400_000.0);
        stale.insert("1.2.3.4:28015".into(), now - 3_600_000.0 - 60_000.0);
        assert!(new_wipes(&favs, &l, &stale, now).0.is_empty());
    }
}
