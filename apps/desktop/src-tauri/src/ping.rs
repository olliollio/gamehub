//! Ping for every server in the list, in the background.
//!
//! 1. Steam query (A2S_INFO) round trip through one UDP socket at a fixed packet rate, with a
//!    gentler retry pass. Servers the player is looking at go first, the rest by player count.
//! 2. ICMP echo per IP via Windows' ping.exe. Servers behind DDoS proxies answer A2S at a nearby
//!    edge; ICMP reaches the origin, so where it answers it replaces the A2S value.

use crate::server_list::BrowseServer;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::net::UdpSocket;

/// Re-measure at most this often; ping rarely changes within minutes.
const FRESH: Duration = Duration::from_secs(10 * 60);
/// Measured on a home connection: 250 pkt/s lost a third of the answers, 120 pkt/s kept ~87 %.
const FIRST_PASS_RATE: u32 = 120;
const RETRY_RATE: u32 = 60;
/// ICMP: 12 echoes in flight stayed within ~5 ms of a single ping.
const ICMP_CONCURRENCY: usize = 12;
const ICMP_TIMEOUT_MS: u64 = 800;
/// For a single ping: how long to wait for ICMP after the A2S answer before showing A2S.
const ICMP_GRACE: Duration = Duration::from_millis(250);

#[derive(Serialize, Clone, Copy)]
pub struct PingStatus {
    pub running: bool,
    pub measured: usize,
    pub total: usize,
}

#[derive(Serialize)]
pub struct PingSnapshot {
    #[serde(flatten)]
    pub status: PingStatus,
    pub pings: HashMap<String, Option<u32>>,
    pub version: u64,
    pub full: bool,
}

#[derive(Default)]
struct State {
    pings: HashMap<String, Option<u32>>,
    changed_at: HashMap<String, u64>,
    version: u64,
    running: bool,
    finished_at: Option<Instant>,
    total: usize,
    done: usize,
    priority: Vec<String>,
    /// While DayZ runs: no sweeps, a running one stops after the packets already out.
    paused: bool,
    /// Servers of another list (e.g. Rust while the DayZ sweep runs): measured once the running sweep ends.
    queued: Vec<Target>,
    /// Servers to measure by ICMP alone (games whose servers do not answer A2S, e.g. SCUM), once the running sweep ends.
    icmp_queued: Vec<Target>,
}

/// Every server of a running sweep, by address and by query address; grows when a list is added.
struct Known {
    list: Vec<Target>,
    by_address: HashMap<String, Target>,
    by_query: HashMap<SocketAddr, String>,
}

impl Known {
    fn new(targets: &[Target]) -> Self {
        let mut k = Known { list: Vec::new(), by_address: HashMap::new(), by_query: HashMap::new() };
        for t in targets {
            k.add(t);
        }
        k
    }

    /// False when the server is already part of the sweep.
    fn add(&mut self, t: &Target) -> bool {
        if self.by_address.contains_key(&t.address) || self.by_query.contains_key(&t.query) {
            return false;
        }
        self.by_address.insert(t.address.clone(), t.clone());
        self.by_query.insert(t.query, t.address.clone());
        self.list.push(t.clone());
        true
    }
}

impl State {
    fn set(&mut self, address: &str, ms: Option<u32>) {
        if self.pings.get(address) == Some(&ms) {
            return;
        }
        self.version += 1;
        self.pings.insert(address.to_string(), ms);
        self.changed_at.insert(address.to_string(), self.version);
    }

    fn status(&self) -> PingStatus {
        PingStatus { running: self.running, measured: if self.running { self.done } else { self.total }, total: self.total }
    }
}

#[derive(Clone, Default)]
pub struct PingSweeper {
    state: Arc<Mutex<State>>,
}

#[derive(Clone)]
struct Target {
    address: String,
    host: Ipv4Addr,
    query: SocketAddr,
}

