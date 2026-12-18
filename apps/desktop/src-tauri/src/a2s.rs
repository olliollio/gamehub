//! Steam server query (A2S) over UDP with the parts DayZ needs: challenge handling,
//! split-packet reassembly (servers with many mods answer A2S_RULES in several packets)
//! and decoding of DayZ's binary mod list.
//! Protocol: https://developer.valvesoftware.com/wiki/Server_queries

use std::collections::HashMap;
use std::net::SocketAddr;
use std::time::Duration;
use tokio::net::UdpSocket;

const A2S_INFO: u8 = 0x54;
pub const A2S_RULES: u8 = 0x56;
const A2S_PLAYER: u8 = 0x55;
const S2C_CHALLENGE: u8 = 0x41;
const S2A_INFO: u8 = 0x49;
const S2A_RULES: u8 = 0x45;
const S2A_PLAYER: u8 = 0x44;

/// Builds a request. Without a challenge, RULES sends -1 to ask the server for one.
pub fn build_request(kind: u8, challenge: Option<&[u8]>) -> Vec<u8> {
    let mut p = vec![0xff, 0xff, 0xff, 0xff, kind];
    if kind == A2S_INFO {
        p.extend_from_slice(b"Source Engine Query\0");
        if let Some(c) = challenge {
            p.extend_from_slice(c);
        }
    } else {
        p.extend_from_slice(challenge.unwrap_or(&[0xff; 4]));
    }
    p
}

/// Collects the fragments of a split response (header -2, Source format).
#[derive(Default)]
struct SplitAssembler {
    parts: HashMap<i32, (u8, HashMap<u8, Vec<u8>>)>,
}

impl SplitAssembler {
    fn push(&mut self, packet: &[u8]) -> Result<Option<Vec<u8>>, String> {
        if packet.len() < 12 {
            return Err("split packet too short".into());
        }
        let id = i32::from_le_bytes(packet[4..8].try_into().unwrap());
        if id < 0 {
            return Err("compressed split responses are not supported".into());
        }
        let total = packet[8];
        let index = packet[9];
        if total == 0 || index >= total {
            return Err("invalid split packet header".into());
        }
        let entry = self.parts.entry(id).or_insert_with(|| (total, HashMap::new()));
        entry.1.insert(index, packet[12..].to_vec());
        if entry.1.len() < total as usize {
            return Ok(None);
        }
        let (total, parts) = self.parts.remove(&id).unwrap();
        let mut out = Vec::new();
        for i in 0..total {
            out.extend_from_slice(parts.get(&i).ok_or("missing split part")?);
        }
        Ok(Some(out))
    }
}

/// Sends one A2S request and returns the payload (including the -1 header).
pub async fn request(addr: SocketAddr, kind: u8, timeout: Duration) -> Result<Vec<u8>, String> {
    let expected = match kind {
        A2S_INFO => S2A_INFO,
        A2S_PLAYER => S2A_PLAYER,
        _ => S2A_RULES,
    };
    let socket = UdpSocket::bind("0.0.0.0:0").await.map_err(|e| e.to_string())?;
    socket.connect(addr).await.map_err(|e| e.to_string())?;
    let work = async {
        socket.send(&build_request(kind, None)).await.map_err(|e| e.to_string())?;
        let mut assembler = SplitAssembler::default();
        let mut challenges = 0;
        let mut buf = vec![0u8; 65_536];
        loop {
            let n = socket.recv(&mut buf).await.map_err(|e| e.to_string())?;
            let msg = &buf[..n];
            if n < 5 {
                continue;
            }
            let header = i32::from_le_bytes(msg[0..4].try_into().unwrap());
            let payload = match header {
                -1 => msg.to_vec(),
                -2 => match assembler.push(msg)? {
                    Some(full) => full,
                    None => continue,
                },
                _ => return Err("unknown packet header".into()),
            };
            if payload.len() < 5 {
                return Err("response too short".into());
            }
            match payload[4] {
                S2C_CHALLENGE => {
                    challenges += 1;
                    if challenges > 3 || payload.len() < 9 {
                        return Err("challenge loop".into());
                    }
                    socket.send(&build_request(kind, Some(&payload[5..9]))).await.map_err(|e| e.to_string())?;
                }
                k if k == expected => return Ok(payload),
                k => return Err(format!("unexpected response type 0x{k:x}")),
            }
        }
    };
    tokio::time::timeout(timeout, work).await.map_err(|_| format!("timeout after {} ms ({addr})", timeout.as_millis()))?
}

