//! Which mods were loaded when, and which servers needed them (same file as the Electron app).
//! Only joins through GameHub are seen, so "never used" means "not used through GameHub since `since`".

use crate::workshop_local::is_workshop_id;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

const MAX_SERVERS: usize = 200;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModUsage {
    pub last_used: f64,
    pub joins: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerModRecord {
    pub name: Option<String>,
    pub mods: Vec<String>,
    pub last_joined: f64,
}

#[derive(Serialize, Deserialize)]
struct UsageFile {
    version: u32,
    since: f64,
    mods: HashMap<String, ModUsage>,
    servers: HashMap<String, ServerModRecord>,
    /// Per server, the mods GameHub subscribed itself to download them for it (the player did not
    /// have them before). "Remove this server's mods" only ever offers these.
    #[serde(default)]
    added: HashMap<String, Vec<String>>,
}

pub struct ModUsageStore {
    file: Option<PathBuf>,
    data: UsageFile,
}

fn unique_ids(ids: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for id in ids.iter().filter(|i| is_workshop_id(i)) {
        if !out.contains(id) {
            out.push(id.clone());
        }
    }
    out
}

impl ModUsageStore {
    pub fn open(file: Option<PathBuf>, now: f64) -> Self {
        let empty = UsageFile { version: 1, since: now, mods: HashMap::new(), servers: HashMap::new(), added: HashMap::new() };
        let data = file
            .as_ref()
            .and_then(|f| std::fs::read(f).ok())
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
            .and_then(|v| {
                if v.get("version")?.as_u64()? != 1 {
                    return None;
                }
                let since = v.get("since")?.as_f64()?;
                let mods = v
                    .get("mods")
                    .and_then(|m| m.as_object())
                    .map(|m| m.iter().filter(|(k, _)| is_workshop_id(k)).filter_map(|(k, v)| serde_json::from_value(v.clone()).ok().map(|u| (k.clone(), u))).collect())
                    .unwrap_or_default();
                let servers = v
                    .get("servers")
                    .and_then(|m| m.as_object())
                    .map(|m| {
                        m.iter()
                            .filter_map(|(k, v)| serde_json::from_value::<ServerModRecord>(v.clone()).ok().map(|mut r| {
                                r.mods.retain(|id| is_workshop_id(id));
                                (k.clone(), r)
                            }))
                            .collect()
                    })
                    .unwrap_or_default();
                let added = v
                    .get("added")
                    .and_then(|m| serde_json::from_value::<HashMap<String, Vec<String>>>(m.clone()).ok())
                    .map(|m| m.into_iter().map(|(k, ids)| (k, unique_ids(&ids))).filter(|(_, ids)| !ids.is_empty()).collect())
                    .unwrap_or_default();
                Some(UsageFile { version: 1, since, mods, servers, added })
            })
            .unwrap_or(empty);
        ModUsageStore { file, data }
    }

    pub fn since(&self) -> f64 {
        self.data.since
    }

    pub fn record_join(&mut self, server_key: &str, server_name: Option<String>, mod_ids: &[String], now: f64) {
        let mods = unique_ids(mod_ids);
        for id in &mods {
            let joins = self.data.mods.get(id).map(|u| u.joins).unwrap_or(0) + 1;
            self.data.mods.insert(id.clone(), ModUsage { last_used: now, joins });
        }
        self.data.servers.insert(server_key.to_string(), ServerModRecord { name: server_name, mods, last_joined: now });
        if self.data.servers.len() > MAX_SERVERS {
            let mut keys: Vec<(String, f64)> = self.data.servers.iter().map(|(k, s)| (k.clone(), s.last_joined)).collect();
            keys.sort_by(|a, b| a.1.total_cmp(&b.1));
            for (k, _) in keys.into_iter().take(self.data.servers.len() - MAX_SERVERS) {
                self.data.servers.remove(&k);
            }
        }
        self.save();
    }

    /// A server's mod list without counting it as a join (e.g. after looking it up).
    pub fn remember_server_mods(&mut self, server_key: &str, server_name: Option<String>, mod_ids: &[String]) {
        let mods = unique_ids(mod_ids);
        let prev = self.data.servers.get(server_key);
        if prev.is_some_and(|p| p.mods == mods) {
            return;
        }
        let record = ServerModRecord { name: server_name.or_else(|| prev.and_then(|p| p.name.clone())), mods, last_joined: prev.map(|p| p.last_joined).unwrap_or(0.0) };
        self.data.servers.insert(server_key.to_string(), record);
        self.save();
    }

    pub fn usage(&self, id: &str) -> Option<ModUsage> {
        self.data.mods.get(id).copied()
    }

    pub fn server(&self, key: &str) -> Option<&ServerModRecord> {
        self.data.servers.get(key)
    }

    /// Servers whose last known mod list contains the mod, most recently joined first.
    pub fn servers_using(&self, id: &str) -> Vec<String> {
        let mut list: Vec<(&String, f64)> = self.data.servers.iter().filter(|(_, s)| s.mods.iter().any(|m| m == id)).map(|(k, s)| (k, s.last_joined)).collect();
        list.sort_by(|a, b| b.1.total_cmp(&a.1));
        list.into_iter().map(|(k, _)| k.clone()).collect()
    }

    /// GameHub subscribed these mods to download them for this server.
    pub fn remember_added(&mut self, server_key: &str, mod_ids: &[String]) {
        let ids = unique_ids(mod_ids);
        if ids.is_empty() {
            return;
        }
        let list = self.data.added.entry(server_key.to_string()).or_default();
        let before = list.len();
        for id in ids {
            if !list.contains(&id) {
                list.push(id);
            }
        }
        if list.len() != before {
            self.save();
        }
    }

    /// Mods GameHub subscribed for this server.
    pub fn added_for(&self, server_key: &str) -> Vec<String> {
        self.data.added.get(server_key).cloned().unwrap_or_default()
    }

    /// Servers GameHub subscribed mods for.
    pub fn servers_with_added(&self) -> Vec<String> {
        self.data.added.keys().cloned().collect()
    }

    /// These mods were unsubscribed: no server lists them as added any more.
    pub fn forget_added(&mut self, mod_ids: &[String]) {
        let mut changed = false;
        for list in self.data.added.values_mut() {
            let before = list.len();
            list.retain(|id| !mod_ids.contains(id));
            changed |= list.len() != before;
        }
        self.data.added.retain(|_, list| !list.is_empty());
        if changed {
            self.save();
        }
    }

    /// Mods that another server still needs: one the player joined through GameHub, or a favourite
    /// (by its last known mod list).
    pub fn needed_elsewhere(&self, server_key: &str, favorites: &[String]) -> HashSet<String> {
        self.data
            .servers
            .iter()
            .filter(|(k, s)| k.as_str() != server_key && (s.last_joined > 0.0 || favorites.contains(k)))
            .flat_map(|(_, s)| s.mods.iter().cloned())
            .collect()
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let tmp = file.with_extension("json.tmp");
        let written = serde_json::to_vec(&self.data).ok().is_some_and(|bytes| std::fs::write(&tmp, bytes).is_ok());
        if written {
            let _ = std::fs::rename(&tmp, file);
        } else {
            log::warn!("[ModUsage] could not save");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_joins_persists_and_finds_servers() {
        let dir = std::env::temp_dir().join(format!("usage-{}", std::process::id()));
        let file = dir.join("mod-usage.json");
        let _ = std::fs::remove_file(&file);
        let mut store = ModUsageStore::open(Some(file.clone()), 1000.0);
        store.record_join("1.2.3.4:2302", Some("Alpha".into()), &["1".into(), "2".into(), "bad".into()], 1000.0);
        store.record_join("5.6.7.8:2302", Some("Beta".into()), &["2".into()], 2000.0);
        let reloaded = ModUsageStore::open(Some(file), 9999.0);
        assert_eq!(reloaded.since(), 1000.0);
        assert_eq!(reloaded.usage("2"), Some(ModUsage { last_used: 2000.0, joins: 2 }));
        assert_eq!(reloaded.usage("1"), Some(ModUsage { last_used: 1000.0, joins: 1 }));
        assert_eq!(reloaded.servers_using("2"), vec!["5.6.7.8:2302", "1.2.3.4:2302"]);
        assert_eq!(reloaded.server("1.2.3.4:2302").unwrap().mods, vec!["1", "2"]);
    }

    #[test]
    fn added_mods_persist_and_others_keep_theirs() {
        let dir = std::env::temp_dir().join(format!("usage-added-{}", std::process::id()));
        let file = dir.join("mod-usage.json");
        let _ = std::fs::remove_file(&file);
        let mut store = ModUsageStore::open(Some(file.clone()), 1000.0);
        store.remember_server_mods("9.9.9.9:2302", Some("New".into()), &["1".into(), "2".into(), "3".into(), "4".into()]);
        store.remember_added("9.9.9.9:2302", &["1".into(), "2".into(), "3".into(), "bad".into()]);
        // Joined elsewhere: mod 2. Favourite (only opened): mod 3. Only opened, not a favourite: mod 1.
        store.record_join("1.2.3.4:2302", Some("Played".into()), &["2".into()], 2000.0);
        store.remember_server_mods("5.6.7.8:2302", Some("Fav".into()), &["3".into()]);
        store.remember_server_mods("7.7.7.7:2302", Some("Seen".into()), &["1".into()]);
        let reloaded = ModUsageStore::open(Some(file), 9999.0);
        assert_eq!(reloaded.added_for("9.9.9.9:2302"), vec!["1", "2", "3"]);
        let elsewhere = reloaded.needed_elsewhere("9.9.9.9:2302", &["5.6.7.8:2302".into()]);
        assert!(elsewhere.contains("2") && elsewhere.contains("3") && !elsewhere.contains("1") && !elsewhere.contains("4"));
        let mut store = reloaded;
        store.forget_added(&["1".into(), "2".into(), "3".into()]);
        assert!(store.added_for("9.9.9.9:2302").is_empty());
    }
}
