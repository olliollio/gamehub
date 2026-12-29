//! Rust (the game by Facepunch): server list, live queries and joining.
//!
//! Rust has no client mods: the game downloads what a server needs itself. Everything GameHub
//! shows comes from the server's Steam tags (wipe, team limit, modes, region …), either already
//! read by the GameHub service (`/v1/games/rust/servers`) or read here over A2S. Joining hands
//! `steam://run/252490//+connect <ip>:<port>` to Steam, which starts Rust and connects.

use crate::server_list::{self, is_public_ipv4, BrowseList, BrowseServer};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::time::Duration;

/// Rust's Steam app id.
pub const STEAM_APP_ID: u32 = 252490;

/// Rust's default game port; the Steam query port is usually the game port + 1 (older servers: 28016).
pub const DEFAULT_GAME_PORT: u16 = 28015;
const MAX_SERVERS: usize = 50_000;

const MODES: [&str; 15] = [
    "vanilla", "pve", "hardcore", "softcore", "primitive", "roleplay", "creative", "minigame", "training", "battlefield", "broyale", "builds", "modded", "premium", "secure",
];
const CYCLES: [&str; 3] = ["weekly", "biweekly", "monthly"];
const REGIONS: [&str; 7] = ["EU", "NA", "SA", "EA", "WA", "OC", "AF"];

/// What a Rust server says about itself in its Steam tags (`RustServerInfo` in packages/games).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RustInfo {
    /// Unix ms of the last map wipe.
    pub last_wipe: Option<f64>,
    pub wipe_cycle: Option<String>,
    /// Unix ms of the next wipe LauncherDB expects from the server's past wipes; None when it is not
    /// sure. Only the list knows it, a live answer takes it over (`Tags::keep_listed`).
    pub next_wipe: Option<f64>,
    /// Max team size; 0 = no limit.
    pub team_limit: Option<u32>,
    pub gather_rate: Option<f64>,
    pub modes: Vec<String>,
    pub region: Option<String>,
    pub queue: u32,
    /// The map, from the server's A2S rules: only in live details, not in the list.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world: Option<RustWorld>,
    /// The server's own description (A2S rules `description_00` …): only in live details.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    /// The server's website (A2S rules `url`): only in live details.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub website: Option<String>,
}

/// The map a Rust server runs, as its A2S rules tell (`world.seed`, `world.size`, `world.levelurl`,
/// `map_image_url`).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RustWorld {
    pub seed: Option<u32>,
    /// Edge length in metres.
    pub size: Option<u32>,
    /// A custom map: the server loads a .map file instead of generating the map from size + seed,
    /// so size + seed say nothing about how it looks.
    pub custom: bool,
    /// Picture of the map the server links itself; https only.
    pub image_url: Option<String>,
}

/// Where Rust map pictures live (`map_image_url`).
const MAP_IMAGE_HOST: &str = "files.facepunch.com";

/// An https link of reasonable length, or None.
pub fn https_url(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.len() > 500 || t.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let url = reqwest::Url::parse(t).ok()?;
    (url.scheme() == "https" && url.host_str().is_some_and(|h| h.contains('.')) && url.username().is_empty() && url.password().is_none()).then(|| url.to_string())
}

/// Reads the map from a Rust server's A2S rules; None when the rules say nothing about it.
pub fn world_from_rules(rules: &[(Vec<u8>, Vec<u8>)], map_name: &str) -> Option<RustWorld> {
    let get = |key: &str| rules.iter().find(|(k, _)| k.as_slice() == key.as_bytes()).map(|(_, v)| String::from_utf8_lossy(v).trim().to_string()).filter(|v| !v.is_empty());
    let seed = get("world.seed").and_then(|v| v.parse::<u32>().ok()).filter(|n| *n > 0);
    let size = get("world.size").and_then(|v| v.parse::<u32>().ok()).filter(|n| (500..=10_000).contains(n));
    let level_url = get("world.levelurl").or_else(|| get("levelurl")).or_else(|| get("level_url"));
    // Facepunch renders every map and hosts the picture (checked on 36 busy servers, Dec 2026). Other
    // hosts are left out: a picture from the operator's own web server would show them the player's IP.
    let image_url = get("map_image_url").and_then(|v| https_url(&v)).filter(|u| reqwest::Url::parse(u).ok().and_then(|u| u.host_str().map(|h| h == MAP_IMAGE_HOST)).unwrap_or(false));
    if seed.is_none() && size.is_none() && level_url.is_none() && image_url.is_none() {
        return None;
    }
    let procedural = map_name.trim().eq_ignore_ascii_case("procedural map");
    Some(RustWorld { seed, size, custom: level_url.is_some() || !procedural, image_url })
}

