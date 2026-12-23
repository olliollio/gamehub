//! Download queue for Workshop mods. GameHub decides what Steam fetches and in which order: an
//! item is only subscribed/requested when it reaches the front, so skip, reorder and priority
//! mean something. Call `tick()` about once a second while `busy()` is true.
//!
//! Steam gets one mod at a time. Every request is a high-priority one, and Steam suspends the running
//! download for it: with two at once, the second always pushed the first aside, so the first mod of a
//! server started over after every other mod and came last (Olli, 2026-12-23).

use crate::steam_ugc::{state as ugc_state, Ugc};
use crate::workshop_local::is_workshop_id;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadState {
    Queued,
    Downloading,
    Done,
    Failed,
    Skipped,
}

impl DownloadState {
    pub fn open(self) -> bool {
        matches!(self, DownloadState::Queued | DownloadState::Downloading)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Install,
    Update,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItem {
    pub workshop_id: String,
    pub name: Option<String>,
    pub kind: Option<Kind>,
    /// Join downloads jump the queue and pause everything else.
    pub priority: bool,
    pub state: DownloadState,
    pub bytes_done: u64,
    pub bytes_total: u64,
    /// Bytes per second, smoothed.
    pub speed: f64,
    pub eta_seconds: Option<u64>,
    pub added_at: u64,
    pub started_at: Option<u64>,
    pub finished_at: Option<u64>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub items: Vec<DownloadItem>,
    pub active: usize,
    pub queued: usize,
    pub failed: usize,
    pub bytes_remaining: u64,
    pub speed: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Skip,
    Remove,
    Retry,
    RetryFailed,
    Prioritize,
    ClearFinished,
    ClearQueue,
}

impl Action {
    pub fn parse(s: &str) -> Option<Action> {
        Some(match s {
            "skip" => Action::Skip,
            "remove" => Action::Remove,
            "retry" => Action::Retry,
            "retryFailed" => Action::RetryFailed,
            "prioritize" => Action::Prioritize,
            "clearFinished" => Action::ClearFinished,
            "clearQueue" => Action::ClearQueue,
            _ => return None,
        })
    }
}

/// Timeouts. Steam reports an outdated mod as INSTALLED straight away, so an update only counts as
/// done when Steam showed activity and the install timestamp moved, or when two requests in a row
/// stayed completely quiet (a Workshop edit that changed no files).
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    pub quiet_retrigger_ms: u64,
    pub quiet_after_retrigger_ms: u64,
    pub re_request_every_ms: u64,
    pub fail_after_no_progress_ms: u64,
    pub settle_ms: u64,
}

impl Default for Timing {
    fn default() -> Self {
        Timing { quiet_retrigger_ms: 15_000, quiet_after_retrigger_ms: 15_000, re_request_every_ms: 15_000, fail_after_no_progress_ms: 10 * 60_000, settle_ms: 10_000 }
    }
}

struct Tracking {
    baseline_timestamp: u64,
    first_request_at: u64,
    last_request_at: u64,
    requests: u32,
    saw_activity: bool,
    last_progress_at: u64,
    activity_ended_at: Option<u64>,
    last_bytes: u64,
    last_bytes_at: u64,
}

pub struct DownloadQueue {
    items: Vec<DownloadItem>,
    tracking: HashMap<String, Tracking>,
    timing: Timing,
    /// Mods GameHub subscribed itself (they were not subscribed before). Only these may be
    /// unsubscribed again when the player undoes a cancelled join.
    subscribed_here: HashSet<String>,
}

/// What a tick finished, for the caller (update stamps, rescan, log).
pub type Finished = Vec<DownloadItem>;

impl DownloadQueue {
    pub fn new(timing: Timing) -> Self {
        DownloadQueue { items: Vec::new(), tracking: HashMap::new(), timing, subscribed_here: HashSet::new() }
    }

    pub fn busy(&self) -> bool {
        self.items.iter().any(|i| i.state.open())
    }

