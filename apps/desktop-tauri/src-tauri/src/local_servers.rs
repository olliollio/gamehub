//! DayZ servers that are not in the public list: one running on this PC (a modder's test server)
//! and ones on the home network. Port of dayz-core's local-servers.ts.
//!
//! Security: the caller never chooses targets. The scan only talks to 127.0.0.1 and to the
//! broadcast addresses of this machine's own private networks, and only accepts answers from
//! inside those networks.

// Reading DayZServer processes is Windows-only; the parsing is still tested everywhere.
#![cfg_attr(not(windows), allow(dead_code))]

use crate::a2s::{self, ServerInfo};
use crate::launch::split_command_line;
use std::collections::BTreeMap;
use std::net::{Ipv4Addr, SocketAddr};
use std::time::Duration;

/// DayZ's default game port, used when a server's command line has no -port.
pub const DEFAULT_GAME_PORT: u16 = 2302;
/// DayZ's default steamQueryPort.
pub const DEFAULT_QUERY_PORT: u16 = 27016;
/// Query ports tried on the LAN: DayZ's default, Steam's LAN range and the usual game port + 1..4.
pub const LAN_QUERY_PORTS: [u16; 10] = [27016, 27015, 27017, 27018, 27019, 27020, 2303, 2304, 2305, 2306];
const DAYZ_APP_ID: u16 = 221100u32 as u16; // A2S sends the low 16 bits of the app id.

#[derive(Debug, Clone, PartialEq)]
pub struct LocalServerProcess {
    pub game_port: u16,
    pub query_port: u16,
    pub config_path: Option<String>,
    pub name: Option<String>,
    pub password_protected: bool,
    /// Raw -mod= and -serverMod= entries from the command line.
    pub mods: Vec<String>,
    pub server_mods: Vec<String>,
}

fn arg_value<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    let prefix = format!("-{}=", name.to_lowercase());
    args.iter().find(|a| a.to_lowercase().starts_with(&prefix)).map(|a| &a[prefix.len()..])
}

/// Reads `key = value;` entries of serverDZ.cfg (top level only; strings unquoted, keys lower case).
pub fn parse_server_cfg(content: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let mut depth: i32 = 0;
    for line in strip_comments(content).lines() {
        if depth == 0 {
            if let Some((key, value)) = top_level_entry(line) {
                out.insert(key, value);
            }
        }
        depth += line.matches('{').count() as i32 - line.matches('}').count() as i32;
        depth = depth.max(0);
    }
    out
}

fn strip_comments(content: &str) -> String {
    let mut out = String::with_capacity(content.len());
    let mut rest = content;
    loop {
        let line = rest.find("//");
        let block = rest.find("/*");
        match (line, block) {
            (Some(l), b) if b.is_none_or(|b| l < b) => {
                out.push_str(&rest[..l]);
                rest = &rest[l..];
                rest = rest.find('\n').map_or("", |n| &rest[n..]);
            }
            (_, Some(b)) => {
                out.push_str(&rest[..b]);
                rest = rest[b + 2..].find("*/").map_or("", |e| &rest[b + 2 + e + 2..]);
            }
            _ => {
                out.push_str(rest);
                return out;
            }
        }
    }
}

/// `  key = "value";` or `key = 12;` → (lowercase key, value).
fn top_level_entry(line: &str) -> Option<(String, String)> {
    let (key, rest) = line.split_once('=')?;
    let key = key.trim();
    if key.is_empty() || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
        return None;
    }
    let rest = rest.trim_start();
    let value = if let Some(quoted) = rest.strip_prefix('"') {
        let end = quoted.find('"')?;
        if !quoted[end + 1..].trim_start().starts_with(';') {
            return None;
        }
        &quoted[..end]
    } else {
        &rest[..rest.find(';')?]
    };
    Some((key.to_lowercase(), value.trim().to_string()))
}

