//! Mod lists this PC read from DayZ servers, shown in its own list at once and shared with the
//! GameHub service.
//!
//! The service's host cannot ask servers itself (it blocks UDP), so the app does: whenever it reads
//! a server anyway (details, refresh, join check) and, slowly in the background, for listed servers
//! whose mod list is missing or old. The service checks the reports and passes them on to everyone.
//! Sent are only public server data (address, mods, password flag); nothing about the player.

use crate::a2s::DayZQuery;
use crate::server_list::{BrowseList, BrowseServer};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// A list from the service older than this is read again in the background.
pub const STALE_MS: f64 = 12.0 * 3_600_000.0;
/// One background run reads at most this many servers ...
pub const PREFETCH_MAX: usize = 800;
/// ... starting this many queries per second, with at most `PREFETCH_IN_FLIGHT` open at once:
/// gentle enough to run beside browsing and downloads.
pub const PREFETCH_PER_SECOND: u64 = 3;
pub const PREFETCH_IN_FLIGHT: usize = 4;
/// A background run starts at most this often (each list load asks for one).
pub const PREFETCH_EVERY: Duration = Duration::from_secs(20 * 60);
/// The same server is sent again at most this often.
const RESEND_AFTER: Duration = Duration::from_secs(30 * 60);
/// Reports per request (the service takes up to 200).
pub const BATCH: usize = 100;
/// Unsent reports kept while the service is unreachable.
const OUTBOX_MAX: usize = 2000;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReportMod {
    pub workshop_id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub address: String,
    pub query_port: u16,
    pub mods: Vec<ReportMod>,
    pub incomplete: bool,
    pub password_protected: Option<bool>,
}

impl Report {
    /// None when the server withheld its rules: then its mods are unknown, not "none".
    pub fn from_query(address: &str, q: &DayZQuery) -> Option<Report> {
        if q.rules_error.is_some() {
            return None;
        }
        let rules = q.dayz.as_ref();
        Some(Report {
            address: address.to_string(),
            query_port: q.query_port,
            mods: rules.map(|d| d.mods.iter().map(|m| ReportMod { workshop_id: m.workshop_id.clone(), name: m.name.clone() }).collect()).unwrap_or_default(),
            incomplete: rules.is_some_and(|d| d.truncated),
            password_protected: Some(q.info.password_protected),
        })
    }

    fn ids(&self) -> Vec<String> {
        self.mods.iter().map(|m| m.workshop_id.clone()).collect()
    }
}

#[derive(Serialize, Clone, Copy, Default)]
pub struct PrefetchStatus {
    pub running: bool,
    pub done: usize,
    pub total: usize,
}

#[derive(Default)]
struct Inner {
    /// What this PC read in this session, by address, with the version it changed at.
    known: HashMap<String, (Report, u64)>,
    version: u64,
    outbox: Vec<Report>,
    sent_at: HashMap<String, Instant>,
    prefetch: PrefetchStatus,
    last_prefetch: Option<Instant>,
    /// The service asked to wait (rate limit) or could not be reached.
    wait_until: Option<Instant>,
}

#[derive(Clone, Default)]
pub struct ModReports {
    inner: Arc<Mutex<Inner>>,
}

impl ModReports {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A server was read: remember its list for this PC's own list and queue it for the service.
    pub fn record(&self, report: Report) {
        let mut st = self.lock();
        let changed = st.known.get(&report.address).map_or(true, |(r, _)| *r != report);
        if changed {
            st.version += 1;
            let v = st.version;
            st.known.insert(report.address.clone(), (report.clone(), v));
        }
        if st.sent_at.get(&report.address).is_some_and(|t| t.elapsed() < RESEND_AFTER) {
            return;
        }
        st.outbox.retain(|r| r.address != report.address);
        st.outbox.push(report);
        let excess = st.outbox.len().saturating_sub(OUTBOX_MAX);
        st.outbox.drain(..excess);
    }

    pub fn version(&self) -> u64 {
        self.lock().version
    }

    pub fn known_addresses(&self) -> HashSet<String> {
        self.lock().known.keys().cloned().collect()
    }

    /// Addresses whose list changed after `since`.
    pub fn changed_since(&self, since: u64) -> HashSet<String> {
        self.lock().known.iter().filter(|(_, (_, v))| *v > since).map(|(a, _)| a.clone()).collect()
    }

    /// Puts what this PC read into a list from the service (newer than the service's, or missing there).
    pub fn overlay(&self, list: &mut BrowseList, installed: &HashSet<String>) {
        let st = self.lock();
        if st.known.is_empty() {
            return;
        }
        for s in list.servers.iter_mut() {
            if let Some((report, _)) = st.known.get(&s.address) {
                apply(s, report, installed, &list.mod_sizes);
                for m in &report.mods {
                    if !m.name.is_empty() && !list.mod_names.contains_key(&m.workshop_id) {
                        list.mod_names.insert(m.workshop_id.clone(), m.name.chars().take(200).collect());
                    }
                }
            }
        }
    }