struct Reader<'a> {
    buf: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(buf: &'a [u8]) -> Self {
        Reader { buf, pos: 0 }
    }
    fn remaining(&self) -> usize {
        self.buf.len() - self.pos
    }
    fn bytes(&mut self, n: usize) -> Result<&'a [u8], String> {
        if self.remaining() < n {
            return Err("buffer exhausted".into());
        }
        let v = &self.buf[self.pos..self.pos + n];
        self.pos += n;
        Ok(v)
    }
    fn u8(&mut self) -> Result<u8, String> {
        Ok(self.bytes(1)?[0])
    }
    fn u16(&mut self) -> Result<u16, String> {
        Ok(u16::from_le_bytes(self.bytes(2)?.try_into().unwrap()))
    }
    fn u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_le_bytes(self.bytes(4)?.try_into().unwrap()))
    }
    fn u64(&mut self) -> Result<u64, String> {
        Ok(u64::from_le_bytes(self.bytes(8)?.try_into().unwrap()))
    }
    fn cstring_bytes(&mut self) -> Result<&'a [u8], String> {
        let rest = &self.buf[self.pos..];
        let end = rest.iter().position(|b| *b == 0).ok_or("unterminated string")?;
        self.pos += end + 1;
        Ok(&rest[..end])
    }
    fn cstring(&mut self) -> Result<String, String> {
        Ok(String::from_utf8_lossy(self.cstring_bytes()?).into_owned())
    }
}

#[derive(Debug, Clone, Default)]
pub struct ServerInfo {
    pub name: String,
    pub map: String,
    pub players: u8,
    pub max_players: u8,
    pub password_protected: bool,
    pub version: String,
    pub game_port: Option<u16>,
    pub keywords: Vec<String>,
    /// Game name ("DayZ") and Steam app id, to tell DayZ servers from others on the LAN.
    pub game: String,
    pub app_id: u16,
}

pub fn parse_info(payload: &[u8]) -> Result<ServerInfo, String> {
    let mut r = Reader::new(payload);
    r.bytes(5)?;
    r.u8()?; // protocol
    let name = r.cstring()?;
    let map = r.cstring()?;
    r.cstring()?; // folder
    let game = r.cstring()?;
    let app_id = r.u16()?;
    let players = r.u8()?;
    let max_players = r.u8()?;
    r.u8()?; // bots
    r.u8()?; // server type
    r.u8()?; // environment
    let password_protected = r.u8()? == 1;
    r.u8()?; // vac
    let version = r.cstring()?;
    let mut info = ServerInfo { name, map, players, max_players, password_protected, version, game_port: None, keywords: Vec::new(), game, app_id };
    if r.remaining() == 0 {
        return Ok(info);
    }
    let edf = r.u8()?;
    if edf & 0x80 != 0 {
        info.game_port = Some(r.u16()?);
    }
    if edf & 0x10 != 0 {
        r.u64()?;
    }
    if edf & 0x40 != 0 {
        r.u16()?;
        r.cstring()?;
    }
    if edf & 0x20 != 0 {
        info.keywords = r.cstring()?.split(',').map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).collect();
    }
    Ok(info)
}

/// Rules stay raw bytes: DayZ's mod list is binary and would be corrupted by text decoding.
pub fn parse_rules(payload: &[u8]) -> Result<Vec<(Vec<u8>, Vec<u8>)>, String> {
    let mut r = Reader::new(payload);
    r.bytes(5)?;
    let count = r.u16()?;
    let mut rules = Vec::new();
    for _ in 0..count {
        if r.remaining() == 0 {
            break;
        }
        let k = r.cstring_bytes()?.to_vec();
        let v = r.cstring_bytes()?.to_vec();
        rules.push((k, v));
    }
    Ok(rules)
}

