//! Installed DayZ Workshop mods on this PC, read from Steam's files.

use crate::steam::{vdf, DAYZ_APP_ID};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct InstalledMod {
    pub workshop_id: String,
    /// Size in bytes as reported by Steam (0 when unknown).
    pub size: u64,
    /// Workshop `time_updated` of the installed copy, unix seconds (0 when unknown).
    pub time_updated: u64,
    #[allow(dead_code)]
    pub time_touched: u64,
    /// Display name from the mod's meta.cpp.
    pub name: Option<String>,
    #[allow(dead_code)]
    pub dir: PathBuf,
}

#[derive(Debug, Clone, Default)]
pub struct InstalledModScan {
    pub mods: Vec<InstalledMod>,
    /// Lower-cased `@Folder` / `Folder` names from DayZ's `!Workshop` and `!dzsal` junctions → workshop id.
    pub junction_map: HashMap<String, String>,
}

impl InstalledModScan {
    pub fn ids(&self) -> HashSet<String> {
        self.mods.iter().map(|m| m.workshop_id.clone()).collect()
    }
}

pub fn content_dir(library: &Path) -> PathBuf {
    library.join("steamapps").join("workshop").join("content").join(DAYZ_APP_ID)
}

#[allow(dead_code)]
pub fn download_dir(library: &Path) -> PathBuf {
    library.join("steamapps").join("workshop").join("downloads").join(DAYZ_APP_ID)
}

fn acf_path(library: &Path) -> PathBuf {
    library.join("steamapps").join("workshop").join(format!("appworkshop_{DAYZ_APP_ID}.acf"))
}

pub fn is_workshop_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit())
}

fn int(o: &[(String, vdf::Value)], key: &str) -> u64 {
    o.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).and_then(|(_, v)| v.str()).and_then(|s| s.trim().parse().ok()).unwrap_or(0)
}

/// `appworkshop_221100.acf` of one library: id → (size, timeupdated, timetouched).
/// Entries with size 0 are skipped: Steam writes them before the download has finished.
fn read_acf(library: &Path) -> Vec<(String, u64, u64, u64)> {
    let Ok(text) = fs::read_to_string(acf_path(library)) else { return Vec::new() };
    let root = vdf::parse(&text);
    let Some(app) = root.get("AppWorkshop").and_then(vdf::Value::object) else { return Vec::new() };
    let section = |name: &str| app.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).and_then(|(_, v)| v.object());
    let details = section("WorkshopItemDetails");
    let mut out = Vec::new();
    for (id, data) in section("WorkshopItemsInstalled").map(|v| v.as_slice()).unwrap_or_default() {
        let Some(data) = data.object() else { continue };
        let size = int(data, "size");
        if size == 0 || !is_workshop_id(id) {
            continue;
        }
        let touched = details.and_then(|d| d.iter().find(|(k, _)| k == id)).and_then(|(_, v)| v.object()).map(|o| int(o, "timetouched")).unwrap_or(0);
        out.push((id.clone(), size, int(data, "timeupdated"), touched));
    }
    out
}

/// The `name = "…"` entry of a mod's meta.cpp.
pub fn read_mod_name(dir: &Path) -> Option<String> {
    let text = fs::read(dir.join("meta.cpp")).ok()?;
    let text = String::from_utf8_lossy(&text);
    for line in text.lines() {
        let line = line.trim_start();
        let Some(rest) = line.strip_prefix("name") else { continue };
        let rest = rest.trim_start();
        let Some(rest) = rest.strip_prefix('=') else { continue };
        let rest = rest.trim_start().strip_prefix('"')?;
        let name = rest.split('"').next()?.trim();
        return (!name.is_empty()).then(|| name.to_string());
    }
    None
}

fn dir_has_entries(dir: &Path) -> bool {
    fs::read_dir(dir).map(|mut d| d.next().is_some()).unwrap_or(false)
}

/// Workshop id a DayZ `!Workshop\@Mod` junction points to.
fn junction_target(link: &Path) -> Option<String> {
    for target in [fs::canonicalize(link).ok(), fs::read_link(link).ok()].into_iter().flatten() {
        let name = target.file_name()?.to_string_lossy().to_string();
        if (6..=20).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_digit()) {
            return Some(name);
        }
    }
    None
}

fn junction_map(libraries: &[PathBuf]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for lib in libraries {
        let dayz = lib.join("steamapps").join("common").join("DayZ");
        for folder in ["!Workshop", "!dzsal"] {
            let Ok(entries) = fs::read_dir(dayz.join(folder)) else { continue };
            for e in entries.flatten() {
                let Some(id) = junction_target(&e.path()) else { continue };
                let entry = e.file_name().to_string_lossy().to_string();
                let bare = entry.trim_start_matches('@').to_string();
                for key in [entry.to_lowercase(), format!("@{bare}").to_lowercase(), bare.to_lowercase()] {
                    map.entry(key).or_insert_with(|| id.clone());
                }
            }
        }
    }
    map
}

