//! Steam Workshop through the running Steam client (Steamworks UGC).
//!
//! `Ugc` is the part of Steamworks the download queue needs, so the queue can be tested with a
//! fake Steam. `SteamWorkshop` starts the real client lazily: Steamworks only works while Steam runs.

use std::future::Future;
use std::pin::Pin;

/// EItemState flags, see https://partner.steamgames.com/doc/api/ISteamUGC#EItemState
pub mod state {
    pub const SUBSCRIBED: u32 = 1;
    pub const INSTALLED: u32 = 4;
    pub const NEEDS_UPDATE: u32 = 8;
    pub const DOWNLOADING: u32 = 16;
    pub const DOWNLOAD_PENDING: u32 = 32;
}

pub type BoxFuture = Pin<Box<dyn Future<Output = Result<(), String>> + Send>>;

pub struct InstallInfo {
    #[allow(dead_code)]
    pub folder: String,
    pub timestamp: u64,
}

pub trait Ugc: Send + Sync {
    fn subscribe(&self, id: u64) -> BoxFuture;
    fn unsubscribe(&self, id: u64) -> BoxFuture;
    /// A priority hint; subscribing already queues the item.
    fn download(&self, id: u64, high_priority: bool) -> bool;
    fn state(&self, id: u64) -> u32;
    fn download_info(&self, id: u64) -> Option<(u64, u64)>;
    fn install_info(&self, id: u64) -> Option<InstallInfo>;
    fn subscribed_items(&self) -> Vec<u64>;
}

#[cfg(windows)]
mod real {
    use super::*;
    use steamworks::{Client, PublishedFileId};

    pub struct SteamUgc(pub Client);

    fn callback_future(register: impl FnOnce(Box<dyn FnOnce(Result<(), steamworks::SteamError>) + Send>)) -> BoxFuture {
        let (tx, rx) = tokio::sync::oneshot::channel();
        register(Box::new(move |r| {
            let _ = tx.send(r.map_err(|e| e.to_string()));
        }));
        Box::pin(async move {
            match tokio::time::timeout(std::time::Duration::from_secs(30), rx).await {
                Ok(Ok(r)) => r,
                Ok(Err(_)) => Err("Steam closed the request".into()),
                Err(_) => Err("Steam did not answer".into()),
            }
        })
    }

    impl Ugc for SteamUgc {
        fn subscribe(&self, id: u64) -> BoxFuture {
            let ugc = self.0.ugc();
            callback_future(|cb| ugc.subscribe_item(PublishedFileId(id), cb))
        }
        fn unsubscribe(&self, id: u64) -> BoxFuture {
            let ugc = self.0.ugc();
            callback_future(|cb| ugc.unsubscribe_item(PublishedFileId(id), cb))
        }
        fn download(&self, id: u64, high_priority: bool) -> bool {
            self.0.ugc().download_item(PublishedFileId(id), high_priority)
        }
        fn state(&self, id: u64) -> u32 {
            self.0.ugc().item_state(PublishedFileId(id)).bits()
        }
        fn download_info(&self, id: u64) -> Option<(u64, u64)> {
            self.0.ugc().item_download_info(PublishedFileId(id))
        }
        fn install_info(&self, id: u64) -> Option<InstallInfo> {
            self.0.ugc().item_install_info(PublishedFileId(id)).map(|i| InstallInfo { folder: i.folder, timestamp: i.timestamp as u64 })
        }
        fn subscribed_items(&self) -> Vec<u64> {
            self.0.ugc().subscribed_items(false).into_iter().map(|p| p.0).collect()
        }
    }
}

/// The Steam client connection, started on first use and retried while Steam is not running.
pub struct SteamWorkshop {
    client: std::sync::Mutex<Option<std::sync::Arc<dyn Ugc>>>,
    /// Starting Steamworks while Steam is closed fails; it is retried at most this often.
    last_attempt: std::sync::Mutex<Option<std::time::Instant>>,
    /// Message of the last failed start, for the setup diagnosis.
    pub last_error: std::sync::Mutex<Option<String>>,
    /// The client itself, for what is not Workshop: DLC ownership, friends, the player's name.
    #[cfg(windows)]
    raw: std::sync::Mutex<Option<steamworks::Client>>,
}