/// Adds `more` to a waiting list, skipping servers already in it: a second game opened while a
/// sweep runs must not push out the servers the first one is waiting for.
fn merge(into: &mut Vec<Target>, more: Vec<Target>) {
    let known: HashSet<String> = into.iter().map(|t| t.address.clone()).collect();
    into.extend(more.into_iter().filter(|t| !known.contains(&t.address)));
}

fn target(s: &BrowseServer) -> Option<Target> {
    let host: Ipv4Addr = s.host.parse().ok()?;
    Some(Target { address: s.address.clone(), host, query: SocketAddr::new(IpAddr::V4(host), s.query_port) })
}

impl PingSweeper {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn status(&self) -> PingStatus {
        self.lock().status()
    }

    pub fn set_paused(&self, paused: bool) {
        let waiting = {
            let mut st = self.lock();
            st.paused = paused;
            if paused || st.running {
                None
            } else {
                Some((std::mem::take(&mut st.queued), std::mem::take(&mut st.icmp_queued)))
            }
        };
        // Lists opened while the game ran get their sweep now.
        if let Some((queued, icmp)) = waiting {
            if !queued.is_empty() {
                self.start_targets(queued);
                if !icmp.is_empty() {
                    merge(&mut self.lock().icmp_queued, icmp);
                }
            } else if !icmp.is_empty() {
                self.start_icmp_targets(icmp);
            }
        }
    }

    fn is_paused(&self) -> bool {
        self.lock().paused
    }

    /// Servers the player looks at right now (set by the list).
    pub fn priority(&self) -> Vec<String> {
        self.lock().priority.clone()
    }

    /// Servers that answered the last sweep.
    pub fn answered(&self) -> HashSet<String> {
        self.lock().pings.iter().filter(|(_, ms)| ms.is_some()).map(|(a, _)| a.clone()).collect()
    }

    pub fn prioritize(&self, addresses: Vec<String>) {
        self.lock().priority = addresses.into_iter().take(300).collect();
    }

    /// Every value, or with `since` only those that changed after that version.
    pub fn snapshot(&self, since: Option<u64>) -> PingSnapshot {
        let st = self.lock();
        let full = since.map_or(true, |s| s > st.version);
        let pings = if full {
            st.pings.clone()
        } else {
            let since = since.unwrap_or(0);
            st.changed_at.iter().filter(|(_, v)| **v > since).map(|(a, _)| (a.clone(), st.pings.get(a).copied().flatten())).collect()
        };
        PingSnapshot { status: st.status(), pings, version: st.version, full }
    }

    /// Starts a sweep unless one runs or the values are still fresh.
    pub fn start(&self, servers: &[BrowseServer]) {
        {
            let mut st = self.lock();
            if st.running || st.paused {
                // Measured by the running sweep right away (see `run`), ahead of its remaining servers;
                // while the game runs, once it is closed (see `set_paused`).
                let mut waiting: Vec<&BrowseServer> = servers.iter().filter(|s| !st.pings.contains_key(&s.address)).collect();
                waiting.sort_by(|a, b| b.players.cmp(&a.players));
                let waiting: Vec<Target> = waiting.into_iter().filter_map(target).collect();
                merge(&mut st.queued, waiting);
                return;
            }
            let missing = servers.iter().any(|s| !st.pings.contains_key(&s.address));
            if !missing && st.finished_at.is_some_and(|t| t.elapsed() < FRESH) {
                return;
            }
        }
        let mut sorted: Vec<&BrowseServer> = servers.iter().collect();
        sorted.sort_by(|a, b| b.players.cmp(&a.players));
        self.start_targets(sorted.into_iter().filter_map(target).collect());
    }

