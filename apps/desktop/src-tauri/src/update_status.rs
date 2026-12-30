//! What the interface shows about updates. Shared by both versions of GameHub: the one that updates
//! itself (updates.rs) and the one for Nexus Mods that does not (updates_nexus.rs).

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    /// disabled | idle | checking | up-to-date | downloading | ready | installing | error;
    /// Nexus Mods version: manual | available
    pub state: &'static str,
    pub current_version: String,
    pub version: Option<String>,
    pub percent: Option<u32>,
    pub error: Option<String>,
    pub checked_at: Option<u64>,
    /// Nexus Mods version: its page there, where new versions come from (once it is known).
    pub page: Option<String>,
}
