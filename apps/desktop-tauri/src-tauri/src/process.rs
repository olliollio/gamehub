//! Is DayZ running? Read from Windows' process list (tasklist), without a console window.

/// Process names of a running DayZ client (BattlEye starts DayZ_x64.exe).
pub const DAYZ_PROCESS_NAMES: [&str; 2] = ["dayz_x64.exe", "dayz_be.exe"];

/// Lower-cased image names from `tasklist /FO CSV /NH`.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_tasklist_csv(out: &str) -> Vec<String> {
    out.lines().filter_map(|l| l.strip_prefix('"')?.split('"').next().map(str::to_lowercase)).collect()
}

#[cfg(windows)]
async fn tasklist() -> Option<Vec<String>> {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = tokio::process::Command::new("tasklist");
    cmd.args(["/FO", "CSV", "/NH"]).creation_flags(CREATE_NO_WINDOW).kill_on_drop(true);
    let out = tokio::time::timeout(std::time::Duration::from_secs(5), cmd.output()).await.ok()?.ok()?;
    Some(parse_tasklist_csv(&String::from_utf8_lossy(&out.stdout)))
}

#[cfg(not(windows))]
async fn tasklist() -> Option<Vec<String>> {
    None
}

pub async fn is_dayz_running() -> bool {
    tasklist().await.is_some_and(|names| names.iter().any(|n| DAYZ_PROCESS_NAMES.contains(&n.as_str())))
}

#[cfg(test)]
mod tests {
    #[test]
    fn parses_tasklist() {
        let out = "\"System Idle Process\",\"0\",\"Services\",\"0\",\"8 K\"\r\n\"DayZ_x64.exe\",\"1234\",\"Console\",\"1\",\"3.000.000 K\"\r\n";
        let names = super::parse_tasklist_csv(out);
        assert!(names.contains(&"dayz_x64.exe".to_string()));
    }
}
