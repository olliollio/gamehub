//! How fast Steam really downloads Workshop mods on this PC, measured on the player's own
//! downloads, for "about 12 min" estimates. Until a real download was measured, a quick line
//! speed test stands in. Same file format as the Electron app (download-speed.json).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

const MB: f64 = 1024.0 * 1024.0;
/// A measurement window is closed and folded into the average after this long.
const WINDOW_MS: u64 = 30_000;
/// Shorter or smaller windows say too little (start-up, a tiny mod) and are dropped.
const MIN_WINDOW_MS: u64 = 10_000;
const MIN_WINDOW_BYTES: f64 = 20.0 * MB;
/// Gaps longer than this between two looks (PC asleep, app frozen) are not counted.
const MAX_STEP_MS: u64 = 5_000;
/// Weight of a new window, so one slow evening does not dominate.
const NEW_WEIGHT: f64 = 0.4;
/// A speed test older than this is repeated (only while no real download was measured).
const SPEED_TEST_MAX_AGE_MS: f64 = 7.0 * 86_400_000.0;

#[derive(Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct Tested {
    bytes_per_second: f64,
    tested_at: f64,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct FileShape {
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes_per_second: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    windows: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    speed_test: Option<Tested>,
}

fn is_speed(v: f64) -> bool {
    v > 0.0 && v.is_finite()
}

pub struct DownloadSpeedMemory {
    file: Option<PathBuf>,
    stored: Option<(f64, f64, f64)>,
    tested: Option<Tested>,
    window_bytes: f64,
    window_ms: u64,
    last: HashMap<String, u64>,
    last_at: Option<u64>,
}

impl DownloadSpeedMemory {
    pub fn open(file: Option<PathBuf>) -> Self {
        let raw: FileShape = file.as_ref().and_then(|f| std::fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let stored = raw.bytes_per_second.filter(|b| is_speed(*b)).map(|b| (b, raw.windows.unwrap_or(1.0), raw.updated_at.unwrap_or(0.0)));
        let tested = raw.speed_test.filter(|t| is_speed(t.bytes_per_second));
        DownloadSpeedMemory { file, stored, tested, window_bytes: 0.0, window_ms: 0, last: HashMap::new(), last_at: None }
    }

    /// Best known speed: the average of real Steam downloads, else the speed test, else None.
    pub fn bytes_per_second(&self) -> Option<f64> {
        self.stored.map(|s| s.0).or(self.tested.map(|t| t.bytes_per_second))
    }

    pub fn source(&self) -> Option<&'static str> {
        if self.stored.is_some() {
            Some("downloads")
        } else if self.tested.is_some() {
            Some("speedtest")
        } else {
            None
        }
    }

    pub fn needs_speed_test(&self, now: f64) -> bool {
        self.stored.is_none() && self.tested.is_none_or(|t| now - t.tested_at > SPEED_TEST_MAX_AGE_MS)
    }

    pub fn record_speed_test(&mut self, bytes_per_second: f64, now: f64) {
        if is_speed(bytes_per_second) {
            self.tested = Some(Tested { bytes_per_second, tested_at: now });
            self.save();
        }
    }

    /// One look at the running downloads (bytes done per mod). Empty = nothing downloads.
    pub fn observe(&mut self, downloading: &[(String, u64)], now: u64) {
        if downloading.is_empty() {
            self.flush(now);
            self.last.clear();
            self.last_at = None;
            return;
        }
        if let Some(step) = self.last_at.map(|t| now.saturating_sub(t)).filter(|s| *s > 0 && *s <= MAX_STEP_MS) {
            let bytes: u64 = downloading.iter().filter_map(|(id, done)| self.last.get(id).filter(|b| done > *b).map(|b| done - b)).sum();
            self.window_bytes += bytes as f64;
            self.window_ms += step;
        }
        self.last = downloading.iter().cloned().collect();
        self.last_at = Some(now);
        if self.window_ms >= WINDOW_MS {
            self.flush(now);
        }
    }

