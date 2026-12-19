//! SCUM: server list, details and joining.
//!
//! SCUM servers are not in Steam's server list: the game has its own master server. The list comes
//! from LauncherDB's public feed (`/v1/servers?game=scum`, read from that master list), with the
//! GameHub service (`/v1/games/scum/servers`) as the fallback. It knows whether a server is
//! official, its in-game time and region; play style, wipe date, loot and a few tags only where the
//! server name says so. The address is already the port players type in. SCUM servers do not
//! answer Steam's A2S queries, so there are no live details beyond the list and an ICMP ping.
//!
//! Joining: SCUM has no documented way to connect from outside the game. GameHub starts SCUM
//! through Steam and copies the address; the player pastes it under "Multiplay".

use crate::server_list::{is_public_ipv4, BrowseList, BrowseServer, Discord};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

pub const STEAM_APP_ID: u32 = 513710;
/// What most servers use as their join port (game port 7000 + 2).
pub const DEFAULT_PORT: u16 = 7002;
/// Image name of the running game (its launcher starts this one).
pub const GAME_EXE: &str = "SCUM.exe";
const MAX_SERVERS: usize = 50_000;
/// Regions of the GameHub service (by IP), as for DayZ.
const REGIONS: [&str; 8] = ["eu", "us-east", "us-west", "ru", "asia", "oce", "sa", "af"];

/// What GameHub knows about a server besides name and players (`ScumServerInfo` in packages/games).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScumInfo {
    /// "pve", "pvp" or "pvpve".
    pub playstyle: Option<&'static str>,
    pub official: Option<bool>,
    pub password: Option<bool>,
    /// In-game time "HH:MM".
    pub game_time: Option<String>,
    /// Last wipe "YYYY-MM-DD", where the list knows it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wipe_date: Option<String>,
    /// Loot multiplier the server names ("loot:x3" → 3).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub loot: Option<f64>,
    /// "roleplay", "hardcore", "beginner", "vanilla", "modded".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<&'static str>,
}

/// Tags of the list that GameHub shows; play style and loot are read on their own.
const TAGS: [&str; 5] = ["roleplay", "hardcore", "beginner", "vanilla", "modded"];

/// The master list's play style (a number: 0 PvE, 1 PvP, 2 PvPvE) or its name.
fn playstyle(v: Option<&Value>) -> Option<&'static str> {
    match v? {
        Value::Number(n) => match n.as_i64()? {
            0 => Some("pve"),
            1 => Some("pvp"),
            2 => Some("pvpve"),
            _ => None,
        },
        Value::String(s) => {
            let t: String = s.chars().filter(char::is_ascii_alphabetic).collect::<String>().to_ascii_lowercase();
            match t.as_str() {
                "pve" => Some("pve"),
                "pvp" => Some("pvp"),
                "pvpve" | "pvppve" => Some("pvpve"),
                _ => None,
            }
        }
        _ => None,
    }
}

/// Play style named in a server name: "PVE", "[PvP]", "PVPVE", "PVP-PVE", "PvP/PvE".
fn playstyle_in_name(name: &str) -> Option<&'static str> {
    let lower = name.to_ascii_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !c.is_ascii_alphanumeric()).filter(|w| !w.is_empty()).collect();
    let (mut pvp, mut pve) = (false, false);
    for w in &words {
        match *w {
            "pvpve" | "pvevp" => return Some("pvpve"),
            "pvp" => pvp = true,
            "pve" => pve = true,
            _ => {}
        }
    }
    match (pvp, pve) {
        (true, true) => Some("pvpve"),
        (true, false) => Some("pvp"),
        (false, true) => Some("pve"),
        _ => None,
    }
}

/// "18:09" from hours as a fraction (18.15) or a "H:MM" text.
fn game_time(v: Option<&Value>) -> Option<String> {
    match v? {
        Value::Number(n) => {
            let h = n.as_f64().filter(|h| h.is_finite() && (0.0..24.0).contains(h))?;
            let minutes = (h * 60.0 + 1e-6).floor() as u32;
            Some(format!("{:02}:{:02}", minutes / 60, minutes % 60))
        }
        Value::String(s) => {
            let (h, rest) = s.trim().split_once(':')?;
            let h: u32 = h.parse().ok().filter(|h| *h < 24)?;
            let m: u32 = rest.get(..2)?.parse().ok().filter(|m| *m < 60)?;
            Some(format!("{h:02}:{m:02}"))
        }
        _ => None,
    }
}

