//! DayZ server list, checked entry by entry before the UI sees it.
//!
//! The list comes from LauncherDB (api.gamehubdb.io): the same format as the GameHub service, with
//! fake, farm and duplicate servers already left out. When LauncherDB does not answer, the GameHub
//! service is asked instead; only the older one on Mittwald and the local one have a list, the one on
//! the VPS (app.gamehubdb.io) has none. Updates, share links and the download page are on the GameHub
//! service (`api_base_url`).

use crate::suspicion::{find_suspicious, Listed};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::net::Ipv4Addr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Upper bound for one list; DayZ has a few thousand populated servers.
const MAX_SERVERS: usize = 50_000;

/// Address of the GameHub service. Release builds bake it in (GAMEHUB_RELEASE_API_URL, https
/// only); otherwise GAMEHUB_API_URL or the local development API.
pub fn api_base_url() -> Option<String> {
    if let Some(baked) = option_env!("GAMEHUB_RELEASE_API_URL").map(str::trim).filter(|u| !u.is_empty()) {
        return baked.starts_with("https://").then(|| baked.trim_end_matches('/').to_string());
    }
    let from_env = std::env::var("GAMEHUB_API_URL").ok().map(|u| u.trim().trim_end_matches('/').to_string()).filter(|u| !u.is_empty());
    Some(from_env.unwrap_or_else(|| "http://127.0.0.1:8787".to_string()))
}

/// LauncherDB's public server feed (no key needed).
pub const LAUNCHERDB_URL: &str = "https://api.gamehubdb.io";

/// Where the server list comes from first: LauncherDB unless the build or the environment names
/// another address (`GAMEHUB_RELEASE_LIST_URL` baked in, else `GAMEHUB_LIST_URL`); `off` there means
/// only the GameHub service. None when that would be the GameHub service itself.
pub fn list_primary_url() -> Option<String> {
    let chosen = option_env!("GAMEHUB_RELEASE_LIST_URL")
        .map(str::trim)
        .filter(|u| !u.is_empty())
        .map(String::from)
        .or_else(|| std::env::var("GAMEHUB_LIST_URL").ok().map(|u| u.trim().to_string()).filter(|u| !u.is_empty()))
        .unwrap_or_else(|| LAUNCHERDB_URL.to_string());
    let chosen = chosen.trim_end_matches('/').to_string();
    if chosen.eq_ignore_ascii_case("off") || !(chosen.starts_with("https://") || chosen.starts_with("http://")) {
        return None;
    }
    (Some(chosen.as_str()) != api_base_url().as_deref()).then_some(chosen)
}

