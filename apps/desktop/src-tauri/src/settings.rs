//! Settings persisted as JSON in the app data folder (same format as the Electron app).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_RECENT: usize = 20;
const MAX_FAVORITES: usize = 500;
const MAX_NOTES: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SavedServer {
    pub host: String,
    pub port: u16,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub query_port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_joined: Option<f64>,
}

impl SavedServer {
    pub fn key(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }

    fn is_valid(&self) -> bool {
        !self.host.is_empty() && self.host.len() <= 253 && self.port >= 1 && self.query_port != Some(0)
    }

    fn clamp(mut self) -> Self {
        if let Some(name) = &self.name {
            self.name = Some(name.chars().take(256).collect());
        }
        self
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub steam_path: Option<String>,
    pub dayz_path: Option<String>,
    pub profile_name: String,
    pub extra_args: String,
    pub windowed: bool,
    pub empty_world: bool,
    pub favorites: Vec<SavedServer>,
    pub recent: Vec<SavedServer>,
    /// Rust's favourites and played servers, kept apart from DayZ's.
    pub rust_favorites: Vec<SavedServer>,
    pub rust_recent: Vec<SavedServer>,
    /// 7 Days to Die's favourites and played servers.
    pub seven_days_favorites: Vec<SavedServer>,
    pub seven_days_recent: Vec<SavedServer>,
    /// SCUM's favourites and played servers.
    pub scum_favorites: Vec<SavedServer>,
    pub scum_recent: Vec<SavedServer>,
    /// Project Zomboid's favourites and played servers.
    pub pz_favorites: Vec<SavedServer>,
    pub pz_recent: Vec<SavedServer>,
    /// ARK: Survival Ascended's favourites and played servers.
    pub asa_favorites: Vec<SavedServer>,
    pub asa_recent: Vec<SavedServer>,
    pub notes: BTreeMap<String, String>,
    /// Show which Steam friends play DayZ and where. Off until the player turns it on: it reads the
    /// friends list from the Steam client on this PC (nothing leaves the PC).
    pub show_friends: bool,
    /// Streamer mode: the interface hides server names, addresses, notes and friends' names, the
    /// Discord status hides the server.
    pub streamer_mode: bool,
    /// Discord status while DayZ runs. Off until the player turns it on.
    pub discord_status: bool,
    /// The status names the server and has a "Join server" button (else: "On a server").
    pub discord_show_server: bool,
    /// Extra launch parameters for Rust, 7 Days to Die, SCUM, Project Zomboid and ARK (Settings → game tab), added to Steam's start.
    pub rust_extra_args: String,
    pub seven_days_extra_args: String,
    pub scum_extra_args: String,
    pub pz_extra_args: String,
    pub asa_extra_args: String,
    /// A Windows notice when a Rust favourite has wiped (while GameHub runs). On by default.
    pub rust_wipe_alerts: bool,
    /// Last wipe seen per Rust favourite (`host:port` → Unix ms), so each wipe is told once.
    pub rust_wipes_seen: BTreeMap<String, f64>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            steam_path: None,
            dayz_path: None,
            profile_name: String::new(),
            extra_args: String::new(),
            windowed: false,
            empty_world: false,
            favorites: Vec::new(),
            recent: Vec::new(),
            rust_favorites: Vec::new(),
            rust_recent: Vec::new(),
            seven_days_favorites: Vec::new(),
            seven_days_recent: Vec::new(),
            scum_favorites: Vec::new(),
            scum_recent: Vec::new(),
            pz_favorites: Vec::new(),
            pz_recent: Vec::new(),
            asa_favorites: Vec::new(),
            asa_recent: Vec::new(),
            notes: BTreeMap::new(),
            show_friends: false,
            streamer_mode: false,
            discord_status: false,
            discord_show_server: true,
            rust_extra_args: String::new(),
            seven_days_extra_args: String::new(),
            scum_extra_args: String::new(),
            pz_extra_args: String::new(),
            asa_extra_args: String::new(),
            rust_wipe_alerts: true,
            rust_wipes_seen: BTreeMap::new(),
        }
    }
}

