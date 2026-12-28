//! Project Zomboid: server list, details and joining.
//!
//! The list comes from LauncherDB's public feed (`/v1/servers?game=pz`), with the GameHub service
//! (`/v1/games/pz/servers`, read from Steam's list) as the fallback. Both carry only public
//! dedicated servers: Steam also lists friends' games and games run from a player's own game
//! (tagged hidden / hosted), most of its ~17,000 entries.
//!
//! Steam's `gametype` is a ";"-separated row of words (";modded;closed;pvp;VERSION:42.23.0"):
//! modded / vanilla, pvp (absent: PvE), closed (whitelist only), VERSION:<build> (A2S's version
//! field always says 1.0.0.0). The live A2S rules add the description, the mod names and the
//! last wipe, with long values split over keys "name:1/3", "name:2/3" … (LauncherDB's probe of
//! Dec 2026, launcherdb/pz.py).
//!
//! The game downloads a server's Workshop mods itself when it joins, so GameHub only shows them.
//!
//! Joining: Project Zomboid reads `+connect <ip:port>` and `+password <pw>` from its start
//! parameters (pzwiki "Startup parameters"), so Steam starts it with those.

use crate::server_list::{self, is_public_ipv4, BrowseList, BrowseServer, Discord};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

pub const STEAM_APP_ID: u32 = 108600;
/// Default game port (and query port: the game answers A2S on it).
pub const DEFAULT_PORT: u16 = 16261;
/// Image name of the running game (64-bit Windows build).
pub const GAME_EXE: &str = "ProjectZomboid64.exe";
const MAX_SERVERS: usize = 50_000;
/// Regions of the GameHub service (by IP), as for DayZ.

/// What GameHub knows about a server besides name and players (`PzServerInfo` in packages/games,
/// plus what only the live A2S rules carry).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PzInfo {
    /// PvP on; false = PvE.
    pub pvp: Option<bool>,
    pub modded: Option<bool>,
    /// Whitelist only: only players with an account on the server get in.
    pub whitelist: Option<bool>,
    pub password: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mod_count: Option<u32>,
    /// Last wipe "YYYY-MM-DD", where known.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wipe_date: Option<String>,
    // --- live details only (A2S rules) ---
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// The mods' own names (not Workshop ids), as the server lists them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub mods: Vec<String>,
}

/// The flags and build of Steam's `gametype` (A2S keywords split at "," are joined first).
#[derive(Debug, Default, PartialEq)]
pub struct Keywords {
    pub pvp: Option<bool>,
    pub modded: Option<bool>,
    pub whitelist: Option<bool>,
    pub build: Option<String>,
    /// Friends' game or player-hosted: not a public dedicated server.
    pub left_out: bool,
}

fn is_build(v: &str) -> bool {
    let (nums, suffix) = match v.split_once('-') {
        Some((n, s)) => (n, Some(s)),
        None => (v, None),
    };
    let parts: Vec<&str> = nums.split('.').collect();
    (1..=4).contains(&parts.len())
        && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        && suffix.map_or(true, |s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'_'))
        && v.len() <= 32
}

pub fn parse_keywords(words: &[String]) -> Keywords {
    let joined = words.join(",");
    let list: Vec<&str> = joined.split([';', ',']).map(str::trim).filter(|w| !w.is_empty()).collect();
    let has = |k: &str| list.iter().any(|w| w.eq_ignore_ascii_case(k));
    let build = list.iter().find_map(|w| {
        let (k, v) = w.split_once(':')?;
        k.eq_ignore_ascii_case("version").then(|| v.trim()).filter(|v| is_build(v)).map(String::from)
    });
    let any = !list.is_empty();
    Keywords {
        pvp: any.then(|| has("pvp")),
        modded: if has("modded") { Some(true) } else if has("vanilla") { Some(false) } else { None },
        whitelist: any.then(|| has("closed")),
        build,
        left_out: has("hidden") || has("hosted"),
    }
}