/// "2026-11-29" when it is a date like that.
fn wipe_date(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?.trim();
    let b = s.as_bytes();
    let ok = b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    ok.then(|| s.to_string())
}

/// The service's `scum` object; the same fields straight on the server entry (LauncherDB) are read too.
fn info_from(o: &serde_json::Map<String, Value>) -> Option<ScumInfo> {
    let inner = o.get("scum").and_then(Value::as_object);
    let get = |k: &str| inner.and_then(|i| i.get(k)).or_else(|| o.get(k));
    let flag = |k: &str| get(k).and_then(Value::as_bool);
    let tags: Vec<&str> = get("tags").and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).take(32).collect()).unwrap_or_default();
    let loot = tags
        .iter()
        .find_map(|t| t.strip_prefix("loot:x")?.parse::<f64>().ok())
        .filter(|x| x.is_finite() && *x > 0.0 && *x <= 100.0);
    let info = ScumInfo {
        playstyle: playstyle(get("playstyle"))
            .or_else(|| tags.iter().find_map(|t| playstyle(Some(&Value::String(t.to_string())))))
            .or_else(|| o.get("name").and_then(Value::as_str).and_then(playstyle_in_name)),
        official: flag("official"),
        password: flag("password").or_else(|| flag("passwordProtected")),
        game_time: game_time(get("gameTime")),
        wipe_date: wipe_date(get("wipeDate")),
        loot,
        tags: TAGS.into_iter().filter(|k| tags.contains(k)).collect(),
    };
    (info != ScumInfo::default()).then_some(info)
}

/// "1.3.6.4.182282" → "1.3.6.4"; anything else as it is.
pub fn display_version(v: &str) -> String {
    let t = v.trim();
    let parts: Vec<&str> = t.split('.').collect();
    if parts.len() == 5 && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit())) {
        return parts[..4].join(".");
    }
    t.to_string()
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

fn row(v: &Value) -> Option<BrowseServer> {
    let o = v.as_object()?;
    let address = o.get("address")?.as_str()?;
    let (host, port) = address.rsplit_once(':')?;
    let port: u16 = port.parse().ok().filter(|p| *p >= 1)?;
    if address.len() > 21 || !is_public_ipv4(host) {
        return None;
    }
    let query_port = o.get("queryPort").and_then(Value::as_u64).filter(|p| (1..=65535).contains(p)).map(|p| p as u16).unwrap_or(port);
    let count = |k: &str| o.get(k).and_then(Value::as_u64).filter(|n| *n <= 10_000).map(|n| n as u32);
    let info = info_from(o);
    Some(BrowseServer {
        address: address.to_string(),
        host: host.to_string(),
        port,
        query_port,
        name: truncate(o.get("name")?.as_str()?.trim(), 256),
        map: truncate(o.get("map").and_then(Value::as_str).unwrap_or(""), 64),
        players: count("players")?,
        max_players: count("maxPlayers")?,
        queue: None,
        perspective: None,
        game_time: None,
        version: truncate(&display_version(o.get("version").and_then(Value::as_str).unwrap_or("")), 32),
        modded: false,
        mod_count: None,
        missing_mods: None,
        missing_bytes: None,
        discord: discord(o.get("discord")),
        mod_ids: None,
        password_protected: info.as_ref().and_then(|i| i.password),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        region: o.get("region").and_then(Value::as_str).filter(|r| REGIONS.contains(r)).map(String::from),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust: None,
        seven_days: None,
        scum: info,
        pz: None,
        ark: None,
    })
}

/// LauncherDB's `/v1/servers?game=scum` or `/v1/games/scum/servers` → browse rows; entries that do not check out are left out.
pub fn parse_list(raw: &Value) -> Result<BrowseList, String> {
    let body = raw.as_object().ok_or("Server list has an unexpected format")?;
    let entries = body.get("servers").and_then(Value::as_array).ok_or("Server list has an unexpected format")?;
    if body.get("game").and_then(Value::as_str) != Some("scum") {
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

/// `ip:port` of a public server; the port players type in (7002 when left out).
pub fn parse_address(address: &str) -> Option<(String, u16)> {
    let t = address.trim();
    let (host, port) = match t.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok().filter(|p| *p > 0)?),
        None => (t, DEFAULT_PORT),
    };
    is_public_ipv4(host).then(|| (host.to_string(), port))
}