    /// Up to `max` reports to send now; nothing while the service asked to wait.
    pub fn take_batch(&self, max: usize) -> Vec<Report> {
        let mut st = self.lock();
        if st.wait_until.is_some_and(|t| Instant::now() < t) {
            return Vec::new();
        }
        let n = st.outbox.len().min(max);
        st.outbox.drain(..n).collect()
    }

    pub fn sent(&self, reports: &[Report]) {
        let mut st = self.lock();
        let now = Instant::now();
        for r in reports {
            st.sent_at.insert(r.address.clone(), now);
        }
        st.sent_at.retain(|_, t| t.elapsed() < RESEND_AFTER);
    }

    /// Sending failed: the reports go back to the front, and nothing is sent for `wait`.
    pub fn failed(&self, reports: Vec<Report>, wait: Duration) {
        let mut st = self.lock();
        st.wait_until = Some(Instant::now() + wait);
        let queued: HashSet<String> = st.outbox.iter().map(|r| r.address.clone()).collect();
        let mut back: Vec<Report> = reports.into_iter().filter(|r| !queued.contains(&r.address)).collect();
        back.append(&mut st.outbox);
        back.truncate(OUTBOX_MAX);
        st.outbox = back;
    }

    pub fn prefetch_status(&self) -> PrefetchStatus {
        self.lock().prefetch
    }

    /// Claims the next background run; false while one runs or the last one was recent.
    pub fn begin_prefetch(&self, total: usize) -> bool {
        let mut st = self.lock();
        if st.prefetch.running || st.last_prefetch.is_some_and(|t| t.elapsed() < PREFETCH_EVERY) {
            return false;
        }
        st.prefetch = PrefetchStatus { running: true, done: 0, total };
        st.last_prefetch = Some(Instant::now());
        true
    }

    pub fn set_prefetch_total(&self, total: usize) {
        self.lock().prefetch.total = total;
    }

    pub fn prefetch_step(&self) {
        self.lock().prefetch.done += 1;
    }

    pub fn end_prefetch(&self) {
        self.lock().prefetch.running = false;
    }

    /// Lets the next list load start a new run right away (e.g. a run was cut short by DayZ).
    pub fn allow_prefetch_again(&self) {
        self.lock().last_prefetch = None;
    }
}

/// One browse row with a list this PC read.
fn apply(s: &mut BrowseServer, report: &Report, installed: &HashSet<String>, sizes: &BTreeMap<String, u64>) {
    let ids = report.ids();
    let missing: Vec<&String> = ids.iter().filter(|id| !installed.contains(*id)).collect();
    s.mod_count = Some(ids.len());
    s.missing_mods = Some(missing.len());
    s.missing_bytes = missing.iter().map(|id| sizes.get(*id).copied()).sum();
    s.modded = s.modded || !ids.is_empty();
    if s.password_protected.is_none() {
        s.password_protected = report.password_protected;
    }
    s.mod_ids = Some(ids);
}