fn win_dirname(p: &str) -> &str {
    p.rfind(['\\', '/']).map_or("", |i| &p[..i])
}

fn is_win_absolute(p: &str) -> bool {
    let b = p.as_bytes();
    (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')) || p.starts_with("\\\\") || p.starts_with('/')
}

/// Turns a DayZServer command line plus its config file into what Direct Connect needs.
pub fn describe_server_process(exe: &str, command_line: &str, read_file: impl Fn(&str) -> Option<String>) -> LocalServerProcess {
    let args = split_command_line(command_line);
    let game_port = arg_value(&args, "port").and_then(|p| p.parse().ok()).filter(|p| *p > 0).unwrap_or(DEFAULT_GAME_PORT);
    let config_arg = arg_value(&args, "config").unwrap_or("serverDZ.cfg");
    let config_path = if is_win_absolute(config_arg) { config_arg.to_string() } else { format!("{}\\{}", win_dirname(exe), config_arg) };
    let cfg_text = read_file(&config_path);
    let cfg = cfg_text.as_deref().map(parse_server_cfg).unwrap_or_default();
    let split = |v: Option<&str>| v.map(|v| v.split(';').map(str::trim).filter(|m| !m.is_empty()).map(String::from).collect()).unwrap_or_default();
    LocalServerProcess {
        game_port,
        query_port: cfg.get("steamqueryport").and_then(|p| p.parse().ok()).filter(|p| *p > 0).unwrap_or(DEFAULT_QUERY_PORT),
        config_path: cfg_text.map(|_| config_path),
        name: cfg.get("hostname").filter(|h| !h.is_empty()).cloned(),
        password_protected: cfg.get("password").is_some_and(|p| !p.is_empty()),
        mods: split(arg_value(&args, "mod")),
        server_mods: split(arg_value(&args, "servermod")),
    }
}

/// DayZ dedicated servers running on this PC (Windows).
#[cfg(windows)]
pub async fn find_local_server_processes() -> Vec<LocalServerProcess> {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let script = "Get-CimInstance Win32_Process -Filter \"Name like 'DayZServer%'\" | Select-Object ProcessId,ExecutablePath,CommandLine | ConvertTo-Json -Compress";
    let mut cmd = tokio::process::Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]).creation_flags(CREATE_NO_WINDOW).kill_on_drop(true);
    let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(8), cmd.output()).await else { return Vec::new() };
    parse_process_json(&String::from_utf8_lossy(&out.stdout))
        .into_iter()
        .map(|(exe, line)| describe_server_process(&exe, &line, |f| std::fs::read_to_string(f).ok()))
        .collect()
}

#[cfg(not(windows))]
pub async fn find_local_server_processes() -> Vec<LocalServerProcess> {
    Vec::new()
}

/// (ExecutablePath, CommandLine) of PowerShell's JSON (one object, or an array of them).
fn parse_process_json(stdout: &str) -> Vec<(String, String)> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(stdout.trim()) else { return Vec::new() };
    let rows = match value {
        serde_json::Value::Array(rows) => rows,
        other => vec![other],
    };
    rows.iter()
        .filter(|r| r.get("ProcessId").is_some_and(|p| p.is_u64()))
        .filter_map(|r| Some((r.get("ExecutablePath")?.as_str()?.to_string(), r.get("CommandLine")?.as_str()?.to_string())))
        .filter(|(e, c)| !e.is_empty() && !c.is_empty())
        .collect()
}

#[derive(Debug, Clone, PartialEq)]
pub struct LocalNetwork {
    pub address: Ipv4Addr,
    pub netmask: Ipv4Addr,
    pub broadcast: Ipv4Addr,
}

impl LocalNetwork {
    pub fn contains(&self, ip: Ipv4Addr) -> bool {
        let mask = u32::from(self.netmask);
        u32::from(ip) & mask == u32::from(self.address) & mask
    }
}

