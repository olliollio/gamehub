//! Reader for DZSA Launcher data, so players can bring their favourites and history.
//! Port of dayz-core's dzsa.ts and the file handling of the Electron app's dzsa-import.ts.
//!
//! DZSA keeps everything in %LOCALAPPDATA%\DZSALauncher\data, or on some installs in
//! Documents\dzsalauncher:
//! - settings.json: `favourites` [{ip, port}], `latestjoined` [{joined, endpoint:{ip, port}}],
//!   `ingamename`. The ports there are Steam QUERY ports, not game ports.
//! - dayz-servers.json: DZSA's cached server list with `endpoint` (query) and `gamePort`.
//!
//! Passwords stored by DZSA (`lastpassword`) are deliberately ignored.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::net::Ipv4Addr;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq)]
pub struct Endpoint {
    pub ip: String,
    pub query_port: u16,
}

impl Endpoint {
    pub fn key(&self) -> String {
        format!("{}:{}", self.ip, self.query_port)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Recent {
    pub endpoint: Endpoint,
    /// Unix ms of the last join (0 when unknown).
    pub joined: f64,
}

#[derive(Debug, Default)]
pub struct DzsaData {
    pub found: bool,
    pub dir: Option<PathBuf>,
    pub favourites: Vec<Endpoint>,
    pub recent: Vec<Recent>,
    #[allow(dead_code)]
    pub profile_name: Option<String>,
    /// `ip:queryPort` → (game port, name), from DZSA's server cache.
    pub known: HashMap<String, (u16, String)>,
}

/// Folders DZSA Launcher may keep its data in.
pub fn default_dirs(documents: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(PathBuf::from(local).join("DZSALauncher").join("data"));
    }
    let docs = documents.map(Path::to_path_buf).or_else(|| std::env::var_os("USERPROFILE").map(|p| PathBuf::from(p).join("Documents")));
    if let Some(docs) = docs {
        dirs.push(docs.join("dzsalauncher"));
    }
    dirs
}

fn to_endpoint(raw: &Value) -> Option<Endpoint> {
    let ip = raw.get("ip")?.as_str()?.trim();
    let port = match raw.get("port")? {
        Value::Number(n) => n.as_u64()?,
        Value::String(s) => s.trim().parse().ok()?,
        _ => return None,
    };
    // Same strict form as the TS regex: no leading zeros, four parts.
    let valid_ip = ip.parse::<Ipv4Addr>().is_ok() && ip.split('.').all(|p| p == "0" || !p.starts_with('0'));
    (valid_ip && (1..=65535).contains(&port)).then(|| Endpoint { ip: ip.to_string(), query_port: port as u16 })
}

fn dedupe<T>(list: Vec<T>, key: impl Fn(&T) -> String) -> Vec<T> {
    let mut seen = std::collections::HashSet::new();
    list.into_iter().filter(|e| seen.insert(key(e))).collect()
}

pub struct ParsedSettings {
    pub favourites: Vec<Endpoint>,
    pub recent: Vec<Recent>,
    pub profile_name: Option<String>,
}

pub fn parse_settings(raw: &Value) -> ParsedSettings {
    let list = |k: &str| raw.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
    let favourites = dedupe(list("favourites").iter().filter_map(to_endpoint).collect(), Endpoint::key);
    let mut recent: Vec<Recent> = list("latestjoined")
        .iter()
        .filter_map(|e| {
            let endpoint = to_endpoint(e.get("endpoint")?)?;
            let joined = e.get("joined").and_then(Value::as_str).and_then(parse_iso_ms).unwrap_or(0.0);
            Some(Recent { endpoint, joined })
        })
        .collect();
    recent.sort_by(|a, b| b.joined.total_cmp(&a.joined));
    let name = raw.get("ingamename").and_then(Value::as_str).map(str::trim).unwrap_or("");
    ParsedSettings {
        favourites,
        recent: dedupe(recent, |r| r.endpoint.key()),
        profile_name: (!name.is_empty()).then(|| name.chars().take(64).collect()),
    }
}

pub fn parse_server_cache(raw: &Value) -> HashMap<String, (u16, String)> {
    let mut known = HashMap::new();
    for e in raw.as_array().map(Vec::as_slice).unwrap_or_default() {
        let Some(endpoint) = e.get("endpoint").and_then(to_endpoint) else { continue };
        let Some(game_port) = e.get("gamePort").and_then(Value::as_u64).filter(|p| (1..=65535).contains(p)) else { continue };
        let name: String = e.get("name").and_then(Value::as_str).unwrap_or("").chars().take(256).collect();
        known.insert(endpoint.key(), (game_port as u16, name));
    }
    known
}

/// `2025-07-11T18:37:26.047132+02:00` (or with `Z`, or without fraction) → Unix ms.
pub fn parse_iso_ms(s: &str) -> Option<f64> {
    let s = s.trim();
    let num = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    if s.len() < 19 || s.as_bytes()[4] != b'-' || s.as_bytes()[7] != b'-' || !matches!(s.as_bytes()[10], b'T' | b't' | b' ') {
        return None;
    }
    let (y, mo, d, h, mi, se) = (num(0, 4)?, num(5, 7)?, num(8, 10)?, num(11, 13)?, num(14, 16)?, num(17, 19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || se > 60 {
        return None;
    }
    let mut rest = &s[19..];
    let mut ms = 0.0;
    if let Some(frac) = rest.strip_prefix('.') {
        let digits = frac.bytes().take_while(u8::is_ascii_digit).count();
        if digits == 0 {
            return None;
        }
        // JavaScript keeps milliseconds only.
        ms = frac[..digits.min(3)].parse::<f64>().ok()? * 10f64.powi(3 - digits.min(3) as i32);
        rest = &frac[digits..];
    }
    let offset_min = match rest {
        "" | "Z" | "z" => 0,
        tz if tz.len() == 6 && (tz.starts_with('+') || tz.starts_with('-')) && &tz[3..4] == ":" => {
            let sign = if tz.starts_with('-') { -1 } else { 1 };
            sign * (tz[1..3].parse::<i64>().ok()? * 60 + tz[4..6].parse::<i64>().ok()?)
        }
        _ => return None,
    };
    let days = days_from_civil(y, mo, d);
    let secs = days * 86_400 + h * 3600 + mi * 60 + se - offset_min * 60;
    Some(secs as f64 * 1000.0 + ms)
}

/// Days since 1970-01-01 (Howard Hinnant's algorithm).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn read_json(file: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}

/// Reads DZSA data from candidate folders; the one whose settings.json changed last wins,
/// since that is the one DZSA currently uses.
pub fn read(candidates: &[PathBuf]) -> DzsaData {
    let newest = candidates
        .iter()
        .filter_map(|d| Some((fs::metadata(d.join("settings.json")).ok()?.modified().ok()?, d)))
        .max_by_key(|(t, _)| *t)
        .map(|(_, d)| d.clone());
    let dir = newest.or_else(|| candidates.first().cloned());
    let Some(dir) = dir else { return DzsaData::default() };
    let Some(settings) = read_json(&dir.join("settings.json")) else { return DzsaData { dir: Some(dir), ..Default::default() } };
    let parsed = parse_settings(&settings);
    DzsaData {
        found: true,
        known: read_json(&dir.join("dayz-servers.json")).map(|v| parse_server_cache(&v)).unwrap_or_default(),
        dir: Some(dir),
        favourites: parsed.favourites,
        recent: parsed.recent,
        profile_name: parsed.profile_name,
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub found: bool,
    pub dir: Option<String>,
    pub favourites: usize,
    pub recent: usize,
    /// Unix ms of a previous import, None if never imported.
    pub imported_at: Option<f64>,
}

/// GameHub's own files about the import: the time of the last one and a folder picked by hand.
pub struct ImportFiles {
    marker: PathBuf,
    folder: PathBuf,
    documents: Option<PathBuf>,
}

impl ImportFiles {
    pub fn new(data_dir: &Path, documents: Option<PathBuf>) -> Self {
        ImportFiles { marker: data_dir.join("dzsa-import.json"), folder: data_dir.join("dzsa-folder.json"), documents }
    }

    /// The picked folder wins while it still holds DZSA data; otherwise the usual places.
    pub fn read(&self) -> DzsaData {
        if let Some(custom) = read_json(&self.folder).and_then(|v| v.get("dir")?.as_str().map(PathBuf::from)) {
            let data = read(&[custom]);
            if data.found {
                return data;
            }
        }
        read(&default_dirs(self.documents.as_deref()))
    }

    pub fn preview(&self) -> Preview {
        let data = self.read();
        Preview {
            found: data.found,
            dir: data.dir.filter(|_| data.found).map(|d| d.to_string_lossy().to_string()),
            favourites: data.favourites.len(),
            recent: data.recent.len(),
            imported_at: read_json(&self.marker).and_then(|v| v.get("importedAt")?.as_f64()),
        }
    }

    /// Accepts DZSA's data folder, its program folder or the folder above `data`/`dzsalauncher`.
    /// Returns the data folder when one was found there and remembers it.
    pub fn choose(&self, picked: &Path) -> Option<PathBuf> {
        let data = read(&[picked.to_path_buf(), picked.join("data"), picked.join("dzsalauncher")]);
        let dir = data.dir.filter(|_| data.found)?;
        write_json(&self.folder, &serde_json::json!({ "dir": dir.to_string_lossy() }));
        Some(dir)
    }

    pub fn mark_imported(&self, now_ms: f64) {
        write_json(&self.marker, &serde_json::json!({ "importedAt": now_ms }));
    }
}

fn write_json(file: &Path, value: &Value) {
    if let Some(dir) = file.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(file, value.to_string());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Value {
        serde_json::json!({
            "guid": "x",
            "lastpassword": "secret",
            "ingamename": "Survivor",
            "favourites": [{"ip": "5.252.100.197", "port": 2305}, {"ip": "5.252.100.197", "port": 2305}, {"ip": "evil", "port": 1}, {"ip": "85.209.54.6", "port": 27019}],
            "latestjoined": [
                {"joined": "2025-07-11T18:37:26.047132+02:00", "endpoint": {"ip": "208.115.234.194", "port": 2323}},
                {"joined": "2025-08-01T10:00:00+02:00", "endpoint": {"ip": "51.68.218.220", "port": 27016}},
                {"joined": "bad", "endpoint": {"ip": "1.2.3.4", "port": 99999}}
            ]
        })
    }

    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("gh-dzsa-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn reads_favourites_and_history_newest_first() {
        let r = parse_settings(&settings());
        assert_eq!(r.favourites, vec![Endpoint { ip: "5.252.100.197".into(), query_port: 2305 }, Endpoint { ip: "85.209.54.6".into(), query_port: 27019 }]);
        assert_eq!(r.recent.iter().map(|x| x.endpoint.ip.as_str()).collect::<Vec<_>>(), ["51.68.218.220", "208.115.234.194"]);
        // Date.parse('2025-07-11T18:37:26.047132+02:00')
        assert_eq!(r.recent[1].joined, 1_752_251_846_047.0);
        assert_eq!(r.profile_name.as_deref(), Some("Survivor"));
        let empty = parse_settings(&Value::Null);
        assert!(empty.favourites.is_empty() && empty.recent.is_empty() && empty.profile_name.is_none());
    }

    #[test]
    fn parses_iso_dates() {
        assert_eq!(parse_iso_ms("1970-01-01T00:00:00Z"), Some(0.0));
        assert_eq!(parse_iso_ms("2025-08-01T10:00:00+02:00"), Some(1_754_035_200_000.0));
        assert_eq!(parse_iso_ms("bad"), None);
    }

    #[test]
    fn maps_query_endpoints_to_game_ports() {
        let known = parse_server_cache(&serde_json::json!([{"endpoint": {"ip": "85.209.54.6", "port": 27019}, "gamePort": 2302, "name": "Test"}, {"endpoint": {}, "gamePort": 1}]));
        assert_eq!(known.len(), 1);
        assert_eq!(known["85.209.54.6:27019"], (2302, "Test".to_string()));
    }

    #[test]
    fn found_only_with_settings_and_newest_folder_wins() {
        let dir = temp("one");
        assert!(!read(std::slice::from_ref(&dir)).found);
        fs::write(dir.join("settings.json"), settings().to_string()).unwrap();
        let data = read(std::slice::from_ref(&dir));
        assert!(data.found && data.favourites.len() == 2 && data.known.is_empty());

        let missing = temp("none");
        let older = temp("old");
        fs::write(older.join("settings.json"), r#"{"favourites":[]}"#).unwrap();
        let file = fs::File::options().write(true).open(older.join("settings.json")).unwrap();
        file.set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_577_836_800)).unwrap();
        let data = read(&[missing.clone(), older, dir.clone()]);
        assert_eq!(data.dir.as_deref(), Some(dir.as_path()));
        assert_eq!(data.favourites.len(), 2);
        assert!(!read(&[missing]).found);
        assert!(!read(&[]).found);
    }

    #[test]
    fn remembers_a_picked_folder() {
        let app = temp("app");
        let program = temp("program");
        fs::create_dir_all(program.join("data")).unwrap();
        fs::write(program.join("data").join("settings.json"), settings().to_string()).unwrap();
        let files = ImportFiles::new(&app, Some(temp("docs")));
        assert_eq!(files.choose(&program), Some(program.join("data")));
        let preview = files.preview();
        assert!(preview.found && preview.favourites == 2 && preview.imported_at.is_none());
        files.mark_imported(5.0);
        assert_eq!(files.preview().imported_at, Some(5.0));
        assert_eq!(files.choose(&temp("empty")), None);
    }
}
