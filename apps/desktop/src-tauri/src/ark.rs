//! ARK: Survival Ascended: server list, details and joining.
//!
//! ASA servers are on Epic Online Services: they are not in Steam's server list and do not answer
//! Steam's A2S queries, so nothing can be asked by address. The list comes from LauncherDB's public
//! feed (`/v1/servers?game=asa`, Dec 2026: all official servers and the community servers hosted at
//! Nitrado), which carries everything GameHub shows: map, version, official, PvE, password,
//! BattlEye, platforms, cluster, in-game day and the CurseForge mods. Ping is ICMP alone.
//!
//! Joining: ASA has no Steam connect link or launch parameter for a server. GameHub starts ASA
//! through Steam (unless it runs) and the interface copies `open <ip:port>` for the console.

use crate::server_list::{is_public_ipv4, BrowseList, BrowseServer, Discord};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

pub const STEAM_APP_ID: u32 = 2399830;
/// What most servers use as their game port.
pub const DEFAULT_PORT: u16 = 7777;
/// Image name of the running game.
pub const GAME_EXE: &str = "ArkAscended.exe";
const MAX_SERVERS: usize = 50_000;
/// Regions of the GameHub service (by IP), as for DayZ.
const REGIONS: [&str; 8] = ["eu", "us-east", "us-west", "ru", "asia", "oce", "sa", "af"];
/// Platforms of the feed: PC (Steam), WINGDK (Xbox app on Windows), XSX (Xbox), PS5.
const PLATFORMS: [&str; 4] = ["PC", "WINGDK", "XSX", "PS5"];

/// What GameHub knows about a server besides name and players (`ArkServerInfo` in packages/games).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArkInfo {
    pub official: Option<bool>,
    /// True for PvE, false for PvP.
    pub pve: Option<bool>,
    pub password: Option<bool>,
    pub battleye: Option<bool>,
    pub platforms: Vec<&'static str>,
    /// Part of a cluster (players travel between its servers).
    pub cluster: bool,
    /// In-game day.
    pub day: Option<u32>,
    /// CurseForge mods the server runs.
    pub mod_count: u32,
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// The server's Discord invite, where the list knows one.
fn discord(v: Option<&Value>) -> Option<Discord> {
    let o = v?.as_object()?;
    let code = o.get("code")?.as_str()?.trim();
    if code.is_empty() || code.len() > 32 || !code.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        return None;
    }
    let name = o.get("name").and_then(Value::as_str).map(|n| truncate(n.trim(), 100)).filter(|n| !n.is_empty());
    Some(Discord { code: code.to_string(), name })
}

/// The service's `ark` object; the same fields straight on the server entry (LauncherDB) are read too.
fn info_from(o: &serde_json::Map<String, Value>) -> ArkInfo {
    let inner = o.get("ark").and_then(Value::as_object);
    let get = |k: &str| inner.and_then(|i| i.get(k)).or_else(|| o.get(k));
    let flag = |k: &str| get(k).and_then(Value::as_bool);
    let platforms = get("platforms")
        .and_then(Value::as_array)
        .map(|a| PLATFORMS.into_iter().filter(|p| a.iter().any(|v| v.as_str() == Some(p))).collect())
        .unwrap_or_default();
    let cluster = get("clusterId").and_then(Value::as_str).is_some_and(|c| !c.trim().is_empty());
    let mod_count = get("modIds").and_then(Value::as_array).map(|a| a.len().min(10_000) as u32).or_else(|| get("modCount").and_then(Value::as_u64).map(|n| n.min(10_000) as u32)).unwrap_or(0);
    ArkInfo {
        official: flag("official"),
        pve: flag("pve"),
        password: flag("passwordProtected").or_else(|| flag("password")),
        battleye: flag("battleye"),
        platforms,
        cluster,
        // A few servers report nonsense (hundreds of millions).
        day: get("day").and_then(Value::as_u64).filter(|d| *d <= 1_000_000).map(|d| d as u32),
        mod_count,
    }
}

fn row(v: &Value) -> Option<BrowseServer> {
    let o = v.as_object()?;
    let address = o.get("address")?.as_str()?;
    let (host, port) = address.rsplit_once(':')?;
    let port: u16 = port.parse().ok().filter(|p| *p >= 1)?;
    if address.len() > 21 || !is_public_ipv4(host) {
        return None;
    }
    let info = info_from(o);
    // Servers only consoles can join are of no use to a Steam player. No platforms at all: kept.
    if !info.platforms.is_empty() && !info.platforms.contains(&"PC") {
        return None;
    }
    let count = |k: &str| o.get(k).and_then(Value::as_u64).filter(|n| *n <= 10_000).map(|n| n as u32);
    Some(BrowseServer {
        address: address.to_string(),
        host: host.to_string(),
        port,
        query_port: port,
        name: truncate(o.get("name")?.as_str()?.trim(), 256),
        map: truncate(o.get("map").and_then(Value::as_str).unwrap_or("").trim(), 64),
        players: count("players")?,
        max_players: count("maxPlayers")?,
        queue: None,
        perspective: None,
        game_time: None,
        version: truncate(o.get("version").and_then(Value::as_str).unwrap_or("").trim(), 32),
        modded: info.mod_count > 0,
        mod_count: Some(info.mod_count as usize),
        missing_mods: None,
        missing_bytes: None,
        discord: discord(o.get("discord")),
        mod_ids: None,
        password_protected: info.password,
        suspect: Vec::new(),
        dlcs: Vec::new(),
        region: o.get("region").and_then(Value::as_str).filter(|r| REGIONS.contains(r)).map(String::from),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust: None,
        seven_days: None,
        scum: None,
        pz: None,
        ark: Some(info),
    })
}

