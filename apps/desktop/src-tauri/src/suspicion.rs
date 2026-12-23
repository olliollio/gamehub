//! Fake-server signs, and the DLCs a server needs. Mirrors packages/dayz-core/src/suspicion.ts: the
//! GameHub service runs those rules on its own list, LauncherDB's list comes without reasons, so
//! the app runs the list-wide rules (copied names, test servers, server farms) on it itself.

use std::collections::{HashMap, HashSet};

const DAY: f32 = 86_400.0;

/// What the list-wide rules need to know about a server.
pub struct Listed<'a> {
    pub ip: &'a str,
    pub name: &'a str,
    pub players: u32,
    pub max_players: u32,
    pub official: bool,
    pub modded: bool,
}

/// Names a server keeps when nobody set one: test servers people forgot to hide.
const DEFAULT_NAMES: [&str; 9] =
    ["examplename", "dayz", "dayzserver", "mydayzserver", "dayzstandaloneserver", "nitradonetgameserver", "gameserver", "myserver", "servername"];

/// Copies: this many servers with one name, on this many networks. Farm: near-identical servers on one machine.
const CLONE_MIN: usize = 4;
const CLONE_NETWORKS: usize = 3;
const FARM_MIN: usize = 10;

/// Letters and digits only, any script, lower case: "[PvE] Name | EU" and "PVE NAME EU" match.
fn normalize_name(name: &str) -> String {
    name.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}

/// Hosters' and templates' default names ("Hosted by GTXGaming.co.uk", "nitrado.net gameserver").
fn is_default_name(name: &str, normalized: &str) -> bool {
    let lower = name.to_lowercase();
    DEFAULT_NAMES.contains(&normalized) || lower.starts_with("nitrado.net gameserver") || lower.starts_with("hosted by ") || lower.contains("[название проекта]")
}

/// From this many players on, a "test" server is one people play on: it stays in the list.
const TEST_PLAYED: u32 = 5;

/// Says "test" in its name as a word of its own: "Zenitka[Test]", "My_TestServer 2", "ТЕСТ", "testing".
/// Playtests are open to everyone, and "Fittest" or "AbsoluteStalkerRP" only contain the letters.
fn is_test_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    let mut before = "";
    for word in lower.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()) {
        let bare = word.trim_end_matches(|c: char| c.is_ascii_digit());
        if before != "play" && !word.contains("playtest") && (matches!(bare, "test" | "tests" | "testing" | "тест") || word.contains("testserver")) {
            return true;
        }
        before = word;
    }
    false
}

