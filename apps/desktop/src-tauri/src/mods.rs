//! DayZ mod management behind the Mods page and the download manager: the download queue,
//! usage statistics, unsubscribing and file checks (apps/desktop/src/main/mod-manager.ts).

use crate::download_speed::{run_speed_test, DownloadSpeedMemory};
use crate::mod_downloads::{self, Action, DownloadQueue, DownloadState, Snapshot, Timing};
use crate::mod_health;
use crate::mod_updates::{self, ModUpdateChecker};
use crate::mod_usage::ModUsageStore;
use crate::settings::Settings;
use crate::steam_ugc::{state as ugc_state, SteamWorkshop};
use crate::workshop_api::fetch_details;
use crate::workshop_local::{content_dir, download_dir, is_workshop_id, InstalledModScan};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

const MAX_USED_ON: usize = 10;

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub struct ModManager {
    pub workshop: SteamWorkshop,
    queue: Mutex<DownloadQueue>,
    usage: Mutex<ModUsageStore>,
    speed: Mutex<DownloadSpeedMemory>,
    /// Workshop titles of mods that are not on disk (subscribed but missing, queued).
    titles: Mutex<HashMap<String, Option<String>>>,
    /// Unsubscribed through GameHub in this run; Steam deletes them when GameHub quits.
    unsubscribed: Mutex<HashSet<String>>,
    ticking: AtomicBool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueView {
    #[serde(flatten)]
    snapshot: Snapshot,
    steam_ready: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    workshop_id: String,
    state: &'static str,
    bytes_done: u64,
    bytes_total: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEstimate {
    average_bytes_per_second: Option<f64>,
    source: Option<&'static str>,
    live_bytes_per_second: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverviewEntry {
    workshop_id: String,
    name: Option<String>,
    size: u64,
    time_updated: u64,
    installed: bool,
    subscribed: Option<bool>,
    update: &'static str,
    download: Option<DownloadState>,
    download_message: Option<String>,
    last_used: Option<f64>,
    joins: u32,
    used_on: Vec<String>,
    required_by_favorites: Vec<String>,
    attention: Option<&'static str>,
    removal_pending: bool,
    /// A map (terrain) mod: big, and kept by the clean-up when asked.
    is_map: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Overview {
    mods: Vec<OverviewEntry>,
    total_size: u64,
    update_check_failed: bool,
    steam_ready: bool,
    usage_since: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModCheckResult {
    pub workshop_id: String,
    pub ok: bool,
    pub problems: Vec<String>,
}

/// What the manager needs from the rest of the app.
pub struct Ctx<'a> {
    pub scan: Arc<InstalledModScan>,
    pub http: &'a reqwest::Client,
    pub updates: &'a Mutex<ModUpdateChecker>,
}

fn unique_ids(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids.iter().filter(|i| is_workshop_id(i)) {
        if !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

fn dir_has_entries(dir: &Path) -> bool {
    std::fs::read_dir(dir).map(|mut d| d.next().is_some()).unwrap_or(false)
}

impl ModManager {
    pub fn new(data_dir: &Path) -> Self {
        ModManager {
            workshop: SteamWorkshop::new(),
            queue: Mutex::new(DownloadQueue::new(Timing::default())),
            usage: Mutex::new(ModUsageStore::open(Some(data_dir.join("mod-usage.json")), now_ms() as f64)),
            speed: Mutex::new(DownloadSpeedMemory::open(Some(data_dir.join("download-speed.json")))),
            titles: Mutex::new(HashMap::new()),
            unsubscribed: Mutex::new(HashSet::new()),
            ticking: AtomicBool::new(false),
        }
    }

    pub fn busy(&self) -> bool {
        lock(&self.queue).busy()
    }

    /// Queues mods. Returns false when Steam is not available (the caller then opens the Workshop pages).
    pub async fn enqueue(&self, ids: &[String], priority: bool, scan: &InstalledModScan, http: &reqwest::Client) -> bool {
        if self.workshop.ugc().is_none() {
            return false;
        }
        let names: HashMap<&String, &Option<String>> = scan.mods.iter().map(|m| (&m.workshop_id, &m.name)).collect();
        let titles = lock(&self.titles).clone();
        let name_of = |id: &String| names.get(id).and_then(|n| (*n).clone()).or_else(|| titles.get(id).cloned().flatten());
        {
            let mut unsub = lock(&self.unsubscribed);
            for id in ids {
                unsub.remove(id);
            }
        }
        let entries: Vec<(String, Option<String>)> = ids.iter().map(|id| (id.clone(), name_of(id))).collect();
        let unnamed: Vec<String> = entries.iter().filter(|(_, n)| n.is_none()).map(|(id, _)| id.clone()).collect();
        lock(&self.queue).enqueue(&entries, priority, now_ms());
        self.fill_titles(http, &unnamed).await;
        true
    }

    /// One step of the queue; returns the ids that finished (caller marks them updated and rescans).
    pub async fn tick(&self) -> Vec<String> {
        let client = self.workshop.ugc();
        let finished = mod_downloads::tick(&self.queue, client.as_deref(), now_ms).await;
        let downloading: Vec<(String, u64)> = lock(&self.queue).snapshot().items.iter().filter(|i| i.state == DownloadState::Downloading).map(|i| (i.workshop_id.clone(), i.bytes_done)).collect();
        lock(&self.speed).observe(&downloading, now_ms());
        for item in &finished {
            log::info!("[Downloads] {} done{}", item.workshop_id, item.message.as_ref().map(|m| format!(" ({m})")).unwrap_or_default());
        }
        finished.into_iter().map(|i| i.workshop_id).collect()
    }

    /// True when the caller should start the ticker (it was not running).
    pub fn claim_ticker(&self) -> bool {
        !self.ticking.swap(true, Ordering::SeqCst)
    }

    pub fn release_ticker(&self) {
        self.ticking.store(false, Ordering::SeqCst);
        lock(&self.speed).observe(&[], now_ms());
    }

    pub fn view(&self) -> QueueView {
        let mut snapshot = lock(&self.queue).snapshot();
        let titles = lock(&self.titles);
        for i in snapshot.items.iter_mut() {
            if i.name.is_none() {
                i.name = titles.get(&i.workshop_id).cloned().flatten();
            }
        }
        QueueView { snapshot, steam_ready: self.workshop.ready() }
    }

    pub fn control(&self, action: &str, workshop_id: Option<&str>) -> QueueView {
        if let Some(a) = Action::parse(action) {
            lock(&self.queue).act(a, workshop_id, now_ms());
        }
        self.view()
    }

    /// Cancels a join's downloads: waiting ones are dropped, running ones skipped.
    pub fn cancel(&self, ids: &[String]) -> QueueView {
        {
            let mut q = lock(&self.queue);
            for id in ids {
                match q.get(id).map(|i| i.state) {
                    Some(DownloadState::Queued) => q.act(Action::Remove, Some(id), now_ms()),
                    Some(DownloadState::Downloading) => q.act(Action::Skip, Some(id), now_ms()),
                    _ => {}
                }
            }
        }
        self.view()
    }

    /// Of a cancelled join's mods, the ones GameHub subscribed for it: what "Undo" may unsubscribe.
    pub fn subscribed_by_gamehub(&self, ids: &[String]) -> Vec<String> {
        lock(&self.queue).subscribed_by_gamehub(ids)
    }

    /// Unsubscribed through GameHub and not subscribed again. Their files stay on disk until GameHub
    /// quits, but a server that needs them should count them as missing.
    pub fn pending_removal(&self) -> HashSet<String> {
        let unsub = lock(&self.unsubscribed);
        if unsub.is_empty() {
            return HashSet::new();
        }
        let client = self.workshop.ugc();
        unsub
            .iter()
            .filter(|id| match (client.as_ref(), id.parse::<u64>()) {
                (Some(c), Ok(num)) => c.state(num) & ugc_state::SUBSCRIBED == 0,
                _ => true,
            })
            .cloned()
            .collect()
    }

    /// Progress in the shape the server panel's join flow polls.
    pub fn progress(&self, ids: &[String], libraries: &[PathBuf]) -> Vec<DownloadProgress> {
        let q = lock(&self.queue);
        let client = self.workshop.ugc();
        ids.iter()
            .filter(|id| is_workshop_id(id))
            .map(|id| {
                if let Some(item) = q.get(id) {
                    let state = match item.state {
                        DownloadState::Done => "installed",
                        DownloadState::Downloading if item.bytes_done > 0 => "downloading",
                        DownloadState::Downloading | DownloadState::Queued => "queued",
                        _ => "unknown",
                    };
                    return DownloadProgress { workshop_id: id.clone(), state, bytes_done: item.bytes_done, bytes_total: item.bytes_total };
                }
                // Not in the queue: ask Steam, else look at the folders.
                if let (Some(c), Ok(num)) = (client.as_ref(), id.parse::<u64>()) {
                    let st = c.state(num);
                    let (done, total) = c.download_info(num).unwrap_or((0, 0));
                    let state = if st & (ugc_state::DOWNLOADING | ugc_state::DOWNLOAD_PENDING) != 0 {
                        if done > 0 { "downloading" } else { "queued" }
                    } else if st & ugc_state::INSTALLED != 0 && st & ugc_state::NEEDS_UPDATE == 0 {
                        return DownloadProgress { workshop_id: id.clone(), state: "installed", bytes_done: total, bytes_total: total };
                    } else {
                        "queued"
                    };
                    return DownloadProgress { workshop_id: id.clone(), state, bytes_done: done, bytes_total: total };
                }
                let state = if libraries.iter().any(|l| dir_has_entries(&content_dir(l).join(id))) {
                    "installed"
                } else if libraries.iter().any(|l| dir_has_entries(&download_dir(l).join(id))) {
                    "downloading"
                } else {
                    "unknown"
                };
                DownloadProgress { workshop_id: id.clone(), state, bytes_done: 0, bytes_total: 0 }
            })
            .collect()
    }

    pub fn estimate(&self) -> DownloadEstimate {
        let speed = lock(&self.speed);
        DownloadEstimate { average_bytes_per_second: speed.bytes_per_second(), source: speed.source(), live_bytes_per_second: lock(&self.queue).snapshot().speed }
    }

    /// Before the first real mod download: a quick line test so the time hints work right away.
    pub async fn speed_test_if_needed(&self) {
        if !lock(&self.speed).needs_speed_test(now_ms() as f64) || self.busy() {
            return;
        }
        match run_speed_test().await {
            Some(bps) => {
                lock(&self.speed).record_speed_test(bps, now_ms() as f64);
                log::info!("[SpeedTest] {:.1} MB/s", bps / 1024.0 / 1024.0);
            }
            None => log::warn!("[SpeedTest] no result"),
        }
    }

    pub fn record_join(&self, key: &str, name: Option<String>, mod_ids: &[String]) {
        lock(&self.usage).record_join(key, name, mod_ids, now_ms() as f64);
    }

    pub fn remember_server_mods(&self, key: &str, name: Option<String>, mod_ids: &[String]) {
        lock(&self.usage).remember_server_mods(key, name, mod_ids);
    }

    /// A server's downloads are done (or cancelled): the ones GameHub subscribed itself are kept as
    /// "added for this server", so they can be removed again later.
    pub fn remember_downloads_for(&self, key: &str, mod_ids: &[String]) {
        let mine = self.subscribed_by_gamehub(mod_ids);
        lock(&self.usage).remember_added(key, &mine);
    }

    /// Mods GameHub subscribed for this server that no other server needs (joined or favourite):
    /// what "Remove this server's mods" offers. Mods the player had before are never in it.
    pub fn server_only_mods(&self, key: &str, settings: &Settings) -> Vec<String> {
        let favorites: Vec<String> = settings.favorites.iter().map(|f| f.key()).collect();
        let usage = lock(&self.usage);
        let elsewhere = usage.needed_elsewhere(key, &favorites);
        usage.added_for(key).into_iter().filter(|id| !elsewhere.contains(id)).collect()
    }

    /// Servers with mods only they need (see `server_only_mods`): the server menu offers to remove them.
    pub fn servers_with_only_mods(&self, settings: &Settings) -> Vec<String> {
        let keys = lock(&self.usage).servers_with_added();
        keys.into_iter().filter(|k| !self.server_only_mods(k, settings).is_empty()).collect()
    }

    pub async fn overview(&self, ctx: Ctx<'_>, settings: &Settings) -> Overview {
        let scan = ctx.scan;
        let report = mod_updates::check(ctx.updates, ctx.http, &scan.mods).await;
        let outdated: HashSet<&String> = report.outdated.iter().collect();
        let unknown: HashSet<&String> = report.unknown.iter().collect();
        let client = self.workshop.ugc();
        let steam_ready = client.is_some();
        let subscribed: Option<Vec<String>> = client.as_ref().map(|c| c.subscribed_items().into_iter().map(|i| i.to_string()).collect());
        let subscribed_set: Option<HashSet<&String>> = subscribed.as_ref().map(|s| s.iter().collect());
        let installed_ids = scan.ids();
        let missing: Vec<String> = subscribed.iter().flatten().filter(|id| !installed_ids.contains(*id)).cloned().collect();
        let unknown_titles: Vec<String> = {
            let titles = lock(&self.titles);
            missing.iter().filter(|id| !titles.contains_key(*id)).cloned().collect()
        };
        self.fill_titles(ctx.http, &unknown_titles).await;

        let map_tagged: HashSet<String> = {
            let checker = ctx.updates.lock().unwrap_or_else(|e| e.into_inner());
            scan.mods.iter().filter(|m| checker.is_map(&m.workshop_id)).map(|m| m.workshop_id.clone()).collect()
        };
        let usage = lock(&self.usage);
        let queue = lock(&self.queue);
        let titles = lock(&self.titles);
        let unsubscribed = lock(&self.unsubscribed);
        let favorites: Vec<(String, HashSet<String>)> = settings
            .favorites
            .iter()
            .map(|f| (f.name.clone().unwrap_or_else(|| f.key()), usage.server(&f.key()).map(|s| s.mods.iter().cloned().collect()).unwrap_or_default()))
            .collect();

        let entry = |id: &String, name: Option<String>, size: u64, time_updated: u64, installed: bool| -> OverviewEntry {
            let u = usage.usage(id);
            let q = queue.get(id);
            let is_subscribed = subscribed_set.as_ref().map(|s| s.contains(id));
            let update = if !installed {
                "unknown"
            } else if outdated.contains(id) {
                "outdated"
            } else if unknown.contains(id) {
                "unknown"
            } else {
                "up-to-date"
            };
            let removal_pending = installed && unsubscribed.contains(id) && is_subscribed != Some(true);
            let download_open = q.is_some_and(|q| q.state.open());
            let attention = if removal_pending || download_open {
                None
            } else if q.is_some_and(|q| q.state == DownloadState::Failed) {
                Some("failed")
            } else if !installed {
                Some("missing")
            } else if update == "outdated" && !q.is_some_and(|q| q.state == DownloadState::Done) {
                Some("outdated")
            } else {
                None
            };
            let is_map = map_tagged.contains(id) || name.as_deref().is_some_and(crate::workshop_api::name_looks_like_map);
            OverviewEntry {
                workshop_id: id.clone(),
                name,
                size,
                time_updated,
                installed,
                subscribed: is_subscribed,
                update: if q.is_some_and(|q| q.state == DownloadState::Done) && update == "outdated" { "up-to-date" } else { update },
                download: q.map(|q| q.state),
                download_message: q.and_then(|q| q.message.clone()),
                last_used: u.map(|u| u.last_used),
                joins: u.map(|u| u.joins).unwrap_or(0),
                used_on: usage.servers_using(id).into_iter().take(MAX_USED_ON).map(|k| usage.server(&k).and_then(|s| s.name.clone()).unwrap_or(k)).collect(),
                required_by_favorites: favorites.iter().filter(|(_, mods)| mods.contains(id)).map(|(n, _)| n.clone()).collect(),
                attention,
                removal_pending,
                is_map,
            }
        };
        let mut mods: Vec<OverviewEntry> = scan.mods.iter().map(|m| entry(&m.workshop_id, m.name.clone(), m.size, m.time_updated, true)).collect();
        mods.extend(missing.iter().map(|id| entry(id, titles.get(id).cloned().flatten(), 0, 0, false)));
        mods.sort_by_key(|m| m.name.clone().unwrap_or_else(|| m.workshop_id.clone()).to_lowercase());
        Overview { mods, total_size: scan.mods.iter().map(|m| m.size).sum(), update_check_failed: report.api_error, steam_ready, usage_since: usage.since() }
    }

    /// Unsubscribes in Steam; Steam deletes the files once GameHub closes.
    pub async fn unsubscribe(&self, ids: &[String]) -> Result<usize, String> {
        let ids = unique_ids(ids);
        if ids.is_empty() {
            return Err("No valid Workshop ids.".into());
        }
        let Some(client) = self.workshop.ugc() else { return Err("Steam is not running. Start Steam to manage subscriptions.".into()) };
        let mut done = Vec::new();
        for id in &ids {
            let Ok(num) = id.parse::<u64>() else { continue };
            match client.unsubscribe(num).await {
                Ok(()) => done.push(id.clone()),
                Err(e) => log::warn!("[Steamworks] unsubscribe {id} failed: {e}"),
            }
        }
        {
            let mut q = lock(&self.queue);
            let mut unsub = lock(&self.unsubscribed);
            for id in &done {
                q.forget(id);
                unsub.insert(id.clone());
            }
        }
        if done.is_empty() {
            return Err("Steam did not accept the request. Try again in a moment.".into());
        }
        lock(&self.usage).forget_added(&done);
        Ok(done.len())
    }

    pub fn check(&self, ids: &[String], scan: &InstalledModScan) -> Vec<ModCheckResult> {
        let client = self.workshop.ugc();
        ids.iter()
            .filter(|id| is_workshop_id(id))
            .map(|id| {
                let dir = scan.mods.iter().find(|m| &m.workshop_id == id).map(|m| m.dir.as_path());
                let mut problems: Vec<String> = mod_health::check_mod_folder(dir).iter().map(|i| i.describe().to_string()).collect();
                if let (Some(c), Ok(num)) = (client.as_ref(), id.parse::<u64>()) {
                    if c.state(num) & ugc_state::NEEDS_UPDATE != 0 {
                        problems.push("Steam reports that this mod needs an update.".into());
                    }
                }
                ModCheckResult { workshop_id: id.clone(), ok: problems.is_empty(), problems }
            })
            .collect()
    }

    async fn fill_titles(&self, http: &reqwest::Client, ids: &[String]) {
        if ids.is_empty() {
            return;
        }
        let result = fetch_details(http, ids).await;
        let mut titles = lock(&self.titles);
        for id in ids {
            if let Some(d) = result.details.get(id) {
                titles.insert(id.clone(), d.title.clone());
            }
        }
    }
}

/// Polls the queue once a second while something downloads.
pub fn ensure_ticking(app: tauri::AppHandle) {
    use tauri::Manager;
    let state = app.state::<crate::AppState>();
    if !state.mods.claim_ticker() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let state = app.state::<crate::AppState>();
        loop {
            let finished = state.mods.tick().await;
            if !finished.is_empty() {
                lock(&state.updates).mark_updated(&finished);
                state.invalidate_scan();
            }
            if !state.mods.busy() {
                state.mods.release_ticker();
                // Something queued between the check and the release: keep going.
                if state.mods.busy() && state.mods.claim_ticker() {
                    continue;
                }
                break;
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
}