/// "2026-11-29" when it is a date like that.
fn wipe_date(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?.trim();
    let b = s.as_bytes();
    let ok = b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    ok.then(|| s.to_string())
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

/// The service's `pz` object; the same fields straight on the server entry (LauncherDB) are read too.
fn info_from(o: &serde_json::Map<String, Value>) -> Option<PzInfo> {
    let inner = o.get("pz").and_then(Value::as_object);
    let get = |k: &str| inner.and_then(|i| i.get(k)).or_else(|| o.get(k));
    let flag = |k: &str| get(k).and_then(Value::as_bool);
    let info = PzInfo {
        pvp: flag("pvp"),
        modded: flag("modded"),
        whitelist: flag("whitelist"),
        password: flag("password").or_else(|| flag("passwordProtected")),
        mod_count: get("modCount").and_then(Value::as_u64).filter(|n| *n <= 10_000).map(|n| n as u32),
        wipe_date: wipe_date(get("wipeDate")),
        description: None,
        mods: Vec::new(),
    };
    (info != PzInfo::default()).then_some(info)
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
        version: truncate(o.get("version").and_then(Value::as_str).unwrap_or("").trim(), 32),
        modded: info.as_ref().and_then(|i| i.modded).unwrap_or(false),
        mod_count: info.as_ref().and_then(|i| i.mod_count).map(|n| n as usize),
        missing_mods: None,
        missing_bytes: None,
        discord: discord(o.get("discord")),
        mod_ids: None,
        password_protected: info.as_ref().and_then(|i| i.password),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        region: o.get("region").and_then(server_list::region),
        country: None,
        list_id: server_list::list_id(o.get("id")),
        restart: server_list::restart_plan(o.get("restartEveryMin"), o.get("nextRestartAt")),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust: None,
        seven_days: None,
        scum: None,
        pz: info,
        ark: None,
    })
}

/// LauncherDB's `/v1/servers?game=pz` or `/v1/games/pz/servers` → browse rows; entries that do not check out are left out.
pub fn parse_list(raw: &Value) -> Result<BrowseList, String> {
    let body = raw.as_object().ok_or("Server list has an unexpected format")?;
    let entries = body.get("servers").and_then(Value::as_array).ok_or("Server list has an unexpected format")?;
    if body.get("game").and_then(Value::as_str) != Some("pz") {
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

/// `ip[:port]` of a public server (16261 when no port is given).
pub fn parse_address(address: &str) -> Option<(String, u16)> {
    let t = address.trim();
    let (host, port) = match t.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().ok().filter(|p| *p > 0)?),
        None => (t, DEFAULT_PORT),
    };
    is_public_ipv4(host).then(|| (host.to_string(), port))
}

// --- live queries ---

/// Text markup of the in-game browser ("<RGB:1,0,0>", "<SIZE:large>", "<LINE>" …) taken out; a
/// literal `\n` (as server.ini stores line breaks) becomes a line break.
fn clean_description(text: &str) -> String {
    let text = text.replace("\\r\\n", "\n").replace("\\n", "\n");
    let mut out = String::new();
    let mut rest = text.as_str();
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        match after.find('>') {
            Some(end) if end <= 40 && after[1..end].chars().all(|c| c.is_ascii_alphanumeric() || ":,._- ".contains(c)) => {
                let tag = after[1..end].split(':').next().unwrap_or("").to_ascii_uppercase();
                out.push_str(if tag == "LINE" || tag == "BR" { "\n" } else { " " });
                rest = &after[end + 1..];
            }
            _ => {
                out.push('<');
                rest = &after[1..];
            }
        }
    }
    out.push_str(rest);
    let lines: Vec<String> = out.lines().map(|l| l.split_whitespace().collect::<Vec<_>>().join(" ")).collect();
    let mut joined = lines.join("\n");
    while joined.contains("\n\n\n") {
        joined = joined.replace("\n\n\n", "\n\n");
    }
    joined.trim().to_string()
}

/// A2S rules as one map: "description:1/2" and "description:2/2" joined into "description".
pub fn decode_rules(rules: &[(Vec<u8>, Vec<u8>)]) -> BTreeMap<String, String> {
    let mut plain = BTreeMap::new();
    let mut parts: BTreeMap<String, BTreeMap<u32, String>> = BTreeMap::new();
    for (k, v) in rules {
        let key = String::from_utf8_lossy(k).trim().to_string();
        let val = String::from_utf8_lossy(v).into_owned();
        if key.is_empty() {
            continue;
        }
        let split = key.rsplit_once(':').and_then(|(name, n)| {
            let (i, total) = n.split_once('/')?;
            Some((name.to_string(), i.parse::<u32>().ok()?, total.parse::<u32>().ok()?))
        });
        match split {
            Some((name, i, _)) => {
                parts.entry(name).or_default().insert(i, val);
            }
            None => {
                plain.insert(key, val.trim().to_string());
            }
        }
    }
    for (name, ps) in parts {
        let joined: String = ps.into_values().collect();
        if !joined.trim().is_empty() || plain.get(&name).map_or(true, |v| v.is_empty()) {
            plain.insert(name, joined.trim().to_string());
        }
    }
    plain
}