    /// Like `start`, but by ICMP alone, one ping per IP: for servers that do not answer A2S (SCUM).
    /// A server whose IP does not answer gets no value (null), which here does not mean offline.
    pub fn start_icmp(&self, servers: &[BrowseServer]) {
        let mut sorted: Vec<&BrowseServer> = servers.iter().collect();
        sorted.sort_by(|a, b| b.players.cmp(&a.players));
        let targets: Vec<Target> = sorted.into_iter().filter_map(target).collect();
        {
            let mut st = self.lock();
            let missing = targets.iter().any(|t| !st.pings.contains_key(&t.address));
            if st.running || st.paused {
                if missing {
                    merge(&mut st.icmp_queued, targets);
                }
                return;
            }
            if !missing && st.finished_at.is_some_and(|t| t.elapsed() < FRESH) {
                return;
            }
        }
        self.start_icmp_targets(targets);
    }

    fn start_icmp_targets(&self, targets: Vec<Target>) {
        {
            let mut st = self.lock();
            if st.running {
                merge(&mut st.icmp_queued, targets);
                return;
            }
            st.running = true;
            st.total = targets.len();
            st.done = 0;
        }
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let started = Instant::now();
            // Visible rows first, then by players; one ping per IP serves all its servers.
            let priority = me.lock().priority.clone();
            let by_address: HashMap<&str, &Target> = targets.iter().map(|t| (t.address.as_str(), t)).collect();
            let mut by_ip: HashMap<Ipv4Addr, Vec<String>> = HashMap::new();
            let mut order: Vec<Ipv4Addr> = Vec::new();
            for t in priority.iter().filter_map(|a| by_address.get(a.as_str()).copied()).chain(targets.iter()) {
                let list = by_ip.entry(t.host).or_default();
                if list.is_empty() {
                    order.push(t.host);
                }
                if !list.contains(&t.address) {
                    list.push(t.address.clone());
                }
            }
            let ips = order.len();
            let sem = Arc::new(tokio::sync::Semaphore::new(ICMP_CONCURRENCY));
            let mut jobs = tokio::task::JoinSet::new();
            for ip in order {
                let sem = sem.clone();
                let me = me.clone();
                jobs.spawn(async move {
                    let _permit = sem.acquire_owned().await.ok()?;
                    if me.is_paused() {
                        return None;
                    }
                    Some((ip, icmp_ping(ip, ICMP_TIMEOUT_MS).await))
                });
            }
            let mut answered = 0;
            while let Some(res) = jobs.join_next().await {
                if let Ok(Some((ip, ms))) = res {
                    answered += usize::from(ms.is_some());
                    let mut st = me.lock();
                    for a in by_ip.get(&ip).into_iter().flatten() {
                        st.done += 1;
                        st.set(a, ms);
                    }
                }
            }
            let (queued, icmp) = {
                let mut st = me.lock();
                st.running = false;
                st.finished_at = Some(Instant::now());
                log::info!("[Ping] ICMP sweep of {} servers ({answered}/{ips} IPs answered) took {} s", st.total, started.elapsed().as_secs());
                (std::mem::take(&mut st.queued), std::mem::take(&mut st.icmp_queued))
            };
            if !queued.is_empty() {
                me.start_targets(queued);
            } else if !icmp.is_empty() {
                me.start_icmp_targets(icmp);
            }
        });
    }

    fn start_targets(&self, targets: Vec<Target>) {
        {
            let mut st = self.lock();
            if st.running {
                return;
            }
            st.running = true;
            st.total = targets.len();
            st.done = 0;
        }
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let started = Instant::now();
            me.run(targets).await;
            let queued = {
                let mut st = me.lock();
                st.running = false;
                st.finished_at = Some(Instant::now());
                log::info!("[Ping] sweep of {} servers took {} s", st.total, started.elapsed().as_secs());
                std::mem::take(&mut st.queued)
            };
            // Added after the first pass was done: a sweep of their own.
            if !queued.is_empty() {
                me.start_targets(queued);
            }
            let icmp = std::mem::take(&mut me.lock().icmp_queued);
            if !icmp.is_empty() {
                me.start_icmp_targets(icmp);
            }
        });
    }

    async fn run(&self, targets: Vec<Target>) {
        // Servers of another list that arrive meanwhile (the player switched games) join this sweep.
        let known: Mutex<Known> = Mutex::new(Known::new(&targets));
        let mut urgent: std::collections::VecDeque<Target> = Default::default();
        let mut handed: HashSet<String> = HashSet::new();
        let mut cursor = 0;

        // Pass 1: the newly added list and visible servers first, then by player count.
        let me = self.clone();
        let next = || -> Option<SocketAddr> {
            let (priority, paused, added) = {
                let mut st = me.lock();
                let added = std::mem::take(&mut st.queued);
                (st.priority.clone(), st.paused, added)
            };
            if paused {
                return None;
            }
            if !added.is_empty() {
                let mut k = known.lock().unwrap_or_else(|e| e.into_inner());
                let fresh: Vec<Target> = added.into_iter().filter(|t| k.add(t)).collect();
                me.lock().total += fresh.len();
                urgent.extend(fresh);
            }
            {
                let k = known.lock().unwrap_or_else(|e| e.into_inner());
                for a in priority {
                    if let Some(t) = k.by_address.get(&a) {
                        if handed.insert(a) {
                            return Some(t.query);
                        }
                    }
                }
            }
            while let Some(t) = urgent.pop_front() {
                if handed.insert(t.address.clone()) {
                    return Some(t.query);
                }
            }
            while cursor < targets.len() {
                let t = &targets[cursor];
                cursor += 1;
                if handed.insert(t.address.clone()) {
                    return Some(t.query);
                }
            }
            None
        };
        let answered: Mutex<HashSet<String>> = Default::default();
        let record = |q: SocketAddr, ms: Option<u32>, final_pass: bool| {
            let Some(address) = known.lock().unwrap_or_else(|e| e.into_inner()).by_query.get(&q).cloned() else { return };
            let address = address.as_str();
            let mut st = self.lock();
            if ms.is_some() {
                answered.lock().unwrap_or_else(|e| e.into_inner()).insert(address.to_string());
                st.done += 1;
                st.set(address, ms);
            } else if final_pass {
                st.done += 1;
                // Old values stay visible until replaced.
                if !st.pings.contains_key(address) {
                    st.set(address, None);
                }
            }
        };
        // Values reach the UI as they arrive.
        a2s_sweep(next, FIRST_PASS_RATE, Duration::from_millis(2000), |q, ms| record(q, ms, false)).await;
        if self.is_paused() {
            log::info!("[Ping] sweep stopped: DayZ is running");
            return;
        }
        let all: Vec<Target> = known.lock().unwrap_or_else(|e| e.into_inner()).list.clone();

        // Pass 2: the ones that did not answer, slower.
        let retry: Vec<SocketAddr> = all.iter().filter(|t| !answered.lock().unwrap_or_else(|e| e.into_inner()).contains(&t.address)).map(|t| t.query).collect();
        let mut it = retry.into_iter();
        a2s_sweep(|| it.next(), RETRY_RATE, Duration::from_millis(2500), |q, ms| record(q, ms, true)).await;
        let answered_count = answered.lock().unwrap_or_else(|e| e.into_inner()).len();
        if self.is_paused() {
            return;
        }

        // Pass 3: ICMP per IP refines the values where the origin answers. Only for servers that
        // answered A2S: the silent ones are mostly offline, and each of them would cost a full ICMP
        // timeout (this pass took most of a ten-minute sweep, Olli 2026-12-03).
        let answered = answered.into_inner().unwrap_or_else(|e| e.into_inner());
        let by_address: HashMap<String, Target> = all.iter().map(|t| (t.address.clone(), t.clone())).collect();
        let mut by_ip: HashMap<Ipv4Addr, Vec<String>> = HashMap::new();
        let mut order: Vec<Ipv4Addr> = Vec::new();
        let priority = self.lock().priority.clone();
        for t in priority.iter().filter_map(|a| by_address.get(a)).chain(all.iter()).filter(|t| answered.contains(&t.address)) {
            let list = by_ip.entry(t.host).or_default();
            if list.is_empty() {
                order.push(t.host);
            }
            if !list.contains(&t.address) {
                list.push(t.address.clone());
            }
        }
        let ips = order.len();
        let sem = Arc::new(tokio::sync::Semaphore::new(ICMP_CONCURRENCY));
        let mut jobs = tokio::task::JoinSet::new();
        for ip in order {
            let sem = sem.clone();
            jobs.spawn(async move {
                let _permit = sem.acquire_owned().await.ok()?;
                icmp_ping(ip, ICMP_TIMEOUT_MS).await.map(|ms| (ip, ms))
            });
        }
        let mut refined = 0;
        while let Some(res) = jobs.join_next().await {
            if let Ok(Some((ip, ms))) = res {
                refined += 1;
                let mut st = self.lock();
                for a in by_ip.get(&ip).into_iter().flatten() {
                    st.set(a, Some(ms));
                }
            }
        }
        log::info!("[Ping] {}/{} answered A2S, {}/{} IPs refined by ICMP", answered_count, all.len(), refined, ips);
    }

    /// One server, as fast as possible: A2S and ICMP start together, ICMP wins when it answers.
    /// Measures these servers right away, next to any sweep that runs (Olli 2026-12-18: after a
    /// game switch the rows on screen must not wait for the other game's sweep). A2S first, then
    /// ICMP per IP for those that answered; with `icmp_only` (SCUM) ICMP alone. At most 80 servers.
    /// A silent server is left to the sweep (whose retry decides "offline"), except with ICMP
    /// alone, where no answer only means no ping.
    pub async fn ping_now(&self, servers: &[BrowseServer], icmp_only: bool) {
        if self.is_paused() {
            return;
        }
        let targets: Vec<Target> = servers.iter().filter_map(target).take(80).collect();
        if targets.is_empty() {
            return;
        }
        let a2s: HashMap<SocketAddr, Option<u32>> = if icmp_only {
            HashMap::new()
        } else {
            let mut it = targets.iter().map(|t| t.query);
            a2s_sweep(|| it.next(), FIRST_PASS_RATE, Duration::from_millis(1500), |_, _| {}).await
        };
        let a2s_ms = |t: &Target| a2s.get(&t.query).copied().flatten();
        let mut ips: Vec<Ipv4Addr> = Vec::new();
        for t in targets.iter().filter(|t| icmp_only || a2s_ms(t).is_some()) {
            if !ips.contains(&t.host) {
                ips.push(t.host);
            }
        }
        let sem = Arc::new(tokio::sync::Semaphore::new(ICMP_CONCURRENCY));
        let mut jobs = tokio::task::JoinSet::new();
        for ip in ips {
            let sem = sem.clone();
            jobs.spawn(async move {
                let _permit = sem.acquire_owned().await.ok()?;
                Some((ip, icmp_ping(ip, ICMP_TIMEOUT_MS).await))
            });
        }
        let mut icmp: HashMap<Ipv4Addr, Option<u32>> = HashMap::new();
        while let Some(res) = jobs.join_next().await {
            if let Ok(Some((ip, ms))) = res {
                icmp.insert(ip, ms);
            }
        }
        let mut st = self.lock();
        for t in &targets {
            let ms = icmp.get(&t.host).copied().flatten().or_else(|| a2s_ms(t));
            if ms.is_some() || (icmp_only && icmp.contains_key(&t.host)) {
                st.set(&t.address, ms);
            }
        }
        log::info!("[Ping] {} servers on screen measured right away", targets.len());
    }

    pub async fn ping_one(&self, address: &str, host: &str, query_port: u16) -> Option<u32> {
        let ip: Ipv4Addr = host.parse().ok()?;
        let query = SocketAddr::new(IpAddr::V4(ip), query_port);
        let icmp = icmp_ping(ip, ICMP_TIMEOUT_MS);
        let mut once = Some(query);
        let a2s = async { a2s_sweep(|| once.take(), 50, Duration::from_millis(1500), |_, _| {}).await.get(&query).copied().flatten() };
        tokio::pin!(icmp, a2s);
        let ms = tokio::select! {
            i = &mut icmp => match i {
                Some(ms) => Some(ms),
                None => a2s.await,
            },
            a = &mut a2s => match tokio::time::timeout(ICMP_GRACE, &mut icmp).await {
                Ok(Some(ms)) => Some(ms),
                _ => a,
            },
        };
        self.lock().set(address, ms);
        ms
    }
}