/// The server's description and website from its A2S rules. Rust cuts the description into
/// `description_00`, `description_01` … (pieces can split a character, so the bytes are joined
/// first); most servers write line breaks as a literal `\n`, some send real ones. Probe on 20 busy
/// servers, Dec 2026: all had a description, all an `url` (often the Discord or the shop).
pub fn about_from_rules(rules: &[(Vec<u8>, Vec<u8>)]) -> (Option<String>, Option<String>) {
    let mut pieces: Vec<(u32, &[u8])> = rules
        .iter()
        .filter_map(|(k, v)| {
            let n = std::str::from_utf8(k).ok()?.strip_prefix("description_")?;
            Some((n.parse::<u32>().ok()?, v.as_slice()))
        })
        .collect();
    pieces.sort_by_key(|(n, _)| *n);
    let raw = String::from_utf8_lossy(&pieces.iter().flat_map(|(_, v)| v.iter().copied()).collect::<Vec<u8>>()).into_owned();
    let description = Some(clean_description(&raw)).filter(|d| !d.is_empty()).map(|d| d.chars().take(4000).collect::<String>());
    let website = rules
        .iter()
        .find(|(k, _)| k.as_slice() == b"url")
        .and_then(|(_, v)| web_url(&String::from_utf8_lossy(v)));
    (description, website)
}

/// An http(s) link a server names (website, links in its description), checked: a real host name, no
/// user name in front that could pass for the site. Opens in the browser on a click, never by itself.
pub fn web_url(raw: &str) -> Option<String> {
    let t = raw.trim();
    if t.is_empty() || t.len() > 300 || t.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let with_scheme = if t.contains("://") { t.to_string() } else { format!("https://{t}") };
    let url = reqwest::Url::parse(&with_scheme).ok()?;
    (matches!(url.scheme(), "https" | "http") && url.host_str().is_some_and(|h| h.contains('.')) && url.username().is_empty() && url.password().is_none()).then(|| url.to_string())
}

/// Literal `\n` / `\t` as line breaks and spaces, HTML entities decoded, Unity rich-text tags
/// (`<color=#f00>`, `<b>`, `<size=20>`) taken out, at most one empty line in a row.
fn clean_description(raw: &str) -> String {
    let text = raw.replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\t", " ").replace('\r', "");
    let mut out = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        let end = after.find('>').filter(|e| *e <= 40);
        let tag = end.map(|e| after[1..e].trim_start_matches('/').to_ascii_lowercase());
        match (end, tag) {
            (Some(e), Some(tag)) if ["color", "b", "i", "u", "size", "br", "line", "material", "quad", "mark", "s", "sup", "sub"].iter().any(|t| tag == *t || tag.starts_with(&format!("{t}="))) => {
                if tag == "br" || tag == "line" {
                    out.push('\n');
                }
                rest = &after[e + 1..];
            }
            _ => {
                out.push('<');
                rest = &after[1..];
            }
        }
    }
    out.push_str(rest);
    let decoded = out.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'").replace("&nbsp;", " ").replace("&amp;", "&");
    let lines: Vec<&str> = decoded.lines().map(str::trim_end).collect();
    let mut joined = lines.join("\n");
    while joined.contains("\n\n\n") {
        joined = joined.replace("\n\n\n", "\n\n");
    }
    joined.trim().to_string()
}

/// Tags read live from the server: the info above plus the real player numbers (A2S counts
/// only up to 255, Rust servers go up to 1000 and put the real numbers in `cp`/`mp`).
#[derive(Debug, Default)]
pub struct Tags {
    pub info: RustInfo,
    pub players: Option<u32>,
    pub max_players: Option<u32>,
    /// The server said whether every player needs TPM 2.0 and Secure Boot (`sc` tag).
    secure_known: bool,
}

/// The list's estimate stays valid as long as the live answer shows no newer wipe than this (ms).
const SAME_WIPE_MS: f64 = 3_600_000.0;