/// Fields the UI may change directly (`updateSettings`).
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsPatch {
    #[serde(default, deserialize_with = "nullable")]
    pub steam_path: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable")]
    pub dayz_path: Option<Option<String>>,
    pub profile_name: Option<String>,
    pub extra_args: Option<String>,
    pub windowed: Option<bool>,
    pub empty_world: Option<bool>,
    pub show_friends: Option<bool>,
    pub streamer_mode: Option<bool>,
    pub discord_status: Option<bool>,
    pub discord_show_server: Option<bool>,
    pub rust_extra_args: Option<String>,
    pub seven_days_extra_args: Option<String>,
    pub scum_extra_args: Option<String>,
    pub pz_extra_args: Option<String>,
    pub asa_extra_args: Option<String>,
    pub rust_wipe_alerts: Option<bool>,
}

/// Tells "field missing" (no change) apart from "field is null" (clear it).
fn nullable<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Option<String>>, D::Error> {
    Ok(Some(Option::<String>::deserialize(d)?))
}

impl Settings {
    /// The Discord status may name the server: the player wants it, and streamer mode is off.
    pub fn discord_names_server(&self) -> bool {
        self.discord_show_server && !self.streamer_mode
    }

    /// Applies the same limits as the Electron app's schema.
    fn sanitise(mut self) -> Self {
        self.profile_name = self.profile_name.chars().take(64).collect();
        self.extra_args = self.extra_args.chars().take(1000).collect();
        self.rust_extra_args = self.rust_extra_args.chars().take(1000).collect();
        self.seven_days_extra_args = self.seven_days_extra_args.chars().take(1000).collect();
        self.scum_extra_args = self.scum_extra_args.chars().take(1000).collect();
        self.pz_extra_args = self.pz_extra_args.chars().take(1000).collect();
        self.asa_extra_args = self.asa_extra_args.chars().take(1000).collect();
        self.favorites.retain(SavedServer::is_valid);
        self.favorites.truncate(MAX_FAVORITES);
        self.favorites = self.favorites.into_iter().map(SavedServer::clamp).collect();
        self.recent.retain(SavedServer::is_valid);
        self.recent.truncate(50);
        self.rust_favorites.retain(SavedServer::is_valid);
        self.rust_favorites.truncate(MAX_FAVORITES);
        self.rust_favorites = self.rust_favorites.into_iter().map(SavedServer::clamp).collect();
        self.rust_recent.retain(SavedServer::is_valid);
        self.rust_recent.truncate(50);
        self.seven_days_favorites.retain(SavedServer::is_valid);
        self.seven_days_favorites.truncate(MAX_FAVORITES);
        self.seven_days_favorites = self.seven_days_favorites.into_iter().map(SavedServer::clamp).collect();
        self.seven_days_recent.retain(SavedServer::is_valid);
        self.seven_days_recent.truncate(50);
        self.scum_favorites.retain(SavedServer::is_valid);
        self.scum_favorites.truncate(MAX_FAVORITES);
        self.scum_favorites = self.scum_favorites.into_iter().map(SavedServer::clamp).collect();
        self.scum_recent.retain(SavedServer::is_valid);
        self.scum_recent.truncate(50);
        self.pz_favorites.retain(SavedServer::is_valid);
        self.pz_favorites.truncate(MAX_FAVORITES);
        self.pz_favorites = self.pz_favorites.into_iter().map(SavedServer::clamp).collect();
        self.pz_recent.retain(SavedServer::is_valid);
        self.pz_recent.truncate(50);
        self.asa_favorites.retain(SavedServer::is_valid);
        self.asa_favorites.truncate(MAX_FAVORITES);
        self.asa_favorites = self.asa_favorites.into_iter().map(SavedServer::clamp).collect();
        self.asa_recent.retain(SavedServer::is_valid);
        self.asa_recent.truncate(50);
        // Only favourites are watched: drop the rest (a server taken off the favourites).
        let watched: std::collections::HashSet<String> = self.rust_favorites.iter().map(SavedServer::key).collect();
        self.rust_wipes_seen.retain(|k, t| watched.contains(k) && t.is_finite());
        self.notes.retain(|k, _| k.len() <= 300);
        for text in self.notes.values_mut() {
            *text = text.chars().take(500).collect();
        }
        self
    }
}

