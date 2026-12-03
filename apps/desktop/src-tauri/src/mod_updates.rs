//! Compares installed mods with the Workshop. After GameHub re-downloads a mod, Steam does not
//! always refresh `timeupdated` in its ACF right away; persisted stamps stop the same mod from
//! being reported as outdated again.

use crate::workshop_api::{fetch_details, DetailsResult};
use crate::workshop_local::InstalledMod;
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

/// Tolerance for clock skew between Steam's ACF stamps and the Workshop API.
const SKEW_TOLERANCE_S: u64 = 60;
const CACHE_TTL: Duration = Duration::from_secs(30 * 60);

#[derive(Default, Debug)]
pub struct UpdateReport {
    pub outdated: Vec<String>,
    #[allow(dead_code)]
    pub up_to_date: Vec<String>,
    pub unknown: Vec<String>,
    /// No Workshop data could be fetched at all.
    pub api_error: bool,
}

struct Entry {
    checked_at: Instant,
    remote_updated: Option<u64>,
    is_map: bool,
}

pub struct ModUpdateChecker {
    cache: HashMap<String, Entry>,
    stamps: HashMap<String, u64>,
    stamps_path: PathBuf,
}

impl ModUpdateChecker {
    pub fn new(stamps_path: PathBuf) -> Self {
        let stamps = std::fs::read(&stamps_path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        ModUpdateChecker { cache: HashMap::new(), stamps, stamps_path }
    }

    /// Ids whose cached Workshop date is missing or older than the cache time.
    pub fn stale(&self, mods: &[InstalledMod]) -> Vec<String> {
        mods.iter().filter(|m| self.cache.get(&m.workshop_id).is_none_or(|e| e.checked_at.elapsed() >= CACHE_TTL)).map(|m| m.workshop_id.clone()).collect()
    }

    /// Stores fetched Workshop dates (call with the result for `stale()`).
    pub fn store(&mut self, ids: &[String], result: &DetailsResult) {
        let now = Instant::now();
        for id in ids.iter().filter(|id| !result.failed.contains(id)) {
            self.cache.insert(id.clone(), Entry {
                    checked_at: now,
                    remote_updated: result.details.get(id).and_then(|d| d.time_updated),
                    is_map: result.details.get(id).is_some_and(|d| d.is_map),
                },);
        }
    }

    /// Tagged as a map on the Workshop (known after the last check).
    pub fn is_map(&self, id: &str) -> bool {
        self.cache.get(id).is_some_and(|e| e.is_map)
    }

    pub fn report(&self, mods: &[InstalledMod], api_error: bool) -> UpdateReport {
        let mut r = UpdateReport { api_error, ..Default::default() };
        for m in mods {
            let Some(entry) = self.cache.get(&m.workshop_id) else {
                r.unknown.push(m.workshop_id.clone());
                continue;
            };
            let Some(remote) = entry.remote_updated else {
                r.up_to_date.push(m.workshop_id.clone());
                continue;
            };
            let local = m.time_updated.max(self.stamps.get(&m.workshop_id).copied().unwrap_or(0));
            if local > 0 && remote > local + SKEW_TOLERANCE_S {
                r.outdated.push(m.workshop_id.clone());
            } else {
                r.up_to_date.push(m.workshop_id.clone());
            }
        }
        r
    }

    /// Call after GameHub has (re-)downloaded these mods.
    #[allow(dead_code)]
    pub fn mark_updated(&mut self, ids: &[String]) {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        for id in ids {
            let stamp = self.cache.get(id).and_then(|e| e.remote_updated).unwrap_or(now);
            self.stamps.insert(id.clone(), stamp);
        }
        if let Ok(bytes) = serde_json::to_vec(&self.stamps) {
            if let Err(e) = std::fs::write(&self.stamps_path, bytes) {
                log::warn!("[ModUpdate] could not persist stamps: {e}");
            }
        }
    }
}

/// Fetches what is stale, then reports. The checker lock is only held briefly, never across the request.
pub async fn check(checker: &std::sync::Mutex<ModUpdateChecker>, http: &reqwest::Client, mods: &[InstalledMod]) -> UpdateReport {
    let stale = checker.lock().unwrap_or_else(|e| e.into_inner()).stale(mods);
    let mut api_error = false;
    if !stale.is_empty() {
        let result = fetch_details(http, &stale).await;
        api_error = result.details.is_empty() && !result.failed.is_empty();
        checker.lock().unwrap_or_else(|e| e.into_inner()).store(&stale, &result);
    }
    checker.lock().unwrap_or_else(|e| e.into_inner()).report(mods, api_error)
}
