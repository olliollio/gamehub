//! Finds Steam, its library folders, DayZ and the installed Workshop mods.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

pub const DAYZ_APP_ID: &str = "221100";

const DEFAULT_STEAM_DIRS: [&str; 4] = [r"C:\Program Files (x86)\Steam", r"C:\Program Files\Steam", r"D:\Steam", r"E:\Steam"];

#[cfg(windows)]
fn steam_path_from_registry() -> Option<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    let candidates = [
        (HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
        (HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", "InstallPath"),
    ];
    candidates.iter().find_map(|(hive, key, value)| {
        let path: String = RegKey::predef(*hive).open_subkey(key).ok()?.get_value(value).ok()?;
        let path = path.trim().replace('/', "\\");
        (!path.is_empty()).then(|| PathBuf::from(path))
    })
}

#[cfg(not(windows))]
fn steam_path_from_registry() -> Option<PathBuf> {
    None
}

pub fn is_steam_dir(dir: &Path) -> bool {
    dir.join("steam.exe").exists() || dir.join("steamapps").exists()
}

/// Steam client folder: registry first, then the usual install folders.
pub fn find_steam_path() -> Option<PathBuf> {
    if let Some(p) = steam_path_from_registry().filter(|p| is_steam_dir(p)) {
        return Some(p);
    }
    DEFAULT_STEAM_DIRS.iter().map(PathBuf::from).find(|p| is_steam_dir(p))
}

/// A Steam library and the app ids Steam says are installed in it.
struct Library {
    path: PathBuf,
    app_ids: Vec<String>,
}

/// All Steam library folders, the main Steam folder first, without duplicates.
fn libraries(steam: &Path) -> Vec<Library> {
    let mut out = vec![Library { path: steam.to_path_buf(), app_ids: Vec::new() }];
    let mut seen: HashSet<String> = HashSet::from([norm(steam)]);
    let Ok(text) = fs::read_to_string(steam.join("steamapps").join("libraryfolders.vdf")) else {
        return out;
    };
    let root = vdf::parse(&text);
    let Some(folders) = root.get("libraryfolders").and_then(vdf::Value::object) else {
        return out;
    };
    for (key, entry) in folders {
        if !key.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let (path, app_ids) = match entry {
            vdf::Value::Str(p) => (p.clone(), Vec::new()),
            vdf::Value::Obj(o) => {
                let Some(p) = o.iter().find(|(k, _)| k.eq_ignore_ascii_case("path")).and_then(|(_, v)| v.str()) else {
                    continue;
                };
                let apps = o.iter().find(|(k, _)| k == "apps").and_then(|(_, v)| v.object()).map(|a| a.iter().map(|(k, _)| k.clone()).collect()).unwrap_or_default();
                (p.to_string(), apps)
            }
        };
        let path = PathBuf::from(path);
        let k = norm(&path);
        if let Some(existing) = out.iter_mut().find(|l| norm(&l.path) == k) {
            if existing.app_ids.is_empty() {
                existing.app_ids = app_ids;
            }
            continue;
        }
        seen.insert(k);
        out.push(Library { path, app_ids });
    }
    out
}

pub fn library_paths(steam: Option<&Path>) -> Vec<PathBuf> {
    steam.map(|s| libraries(s).into_iter().map(|l| l.path).collect()).unwrap_or_default()
}

/// DayZ client folder in any library; libraries that declare DayZ are looked at first.
pub fn find_dayz_path(steam: Option<&Path>) -> Option<PathBuf> {
    let libs = steam.map(libraries).unwrap_or_default();
    let (declared, rest): (Vec<_>, Vec<_>) = libs.into_iter().partition(|l| l.app_ids.iter().any(|a| a == DAYZ_APP_ID));
    declared.into_iter().chain(rest).map(|l| l.path.join("steamapps").join("common").join("DayZ")).find(|p| p.exists())
}

/// Local DayZ build id from `appmanifest_221100.acf`.
pub fn local_dayz_build(steam: Option<&Path>) -> Option<String> {
    for lib in library_paths(steam) {
        let Ok(text) = fs::read_to_string(lib.join("steamapps").join(format!("appmanifest_{DAYZ_APP_ID}.acf"))) else {
            continue;
        };
        let root = vdf::parse(&text);
        let build = root.get("AppState").and_then(vdf::Value::object).and_then(|o| o.iter().find(|(k, _)| k.eq_ignore_ascii_case("buildid"))).and_then(|(_, v)| v.str());
        if let Some(b) = build {
            return Some(b.to_string());
        }
    }
    None
}

/// Workshop ids of the DayZ mods on disk (folders in `steamapps/workshop/content/221100`).
pub fn installed_mod_ids(steam: Option<&Path>) -> HashSet<String> {
    let mut ids = HashSet::new();
    for lib in library_paths(steam) {
        let Ok(entries) = fs::read_dir(lib.join("steamapps").join("workshop").join("content").join(DAYZ_APP_ID)) else {
            continue;
        };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if !name.is_empty() && name.len() <= 20 && name.chars().all(|c| c.is_ascii_digit()) && e.path().join("addons").is_dir() {
                ids.insert(name);
            }
        }
    }
    ids
}

