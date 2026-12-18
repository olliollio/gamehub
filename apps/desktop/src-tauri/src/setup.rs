//! Why Steam or DayZ cannot be used: a reason code plus the next step for the player, and a text
//! report they can paste into a support chat. Port of dayz-core's diagnostics.ts (texts unchanged).

use serde::Serialize;

pub struct SetupFacts {
    pub app_version: String,
    pub steam_path: Option<String>,
    pub steam_dir_valid: bool,
    pub steam_process_running: bool,
    /// Steamworks could be started (Workshop downloads work).
    pub steamworks_ready: bool,
    pub steamworks_error: Option<String>,
    pub steamworks_disabled: bool,
    /// GameHub runs with administrator rights.
    pub elevated: bool,
    pub dayz_path: Option<String>,
    pub dayz_exe_found: bool,
    /// Steam lists DayZ as installed (appmanifest_221100.acf).
    pub dayz_installed_in_steam: bool,
    pub dayz_build: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SetupProblem {
    pub code: &'static str,
    pub severity: &'static str,
    pub title: &'static str,
    pub fix: &'static str,
}

const fn problem(code: &'static str, title: &'static str, fix: &'static str) -> SetupProblem {
    SetupProblem { code, severity: "error", title, fix }
}

pub fn diagnose(f: &SetupFacts) -> Vec<SetupProblem> {
    let mut problems = Vec::new();
    if f.steam_path.is_none() || !f.steam_dir_valid {
        problems.push(problem(
            "steam-not-found",
            "Steam was not found on this PC.",
            "Install Steam, or pick its folder under Settings → General. If Steam is on another drive, start it once and press \"Detect automatically\".",
        ));
    } else if f.steamworks_disabled {
        problems.push(SetupProblem {
            severity: "warning",
            ..problem(
                "steam-disabled",
                "Steam integration is switched off for this start (GAMEHUB_DISABLE_STEAMWORKS=1).",
                "Start GameHub without this setting to download mods through Steam.",
            )
        });
    } else if !f.steam_process_running {
        problems.push(problem(
            "steam-not-running",
            "Steam is installed but not running.",
            "Start Steam and sign in, then press \"Check again\". Mods cannot be downloaded without it.",
        ));
    } else if !f.steamworks_ready {
        problems.push(if f.elevated {
            problem(
                "elevated",
                "GameHub runs as administrator, so Windows does not let it talk to Steam.",
                "Close GameHub and start it normally (not \"Run as administrator\").",
            )
        } else {
            problem(
                "steam-api-failed",
                "Steam is running, but GameHub could not connect to it.",
                "Wait until Steam has finished starting and you are signed in, then press \"Check again\". If it keeps failing, an antivirus may have blocked GameHub's Steam component (steamworks).",
            )
        });
    }

    if f.dayz_path.is_none() {
        problems.push(problem(
            "dayz-path-missing",
            "The DayZ folder is not set.",
            "Pick the DayZ folder under Settings → DayZ, or press \"Detect automatically\".",
        ));
    } else if !f.dayz_exe_found {
        problems.push(if f.dayz_installed_in_steam {
            problem(
                "dayz-not-found",
                "DayZ_BE.exe is not in the selected DayZ folder.",
                "Pick the folder that contains DayZ_BE.exe (usually …\\steamapps\\common\\DayZ), or verify the game files in Steam.",
            )
        } else {
            problem("dayz-not-installed", "Steam does not have DayZ installed.", "Install DayZ from your Steam library, then press \"Check again\".")
        });
    }
    problems
}

/// Plain-text report for a support chat. User name and home folder are replaced, because paths
/// show up in error messages too.
pub fn report(f: &SetupFacts, problems: &[SetupProblem], home: &str, user: Option<&str>) -> String {
    let codes: Vec<&str> = problems.iter().map(|p| p.code).collect();
    let dash = |v: &Option<String>| v.clone().unwrap_or_else(|| "-".into());
    let lines = [
        format!("GameHub {} on {} ({})", f.app_version, platform(), os_release()),
        format!("Problems: {}", if codes.is_empty() { "none".to_string() } else { codes.join(", ") }),
        format!("Steam path: {} (valid: {})", dash(&f.steam_path), f.steam_dir_valid),
        format!("Steam running: {}", f.steam_process_running),
        format!("Steamworks ready: {}{}", f.steamworks_ready, if f.steamworks_disabled { " (disabled)" } else { "" }),
        format!("Steamworks error: {}", dash(&f.steamworks_error)),
        format!("Administrator: {}", f.elevated),
        format!("DayZ path: {} (exe found: {}, installed in Steam: {})", dash(&f.dayz_path), f.dayz_exe_found, f.dayz_installed_in_steam),
        format!("DayZ build: {}", dash(&f.dayz_build)),
    ];
    redact(&lines.join("\n"), home, user)
}

/// Same names as Node's process.platform, so reports look like the Electron app's.
fn platform() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        other => other,
    }
}