pub struct SettingsStore {
    file: PathBuf,
    data: Settings,
}

impl SettingsStore {
    pub fn open(dir: &Path) -> Self {
        let file = dir.join("settings.json");
        let data = load(&file);
        SettingsStore { file, data }
    }

    pub fn get(&self) -> Settings {
        self.data.clone()
    }

    /// The last wipes seen of the Rust favourites (wipe alerts); saved only when something changed.
    pub fn set_rust_wipes_seen(&mut self, seen: BTreeMap<String, f64>) {
        if seen == self.data.rust_wipes_seen {
            return;
        }
        self.data.rust_wipes_seen = seen;
        self.data = std::mem::take(&mut self.data).sanitise();
        self.save();
    }

    pub fn update(&mut self, patch: SettingsPatch) -> Settings {
        let d = &mut self.data;
        if let Some(v) = patch.steam_path {
            d.steam_path = v;
        }
        if let Some(v) = patch.dayz_path {
            d.dayz_path = v;
        }
        if let Some(v) = patch.profile_name {
            d.profile_name = v;
        }
        if let Some(v) = patch.extra_args {
            d.extra_args = v;
        }
        if let Some(v) = patch.windowed {
            d.windowed = v;
        }
        if let Some(v) = patch.empty_world {
            d.empty_world = v;
        }
        if let Some(v) = patch.show_friends {
            d.show_friends = v;
        }
        if let Some(v) = patch.streamer_mode {
            d.streamer_mode = v;
        }
        if let Some(v) = patch.discord_status {
            d.discord_status = v;
        }
        if let Some(v) = patch.discord_show_server {
            d.discord_show_server = v;
        }
        if let Some(v) = patch.rust_extra_args {
            d.rust_extra_args = v;
        }
        if let Some(v) = patch.seven_days_extra_args {
            d.seven_days_extra_args = v;
        }
        if let Some(v) = patch.scum_extra_args {
            d.scum_extra_args = v;
        }
        if let Some(v) = patch.pz_extra_args {
            d.pz_extra_args = v;
        }
        if let Some(v) = patch.asa_extra_args {
            d.asa_extra_args = v;
        }
        if let Some(v) = patch.rust_wipe_alerts {
            d.rust_wipe_alerts = v;
        }
        self.data = std::mem::take(&mut self.data).sanitise();
        self.save();
        self.get()
    }

    /// Favourites and played servers of one game (`rust`, `7dtd`, `scum`, `pz`, `asa`; anything else is DayZ).
    fn lists(&mut self, game: &str) -> (&mut Vec<SavedServer>, &mut Vec<SavedServer>) {
        let d = &mut self.data;
        match game {
            "rust" => (&mut d.rust_favorites, &mut d.rust_recent),
            "7dtd" => (&mut d.seven_days_favorites, &mut d.seven_days_recent),
            "scum" => (&mut d.scum_favorites, &mut d.scum_recent),
            "pz" => (&mut d.pz_favorites, &mut d.pz_recent),
            "asa" => (&mut d.asa_favorites, &mut d.asa_recent),
            _ => (&mut d.favorites, &mut d.recent),
        }
    }

    pub fn toggle_favorite(&mut self, server: SavedServer, game: &str) -> Result<Settings, String> {
        if !server.is_valid() {
            return Err("Invalid server".into());
        }
        let key = server.key();
        let (favorites, _) = self.lists(game);
        if favorites.iter().any(|f| f.key() == key) {
            favorites.retain(|f| f.key() != key);
        } else if favorites.len() < MAX_FAVORITES {
            favorites.push(server.clamp());
        }
        self.save();
        Ok(self.get())
    }

    pub fn remove_recent(&mut self, address: &str, game: &str) -> Settings {
        self.lists(game).1.retain(|r| r.key() != address);
        self.save();
        self.get()
    }

    pub fn set_note(&mut self, address: &str, text: &str) -> Settings {
        let trimmed: String = text.trim().chars().take(500).collect();
        if address.len() <= 300 {
            if trimmed.is_empty() {
                self.data.notes.remove(address);
            } else {
                self.data.notes.insert(address.to_string(), trimmed);
            }
        }
        while self.data.notes.len() > MAX_NOTES {
            let first = self.data.notes.keys().next().cloned();
            if let Some(k) = first {
                self.data.notes.remove(&k);
            }
        }
        self.save();
        self.get()
    }