impl Tags {
    /// Carries over what only the server list knows: the next wipe, unless the server has wiped
    /// since, and "secure" when the live tags do not say.
    pub fn keep_listed(&mut self, listed: &RustInfo) {
        let wiped_since = matches!((self.info.last_wipe, listed.last_wipe), (Some(live), Some(old)) if live > old + SAME_WIPE_MS);
        self.info.next_wipe = listed.next_wipe.filter(|_| !wiped_since);
        if !self.secure_known && listed.modes.iter().any(|m| m == "secure") && !self.info.modes.iter().any(|m| m == "secure") {
            self.info.modes.push("secure".into());
        }
    }
}

fn caret(code: u8) -> Option<&'static str> {
    Some(match code {
        b'm' => "monthly",
        b'b' => "biweekly",
        b'w' => "weekly",
        b'v' => "vanilla",
        b'p' => "pve",
        b'h' => "hardcore",
        b's' => "softcore",
        b'r' => "roleplay",
        b'c' => "creative",
        b'k' => "builds",
        b'e' => "minigame",
        b'd' => "training",
        b'i' => "battlefield",
        b'j' => "broyale",
        b'u' => "primitive",
        b'z' => "modded",
        b'q' => "premium",
        _ => return None,
    })
}

/// `born1795712288` → 1795712288 when the rest after the prefix is digits of the given length.
fn number_after(tag: &str, prefix: &str, digits: std::ops::RangeInclusive<usize>) -> Option<u64> {
    let rest = tag.strip_prefix(prefix)?;
    (digits.contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_digit())).then(|| rest.parse().ok()).flatten()
}

/// Reads Rust's compact Steam tags, e.g. `mp1000,cp981,qp12,v2636,^m,^v,EU,born1795712288,gmvanilla,ts16,^o^z`
/// (same meanings as packages/games/src/rust.ts).
pub fn parse_tags(keywords: &[String], name: &str) -> Tags {
    let mut tags = Tags::default();
    let mut modes: Vec<&'static str> = Vec::new();
    let add = |m: &'static str, modes: &mut Vec<&'static str>| {
        if !modes.contains(&m) {
            modes.push(m);
        }
    };
    for raw in keywords {
        let tag = raw.trim();
        if tag.is_empty() {
            continue;
        }
        if tag.starts_with('^') {
            let b = tag.as_bytes();
            for i in 0..b.len().saturating_sub(1) {
                if b[i] != b'^' {
                    continue;
                }
                if let Some(meaning) = caret(b[i + 1]) {
                    if CYCLES.contains(&meaning) {
                        tags.info.wipe_cycle = Some(meaning.to_string());
                    } else {
                        add(meaning, &mut modes);
                    }
                }
            }
            continue;
        }
        if let Some(t) = number_after(tag, "born", 9..=11) {
            tags.info.last_wipe = Some(t as f64 * 1000.0);
        } else if let Some(n) = number_after(tag, "ts", 1..=4) {
            tags.info.team_limit = Some(n as u32);
        } else if let Some(n) = number_after(tag, "qp", 1..=5) {
            tags.info.queue = n as u32;
        } else if let Some(n) = number_after(tag, "cp", 1..=5) {
            tags.players = Some(n as u32);
        } else if let Some(n) = number_after(tag, "mp", 1..=5) {
            tags.max_players = Some(n as u32);
        } else if REGIONS.contains(&tag) {
            tags.info.region = Some(tag.to_string());
        } else if tag == "modded" {
            add("modded", &mut modes);
        } else if tag == "gmsoftcore" {
            add("softcore", &mut modes);
        } else if tag == "gmhardcore" {
            add("hardcore", &mut modes);
        } else if tag == "gmprimitive" {
            add("primitive", &mut modes);
        } else if let Some(n) = number_after(tag, "sc", 1..=1) {
            // Required system config, two switches added up: 1 = every player, 2 = chosen players.
            tags.secure_known = true;
            if n & 1 == 1 {
                add("secure", &mut modes);
            }
        }
    }
    tags.info.gather_rate = gather_rate(name).or_else(|| modes.contains(&"vanilla").then_some(1.0));
    tags.info.modes = modes.into_iter().map(String::from).collect();
    tags
}

