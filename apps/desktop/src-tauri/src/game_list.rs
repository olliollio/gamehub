//! Server lists of the other games: from LauncherDB's public feed (`/v1/servers?game=<game>`), with
//! the GameHub service (`/v1/games/<game>/servers`) as the fallback. Fetched with ETag
//! revalidation.

use crate::server_list::{api_base_url, list_primary_url, share_base_url, BrowseList};
use serde_json::Value;
use std::time::{Duration, Instant};

/// After LauncherDB failed, the GameHub service is asked for this long before LauncherDB again, as
/// long as it has a list (the one on the VPS, app.gamehubdb.io, has none).
const PRIMARY_RETRY_AFTER: Duration = Duration::from_secs(600);
/// After the service address in use (in development the local `npm run api`) gave no list, the
/// public one is asked straight away for this long: saves ~2 s per load while it is not running.
const SERVICE_RETRY_AFTER: Duration = Duration::from_secs(120);
/// A list fetched this recently is handed out again instead of a new download: requests that piled
/// up behind each other (several pages, the wipe alerts) do not each wait for one (Olli, 2026-12-21).
const REUSE_FOR: Duration = Duration::from_secs(5);

pub struct GameListClient {
    /// Game id in the service's path (`rust`, `7dtd`).
    game: &'static str,
    /// Game name for messages and the log.
    label: &'static str,
    parse: fn(&Value) -> Result<BrowseList, String>,
    http: reqwest::Client,
    /// The list comes from LauncherDB first (`/v1/servers?game=<game>`).
    launcherdb: bool,
    launcherdb_failed_at: Option<Instant>,
    /// ETag and list of the address that answered last.
    etag: Option<(String, String)>,
    cached: Option<BrowseList>,
    /// When the list last came in (either address).
    fetched_at: Option<Instant>,
    /// When the service address in use last gave no list (see SERVICE_RETRY_AFTER).
    service_failed_at: Option<Instant>,
}

impl GameListClient {
    pub fn new(game: &'static str, label: &'static str, parse: fn(&Value) -> Result<BrowseList, String>) -> Self {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent(concat!("GameHub/", env!("CARGO_PKG_VERSION"))).build().expect("http client");
        GameListClient { game, label, parse, http, launcherdb: false, launcherdb_failed_at: None, etag: None, cached: None, fetched_at: None, service_failed_at: None }
    }

    /// The list from LauncherDB's public feed first; the GameHub service when it does not answer.
    pub fn from_launcherdb(mut self) -> Self {
        self.launcherdb = true;
        self
    }

    /// The GameHub service; a development build whose local service is not running (DayZ's list
    /// comes from LauncherDB, so `npm run api` is often off), has no list for the game yet (just
    /// started) or does not know the game uses the public one instead.
    pub async fn fetch(&mut self) -> Result<BrowseList, String> {
        if let (Some(list), Some(at)) = (&self.cached, self.fetched_at) {
            if at.elapsed() < REUSE_FOR {
                return Ok(list.clone());
            }
        }
        let result = self.fetch_fresh().await;
        if result.is_ok() {
            self.fetched_at = Some(Instant::now());
        }
        result
    }

    async fn fetch_fresh(&mut self) -> Result<BrowseList, String> {
        let mut first_error = None;
        if let Some(base) = self.launcherdb.then(list_primary_url).flatten().filter(|_| self.launcherdb_failed_at.map_or(true, |t| t.elapsed() >= PRIMARY_RETRY_AFTER)) {
            match self.fetch_url(format!("{base}/v1/servers?game={}", self.game)).await {
                Ok(mut list) => {
                    self.launcherdb_failed_at = None;
                    list.source = "gamehubdb";
                    if let Some(cached) = &mut self.cached {
                        cached.source = "gamehubdb";
                    }
                    return Ok(list);
                }
                Err((_, msg)) => {
                    log::warn!("[{}] LauncherDB: {msg}", self.label);
                    self.launcherdb_failed_at = Some(Instant::now());
                    first_error = Some(msg);
                }
            }
        }
        let result = self.fetch_service().await;
        if result.is_err() {
            // No list there either: LauncherDB is asked again next time, not only after a while.
            self.launcherdb_failed_at = None;
        }
        match (result, first_error) {
            (Ok(list), _) => Ok(list),
            // Neither answered: the last list beats none, else LauncherDB's error tells more.
            (Err(_), _) if self.cached.is_some() => Ok(self.cached.clone().unwrap()),
            (Err(_), Some(first)) => Err(first),
            (Err(e), None) => Err(e),
        }
    }

    async fn fetch_service(&mut self) -> Result<BrowseList, String> {
        let base = api_base_url().ok_or_else(|| format!("The {} server list is not available in this build yet.", self.label))?;
        let public = share_base_url();
        if public != base && self.service_failed_at.is_some_and(|t| t.elapsed() < SERVICE_RETRY_AFTER) {
            return self.fetch_inner(&public).await.map_err(|(_, msg)| msg);
        }
        match self.fetch_inner(&base).await {
            Err((true, _)) if public != base => {
                log::info!("[{}] no list from {base}, using {public}", self.label);
                self.service_failed_at = Some(Instant::now());
                self.fetch_inner(&public).await.map_err(|(_, msg)| msg)
            }
            other => {
                self.service_failed_at = None;
                other.map_err(|(_, msg)| msg)
            }
        }
    }

    /// `Err((true, _))`: worth asking another address (not reached, game unknown there, list still empty).
    async fn fetch_inner(&mut self, base: &str) -> Result<BrowseList, (bool, String)> {
        let url = format!("{base}/v1/games/{}/servers", self.game);
        self.fetch_url(url).await.map(|mut list| {
            list.source = "gamehub";
            list
        })
    }

    async fn fetch_url(&mut self, url: String) -> Result<BrowseList, (bool, String)> {
        let label = self.label;
        let mut req = self.http.get(&url).header("Accept", "application/json");
        if let (Some((etag_url, etag)), Some(_)) = (&self.etag, &self.cached) {
            if *etag_url == url {
                req = req.header("If-None-Match", etag);
            }
        }
        let res = req.send().await.map_err(|e| {
            log::warn!("[{label}] server list: {e}");
            (true, format!("The {label} server list could not be loaded. Check your internet connection and try again."))
        })?;
        if res.status() == reqwest::StatusCode::NOT_MODIFIED && self.etag.as_ref().is_some_and(|(u, _)| *u == url) {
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
        self.etag = etag.map(|e| (url, e));
        self.cached = Some(list.clone());
        Ok(list)
    }
}