    fn new_item(workshop_id: &str, name: Option<String>, priority: bool, now: u64) -> DownloadItem {
        DownloadItem {
            workshop_id: workshop_id.to_string(),
            name,
            kind: None,
            priority,
            state: DownloadState::Queued,
            bytes_done: 0,
            bytes_total: 0,
            speed: 0.0,
            eta_seconds: None,
            added_at: now,
            started_at: None,
            finished_at: None,
            message: None,
        }
    }

    /// Adds mods. Ids already open are not added twice; a priority request moves them forward.
    pub fn enqueue(&mut self, entries: &[(String, Option<String>)], priority: bool, now: u64) {
        let mut added: Vec<DownloadItem> = Vec::new();
        for (id, name) in entries {
            if !is_workshop_id(id) {
                continue;
            }
            if let Some(pos) = self.items.iter().position(|i| &i.workshop_id == id) {
                if self.items[pos].state.open() {
                    if priority && !self.items[pos].priority {
                        self.items[pos].priority = true;
                        if self.items[pos].state == DownloadState::Queued {
                            self.move_to_front(id);
                        }
                    }
                    if let Some(pos) = self.items.iter().position(|i| &i.workshop_id == id) {
                        if name.is_some() && self.items[pos].name.is_none() {
                            self.items[pos].name = name.clone();
                        }
                    }
                    continue;
                }
                self.drop_id(id);
            }
            if added.iter().any(|a| &a.workshop_id == id) {
                continue;
            }
            added.push(Self::new_item(id, name.clone(), priority, now));
        }
        if priority {
            let at = self.front_index(&self.items);
            self.items.splice(at..at, added);
        } else {
            self.items.extend(added);
        }
    }

    pub fn act(&mut self, action: Action, workshop_id: Option<&str>, now: u64) {
        let pos = workshop_id.and_then(|id| self.items.iter().position(|i| i.workshop_id == id));
        match action {
            Action::Skip => {
                if let Some(p) = pos.filter(|p| self.items[*p].state.open()) {
                    let msg = (self.items[p].state == DownloadState::Downloading).then(|| "Skipped. Steam may still finish it in the background.".to_string());
                    self.finish(p, DownloadState::Skipped, msg, now);
                }
            }
            Action::Remove => {
                if let Some(p) = pos.filter(|p| self.items[*p].state != DownloadState::Downloading) {
                    let id = self.items[p].workshop_id.clone();
                    self.drop_id(&id);
                }
            }
            Action::Retry => {
                if let Some(p) = pos.filter(|p| matches!(self.items[*p].state, DownloadState::Failed | DownloadState::Skipped)) {
                    let id = self.items[p].workshop_id.clone();
                    self.requeue(&id, now);
                }
            }
            Action::RetryFailed => {
                let failed: Vec<String> = self.items.iter().filter(|i| i.state == DownloadState::Failed).map(|i| i.workshop_id.clone()).collect();
                for id in failed {
                    self.requeue(&id, now);
                }
            }
            Action::Prioritize => {
                if let Some(p) = pos.filter(|p| self.items[*p].state == DownloadState::Queued) {
                    let id = self.items[p].workshop_id.clone();
                    self.move_to_front(&id);
                }
            }
            Action::ClearFinished => self.items.retain(|i| !matches!(i.state, DownloadState::Done | DownloadState::Skipped)),
            Action::ClearQueue => self.items.retain(|i| i.state != DownloadState::Queued),
        }
    }

    /// Removes an id entirely (e.g. after unsubscribing).
    pub fn forget(&mut self, workshop_id: &str) {
        self.drop_id(workshop_id);
        self.subscribed_here.remove(workshop_id);
    }

    /// GameHub is about to subscribe this mod (it was not subscribed): remembered for an undo.
    pub fn note_subscribing(&mut self, workshop_id: &str) {
        self.subscribed_here.insert(workshop_id.to_string());
    }

    /// Steam refused the subscription: nothing to undo.
    pub fn note_subscribe_failed(&mut self, workshop_id: &str) {
        self.subscribed_here.remove(workshop_id);
    }

    /// Of these ids, the ones GameHub subscribed itself (mods the player had before are left out).
    pub fn subscribed_by_gamehub(&self, ids: &[String]) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for id in ids {
            if self.subscribed_here.contains(id) && !out.contains(id) {
                out.push(id.clone());
            }
        }
        out
    }