/// Public address for share links (`<base>/s/<ip:port>`): the release's service, else
/// GAMEHUB_SHARE_URL, else the public service. Never the local development API: nobody else can open that.
pub fn share_base_url() -> String {
    if let Some(baked) = option_env!("GAMEHUB_RELEASE_API_URL").map(str::trim).filter(|u| u.starts_with("https://")) {
        return baked.trim_end_matches('/').to_string();
    }
    std::env::var("GAMEHUB_SHARE_URL")
        .ok()
        .map(|u| u.trim().trim_end_matches('/').to_string())
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
        .unwrap_or_else(|| "https://app.gamehubdb.io".to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Discord {
    pub code: String,
    pub name: Option<String>,
}

/// One row of the browse list, exactly as the UI expects it (`BrowseServer` in ipc.ts).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseServer {
    pub address: String,
    pub host: String,
    pub port: u16,
    pub query_port: u16,
    pub name: String,
    pub map: String,
    pub players: u32,
    pub max_players: u32,
    pub queue: Option<u32>,
    pub perspective: Option<String>,
    pub game_time: Option<String>,
    pub version: String,
    pub modded: bool,
    pub mod_count: Option<usize>,
    pub missing_mods: Option<usize>,
    pub missing_bytes: Option<u64>,
    pub discord: Option<Discord>,
    pub mod_ids: Option<Vec<String>>,
    pub password_protected: Option<bool>,
    /// Why this may be a fake server; empty when nothing stands out.
    pub suspect: Vec<String>,
    /// Paid DLCs the server needs (`frostline`, `badlands`).
    pub dlcs: Vec<String>,
    /// Where the server stands (`eu`, `us-east` …, by its IP address); None when the service does not know.
    pub region: Option<String>,
    /// Country the server stands in (ISO code, by its IP address; LauncherDB only). Filled for Rust so far.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub country: Option<String>,
    /// LauncherDB's number for the server, unique within a game: asks for its player history.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub list_id: Option<u64>,
    /// Restart times LauncherDB worked out for the server (`restartEveryMin`, `nextRestartAt`).
    #[serde(flatten)]
    pub restart: RestartPlan,
    /// When the service last read or confirmed the mod list (Unix ms); decides background re-reads.
    #[serde(skip)]
    pub mods_checked_at: Option<f64>,
    /// Mods this server runs in an older version than the Workshop's (LauncherDB only).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub mods_outdated: Vec<String>,
    /// Rust servers only: wipe, team limit, gather rate, modes and region from the Steam tags.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rust: Option<crate::rust_game::RustInfo>,
    /// 7 Days to Die servers only: settings (day, PvE/PvP, XP, loot …) from the Steam list.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seven_days: Option<crate::sevendays::SevenDaysInfo>,
    /// SCUM servers only: play style, official, password, in-game time.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scum: Option<crate::scum::ScumInfo>,
    /// Project Zomboid servers only: PvP, mods, whitelist, password.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pz: Option<crate::pz::PzInfo>,
    /// ARK: Survival Ascended servers only: PvE, official, platforms, cluster, day, mods.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ark: Option<crate::ark::ArkInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseList {
    pub generated_at: f64,
    pub servers: Vec<BrowseServer>,
    pub mod_names: BTreeMap<String, String>,
    pub mod_sizes: BTreeMap<String, u64>,
    /// Who sent the list: `gamehubdb` (LauncherDB) or `gamehub` (the GameHub service).
    pub source: &'static str,
}

/// A server as the service sends it. Fields are checked in `parse_server`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublicServer {
    /// LauncherDB only.
    #[serde(default)]
    id: Value,
    address: String,
    query_port: u16,
    name: String,
    map: String,
    players: u32,
    max_players: u32,
    #[serde(default)]
    queue: Value,
    version: String,
    #[serde(default)]
    perspective: Value,
    #[serde(default)]
    game_time: Value,
    modded: bool,
    mod_ids: Option<Vec<String>>,
    #[serde(default)]
    password_protected: Value,
    #[serde(default)]
    discord: Value,
    #[serde(default)]
    suspect: Value,
    /// LauncherDB: run by Bohemia.
    #[serde(default)]
    official: Value,
    #[serde(default)]
    dlcs: Value,
    #[serde(default)]
    region: Value,
    #[serde(default)]
    mods_checked_at: Value,
    /// LauncherDB: modded, but its mod list is not known yet (`modIds` is then `[]`).
    #[serde(default)]
    mods_incomplete: Value,
    #[serde(default)]
    mods_outdated: Value,
    /// LauncherDB: minutes between restarts and the next one (Unix ms), where it knows them.
    #[serde(default)]
    restart_every_min: Value,
    #[serde(default)]
    next_restart_at: Value,
}

/// Short texts from the service: at most a few, each cut to one line.
fn reasons(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| a.iter().filter_map(Value::as_str).filter(|t| !t.trim().is_empty()).take(5).map(|t| truncate(t, 160)).collect())
        .unwrap_or_default()
}

/// Only DLC ids GameHub knows.
fn dlc_ids(v: &Value) -> Vec<String> {
    v.as_array()
        .map(|a| a.iter().filter_map(Value::as_str).filter(|id| crate::suspicion::dlc_by_id(id).is_some()).map(String::from).collect())
        .unwrap_or_default()
}

/// Regions the service sends (SERVER_REGIONS in dayz-core); anything else counts as unknown.
const REGIONS: [&str; 8] = ["eu", "us-east", "us-west", "ru", "asia", "oce", "sa", "af"];

pub fn region(v: &Value) -> Option<String> {
    v.as_str().filter(|r| REGIONS.contains(r)).map(String::from)
}