/// Gather rate from a server name: "2x", "1.5x", "x10" (like parseGatherRate in packages/games).
pub fn gather_rate(name: &str) -> Option<f64> {
    let c: Vec<char> = name.chars().collect();
    let word = |ch: char| ch.is_alphanumeric() || ch == '_';
    let valid = |v: f64| (v > 0.0 && v <= 10_000.0).then_some(v);
    for i in 0..c.len() {
        // "<number>x": the number starts after a non-word, non-dot character
        if c[i].is_ascii_digit() && (i == 0 || !(word(c[i - 1]) || c[i - 1] == '.')) {
            let mut j = i;
            while j < c.len() && c[j].is_ascii_digit() && j - i < 4 {
                j += 1;
            }
            if j < c.len() && c[j].is_ascii_digit() {
                continue;
            }
            let mut end = j;
            if end + 1 < c.len() && c[end] == '.' && c[end + 1].is_ascii_digit() {
                end += 2;
            }
            let mut k = end;
            while k < c.len() && c[k] == ' ' {
                k += 1;
            }
            if k < c.len() && c[k].eq_ignore_ascii_case(&'x') && !c.get(k + 1).is_some_and(|n| n.is_ascii_alphabetic()) {
                let text: String = c[i..end].iter().collect();
                if let Some(v) = text.parse::<f64>().ok().and_then(valid) {
                    return Some(v);
                }
            }
        }
        // "x<number>": the x starts after a non-word character
        if c[i].eq_ignore_ascii_case(&'x') && (i == 0 || !word(c[i - 1])) {
            let mut j = i + 1;
            if j < c.len() && c[j] == ' ' {
                j += 1;
            }
            let start = j;
            while j < c.len() && c[j].is_ascii_digit() && j - start < 4 {
                j += 1;
            }
            if j > start && !c.get(j).is_some_and(|n| n.is_ascii_digit()) {
                let text: String = c[start..j].iter().collect();
                if let Some(v) = text.parse::<f64>().ok().and_then(valid) {
                    return Some(v);
                }
            }
        }
    }
    None
}

/// The server's modes. LauncherDB sends the tags written out next to `rust` ("minigame",
/// "gm:primitive" …): they tell all modes apart, while its `rust.modes` knows only some and counts
/// build servers as creative. The GameHub service sends `rust.modes` only.
fn modes_of(server: &Value) -> Vec<String> {
    let words = |v: Option<&Value>| -> Vec<String> { v.and_then(Value::as_array).map(|a| a.iter().filter_map(Value::as_str).take(40).map(String::from).collect()).unwrap_or_default() };
    let tags = words(server.get("tags"));
    let modes = words(server.get("rust").and_then(|r| r.get("modes")));
    let tagged = |m: &str| tags.iter().any(|t| t == m) || (matches!(m, "softcore" | "hardcore" | "primitive") && tags.iter().any(|t| t.strip_prefix("gm:") == Some(m)));
    let listed = |m: &str| modes.iter().any(|x| x == m) && (tags.is_empty() || m != "creative");
    MODES.iter().filter(|m| tagged(m) || listed(m)).map(|m| m.to_string()).collect()
}