    pub fn get(&self, workshop_id: &str) -> Option<&DownloadItem> {
        self.items.iter().find(|i| i.workshop_id == workshop_id)
    }

    pub fn snapshot(&self) -> Snapshot {
        let open = self.items.iter().filter(|i| i.state.open());
        let active = self.items.iter().filter(|i| i.state == DownloadState::Downloading);
        Snapshot {
            items: self.items.clone(),
            active: active.clone().count(),
            queued: self.items.iter().filter(|i| i.state == DownloadState::Queued).count(),
            failed: self.items.iter().filter(|i| i.state == DownloadState::Failed).count(),
            bytes_remaining: open.map(|i| i.bytes_total.saturating_sub(i.bytes_done)).sum(),
            speed: active.map(|i| i.speed).sum(),
        }
    }

    /// Items that must be subscribed before they can start (the caller awaits Steam, then calls `started`).
    /// Returns (id, needs_subscribe).
    pub fn plan_starts(&mut self, client: &dyn Ugc, now: u64) -> Vec<(String, bool)> {
        self.preempt_for_priority();
        let any_priority_open = self.items.iter().any(|i| i.priority && i.state.open());
        let mut active = self.items.iter().any(|i| i.state == DownloadState::Downloading);
        let mut waiting: Vec<usize> = (0..self.items.len()).filter(|p| self.items[*p].state == DownloadState::Queued && (self.items[*p].priority || !any_priority_open)).collect();
        waiting.sort_by_key(|p| !self.items[*p].priority);
        let mut starts = Vec::new();
        for p in waiting {
            if active {
                break;
            }
            let item = &mut self.items[p];
            item.state = DownloadState::Downloading;
            item.started_at.get_or_insert(now);
            let id = item.workshop_id.clone();
            let Ok(num) = id.parse::<u64>() else {
                self.finish(p, DownloadState::Failed, Some("Not a valid Workshop id.".into()), now);
                continue;
            };
            active = true;
            let mut needs_subscribe = false;
            if let Some(t) = self.tracking.get_mut(&id) {
                // Goes on after a pause: the time it waited is not time without progress.
                t.last_progress_at = now;
                t.last_bytes_at = now;
            } else {
                let st = client.state(num);
                let baseline = client.install_info(num).map(|i| i.timestamp).unwrap_or(0);
                self.items[p].kind = Some(if st & ugc_state::INSTALLED != 0 { Kind::Update } else { Kind::Install });
                self.tracking.insert(
                    id.clone(),
                    Tracking {
                        baseline_timestamp: baseline,
                        first_request_at: now,
                        last_request_at: now,
                        requests: 0,
                        saw_activity: false,
                        last_progress_at: now,
                        activity_ended_at: None,
                        last_bytes: 0,
                        last_bytes_at: now,
                    },
                );
                needs_subscribe = st & ugc_state::SUBSCRIBED == 0;
            }
            starts.push((id, needs_subscribe));
        }
        starts
    }

    /// After `plan_starts` (and the subscription, where needed): asks Steam for the item, or fails it.
    pub fn started(&mut self, client: &dyn Ugc, id: &str, subscribe_error: Option<String>, now: u64) {
        let Some(p) = self.items.iter().position(|i| i.workshop_id == id && i.state == DownloadState::Downloading) else { return };
        if let Some(err) = subscribe_error {
            self.finish(p, DownloadState::Failed, Some(format!("Steam refused the subscription: {err}")), now);
            return;
        }
        self.request(client, id, now);
    }

    /// Without Steam every open item fails.
    pub fn fail_all_without_steam(&mut self, now: u64) {
        for p in 0..self.items.len() {
            if self.items[p].state.open() {
                self.finish(p, DownloadState::Failed, Some("Steam is not running. Start Steam and retry.".into()), now);
            }
        }
    }