/// A country as the list sends it: two capital letters (ISO 3166-1).
pub fn country(v: &Value) -> Option<String> {
    v.as_str().filter(|c| c.len() == 2 && c.bytes().all(|b| b.is_ascii_uppercase())).map(String::from)
}

/// A server's Discord in the lists of the other games.
pub fn discord_of(v: Option<&Value>) -> Option<Discord> {
    let o = v?.as_object()?;
    let code = o.get("code")?.as_str()?.trim();
    if code.is_empty() || code.len() > 32 || !code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return None;
    }
    let name = o.get("name").and_then(Value::as_str).map(|n| truncate(n.trim(), 100)).filter(|n| !n.is_empty());
    Some(Discord { code: code.to_string(), name })
}

/// LauncherDB's server number.
pub fn list_id(v: Option<&Value>) -> Option<u64> {
    v.and_then(Value::as_u64).filter(|id| *id > 0)
}

/// When a server restarts, as LauncherDB worked it out from its checks. Either value may be unknown.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestartPlan {
    /// Minutes between two restarts.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart_every_min: Option<u32>,
    /// The next restart (Unix ms) at the time of the list; the interface counts on from it when the list is older.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub next_restart_at: Option<f64>,
}

/// Reads a restart plan; values that make no sense (under 10 minutes, over a week, no real time) are left out.
pub fn restart_plan(every_min: Option<&Value>, next_at: Option<&Value>) -> RestartPlan {
    RestartPlan {
        restart_every_min: every_min.and_then(Value::as_u64).filter(|m| (10..=10_080).contains(m)).map(|m| m as u32),
        next_restart_at: next_at.and_then(Value::as_f64).filter(|t| (1.0e12..1.0e13).contains(t)),
    }
}

pub struct ServerList {
    list: Vec<PublicServer>,
    generated_at: f64,
    mod_names: BTreeMap<String, String>,
    mod_sizes: BTreeMap<String, u64>,
    source: &'static str,
}

/// Public IPv4 only: the ping sweep must never be pointed at the player's own network.
pub fn is_public_ipv4(ip: &str) -> bool {
    let Ok(addr) = ip.parse::<Ipv4Addr>() else { return false };
    let [a, b, ..] = addr.octets();
    !(a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 192 && b == 0)
        || (a == 198 && (b == 18 || b == 19))
        || a >= 224)
}

fn is_workshop_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit())
}