/// A2S_INFO request; the first answer (info or challenge) is timed.
fn info_request() -> Vec<u8> {
    let mut p = vec![0xff, 0xff, 0xff, 0xff, 0x54];
    p.extend_from_slice(b"Source Engine Query\0");
    p
}

/// Sends one request per target at `rate` packets per second through a single socket and
/// returns the round trip of every target (None = no answer within `timeout` after the last send).
async fn a2s_sweep(mut next: impl FnMut() -> Option<SocketAddr>, rate: u32, timeout: Duration, mut on_result: impl FnMut(SocketAddr, Option<u32>)) -> HashMap<SocketAddr, Option<u32>> {
    let mut results: HashMap<SocketAddr, Option<u32>> = HashMap::new();
    let Ok(socket) = UdpSocket::bind("0.0.0.0:0").await else { return results };
    let packet = info_request();
    let per_tick = (rate / 50).max(1);
    let mut sent_at: HashMap<SocketAddr, Instant> = HashMap::new();
    let mut tick = tokio::time::interval(Duration::from_millis(20));
    let mut exhausted = false;
    let mut deadline = Instant::now() + timeout;
    let mut answered = 0usize;
    let mut buf = [0u8; 1500];
    loop {
        if exhausted && (answered == sent_at.len() || Instant::now() >= deadline) {
            break;
        }
        tokio::select! {
            _ = tick.tick(), if !exhausted => {
                for _ in 0..per_tick {
                    match next() {
                        Some(addr) => {
                            if sent_at.contains_key(&addr) { continue; }
                            sent_at.insert(addr, Instant::now());
                            let _ = socket.send_to(&packet, addr).await;
                        }
                        None => {
                            exhausted = true;
                            deadline = Instant::now() + timeout;
                            break;
                        }
                    }
                }
            }
            r = socket.recv_from(&mut buf) => {
                if let Ok((n, from)) = r {
                    if n >= 5 && buf[..4] == [0xff; 4] {
                        if let Some(start) = sent_at.get(&from) {
                            if !results.contains_key(&from) {
                                let ms = (start.elapsed().as_millis() as u32).max(1);
                                results.insert(from, Some(ms));
                                answered += 1;
                                on_result(from, Some(ms));
                            }
                        }
                    }
                }
            }
            _ = tokio::time::sleep_until(deadline.into()), if exhausted => {}
        }
    }
    for addr in sent_at.into_keys() {
        if !results.contains_key(&addr) {
            results.insert(addr, None);
            on_result(addr, None);
        }
    }
    results
}

