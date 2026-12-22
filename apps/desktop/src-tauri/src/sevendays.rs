//! 7 Days to Die: server list, live queries and joining.
//!
//! Like Rust, 7 Days to Die needs nothing from GameHub before joining. The list comes from the
//! GameHub service (`/v1/games/7dtd/servers`), which reads each server's settings out of the Steam
//! list (see packages/games/src/sevendays.ts, decoded the same way here). Details are asked live:
//! A2S info plus the A2S rules, where the game spells out every setting by name. Joining hands
//! `steam://connect/<ip>:<port>` to Steam, which starts the game and connects.

use crate::server_list::{self, is_public_ipv4, BrowseList, BrowseServer};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::time::Duration;

pub const STEAM_APP_ID: u32 = 251570;
/// The game's default port; the Steam query port is the same port.
pub const DEFAULT_GAME_PORT: u16 = 26900;
const MAX_SERVERS: usize = 50_000;
const TICKS_PER_DAY: i64 = 24_000;
/// Regions of the GameHub service (by IP), as for DayZ.

/// What GameHub knows about a server's settings (`SevenDaysServerInfo` in packages/games, plus the
/// texts only the live A2S rules carry).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SevenDaysInfo {
    /// In-game day the world is on (1 = fresh world).
    pub day: Option<u32>,
    pub hour: Option<u32>,
    /// 0 = no killing (PvE), 1 = allies only, 2 = strangers only, 3 = everyone.
    pub killing_mode: Option<u8>,
    pub blood_moon_every: Option<u32>,
    /// Percent; 100 = default.
    pub xp: Option<u32>,
    pub loot: Option<u32>,
    /// Real minutes per in-game day.
    pub day_length: Option<u32>,
    pub world_size: Option<u32>,
    pub land_claims: Option<u32>,
    pub max_zombies: Option<u32>,
    pub eac: Option<bool>,
    pub password: Option<bool>,
    // --- live details only (A2S rules) ---
    #[serde(skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// The region the server names itself ("Europe", "NorthAmericaEast" …).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub website: Option<String>,
    /// Players need mods on their own PC (most modded servers run server-side mods only).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requires_mod: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub crossplay: Option<bool>,
    /// 0 = nothing, 1 = everything, 2 = toolbelt only, 3 = backpack only, 4 = delete all.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drop_on_death: Option<u8>,
    /// The game's own version text ("V.3.50.16").
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_version: Option<String>,
}

// --- Steam list `gametype` (same reading as packages/games/src/sevendays.ts) ---

const F_DAY_LENGTH: usize = 0;
const F_KILLING: usize = 6;
const F_TIME: usize = 7;
const F_LOOT: usize = 10;
const F_ZOMBIES: usize = 12;
const F_CLAIMS: usize = 13;
const F_XP: usize = 27;
const F_BLOOD_MOON: usize = 31;
const F_PORT: usize = 36;
const F_MAX_PLAYERS: usize = 39;
const F_WORLD: usize = 40;
const F_FLAGS: usize = 45;
const FLAG_PASSWORD: u64 = 1 << 7;
const FLAG_EAC: u64 = 1 << 9;

