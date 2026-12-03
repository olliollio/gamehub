//! Public Workshop metadata from Steam (no API key needed).

use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

const DETAILS_URL: &str = "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/";
/// Steam silently drops items beyond roughly 100 per request.
const CHUNK: usize = 100;
/// Requests running at the same time.
const PARALLEL: usize = 3;

#[derive(Debug, Clone)]
pub struct Details {
    #[allow(dead_code)]
    pub title: Option<String>,
    pub time_updated: Option<u64>,
    pub file_size: Option<u64>,
    /// The Workshop preview image, already sized for a thumbnail; only Steam's image hosts.
    pub preview_url: Option<String>,
    /// Tagged as a map (terrain) on the Workshop.
    pub is_map: bool,
}

#[derive(Default)]
pub struct DetailsResult {
    pub details: HashMap<String, Details>,
    /// Ids whose request failed (network, timeout, bad JSON).
    pub failed: Vec<String>,
}

fn num(v: Option<&Value>) -> Option<u64> {
    match v? {
        Value::Number(n) => n.as_u64(),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

/// Never fails as a whole: failed chunks are listed so callers can degrade instead of blocking.
pub async fn fetch_details(http: &reqwest::Client, ids: &[String]) -> DetailsResult {
    let mut unique: Vec<String> = Vec::new();
    for id in ids.iter().filter(|id| crate::workshop_local::is_workshop_id(id)) {
        if !unique.contains(id) {
            unique.push(id.clone());
        }
    }
    let mut out = DetailsResult::default();
    // A few requests at a time: many parallel ones (hundreds of mods at start) get slow or refused.
    let limit = std::sync::Arc::new(tokio::sync::Semaphore::new(PARALLEL));
    let mut jobs = tokio::task::JoinSet::new();
    for chunk in unique.chunks(CHUNK) {
        let chunk = chunk.to_vec();
        let http = http.clone();
        let limit = limit.clone();
        jobs.spawn(async move {
            let _slot = limit.acquire_owned().await;
            let mut parsed = request_chunk(&http, &chunk).await;
            if parsed.is_err() {
                tokio::time::sleep(Duration::from_millis(1500)).await;
                parsed = request_chunk(&http, &chunk).await;
            }
            (chunk, parsed)
        });
    }
    while let Some(Ok((chunk, parsed))) = jobs.join_next().await {
        let list = match parsed {
            Ok(v) => v.get("response").and_then(|r| r.get("publishedfiledetails")).and_then(Value::as_array).cloned().ok_or_else(|| "unexpected answer".to_string()),
            Err(e) => Err(e),
        };
        let list = match list {
            Ok(list) => list,
            Err(e) => {
                log::warn!("[Workshop] details request failed for {} mods: {e}", chunk.len());
                out.failed.extend(chunk);
                continue;
            }
        };
        for d in list {
            let id = match d.get("publishedfileid") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Number(n)) => n.to_string(),
                _ => continue,
            };
            if !crate::workshop_local::is_workshop_id(&id) {
                continue;
            }
            out.details.insert(
                id,
                Details {
                    title: d.get("title").and_then(Value::as_str).filter(|t| !t.is_empty()).map(String::from),
                    time_updated: num(d.get("time_updated")),
                    file_size: num(d.get("file_size")),
                    preview_url: d.get("preview_url").and_then(Value::as_str).and_then(thumbnail_url),
                    is_map: has_map_tag(&d),
                },
            );
        }
    }
    out
}

/// DayZ Workshop items carry tags like {"tag": "Terrain"}; maps use "Terrain" (some authors "Map").
fn has_map_tag(d: &Value) -> bool {
    d.get("tags").and_then(Value::as_array).is_some_and(|tags| {
        tags.iter().filter_map(|t| t.get("tag").and_then(Value::as_str)).any(|t| matches!(t.trim().to_lowercase().as_str(), "terrain" | "map" | "maps"))
    })
}

/// Well-known community maps, for mods whose Workshop entry has no map tag.
const KNOWN_MAPS: [&str; 16] = [
    "deerisle", "namalsk", "banov", "bitterroot", "esseker", "chiemsee", "takistan", "pripyat", "rostow", "valning", "alteria", "iztek", "melkart", "anastara", "swansisland", "onforin",
];

/// A map mod by its name (case and spaces ignored), e.g. "Deer Isle", "Namalsk Island".
pub fn name_looks_like_map(name: &str) -> bool {
    let n: String = name.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    KNOWN_MAPS.iter().any(|m| n.contains(m))
}

