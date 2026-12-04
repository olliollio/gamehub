//! Discord status ("Rich Presence") while DayZ runs: the server's name, the time played, and a
//! "Join server" button with the server's share link. Off until the player turns it on.
//!
//! Talks to the Discord app on this PC through its local pipe; nothing goes over the network from
//! GameHub. Needs the Discord application id GameHub was built with (`GAMEHUB_DISCORD_APP_ID`);
//! without one the feature is not offered.

use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};

/// Application id from discord.com/developers, baked in at build time; the environment variable
/// at run time overrides it (for trying a new one without a rebuild).
pub fn app_id() -> Option<String> {
    std::env::var("GAMEHUB_DISCORD_APP_ID")
        .ok()
        .or_else(|| option_env!("GAMEHUB_DISCORD_APP_ID").map(str::to_string))
        .map(|id| id.trim().to_string())
        .filter(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()))
}

/// What the status shows: the server joined, when, and its share link.
#[derive(Clone, Debug, PartialEq)]
pub struct Playing {
    pub server_name: Option<String>,
    pub share_link: Option<String>,
    /// Unix ms, as Discord wants it.
    pub started_at: i64,
}

impl Playing {
    pub fn now(server_name: Option<String>, share_link: Option<String>) -> Self {
        let started_at = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
        Self { server_name, share_link, started_at }
    }
}

#[derive(Default)]
pub struct DiscordStatus {
    client: Mutex<Option<DiscordIpcClient>>,
    /// The session the status describes while DayZ runs.
    current: Mutex<Option<Playing>>,
}

/// Discord limits details and state to 128 characters.
fn clip(text: &str) -> String {
    let t = text.trim();
    if t.chars().count() <= 128 { t.to_string() } else { format!("{}…", t.chars().take(127).collect::<String>()) }
}

/// Lines of the status: the server's name (or a plain line when the player hides it), the button.
fn lines(playing: &Playing, show_server: bool) -> (String, Option<(&'static str, String)>) {
    let name = playing.server_name.as_deref().map(str::trim).filter(|n| !n.is_empty());
    match (show_server, name) {
        (true, Some(name)) => (clip(name), playing.share_link.clone().map(|link| ("Join server", link))),
        _ => ("On a server".to_string(), None),
    }
}

impl DiscordStatus {
    /// Remembers the session and shows it, when the player turned the status on.
    pub fn start(&self, playing: Playing, enabled: bool, show_server: bool) {
        *self.current.lock().unwrap_or_else(|e| e.into_inner()) = Some(playing);
        self.apply(enabled, show_server);
    }

    /// DayZ closed: the status goes away.
    pub fn stop(&self) {
        self.current.lock().unwrap_or_else(|e| e.into_inner()).take();
        self.clear();
    }

    /// Shows or clears the status after a settings change (or a session start).
    pub fn apply(&self, enabled: bool, show_server: bool) {
        let playing = self.current.lock().unwrap_or_else(|e| e.into_inner()).clone();
        match playing {
            Some(playing) if enabled => self.show(&playing, show_server),
            _ => self.clear(),
        }
    }

    fn show(&self, playing: &Playing, show_server: bool) {
        let Some(id) = app_id() else { return };
        let (details, button) = lines(playing, show_server);
        let mut activity = activity::Activity::new()
            .details(details.as_str())
            .state("via GameHub")
            .timestamps(activity::Timestamps::new().start(playing.started_at))
            .assets(activity::Assets::new().large_image("logo").large_text("GameHub"));
        if let Some((label, url)) = &button {
            activity = activity.buttons(vec![activity::Button::new(*label, url.as_str())]);
        }
        let mut guard = self.client.lock().unwrap_or_else(|e| e.into_inner());
        // One reconnect: Discord may have restarted since the last status.
        for _ in 0..2 {
            if guard.is_none() {
                let mut client = DiscordIpcClient::new(&id);
                if client.connect().is_err() {
                    // Discord is not running: nothing to show it in.
                    return;
                }
                *guard = Some(client);
            }
            if let Some(client) = guard.as_mut() {
                match client.set_activity(activity.clone()) {
                    Ok(()) => return,
                    Err(e) => {
                        log::info!("[Discord] status not set: {e}");
                        let _ = client.close();
                        *guard = None;
                    }
                }
            }
        }
    }

    fn clear(&self) {
        let mut guard = self.client.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(mut client) = guard.take() {
            let _ = client.clear_activity();
            let _ = client.close();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hides_the_server_when_asked() {
        let p = Playing { server_name: Some("  Best Server  ".into()), share_link: Some("https://x/s/1.2.3.4:2302".into()), started_at: 1 };
        assert_eq!(lines(&p, true), ("Best Server".to_string(), Some(("Join server", "https://x/s/1.2.3.4:2302".to_string()))));
        assert_eq!(lines(&p, false), ("On a server".to_string(), None));
        let unnamed = Playing { server_name: None, ..p };
        assert_eq!(lines(&unnamed, true).0, "On a server");
        assert_eq!(clip(&"x".repeat(200)).chars().count(), 128);
    }
}