    /// Polls Steam for every downloading item; returns what finished successfully.
    pub fn poll_all(&mut self, client: &dyn Ugc, now: u64) -> Finished {
        let mut finished = Vec::new();
        let ids: Vec<String> = self.items.iter().filter(|i| i.state == DownloadState::Downloading).map(|i| i.workshop_id.clone()).collect();
        for id in ids {
            if let Some(item) = self.poll(client, &id, now) {
                finished.push(item);
            }
        }
        finished
    }

    fn request(&mut self, client: &dyn Ugc, id: &str, now: u64) {
        if let Some(t) = self.tracking.get_mut(id) {
            t.last_request_at = now;
            t.requests += 1;
        }
        if let Ok(num) = id.parse::<u64>() {
            client.download(num, true);
        }
    }

    fn poll(&mut self, client: &dyn Ugc, id: &str, now: u64) -> Option<DownloadItem> {
        let p = self.items.iter().position(|i| i.workshop_id == id)?;
        let num: u64 = id.parse().ok()?;
        let st = client.state(num);
        let (current, total) = client.download_info(num).unwrap_or((0, 0));
        let busy = st & (ugc_state::DOWNLOADING | ugc_state::DOWNLOAD_PENDING) != 0;
        let timing = self.timing;
        let track = self.tracking.get_mut(id)?;
        let item = &mut self.items[p];

        if total > 0 {
            item.bytes_total = total;
            item.bytes_done = current;
        }
        if busy || (total > 0 && current < total) {
            track.saw_activity = true;
            track.activity_ended_at = None;
        } else if track.saw_activity && track.activity_ended_at.is_none() {
            track.activity_ended_at = Some(now);
        }

        if current != track.last_bytes {
            let dt = now.saturating_sub(track.last_bytes_at) as f64 / 1000.0;
            if dt > 0.0 && current > track.last_bytes {
                let instant = (current - track.last_bytes) as f64 / dt;
                item.speed = if item.speed > 0.0 { item.speed * 0.7 + instant * 0.3 } else { instant };
            }
            track.last_bytes = current;
            track.last_bytes_at = now;
            track.last_progress_at = now;
        } else if now.saturating_sub(track.last_bytes_at) > 5_000 {
            item.speed = 0.0;
        }
        item.eta_seconds = (item.speed > 0.0 && item.bytes_total > item.bytes_done).then(|| ((item.bytes_total - item.bytes_done) as f64 / item.speed).round() as u64);

        let installed = st & ugc_state::INSTALLED != 0;
        let needs_update = st & ugc_state::NEEDS_UPDATE != 0;
        let settled = installed && !needs_update && !busy;

        if settled {
            if item.kind == Some(Kind::Install) {
                return self.complete(p, None, now);
            }
            let timestamp = client.install_info(num).map(|i| i.timestamp).unwrap_or(0);
            if timestamp > track.baseline_timestamp {
                return self.complete(p, None, now);
            }
            if track.saw_activity && track.activity_ended_at.is_some_and(|t| now.saturating_sub(t) >= timing.settle_ms) {
                return self.complete(p, None, now);
            }
            if !track.saw_activity {
                if track.requests < 2 && now.saturating_sub(track.first_request_at) >= timing.quiet_retrigger_ms {
                    self.request(client, id, now);
                    return None;
                }
                if track.requests >= 2 && now.saturating_sub(track.last_request_at) >= timing.quiet_after_retrigger_ms {
                    return self.complete(p, Some("Steam had no new files for this mod (the author only edited its page).".into()), now);
                }
            }
            return None;
        }

        if now.saturating_sub(track.last_progress_at) >= timing.fail_after_no_progress_ms {
            self.finish(p, DownloadState::Failed, Some("Steam did not download this mod. Check the Steam downloads page, then retry.".into()), now);
            return None;
        }
        if !busy && now.saturating_sub(track.last_request_at) >= timing.re_request_every_ms {
            self.request(client, id, now);
        }
        None
    }

    fn complete(&mut self, p: usize, message: Option<String>, now: u64) -> Option<DownloadItem> {
        if self.items[p].bytes_total > 0 {
            self.items[p].bytes_done = self.items[p].bytes_total;
        }
        self.finish(p, DownloadState::Done, message, now);
        Some(self.items[p].clone())
    }

