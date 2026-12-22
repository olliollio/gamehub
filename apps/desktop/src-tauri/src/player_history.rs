//! Player counts of a server over time, from LauncherDB's public history
//! (`/v1/servers/{id}/history`): every check of the last 7 days and one row per day before that.

use crate::server_list::list_primary_url;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Games LauncherDB keeps a public history for.
const GAMES: [&str; 6] = ["dayz", "rust", "7dtd", "scum", "pz", "asa"];
/// New numbers come every 2 hours (SCUM: 30 minutes); LauncherDB asks not to fetch the same server more often than this.
const KEEP_FOR: Duration = Duration::from_secs(600);
/// Servers remembered at a time.
const MAX_KEPT: usize = 200;
const MAX_POINTS: usize = 2000;
const MAX_DAYS: usize = 60;

/// One check of the server.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    /// Unix ms.
    pub t: f64,
    #[serde(default)]
    pub players: u32,
    #[serde(default)]
    pub max_players: u32,
    /// False: the server did not answer that check, so `players` says nothing.
    #[serde(default = "yes")]
    pub online: bool,
}

fn yes() -> bool {
    true
}

/// One day (UTC).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Day {
    /// `2026-12-17`
    pub date: String,
    pub avg: f64,
    pub peak: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerHistory {
    pub points: Vec<Point>,
    pub daily: Vec<Day>,
    #[serde(default)]
    pub peak24h: Option<u32>,
}

type Kept = HashMap<(String, u64), (Instant, Option<PlayerHistory>)>;

/// The history of a server; None when LauncherDB has none (server not in its list, other list in use).
pub async fn get(game: &str, id: u64) -> Result<Option<PlayerHistory>, String> {
    static HTTP: OnceLock<reqwest::Client> = OnceLock::new();
    static KEPT: OnceLock<Mutex<Kept>> = OnceLock::new();
    if !GAMES.contains(&game) {
        return Ok(None);
    }
    let Some(base) = list_primary_url() else { return Ok(None) };
    let kept = KEPT.get_or_init(Default::default);
    let key = (game.to_string(), id);
    let old = kept.lock().unwrap_or_else(|e| e.into_inner()).get(&key).cloned();
    if let Some((at, history)) = &old {
        if at.elapsed() < KEEP_FOR {
            return Ok(history.clone());
        }
    }
    let http = HTTP.get_or_init(|| {
        reqwest::Client::builder().timeout(Duration::from_secs(12)).user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client")
    });
    match fetch(http, &format!("{base}/v1/servers/{id}/history?game={game}&days=7")).await {
        Ok(history) => {
            let mut kept = kept.lock().unwrap_or_else(|e| e.into_inner());
            if kept.len() >= MAX_KEPT {
                kept.retain(|_, (at, _)| at.elapsed() < KEEP_FOR);
            }
            if kept.len() >= MAX_KEPT {
                kept.clear();
            }
            kept.insert(key, (Instant::now(), history.clone()));
            Ok(history)
        }
        Err(e) => {
            log::warn!("[History] {game} {id}: {e}");
            // Numbers from a while ago beat none.
            match old {
                Some((_, Some(history))) => Ok(Some(history)),
                _ => Err("Player history is not available right now.".into()),
            }
        }
    }
}

async fn fetch(http: &reqwest::Client, url: &str) -> Result<Option<PlayerHistory>, String> {
    let res = http.get(url).send().await.map_err(|e| e.to_string())?;
    if res.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status().as_u16()));
    }
    let history: PlayerHistory = res.json().await.map_err(|e| e.to_string())?;
    Ok(Some(checked(history)))
}

/// Oldest first, without entries that make no sense.
fn checked(mut h: PlayerHistory) -> PlayerHistory {
    h.points.retain(|p| p.t.is_finite() && p.t > 0.0 && p.players <= 10_000 && p.max_players <= 10_000);
    h.points.sort_by(|a, b| a.t.total_cmp(&b.t));
    h.points.drain(..h.points.len().saturating_sub(MAX_POINTS));
    h.daily.retain(|d| is_date(&d.date) && d.avg.is_finite() && d.avg >= 0.0 && d.peak <= 10_000);
    h.daily.sort_by(|a, b| a.date.cmp(&b.date));
    h.daily.drain(..h.daily.len().saturating_sub(MAX_DAYS));
    h.peak24h = h.peak24h.filter(|p| *p <= 10_000);
    h
}

fn is_date(s: &str) -> bool {
    s.len() == 10 && s.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_an_answer() {
        let h: PlayerHistory = serde_json::from_value(json!({
            "id": 10359, "game": "dayz", "peak24h": 240, "generatedAt": 1797964215795u64,
            "points": [
                {"t": 1797957420000u64, "players": 230, "maxPlayers": 230},
                {"t": 1797655020000u64, "players": 72, "maxPlayers": 200, "online": false},
                {"t": 0, "players": 1, "maxPlayers": 200},
            ],
            "daily": [{"date": "2026-12-09", "avg": 36, "peak": 87}, {"date": "2026-12-08", "avg": 69.5, "peak": 70}, {"date": "soon", "avg": 1, "peak": 1}],
        }))
        .unwrap();
        let h = checked(h);
        assert_eq!(h.points.iter().map(|p| (p.players, p.online)).collect::<Vec<_>>(), [(72, false), (230, true)]);
        assert_eq!(h.daily.iter().map(|d| d.date.as_str()).collect::<Vec<_>>(), ["2026-12-08", "2026-12-09"]);
        assert_eq!(h.peak24h, Some(240));
    }
}