fn base64_bytes(text: &str) -> Option<Vec<u8>> {
    let text = text.trim().trim_end_matches('=');
    if text.is_empty() || text.len() > 512 {
        return None;
    }
    let value = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in text.bytes() {
        acc = (acc << 6) | value(c)?;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

/// The row of numbers: signed values, and each one's plain 7-bit value (for the flag bits).
pub fn decode_row(gametype: &str) -> Option<(Vec<i64>, Vec<u64>)> {
    let bytes = base64_bytes(gametype)?;
    let (mut values, mut raw) = (Vec::new(), Vec::new());
    let mut i = 0;
    while i < bytes.len() {
        let mut b = bytes[i];
        i += 1;
        let negative = b & 0x40 != 0;
        let mut value = (b & 0x3f) as i64;
        let mut raw_value = (b & 0x7f) as u64;
        let (mut shift, mut raw_shift) = (6u32, 7u32);
        while b & 0x80 != 0 {
            if i >= bytes.len() || shift > 34 {
                return None;
            }
            b = bytes[i];
            i += 1;
            value |= ((b & 0x7f) as i64) << shift;
            raw_value |= ((b & 0x7f) as u64) << raw_shift;
            shift += 7;
            raw_shift += 7;
        }
        values.push(if negative { -value } else { value });
        raw.push(raw_value);
    }
    Some((values, raw))
}

fn within(v: Option<&i64>, min: i64, max: i64) -> Option<u32> {
    v.copied().filter(|v| (min..=max).contains(v)).map(|v| v as u32)
}

fn day_and_hour(time: i64) -> (u32, u32) {
    ((time / TICKS_PER_DAY + 1) as u32, ((time % TICKS_PER_DAY) / 1000) as u32)
}

/// Settings from the Steam `gametype` (A2S keywords). `game_port` and `max_players` anchor the
/// row (V 2.x writes one extra number in front); None when it does not line up.
pub fn parse_tags(keywords: &[String], game_port: u16, max_players: u32) -> Option<SevenDaysInfo> {
    let (v, raw) = decode_row(&keywords.join(","))?;
    let offset = (0..4).find(|o| v.get(F_PORT + o) == Some(&(game_port as i64)) && v.get(F_MAX_PLAYERS + o) == Some(&(max_players as i64)))?;
    let at = |f: usize| v.get(f + offset);
    let time = at(F_TIME).copied().filter(|t| (0..=10_000_000_000).contains(t));
    // Flag bits checked against A2S rules on V 3.x rows (46 numbers) and V 2.x rows (one more in front).
    let flags = (v.len() == 46 + offset).then(|| raw[F_FLAGS + offset]);
    Some(SevenDaysInfo {
        day: time.map(|t| day_and_hour(t).0),
        hour: time.map(|t| day_and_hour(t).1),
        killing_mode: within(at(F_KILLING), 0, 3).map(|k| k as u8),
        blood_moon_every: within(at(F_BLOOD_MOON), 0, 1000),
        xp: within(at(F_XP), 1, 100_000),
        loot: within(at(F_LOOT), 1, 100_000),
        day_length: within(at(F_DAY_LENGTH), 1, 10_000),
        world_size: within(at(F_WORLD), 1024, 100_000),
        land_claims: within(at(F_CLAIMS), 0, 10_000),
        max_zombies: within(at(F_ZOMBIES), 0, 100_000),
        eac: flags.map(|f| f & FLAG_EAC != 0),
        password: flags.map(|f| f & FLAG_PASSWORD != 0),
        ..Default::default()
    })
}

/// "01.03.50" (Steam) → "3.5", "01.02.06" → "2.6" (like sevenDaysVersion in packages/games).
pub fn display_version(steam: &str) -> String {
    let parts: Vec<&str> = steam.trim().split('.').collect();
    let num = |s: &str| (!s.is_empty() && s.len() <= 2 && s.bytes().all(|b| b.is_ascii_digit())).then(|| s.parse::<u32>().ok()).flatten();
    match parts.as_slice() {
        [a, b, c] if num(a).is_some() => match (num(b), num(c)) {
            (Some(major), Some(minor)) => format!("{major}.{}", if minor >= 10 && minor % 10 == 0 { minor / 10 } else { minor }),
            _ => steam.trim().to_string(),
        },
        _ => steam.trim().to_string(),
    }
}

// --- A2S rules (live details) ---

/// Drops the game's colour codes (`[FF1744]`, `[-]`) and turns written `\n` into line breaks.
fn clean_text(s: &str, max: usize) -> String {
    let mut out = String::new();
    let mut rest = s.replace("\\n", "\n");
    while let Some(start) = rest.find('[') {
        let tail = &rest[start + 1..];
        let end = tail.find(']');
        let is_code = end.is_some_and(|e| {
            let inner = &tail[..e];
            inner == "-" || (inner.len() == 6 && inner.bytes().all(|b| b.is_ascii_hexdigit()))
        });
        if is_code {
            out.push_str(&rest[..start]);
            rest = tail[end.unwrap() + 1..].to_string();
        } else {
            out.push_str(&rest[..=start]);
            rest = tail.to_string();
        }
    }
    out.push_str(&rest);
    let lines: Vec<&str> = out.lines().map(str::trim_end).collect();
    let text = lines.join("\n").trim().to_string();
    text.chars().take(max).collect()
}

/// Every setting the server spells out in its A2S rules.
pub fn rules_info(rules: &[(Vec<u8>, Vec<u8>)]) -> SevenDaysInfo {
    let map: HashMap<String, String> = rules.iter().map(|(k, v)| (String::from_utf8_lossy(k).into_owned(), String::from_utf8_lossy(v).into_owned())).collect();
    let int = |k: &str| map.get(k).and_then(|v| v.trim().parse::<i64>().ok());
    let num = |k: &str, min: i64, max: i64| int(k).filter(|v| (min..=max).contains(v)).map(|v| v as u32);
    let flag = |k: &str| match map.get(k).map(|v| v.trim()) {
        Some("True") => Some(true),
        Some("False") => Some(false),
        _ => None,
    };
    let text = |k: &str, max: usize| map.get(k).map(|v| clean_text(v, max)).filter(|v| !v.is_empty());
    let time = int("CurrentServerTime").filter(|t| (0..=10_000_000_000).contains(t));
    let website = text("ServerWebsiteURL", 200).filter(|u| u.starts_with("https://") || u.starts_with("http://"));
    SevenDaysInfo {
        day: time.map(|t| day_and_hour(t).0),
        hour: time.map(|t| day_and_hour(t).1),
        killing_mode: num("PlayerKillingMode", 0, 3).map(|k| k as u8),
        blood_moon_every: num("BloodMoonFrequency", 0, 1000),
        xp: num("XPMultiplier", 1, 100_000),
        loot: num("LootAbundance", 1, 100_000),
        day_length: num("DayNightLength", 1, 10_000),
        world_size: num("WorldSize", 1024, 100_000),
        land_claims: num("LandClaimCount", 0, 10_000),
        max_zombies: num("MaxSpawnedZombies", 0, 100_000),
        eac: flag("EACEnabled"),
        password: flag("IsPasswordProtected"),
        language: text("Language", 60),
        server_region: text("Region", 40),
        description: text("ServerDescription", 1200),
        website,
        requires_mod: flag("RequiresMod"),
        crossplay: flag("AllowCrossplay"),
        drop_on_death: num("DropOnDeath", 0, 4).map(|d| d as u8),
        server_version: text("ServerVersion", 32),
    }
}

// --- the service's list ---

fn info_from_value(v: &Value) -> Option<SevenDaysInfo> {
    let o = v.as_object()?;
    let num = |k: &str, max: f64| o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite() && *n >= 0.0 && *n <= max).map(|n| n as u32);
    let flag = |k: &str| o.get(k).and_then(Value::as_bool);
    Some(SevenDaysInfo {
        day: num("day", 1e7),
        hour: num("hour", 23.0),
        killing_mode: num("killingMode", 3.0).map(|k| k as u8),
        blood_moon_every: num("bloodMoonEvery", 1000.0),
        xp: num("xp", 100_000.0),
        loot: num("loot", 100_000.0),
        day_length: num("dayLength", 10_000.0),
        world_size: num("worldSize", 100_000.0),
        land_claims: num("landClaims", 10_000.0),
        max_zombies: num("maxZombies", 100_000.0),
        eac: flag("eac"),
        password: flag("password"),
        ..Default::default()
    })
}

fn truncate(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

fn row(v: &Value) -> Option<BrowseServer> {
    let o = v.as_object()?;
    let address = o.get("address")?.as_str()?;
    let (host, port) = address.rsplit_once(':')?;
    let port: u16 = port.parse().ok().filter(|p| *p >= 1)?;
    if address.len() > 21 || !is_public_ipv4(host) {
        return None;
    }
    let query_port = o.get("queryPort")?.as_u64().filter(|p| (1..=65535).contains(p))? as u16;
    let count = |k: &str| o.get(k).and_then(Value::as_u64).filter(|n| *n <= 10_000).map(|n| n as u32);
    let info = with_feed_fields(o.get("sevenDays").and_then(info_from_value), o);
    Some(BrowseServer {
        address: address.to_string(),
        host: host.to_string(),
        port,
        query_port,
        name: truncate(o.get("name")?.as_str()?, 256),
        map: truncate(o.get("map").and_then(Value::as_str).unwrap_or(""), 64),
        players: count("players")?,
        max_players: count("maxPlayers")?,
        queue: None,
        perspective: None,
        game_time: None,
        version: truncate(&display_version(o.get("version").and_then(Value::as_str).unwrap_or("")), 32),
        modded: o.get("modded").and_then(Value::as_bool).unwrap_or(false),
        mod_count: None,
        missing_mods: None,
        missing_bytes: None,
        discord: server_list::discord_of(o.get("discord")),
        mod_ids: None,
        password_protected: o.get("passwordProtected").and_then(Value::as_bool).or_else(|| info.as_ref().and_then(|i| i.password)),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        region: o.get("region").and_then(server_list::region),
        list_id: server_list::list_id(o.get("id")),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust: None,
        seven_days: info,
        scum: None,
        pz: None,
        ark: None,
    })
}

/// LauncherDB's feed names only who may kill whom and EAC, straight on the server entry.
fn with_feed_fields(info: Option<SevenDaysInfo>, o: &serde_json::Map<String, Value>) -> Option<SevenDaysInfo> {
    let killing_mode = match o.get("pvpMode").and_then(Value::as_str) {
        Some("no_killing") => Some(0),
        Some("allies_only") => Some(1),
        Some("strangers_only") => Some(2),
        Some("everyone") => Some(3),
        _ => None,
    };
    let eac = o.get("eac").and_then(Value::as_bool);
    if info.is_none() && killing_mode.is_none() && eac.is_none() {
        return None;
    }
    let mut info = info.unwrap_or_default();
    info.killing_mode = info.killing_mode.or(killing_mode);
    info.eac = info.eac.or(eac);
    Some(info)
}

/// Adds the settings LauncherDB's feed lacks (day, XP, loot, blood moon …) from a list that has
/// them: the GameHub service's, which reads them from Steam for servers with players.
pub fn add_settings(list: &mut BrowseList, from: &BrowseList) {
    let known: HashMap<&str, &SevenDaysInfo> = from.servers.iter().filter_map(|s| s.seven_days.as_ref().map(|i| (s.address.as_str(), i))).collect();
    for s in &mut list.servers {
        let Some(k) = known.get(s.address.as_str()) else { continue };
        let own = s.seven_days.take().unwrap_or_default();
        s.seven_days = Some(SevenDaysInfo {
            day: own.day.or(k.day),
            hour: own.hour.or(k.hour),
            killing_mode: own.killing_mode.or(k.killing_mode),
            blood_moon_every: own.blood_moon_every.or(k.blood_moon_every),
            xp: own.xp.or(k.xp),
            loot: own.loot.or(k.loot),
            day_length: own.day_length.or(k.day_length),
            world_size: own.world_size.or(k.world_size),
            land_claims: own.land_claims.or(k.land_claims),
            max_zombies: own.max_zombies.or(k.max_zombies),
            eac: own.eac.or(k.eac),
            password: own.password.or(k.password),
            ..own
        });
    }
}

/// LauncherDB's `/v1/servers?game=7dtd` or `/v1/games/7dtd/servers` → browse rows; entries that do not check out are left out.
pub fn parse_list(raw: &Value) -> Result<BrowseList, String> {
    let body = raw.as_object().ok_or("Server list has an unexpected format")?;
    let entries = body.get("servers").and_then(Value::as_array).ok_or("Server list has an unexpected format")?;
    if body.get("game").and_then(Value::as_str) != Some("7dtd") {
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

// --- live queries ---

/// Likely query ports: the one the list knows first, then the game port (7 Days to Die answers there).
pub fn query_ports(game_port: u16, known: Option<u16>) -> Vec<u16> {
    let mut out = Vec::new();
    for p in [known, Some(game_port), game_port.checked_add(1)].into_iter().flatten() {
        if p > 0 && !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

pub struct Answer {
    pub info: crate::a2s::ServerInfo,
    pub query_port: u16,
    /// From the A2S rules when the server sent them, else from its keywords; None when neither worked.
    pub settings: Option<SevenDaysInfo>,
    pub ms: u64,
}

/// Asks the server over A2S (info, then rules for the settings) on its likely query ports.
pub async fn query(host: &str, game_port: u16, known: Option<u16>, timeout: Duration, with_rules: bool) -> Option<Answer> {
    for qp in query_ports(game_port, known) {
        let started = std::time::Instant::now();
        let Ok(info) = crate::a2s::query_info(host, qp, timeout).await else { continue };
        let ms = started.elapsed().as_millis() as u64;
        let mut settings = None;
        if with_rules {
            if let Ok(addr) = crate::a2s::resolve(host, qp).await {
                if let Ok(payload) = crate::a2s::request(addr, crate::a2s::A2S_RULES, timeout).await {
                    if let Ok(rules) = crate::a2s::parse_rules(&payload) {
                        if rules.len() > 5 {
                            settings = Some(rules_info(&rules));
                        }
                    }
                }
            }
        }
        if settings.is_none() {
            settings = parse_tags(&info.keywords, game_port, info.max_players.into());
        }
        return Some(Answer { info, query_port: qp, settings, ms });
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const VORTEX: &str = "PAIDAAwAALKvsAMSA6QBB4ACAzQeAgAAIKQBAAADAgQAiwGkAaQBpAEHAAFBAJSkAxIYKoCAAQcFMhSTHA==";
    const PASSWORD_PVP: &str = "PAADAAgAAre9pAISA6QBB4ABBSkHAAQEHqgPAgEDAwQEpAGWAqQBpAEHAAEtAJSkAw8FFIBgDgSWAjzTEQ==";
    const V26: &str = "A7gBAQMAEAAAq7WpARIApAEegAEFKQcABAQypAEAAAICAwCkAaQBpAGkAQoACC0AmqUDGwMegIABQQgypAGTEQ==";

    #[test]
    fn reads_the_steam_settings() {
        let i = parse_tags(&[VORTEX.to_string()], 26900, 42).unwrap();
        assert_eq!((i.day, i.hour, i.killing_mode, i.xp, i.loot), (Some(148), Some(14), Some(0), Some(75), Some(100)));
        assert_eq!((i.blood_moon_every, i.day_length, i.world_size, i.land_claims), (Some(7), Some(60), Some(8192), Some(3)));
        assert_eq!((i.eac, i.password), (Some(true), Some(false)));
        let p = parse_tags(&[PASSWORD_PVP.to_string()], 26900, 20).unwrap();
        assert_eq!((p.killing_mode, p.eac, p.password), (Some(2), Some(false), Some(true)));
        let old = parse_tags(&[V26.to_string()], 26970, 30).unwrap();
        assert_eq!((old.day, old.blood_moon_every, old.day_length), (Some(58), Some(10), Some(120)));
        assert_eq!((old.eac, old.password), (Some(false), Some(true)));
        assert!(parse_tags(&[VORTEX.to_string()], 26901, 42).is_none());
        assert!(parse_tags(&["nope!".to_string()], 26900, 42).is_none());
    }

    #[test]
    fn reads_launcherdb_and_adds_the_settings() {
        let mut list = parse_list(&serde_json::json!({
            "game": "7dtd", "generatedAt": 1, "source": "LauncherDB",
            "servers": [
                {"id": 5904, "address": "109.195.37.13:26900", "queryPort": 26900, "name": "A", "map": "Navezgane", "players": 37, "maxPlayers": 200, "version": "01.03.50", "region": "ru",
                 "passwordProtected": true, "discord": {"code": "abc", "name": "A", "members": 5, "online": 1}, "difficulty": -1, "pvpMode": "strangers_only", "eac": false, "crossplay": false, "modded": true},
                {"id": 5905, "address": "109.195.37.14:26900", "queryPort": 26900, "name": "B", "map": "", "players": 0, "maxPlayers": 8, "version": "01.02.06", "region": null,
                 "passwordProtected": false, "difficulty": null, "pvpMode": null, "eac": null, "modded": null}
            ]
        }))
        .unwrap();
        let service = parse_list(&serde_json::json!({
            "game": "7dtd",
            "servers": [{"address": "109.195.37.13:26900", "queryPort": 26900, "name": "A", "map": "", "players": 37, "maxPlayers": 200, "version": "3.5",
                "sevenDays": {"day": 12, "hour": 4, "killingMode": 0, "xp": 200, "loot": 100, "bloodMoonEvery": 7, "eac": true}}]
        }))
        .unwrap();
        assert_eq!((list.servers[0].list_id, list.servers[0].version.as_str(), list.servers[0].modded, list.servers[0].password_protected), (Some(5904), "3.5", true, Some(true)));
        assert!(list.servers[1].seven_days.is_none());
        add_settings(&mut list, &service);
        let info = list.servers[0].seven_days.as_ref().unwrap();
        // The feed's own fields win, the rest comes from the service.
        assert_eq!((info.killing_mode, info.eac, info.day, info.xp, info.blood_moon_every), (Some(2), Some(false), Some(12), Some(200), Some(7)));
        assert!(list.servers[1].seven_days.is_none());
    }

    #[test]
    fn shows_versions_like_the_game() {
        assert_eq!(display_version("01.03.50"), "3.5");
        assert_eq!(display_version("01.02.06"), "2.6");
        assert_eq!(display_version("V.3.50.16"), "V.3.50.16");
    }

    #[test]
    fn reads_the_rules() {
        let r = |k: &str, v: &str| (k.as_bytes().to_vec(), v.as_bytes().to_vec());
        let rules = vec![
            r("CurrentServerTime", "3543274"),
            r("PlayerKillingMode", "3"),
            r("XPMultiplier", "200"),
            r("EACEnabled", "False"),
            r("Language", "German"),
            r("ServerDescription", "[FF1744]VORTEX[-]\\n  [00E5FF]PvE | TP[-]\\n"),
            r("ServerWebsiteURL", "javascript:alert(1)"),
            r("RequiresMod", "True"),
        ];
        let i = rules_info(&rules);
        assert_eq!((i.day, i.killing_mode, i.xp, i.eac), (Some(148), Some(3), Some(200), Some(false)));
        assert_eq!(i.description.as_deref(), Some("VORTEX\n  PvE | TP"));
        assert_eq!(i.language.as_deref(), Some("German"));
        assert_eq!(i.website, None);
        assert_eq!(i.requires_mod, Some(true));
        assert_eq!(clean_text("[b]old[/b] [12345G]", 100), "[b]old[/b] [12345G]");
    }

    #[test]
    fn parses_the_service_list() {
        let raw = json!({
            "game": "7dtd",
            "generatedAt": 5,
            "servers": [
                {"address":"1.2.3.4:26900","queryPort":26900,"name":"A","map":"Navezgane","players":12,"maxPlayers":40,"version":"3.5","lastPopulated":1,"region":"eu",
                 "sevenDays":{"day":148,"hour":14,"killingMode":0,"bloodMoonEvery":7,"xp":75,"loot":100,"dayLength":60,"worldSize":8192,"landClaims":3,"maxZombies":128,"eac":true,"password":false}},
                {"address":"10.0.0.2:26900","queryPort":26900,"name":"LAN","map":"x","players":1,"maxPlayers":10,"version":"1"},
                {"address":"5.6.7.8:26900","queryPort":26900,"name":"bad","map":"x","players":1,"maxPlayers":10,"version":"1","region":"mars","sevenDays":null}
            ]
        });
        let list = parse_list(&raw).unwrap();
        assert_eq!(list.servers.len(), 2);
        let s = &list.servers[0];
        assert_eq!((s.region.as_deref(), s.password_protected), (Some("eu"), Some(false)));
        assert_eq!(s.seven_days.as_ref().unwrap().xp, Some(75));
        assert_eq!((list.servers[1].region.as_deref(), list.servers[1].seven_days.is_none()), (None, true));
        assert!(parse_list(&json!({"game":"rust","servers":[]})).is_err());
    }

    #[test]
    fn tries_likely_query_ports() {
        assert_eq!(query_ports(26900, None), vec![26900, 26901]);
        assert_eq!(query_ports(26900, Some(26900)), vec![26900, 26901]);
    }
}