/// "YYYY-MM-DD" of a day count since 1970-01-01 (Howard Hinnant's civil_from_days).
fn ymd(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// What the live rules tell, on top of the keywords.
pub fn info_from_rules(keywords: &Keywords, rules: &BTreeMap<String, String>, password: bool) -> PzInfo {
    let flag = |k: &str| rules.get(k).map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"));
    let mods: Vec<String> = rules.get("mods").map(|m| m.split(';').map(|s| truncate(s.trim(), 100)).filter(|s| !s.is_empty()).take(500).collect()).unwrap_or_default();
    let mod_count = rules.get("modCount").and_then(|v| v.trim().parse::<u32>().ok()).filter(|n| *n <= 10_000).or((!mods.is_empty()).then_some(mods.len() as u32));
    let wipe_date = rules
        .get("lastWipe")
        .and_then(|v| v.trim().parse::<i64>().ok())
        .filter(|t| (1_000_000_000..4_000_000_000).contains(t))
        .map(|t| ymd(t.div_euclid(86_400)));
    let description = rules.get("description").map(|d| truncate(&clean_description(d), 4000)).filter(|d| !d.is_empty());
    PzInfo {
        pvp: keywords.pvp.or_else(|| flag("pvp")),
        modded: keywords.modded.or(mod_count.map(|n| n > 0)),
        whitelist: keywords.whitelist.or_else(|| flag("open").map(|open| !open)),
        password: Some(password),
        mod_count,
        wipe_date,
        description,
        mods,
    }
}

pub struct Answer {
    pub info: crate::a2s::ServerInfo,
    pub query_port: u16,
    pub pz: PzInfo,
    /// The real build from the keywords ("42.13.1"), where it is there.
    pub build: Option<String>,
    pub ms: u64,
}

/// Likely query ports: the one the list knows first, then the game port (Project Zomboid answers there).
fn query_ports(game_port: u16, known: Option<u16>) -> Vec<u16> {
    let mut out = Vec::new();
    for p in [known, Some(game_port)].into_iter().flatten() {
        if p > 0 && !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

/// Asks the server over A2S (info, then with `with_rules` the rules) on its likely query ports.
pub async fn query(host: &str, game_port: u16, known: Option<u16>, timeout: Duration, with_rules: bool) -> Option<Answer> {
    for qp in query_ports(game_port, known) {
        let started = std::time::Instant::now();
        let Ok(info) = crate::a2s::query_info(host, qp, timeout).await else { continue };
        let ms = started.elapsed().as_millis() as u64;
        let keywords = parse_keywords(&info.keywords);
        let mut rules = BTreeMap::new();
        if with_rules {
            if let Ok(addr) = crate::a2s::resolve(host, qp).await {
                if let Ok(payload) = crate::a2s::request(addr, crate::a2s::A2S_RULES, timeout).await {
                    if let Ok(raw) = crate::a2s::parse_rules(&payload) {
                        rules = decode_rules(&raw);
                    }
                }
            }
        }
        let pz = info_from_rules(&keywords, &rules, info.password_protected);
        let build = keywords.build.or_else(|| rules.get("version").map(|v| v.trim().to_string()).filter(|v| is_build(v)));
        return Some(Answer { info, query_port: qp, pz, build, ms });
    }
    None
}

/// Steam link that joins a server. Not running: Steam starts the game with `+connect` (and
/// `+password`); `extra` = the player's launch parameters, ready for the link. Running: Steam
/// hands the server to the game (`steam://connect`).
pub fn join_url(host: &str, port: u16, game_running: bool, password: Option<&str>, extra: &str) -> String {
    let pw = password.map(str::trim).filter(|p| !p.is_empty()).map(crate::percent_encode);
    if game_running {
        return match pw {
            Some(pw) => format!("steam://connect/{host}:{port}/{pw}"),
            None => format!("steam://connect/{host}:{port}"),
        };
    }
    match pw {
        Some(pw) => format!("steam://run/{STEAM_APP_ID}//{extra}+connect%20{host}:{port}%20+password%20{pw}"),
        None => format!("steam://run/{STEAM_APP_ID}//{extra}+connect%20{host}:{port}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn words(s: &str) -> Vec<String> {
        s.split(',').map(String::from).collect()
    }

    #[test]
    fn reads_the_keywords() {
        let k = parse_keywords(&words(";modded;closed;pvp;VERSION:42.23.0"));
        assert_eq!(k, Keywords { pvp: Some(true), modded: Some(true), whitelist: Some(true), build: Some("42.23.0".into()), left_out: false });
        let v = parse_keywords(&words(";vanilla;VERSION:41.78.16"));
        assert_eq!((v.pvp, v.modded, v.whitelist, v.build.as_deref()), (Some(false), Some(false), Some(false), Some("41.78.16")));
        assert!(parse_keywords(&words("hidden;hosted;vanilla;VERSION:42.23.0")).left_out);
        assert_eq!(parse_keywords(&words(";modded;VERSION:42.0.0-RC4")).build.as_deref(), Some("42.0.0-RC4"));
        assert_eq!(parse_keywords(&words(";modded;VERSION:junk!")).build, None);
        assert_eq!(parse_keywords(&[]), Keywords::default());
    }

    #[test]
    fn reads_the_lists() {
        let list = parse_list(&json!({
            "game": "pz",
            "generatedAt": 5,
            "source": "LauncherDB",
            "servers": [
                {"id": 1, "address": "1.2.3.4:16261", "queryPort": 16261, "name": " Knox Survivors ", "map": "Muldraugh, KY", "players": 14, "maxPlayers": 32,
                 "version": "42.13.1", "region": "us-west", "passwordProtected": false, "pvp": false, "modded": true, "whitelist": true, "modCount": 12,
                 "wipeDate": "2026-12-01", "discord": {"code": "knox", "name": null}, "tags": ["b42"]},
                {"address": "5.6.7.8:16261", "queryPort": 16262, "name": "Vanilla", "map": "Muldraugh, KY", "players": 3, "maxPlayers": 16, "version": "41.78.16",
                 "pz": {"pvp": true, "modded": false, "whitelist": false, "password": null}},
                {"address": "10.0.0.1:16261", "name": "LAN", "players": 1, "maxPlayers": 10},
                {"address": "1.2.3.4:16261", "name": "duplicate", "players": 1, "maxPlayers": 10}
            ]
        }))
        .unwrap();
        assert_eq!(list.servers.len(), 2);
        let a = &list.servers[0];
        assert_eq!((a.name.as_str(), a.version.as_str(), a.query_port, a.mod_count, a.modded), ("Knox Survivors", "42.13.1", 16261, Some(12), true));
        assert_eq!(a.pz.as_ref().map(|i| (i.pvp, i.whitelist, i.password, i.wipe_date.as_deref())), Some((Some(false), Some(true), Some(false), Some("2026-12-01"))));
        assert_eq!(a.discord.as_ref().map(|d| d.code.as_str()), Some("knox"));
        let b = &list.servers[1];
        assert_eq!((b.query_port, b.password_protected), (16262, None));
        assert_eq!(b.pz.as_ref().map(|i| (i.pvp, i.modded)), Some((Some(true), Some(false))));
        assert!(parse_list(&json!({"game": "scum", "servers": []})).is_err());
    }

    #[test]
    fn reads_the_rules() {
        let raw: Vec<(Vec<u8>, Vec<u8>)> = [
            ("modCount", "3"),
            ("open", "0"),
            ("pvp", "0"),
            ("version", "42.23.0"),
            ("lastWipe", "1796781212"),
            ("mods", ""),
            ("mods:1/1", "TchernoLib;ElyonLib;NeatUI_Framework"),
            ("description:2/2", "<LINE> Join discord.gg/zomb1e <RGB:1,1,1>now"),
            ("description:1/2", "<SIZE:large><RGB:1,0.8,0.8>Knox  Survivors"),
        ]
        .iter()
        .map(|(k, v)| (k.as_bytes().to_vec(), v.as_bytes().to_vec()))
        .collect();
        let rules = decode_rules(&raw);
        assert_eq!(rules.get("mods").map(String::as_str), Some("TchernoLib;ElyonLib;NeatUI_Framework"));
        let info = info_from_rules(&Keywords::default(), &rules, false);
        assert_eq!(info.description.as_deref(), Some("Knox Survivors\nJoin discord.gg/zomb1e now"));
        assert_eq!((info.pvp, info.modded, info.whitelist, info.mod_count), (Some(false), Some(true), Some(true), Some(3)));
        assert_eq!(info.mods, vec!["TchernoLib", "ElyonLib", "NeatUI_Framework"]);
        assert_eq!(info.wipe_date.as_deref(), Some("2026-12-09"));
        assert_eq!((ymd(0), ymd(20_801), ymd(-1)), ("1970-01-01".into(), "2026-12-14".to_string(), "1969-12-31".to_string()));
        assert_eq!(clean_description("a < b and <c> stays"), "a < b and stays");
        assert_eq!(clean_description("No password.\\nPvP\\r\\n4x XP"), "No password.\nPvP\n4x XP");
    }

    #[test]
    fn addresses_and_links() {
        assert_eq!(parse_address("1.2.3.4"), Some(("1.2.3.4".into(), 16261)));
        assert_eq!(parse_address(" 1.2.3.4:16300 "), Some(("1.2.3.4".into(), 16300)));
        assert_eq!(parse_address("192.168.0.2:16261"), None);
        assert_eq!(join_url("1.2.3.4", 16261, false, None, ""), "steam://run/108600//+connect%201.2.3.4:16261");
        assert_eq!(join_url("1.2.3.4", 16261, false, Some("a b"), "-nosound%20"), "steam://run/108600//-nosound%20+connect%201.2.3.4:16261%20+password%20a%20b");
        assert_eq!(join_url("1.2.3.4", 16261, true, Some(" "), ""), "steam://connect/1.2.3.4:16261");
        assert_eq!(join_url("1.2.3.4", 16261, true, Some("pw"), ""), "steam://connect/1.2.3.4:16261/pw");
    }
}
