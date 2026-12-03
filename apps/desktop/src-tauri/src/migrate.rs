//! Takes over the data of earlier GameHub builds on the first start (the Electron app and the
//! "GameHub Tauri Test" trial), so favourites, notes, settings, mod history and the DZSA import
//! state carry over. The files have the same format. Copies only, and only when this app has no
//! settings yet; the newest of the old folders wins.

use std::fs;
use std::path::{Path, PathBuf};

const FILES: [&str; 6] = ["settings.json", "mod-update-stamps.json", "mod-usage.json", "download-speed.json", "dzsa-import.json", "dzsa-folder.json"];

/// Where earlier builds kept their data: the Electron app (installed builds use the product
/// name, development builds the package name) and the Tauri trial (its identifier).
pub fn electron_dirs() -> Vec<PathBuf> {
    let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) else { return Vec::new() };
    vec![appdata.join("GameHub"), appdata.join("@gamehub").join("desktop"), appdata.join("app.gamehub.launcher.tauri-trial")]
}

/// Copies the data of the candidate folder whose settings.json changed last. Returns the folder
/// it came from, or None when nothing was copied.
pub fn from_electron(candidates: &[PathBuf], data_dir: &Path) -> Option<PathBuf> {
    if data_dir.join("settings.json").exists() {
        return None;
    }
    let source = candidates
        .iter()
        .filter(|d| d.as_path() != data_dir)
        .filter_map(|d| Some((fs::metadata(d.join("settings.json")).ok()?.modified().ok()?, d)))
        .max_by_key(|(t, _)| *t)
        .map(|(_, d)| d.clone())?;
    fs::create_dir_all(data_dir).ok()?;
    for file in FILES {
        let from = source.join(file);
        if from.is_file() {
            if let Err(e) = fs::copy(&from, data_dir.join(file)) {
                log::warn!("[Migrate] {file} not copied: {e}");
            }
        }
    }
    log::info!("[Migrate] took over the Electron app's data from {}", source.display());
    Some(source)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("gh-migrate-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn copies_once_and_never_overwrites() {
        let electron = temp("electron");
        fs::write(electron.join("settings.json"), r#"{"profileName":"Olli"}"#).unwrap();
        fs::write(electron.join("mod-usage.json"), "{}").unwrap();
        fs::write(electron.join("unrelated.log"), "x").unwrap();
        let empty = temp("empty");
        let target = temp("target").join("data");

        assert_eq!(from_electron(&[empty.clone(), electron.clone()], &target), Some(electron.clone()));
        assert!(target.join("mod-usage.json").exists());
        assert!(!target.join("unrelated.log").exists());
        assert!(electron.join("settings.json").exists());

        fs::write(target.join("settings.json"), r#"{"profileName":"New"}"#).unwrap();
        assert_eq!(from_electron(&[electron], &target), None);
        assert!(fs::read_to_string(target.join("settings.json")).unwrap().contains("New"));
        assert_eq!(from_electron(&[empty], &temp("other")), None);
    }
}