/// Steam link that starts SCUM; `extra` = the player's launch parameters, ready for the link.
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
    fn reads_the_list() {
        let list = parse_list(&json!({
            "game": "scum",
            "generatedAt": 5,
            "servers": [
                {"address": "139.28.17.146:7002", "name": "RIBBON GAMING ", "players": 35, "maxPlayers": 128, "version": "1.3.6.4.182282", "region": "eu",
                 "scum": {"playstyle": 1, "official": false, "password": false, "gameTime": 18.15}},
                {"address": "98.142.3.91:20008", "name": "SCUM Server Official #1", "players": 20, "maxPlayers": 64, "version": "1.3.6.4", "playstyle": "PVE", "official": true, "gameTime": "1:05"},
                {"address": "10.0.0.1:7002", "name": "LAN", "players": 1, "maxPlayers": 10},
                {"address": "139.28.17.146:7002", "name": "duplicate", "players": 1, "maxPlayers": 10}
            ]
        }))
        .unwrap();
        assert_eq!(list.servers.len(), 2);
        let a = &list.servers[0];
        assert_eq!((a.name.as_str(), a.version.as_str(), a.query_port, a.region.as_deref()), ("RIBBON GAMING", "1.3.6.4", 7002, Some("eu")));
        assert_eq!(a.scum, Some(ScumInfo { playstyle: Some("pvp"), official: Some(false), password: Some(false), game_time: Some("18:09".into()), ..Default::default() }));
        assert_eq!(a.password_protected, Some(false));
        let b = list.servers[1].scum.clone().unwrap();
        assert_eq!((b.playstyle, b.official, b.game_time.as_deref()), (Some("pve"), Some(true), Some("01:05")));
        assert!(parse_list(&json!({"game": "rust", "servers": []})).is_err());
    }

    #[test]
    fn reads_launcherdb() {
        let list = parse_list(&json!({
            "game": "scum",
            "generatedAt": 1797607320000u64,
            "source": "LauncherDB",
            "servers": [
                {"id": 1, "address": "139.28.17.146:7042", "name": "PVP-PVE | Loot x3 | RP", "players": 35, "maxPlayers": 128, "version": "1.3.6.4.182282",
                 "country": "DE", "region": "eu", "official": false, "playstyle": "pvp-pve", "gameTime": "02:27", "trust": 100, "wipeDate": "2026-11-29",
                 "restartEveryMin": null, "discord": {"code": "abcDEF1", "name": "Ribbon", "members": 900, "online": 50}, "lastPopulated": 1,
                 "tags": ["pvp-pve", "loot:x3", "roleplay", "made-up"]},
                {"id": 2, "address": "98.142.3.91:7002", "name": "PVE only", "players": 2, "maxPlayers": 64, "version": "1.3.6.4.182282",
                 "region": "us-east", "official": true, "playstyle": null, "gameTime": "13:00", "wipeDate": null, "discord": {"code": "bad code!"}, "tags": ["pve"]}
            ]
        }))
        .unwrap();
        let a = &list.servers[0];
        let info = a.scum.clone().unwrap();
        assert_eq!((info.playstyle, info.wipe_date.as_deref(), info.loot, info.tags.clone()), (Some("pvpve"), Some("2026-11-29"), Some(3.0), vec!["roleplay"]));
        assert_eq!((a.port, a.query_port), (7042, 7042));
        assert_eq!(a.discord.as_ref().map(|d| (d.code.as_str(), d.name.as_deref())), Some(("abcDEF1", Some("Ribbon"))));
        let b = &list.servers[1];
        assert_eq!(b.scum.as_ref().map(|i| (i.playstyle, i.official)), Some((Some("pve"), Some(true))));
        assert!(b.discord.is_none());
        assert_eq!(
            ["RIBBON GAMING - PVPVE - 2x/3x LOOT", "[US] Astaroth PvE | 2x Loot", "LIFE PVP/PVPnoRAID", "RU/PVE+ PvP zones", "SCUM Server CN0002 2X"].map(playstyle_in_name),
            [Some("pvpve"), Some("pve"), Some("pvp"), Some("pvpve"), None]
        );
    }

    #[test]
    fn addresses_and_links() {
        assert_eq!(parse_address("139.28.17.146"), Some(("139.28.17.146".into(), 7002)));
        assert_eq!(parse_address(" 139.28.17.146:7042 "), Some(("139.28.17.146".into(), 7042)));
        assert_eq!(parse_address("192.168.0.2:7002"), None);
        assert_eq!(start_url(""), "steam://run/513710");
        assert_eq!(start_url("-nointro%20"), "steam://run/513710//-nointro");
    }
}
