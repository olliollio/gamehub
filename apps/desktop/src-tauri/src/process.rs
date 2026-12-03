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

/// True when a process with this image name (e.g. steam.exe) is running. Windows only.
pub async fn is_process_running(image_name: &str) -> bool {
    let wanted = image_name.to_lowercase();
    tasklist().await.is_some_and(|names| names.contains(&wanted))
}

/// Runs a Windows tool without a console window; true when it exits with code 0.
#[cfg(windows)]
async fn run_quiet(program: &str, args: &[&str], timeout: std::time::Duration) -> bool {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = tokio::process::Command::new(program);
    cmd.args(args).creation_flags(CREATE_NO_WINDOW).kill_on_drop(true).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    matches!(tokio::time::timeout(timeout, cmd.status()).await, Ok(Ok(status)) if status.success())
}

/// True when GameHub has administrator rights (`net session` only works elevated).
pub async fn is_elevated() -> bool {
    #[cfg(windows)]
    return run_quiet("net", &["session"], std::time::Duration::from_secs(5)).await;
    #[cfg(not(windows))]
    false
}

/// Ends a running DayZ client (both the BattlEye starter and the game).
pub async fn close_dayz() {
    #[cfg(windows)]
    {
        let mut args = vec!["/F"];
        for name in DAYZ_PROCESS_NAMES {
            args.extend(["/IM", name]);
        }
        run_quiet("taskkill", &args, std::time::Duration::from_secs(10)).await;
    }
}

/// Waits until no DayZ process is left, up to `timeout`. True when DayZ is gone.
pub async fn wait_for_dayz_exit(timeout: std::time::Duration) -> bool {
    let deadline = tokio::time::Instant::now() + timeout;
    while tokio::time::Instant::now() < deadline {
        if !is_dayz_running().await {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    !is_dayz_running().await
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