/// Reverses DayZ/Arma's byte stuffing (01 01 → 01, 01 02 → 00, 01 03 → FF).
pub fn unescape_rules_blob(blob: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(blob.len());
    let mut i = 0;
    while i < blob.len() {
        let b = blob[i];
        if b == 0x01 && i + 1 < blob.len() && matches!(blob[i + 1], 0x01..=0x03) {
            out.push(match blob[i + 1] {
                0x01 => 0x01,
                0x02 => 0x00,
                _ => 0xff,
            });
            i += 2;
            continue;
        }
        out.push(b);
        i += 1;
    }
    out
}

#[derive(Debug, Clone)]
pub struct DayZMod {
    pub workshop_id: String,
    pub name: String,
}

#[derive(Debug, Clone, Default)]
pub struct DayZRules {
    /// DLCs the server runs (bit 2 Frostline, bit 4 Badlands), see `dlc::required`.
    pub dlc_flags: u16,
    pub mods: Vec<DayZMod>,
    /// The blob ended before all advertised mods were read.
    pub truncated: bool,
}

/// Decodes the mod list DayZ servers publish in A2S_RULES (2-byte keys hold chunks of one
/// escaped binary blob). None when the server publishes no such blob (vanilla servers).
pub fn decode_dayz_rules(rules: &[(Vec<u8>, Vec<u8>)]) -> Option<DayZRules> {
    let mut chunks: Vec<(u16, &[u8])> = rules.iter().filter(|(k, _)| k.len() == 2).map(|(k, v)| (u16::from_le_bytes([k[0], k[1]]), v.as_slice())).collect();
    if chunks.is_empty() {
        return None;
    }
    chunks.sort_by_key(|(i, _)| *i);
    let blob = unescape_rules_blob(&chunks.iter().flat_map(|(_, v)| v.iter().copied()).collect::<Vec<u8>>());
    let mut r = Reader::new(&blob);
    let mut result = DayZRules::default();
    let mut mod_count: i32 = -1;
    let parsed: Result<(), String> = (|| {
        r.u8()?; // protocol version
        r.u8()?; // overflow flags
        let mut dlc = r.u16()?;
        result.dlc_flags = dlc;
        while dlc != 0 {
            r.u32()?; // one hash per owned DLC
            dlc &= dlc - 1;
        }
        mod_count = r.u8()? as i32;
        for _ in 0..mod_count {
            r.u32()?; // hash
            let len = (r.u8()? & 0x0f) as usize;
            let id_bytes = r.bytes(len)?;
            let id = id_bytes.iter().rev().fold(0u128, |acc, b| (acc << 8) | *b as u128);
            let name_len = r.u8()? as usize;
            let name = String::from_utf8_lossy(r.bytes(name_len)?).into_owned();
            result.mods.push(DayZMod { workshop_id: id.to_string(), name });
        }
        Ok(())
    })();
    if parsed.is_err() {
        result.truncated = mod_count < 0 || (result.mods.len() as i32) < mod_count;
    }
    Some(result)
}

pub struct DayZQuery {
    pub query_port: u16,
    pub info: ServerInfo,
    pub dayz: Option<DayZRules>,
    /// The server answered A2S_INFO but not A2S_RULES (where DayZ sends its mod list). Some hosts
    /// withhold it; the server is online, only its mods are unknown.
    pub rules_error: Option<String>,
}

/// Query ports DayZ hosts commonly use when only the game port is known (27016 is the default).
pub fn candidate_query_ports(game_port: u16) -> Vec<u16> {
    let g = game_port as u32;
    let mut out: Vec<u16> = Vec::new();
    for p in [27016, g + 1, g + 2, g + 3, g + 4, 27015, 27017, 27018, 27019, g] {
        if p > 0 && p <= 65535 && !out.contains(&(p as u16)) {
            out.push(p as u16);
        }
    }
    out
}

#[derive(Debug, PartialEq)]
pub enum Match {
    /// The answer names the typed port as its game port (or names none).
    GamePort,
    /// The answer came from the typed port itself: the player typed the query port, as server sites often post it.
    QueryPort,
    /// Another server on the same host.
    Other,
}

/// How the answer on candidate `port` relates to the address the player typed, `host:typed`.
pub fn match_kind(port: u16, typed: u16, reported_game_port: Option<u16>) -> Match {
    if reported_game_port.is_none_or(|g| g == typed) {
        Match::GamePort
    } else if port == typed {
        Match::QueryPort
    } else {
        Match::Other
    }
}

