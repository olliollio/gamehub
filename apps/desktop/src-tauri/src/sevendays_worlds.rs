//! Worlds 7 Days to Die downloaded from servers. The game keeps one folder per server world in
//! `%APPDATA%\7DaysToDie\SavesLocal\<32 hex>` and reuses it on the next join, but never deletes one
//! itself (only by hand in its "Data Management" window). Each 6K–10K world is 70–200 MB, so
//! trying many servers fills the disk (Olli, 2026-12-18). Read from the folders on 2026-12-18:
//! `hosts.txt` = `ip:port` of the server, `RemoteWorldInfo.xml` = world, game name and version,
//! `World\completed` = the download finished.

use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalWorld {
    /// Folder name below SavesLocal.
    pub id: String,
    /// `ip:port` of the server(s) the world came from (hosts.txt).
    pub servers: Vec<String>,
    pub world_name: Option<String>,
    pub game_name: Option<String>,
    pub game_version: Option<String>,
    /// Bytes on disk.
    pub size: u64,
    /// Newest file change, ms since 1970: the last time the world was played (or downloaded).
    pub last_used: Option<f64>,
    /// The download finished (`World\completed` marker).
    pub complete: bool,
}

/// `%APPDATA%\7DaysToDie\SavesLocal`, where the game keeps downloaded server worlds.
pub fn saves_local_dir() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    Some(PathBuf::from(appdata).join("7DaysToDie").join("SavesLocal"))
}

/// A folder name the game writes (hex GUID); anything else is not touched.
pub fn is_world_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit())
}

/// All downloaded worlds below `dir`, biggest first. Empty when the folder does not exist.
pub fn list(dir: &Path) -> Vec<LocalWorld> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<LocalWorld> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let id = e.file_name().to_str()?.to_string();
            is_world_id(&id).then(|| read_world(&e.path(), id))
        })
        .collect();
    out.sort_by_key(|w| std::cmp::Reverse(w.size));
    out
}

fn read_world(path: &Path, id: String) -> LocalWorld {
    let servers = std::fs::read_to_string(path.join("hosts.txt"))
        .map(|text| parse_hosts(&text))
        .unwrap_or_default();
    let info = std::fs::read_to_string(path.join("RemoteWorldInfo.xml")).unwrap_or_default();
    let (size, newest) = folder_size(path);
    LocalWorld {
        id,
        servers,
        world_name: xml_attr(&info, "worldName"),
        game_name: xml_attr(&info, "gameName"),
        game_version: xml_attr(&info, "gameVersion"),
        size,
        last_used: newest
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as f64),
        complete: path.join("World").join("completed").exists(),
    }
}

/// `ip:port` lines of hosts.txt (at most 8, each short).
pub fn parse_hosts(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && l.len() <= 64 && l.contains(':') && !l.contains(char::is_whitespace))
        .take(8)
        .map(str::to_string)
        .collect()
}

/// Value of `name="…"` in a one-element XML file, unescaped; None when missing or empty.
pub fn xml_attr(xml: &str, name: &str) -> Option<String> {
    let needle = format!(" {name}=\"");
    let start = xml.find(&needle)? + needle.len();
    let end = start + xml[start..].find('"')?;
    let value = xml[start..end]
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&");
    let value = value.trim();
    (!value.is_empty()).then(|| value.chars().take(120).collect())
}

/// Bytes of all files below `path` and the newest change among them. Links are not followed.
fn folder_size(path: &Path) -> (u64, Option<std::time::SystemTime>) {
    let mut size = 0;
    let mut newest = None;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let Ok(meta) = entry.path().symlink_metadata() else { continue };
            if meta.is_dir() {
                stack.push(entry.path());
            } else if meta.is_file() {
                size += meta.len();
                if let Ok(t) = meta.modified() {
                    newest = newest.max(Some(t));
                }
            }
        }
    }
    (size, newest)
}

/// Deletes the worlds `ids` below `dir`; returns the bytes freed. Stops at the first folder that
/// cannot be deleted (the game may hold it open).
pub fn delete(dir: &Path, ids: &[String]) -> Result<u64, String> {
    let mut freed = 0;
    for id in ids {
        if !is_world_id(id) {
            return Err("This is not a world folder of 7 Days to Die.".into());
        }
        let path = dir.join(id);
        if !path.is_dir() {
            continue;
        }
        let (size, _) = folder_size(&path);
        std::fs::remove_dir_all(&path).map_err(|e| {
            log::warn!("[7DTD] delete world {id}: {e}");
            "A world could not be deleted. Close 7 Days to Die and try again.".to_string()
        })?;
        log::info!("[7DTD] deleted world {id} ({size} bytes)");
        freed += size;
    }
    Ok(freed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_world_info() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<RemoteWorldInfo gameName="SurvivalistLostV4" worldName="SURVIVALIST Lost Territories 8K V4" gameVersion="V.3.50.16" saveSize="416637484" />"#;
        assert_eq!(xml_attr(xml, "worldName").as_deref(), Some("SURVIVALIST Lost Territories 8K V4"));
        assert_eq!(xml_attr(xml, "gameName").as_deref(), Some("SurvivalistLostV4"));
        assert_eq!(xml_attr(xml, "gameVersion").as_deref(), Some("V.3.50.16"));
        assert_eq!(xml_attr(xml, "missing"), None);
        assert_eq!(xml_attr(r#"<X worldName="A &amp; B" />"#, "worldName").as_deref(), Some("A & B"));
        assert_eq!(parse_hosts("82.25.45.136:26900\r\n\r\n"), vec!["82.25.45.136:26900"]);
        assert!(parse_hosts("no host here\n").is_empty());
    }

    #[test]
    fn lists_and_deletes_worlds() {
        let dir = std::env::temp_dir().join(format!("gamehub-7dtd-worlds-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let world = dir.join("8806AE755BD6A64DB1B65D02FB051A07");
        std::fs::create_dir_all(world.join("World")).unwrap();
        std::fs::write(world.join("hosts.txt"), "82.25.45.136:26900").unwrap();
        std::fs::write(world.join("RemoteWorldInfo.xml"), r#"<RemoteWorldInfo worldName="Navezgane" gameVersion="V.3.50.16" />"#).unwrap();
        std::fs::write(world.join("World").join("dtm_processed.raw"), vec![0u8; 1000]).unwrap();
        std::fs::write(world.join("World").join("completed"), "").unwrap();
        std::fs::create_dir_all(dir.join("NotAWorld")).unwrap();

        let worlds = list(&dir);
        assert_eq!(worlds.len(), 1);
        let w = &worlds[0];
        assert_eq!((w.servers.clone(), w.world_name.as_deref(), w.complete), (vec!["82.25.45.136:26900".to_string()], Some("Navezgane"), true));
        assert!(w.size >= 1000 && w.last_used.is_some());

        assert!(delete(&dir, &["..".to_string()]).is_err());
        assert!(delete(&dir, &["NotAWorld".to_string()]).is_err());
        assert!(delete(&dir, &[w.id.clone()]).unwrap() >= 1000);
        assert!(list(&dir).is_empty());
        assert!(dir.join("NotAWorld").is_dir());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