/// Installed mods across all libraries: Steam's ACF first (accurate sizes and dates), then a
/// folder scan for mods the ACF does not know (partial installs, copied mods).
pub fn scan(libraries: &[PathBuf]) -> InstalledModScan {
    let mut mods: Vec<InstalledMod> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for lib in libraries {
        for (id, size, updated, touched) in read_acf(lib) {
            let dir = content_dir(lib).join(&id);
            if seen.contains(&id) || !dir.exists() {
                continue;
            }
            seen.insert(id.clone());
            mods.push(InstalledMod { workshop_id: id, size, time_updated: updated, time_touched: touched, name: read_mod_name(&dir), dir });
        }
    }
    for lib in libraries {
        let Ok(entries) = fs::read_dir(content_dir(lib)) else { continue };
        for e in entries.flatten() {
            let id = e.file_name().to_string_lossy().to_string();
            if !is_workshop_id(&id) || seen.contains(&id) || !dir_has_entries(&e.path()) {
                continue;
            }
            seen.insert(id.clone());
            mods.push(InstalledMod { workshop_id: id, size: 0, time_updated: 0, time_touched: 0, name: read_mod_name(&e.path()), dir: e.path() });
        }
    }
    InstalledModScan { mods, junction_map: junction_map(libraries) }
}

/// Cheap change marker: modification times of each library's ACF and content folder.
pub fn fingerprint(libraries: &[PathBuf]) -> String {
    let mtime = |p: PathBuf| fs::metadata(p).and_then(|m| m.modified()).map(|t| format!("{t:?}")).unwrap_or_else(|_| "-".into());
    libraries.iter().map(|l| format!("{}|{}|{}", l.display(), mtime(acf_path(l)), mtime(content_dir(l)))).collect::<Vec<_>>().join(";")
}

/// Lower-case, drop `@`, whitespace, `_`, `-` and a trailing version like `v2.1`.
pub fn normalise_mod_name(name: &str) -> String {
    let s: String = name.to_lowercase().chars().filter(|c| !matches!(c, '@' | '_' | '-') && !c.is_whitespace()).collect();
    // trailing v\d+[\d.]*
    if let Some(pos) = s.rfind('v') {
        let tail = &s[pos + 1..];
        if !tail.is_empty() && tail.as_bytes()[0].is_ascii_digit() && tail.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
            return s[..pos].to_string();
        }
    }
    s
}

pub struct ModMatch {
    /// (requirement, installed workshop id)
    pub installed: Vec<(String, String)>,
    pub missing: Vec<String>,
}

/// Which required mods are installed. Requirements are workshop ids, with names as a fallback.
pub fn match_required(required: &[String], scan: &InstalledModScan) -> ModMatch {
    let ids = scan.ids();
    let by_name: HashMap<String, &String> = scan.mods.iter().filter_map(|m| m.name.as_ref().map(|n| (normalise_mod_name(n), &m.workshop_id))).collect();
    let by_junction: HashMap<String, &String> = scan.junction_map.iter().map(|(n, id)| (normalise_mod_name(n), id)).collect();
    let mut out = ModMatch { installed: Vec::new(), missing: Vec::new() };
    for raw in required {
        let req = raw.trim();
        if req.is_empty() {
            continue;
        }
        if ids.contains(req) {
            out.installed.push((req.to_string(), req.to_string()));
            continue;
        }
        let norm = normalise_mod_name(req);
        let hit = [
            scan.junction_map.get(&req.to_lowercase()),
            scan.junction_map.get(&format!("@{req}").to_lowercase()),
            by_name.get(&norm).copied(),
            by_junction.get(&norm).copied(),
        ]
        .into_iter()
        .flatten()
        .find(|id| ids.contains(*id));
        match hit {
            Some(id) => out.installed.push((req.to_string(), id.clone())),
            None => out.missing.push(req.to_string()),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalises_names() {
        assert_eq!(normalise_mod_name("@Community-Framework v1.2"), "communityframework");
        assert_eq!(normalise_mod_name("Dabs_Framework"), "dabsframework");
    }

    #[test]
    fn matches_by_id_and_name() {
        let scan = InstalledModScan {
            mods: vec![InstalledMod { workshop_id: "1559212036".into(), size: 1, time_updated: 0, time_touched: 0, name: Some("Community Framework".into()), dir: PathBuf::new() }],
            junction_map: HashMap::new(),
        };
        let m = match_required(&["1559212036".into(), "@CommunityFramework".into(), "999".into()], &scan);
        assert_eq!(m.installed.len(), 2);
        assert_eq!(m.missing, vec!["999".to_string()]);
    }
}
