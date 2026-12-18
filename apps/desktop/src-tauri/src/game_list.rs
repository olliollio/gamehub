//! Server lists of games whose list comes from the GameHub service alone (Rust, 7 Days to Die):
//! `/v1/games/<game>/servers`, fetched with ETag revalidation.

use crate::server_list::{api_base_url, share_base_url, BrowseList};
use serde_json::Value;
use std::time::Duration;

pub struct GameListClient {
    /// Game id in the service's path (`rust`, `7dtd`).
    game: &'static str,
    /// Game name for messages and the log.
    label: &'static str,
    parse: fn(&Value) -> Result<BrowseList, String>,
    http: reqwest::Client,
    etag: Option<String>,
    cached: Option<BrowseList>,
}

impl GameListClient {
    pub fn new(game: &'static str, label: &'static str, parse: fn(&Value) -> Result<BrowseList, String>) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client");
        GameListClient { game, label, parse, http, etag: None, cached: None }
    }

    /// The GameHub service; a development build whose local service is not running (DayZ's list
    /// comes from LauncherDB, so `npm run api` is often off), has no list for the game yet (just
    /// started) or does not know the game uses the public one instead.
    pub async fn fetch(&mut self) -> Result<BrowseList, String> {
        let base = api_base_url().ok_or_else(|| format!("The {} server list is not available in this build yet.", self.label))?;
        let public = share_base_url();
        match self.fetch_inner(&base).await {
            Err((true, _)) if public != base => {
                log::info!("[{}] no list from {base}, using {public}", self.label);
                self.fetch_inner(&public).await.map_err(|(_, msg)| msg)
            }
            other => other.map_err(|(_, msg)| msg),
        }
    }

    /// `Err((true, _))`: worth asking another address (not reached, game unknown there, list still empty).
    async fn fetch_inner(&mut self, base: &str) -> Result<BrowseList, (bool, String)> {
        let label = self.label;
        let mut req = self.http.get(format!("{base}/v1/games/{}/servers", self.game)).header("Accept", "application/json");
        if let (Some(etag), Some(_)) = (&self.etag, &self.cached) {
            req = req.header("If-None-Match", etag);
        }
        let res = req.send().await.map_err(|e| {
            log::warn!("[{label}] server list: {e}");
            (true, format!("The {label} server list could not be loaded. Check your internet connection and try again."))
        })?;
        if res.status() == reqwest::StatusCode::NOT_MODIFIED {
            if let Some(list) = &self.cached {
                return Ok(list.clone());
            }
        }
        if res.status() == reqwest::StatusCode::NOT_FOUND {
            // An older service that does not offer this game yet.
            log::warn!("[{label}] server list: the service does not offer this game");
            return Err((true, format!("The {label} server list is not available yet. Try again later.")));
        }
        if !res.status().is_success() {
            log::warn!("[{label}] server list answered {}", res.status());
            return Err((false, format!("The {label} server list answered with an error ({}). Try again in a minute.", res.status().as_u16())));
        }
        let etag = res.headers().get("etag").and_then(|v| v.to_str().ok()).map(String::from);
        let raw: Value = res.json().await.map_err(|_| (false, "Server list has an unexpected format".to_string()))?;
        let list = (self.parse)(&raw).map_err(|e| (false, e))?;
        if list.servers.is_empty() {
            // A service that has just started has no list yet.
            return Err((true, format!("The {label} server list came back empty. Try again in a minute.")));
        }
        self.etag = etag;
        self.cached = Some(list.clone());
        Ok(list)
    }
}
