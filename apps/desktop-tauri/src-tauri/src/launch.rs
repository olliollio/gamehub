//! Starting DayZ: load order of framework mods, the command line, and the process start.
//! Port of dayz-core's launch.ts and load-order.ts.

use std::path::{Path, PathBuf};

/// Community Framework: nearly every modded server needs it, and it must load first.
pub const CF_ID: &str = "1559212036";
/// Dabs Framework: required by DayZ Expansion.
pub const DABS_ID: &str = "2545327648";

/// Mods that must load before everything else to avoid script-compile crashes (order matters).
const MOD_LOAD_PRIORITY: [&str; 10] = [
    CF_ID,
    DABS_ID,
    "2116157322", // DayZ Expansion Licensed
    "2291785437", // DayZ Expansion Core
    "2572331007", // DayZ Expansion Bundle
    "2291785308", // DayZ Expansion Animations
    "2793893086", // DayZ Expansion Animations (alternate id)
    "1564026768", // Community Online Tools (old id)
    "1646187754", // Community Online Tools
    "3171576913", // MuchFramework
];

const EXPANSION_MOD_IDS: [&str; 8] = ["2116157322", "2291785437", "2572331007", "2291785308", "2793893086", "2576460232", "2792984177", "2792984722"];

#[derive(Debug, PartialEq)]
pub struct LoadOrder {
    pub ordered: Vec<String>,
    /// Frameworks added because dependent mods need them but the server list left them out.
    pub injected: Vec<String>,
}

/// Puts framework mods first and adds frameworks servers commonly leave out of their list.
/// A framework is only added when it is installed; Dabs only next to an Expansion mod, because
/// some non-Expansion servers reject clients that load it.
pub fn resolve_load_order(mod_ids: &[String], is_installed: impl Fn(&str) -> bool) -> LoadOrder {
    let mut ids: Vec<String> = Vec::new();
    for id in mod_ids.iter().map(|i| i.trim()).filter(|i| !i.is_empty()) {
        if !ids.iter().any(|x| x == id) {
            ids.push(id.to_string());
        }
    }
    let mut injected = Vec::new();
    if !ids.is_empty() && !ids.iter().any(|i| i == CF_ID) && is_installed(CF_ID) {
        injected.push(CF_ID.to_string());
    }
    let needs_dabs = ids.iter().any(|i| EXPANSION_MOD_IDS.contains(&i.as_str()));
    if needs_dabs && !ids.iter().any(|i| i == DABS_ID) && is_installed(DABS_ID) {
        injected.push(DABS_ID.to_string());
    }
    let all: Vec<String> = ids.into_iter().chain(injected.iter().cloned()).collect();
    let priority: Vec<String> = MOD_LOAD_PRIORITY.iter().filter(|p| all.iter().any(|a| a == *p)).map(|p| p.to_string()).collect();
    let rest = all.into_iter().filter(|a| !priority.contains(a));
    LoadOrder { ordered: priority.iter().cloned().chain(rest).collect(), injected }
}