/// Round trip from Windows' own ping.exe (by full path), or None.
#[cfg(windows)]
async fn icmp_ping(ip: Ipv4Addr, timeout_ms: u64) -> Option<u32> {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    let exe = std::path::Path::new(&root).join("System32").join("PING.EXE");
    let mut cmd = tokio::process::Command::new(exe);
    cmd.args(["-4", "-n", "1", "-w", &timeout_ms.to_string(), &ip.to_string()]).creation_flags(CREATE_NO_WINDOW).kill_on_drop(true);
    let out = tokio::time::timeout(Duration::from_millis(timeout_ms + 3000), cmd.output()).await.ok()?.ok()?;
    parse_ping_output(&out.stdout)
}

#[cfg(not(windows))]
async fn icmp_ping(_ip: Ipv4Addr, _timeout_ms: u64) -> Option<u32> {
    None
}

/// ping.exe output is translated ("time=23ms", "Zeit=23ms", "время=23мс"), but a reply line always
/// ends with an ASCII `TTL=`, and the number right after `=` or `<` before it is the time.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_ping_output(out: &[u8]) -> Option<u32> {
    for line in out.split(|b| *b == b'\n') {
        let upper: Vec<u8> = line.to_ascii_uppercase();
        let Some(pos) = upper.windows(4).position(|w| w == b"TTL=") else { continue };
        let mut i = pos;
        let skip_ws = |i: &mut usize| {
            while *i > 0 && line[*i - 1].is_ascii_whitespace() {
                *i -= 1;
            }
        };
        skip_ws(&mut i);
        let mut unit = 0;
        while i > 0 && !line[i - 1].is_ascii_whitespace() && !line[i - 1].is_ascii_digit() && unit < 6 {
            i -= 1;
            unit += 1;
        }
        skip_ws(&mut i);
        let end = i;
        while i > 0 && line[i - 1].is_ascii_digit() {
            i -= 1;
        }
        if i == end {
            continue;
        }
        let digits = std::str::from_utf8(&line[i..end]).ok()?;
        skip_ws(&mut i);
        if i > 0 && (line[i - 1] == b'=' || line[i - 1] == b'<') {
            return digits.parse::<u32>().ok().map(|ms| ms.max(1));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(a: &str) -> Target {
        Target { address: a.to_string(), host: Ipv4Addr::new(1, 2, 3, 4), query: "1.2.3.4:1".parse().unwrap() }
    }

    /// A second game's list joins the waiting one instead of replacing it.
    #[test]
    fn waiting_lists_add_up() {
        let mut waiting = vec![t("a"), t("b")];
        merge(&mut waiting, vec![t("b"), t("c")]);
        assert_eq!(waiting.iter().map(|x| x.address.as_str()).collect::<Vec<_>>(), ["a", "b", "c"]);
    }

    /// Answers arrive through the callback while the sweep runs, and silent targets end as None.
    #[tokio::test]
    async fn sweep_reports_answers_as_they_arrive() {
        let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let live = server.local_addr().unwrap();
        tokio::spawn(async move {
            let mut buf = [0u8; 64];
            loop {
                let (_, from) = server.recv_from(&mut buf).await.unwrap();
                server.send_to(&[0xff, 0xff, 0xff, 0xff, 0x41, 1, 2, 3, 4], from).await.unwrap();
            }
        });
        let dead = UdpSocket::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap();
        let mut targets = vec![live, dead].into_iter();
        let mut seen: Vec<(SocketAddr, Option<u32>)> = Vec::new();
        let results = a2s_sweep(|| targets.next(), 100, Duration::from_millis(300), |a, ms| seen.push((a, ms))).await;
        assert_eq!(results.get(&live).copied().flatten().is_some(), true);
        assert_eq!(results.get(&dead).copied(), Some(None));
        assert_eq!(seen.len(), 2);
        assert_eq!(seen[0].0, live);
    }

    #[test]
    fn reads_translated_ping_lines() {
        assert_eq!(parse_ping_output(b"Antwort von 1.2.3.4: Bytes=32 Zeit=23ms TTL=52\r\n"), Some(23));
        assert_eq!(parse_ping_output(b"Reply from 1.2.3.4: bytes=32 time<1ms TTL=128\r\n"), Some(1));
        assert_eq!(parse_ping_output(b"R\xe9ponse de 1.2.3.4 : octets=32 temps=17 ms TTL=55\r\n"), Some(17));
        assert_eq!(parse_ping_output(b"Destination host unreachable.\r\n"), None);
    }
}