/// Private IPv4 networks among (address, netmask) pairs; loopback and tiny or huge masks are skipped.
pub fn private_networks(addresses: &[(Ipv4Addr, Ipv4Addr)]) -> Vec<LocalNetwork> {
    addresses
        .iter()
        .filter(|(ip, _)| !ip.is_loopback() && ip.is_private())
        .filter(|(_, mask)| (16..=30).contains(&u32::from(*mask).count_ones()))
        .map(|(ip, mask)| {
            let m = u32::from(*mask);
            LocalNetwork { address: *ip, netmask: *mask, broadcast: Ipv4Addr::from((u32::from(*ip) & m) | !m) }
        })
        .collect()
}

fn own_networks() -> Vec<LocalNetwork> {
    let pairs: Vec<(Ipv4Addr, Ipv4Addr)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.addr {
            if_addrs::IfAddr::V4(v4) => Some((v4.ip, v4.netmask)),
            _ => None,
        })
        .collect();
    private_networks(&pairs)
}

pub struct LanServer {
    pub host: String,
    pub query_port: u16,
    pub info: ServerInfo,
}

/// Asks every query port on 127.0.0.1 and on the broadcast address of each private network,
/// then collects DayZ servers that answer within `timeout`. Answers from elsewhere are ignored.
pub async fn scan_lan(include_lan: bool, ports: &[u16], timeout: Duration) -> Vec<LanServer> {
    let networks = if include_lan { own_networks() } else { Vec::new() };
    let Ok(socket) = tokio::net::UdpSocket::bind("0.0.0.0:0").await else { return Vec::new() };
    let _ = socket.set_broadcast(true);
    let request = a2s::build_request(0x54, None);
    let targets: Vec<Ipv4Addr> = std::iter::once(Ipv4Addr::LOCALHOST).chain(networks.iter().map(|n| n.broadcast)).collect();
    for target in &targets {
        for port in ports {
            let _ = socket.send_to(&request, SocketAddr::from((*target, *port))).await;
        }
    }
    let accept = |ip: Ipv4Addr| ip.is_loopback() || networks.iter().any(|n| n.contains(ip));
    let mut found: BTreeMap<String, LanServer> = BTreeMap::new();
    let deadline = tokio::time::Instant::now() + timeout;
    let mut buf = vec![0u8; 4096];
    while let Ok(Ok((n, from))) = tokio::time::timeout_at(deadline, socket.recv_from(&mut buf)).await {
        let SocketAddr::V4(from) = from else { continue };
        let msg = &buf[..n];
        if !accept(*from.ip()) || n < 5 || msg[..4] != [0xff; 4] {
            continue;
        }
        match msg[4] {
            0x41 if n >= 9 => {
                let _ = socket.send_to(&a2s::build_request(0x54, Some(&msg[5..9])), SocketAddr::V4(from)).await;
            }
            0x49 => {
                let Ok(info) = a2s::parse_info(msg) else { continue };
                if info.app_id != DAYZ_APP_ID && !info.game.eq_ignore_ascii_case("dayz") {
                    continue;
                }
                // This PC answers on 127.0.0.1 and on its own LAN address: count it once, as 127.0.0.1.
                let host = if networks.iter().any(|n| n.address == *from.ip()) { "127.0.0.1".to_string() } else { from.ip().to_string() };
                found.insert(format!("{host}:{}", from.port()), LanServer { host, query_port: from.port(), info });
            }
            _ => {}
        }
    }
    found.into_values().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_command_line_and_config() {
        let exe = "C:\\DayZServer\\DayZServer_x64.exe";
        let cfg = "hostname = \"My Test Server\"; // name\npassword = \"secret\";\nsteamQueryPort = 27020;\nclass Missions { class DayZ { template=\"dayzOffline.chernarusplus\"; }; };\n";
        let p = describe_server_process(exe, &format!("\"{exe}\" -config=serverDZ.cfg -port=2402 \"-mod=@CF;@Expansion\" -serverMod=@Admin"), |f| {
            (f == "C:\\DayZServer\\serverDZ.cfg").then(|| cfg.to_string())
        });
        assert_eq!(p.game_port, 2402);
        assert_eq!(p.query_port, 27020);
        assert_eq!(p.name.as_deref(), Some("My Test Server"));
        assert!(p.password_protected);
        assert_eq!(p.mods, vec!["@CF", "@Expansion"]);
        assert_eq!(p.server_mods, vec!["@Admin"]);

        let bare = describe_server_process(exe, exe, |_| None);
        assert_eq!((bare.game_port, bare.query_port, bare.name, bare.config_path), (2302, 27016, None, None));
    }

    #[test]
    fn parses_top_level_config_only() {
        let cfg = parse_server_cfg("a = 1;\nclass X {\n b = 2;\n};\nc=\"x\";\n/* d = 4; */ e = 5; // f = 6;");
        assert_eq!(cfg.into_iter().collect::<Vec<_>>(), vec![("a".into(), "1".into()), ("c".into(), "x".into()), ("e".into(), "5".into())]);
        assert_eq!(split_command_line("\"C:\\a b\\x.exe\" -port=1 \"-mod=@a;@b c\""), vec!["C:\\a b\\x.exe", "-port=1", "-mod=@a;@b c"]);
    }

    #[test]
    fn reads_powershell_json() {
        let one = r#"{"ProcessId":4,"ExecutablePath":"C:\\S\\DayZServer_x64.exe","CommandLine":"x -port=1"}"#;
        assert_eq!(parse_process_json(one).len(), 1);
        let many = format!("[{one},{{\"ProcessId\":5,\"ExecutablePath\":null,\"CommandLine\":null}}]");
        assert_eq!(parse_process_json(&many).len(), 1);
        assert!(parse_process_json("").is_empty());
    }

    #[test]
    fn only_private_networks_count_as_lan() {
        let ip = |s: &str| s.parse::<Ipv4Addr>().unwrap();
        let nets = private_networks(&[(ip("192.168.1.20"), ip("255.255.255.0")), (ip("85.1.2.3"), ip("255.255.255.0")), (ip("10.0.0.2"), ip("255.0.0.0"))]);
        assert_eq!(nets, vec![LocalNetwork { address: ip("192.168.1.20"), netmask: ip("255.255.255.0"), broadcast: ip("192.168.1.255") }]);
        assert!(nets[0].contains(ip("192.168.1.99")));
        assert!(!nets[0].contains(ip("192.168.2.99")));
    }

    #[tokio::test]
    async fn finds_a_dayz_server_on_this_pc() {
        let server = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = server.local_addr().unwrap().port();
        tokio::spawn(async move {
            let mut buf = [0u8; 1500];
            loop {
                let (n, from) = server.recv_from(&mut buf).await.unwrap();
                // Like a real server: first a challenge, then the answer once it is echoed.
                let reply: Vec<u8> = if n == 25 {
                    vec![0xff, 0xff, 0xff, 0xff, 0x41, 1, 2, 3, 4]
                } else {
                    let mut p = vec![0xff, 0xff, 0xff, 0xff, 0x49, 17];
                    for s in ["Local Test", "chernarusplus", "dayz", "DayZ"] {
                        p.extend_from_slice(s.as_bytes());
                        p.push(0);
                    }
                    p.extend_from_slice(&221100u32.to_le_bytes()[..2]);
                    p.extend_from_slice(&[0, 10, 0, b'd', b'w', 0, 1]);
                    p.extend_from_slice(b"1.26\0");
                    p.push(0x80);
                    p.extend_from_slice(&2402u16.to_le_bytes());
                    p
                };
                server.send_to(&reply, from).await.unwrap();
            }
        });
        let found = scan_lan(false, &[port], Duration::from_millis(500)).await;
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].host.as_str(), found[0].query_port, found[0].info.game_port), ("127.0.0.1", port, Some(2402)));
    }
}