/// IPv4 address or host name, nothing that could smuggle in another argument.
pub fn is_valid_host(host: &str) -> bool {
    if host.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return host.parse::<std::net::Ipv4Addr>().is_ok() && host.split('.').all(|p| p == "0" || !p.starts_with('0'));
    }
    !host.is_empty()
        && host.len() <= 253
        && host.split('.').all(|label| {
            !label.is_empty() && label.len() <= 63 && !label.starts_with('-') && !label.ends_with('-') && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

/// Arguments GameHub controls itself; user-supplied duplicates are dropped.
const RESERVED_ARGS: [&str; 5] = ["-connect", "-port", "-mod", "-password", "-name"];

/// Splits the "additional launch parameters" setting: whitespace separates, double quotes group.
pub fn parse_extra_args(input: &str) -> Vec<String> {
    split_command_line(input)
        .into_iter()
        .filter(|t| !t.is_empty())
        .filter(|t| {
            let lower = t.to_lowercase();
            !RESERVED_ARGS.iter().any(|r| lower == *r || lower.starts_with(&format!("{r}=")))
        })
        .collect()
}

/// Splits like a simple shell: whitespace separates, `"…"` groups (quotes removed).
pub fn split_command_line(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut has_token = false;
    for c in input.chars() {
        match c {
            '"' => {
                in_quotes = !in_quotes;
                has_token = true;
            }
            c if c.is_whitespace() && !in_quotes => {
                if has_token {
                    out.push(std::mem::take(&mut current));
                    has_token = false;
                }
            }
            c => {
                current.push(c);
                has_token = true;
            }
        }
    }
    if has_token {
        out.push(current);
    }
    out
}

#[derive(Default)]
pub struct LaunchArgs<'a> {
    pub host: &'a str,
    pub port: u16,
    pub mod_dirs: Vec<String>,
    pub password: Option<&'a str>,
    pub profile_name: Option<&'a str>,
    pub extra_args: &'a str,
    /// `-window`: start in a window instead of fullscreen.
    pub windowed: bool,
    /// `-world=empty`: skip the map behind the main menu, so DayZ starts faster.
    pub empty_world: bool,
}

pub fn build_launch_args(input: &LaunchArgs) -> Result<Vec<String>, String> {
    if !is_valid_host(input.host) {
        return Err(format!("Invalid server address: {}", input.host));
    }
    if input.port == 0 {
        return Err(format!("Invalid server port: {}", input.port));
    }
    let mut args = vec![format!("-connect={}", input.host), format!("-port={}", input.port)];
    if !input.mod_dirs.is_empty() {
        args.push(format!("-mod={}", input.mod_dirs.join(";")));
    }
    if let Some(pw) = input.password.filter(|p| !p.is_empty()) {
        args.push(format!("-password={pw}"));
    }
    if let Some(name) = input.profile_name.filter(|n| !n.is_empty()) {
        args.push(format!("-name={name}"));
    }
    // -nosplash skips the intro, -nolauncher stops DayZ from re-opening Bohemia's launcher.
    args.push("-nosplash".into());
    args.push("-nolauncher".into());
    if input.windowed {
        args.push("-window".into());
    }
    if input.empty_world {
        args.push("-world=empty".into());
    }
    for extra in parse_extra_args(input.extra_args) {
        if !args.iter().any(|a| a.eq_ignore_ascii_case(&extra)) {
            args.push(extra);
        }
    }
    Ok(args)
}

/// True for `\\server\share` and `//server/share` paths, which GameHub refuses to execute from.
pub fn is_network_path(p: &str) -> bool {
    p.starts_with("\\\\") || p.starts_with("//")
}

fn is_absolute(p: &str) -> bool {
    // Windows paths count as absolute on every OS, so tests behave the same on Linux.
    let b = p.as_bytes();
    (b.len() >= 3 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/')) || Path::new(p).is_absolute()
}

/// DayZ_BE.exe starts BattlEye and then the game, which public servers require;
/// DayZ_x64.exe is the fallback for BattlEye-less setups.
pub fn resolve_dayz_executable(dayz_dir: &str) -> Option<PathBuf> {
    if dayz_dir.is_empty() || is_network_path(dayz_dir) || !is_absolute(dayz_dir) {
        return None;
    }
    ["DayZ_BE.exe", "DayZ_x64.exe"].iter().map(|exe| Path::new(dayz_dir).join(exe)).find(|p| p.is_file())
}

/// Folder of an installed Workshop mod in one of the Steam libraries.
pub fn find_mod_dir(libraries: &[PathBuf], workshop_id: &str) -> Option<PathBuf> {
    libraries.iter().map(|lib| crate::workshop_local::content_dir(lib).join(workshop_id)).find(|d| d.is_dir())
}

pub struct LaunchOptions<'a> {
    pub dayz_dir: &'a str,
    pub libraries: &'a [PathBuf],
    pub host: &'a str,
    pub port: u16,
    pub mod_ids: &'a [String],
    pub password: Option<&'a str>,
    pub profile_name: Option<&'a str>,
    pub extra_args: &'a str,
    pub windowed: bool,
    pub empty_world: bool,
}

#[derive(Debug)]
pub struct LaunchPlan {
    pub executable: PathBuf,
    pub args: Vec<String>,
    pub launched_mods: Vec<String>,
    pub injected_mods: Vec<String>,
}

#[derive(Debug)]
pub struct LaunchError {
    pub error: String,
    pub unresolved_mods: Vec<String>,
}

impl LaunchError {
    fn new(error: String) -> Self {
        LaunchError { error, unresolved_mods: Vec::new() }
    }
}

/// Everything up to the process start: executable, mod folders in load order, arguments.
pub fn plan_launch(o: &LaunchOptions) -> Result<LaunchPlan, LaunchError> {
    let executable = resolve_dayz_executable(o.dayz_dir)
        .ok_or_else(|| LaunchError::new(format!("DayZ was not found in \"{}\". Check the DayZ folder in the settings.", o.dayz_dir)))?;
    let order = resolve_load_order(o.mod_ids, |id| find_mod_dir(o.libraries, id).is_some());
    let mut mod_dirs = Vec::new();
    let mut launched_mods = Vec::new();
    let mut unresolved = Vec::new();
    for id in &order.ordered {
        match find_mod_dir(o.libraries, id) {
            Some(dir) => {
                mod_dirs.push(dir.to_string_lossy().to_string());
                launched_mods.push(id.clone());
            }
            None => unresolved.push(id.clone()),
        }
    }
    if !unresolved.is_empty() {
        // Joining with missing mods always ends in a kick; the UI must download them first.
        return Err(LaunchError { error: format!("{} required mod(s) are not installed.", unresolved.len()), unresolved_mods: unresolved });
    }
    let args = build_launch_args(&LaunchArgs {
        host: o.host,
        port: o.port,
        mod_dirs,
        password: o.password,
        profile_name: o.profile_name,
        extra_args: o.extra_args,
        windowed: o.windowed,
        empty_world: o.empty_world,
    })
    .map_err(LaunchError::new)?;
    Ok(LaunchPlan { executable, args, launched_mods, injected_mods: order.injected })
}

/// Starts DayZ on its own: it keeps running when GameHub closes.
pub fn spawn(plan: &LaunchPlan, dayz_dir: &str) -> Result<(), String> {
    let mut cmd = std::process::Command::new(&plan.executable);
    cmd.args(&plan.args).current_dir(dayz_dir).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    // Dropping the Child handle neither waits for nor kills the game.
    cmd.spawn().map(drop).map_err(|e| format!("Could not start DayZ: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn validates_hosts_and_ports() {
        assert!(is_valid_host("192.168.0.1"));
        assert!(is_valid_host("dayz.example.com"));
        assert!(!is_valid_host("1.2.3.4 -mod=C:\\evil"));
        assert!(!is_valid_host("256.1.1.1"));
        assert!(build_launch_args(&LaunchArgs { host: "1.2.3.4", port: 0, ..Default::default() }).is_err());
    }

    #[test]
    fn extra_args_drop_reserved() {
        assert_eq!(
            parse_extra_args("-world=empty \"-profiles=C:\\My Profiles\" -connect=6.6.6.6 -mod=x -cpuCount=4"),
            s(&["-world=empty", "-profiles=C:\\My Profiles", "-cpuCount=4"])
        );
        assert!(parse_extra_args("   ").is_empty());
    }

    #[test]
    fn builds_connect_mod_and_default_flags() {
        let args = build_launch_args(&LaunchArgs { host: "1.2.3.4", port: 2302, mod_dirs: s(&["A", "B"]), password: Some("pw"), extra_args: "-world=empty", ..Default::default() }).unwrap();
        assert_eq!(args, s(&["-connect=1.2.3.4", "-port=2302", "-mod=A;B", "-password=pw", "-nosplash", "-nolauncher", "-world=empty"]));
        let args = build_launch_args(&LaunchArgs { host: "1.2.3.4", port: 2302, windowed: true, empty_world: true, extra_args: "-window -cpuCount=4", ..Default::default() }).unwrap();
        assert_eq!(args.iter().filter(|a| *a == "-window").count(), 1);
        assert!(args.contains(&"-world=empty".to_string()) && args.contains(&"-cpuCount=4".to_string()));
    }

    #[test]
    fn load_order_puts_frameworks_first() {
        let r = resolve_load_order(&s(&["111", "2291785437", "222"]), |id| id == CF_ID || id == DABS_ID);
        assert_eq!(r.injected, s(&[CF_ID, DABS_ID]));
        assert_eq!(r.ordered, s(&[CF_ID, DABS_ID, "2291785437", "111", "222"]));
        assert_eq!(resolve_load_order(&s(&["111"]), |_| true).injected, s(&[CF_ID]));
        assert!(resolve_load_order(&[], |_| true).ordered.is_empty());
    }

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("gh-launch-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn prefers_battleye_and_refuses_network_paths() {
        let dir = temp("exe");
        fs::write(dir.join("DayZ_x64.exe"), "").unwrap();
        let d = dir.to_string_lossy();
        assert_eq!(resolve_dayz_executable(&d), Some(dir.join("DayZ_x64.exe")));
        fs::write(dir.join("DayZ_BE.exe"), "").unwrap();
        assert_eq!(resolve_dayz_executable(&d), Some(dir.join("DayZ_BE.exe")));
        assert!(is_network_path("\\\\evil\\share"));
        assert_eq!(resolve_dayz_executable("\\\\evil\\share"), None);
        assert_eq!(resolve_dayz_executable("relative\\DayZ"), None);
    }

    #[test]
    fn plans_with_mod_folders_or_refuses_missing_mods() {
        let root = temp("plan");
        let dayz = root.join("steamapps/common/DayZ");
        fs::create_dir_all(&dayz).unwrap();
        fs::write(dayz.join("DayZ_BE.exe"), "").unwrap();
        for id in [CF_ID, "111"] {
            fs::create_dir_all(root.join("steamapps/workshop/content/221100").join(id)).unwrap();
        }
        let libs = vec![root.clone()];
        let dayz_dir = dayz.to_string_lossy().to_string();
        let ids = s(&["111"]);
        let opts = LaunchOptions { dayz_dir: &dayz_dir, libraries: &libs, host: "1.2.3.4", port: 2302, mod_ids: &ids, password: None, profile_name: None, extra_args: "", windowed: false, empty_world: false };
        let plan = plan_launch(&opts).unwrap();
        assert_eq!(plan.executable, dayz.join("DayZ_BE.exe"));
        let mod_arg = plan.args.iter().find(|a| a.starts_with("-mod=")).unwrap();
        assert!(mod_arg.split(';').next().unwrap().contains(CF_ID));
        assert_eq!(plan.launched_mods, s(&[CF_ID, "111"]));

        let ids = s(&["111", "999"]);
        let err = plan_launch(&LaunchOptions { mod_ids: &ids, ..opts }).unwrap_err();
        assert_eq!(err.unresolved_mods, s(&["999"]));
    }
}