/// What follows the official pattern `3761 | EUROPE - DE` in a name; None when it does not start like that.
fn after_official_name(name: &str) -> Option<&str> {
    let (number, rest) = name.split_once(" | ")?;
    let (area, rest) = rest.split_once(" - ")?;
    let is_number = (3..=5).contains(&number.len()) && number.bytes().all(|b| b.is_ascii_digit());
    let is_area = !area.is_empty() && area.bytes().all(|b| b.is_ascii_alphabetic() || b == b' ');
    let is_code = rest.len() >= 2 && rest.bytes().take(2).all(|b| b.is_ascii_uppercase());
    let tail = if is_number && is_area && is_code { &rest[2..] } else { return None };
    (!tail.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')).then_some(tail)
}

/// Named like an official server without being one. LauncherDB misses the official mark on some real
/// ones, so a vanilla server with exactly an official name gets the benefit of the doubt.
fn poses_as_official(s: &Listed) -> bool {
    after_official_name(s.name).is_some_and(|tail| s.modded || !matches!(tail.trim(), "" | "| 1st Person Only"))
}

/// The reasons each listed server looks fake, in the order of `servers`; empty when nothing stands out.
pub fn find_suspicious(servers: &[Listed]) -> Vec<Vec<String>> {
    let mut out: Vec<Vec<String>> = vec![Vec::new(); servers.len()];
    let mut by_name: HashMap<String, Vec<usize>> = HashMap::new();
    let mut by_host: HashMap<(&str, String), Vec<usize>> = HashMap::new();
    for (i, s) in servers.iter().enumerate() {
        if s.max_players > 0 && s.players > s.max_players {
            out[i].push(format!("Reports {} players on {} slots", s.players, s.max_players));
        }
        if s.official {
            continue;
        }
        let normalized = normalize_name(s.name);
        if is_default_name(s.name, &normalized) {
            out[i].push("Default server name: most likely a private test server".to_string());
            continue;
        }
        if poses_as_official(s) {
            out[i].push("Named like an official server, but it is a private server".to_string());
        }
        if s.players < TEST_PLAYED && is_test_name(s.name) {
            out[i].push("Test server, going by its name".to_string());
        }
        by_host.entry((s.ip, normalized.chars().filter(|c| !c.is_numeric()).collect())).or_default().push(i);
        if normalized.chars().count() >= 6 {
            by_name.entry(normalized).or_default().push(i);
        }
    }
    for group in by_name.values().filter(|g| g.len() >= CLONE_MIN) {
        // One host spreading its servers over neighbouring addresses is no copy.
        let networks: HashSet<&str> = group.iter().map(|&i| servers[i].ip.rsplit_once('.').map_or(servers[i].ip, |(net, _)| net)).collect();
        if networks.len() >= CLONE_NETWORKS {
            for &i in group {
                out[i].push(format!("Same name as {} other servers on other networks", group.len() - 1));
            }
        }
    }
    for group in by_host.values().filter(|g| g.len() >= FARM_MIN) {
        for &i in group {
            out[i].push(format!("One of {} near-identical servers on the same machine", group.len()));
        }
    }
    out
}

/// Looks at A2S_PLAYER session lengths: real players come and go and servers restart every few
/// hours, so nobody stays connected for days; bots do. `reported` is the advertised player count.
pub fn judge_players(reported: u32, durations: &[f32]) -> Option<String> {
    if durations.len() >= 8 {
        let long: Vec<f32> = durations.iter().copied().filter(|d| *d > DAY).collect();
        if long.len() as f32 / durations.len() as f32 >= 0.6 {
            let days = (long.iter().copied().fold(0.0f32, f32::max) / DAY).floor() as u32;
            let how_long = if days >= 2 { format!("up to {days} days") } else { "over a day".to_string() };
            return Some(format!("Most players have been online for {how_long} without a break: likely bots"));
        }
    }
    // Some hosts send an empty list on purpose, so only a list that has entries is compared.
    if reported >= 20 && !durations.is_empty() && (durations.len() as u32) * 3 < reported {
        return Some(format!("Shows {reported} players, but only {} are connected", durations.len()));
    }
    None
}

/// Paid DayZ DLCs a server can need: id, name, bit in the server's DLC flags (`isDLC<bit>`
/// keyword), Steam app id. Livonia (bit 1) is free for every DayZ owner now.
pub struct Dlc {
    pub id: &'static str,
    pub name: &'static str,
    pub bit: u16,
    pub app_id: u32,
}

pub const DLCS: [Dlc; 2] = [
    Dlc { id: "frostline", name: "DayZ Frostline", bit: 2, app_id: 2_968_040 },
    Dlc { id: "badlands", name: "DayZ Badlands", bit: 4, app_id: 3_816_030 },
];

/// DLCs the server needs, from its keywords or its rules' DLC flags.
pub fn required_dlcs(keywords: &[String], flags: u16) -> Vec<&'static Dlc> {
    DLCS.iter().filter(|d| flags & d.bit != 0 || keywords.iter().any(|k| *k == format!("isDLC{}", d.bit))).collect()
}

