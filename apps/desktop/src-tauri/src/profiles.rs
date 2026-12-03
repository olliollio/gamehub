//! DayZ player profiles (port of dayz-core's profiles.ts).
//!
//! A profile called "Bob" is a set of files: `Bob_settings.DayZProfile` (game options),
//! `Bob.core.xml` and `Bob.dayz_preset_User.xml` (control presets and keybinds). The profile of
//! the Windows account lives in `Documents\DayZ`; every other one DayZ creates in
//! `Documents\DayZ Other Profiles\<name>` when started with `-name=<name>`. The DayZ folder also
//! holds engine files with the same extension (`chars.DayZProfile`, `profile.vars.DayZProfile`),
//! so profiles are recognised by the per-profile suffixes only.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const MAIN_PROFILE_DIR: &str = "DayZ";
pub const OTHER_PROFILES_DIR: &str = "DayZ Other Profiles";

const SETTINGS_SUFFIX: &str = "_settings.DayZProfile";
const CORE_SUFFIX: &str = ".core.xml";
const PRESET_SUFFIX: &str = ".dayz_preset_User.xml";
/// Shared file of a profile folder; copied along so a clone keeps its variables.
const VARS_FILE: &str = "profile.vars.DayZProfile";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub name: String,
    /// `main` = the Windows account's profile in Documents\DayZ.
    pub location: &'static str,
    #[serde(skip)]
    pub dir: PathBuf,
    pub has_keybinds: bool,
    /// Unix ms of the newest profile file.
    pub last_modified: f64,
}