fn split_address(address: &str) -> Option<(String, u16)> {
    let (host, port) = address.rsplit_once(':')?;
    let port: u16 = port.parse().ok().filter(|p| *p >= 1)?;
    (address.len() <= 21 && is_public_ipv4(host)).then(|| (host.to_string(), port))
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

fn parse_server(v: Value) -> Option<PublicServer> {
    let mut s: PublicServer = serde_json::from_value(v).ok()?;
    split_address(&s.address)?;
    if s.query_port == 0 || s.players > 10_000 || s.max_players > 10_000 {
        return None;
    }
    if let Some(ids) = &s.mod_ids {
        if ids.len() > 500 || !ids.iter().all(|id| is_workshop_id(id)) {
            return None;
        }
    }
    // LauncherDB sends `[]` with modsIncomplete for a modded server whose list it has not read yet:
    // unknown, not "no mods" (which would show the server as ready to play).
    if s.mods_incomplete.as_bool() == Some(true) && s.mod_ids.as_ref().is_some_and(Vec::is_empty) {
        s.mod_ids = None;
    }
    s.name = truncate(&s.name, 256);
    s.map = truncate(&s.map, 64);
    s.version = truncate(&s.version, 32);
    Some(s)
}

pub fn parse(raw: Value) -> Result<ServerList, String> {
    let Value::Object(mut body) = raw else { return Err("Server list has an unexpected format".into()) };
    let Some(Value::Array(entries)) = body.remove("servers") else { return Err("Server list has an unexpected format".into()) };
    let mut seen = HashSet::new();
    let list = entries.into_iter().take(MAX_SERVERS).filter_map(parse_server).filter(|s| seen.insert(s.address.clone())).collect();
    let mod_names = match body.remove("modNames") {
        Some(Value::Object(m)) => m.into_iter().filter(|(k, _)| is_workshop_id(k)).filter_map(|(k, v)| v.as_str().map(|n| (k, truncate(n, 200)))).take(100_000).collect(),
        _ => BTreeMap::new(),
    };
    let mod_sizes = match body.remove("modSizes") {
        Some(Value::Object(m)) => m.into_iter().filter(|(k, _)| is_workshop_id(k)).filter_map(|(k, v)| v.as_u64().map(|n| (k, n))).take(100_000).collect(),
        _ => BTreeMap::new(),
    };
    let generated_at = body.get("generatedAt").and_then(Value::as_f64).unwrap_or(0.0);
    Ok(ServerList { list, generated_at, mod_names, mod_sizes, source: "gamehub" })
}

/// Workshop ids from `modsOutdated` that are also in the server's own mod list.
fn outdated_ids(v: &Value, mod_ids: Option<&Vec<String>>) -> Vec<String> {
    let Some(ids) = mod_ids else { return Vec::new() };
    v.as_array()
        .map(|a| a.iter().filter_map(Value::as_str).filter(|id| ids.iter().any(|m| m == id)).map(String::from).collect())
        .unwrap_or_default()
}

fn opt_u32(v: &Value) -> Option<u32> {
    v.as_u64().filter(|n| *n <= 10_000).map(|n| n as u32)
}

impl ServerList {
    /// LauncherDB sends no reasons why a server looks fake (`suspect`): finds them here.
    fn flag_suspicious(&mut self) {
        let listed: Vec<Listed> = self
            .list
            .iter()
            .map(|s| Listed {
                ip: s.address.split(':').next().unwrap_or_default(),
                name: &s.name,
                players: s.players,
                max_players: s.max_players,
                official: s.official.as_bool() == Some(true),
                modded: s.modded,
            })
            .collect();
        let found = find_suspicious(&listed);
        for (s, reasons) in self.list.iter_mut().zip(found) {
            if s.suspect.as_array().map_or(true, Vec::is_empty) {
                s.suspect = Value::from(reasons);
            }
        }
    }

    /// `ip:queryPort` → (game port, name) of every listed server, to translate DZSA's query endpoints.
    pub fn game_ports(&self) -> std::collections::HashMap<String, (u16, String)> {
        self.list
            .iter()
            .filter_map(|s| {
                let (host, port) = split_address(&s.address)?;
                Some((format!("{host}:{}", s.query_port), (port, s.name.clone())))
            })
            .collect()
    }

    /// Browse rows with the mods this PC is still missing.
    pub fn to_browse(&self, installed: &HashSet<String>) -> BrowseList {
        let servers = self
            .list
            .iter()
            .filter_map(|s| {
                let (host, port) = split_address(&s.address)?;
                let missing: Option<Vec<&String>> = s.mod_ids.as_ref().map(|ids| ids.iter().filter(|id| !installed.contains(*id)).collect());
                let missing_bytes = missing.as_ref().and_then(|m| m.iter().map(|id| self.mod_sizes.get(*id).copied()).sum::<Option<u64>>());
                Some(BrowseServer {
                    address: s.address.clone(),
                    host,
                    port,
                    query_port: s.query_port,
                    name: s.name.clone(),
                    map: s.map.clone(),
                    players: s.players,
                    max_players: s.max_players,
                    queue: opt_u32(&s.queue),
                    perspective: s.perspective.as_str().filter(|p| *p == "1PP" || *p == "3PP").map(String::from),
                    game_time: s.game_time.as_str().filter(|t| t.len() <= 16).map(String::from),
                    version: s.version.clone(),
                    modded: s.modded,
                    mod_count: s.mod_ids.as_ref().map(Vec::len),
                    missing_mods: missing.as_ref().map(Vec::len),
                    missing_bytes,
                    discord: serde_json::from_value::<Discord>(s.discord.clone())
                        .ok()
                        .filter(|d| (2..=32).contains(&d.code.len()) && d.code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')),
                    mod_ids: s.mod_ids.clone(),
                    password_protected: s.password_protected.as_bool(),
                    suspect: reasons(&s.suspect),
                    dlcs: dlc_ids(&s.dlcs),
                    region: region(&s.region),
                    country: None,
                    list_id: list_id(Some(&s.id)),
                    restart: restart_plan(Some(&s.restart_every_min), Some(&s.next_restart_at)),
                    mods_checked_at: s.mods_checked_at.as_f64().filter(|t| t.is_finite() && *t > 0.0),
                    mods_outdated: outdated_ids(&s.mods_outdated, s.mod_ids.as_ref()),
                    rust: None,
                    seven_days: None,
                    scum: None,
                    pz: None,
                    ark: None,
                })
            })
            .collect();
        BrowseList { generated_at: self.generated_at, servers, mod_names: self.mod_names.clone(), mod_sizes: self.mod_sizes.clone(), source: self.source }
    }
}

/// After LauncherDB failed, the GameHub service is asked directly for this long, as long as it has a list.
const PRIMARY_RETRY_AFTER: Duration = Duration::from_secs(10 * 60);

/// One place the list can come from, with its ETag and last answer.
#[derive(Default)]
struct Source {
    etag: Option<String>,
    cached: Option<ServerList>,
}

/// Fetches the list with ETag revalidation, so an unchanged list costs almost nothing: from
/// LauncherDB first, from the GameHub service when LauncherDB does not answer.
pub struct ListClient {
    http: reqwest::Client,
    primary: Source,
    fallback: Source,
    primary_failed_at: Option<Instant>,
    /// Which source answered last, so a fall back to the other is logged once.
    last_source: Option<&'static str>,
}

impl ListClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client");
        ListClient { http, primary: Source::default(), fallback: Source::default(), primary_failed_at: None, last_source: None }
    }

    pub async fn fetch(&mut self) -> Result<&ServerList, String> {
        self.fetch_either(list_primary_url(), api_base_url()).await
    }

    async fn fetch_either(&mut self, primary: Option<String>, fallback: Option<String>) -> Result<&ServerList, String> {
        let primary = primary.filter(|_| self.primary_failed_at.map_or(true, |t| t.elapsed() >= PRIMARY_RETRY_AFTER));
        let mut first_error = None;
        if let Some(base) = primary {
            match fetch_from(&self.http, &base, &mut self.primary, "gamehubdb").await {
                Ok(()) => {
                    self.primary_failed_at = None;
                    self.note_source("gamehubdb");
                    return Ok(self.primary.cached.as_ref().unwrap());
                }
                Err(e) => {
                    log::warn!("[ServerList] LauncherDB: {e}");
                    self.primary_failed_at = Some(Instant::now());
                    first_error = Some(e);
                }
            }
        }
        let Some(base) = fallback else {
            return Err(first_error.unwrap_or_else(|| "The server list is not available in this build yet.".to_string()));
        };
        match fetch_from(&self.http, &base, &mut self.fallback, "gamehub").await {
            Ok(()) => {
                self.note_source("gamehub");
                Ok(self.fallback.cached.as_ref().unwrap())
            }
            // No list there either: LauncherDB is asked again next time, not only after a while.
            Err(e) => {
                self.primary_failed_at = None;
                match &self.primary.cached {
                    // An older LauncherDB list beats none.
                    Some(list) => {
                        log::warn!("[ServerList] GameHub service: {e}; showing the last LauncherDB list");
                        Ok(list)
                    }
                    // LauncherDB's error tells more than "the service has no list".
                    None => Err(first_error.unwrap_or(e)),
                }
            }
        }
    }

    fn note_source(&mut self, source: &'static str) {
        if self.last_source != Some(source) {
            log::info!("[ServerList] list from {}", if source == "gamehubdb" { "LauncherDB" } else { "the GameHub service" });
            self.last_source = Some(source);
        }
    }
}