pub fn dlc_by_id(id: &str) -> Option<&'static Dlc> {
    DLCS.iter().find(|d| d.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bots_and_inflated_counts() {
        assert!(judge_players(40, &vec![3600.0; 40]).is_none());
        assert!(judge_players(58, &vec![17.0 * DAY; 58]).unwrap().contains("up to 17 days"));
        assert!(judge_players(60, &[10.0, 20.0]).unwrap().contains("only 2"));
        assert!(judge_players(60, &[]).is_none());
    }

    fn listed<'a>(ip: &'a str, name: &'a str) -> Listed<'a> {
        Listed { ip, name, players: 5, max_players: 60, official: false, modded: false }
    }

    #[test]
    fn default_and_official_names() {
        let modded = |name| Listed { modded: true, ..listed("1.1.1.1", name) };
        let flagged = |s: Listed| !find_suspicious(&[s])[0].is_empty();
        assert!(flagged(listed("1.1.1.1", "EXAMPLE NAME")));
        assert!(flagged(listed("1.1.1.1", "nitrado.net gameserver_martin")));
        assert!(flagged(listed("1.1.1.1", "[Название проекта] #1")));
        assert!(!flagged(listed("1.1.1.1", "My DayZ Server for friends")));
        assert!(flagged(modded("3104 | CHINA - SH")));
        assert!(flagged(listed("1.1.1.1", "1363 | EUROPE - FR | NASDARA - VANILLA")));
        // Real official servers, with and without LauncherDB's mark.
        assert!(!flagged(listed("1.1.1.1", "0748 | EUROPE - DE | 1st Person Only")));
        assert!(!flagged(listed("1.1.1.1", "8152 | EUROPE - DE")));
        assert!(!flagged(Listed { official: true, ..modded("8152 | EUROPE - DE | X") }));
        assert!(!flagged(listed("1.1.1.1", "2024 | Größe - ÄÖ")));
        assert!(flagged(Listed { players: 90, ..listed("1.1.1.1", "Full house") }));
    }

    #[test]
    fn test_servers_by_name() {
        for name in ["Zomerset (test)", "Zenitka[Test]", "My_Test_Server", "BarnOwlTestServer", "AM TEST2", "Тест ПВЕ", "Aussie TESTING | Chernarus", "Isolation test"] {
            assert!(is_test_name(name), "{name}");
        }
        for name in ["OFFICIAL MOON PLAYTEST US1 - 1PP", "Laidlaw Island | Official Playtest Server | EU", "Eden XL | Dev Play Test", "SURVIVAL OF THE FITTEST", "Fittest Server", "AbsoluteStalkerRP", "Latest & Greatest"] {
            assert!(!is_test_name(name), "{name}");
        }
        let test = |players| Listed { players, ..listed("1.1.1.1", "Forpost-3 PVE TEST") };
        assert_eq!(find_suspicious(&[test(4)])[0], vec!["Test server, going by its name"]);
        // People play on it: no reason to hide it.
        assert!(find_suspicious(&[test(5)])[0].is_empty());
    }

    #[test]
    fn copies_and_farms() {
        let copies: Vec<Listed> = ["1.1.1.1", "2.2.2.2", "3.3.3.3", "4.4.4.4"].into_iter().map(|ip| listed(ip, "Best | PvP")).collect();
        assert_eq!(find_suspicious(&copies)[0], vec!["Same name as 3 other servers on other networks"]);
        assert!(find_suspicious(&copies[..3]).iter().all(Vec::is_empty));
        let same_net: Vec<Listed> = ["1.1.1.1", "1.1.1.2", "1.1.1.3", "1.1.1.4"].into_iter().map(|ip| listed(ip, "Best | PvP")).collect();
        assert!(find_suspicious(&same_net).iter().all(Vec::is_empty));
        let names: Vec<String> = (0..10).map(|n| format!("Farm #{n}")).collect();
        let farm: Vec<Listed> = names.iter().map(|n| listed("1.1.1.1", n)).collect();
        assert_eq!(find_suspicious(&farm)[9], vec!["One of 10 near-identical servers on the same machine"]);
        assert!(find_suspicious(&farm[..9]).iter().all(Vec::is_empty));
    }

    #[test]
    fn dlcs_from_keywords_and_flags() {
        let ids = |v: Vec<&Dlc>| v.iter().map(|d| d.id).collect::<Vec<_>>();
        assert_eq!(ids(required_dlcs(&["isDLC2".to_string()], 0)), vec!["frostline"]);
        assert_eq!(ids(required_dlcs(&[], 4)), vec!["badlands"]);
        assert!(required_dlcs(&["isDLC1".to_string()], 1).is_empty());
    }
}