/// Steam's image hosts (also allowed by the page's Content-Security-Policy).
const IMAGE_HOSTS: [&str; 2] = ["https://images.steamusercontent.com/", "https://steamuserimages-a.akamaihd.net/"];

/// A preview URL from Steam, asking its image server for a small square version (96 px).
fn thumbnail_url(url: &str) -> Option<String> {
    let url = url.trim();
    if !IMAGE_HOSTS.iter().any(|h| url.starts_with(h)) || url.chars().any(|c| c.is_whitespace() || c == '"' || c == '\'') {
        return None;
    }
    let sep = if url.contains('?') { '&' } else { '?' };
    Some(format!("{url}{sep}imw=96&imh=96&ima=fit&impolicy=Letterbox&imcolor=%23000000&letterbox=false"))
}

/// Preview images already looked up this session (None: the mod has none).
static PREVIEWS: std::sync::OnceLock<std::sync::Mutex<HashMap<String, Option<String>>>> = std::sync::OnceLock::new();

/// Thumbnail URLs for these mods, from a session cache or one batched Workshop request.
/// Mods without a preview (or whose lookup failed) are left out.
pub async fn previews(http: &reqwest::Client, ids: &[String]) -> HashMap<String, String> {
    let cache = PREVIEWS.get_or_init(Default::default);
    let missing: Vec<String> = {
        let known = cache.lock().unwrap();
        ids.iter().filter(|id| !known.contains_key(*id)).take(1000).cloned().collect()
    };
    if !missing.is_empty() {
        let result = fetch_details(http, &missing).await;
        let mut known = cache.lock().unwrap();
        for id in &missing {
            if let Some(d) = result.details.get(id) {
                known.insert(id.clone(), d.preview_url.clone());
            } else if !result.failed.contains(id) {
                known.insert(id.clone(), None); // unknown to the Workshop (removed or private)
            }
        }
    }
    let known = cache.lock().unwrap();
    ids.iter().filter_map(|id| Some((id.clone(), known.get(id)?.clone()?))).collect()
}

/// One GetPublishedFileDetails call; the error says why it failed (for the log).
async fn request_chunk(http: &reqwest::Client, chunk: &[String]) -> Result<Value, String> {
    let mut form: Vec<(String, String)> = vec![("itemcount".into(), chunk.len().to_string())];
    form.extend(chunk.iter().enumerate().map(|(i, id)| (format!("publishedfileids[{i}]"), id.clone())));
    let body = form.iter().map(|(k, v)| format!("{}={}", urlencode(k), urlencode(v))).collect::<Vec<_>>().join("&");
    let res = http
        .post(DETAILS_URL)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .timeout(Duration::from_secs(25))
        .send()
        .await;
    match res {
        Ok(r) if r.status().is_success() => r.json().await.map_err(|e| format!("bad answer: {e}")),
        Ok(r) => Err(format!("HTTP {}", r.status().as_u16())),
        Err(e) => Err(format!("{e} ({:?})", std::error::Error::source(&e).map(|s| s.to_string()))),
    }
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::thumbnail_url;

    #[test]
    fn thumbnails_only_from_steam_hosts() {
        assert_eq!(
            thumbnail_url("https://images.steamusercontent.com/ugc/123/ABC/").as_deref(),
            Some("https://images.steamusercontent.com/ugc/123/ABC/?imw=96&imh=96&ima=fit&impolicy=Letterbox&imcolor=%23000000&letterbox=false")
        );
        assert!(thumbnail_url("https://evil.example/x.png").is_none());
        assert!(thumbnail_url("http://images.steamusercontent.com/ugc/1/").is_none());
    }
}

#[cfg(test)]
mod map_tests {
    use super::*;

    #[test]
    fn map_tag_and_names() {
        let d: Value = serde_json::json!({ "tags": [{ "tag": "Mechanics" }, { "tag": "Terrain" }] });
        assert!(has_map_tag(&d));
        assert!(!has_map_tag(&serde_json::json!({ "tags": [{ "tag": "Weapon" }] })));
        assert!(!has_map_tag(&serde_json::json!({})));
        assert!(name_looks_like_map("Deer Isle"));
        assert!(name_looks_like_map("@Namalsk Island"));
        assert!(!name_looks_like_map("CF"));
    }
}