async fn fetch_from(http: &reqwest::Client, base: &str, source: &mut Source, name: &'static str) -> Result<(), String> {
    let mut req = http.get(format!("{base}/v1/servers")).header("Accept", "application/json");
    if let (Some(etag), Some(_)) = (&source.etag, &source.cached) {
        req = req.header("If-None-Match", etag);
    }
    let res = req.send().await.map_err(|e| explain(&e, base))?;
    if res.status() == reqwest::StatusCode::NOT_MODIFIED && source.cached.is_some() {
        return Ok(());
    }
    if !res.status().is_success() {
        return Err(format!("The GameHub server list answered with an error ({}). Try again in a minute.", res.status().as_u16()));
    }
    let etag = res.headers().get("etag").and_then(|v| v.to_str().ok()).map(String::from);
    let raw: Value = res.json().await.map_err(|_| "Server list has an unexpected format".to_string())?;
    let mut list = parse(raw)?;
    if list.list.is_empty() {
        return Err("The server list came back empty.".to_string());
    }
    list.source = name;
    if name == "gamehubdb" {
        list.flag_suspicious();
    }
    source.cached = Some(list);
    source.etag = etag;
    Ok(())
}

/// Sends mod lists this PC read to the service. `Err(wait)`: try again after that long.
pub async fn send_mod_reports(http: &reqwest::Client, reports: &[crate::mod_reports::Report]) -> Result<(), Duration> {
    let Some(base) = api_base_url() else { return Ok(()) };
    let res = http
        .post(format!("{base}/v1/servers/mods"))
        .timeout(Duration::from_secs(20))
        .json(&serde_json::json!({ "reports": reports }))
        .send()
        .await
        .map_err(|_| Duration::from_secs(120))?;
    match res.status().as_u16() {
        200..=299 => Ok(()),
        // Rate limit: the service says how long (in seconds).
        429 => {
            let secs = res.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok()).unwrap_or(900);
            Err(Duration::from_secs(secs.clamp(60, 3600)))
        }
        // An older service without the endpoint, or reports it refuses: not worth sending again soon.
        400..=499 => Err(Duration::from_secs(3600)),
        _ => Err(Duration::from_secs(300)),
    }
}