/// Servers to read in the background: no list from the service, or an old one. Only servers that
/// answered the ping (the others are mostly offline), those the player looks at first, then the
/// busiest.
pub fn prefetch_targets(list: &BrowseList, answered: &HashSet<String>, known: &HashSet<String>, priority: &[String], now_ms: f64) -> Vec<(String, String, u16)> {
    let wanted = |s: &BrowseServer| {
        answered.contains(&s.address) && !known.contains(&s.address) && (s.mod_ids.is_none() || s.mods_checked_at.map_or(true, |t| now_ms - t > STALE_MS))
    };
    let by_address: HashMap<&str, &BrowseServer> = list.servers.iter().map(|s| (s.address.as_str(), s)).collect();
    let mut out: Vec<&BrowseServer> = Vec::new();
    let mut taken: HashSet<&str> = HashSet::new();
    for a in priority {
        if let Some(s) = by_address.get(a.as_str()) {
            if wanted(s) && taken.insert(s.address.as_str()) {
                out.push(s);
            }
        }
    }
    let mut rest: Vec<&BrowseServer> = list.servers.iter().filter(|s| wanted(s) && !taken.contains(s.address.as_str())).collect();
    // Servers without any list before old ones, then by players.
    rest.sort_by(|a, b| a.mod_ids.is_some().cmp(&b.mod_ids.is_some()).then(b.players.cmp(&a.players)));
    out.extend(rest);
    out.into_iter().take(PREFETCH_MAX).map(|s| (s.address.clone(), s.host.clone(), s.query_port)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(address: &str, players: u32, mod_ids: Option<Vec<&str>>, checked: Option<f64>) -> BrowseServer {
        BrowseServer {
            address: address.into(),
            host: address.split(':').next().unwrap().into(),
            port: 2302,
            query_port: 27016,
            name: "S".into(),
            map: "chernarusplus".into(),
            players,
            max_players: 60,
            queue: None,
            perspective: None,
            game_time: None,
            version: "1.28".into(),
            modded: false,
            mod_count: mod_ids.as_ref().map(Vec::len),
            missing_mods: None,
            missing_bytes: None,
            discord: None,
            mod_ids: mod_ids.map(|v| v.into_iter().map(String::from).collect()),
            password_protected: None,
            suspect: vec![],
            dlcs: vec![],
            region: None,
            country: None,
            list_id: None,
            restart: Default::default(),
            mods_checked_at: checked,
            mods_outdated: vec![],
            rust: None,
            seven_days: None,
            scum: None,
            pz: None,
            ark: None,
        }
    }

    fn report(address: &str, ids: &[&str]) -> Report {
        Report {
            address: address.into(),
            query_port: 27016,
            mods: ids.iter().map(|id| ReportMod { workshop_id: id.to_string(), name: format!("Mod {id}") }).collect(),
            incomplete: false,
            password_protected: Some(false),
        }
    }

    #[test]
    fn picks_missing_and_old_lists_of_answering_servers() {
        let now = 100.0 * 3_600_000.0;
        let list = BrowseList {
            generated_at: 0.0,
            servers: vec![
                row("1.1.1.1:2302", 50, None, None),
                row("2.2.2.2:2302", 60, Some(vec!["1"]), Some(now - 1000.0)),
                row("3.3.3.3:2302", 10, Some(vec!["1"]), Some(now - STALE_MS - 1.0)),
                row("4.4.4.4:2302", 70, None, None),
                row("5.5.5.5:2302", 5, None, None),
                row("6.6.6.6:2302", 1, None, None),
            ],
            mod_names: Default::default(),
            mod_sizes: Default::default(),
            source: "gamehub",
        };
        let answered: HashSet<String> = ["1.1.1.1:2302", "2.2.2.2:2302", "3.3.3.3:2302", "5.5.5.5:2302", "6.6.6.6:2302"].iter().map(|s| s.to_string()).collect();
        let known: HashSet<String> = ["6.6.6.6:2302".to_string()].into();
        let got: Vec<String> = prefetch_targets(&list, &answered, &known, &["5.5.5.5:2302".into()], now).into_iter().map(|t| t.0).collect();
        // 5 is looked at, then no list by players (1), then the old list (3). 2 is fresh, 4 silent, 6 read already.
        assert_eq!(got, vec!["5.5.5.5:2302", "1.1.1.1:2302", "3.3.3.3:2302"]);
    }

    #[test]
    fn shows_own_lists_and_queues_each_server_once() {
        let reports = ModReports::default();
        reports.record(report("1.1.1.1:2302", &["10", "11"]));
        reports.record(report("1.1.1.1:2302", &["10", "11"]));
        assert_eq!(reports.version(), 1);
        let mut list = BrowseList { generated_at: 0.0, servers: vec![row("1.1.1.1:2302", 5, None, None)], mod_names: Default::default(), mod_sizes: [("11".to_string(), 500)].into(), source: "gamehub" };
        reports.overlay(&mut list, &["10".to_string()].into());
        let s = &list.servers[0];
        assert_eq!(s.mod_ids.as_deref(), Some(&["10".to_string(), "11".to_string()][..]));
        assert_eq!((s.mod_count, s.missing_mods, s.missing_bytes, s.modded), (Some(2), Some(1), Some(500), true));
        assert_eq!(list.mod_names.get("11").map(String::as_str), Some("Mod 11"));

        let batch = reports.take_batch(BATCH);
        assert_eq!(batch.len(), 1);
        reports.sent(&batch);
        // Read again soon after: not sent twice.
        reports.record(report("1.1.1.1:2302", &["10"]));
        assert!(reports.take_batch(BATCH).is_empty());
        assert_eq!(reports.changed_since(1), ["1.1.1.1:2302".to_string()].into());
    }

    #[test]
    fn failed_reports_wait_and_come_back() {
        let reports = ModReports::default();
        reports.record(report("1.1.1.1:2302", &["10"]));
        let batch = reports.take_batch(BATCH);
        reports.failed(batch, Duration::from_secs(60));
        assert!(reports.take_batch(BATCH).is_empty());
        reports.lock().wait_until = None;
        assert_eq!(reports.take_batch(BATCH).len(), 1);
    }

    #[test]
    fn withheld_rules_are_not_reported() {
        use crate::a2s::{DayZQuery, ServerInfo};
        let info = ServerInfo::default();
        let q = DayZQuery { query_port: 27016, info, dayz: None, rules_error: Some("timeout".into()) };
        assert!(Report::from_query("1.1.1.1:2302", &q).is_none());
        let q = DayZQuery { rules_error: None, ..q };
        assert_eq!(Report::from_query("1.1.1.1:2302", &q).map(|r| r.mods.len()), Some(0));
    }
}