    pub fn remember_join(&mut self, mut server: SavedServer, now_ms: f64, game: &str) {
        server.last_joined = Some(now_ms);
        let key = server.key();
        let (favorites, recent) = self.lists(game);
        recent.retain(|r| r.key() != key);
        recent.insert(0, server.clone());
        recent.truncate(MAX_RECENT);
        for f in favorites.iter_mut().filter(|f| f.key() == key) {
            if server.name.is_some() {
                f.name = server.name.clone();
            }
            f.last_joined = server.last_joined;
        }
        self.save();
    }

    /// Adds imported servers that GameHub does not know yet; returns how many were new.
    pub fn import_servers(&mut self, favorites: Vec<SavedServer>, recent: Vec<SavedServer>) -> (usize, usize) {
        let mut keys: std::collections::HashSet<String> = self.data.favorites.iter().map(SavedServer::key).collect();
        let new_favs: Vec<SavedServer> = favorites.into_iter().filter(|f| f.is_valid() && keys.insert(f.key())).map(SavedServer::clamp).collect();
        let fav_count = new_favs.len();
        self.data.favorites.extend(new_favs);
        self.data.favorites.truncate(MAX_FAVORITES);

        let mut keys: std::collections::HashSet<String> = self.data.recent.iter().map(SavedServer::key).collect();
        let new_recent: Vec<SavedServer> = recent.into_iter().filter(|r| r.is_valid() && keys.insert(r.key())).map(SavedServer::clamp).collect();
        let new_keys: std::collections::HashSet<String> = new_recent.iter().map(SavedServer::key).collect();
        self.data.recent.extend(new_recent);
        self.data.recent.sort_by(|a, b| b.last_joined.unwrap_or(0.0).total_cmp(&a.last_joined.unwrap_or(0.0)));
        self.data.recent.truncate(MAX_RECENT);
        // Only entries that survived the cut count as added.
        let recent_count = self.data.recent.iter().filter(|r| new_keys.contains(&r.key())).count();
        self.save();
        (fav_count, recent_count)
    }

    /// Writes to a temporary file first, so a crash never leaves half a settings file.
    fn save(&self) {
        if let Some(dir) = self.file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let tmp = self.file.with_extension("json.tmp");
        match serde_json::to_vec_pretty(&self.data) {
            Ok(bytes) => {
                if fs::write(&tmp, bytes).is_ok() {
                    let _ = fs::rename(&tmp, &self.file);
                }
            }
            Err(err) => log::warn!("[Settings] not saved: {err}"),
        }
    }
}

fn load(file: &Path) -> Settings {
    let raw = match fs::read(file) {
        Ok(raw) => raw,
        Err(err) => {
            if err.kind() != std::io::ErrorKind::NotFound {
                keep_broken_copy(file);
            }
            return Settings::default();
        }
    };
    match serde_json::from_slice::<Settings>(&raw) {
        Ok(s) => s.sanitise(),
        Err(_) => {
            keep_broken_copy(file);
            salvage(&raw)
        }
    }
}

/// One bad entry must not cost the player all favourites: keep every field that is valid on its own.
fn salvage(raw: &[u8]) -> Settings {
    let mut out = Settings::default();
    let Ok(serde_json::Value::Object(map)) = serde_json::from_slice::<serde_json::Value>(raw) else {
        return out;
    };
    let field = |k: &str| map.get(k).cloned();
    let list = |k: &str| -> Vec<SavedServer> {
        match field(k) {
            Some(serde_json::Value::Array(items)) => items.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect(),
            _ => Vec::new(),
        }
    };
    out.steam_path = field("steamPath").and_then(|v| v.as_str().map(String::from));
    out.dayz_path = field("dayzPath").and_then(|v| v.as_str().map(String::from));
    out.profile_name = field("profileName").and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
    out.extra_args = field("extraArgs").and_then(|v| v.as_str().map(String::from)).unwrap_or_default();
    out.windowed = field("windowed").and_then(|v| v.as_bool()).unwrap_or(false);
    out.empty_world = field("emptyWorld").and_then(|v| v.as_bool()).unwrap_or(false);
    // A damaged file must not show everything on a stream.
    out.streamer_mode = field("streamerMode").and_then(|v| v.as_bool()).unwrap_or(false);
    out.favorites = list("favorites");
    out.recent = list("recent");
    out.rust_favorites = list("rustFavorites");
    out.rust_recent = list("rustRecent");
    out.seven_days_favorites = list("sevenDaysFavorites");
    out.seven_days_recent = list("sevenDaysRecent");
    if let Some(serde_json::Value::Object(notes)) = field("notes") {
        out.notes = notes.into_iter().filter_map(|(k, v)| v.as_str().map(|t| (k, t.to_string()))).collect();
    }
    out.sanitise()
}