/// LauncherDB's `/v1/servers?game=asa` → browse rows; entries that do not check out are left out.
pub fn parse_list(raw: &Value) -> Result<BrowseList, String> {
    let body = raw.as_object().ok_or("Server list has an unexpected format")?;
    let entries = body.get("servers").and_then(Value::as_array).ok_or("Server list has an unexpected format")?;
    if body.get("game").and_then(Value::as_str) != Some("asa") {
        return Err("Server list has an unexpected format".into());
    }
    let mut seen = HashSet::new();
    let servers = entries.iter().take(MAX_SERVERS).filter_map(row).filter(|s| seen.insert(s.address.clone())).collect();
    Ok(BrowseList {
        generated_at: body.get("generatedAt").and_then(Value::as_f64).unwrap_or(0.0),
        servers,
        mod_names: BTreeMap::new(),
        mod_sizes: BTreeMap::new(),
        source: "gamehub",
    })
}

/// `ip:port` of a public server (7777 when the port is left out).
pub fn parse_address(address: &str) -> Option<(String, u16)> {
    let t = address.trim();
    let (host, port) = match t.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok().filter(|p| *p > 0)?),
        None => (t, DEFAULT_PORT),
    };
    is_public_ipv4(host).then(|| (host.to_string(), port))
}

/// Steam link that starts ASA; `extra` = the player's launch parameters, ready for the link.
pub fn start_url(extra: &str) -> String {
    if extra.is_empty() {
        format!("steam://run/{STEAM_APP_ID}")
    } else {
        format!("steam://run/{STEAM_APP_ID}//{}", extra.trim_end_matches("%20"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_launcherdb() {
        let list = parse_list(&json!({
            "game": "asa",
            "generatedAt": 1797695807463u64,
            "source": "LauncherDB",
            "servers": [
                {"id": 17, "address": "5.62.117.12:7779", "name": "NA-PVE-Dragontopia6560", "map": "Dragontopia", "players": 100, "maxPlayers": 100,
                 "version": "103.5", "country": "US", "region": "us-east", "official": true, "pve": true, "passwordProtected": false, "battleye": true,
                 "platforms": ["PC", "PS5", "WINGDK", "XSX"], "clusterId": "PVECrossplay", "day": 110, "modIds": [], "trust": 100, "discord": null,
                 "lastPopulated": 1797691920000u64, "tags": ["official", "pve"]},
                {"id": 9342, "address": "31.214.216.222:5120", "name": " EliteArk 6man 15x Rag1 ", "map": "Ragnarok", "players": 57, "maxPlayers": 70,
                 "version": "103.5", "region": "eu", "official": false, "pve": false, "passwordProtected": true, "battleye": false,
                 "platforms": ["PC"], "clusterId": null, "day": 286101552, "modIds": ["1340385", "939055"], "discord": {"code": "thehivehq", "name": "Hive"}},
                {"address": "1.2.3.5:7777", "name": "Console only", "map": "The Island", "players": 3, "maxPlayers": 70, "platforms": ["PS5", "XSX"]},
                {"address": "10.0.0.1:7777", "name": "LAN", "players": 1, "maxPlayers": 10},
                {"address": "5.62.117.12:7779", "name": "duplicate", "players": 1, "maxPlayers": 10}
            ]
        }))
        .unwrap();
        assert_eq!(list.servers.len(), 2);
        let a = &list.servers[0];
        let info = a.ark.clone().unwrap();
        assert_eq!((a.map.as_str(), a.version.as_str(), a.query_port, a.region.as_deref(), a.modded), ("Dragontopia", "103.5", 7779, Some("us-east"), false));
        assert_eq!(info, ArkInfo { official: Some(true), pve: Some(true), password: Some(false), battleye: Some(true), platforms: vec!["PC", "WINGDK", "XSX", "PS5"], cluster: true, day: Some(110), mod_count: 0 });
        let b = &list.servers[1];
        let info = b.ark.clone().unwrap();
        assert_eq!((b.name.as_str(), b.password_protected, b.modded, b.mod_count), ("EliteArk 6man 15x Rag1", Some(true), true, Some(2)));
        assert_eq!((info.pve, info.cluster, info.day, info.mod_count), (Some(false), false, None, 2));
        assert_eq!(b.discord.as_ref().map(|d| d.code.as_str()), Some("thehivehq"));
        assert!(parse_list(&json!({"game": "scum", "servers": []})).is_err());
    }

    #[test]
    fn addresses_and_links() {
        assert_eq!(parse_address("5.62.117.12"), Some(("5.62.117.12".into(), 7777)));
        assert_eq!(parse_address(" 5.62.117.12:7779 "), Some(("5.62.117.12".into(), 7779)));
        assert_eq!(parse_address("192.168.0.2:7777"), None);
        assert_eq!(start_url(""), "steam://run/2399830");
        assert_eq!(start_url("-nomansky%20"), "steam://run/2399830//-nomansky");
    }
}
