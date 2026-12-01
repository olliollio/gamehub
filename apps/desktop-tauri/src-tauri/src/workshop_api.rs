//! Public Workshop metadata from Steam (no API key needed).

use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

const DETAILS_URL: &str = "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/";
/// Steam silently drops items beyond roughly 100 per request.
const CHUNK: usize = 100;

#[derive(Debug, Clone)]
pub struct Details {
    #[allow(dead_code)]
    pub title: Option<String>,
    pub time_updated: Option<u64>,
    pub file_size: Option<u64>,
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
    let mut jobs = tokio::task::JoinSet::new();
    for chunk in unique.chunks(CHUNK) {
        let chunk = chunk.to_vec();
        let http = http.clone();
        jobs.spawn(async move {
            let mut form: Vec<(String, String)> = vec![("itemcount".into(), chunk.len().to_string())];
            form.extend(chunk.iter().enumerate().map(|(i, id)| (format!("publishedfileids[{i}]"), id.clone())));
            let body = form.iter().map(|(k, v)| format!("{}={}", urlencode(k), urlencode(v))).collect::<Vec<_>>().join("&");
            let res = http
                .post(DETAILS_URL)
                .header("Content-Type", "application/x-www-form-urlencoded")
                .body(body)
                .timeout(Duration::from_secs(10))
                .send()
                .await;
            let parsed: Result<Value, String> = match res {
                Ok(r) if r.status().is_success() => r.json().await.map_err(|e| e.to_string()),
                Ok(r) => Err(format!("HTTP {}", r.status().as_u16())),
                Err(e) => Err(e.to_string()),
            };
            (chunk, parsed)
        });
    }
    while let Some(Ok((chunk, parsed))) = jobs.join_next().await {
        let list = parsed.ok().and_then(|v| v.get("response")?.get("publishedfiledetails")?.as_array().cloned());
        let Some(list) = list else {
            log::warn!("[Workshop] details request failed");
            out.failed.extend(chunk);
            continue;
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
                },
            );
        }
    }
    out
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}