/// The game port to join: the one the server reports when the typed port was its query port.
pub fn join_port(query_port: u16, typed: u16, reported_game_port: Option<u16>) -> u16 {
    match reported_game_port {
        Some(g) if query_port == typed && g != typed => g,
        _ => typed,
    }
}

pub async fn resolve(host: &str, port: u16) -> Result<SocketAddr, String> {
    tokio::net::lookup_host((host, port)).await.map_err(|e| e.to_string())?.find(|a| a.is_ipv4()).ok_or_else(|| format!("{host} has no IPv4 address"))
}

/// A2S_PLAYER: seconds each connected player has been on the server. DayZ sends no names, only one
/// entry per player; the durations tell real players from bots (see `suspicion::judge_players`).
pub fn parse_players(payload: &[u8]) -> Result<Vec<f32>, String> {
    let mut r = Reader::new(payload);
    r.bytes(4)?;
    if r.u8()? != S2A_PLAYER {
        return Err("not a player response".into());
    }
    let count = r.u8()?;
    let mut out = Vec::new();
    // A cut-off list still tells something: entries read so far are kept.
    let _ = (|| -> Result<(), String> {
        for _ in 0..count {
            r.u8()?;
            r.cstring_bytes()?;
            r.u32()?;
            let seconds = f32::from_le_bytes(r.bytes(4)?.try_into().unwrap());
            out.push(if seconds.is_finite() && seconds > 0.0 { seconds } else { 0.0 });
        }
        Ok(())
    })();
    Ok(out)
}

pub async fn query_players(host: &str, query_port: u16, timeout: Duration) -> Result<Vec<f32>, String> {
    let addr = resolve(host, query_port).await?;
    parse_players(&request(addr, A2S_PLAYER, timeout).await?)
}

pub async fn query_info(host: &str, query_port: u16, timeout: Duration) -> Result<ServerInfo, String> {
    let addr = resolve(host, query_port).await?;
    parse_info(&request(addr, A2S_INFO, timeout).await?)
}

/// Finds the query port (if not given) by asking the usual candidates, then reads the mod list.
pub async fn query_dayz_server(host: &str, game_port: u16, query_port: Option<u16>, timeout: Duration) -> Result<DayZQuery, String> {
    let (query_port, info) = match query_port {
        Some(q) => (q, query_info(host, q, timeout).await?),
        None => {
            let mut set = tokio::task::JoinSet::new();
            for port in candidate_query_ports(game_port) {
                let host = host.to_string();
                set.spawn(async move { (port, query_info(&host, port, timeout).await) });
            }
            // A server naming the typed game port wins at once. One answering on the typed port
            // itself (the player gave its query port) is kept in case no exact match comes.
            let mut found = None;
            let mut typed_was_query_port = None;
            while let Some(res) = set.join_next().await {
                if let Ok((port, Ok(info))) = res {
                    match match_kind(port, game_port, info.game_port) {
                        Match::GamePort => {
                            found = Some((port, info));
                            break;
                        }
                        Match::QueryPort => typed_was_query_port = Some((port, info)),
                        Match::Other => {}
                    }
                }
            }
            set.abort_all();
            found.or(typed_was_query_port).ok_or_else(|| format!("no query port answered for {host}:{game_port}"))?
        }
    };
    // No mod list is not "offline": the info answer above already proved the server is up.
    let addr = resolve(host, query_port).await?;
    // Rules take more packets than info, so busy lines lose them more often: one retry.
    let mut rules = request(addr, A2S_RULES, timeout).await.and_then(|raw| parse_rules(&raw));
    if rules.is_err() {
        rules = request(addr, A2S_RULES, timeout).await.and_then(|raw| parse_rules(&raw));
    }
    match rules {
        Ok(rules) => Ok(DayZQuery { query_port, info, dayz: decode_dayz_rules(&rules), rules_error: None }),
        Err(e) => Ok(DayZQuery { query_port, info, dayz: None, rules_error: Some(e) }),
    }
}

/// DayZ's keywords, e.g. `battleye,no3rd,external,lqs0,etm4.000000,mod,14:05`.
pub struct Keywords {
    pub battl_eye: bool,
    pub perspective: Option<&'static str>,
    pub queue: Option<u32>,
    pub game_time: Option<String>,
    pub modded: bool,
}