impl SteamWorkshop {
    pub fn new() -> Self {
        SteamWorkshop {
            client: std::sync::Mutex::new(None),
            last_attempt: std::sync::Mutex::new(None),
            last_error: std::sync::Mutex::new(None),
            #[cfg(windows)]
            raw: std::sync::Mutex::new(None),
        }
    }

    /// The running Steam client, or None while Steam is unavailable.
    #[cfg(windows)]
    pub fn client(&self) -> Option<steamworks::Client> {
        self.ugc()?;
        self.raw.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Whether the player owns this DLC; None while Steam is unavailable (then nothing is claimed).
    pub fn owns_dlc(&self, app_id: u32) -> Option<bool> {
        #[cfg(windows)]
        {
            let apps = self.client()?.apps();
            let id = steamworks::AppId(app_id);
            Some(apps.is_dlc_installed(id) || apps.is_subscribed_app(id))
        }
        #[cfg(not(windows))]
        {
            let _ = app_id;
            None
        }
    }

    /// The player's Steam name, as their friends see it.
    pub fn persona_name(&self) -> Option<String> {
        #[cfg(windows)]
        {
            Some(self.client()?.friends().name()).filter(|n| !n.trim().is_empty())
        }
        #[cfg(not(windows))]
        None
    }

    /// Lets developers run GameHub without Steam showing them as "playing DayZ".
    pub fn disabled() -> bool {
        std::env::var("GAMEHUB_DISABLE_STEAMWORKS").as_deref() == Ok("1")
    }

    /// The Workshop client, or None while Steam is unavailable.
    pub fn ugc(&self) -> Option<std::sync::Arc<dyn Ugc>> {
        let mut guard = self.client.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() && !Self::disabled() {
            let mut last = self.last_attempt.lock().unwrap_or_else(|e| e.into_inner());
            if last.is_none_or(|t| t.elapsed() >= std::time::Duration::from_secs(5)) {
                *last = Some(std::time::Instant::now());
                *guard = self.start();
            }
        }
        guard.clone()
    }

    pub fn ready(&self) -> bool {
        self.ugc().is_some()
    }

    #[cfg(windows)]
    fn start(&self) -> Option<std::sync::Arc<dyn Ugc>> {
        let app_id: u32 = crate::steam::DAYZ_APP_ID.parse().unwrap_or(221100);
        match steamworks::Client::init_app(app_id) {
            Ok(client) => {
                log::info!("[Steamworks] ready");
                *self.last_error.lock().unwrap_or_else(|e| e.into_inner()) = None;
                // Steam answers subscribe/unsubscribe through callbacks that must be pumped.
                let pump = client.clone();
                std::thread::Builder::new()
                    .name("steam-callbacks".into())
                    .spawn(move || loop {
                        pump.run_callbacks();
                        std::thread::sleep(std::time::Duration::from_millis(50));
                    })
                    .ok();
                *self.raw.lock().unwrap_or_else(|e| e.into_inner()) = Some(client.clone());
                Some(std::sync::Arc::new(real::SteamUgc(client)))
            }
            Err(e) => {
                let msg = e.to_string();
                let mut last = self.last_error.lock().unwrap_or_else(|e| e.into_inner());
                if last.as_deref() != Some(msg.as_str()) {
                    log::warn!("[Steamworks] unavailable: {msg}");
                }
                *last = Some(msg);
                None
            }
        }
    }

    #[cfg(not(windows))]
    fn start(&self) -> Option<std::sync::Arc<dyn Ugc>> {
        *self.last_error.lock().unwrap_or_else(|e| e.into_inner()) = Some("Steamworks is only used on Windows".into());
        None
    }
}