fn ends_with_ci(name: &str, suffix: &str) -> bool {
    name.len() > suffix.len() && name.is_char_boundary(name.len() - suffix.len()) && name[name.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
}

/// Profile name a file belongs to, or None when it is not a per-profile file.
pub fn profile_name_of(file_name: &str) -> Option<&str> {
    [SETTINGS_SUFFIX, CORE_SUFFIX, PRESET_SUFFIX].iter().find(|s| ends_with_ci(file_name, s)).map(|s| &file_name[..file_name.len() - s.len()])
}

/// Usable for `-name=` and as a folder name: 1–32 characters, no path separators or characters
/// Windows forbids, no leading/trailing spaces or trailing dots, no reserved device names.
pub fn is_valid_profile_name(name: &str) -> bool {
    let len = name.chars().count();
    if len == 0 || len > 32 || name != name.trim() || name.ends_with('.') {
        return false;
    }
    if name.chars().any(|c| "<>:\"/\\|?*".contains(c) || (c as u32) < 0x20) {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    let reserved = ["con", "prn", "aux", "nul"].contains(&lower.as_str())
        || ((lower.starts_with("com") || lower.starts_with("lpt")) && lower.len() == 4 && lower.as_bytes()[3].is_ascii_digit());
    !reserved
}

fn mtime_ms(p: &Path) -> Option<f64> {
    let t = fs::metadata(p).ok()?.modified().ok()?;
    Some(t.duration_since(UNIX_EPOCH).ok()?.as_millis() as f64)
}

fn profiles_in(dir: &Path, location: &'static str) -> Vec<Profile> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    let mut order: Vec<String> = Vec::new();
    let mut by_name: HashMap<String, Profile> = HashMap::new();
    for entry in entries.flatten() {
        let file = entry.file_name().to_string_lossy().to_string();
        let Some(name) = profile_name_of(&file) else { continue };
        let Some(mtime) = mtime_ms(&entry.path()) else { continue };
        let key = name.to_lowercase();
        let profile = by_name.entry(key.clone()).or_insert_with(|| {
            order.push(key.clone());
            Profile { name: name.to_string(), location, dir: dir.to_path_buf(), has_keybinds: false, last_modified: 0.0 }
        });
        if ends_with_ci(&file, PRESET_SUFFIX) || ends_with_ci(&file, CORE_SUFFIX) {
            profile.has_keybinds = true;
        }
        profile.last_modified = profile.last_modified.max(mtime);
    }
    order.into_iter().filter_map(|k| by_name.remove(&k)).collect()
}

/// All profiles under the given Documents folder, most recently used first.
pub fn list_profiles(documents: &Path) -> Vec<Profile> {
    let mut all = profiles_in(&documents.join(MAIN_PROFILE_DIR), "main");
    let other_root = documents.join(OTHER_PROFILES_DIR);
    if let Ok(folders) = fs::read_dir(&other_root) {
        for folder in folders.flatten() {
            let folder_name = folder.file_name().to_string_lossy().to_string();
            // A folder only counts when it holds the profile named like the folder.
            if let Some(p) = profiles_in(&folder.path(), "other").into_iter().find(|p| p.name.eq_ignore_ascii_case(&folder_name)) {
                all.push(p);
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    all.retain(|p| seen.insert(p.name.to_lowercase()));
    all.sort_by(|a, b| b.last_modified.total_cmp(&a.last_modified));
    all
}

pub fn find_profile(documents: &Path, name: &str) -> Option<Profile> {
    list_profiles(documents).into_iter().find(|p| p.name.eq_ignore_ascii_case(name))
}

/// Copies a profile under a new name into `DayZ Other Profiles\<new_name>`: keybinds, control
/// presets and game options. Nothing existing is overwritten.
pub fn clone_profile(documents: &Path, source_name: &str, new_name: &str) -> Result<Profile, String> {
    if !is_valid_profile_name(new_name) {
        return Err("Use 1–32 characters without \\ / : * ? \" < > | and no leading or trailing spaces.".into());
    }
    let source = find_profile(documents, source_name).ok_or_else(|| format!("DayZ has no profile called \"{source_name}\"."))?;
    if find_profile(documents, new_name).is_some() {
        return Err(format!("A profile called \"{new_name}\" already exists."));
    }
    let target = documents.join(OTHER_PROFILES_DIR).join(new_name);
    if target.exists() {
        return Err(format!("The folder \"{}\" already exists.", target.display()));
    }
    let mut copies: Vec<(PathBuf, PathBuf)> = Vec::new();
    for suffix in [SETTINGS_SUFFIX, CORE_SUFFIX, PRESET_SUFFIX] {
        let from = source.dir.join(format!("{}{suffix}", source.name));
        if from.exists() {
            copies.push((from, target.join(format!("{new_name}{suffix}"))));
        }
    }
    let vars = source.dir.join(VARS_FILE);
    if vars.exists() {
        copies.push((vars, target.join(VARS_FILE)));
    }
    if copies.is_empty() {
        return Err(format!("The profile \"{}\" has no files to copy.", source.name));
    }
    let copy = || -> std::io::Result<()> {
        fs::create_dir_all(&target)?;
        for (from, to) in &copies {
            fs::copy(from, to)?;
        }
        rename_player_name(&target.join(format!("{new_name}{SETTINGS_SUFFIX}")), new_name)
    };
    if let Err(e) = copy() {
        let _ = fs::remove_dir_all(&target);
        return Err(format!("Copying failed: {e}"));
    }
    find_profile(documents, new_name).ok_or_else(|| "The copy was written but DayZ would not find it.".into())
}

/// Keeps the copied options file consistent with the new name (`playerName="…";`). The file is
/// treated as bytes (DayZ writes it in a Windows code page), only the name is swapped.
fn rename_player_name(settings_file: &Path, new_name: &str) -> std::io::Result<()> {
    let Ok(content) = fs::read(settings_file) else { return Ok(()) };
    let key = b"playerName=\"";
    let Some(start) = content.windows(key.len()).position(|w| w == key) else { return Ok(()) };
    let value_start = start + key.len();
    let Some(len) = content[value_start..].iter().position(|b| *b == b'"') else { return Ok(()) };
    if content.get(value_start + len + 1) != Some(&b';') {
        return Ok(());
    }
    let mut next = content[..value_start].to_vec();
    next.extend(new_name.replace('"', "").bytes());
    next.extend_from_slice(&content[value_start + len..]);
    fs::write(settings_file, next)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_documents(tag: &str) -> PathBuf {
        let docs = std::env::temp_dir().join(format!("gh-docs-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&docs);
        let main = docs.join("DayZ");
        fs::create_dir_all(&main).unwrap();
        for f in ["chars.DayZProfile", "news.DayZProfile", "profile.vars.DayZProfile", "DayZ.cfg"] {
            fs::write(main.join(f), "x").unwrap();
        }
        fs::write(main.join("Olli_settings.DayZProfile"), "version=1;\nplayerName=\"olli\";\nfov=0.9;\n").unwrap();
        fs::write(main.join("Olli.core.xml"), "<core/>").unwrap();
        fs::write(main.join("Olli.dayz_preset_User.xml"), "<keys/>").unwrap();
        let other = docs.join("DayZ Other Profiles").join("Server");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("Server_settings.DayZProfile"), "version=1;").unwrap();
        fs::create_dir_all(docs.join("DayZ Other Profiles").join("Empty")).unwrap();
        docs
    }

    #[test]
    fn recognises_profile_files() {
        assert_eq!(profile_name_of("Olli_settings.DayZProfile"), Some("Olli"));
        assert_eq!(profile_name_of("Olli.dayz_preset_User.xml"), Some("Olli"));
        assert_eq!(profile_name_of("chars.DayZProfile"), None);
        assert_eq!(profile_name_of("profile.vars.DayZProfile"), None);
    }

    #[test]
    fn lists_main_and_other_profiles() {
        let docs = fake_documents("list");
        let mut got: Vec<_> = list_profiles(&docs).into_iter().map(|p| (p.name, p.location, p.has_keybinds)).collect();
        got.sort();
        assert_eq!(got, vec![("Olli".into(), "main", true), ("Server".into(), "other", false)]);
    }

    #[test]
    fn clones_with_keybinds_under_new_name() {
        let docs = fake_documents("clone");
        clone_profile(&docs, "olli", "Bandit").unwrap();
        let dir = docs.join("DayZ Other Profiles").join("Bandit");
        assert!(dir.join("Bandit.dayz_preset_User.xml").exists());
        assert!(dir.join("Bandit.core.xml").exists());
        assert!(dir.join("profile.vars.DayZProfile").exists());
        assert!(fs::read_to_string(dir.join("Bandit_settings.DayZProfile")).unwrap().contains("playerName=\"Bandit\";"));
        assert!(list_profiles(&docs).iter().any(|p| p.name == "Bandit"));
        assert!(clone_profile(&docs, "Olli", "Bandit").is_err());
        assert!(clone_profile(&docs, "Nobody", "X").is_err());
        assert!(clone_profile(&docs, "Olli", "bad/name").is_err());
    }

    #[test]
    fn validates_names() {
        assert!(is_valid_profile_name("Survivor 42"));
        assert!(!is_valid_profile_name(""));
        assert!(!is_valid_profile_name(" lead"));
        assert!(!is_valid_profile_name("a:b"));
        assert!(!is_valid_profile_name("CON"));
        assert!(!is_valid_profile_name("COM1"));
        assert!(!is_valid_profile_name(&"x".repeat(33)));
    }
}