    fn flush(&mut self, now: u64) {
        let (bytes, ms) = (self.window_bytes, self.window_ms);
        self.window_bytes = 0.0;
        self.window_ms = 0;
        if ms < MIN_WINDOW_MS || bytes < MIN_WINDOW_BYTES {
            return;
        }
        let rate = bytes / (ms as f64 / 1000.0);
        self.stored = Some(match self.stored {
            Some((prev, windows, _)) => (prev * (1.0 - NEW_WEIGHT) + rate * NEW_WEIGHT, windows + 1.0, now as f64),
            None => (rate, 1.0, now as f64),
        });
        self.save();
    }

    fn save(&self) {
        let Some(file) = &self.file else { return };
        let data = FileShape {
            bytes_per_second: self.stored.map(|s| s.0),
            windows: self.stored.map(|s| s.1),
            updated_at: self.stored.map(|s| s.2),
            speed_test: self.tested,
        };
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(bytes) = serde_json::to_vec(&data) {
            if let Err(e) = std::fs::write(file, bytes) {
                log::warn!("[DownloadSpeed] could not save: {e}");
            }
        }
    }
}

/// A few seconds of download to guess the line speed before the first mod download.
/// Cloudflare's public endpoint sends zero bytes; nothing about the player is sent.
pub async fn run_speed_test() -> Option<f64> {
    use std::time::{Duration, Instant};
    const STREAM_BYTES: u64 = 25_000_000;
    const STREAMS: usize = 4;
    const MAX: Duration = Duration::from_secs(5);
    const MAX_BYTES: u64 = 60_000_000;
    const MIN_BYTES: u64 = 2_000_000;
    let url = std::env::var("GAMEHUB_SPEEDTEST_URL").unwrap_or_else(|_| "https://speed.cloudflare.com/__down?bytes={bytes}".into()).replace("{bytes}", &STREAM_BYTES.to_string());
    let http = reqwest::Client::builder().timeout(MAX + Duration::from_secs(1)).build().ok()?;
    let bytes = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
    let times = std::sync::Arc::new(std::sync::Mutex::new((None::<Instant>, None::<Instant>)));
    let mut jobs = tokio::task::JoinSet::new();
    for _ in 0..STREAMS {
        let (http, url, bytes, times) = (http.clone(), url.clone(), bytes.clone(), times.clone());
        jobs.spawn(async move {
            let Ok(mut res) = http.get(&url).header("Cache-Control", "no-store").send().await else { return };
            if !res.status().is_success() {
                return;
            }
            while let Ok(Some(chunk)) = res.chunk().await {
                let t = Instant::now();
                let first = {
                    let mut tm = times.lock().unwrap_or_else(|e| e.into_inner());
                    let first = *tm.0.get_or_insert(t);
                    tm.1 = Some(t);
                    first
                };
                let total = bytes.fetch_add(chunk.len() as u64, std::sync::atomic::Ordering::SeqCst) + chunk.len() as u64;
                if total >= MAX_BYTES || t.duration_since(first) >= MAX {
                    return;
                }
            }
        });
    }
    let _ = tokio::time::timeout(MAX + Duration::from_secs(1), async { while jobs.join_next().await.is_some() {} }).await;
    jobs.abort_all();
    let total = bytes.load(std::sync::atomic::Ordering::SeqCst);
    let (first, last) = *times.lock().unwrap_or_else(|e| e.into_inner());
    let secs = last?.duration_since(first?).as_secs_f64();
    (total >= MIN_BYTES && secs > 0.2).then(|| total as f64 / secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn averages_real_download_windows() {
        let mut m = DownloadSpeedMemory::open(None);
        assert!(m.needs_speed_test(0.0));
        m.record_speed_test(5.0 * MB, 0.0);
        assert_eq!(m.source(), Some("speedtest"));
        // 40 s at 2 MB/s, observed every second.
        for s in 0..=40u64 {
            m.observe(&[("1".into(), s * 2 * MB as u64)], 1_000 + s * 1000);
        }
        m.observe(&[], 50_000);
        assert_eq!(m.source(), Some("downloads"));
        let speed = m.bytes_per_second().unwrap() / MB;
        assert!((speed - 2.0).abs() < 0.01, "{speed}");
        assert!(!m.needs_speed_test(0.0));
    }
}
