//! Steam friends who play a game (DayZ, Rust, 7 Days to Die), and on which server, read from the Steam client on this PC.
//! Only shown after the player turned it on (Settings → Friends); nothing of it leaves the PC.

use serde::Serialize;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FriendInGame {
    pub name: String,
    /// `host:gamePort` of the server, when Steam knows it.
    pub server: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FriendsView {
    /// The player turned friends on.
    pub enabled: bool,
    /// Steam runs, so the list could be read.
    pub steam_ready: bool,
    /// Friends playing the game right now, by name.
    pub playing: Vec<FriendInGame>,
}

/// `1.2.3.4:2302` from a rich presence value such as `+connect 1.2.3.4:2302`.
pub fn address_in(text: &str) -> Option<String> {
    for word in text.split(|c: char| c.is_whitespace() || c == '"' || c == '=') {
        let Some((host, port)) = word.rsplit_once(':') else { continue };
        if host.parse::<std::net::Ipv4Addr>().is_ok() && port.parse::<u16>().is_ok_and(|p| p > 0) {
            return Some(word.to_string());
        }
    }
    None
}

/// Friends running the Steam app `app_id` right now.
#[cfg(windows)]
pub fn playing(client: &steamworks::Client, app_id: u32) -> Vec<FriendInGame> {
    let mut out: Vec<FriendInGame> = client
        .friends()
        .get_friends(steamworks::FriendFlags::IMMEDIATE)
        .into_iter()
        .filter_map(|f| {
            let game = f.game_played()?;
            if game.game.app_id().0 != app_id {
                return None;
            }
            let ip = game.game_address;
            let from_game = (!ip.is_unspecified() && game.game_port > 0).then(|| format!("{ip}:{}", game.game_port));
            let server = from_game.or_else(|| f.rich_presence("connect").as_deref().and_then(address_in));
            Some(FriendInGame { name: f.nick_name().unwrap_or_else(|| f.name()).chars().take(64).collect(), server })
        })
        .collect();
    out.sort_by_key(|f| f.name.to_lowercase());
    out
}

#[cfg(not(windows))]
pub fn playing(_client: &(), _app_id: u32) -> Vec<FriendInGame> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_address_in_rich_presence() {
        assert_eq!(address_in("+connect 1.2.3.4:2302").as_deref(), Some("1.2.3.4:2302"));
        assert_eq!(address_in("-connect=5.6.7.8:2402 -password=x").as_deref(), Some("5.6.7.8:2402"));
        assert_eq!(address_in("In the main menu"), None);
    }
}
