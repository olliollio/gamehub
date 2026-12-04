//! Fake-server signs a single live query can show, and the DLCs a server needs. The list-wide
//! rules (copied names, test servers, server farms) run in the GameHub service: see
//! packages/dayz-core/src/suspicion.ts, which this bot check mirrors.

const DAY: f32 = 86_400.0;

/// Looks at A2S_PLAYER session lengths: real players come and go and servers restart every few
/// hours, so nobody stays connected for days; bots do. `reported` is the advertised player count.
pub fn judge_players(reported: u32, durations: &[f32]) -> Option<String> {
    if durations.len() >= 8 {
        let long: Vec<f32> = durations.iter().copied().filter(|d| *d > DAY).collect();
        if long.len() as f32 / durations.len() as f32 >= 0.6 {
            let days = (long.iter().copied().fold(0.0f32, f32::max) / DAY).floor() as u32;
            let how_long = if days >= 2 { format!("up to {days} days") } else { "over a day".to_string() };
            return Some(format!("Most players have been online for {how_long} without a break: likely bots"));
        }
    }
    // Some hosts send an empty list on purpose, so only a list that has entries is compared.
    if reported >= 20 && !durations.is_empty() && (durations.len() as u32) * 3 < reported {
        return Some(format!("Shows {reported} players, but only {} are connected", durations.len()));
    }
    None
}

/// Paid DayZ DLCs a server can need: id, name, bit in the server's DLC flags (`isDLC<bit>`
/// keyword), Steam app id. Livonia (bit 1) is free for every DayZ owner now.
pub struct Dlc {
    pub id: &'static str,
    pub name: &'static str,
    pub bit: u16,
    pub app_id: u32,
}

pub const DLCS: [Dlc; 2] = [
    Dlc { id: "frostline", name: "DayZ Frostline", bit: 2, app_id: 2_968_040 },
    Dlc { id: "badlands", name: "DayZ Badlands", bit: 4, app_id: 3_816_030 },
];

/// DLCs the server needs, from its keywords or its rules' DLC flags.
pub fn required_dlcs(keywords: &[String], flags: u16) -> Vec<&'static Dlc> {
    DLCS.iter().filter(|d| flags & d.bit != 0 || keywords.iter().any(|k| *k == format!("isDLC{}", d.bit))).collect()
}

pub fn dlc_by_id(id: &str) -> Option<&'static Dlc> {
    DLCS.iter().find(|d| d.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bots_and_inflated_counts() {
        assert!(judge_players(40, &vec![3600.0; 40]).is_none());
        assert!(judge_players(58, &vec![17.0 * DAY; 58]).unwrap().contains("up to 17 days"));
        assert!(judge_players(60, &[10.0, 20.0]).unwrap().contains("only 2"));
        assert!(judge_players(60, &[]).is_none());
    }

    #[test]
    fn dlcs_from_keywords_and_flags() {
        let ids = |v: Vec<&Dlc>| v.iter().map(|d| d.id).collect::<Vec<_>>();
        assert_eq!(ids(required_dlcs(&["isDLC2".to_string()], 0)), vec!["frostline"]);
        assert_eq!(ids(required_dlcs(&[], 4)), vec!["badlands"]);
        assert!(required_dlcs(&["isDLC1".to_string()], 1).is_empty());
    }
}