    fn finish(&mut self, p: usize, state: DownloadState, message: Option<String>, now: u64) {
        let item = &mut self.items[p];
        item.state = state;
        item.message = message;
        item.speed = 0.0;
        item.eta_seconds = None;
        item.finished_at = Some(now);
        item.priority = false;
        let id = item.workshop_id.clone();
        self.tracking.remove(&id);
    }

    fn requeue(&mut self, id: &str, now: u64) {
        let Some(p) = self.items.iter().position(|i| i.workshop_id == id) else { return };
        let name = self.items[p].name.clone();
        self.items.remove(p);
        self.tracking.remove(id);
        self.items.push(Self::new_item(id, name, false, now));
    }

    /// Where a new priority item goes: after the open priority items, before everything else.
    fn front_index(&self, items: &[DownloadItem]) -> usize {
        items.iter().position(|i| !(i.priority && i.state.open())).unwrap_or(items.len())
    }

    fn move_to_front(&mut self, id: &str) {
        let Some(p) = self.items.iter().position(|i| i.workshop_id == id) else { return };
        let item = self.items.remove(p);
        let at = if item.priority {
            self.front_index(&self.items)
        } else {
            // Ahead of the other waiting items, behind what is downloading.
            self.items.iter().position(|i| i.state == DownloadState::Queued && !i.priority).unwrap_or(self.items.len())
        };
        self.items.insert(at, item);
    }

    fn drop_id(&mut self, id: &str) {
        self.items.retain(|i| i.workshop_id != id);
        self.tracking.remove(id);
    }

    /// A join is waiting: normal downloads step back so its mods are fetched first.
    fn preempt_for_priority(&mut self) {
        if !self.items.iter().any(|i| i.state == DownloadState::Queued && i.priority) {
            return;
        }
        for item in self.items.iter_mut().filter(|i| i.state == DownloadState::Downloading && !i.priority) {
            // Tracking is kept, so the baseline of an update survives the pause.
            item.state = DownloadState::Queued;
            item.speed = 0.0;
            item.eta_seconds = None;
        }
    }
}