pub fn parse_keywords(list: &[String]) -> Keywords {
    let is_time = |k: &str| {
        let Some((h, m)) = k.split_once(':') else { return false };
        (1..=2).contains(&h.len()) && m.len() == 2 && h.bytes().chain(m.bytes()).all(|b| b.is_ascii_digit())
    };
    Keywords {
        battl_eye: list.iter().any(|k| k == "battleye"),
        // `no3rd` = third person switched off (checked against the live Steam list, 2026-12-01).
        perspective: if list.is_empty() {
            None
        } else if list.iter().any(|k| k == "no3rd") {
            Some("1PP")
        } else {
            Some("3PP")
        },
        queue: list.iter().find_map(|k| k.strip_prefix("lqs").filter(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())).and_then(|n| n.parse().ok())),
        game_time: list.iter().find(|k| is_time(k)).cloned(),
        modded: list.iter().any(|k| k == "mod"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_query_port_is_accepted_and_joins_the_reported_game_port() {
        // 1.2.3.4:2402 typed, query port 2403 answers for game port 2402.
        assert_eq!(match_kind(2403, 2402, Some(2402)), Match::GamePort);
        assert_eq!(join_port(2403, 2402, Some(2402)), 2402);
        // 1.2.3.4:2403 typed (the query port): the answer on 2403 names game port 2402.
        assert_eq!(match_kind(2403, 2403, Some(2402)), Match::QueryPort);
        assert_eq!(join_port(2403, 2403, Some(2402)), 2402);
        // Another server on the same host stays out.
        assert_eq!(match_kind(27016, 2402, Some(2302)), Match::Other);
        // No game port in the answer: the typed one is used.
        assert_eq!(match_kind(27016, 2302, None), Match::GamePort);
        assert_eq!(join_port(27016, 2302, None), 2302);
    }

    // Same cases as packages/dayz-core/test/a2s.test.ts, so both implementations agree.
    fn escape(blob: &[u8]) -> Vec<u8> {
        blob.iter().flat_map(|b| match b {
            0x01 => vec![0x01, 0x01],
            0x00 => vec![0x01, 0x02],
            0xff => vec![0x01, 0x03],
            b => vec![*b],
        }).collect()
    }

    fn mod_entry(id: u64, name: &str, hash: u32) -> Vec<u8> {
        let mut id_bytes = Vec::new();
        let mut v = id;
        while v > 0 {
            id_bytes.push((v & 0xff) as u8);
            v >>= 8;
        }
        let mut out = hash.to_le_bytes().to_vec();
        out.push(0x10 | id_bytes.len() as u8);
        out.extend(id_bytes);
        out.push(name.len() as u8);
        out.extend_from_slice(name.as_bytes());
        out
    }

    fn dayz_blob() -> Vec<u8> {
        let mut b = vec![2, 0];
        b.extend(0b110u16.to_le_bytes());
        b.extend(0xdeadbeefu32.to_le_bytes());
        b.extend(0x01020304u32.to_le_bytes());
        b.push(3);
        b.extend(mod_entry(1559212036, "Community Framework", 0x11111111));
        b.extend(mod_entry(2545327648, "Dabs Framework", 0x000000ff));
        b.extend(mod_entry(3171576913, "@MuchFramework", 0x01010101));
        b.extend([1, 4]);
        b.extend_from_slice(b"dayz");
        b
    }

    fn chunked(blob: &[u8], size: usize) -> Vec<(Vec<u8>, Vec<u8>)> {
        let mut rules: Vec<(Vec<u8>, Vec<u8>)> = escape(blob).chunks(size).enumerate().map(|(i, c)| (vec![(i + 1) as u8, 0x04], c.to_vec())).collect();
        rules.reverse(); // order on the wire must not matter
        rules
    }

    #[test]
    fn decodes_all_escape_sequences() {
        assert_eq!(unescape_rules_blob(&[0x01, 0x01, 0x02, 0x01, 0x02, 0x01, 0x03, 0x41]), vec![0x01, 0x02, 0x00, 0xff, 0x41]);
    }

    #[test]
    fn mod_list_from_chunked_escaped_rules() {
        let d = decode_dayz_rules(&chunked(&dayz_blob(), 7)).unwrap();
        let mods: Vec<(&str, &str)> = d.mods.iter().map(|m| (m.workshop_id.as_str(), m.name.as_str())).collect();
        assert_eq!(mods, vec![("1559212036", "Community Framework"), ("2545327648", "Dabs Framework"), ("3171576913", "@MuchFramework")]);
        assert!(!d.truncated);
    }

    #[test]
    fn flags_blob_ending_inside_mod_list() {
        let blob = dayz_blob();
        let d = decode_dayz_rules(&chunked(&blob[..40], 50)).unwrap();
        assert!(d.truncated);
        assert!(d.mods.len() < 3);
    }

    #[test]
    fn vanilla_server_has_no_mod_list() {
        assert!(decode_dayz_rules(&[(b"island".to_vec(), b"chernarusplus".to_vec())]).is_none());
    }

    #[test]
    fn keeps_binary_rule_values() {
        let mut p = vec![0xff, 0xff, 0xff, 0xff, 0x45];
        p.extend(2u16.to_le_bytes());
        p.extend_from_slice(b"allowedBuild\0" );
        p.extend_from_slice(b"0\0");
        p.extend([0x01, 0x04, 0]);
        p.extend([0x80, 0x9f, 0x01, 0x03, 0]);
        let rules = parse_rules(&p).unwrap();
        assert_eq!(rules.len(), 2);
        assert_eq!(rules[1].1, vec![0x80, 0x9f, 0x01, 0x03]);
    }

    fn info_payload(game_port: u16) -> Vec<u8> {
        let mut p = vec![0xff, 0xff, 0xff, 0xff, 0x49, 17];
        for s in ["Test Server", "chernarusplus", "dayz", "DayZ"] {
            p.extend_from_slice(s.as_bytes());
            p.push(0);
        }
        p.extend(0u16.to_le_bytes());
        p.extend([42, 60, 0, b'd', b'w', 0, 1]);
        p.extend_from_slice(b"1.26.159040\0");
        p.push(0x80 | 0x10 | 0x20);
        p.extend(game_port.to_le_bytes());
        p.extend(90123456789012345u64.to_le_bytes());
        p.extend_from_slice(b"battleye,shard,lqs0,etm4.000000,08:15\0");
        p
    }

    #[test]
    fn reads_extra_data_fields() {
        let info = parse_info(&info_payload(2302)).unwrap();
        assert_eq!(info.name, "Test Server");
        assert_eq!(info.map, "chernarusplus");
        assert_eq!((info.players, info.max_players), (42, 60));
        assert_eq!(info.version, "1.26.159040");
        assert_eq!(info.game_port, Some(2302));
        assert!(info.keywords.contains(&"battleye".to_string()));
    }

    fn fragment(id: u32, total: u8, index: u8, data: &[u8]) -> Vec<u8> {
        let mut f = vec![0xfe, 0xff, 0xff, 0xff];
        f.extend(id.to_le_bytes());
        f.extend([total, index]);
        f.extend(1248u16.to_le_bytes());
        f.extend_from_slice(data);
        f
    }

    #[test]
    fn reassembles_fragments_out_of_order() {
        let mut a = SplitAssembler::default();
        assert_eq!(a.push(&fragment(7, 3, 2, b"C")).unwrap(), None);
        assert_eq!(a.push(&fragment(7, 3, 0, b"A")).unwrap(), None);
        assert_eq!(a.push(&fragment(7, 3, 1, b"B")).unwrap(), Some(b"ABC".to_vec()));
        assert!(SplitAssembler::default().push(&fragment(0x8000_0001, 1, 0, b"x")).is_err());
    }

    /// A fake DayZ server on localhost: answers INFO directly, RULES only after a challenge and
    /// split into two packets, like real servers with many mods.
    #[tokio::test]
    async fn queries_fake_server_with_challenge_and_split_rules() {
        let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = server.local_addr().unwrap().port();
        let mut rules_payload = vec![0xff, 0xff, 0xff, 0xff, 0x45];
        let chunks = chunked(&dayz_blob(), 60);
        rules_payload.extend((chunks.len() as u16).to_le_bytes());
        for (k, v) in &chunks {
            rules_payload.extend(k);
            rules_payload.push(0);
            rules_payload.extend(v);
            rules_payload.push(0);
        }
        let info = info_payload(2302);
        tokio::spawn(async move {
            let mut buf = [0u8; 1500];
            loop {
                let (n, from) = server.recv_from(&mut buf).await.unwrap();
                let req = &buf[..n];
                if req[4] == 0x54 {
                    server.send_to(&info, from).await.unwrap();
                } else if req[4] == 0x56 && req[5..9] == [0xff; 4] {
                    server.send_to(&[0xff, 0xff, 0xff, 0xff, 0x41, 1, 2, 3, 4], from).await.unwrap();
                } else if req[4] == 0x56 && req[5..9] == [1, 2, 3, 4] {
                    let half = rules_payload.len() / 2;
                    server.send_to(&fragment(9, 2, 1, &rules_payload[half..]), from).await.unwrap();
                    server.send_to(&fragment(9, 2, 0, &rules_payload[..half]), from).await.unwrap();
                }
            }
        });
        let q = query_dayz_server("127.0.0.1", 2302, Some(port), Duration::from_secs(2)).await.unwrap();
        assert_eq!(q.info.name, "Test Server");
        let ids: Vec<&str> = q.dayz.as_ref().unwrap().mods.iter().map(|m| m.workshop_id.as_str()).collect();
        assert_eq!(ids, vec!["1559212036", "2545327648", "3171576913"]);
    }

    #[tokio::test]
    async fn server_without_rules_still_returns_info() {
        let server = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = server.local_addr().unwrap().port();
        let info = info_payload(2302);
        tokio::spawn(async move {
            let mut buf = [0u8; 1500];
            loop {
                let (n, from) = server.recv_from(&mut buf).await.unwrap();
                if buf[..n][4] == 0x54 {
                    server.send_to(&info, from).await.unwrap();
                }
            }
        });
        let q = query_dayz_server("127.0.0.1", 2302, Some(port), Duration::from_millis(300)).await.unwrap();
        assert_eq!(q.info.name, "Test Server");
        assert!(q.dayz.is_none());
        assert!(q.rules_error.is_some());
    }

    #[test]
    fn unescapes_blob() {
        assert_eq!(unescape_rules_blob(&[1, 1, 1, 2, 1, 3, 5]), vec![1, 0, 0xff, 5]);
    }

    #[test]
    fn decodes_mod_list() {
        // protocol 2, flags 0, no DLC, 1 mod: hash, 4-byte id 1559212036, name "CF"
        let id: u32 = 1_559_212_036;
        let mut blob = vec![2, 0, 0, 0, 1, 9, 9, 9, 9, 4];
        blob.extend_from_slice(&id.to_le_bytes());
        blob.extend_from_slice(&[2, b'C', b'F', 0]);
        let rules = vec![(vec![0, 0], blob)];
        let d = decode_dayz_rules(&rules).unwrap();
        assert_eq!(d.mods.len(), 1);
        assert_eq!(d.mods[0].workshop_id, "1559212036");
        assert_eq!(d.mods[0].name, "CF");
        assert!(!d.truncated);
    }

    #[test]
    fn reads_player_durations() {
        let mut p = vec![0xff, 0xff, 0xff, 0xff, S2A_PLAYER, 2];
        for secs in [90.0f32, 86_400.0 * 17.0] {
            p.extend_from_slice(&[0, 0]); // index, empty name
            p.extend_from_slice(&0u32.to_le_bytes());
            p.extend_from_slice(&secs.to_le_bytes());
        }
        assert_eq!(parse_players(&p).unwrap(), vec![90.0, 86_400.0 * 17.0]);
        // Cut off in the second entry: the first one is kept.
        assert_eq!(parse_players(&p[..p.len() - 2]).unwrap(), vec![90.0]);
    }

    #[test]
    fn reads_keywords() {
        let k = parse_keywords(&["battleye".into(), "no3rd".into(), "lqs3".into(), "mod".into(), "14:05".into()]);
        assert_eq!(k.perspective, Some("1PP"));
        assert_eq!(k.queue, Some(3));
        assert_eq!(k.game_time.as_deref(), Some("14:05"));
        assert!(k.modded && k.battl_eye);
    }
}