fn norm(p: &Path) -> String {
    p.to_string_lossy().replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

/// Valve KeyValues (VDF/ACF), tolerant like Steam: comments, `[$WIN32]` conditionals, all values strings.
pub mod vdf {
    pub enum Value {
        Str(String),
        Obj(Vec<(String, Value)>),
    }

    impl Value {
        pub fn object(&self) -> Option<&Vec<(String, Value)>> {
            match self {
                Value::Obj(o) => Some(o),
                Value::Str(_) => None,
            }
        }
        pub fn str(&self) -> Option<&str> {
            match self {
                Value::Str(s) => Some(s),
                Value::Obj(_) => None,
            }
        }
    }

    pub struct Root(Vec<(String, Value)>);

    impl Root {
        pub fn get(&self, key: &str) -> Option<&Value> {
            self.0.iter().find(|(k, _)| k.eq_ignore_ascii_case(key)).map(|(_, v)| v)
        }
    }

    enum Tok {
        Str(String),
        Open,
        Close,
    }

    fn tokens(src: &str) -> Vec<Tok> {
        let c: Vec<char> = src.chars().collect();
        let mut out = Vec::new();
        let mut i = 0;
        while i < c.len() {
            match c[i] {
                ' ' | '\t' | '\r' | '\n' => i += 1,
                '/' if c.get(i + 1) == Some(&'/') => {
                    while i < c.len() && c[i] != '\n' {
                        i += 1;
                    }
                }
                '{' => {
                    out.push(Tok::Open);
                    i += 1;
                }
                '}' => {
                    out.push(Tok::Close);
                    i += 1;
                }
                '[' => {
                    while i < c.len() && c[i] != ']' {
                        i += 1;
                    }
                    i += 1;
                }
                '"' => {
                    let mut s = String::new();
                    i += 1;
                    while i < c.len() && c[i] != '"' {
                        if c[i] == '\\' && i + 1 < c.len() {
                            match c[i + 1] {
                                'n' => s.push('\n'),
                                't' => s.push('\t'),
                                'r' => s.push('\r'),
                                '\\' => s.push('\\'),
                                '"' => s.push('"'),
                                other => {
                                    s.push('\\');
                                    s.push(other);
                                }
                            }
                            i += 2;
                        } else {
                            s.push(c[i]);
                            i += 1;
                        }
                    }
                    i += 1;
                    out.push(Tok::Str(s));
                }
                _ => {
                    let mut s = String::new();
                    while i < c.len() && !matches!(c[i], ' ' | '\t' | '\r' | '\n' | '{' | '}' | '"') {
                        s.push(c[i]);
                        i += 1;
                    }
                    out.push(Tok::Str(s));
                }
            }
        }
        out
    }

    fn object(toks: &[Tok], pos: &mut usize, depth: usize) -> Vec<(String, Value)> {
        let mut out = Vec::new();
        while *pos < toks.len() {
            match &toks[*pos] {
                Tok::Close => {
                    *pos += 1;
                    return out;
                }
                Tok::Open => *pos += 1,
                Tok::Str(key) => {
                    *pos += 1;
                    match toks.get(*pos) {
                        Some(Tok::Open) if depth < 64 => {
                            *pos += 1;
                            out.push((key.clone(), Value::Obj(object(toks, pos, depth + 1))));
                        }
                        Some(Tok::Str(v)) => {
                            *pos += 1;
                            out.push((key.clone(), Value::Str(v.clone())));
                        }
                        _ => return out,
                    }
                }
            }
        }
        out
    }

    pub fn parse(src: &str) -> Root {
        let toks = tokens(src);
        let mut pos = 0;
        Root(object(&toks, &mut pos, 0))
    }
}

#[cfg(test)]
mod tests {
    use super::vdf;

    #[test]
    fn reads_library_folders() {
        let src = r#""libraryfolders" { "0" { "path" "C:\\Program Files (x86)\\Steam" "apps" { "221100" "123" } } "1" { "path" "D:\\SteamLibrary" } }"#;
        let root = vdf::parse(src);
        let folders = root.get("libraryfolders").and_then(vdf::Value::object).unwrap();
        assert_eq!(folders.len(), 2);
        let first = folders[0].1.object().unwrap();
        assert_eq!(first[0].1.str(), Some(r"C:\Program Files (x86)\Steam"));
    }
}