/// One full step against a client: poll, then start the next mod (subscribing where needed) without a gap.
pub async fn tick(queue: &std::sync::Mutex<DownloadQueue>, client: Option<&dyn Ugc>, now: impl Fn() -> u64) -> Finished {
    let lock = || queue.lock().unwrap_or_else(|e| e.into_inner());
    let Some(client) = client else {
        lock().fail_all_without_steam(now());
        return Vec::new();
    };
    let finished = lock().poll_all(client, now());
    let starts = lock().plan_starts(client, now());
    for (id, needs_subscribe) in starts {
        let err = if needs_subscribe {
            // Noted before the await: a join cancelled while Steam answers can still be undone.
            lock().note_subscribing(&id);
            let err = match id.parse::<u64>() {
                Ok(num) => client.subscribe(num).await.err(),
                Err(_) => Some("invalid id".into()),
            };
            if err.is_some() {
                lock().note_subscribe_failed(&id);
            }
            err
        } else {
            None
        };
        log::info!("[Downloads] {id} started");
        lock().started(client, &id, err, now());
    }
    finished
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::steam_ugc::{BoxFuture, InstallInfo};
    use std::sync::Mutex;

    #[derive(Clone)]
    struct FakeItem {
        state: u32,
        current: u64,
        total: u64,
        timestamp: u64,
        rate: u64,
        requested: bool,
    }

    /// Minimal Steam: a requested item downloads `rate` bytes per advance() and then installs. Like the
    /// real client it fetches one item at a time, and a new high-priority request suspends the running one.
    #[derive(Default)]
    struct FakeSteam {
        items: Mutex<HashMap<u64, FakeItem>>,
        order: Mutex<Vec<u64>>,
        subscribed: Mutex<Vec<u64>>,
        requests: Mutex<Vec<u64>>,
        suspended: Mutex<Vec<u64>>,
        clock: Mutex<u64>,
    }

    impl FakeSteam {
        fn add(&self, id: u64, f: impl FnOnce(&mut FakeItem)) {
            let mut it = FakeItem { state: 0, current: 0, total: 1000, timestamp: 100, rate: 500, requested: false };
            f(&mut it);
            self.items.lock().unwrap().insert(id, it);
            self.order.lock().unwrap().push(id);
        }
        fn now(&self) -> u64 {
            *self.clock.lock().unwrap()
        }
        /// One second of Steam work: only the first requested item downloads, like the real client.
        fn advance(&self) {
            *self.clock.lock().unwrap() += 1000;
            let order = self.order.lock().unwrap().clone();
            let mut items = self.items.lock().unwrap();
            let Some(id) = order.into_iter().find(|id| items[id].requested) else { return };
            let a = items.get_mut(&id).unwrap();
            a.state = (a.state & !ugc_state::DOWNLOAD_PENDING) | ugc_state::DOWNLOADING;
            a.current = (a.current + a.rate).min(a.total);
            if a.current >= a.total {
                a.requested = false;
                a.state = (a.state & !(ugc_state::DOWNLOADING | ugc_state::NEEDS_UPDATE)) | ugc_state::INSTALLED;
                a.timestamp += 1000;
            }
        }
        fn count_requests(&self, id: u64) -> usize {
            self.requests.lock().unwrap().iter().filter(|r| **r == id).count()
        }
    }

    impl Ugc for FakeSteam {
        fn subscribe(&self, id: u64) -> BoxFuture {
            self.subscribed.lock().unwrap().push(id);
            self.items.lock().unwrap().get_mut(&id).unwrap().state |= ugc_state::SUBSCRIBED;
            Box::pin(async { Ok(()) })
        }
        fn unsubscribe(&self, _id: u64) -> BoxFuture {
            Box::pin(async { Ok(()) })
        }
        fn download(&self, id: u64, high: bool) -> bool {
            self.requests.lock().unwrap().push(id);
            let mut items = self.items.lock().unwrap();
            if high {
                self.suspended.lock().unwrap().extend(items.iter().filter(|(other, i)| **other != id && i.requested).map(|(other, _)| *other));
                let mut order = self.order.lock().unwrap();
                order.retain(|o| *o != id);
                order.insert(0, id);
            }
            let it = items.get_mut(&id).unwrap();
            if it.rate > 0 && (it.state & ugc_state::INSTALLED == 0 || it.state & ugc_state::NEEDS_UPDATE != 0) {
                it.requested = true;
                it.state |= ugc_state::DOWNLOAD_PENDING;
            }
            true
        }
        fn state(&self, id: u64) -> u32 {
            self.items.lock().unwrap()[&id].state
        }
        fn download_info(&self, id: u64) -> Option<(u64, u64)> {
            let it = self.items.lock().unwrap()[&id].clone();
            it.requested.then_some((it.current, it.total))
        }
        fn install_info(&self, id: u64) -> Option<InstallInfo> {
            let it = self.items.lock().unwrap()[&id].clone();
            (it.state & ugc_state::INSTALLED != 0).then(|| InstallInfo { folder: "x".into(), timestamp: it.timestamp })
        }
        fn subscribed_items(&self) -> Vec<u64> {
            self.subscribed.lock().unwrap().clone()
        }
    }

    struct Setup {
        steam: FakeSteam,
        queue: Mutex<DownloadQueue>,
        finished: Mutex<Vec<String>>,
    }

    impl Setup {
        fn new(timing: Timing) -> Self {
            let steam = FakeSteam::default();
            *steam.clock.lock().unwrap() = 1_000_000;
            Setup { steam, queue: Mutex::new(DownloadQueue::new(timing)), finished: Mutex::new(Vec::new()) }
        }
        async fn tick(&self) {
            let done = tick(&self.queue, Some(&self.steam), || self.steam.now()).await;
            self.finished.lock().unwrap().extend(done.into_iter().map(|i| i.workshop_id));
        }
        async fn run(&self, seconds: u32) {
            for _ in 0..seconds {
                self.tick().await;
                self.steam.advance();
            }
            self.tick().await;
        }
        fn enqueue(&self, ids: &[&str], priority: bool) {
            let entries: Vec<(String, Option<String>)> = ids.iter().map(|i| (i.to_string(), None)).collect();
            self.queue.lock().unwrap().enqueue(&entries, priority, self.steam.now());
        }
        fn item(&self, id: &str) -> Option<DownloadItem> {
            self.queue.lock().unwrap().get(id).cloned()
        }
        fn finished(&self) -> Vec<String> {
            self.finished.lock().unwrap().clone()
        }
    }

    #[tokio::test]
    async fn remembers_only_the_mods_it_subscribed_itself() {
        let s = Setup::new(Timing::default());
        s.steam.add(111, |_| {});
        // Subscribed before (e.g. on the Workshop page) but not downloaded yet: not GameHub's to undo.
        s.steam.add(222, |i| i.state = ugc_state::SUBSCRIBED);
        s.steam.add(333, |_| {});
        s.enqueue(&["111", "222", "333"], true);
        s.tick().await;
        let ids: Vec<String> = ["111", "222", "333"].iter().map(|i| i.to_string()).collect();
        // 333 still waits in GameHub's queue, so Steam never heard of it.
        assert_eq!(s.queue.lock().unwrap().subscribed_by_gamehub(&ids), vec!["111".to_string()]);
        s.queue.lock().unwrap().forget("111");
        assert!(s.queue.lock().unwrap().subscribed_by_gamehub(&ids).is_empty());
    }

    #[tokio::test]
    async fn installs_missing_mods_one_after_another() {
        let s = Setup::new(Timing::default());
        for id in [111, 222, 333] {
            s.steam.add(id, |_| {});
        }
        s.enqueue(&["111", "222", "333"], false);
        s.tick().await;
        // One handed to Steam, the others still wait in GameHub's queue.
        assert_eq!(*s.steam.subscribed.lock().unwrap(), vec![111]);
        assert_eq!(s.queue.lock().unwrap().snapshot().queued, 2);
        s.steam.advance();
        s.tick().await;
        let first = s.item("111").unwrap();
        assert_eq!(first.state, DownloadState::Downloading);
        assert_eq!((first.bytes_done, first.bytes_total), (500, 1000));
        s.run(10).await;
        assert_eq!(s.finished(), vec!["111", "222", "333"]);
        assert!(!s.queue.lock().unwrap().busy());
        assert_eq!(s.item("333").unwrap().kind, Some(Kind::Install));
        // No mod was ever pushed aside by the next one.
        assert!(s.steam.suspended.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_mod_paused_for_a_join_does_not_fail_when_it_goes_on() {
        let s = Setup::new(Timing { fail_after_no_progress_ms: 5000, ..Timing::default() });
        s.steam.add(1, |i| i.total = 2000);
        s.steam.add(9, |i| i.total = 5000);
        s.enqueue(&["1"], false);
        s.run(1).await;
        s.enqueue(&["9"], true);
        // The join's mod takes longer than a mod may go without progress; then Steam needs a moment to go on.
        s.steam.items.lock().unwrap().get_mut(&1).unwrap().rate = 0;
        s.run(13).await;
        assert_eq!(s.finished(), vec!["9"]);
        assert_eq!(s.item("1").unwrap().state, DownloadState::Downloading);
        s.steam.items.lock().unwrap().get_mut(&1).unwrap().rate = 500;
        s.run(5).await;
        assert_eq!(s.finished(), vec!["9", "1"]);
    }

    #[tokio::test]
    async fn outdated_mod_is_not_done_before_files_changed() {
        let s = Setup::new(Timing::default());
        s.steam.add(444, |i| {
            i.state = ugc_state::SUBSCRIBED | ugc_state::INSTALLED | ugc_state::NEEDS_UPDATE;
            i.rate = 250;
        });
        s.enqueue(&["444"], false);
        s.tick().await;
        assert_eq!(s.item("444").unwrap().kind, Some(Kind::Update));
        assert_eq!(s.item("444").unwrap().state, DownloadState::Downloading);
        s.run(2).await;
        assert!(s.finished().is_empty());
        s.run(4).await;
        assert_eq!(s.finished(), vec!["444"]);
    }

    #[tokio::test]
    async fn workshop_edit_without_new_files_is_done_after_two_quiet_requests() {
        let s = Setup::new(Timing { quiet_retrigger_ms: 3000, quiet_after_retrigger_ms: 3000, ..Timing::default() });
        s.steam.add(555, |i| {
            i.state = ugc_state::SUBSCRIBED | ugc_state::INSTALLED;
            i.rate = 0;
        });
        s.enqueue(&["555"], false);
        s.run(2).await;
        assert!(s.finished().is_empty());
        s.run(6).await;
        assert_eq!(s.finished(), vec!["555"]);
        assert_eq!(s.steam.count_requests(555), 2);
        assert!(s.item("555").unwrap().message.unwrap().contains("no new files"));
    }

    #[tokio::test]
    async fn join_jumps_the_queue_and_pauses_normal_downloads() {
        let s = Setup::new(Timing::default());
        s.steam.add(1, |i| i.total = 10_000);
        s.steam.add(2, |i| i.total = 10_000);
        s.steam.add(9, |_| {});
        s.enqueue(&["1", "2"], false);
        s.run(1).await;
        s.enqueue(&["9"], true);
        s.tick().await;
        assert_eq!(s.item("9").unwrap().state, DownloadState::Downloading);
        assert_eq!(s.item("1").unwrap().state, DownloadState::Queued);
        assert_eq!(s.queue.lock().unwrap().snapshot().items[0].workshop_id, "9");
    }

    #[tokio::test]
    async fn fails_when_steam_never_starts_and_retry_requeues() {
        let s = Setup::new(Timing { fail_after_no_progress_ms: 5000, re_request_every_ms: 2000, ..Timing::default() });
        s.steam.add(777, |i| i.rate = 0);
        s.enqueue(&["777"], false);
        s.run(7).await;
        assert_eq!(s.item("777").unwrap().state, DownloadState::Failed);
        assert!(s.steam.count_requests(777) > 1);
        s.queue.lock().unwrap().act(Action::Retry, Some("777"), s.steam.now());
        assert_eq!(s.item("777").unwrap().state, DownloadState::Queued);
    }

    #[tokio::test]
    async fn skip_prioritize_remove_and_clear() {
        let s = Setup::new(Timing::default());
        for id in [10, 20, 30, 40] {
            s.steam.add(id, |_| {});
        }
        s.enqueue(&["10", "20", "30", "40"], false);
        s.tick().await;
        let ids = |s: &Setup| s.queue.lock().unwrap().snapshot().items.iter().map(|i| i.workshop_id.clone()).collect::<Vec<_>>();
        let now = s.steam.now();
        s.queue.lock().unwrap().act(Action::Prioritize, Some("40"), now);
        assert_eq!(ids(&s), vec!["10", "40", "20", "30"]);
        s.queue.lock().unwrap().act(Action::Skip, Some("10"), now);
        assert_eq!(s.item("10").unwrap().state, DownloadState::Skipped);
        s.queue.lock().unwrap().act(Action::Remove, Some("30"), now);
        assert!(s.item("30").is_none());
        s.queue.lock().unwrap().act(Action::ClearFinished, None, now);
        assert!(s.item("10").is_none());
        s.queue.lock().unwrap().act(Action::ClearQueue, None, now);
        assert!(ids(&s).is_empty());
    }

    #[tokio::test]
    async fn no_duplicates_and_everything_fails_without_steam() {
        let queue = Mutex::new(DownloadQueue::new(Timing::default()));
        let e = |id: &str| (id.to_string(), None);
        queue.lock().unwrap().enqueue(&[e("1"), e("1"), e("abc")], false, 0);
        queue.lock().unwrap().enqueue(&[e("1")], false, 0);
        assert_eq!(queue.lock().unwrap().snapshot().items.len(), 1);
        tick(&queue, None, || 0).await;
        let item = queue.lock().unwrap().get("1").cloned().unwrap();
        assert_eq!(item.state, DownloadState::Failed);
        assert!(item.message.unwrap().contains("Steam is not running"));
    }
}