fn os_release() -> String {
    #[cfg(windows)]
    {
        // The registry holds the build number Node's os.release() also shows (10.0.<build>).
        use winreg::enums::HKEY_LOCAL_MACHINE;
        let key = winreg::RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion");
        if let Ok(build) = key.and_then(|k| k.get_value::<String, _>("CurrentBuildNumber")) {
            return format!("10.0.{build}");
        }
    }
    "-".into()
}

pub fn redact(text: &str, home: &str, user: Option<&str>) -> String {
    let mut out = text.to_string();
    if !home.is_empty() {
        out = out.replace(home, "%USERPROFILE%").replace(&home.replace('\\', "/"), "%USERPROFILE%");
    }
    if let Some(user) = user.filter(|u| u.chars().count() >= 3) {
        out = replace_ci(&out, user, "<user>");
    }
    out
}

/// Case-insensitive replace (ASCII and Unicode simple case folding via to_lowercase per char).
fn replace_ci(text: &str, needle: &str, with: &str) -> String {
    let needle_lower: Vec<char> = needle.chars().flat_map(char::to_lowercase).collect();
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let mut lowered = Vec::new();
        let mut j = i;
        while j < chars.len() && lowered.len() < needle_lower.len() {
            lowered.extend(chars[j].to_lowercase());
            j += 1;
        }
        if lowered == needle_lower {
            out.push_str(with);
            i = j;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

pub fn home_dir() -> String {
    std::env::var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default()
}

pub fn user_name() -> Option<String> {
    std::env::var(if cfg!(windows) { "USERNAME" } else { "USER" }).ok().filter(|u| !u.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok() -> SetupFacts {
        SetupFacts {
            app_version: "0.1.0".into(),
            steam_path: Some("C:\\Steam".into()),
            steam_dir_valid: true,
            steam_process_running: true,
            steamworks_ready: true,
            steamworks_error: None,
            steamworks_disabled: false,
            elevated: false,
            dayz_path: Some("D:\\Steam\\steamapps\\common\\DayZ".into()),
            dayz_exe_found: true,
            dayz_installed_in_steam: true,
            dayz_build: Some("1".into()),
        }
    }

    fn codes(f: SetupFacts) -> Vec<&'static str> {
        diagnose(&f).iter().map(|p| p.code).collect()
    }

    #[test]
    fn names_the_cause() {
        assert!(diagnose(&ok()).is_empty());
        assert_eq!(codes(SetupFacts { steam_process_running: false, steamworks_ready: false, ..ok() }), ["steam-not-running"]);
        assert_eq!(codes(SetupFacts { steamworks_ready: false, elevated: true, ..ok() }), ["elevated"]);
        assert_eq!(codes(SetupFacts { steamworks_ready: false, ..ok() }), ["steam-api-failed"]);
        assert_eq!(codes(SetupFacts { dayz_exe_found: false, dayz_installed_in_steam: false, ..ok() }), ["dayz-not-installed"]);
        assert_eq!(codes(SetupFacts { steam_path: None, dayz_path: None, ..ok() }), ["steam-not-found", "dayz-path-missing"]);
        assert_eq!(diagnose(&SetupFacts { steamworks_disabled: true, ..ok() })[0].severity, "warning");
    }

    #[test]
    fn redacts_user_and_home() {
        let f = SetupFacts { steamworks_error: Some("failed at C:\\Users\\Olli\\x".into()), dayz_path: Some("C:\\Users\\Olli\\DayZ".into()), ..ok() };
        let r = report(&f, &[], "C:\\Users\\Olli", Some("Olli"));
        assert!(!r.contains("Olli"));
        assert!(r.contains("%USERPROFILE%"));
        assert_eq!(redact("hi olli", "", Some("Olli")), "hi <user>");
    }
}