/// LauncherDB takes the same reports (up to 256 KB a request, 20 requests a minute per sender).
const LAUNCHERDB_MAX_BODY: usize = 200 * 1024;
const LAUNCHERDB_PER_MINUTE: usize = 15;

/// Requests sent to LauncherDB in the last minute, and when it last asked us to wait.
static LAUNCHERDB_SENDS: Mutex<(Vec<Instant>, Option<Instant>)> = Mutex::new((Vec::new(), None));

/// Passes mod lists on to LauncherDB as well. Best effort: the GameHub service already has them, so
/// anything LauncherDB refuses or that would go over its limits is dropped, not queued.
pub async fn send_mod_reports_launcherdb(http: &reqwest::Client, reports: &[crate::mod_reports::Report]) {
    let Some(base) = list_primary_url() else { return };
    let mut chunks: Vec<&[crate::mod_reports::Report]> = vec![reports];
    let mut bodies = Vec::new();
    while let Some(chunk) = chunks.pop() {
        let Ok(body) = serde_json::to_vec(&serde_json::json!({ "reports": chunk })) else { continue };
        if body.len() <= LAUNCHERDB_MAX_BODY {
            bodies.push(body);
        } else if chunk.len() > 1 {
            let (a, b) = chunk.split_at(chunk.len() / 2);
            chunks.push(b);
            chunks.push(a);
        }
    }
    for body in bodies {
        {
            let mut sends = LAUNCHERDB_SENDS.lock().unwrap_or_else(|e| e.into_inner());
            if sends.1.is_some_and(|until| Instant::now() < until) {
                return;
            }
            sends.0.retain(|t| t.elapsed() < Duration::from_secs(60));
            if sends.0.len() >= LAUNCHERDB_PER_MINUTE {
                return;
            }
            sends.0.push(Instant::now());
        }
        let res = http
            .post(format!("{base}/v1/servers/mods"))
            .timeout(Duration::from_secs(20))
            .header("Content-Type", "application/json")
            .body(body)
            .send()
            .await;
        let wait = match res {
            Ok(r) if r.status().is_success() => None,
            Ok(r) if r.status().as_u16() == 429 => {
                Some(r.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok()).unwrap_or(300).clamp(60, 3600))
            }
            Ok(r) => {
                log::info!("[ModLists] LauncherDB refused mod lists ({})", r.status().as_u16());
                Some(3600)
            }
            Err(_) => Some(300),
        };
        if let Some(secs) = wait {
            LAUNCHERDB_SENDS.lock().unwrap_or_else(|e| e.into_inner()).1 = Some(Instant::now() + Duration::from_secs(secs));
            return;
        }
    }
}