fn keep_broken_copy(file: &Path) {
    let _ = fs::copy(file, file.with_file_name("settings.broken.json"));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn salvage_keeps_valid_favourites() {
        let raw = br#"{"favorites":[{"host":"1.2.3.4","port":2302},{"host":"","port":"x"}],"windowed":"yes","profileName":"Olli"}"#;
        let s = salvage(raw);
        assert_eq!(s.favorites.len(), 1);
        assert_eq!(s.profile_name, "Olli");
        assert!(!s.windowed);
    }

    #[test]
    fn import_adds_only_new_servers() {
        let dir = std::env::temp_dir().join(format!("gh-settings-import-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut store = SettingsStore::open(&dir);
        let s = |host: &str, last: Option<f64>| SavedServer { host: host.into(), port: 2302, query_port: Some(27016), name: None, last_joined: last };
        store.remember_join(s("1.1.1.1", None), 50.0, "dayz");
        let (f, r) = store.import_servers(vec![s("2.2.2.2", None), s("2.2.2.2", None)], vec![s("1.1.1.1", Some(10.0)), s("3.3.3.3", Some(99.0))]);
        assert_eq!((f, r), (1, 1));
        let got = store.get();
        assert_eq!(got.recent.iter().map(|r| r.host.as_str()).collect::<Vec<_>>(), ["3.3.3.3", "1.1.1.1"]);
        assert_eq!(SettingsStore::open(&dir).get().favorites.len(), 1);
    }

    #[test]
    fn streamer_mode_takes_the_server_out_of_the_discord_status() {
        let dir = std::env::temp_dir().join(format!("gh-settings-streamer-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut store = SettingsStore::open(&dir);
        assert!(!store.get().streamer_mode && store.get().discord_names_server());
        store.update(SettingsPatch { streamer_mode: Some(true), ..Default::default() });
        let got = SettingsStore::open(&dir).get();
        assert!(got.streamer_mode && got.discord_show_server && !got.discord_names_server());
    }

    #[test]
    fn rust_servers_have_their_own_lists() {
        let dir = std::env::temp_dir().join(format!("gh-settings-rust-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let mut store = SettingsStore::open(&dir);
        let s = SavedServer { host: "1.2.3.4".into(), port: 28015, query_port: Some(28016), name: Some("R".into()), last_joined: None };
        store.toggle_favorite(s.clone(), "rust").unwrap();
        store.remember_join(s.clone(), 5.0, "rust");
        store.toggle_favorite(s.clone(), "7dtd").unwrap();
        let got = SettingsStore::open(&dir).get();
        assert_eq!((got.favorites.len(), got.recent.len()), (0, 0));
        assert_eq!((got.rust_favorites.len(), got.rust_recent.len()), (1, 1));
        assert_eq!(got.rust_favorites[0].last_joined, Some(5.0));
        assert_eq!((got.seven_days_favorites.len(), got.seven_days_recent.len()), (1, 0));
    }

    #[test]
    fn patch_null_clears_path() {
        let p: SettingsPatch = serde_json::from_str(r#"{"dayzPath":null}"#).unwrap();
        assert_eq!(p.dayz_path, Some(None));
        let p: SettingsPatch = serde_json::from_str(r#"{}"#).unwrap();
        assert_eq!(p.dayz_path, None);
    }
}
