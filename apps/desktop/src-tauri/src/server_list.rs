//! DayZ server list from the GameHub service, checked entry by entry before the UI sees it.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::net::Ipv4Addr;
use std::time::Duration;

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

/// Public address for share links (`<base>/s/<ip:port>`): the release's service, else
/// GAMEHUB_SHARE_URL, else the test service. Never the local development API: nobody else can open that.
pub fn share_base_url() -> String {
    if let Some(baked) = option_env!("GAMEHUB_RELEASE_API_URL").map(str::trim).filter(|u| u.starts_with("https://")) {
        return baked.trim_end_matches('/').to_string();
    }
    std::env::var("GAMEHUB_SHARE_URL")
        .ok()
        .map(|u| u.trim().trim_end_matches('/').to_string())
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
        .unwrap_or_else(|| "https://gamehub-api.ollio.de".to_string())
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
    /// Why this may be a fake server (from the GameHub service); empty when nothing stands out.
    pub suspect: Vec<String>,
    /// Paid DLCs the server needs (`frostline`, `badlands`).
    pub dlcs: Vec<String>,
    /// Where the server stands (`eu`, `us-east` …, by its IP address); None when the service does not know.
    pub region: Option<String>,
    /// When the service last read or confirmed the mod list (Unix ms); decides background re-reads.
    #[serde(skip)]
    pub mods_checked_at: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseList {
    pub generated_at: f64,
    pub servers: Vec<BrowseServer>,
    pub mod_names: BTreeMap<String, String>,
    pub mod_sizes: BTreeMap<String, u64>,
}

/// A server as the service sends it. Fields are checked in `parse_server`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PublicServer {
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
    #[serde(default)]
    dlcs: Value,
    #[serde(default)]
    region: Value,
    #[serde(default)]
    mods_checked_at: Value,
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

fn region(v: &Value) -> Option<String> {
    v.as_str().filter(|r| REGIONS.contains(r)).map(String::from)
}

pub struct ServerList {
    list: Vec<PublicServer>,
    generated_at: f64,
    mod_names: BTreeMap<String, String>,
    mod_sizes: BTreeMap<String, u64>,
}

/// Public IPv4 only: the ping sweep must never be pointed at the player's own network.
fn is_public_ipv4(ip: &str) -> bool {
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
    Ok(ServerList { list, generated_at, mod_names, mod_sizes })
}

fn opt_u32(v: &Value) -> Option<u32> {
    v.as_u64().filter(|n| *n <= 10_000).map(|n| n as u32)
}

impl ServerList {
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
                    mods_checked_at: s.mods_checked_at.as_f64().filter(|t| t.is_finite() && *t > 0.0),
                })
            })
            .collect();
        BrowseList { generated_at: self.generated_at, servers, mod_names: self.mod_names.clone(), mod_sizes: self.mod_sizes.clone() }
    }
}

/// Fetches the list with ETag revalidation, so an unchanged list costs almost nothing.
pub struct ListClient {
    http: reqwest::Client,
    etag: Option<String>,
    cached: Option<ServerList>,
}

impl ListClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client");
        ListClient { http, etag: None, cached: None }
    }

    pub async fn fetch(&mut self) -> Result<&ServerList, String> {
        let base = api_base_url().ok_or("The server list is not available in this build yet.")?;
        let mut req = self.http.get(format!("{base}/v1/servers")).header("Accept", "application/json");
        if let (Some(etag), Some(_)) = (&self.etag, &self.cached) {
            req = req.header("If-None-Match", etag);
        }
        let res = req.send().await.map_err(|e| explain(&e, &base))?;
        if res.status() == reqwest::StatusCode::NOT_MODIFIED && self.cached.is_some() {
            return Ok(self.cached.as_ref().unwrap());
        }
        if !res.status().is_success() {
            return Err(format!("The GameHub server list answered with an error ({}). Try again in a minute.", res.status().as_u16()));
        }
        let etag = res.headers().get("etag").and_then(|v| v.to_str().ok()).map(String::from);
        let raw: Value = res.json().await.map_err(|_| "Server list has an unexpected format".to_string())?;
        self.cached = Some(parse(raw)?);
        self.etag = etag;
        Ok(self.cached.as_ref().unwrap())
    }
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

fn explain(err: &reqwest::Error, base: &str) -> String {
    if err.is_timeout() {
        return "The GameHub server list did not answer in time. Check your internet connection and try again.".into();
    }
    if base.contains("127.0.0.1") || base.contains("localhost") {
        return "The local GameHub API is not running. Start it with `npm run api` and try again.".into();
    }
    "Could not reach the GameHub server list. Check your internet connection and try again.".into()
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