fn explain(err: &reqwest::Error, base: &str) -> String {
    if err.is_timeout() {
        return "The GameHub server list did not answer in time. Check your internet connection and try again.".into();
    }
    if base.contains("127.0.0.1") || base.contains("localhost") {
        return "The local GameHub API is not running. Start it with `npm run api` and try again.".into();
    }
    "Could not reach the GameHub server list. Check your internet connection and try again.".into()
}

/// A small web server for tests: answers every request with what `answer` holds (status, body).
#[cfg(test)]
pub fn test_server(answer: std::sync::Arc<Mutex<(u16, String)>>) -> String {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let _ = stream.read(&mut [0u8; 4096]);
            let (status, body) = answer.lock().unwrap().clone();
            let _ = write!(stream, "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        }
    });
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    /// app.gamehubdb.io has no server list: a short LauncherDB outage must not lock it out for 10 minutes.
    #[tokio::test]
    async fn asks_launcherdb_again_when_the_service_has_no_list() {
        use std::sync::Arc;
        let list = r#"{"generatedAt":1,"servers":[{"address":"1.2.3.4:2302","queryPort":27016,"name":"A","map":"enoch","players":5,"maxPlayers":60,"version":"1.28","modded":false,"modIds":[]}]}"#;
        let launcherdb = Arc::new(Mutex::new((503, String::new())));
        let service = Arc::new(Mutex::new((404, r#"{"error":"not found"}"#.to_string())));
        let (db_url, service_url) = (Some(test_server(launcherdb.clone())), Some(test_server(service.clone())));
        let mut client = ListClient::new();
        let e = client.fetch_either(db_url.clone(), service_url.clone()).await.err().unwrap();
        assert!(e.contains("503"), "LauncherDB's error, not the service's: {e}");
        *launcherdb.lock().unwrap() = (200, list.to_string());
        assert_eq!(client.fetch_either(db_url.clone(), service_url.clone()).await.unwrap().source, "gamehubdb");
        // Down again: the last list stays, and the next answer counts at once.
        *launcherdb.lock().unwrap() = (503, String::new());
        assert_eq!(client.fetch_either(db_url.clone(), service_url.clone()).await.unwrap().list.len(), 1);
        assert!(client.primary_failed_at.is_none());
        // A service with a list (Mittwald, the local one) is still used for a while.
        *service.lock().unwrap() = (200, list.to_string());
        assert_eq!(client.fetch_either(db_url, service_url).await.unwrap().source, "gamehub");
        assert!(client.primary_failed_at.is_some());
    }

    #[test]
    fn drops_private_and_broken_entries() {
        let raw = serde_json::json!({
            "generatedAt": 1,
            "servers": [
                {"address":"1.2.3.4:2302","queryPort":27016,"name":"A","map":"chernarusplus","players":5,"maxPlayers":60,"version":"1.28","modded":true,"modIds":["1559212036"],"suspect":["Copied name", 5],"dlcs":["frostline","evil"],"region":"eu"},
                {"address":"192.168.1.2:2302","queryPort":27016,"name":"LAN","map":"x","players":0,"maxPlayers":10,"version":"1","modded":false,"modIds":null},
                {"address":"1.2.3.4:2302","queryPort":27016,"name":"dup","map":"x","players":0,"maxPlayers":10,"version":"1","modded":false,"modIds":null},
                {"name":"broken"}
            ],
            "modSizes": {"1559212036": 1000}
        });
        let list = parse(raw).unwrap();
        let browse = list.to_browse(&HashSet::new());
        assert_eq!(browse.servers.len(), 1);
        assert_eq!(browse.servers[0].missing_mods, Some(1));
        assert_eq!(browse.servers[0].missing_bytes, Some(1000));
        assert_eq!(browse.servers[0].suspect, vec!["Copied name".to_string()]);
        assert_eq!(browse.servers[0].dlcs, vec!["frostline".to_string()]);
        assert_eq!(browse.servers[0].region.as_deref(), Some("eu"));
    }

    #[test]
    fn reads_launcherdb_feed() {
        let raw = serde_json::json!({
            "generatedAt": 1,
            "source": "LauncherDB",
            "attribution": "IP address data powered by IPinfo",
            "servers": [
                {"id": 9171, "trust": 90, "address":"1.2.3.4:2302","queryPort":27016,"name":"A","map":"chernarusplus","players":5,"maxPlayers":60,"queue":0,"perspective":"1PP","battlEye":true,"passwordProtected":false,"version":"1.28","modded":true,"modIds":["11","12"],"modsCheckedAt":5,"modsIncomplete":false,"region":"us-east","discord":{"code":"abc","name":null},"dlcs":[],"lastPopulated":1,"modsOutdated":["12","99"],"restartEveryMin":240,"nextRestartAt":1798095300000u64},
                {"address":"5.6.7.8:2302","queryPort":27016,"name":"B","map":"enoch","players":0,"maxPlayers":60,"version":"1.28","modded":true,"modIds":[],"modsIncomplete":true},
                {"address":"5.6.7.9:2302","queryPort":27016,"name":"EXAMPLE NAME","map":"enoch","players":0,"maxPlayers":60,"version":"1.28","modded":false,"modIds":[],"modsIncomplete":false}
            ],
            "modNames": {"11": "CF"},
            "modSizes": {"11": 10, "12": 20},
            "modUpdated": {"11": 1700000000},
            "modStatus": {}
        });
        let mut list = parse(raw).unwrap();
        list.flag_suspicious();
        let browse = list.to_browse(&["11".to_string()].into());
        let a = &browse.servers[0];
        assert_eq!((a.mod_count, a.missing_mods, a.missing_bytes), (Some(2), Some(1), Some(20)));
        assert_eq!(a.mods_outdated, vec!["12".to_string()]);
        assert_eq!((a.list_id, browse.servers[1].list_id), (Some(9171), None));
        assert_eq!(a.restart, RestartPlan { restart_every_min: Some(240), next_restart_at: Some(1_798_095_300_000.0) });
        assert_eq!(browse.servers[1].restart, RestartPlan::default());
        // The interface gets the two values next to the others, and nothing where they are unknown.
        let row = serde_json::to_value(a).unwrap();
        assert_eq!((row["restartEveryMin"].as_u64(), row["nextRestartAt"].as_f64()), (Some(240), Some(1_798_095_300_000.0)));
        assert!(serde_json::to_value(&browse.servers[1]).unwrap().get("nextRestartAt").is_none());
        assert_eq!(a.discord.as_ref().map(|d| (d.code.as_str(), d.name.clone())), Some(("abc", None)));
        // Modded, list not read yet: unknown, never "ready".
        assert_eq!((browse.servers[1].mod_ids.clone(), browse.servers[1].missing_mods), (None, None));
        // Vanilla stays an empty list.
        assert_eq!(browse.servers[2].mod_count, Some(0));
        // LauncherDB sends no `suspect`: the app's own rules fill it.
        assert!(a.suspect.is_empty());
        assert_eq!(browse.servers[2].suspect, vec!["Default server name: most likely a private test server".to_string()]);
    }

    #[test]
    fn drops_restart_times_that_make_no_sense() {
        let plan = |every: Value, next: Value| restart_plan(Some(&every), Some(&next));
        assert_eq!(plan(0.into(), 0.into()), RestartPlan::default());
        assert_eq!(plan(100_000.into(), 1_798_095_300u64.into()), RestartPlan::default());
        assert_eq!(plan("240".into(), Value::Null), RestartPlan::default());
        // Project Zomboid: only the interval is known.
        assert_eq!(restart_plan(Some(&360.into()), None), RestartPlan { restart_every_min: Some(360), next_restart_at: None });
    }
}