/// The service's already-read tags (without the modes, see `modes_of`), checked like everything else from the network.
fn info_from_value(v: &Value) -> Option<RustInfo> {
    let o = v.as_object()?;
    let num = |k: &str| o.get(k).and_then(Value::as_f64).filter(|n| n.is_finite());
    Some(RustInfo {
        last_wipe: num("lastWipe").filter(|t| *t > 0.0),
        next_wipe: num("nextWipe").filter(|t| *t > 0.0),
        wipe_cycle: o.get("wipeCycle").and_then(Value::as_str).filter(|c| CYCLES.contains(c)).map(String::from),
        team_limit: num("teamLimit").filter(|n| (0.0..=1000.0).contains(n)).map(|n| n as u32),
        gather_rate: num("gatherRate").filter(|n| (0.0..=100_000.0).contains(n)),
        modes: Vec::new(),
        region: o.get("region").and_then(Value::as_str).filter(|r| r.len() == 2 && r.bytes().all(|b| b.is_ascii_uppercase())).map(String::from),
        queue: num("queue").filter(|n| (0.0..=10_000.0).contains(n)).map_or(0, |n| n as u32),
        world: None,
        description: None,
        website: None,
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
    let rust = o.get("rust").and_then(info_from_value).map(|r| RustInfo { modes: modes_of(v), ..r });
    Some(BrowseServer {
        address: address.to_string(),
        host: host.to_string(),
        port,
        query_port,
        name: truncate(o.get("name")?.as_str()?, 256),
        map: truncate(o.get("map").and_then(Value::as_str).unwrap_or(""), 64),
        players: count("players")?,
        max_players: count("maxPlayers")?,
        queue: rust.as_ref().map(|r| r.queue).filter(|q| *q > 0),
        perspective: None,
        game_time: None,
        version: truncate(o.get("version").and_then(Value::as_str).unwrap_or(""), 32),
        modded: rust.as_ref().is_some_and(|r| r.modes.iter().any(|m| m == "modded")),
        mod_count: None,
        missing_mods: None,
        missing_bytes: None,
        discord: server_list::discord_of(o.get("discord")),
        mod_ids: None,
        password_protected: o.get("passwordProtected").and_then(Value::as_bool),
        suspect: Vec::new(),
        dlcs: Vec::new(),
        // By IP address, like the other games; Rust's own region tag stays in `rust`.
        region: o.get("region").and_then(server_list::region),
        country: o.get("country").and_then(server_list::country),
        list_id: server_list::list_id(o.get("id")),
        restart: server_list::restart_plan(o.get("restartEveryMin"), o.get("nextRestartAt")),
        mods_checked_at: None,
        mods_outdated: Vec::new(),
        rust,
        seven_days: None,
        scum: None,
        pz: None,
        ark: None,
    })
}

/// LauncherDB's `/v1/servers?game=rust` or `/v1/games/rust/servers` → browse rows; entries that do not check out are left out.
pub fn parse_list(raw: &Value) -> Result<BrowseList, String> {
    let body = raw.as_object().ok_or("Server list has an unexpected format")?;
    let entries = body.get("servers").and_then(Value::as_array).ok_or("Server list has an unexpected format")?;
    if body.get("game").and_then(Value::as_str) != Some("rust") {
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

/// Likely query ports for a game port: the one the list knows first.
pub fn query_ports(game_port: u16, known: Option<u16>) -> Vec<u16> {
    let mut out = Vec::new();
    for p in [known, game_port.checked_add(1), Some(28016), Some(game_port)].into_iter().flatten() {
        if p > 0 && !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

pub struct Answer {
    pub info: crate::a2s::ServerInfo,
    pub query_port: u16,
    pub tags: Tags,
    pub ms: u64,
}

/// Asks the server over A2S on its likely query ports.
pub async fn query(host: &str, game_port: u16, known: Option<u16>, timeout: Duration) -> Option<Answer> {
    for qp in query_ports(game_port, known) {
        let started = std::time::Instant::now();
        if let Ok(info) = crate::a2s::query_info(host, qp, timeout).await {
            let tags = parse_tags(&info.keywords, &info.name);
            return Some(Answer { ms: started.elapsed().as_millis() as u64, info, query_port: qp, tags });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn kw(s: &str) -> Vec<String> {
        s.split(',').map(String::from).collect()
    }

    #[test]
    fn reads_the_tags() {
        let t = parse_tags(&kw("mp1000,cp981,qp12,v2636,^m,^v,EU,born1795712288,gmvanilla,ts16,^o^z"), "Rustafied EU Monthly");
        assert_eq!(t.players, Some(981));
        assert_eq!(t.max_players, Some(1000));
        assert_eq!(t.info.queue, 12);
        assert_eq!(t.info.wipe_cycle.as_deref(), Some("monthly"));
        assert_eq!(t.info.region.as_deref(), Some("EU"));
        assert_eq!(t.info.last_wipe, Some(1_795_712_288_000.0));
        assert_eq!(t.info.team_limit, Some(16));
        assert_eq!(t.info.modes, vec!["vanilla", "modded"]);
        // vanilla without a rate in the name counts as 1x
        assert_eq!(t.info.gather_rate, Some(1.0));
    }

    #[test]
    fn tells_the_server_types_apart() {
        let modes = |s: &str| parse_tags(&kw(s), "x").info.modes;
        assert_eq!(modes("^c,^e,^k,^z"), vec!["creative", "minigame", "builds", "modded"]);
        assert_eq!(modes("^d^i^j"), vec!["training", "battlefield", "broyale"]);
        assert_eq!(modes("^m,gmprimitive"), vec!["primitive"]);
    }

    #[test]
    fn reads_modes_from_the_written_out_tags() {
        // LauncherDB counts build servers as creative in `rust.modes`; the tags know better.
        let builds = json!({"tags":["weekly","builds","training","gm:rust","team:8"],"rust":{"modes":["creative","modded"]}});
        assert_eq!(modes_of(&builds), vec!["training", "builds", "modded"]);
        let creative = json!({"tags":["creative","broyale"],"rust":{"modes":["creative"]}});
        assert_eq!(modes_of(&creative), vec!["creative", "broyale"]);
        let softcore = json!({"tags":["gm:softcore","gm:vanilla"],"rust":{"modes":[]}});
        assert_eq!(modes_of(&softcore), vec!["softcore"]);
        // the GameHub service sends no tags
        assert_eq!(modes_of(&json!({"rust":{"modes":["creative","bogus"]}})), vec!["creative"]);
    }

    #[test]
    fn reads_secure_servers() {
        let secure = |s: &str| parse_tags(&kw(s), "x").info.modes.contains(&"secure".to_string());
        assert!(secure("^m,^v,sc3"));
        assert!(secure("sc1"));
        assert!(!secure("sc2"));
        assert!(!secure("^m,^v,ts8"));
        assert_eq!(modes_of(&json!({"tags":["vanilla","secure"],"rust":{"modes":["vanilla"]}})), vec!["vanilla", "secure"]);
    }

    #[test]
    fn live_answers_keep_the_lists_estimate() {
        let listed = info_from_value(&json!({"lastWipe":1_798_466_400_000u64,"nextWipe":1_799_071_200_000u64,"modes":[]})).map(|r| RustInfo { modes: vec!["secure".into()], ..r }).unwrap();
        assert_eq!(listed.next_wipe, Some(1_799_071_200_000.0));
        let live = |s: &str| {
            let mut t = parse_tags(&kw(s), "x");
            t.keep_listed(&listed);
            t.info
        };
        let same = live("born1798466400");
        assert_eq!(same.next_wipe, Some(1_799_071_200_000.0));
        assert_eq!(same.modes, vec!["secure"]);
        // wiped since the list was made: the old estimate is over
        assert_eq!(live("born1798900000").next_wipe, None);
        // the server's own word on "secure" counts
        assert!(live("born1798466400,sc2").modes.is_empty());
    }

    #[test]
    fn reads_gather_rates_from_names() {
        assert_eq!(gather_rate("[EU] Rusty 2x Solo/Duo"), Some(2.0));
        assert_eq!(gather_rate("Moose US 1.5x"), Some(1.5));
        assert_eq!(gather_rate("Bloodlust x10 | Max 3"), Some(10.0));
        assert_eq!(gather_rate("RUST 3X MONTHLY"), Some(3.0));
        assert_eq!(gather_rate("Rustoria.co - US Main"), None);
        assert_eq!(gather_rate("Server 2xp boost"), None);
        assert_eq!(gather_rate("box5"), None);
        assert_eq!(gather_rate("Vanilla 1000x"), Some(1000.0));
    }

    #[test]
    fn parses_the_service_list() {
        let raw = json!({
            "game": "rust",
            "generatedAt": 5,
            "servers": [
                {"address":"1.2.3.4:28015","queryPort":28016,"name":"A","map":"Procedural Map","players":300,"maxPlayers":500,"version":"2636","lastPopulated":1,"country":"DE",
                 "rust":{"lastWipe":1795712288000u64,"wipeCycle":"monthly","teamLimit":3,"gatherRate":2,"modes":["modded","bogus"],"region":"EU","queue":4}},
                {"address":"192.168.1.2:28015","queryPort":28016,"name":"LAN","map":"x","players":1,"maxPlayers":10,"version":"1"},
                {"address":"1.2.3.4:28015","queryPort":28016,"name":"dup","map":"x","players":1,"maxPlayers":10,"version":"1"}
            ]
        });
        let list = parse_list(&raw).unwrap();
        assert_eq!(list.servers.len(), 1);
        let s = &list.servers[0];
        assert_eq!(s.players, 300);
        assert!(s.modded);
        assert_eq!(s.queue, Some(4));
        let r = s.rust.as_ref().unwrap();
        assert_eq!(r.modes, vec!["modded"]);
        assert_eq!(s.country.as_deref(), Some("DE"));
        assert_eq!(r.team_limit, Some(3));
        assert!(parse_list(&json!({"game":"dayz","servers":[]})).is_err());
    }

    fn rules(pairs: &[(&str, &str)]) -> Vec<(Vec<u8>, Vec<u8>)> {
        pairs.iter().map(|(k, v)| (k.as_bytes().to_vec(), v.as_bytes().to_vec())).collect()
    }

    #[test]
    fn reads_the_map_from_rules() {
        let procedural = rules(&[("world.seed", "259149771"), ("world.size", "4850"), ("fps", "60")]);
        assert_eq!(
            world_from_rules(&procedural, "Procedural Map"),
            Some(RustWorld { seed: Some(259_149_771), size: Some(4850), custom: false, image_url: None })
        );
        // a .map file: custom, whatever the map name says
        let custom = rules(&[
            ("world.seed", "1337"),
            ("world.size", "4500"),
            ("world.levelurl", "https://maps.rustmaps.com/291/x/map.map"),
            ("map_image_url", "https://files.facepunch.com/rust/map-images/abc/eu-main.4500.291_abc.jpg"),
        ]);
        let w = world_from_rules(&custom, "Procedural Map").unwrap();
        assert!(w.custom);
        assert_eq!(w.image_url.as_deref(), Some("https://files.facepunch.com/rust/map-images/abc/eu-main.4500.291_abc.jpg"));
        // pictures from anywhere else are not loaded (the host would see the player's IP)
        let elsewhere = rules(&[("world.seed", "5"), ("map_image_url", "https://cdn.example.com/maps/eu-main.jpg")]);
        assert_eq!(world_from_rules(&elsewhere, "Custom Map").unwrap().image_url, None);
        // another map name is a custom map too; bad links and sizes are dropped
        let odd = rules(&[("world.seed", "1337"), ("world.size", "450"), ("map_image_url", "http://x.example/a.jpg")]);
        assert_eq!(world_from_rules(&odd, "Moose Maps"), Some(RustWorld { seed: Some(1337), size: None, custom: true, image_url: None }));
        assert_eq!(world_from_rules(&rules(&[("fps", "60")]), "Procedural Map"), None);
    }

    #[test]
    fn reads_description_and_website() {
        // A Cyrillic letter split across two pieces, literal "\\n", an entity and a colour tag.
        let text = "Вайп\\n\\nMaps &amp; <color=#ff0000>BP</color> wipes".as_bytes();
        let (a, b) = text.split_at(3);
        let r: Vec<(Vec<u8>, Vec<u8>)> = vec![
            (b"description_01".to_vec(), b.to_vec()),
            (b"description_00".to_vec(), a.to_vec()),
            (b"url".to_vec(), b"discord.gg/atlasrust".to_vec()),
        ];
        let (description, website) = about_from_rules(&r);
        assert_eq!(description.as_deref(), Some("Вайп\n\nMaps & BP wipes"));
        assert_eq!(website.as_deref(), Some("https://discord.gg/atlasrust"));
        let real_breaks = rules(&[("description_00", "Line one\r\n\n\n\nLine two <3"), ("url", "javascript:alert(1)")]);
        assert_eq!(about_from_rules(&real_breaks), (Some("Line one\n\nLine two <3".to_string()), None));
        assert_eq!(about_from_rules(&rules(&[("fps", "60"), ("url", "")])), (None, None));
    }

    #[test]
    fn opens_only_web_links() {
        assert_eq!(web_url("https://discord.gg/abc").as_deref(), Some("https://discord.gg/abc"));
        assert_eq!(web_url("http://example.org/rules").as_deref(), Some("http://example.org/rules"));
        for bad in ["file:///C:/Windows/System32/calc.exe", "steam://run/108600", "ms-settings://a.b", "javascript:alert(1)", "https://steamcommunity.com@evil.example/x", "https://localhost/x", ""] {
            assert_eq!(web_url(bad), None, "{bad}");
        }
    }

    #[test]
    fn accepts_only_https_links() {
        assert_eq!(https_url(" https://a.example/x.jpg ").as_deref(), Some("https://a.example/x.jpg"));
        assert_eq!(https_url("http://a.example/x.jpg"), None);
        assert_eq!(https_url("javascript:alert(1)"), None);
        assert_eq!(https_url("https://user:pw@a.example/x.jpg"), None);
        assert_eq!(https_url("https://localhost/x.jpg"), None);
        assert_eq!(https_url(&format!("https://a.example/{}", "x".repeat(600))), None);
    }

    #[test]
    fn tries_likely_query_ports() {
        assert_eq!(query_ports(28015, None), vec![28016, 28015]);
        assert_eq!(query_ports(28015, Some(28017)), vec![28017, 28016, 28015]);
        assert_eq!(query_ports(28025, None), vec![28026, 28016, 28025]);
    }
}
