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

/// True when this exe shows a visible main window (its loading screen or menu), not only a process.
/// DayZ's process starts within seconds of a join; its window often takes one to two minutes.
pub async fn is_window_open(image_name: &str) -> bool {
    let wanted = image_name.to_lowercase();
    #[cfg(windows)]
    return tokio::task::spawn_blocking(move || win::window_open(&wanted)).await.unwrap_or(false);
    #[cfg(not(windows))]
    {
        let _ = wanted;
        false
    }
}

#[cfg(windows)]
mod win {
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindow, GetWindowRect, GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GW_OWNER};

    /// File name of a process's exe, lower-cased; None when Windows will not tell.
    pub(super) fn image_name(pid: u32) -> Option<String> {
        // SAFETY: plain Win32 calls; the handle is closed before returning, the buffer outlives the call.
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                return None;
            }
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len);
            CloseHandle(handle);
            if ok == 0 {
                return None;
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            path.rsplit(['\\', '/']).next().map(str::to_lowercase)
        }
    }

    /// A top-level, visible, titled window of a reasonable size (a minimised one counts too).
    fn is_main_window(hwnd: HWND) -> bool {
        // SAFETY: read-only queries on a window handle EnumWindows just gave us.
        unsafe {
            if IsWindowVisible(hwnd) == 0 || !GetWindow(hwnd, GW_OWNER).is_null() || GetWindowTextLengthW(hwnd) == 0 {
                return false;
            }
            if IsIconic(hwnd) != 0 {
                return true;
            }
            let mut r: RECT = std::mem::zeroed();
            GetWindowRect(hwnd, &mut r) != 0 && r.right - r.left >= 320 && r.bottom - r.top >= 240
        }
    }

    /// What `visit` looks for (lower-cased exe name), and whether it found it.
    struct Search<'a> {
        wanted: &'a str,
        found: bool,
    }

    unsafe extern "system" fn visit(hwnd: HWND, search: LPARAM) -> BOOL {
        if !is_main_window(hwnd) {
            return 1;
        }
        let mut pid = 0u32;
        // SAFETY: hwnd comes from EnumWindows; `search` points at the Search in window_open.
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
            let search = &mut *(search as *mut Search);
            if pid != 0 && image_name(pid).as_deref() == Some(search.wanted) {
                search.found = true;
                return 0; // stop enumerating
            }
        }
        1
    }

    pub fn window_open(wanted: &str) -> bool {
        let mut search = Search { wanted, found: false };
        // SAFETY: `search` lives until EnumWindows returns, which is when `visit` stops being called.
        unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
        search.found
    }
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

/// Ends a game that is starting (Cancel on the launch screen).
pub async fn close_process(image_name: &str) {
    #[cfg(windows)]
    run_quiet("taskkill", &["/F", "/IM", image_name], std::time::Duration::from_secs(10)).await;
    #[cfg(not(windows))]
    let _ = image_name;
}

/// Waits until no process with this image name is left, up to `timeout`. True when it is gone.
pub async fn wait_for_exit(image_name: &str, timeout: std::time::Duration) -> bool {
    let deadline = tokio::time::Instant::now() + timeout;
    while tokio::time::Instant::now() < deadline {
        if !is_process_running(image_name).await {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    !is_process_running(image_name).await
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

    #[cfg(windows)]
    #[test]
    fn reads_own_image_name() {
        let name = super::win::image_name(std::process::id()).expect("own process");
        assert!(name.ends_with(".exe") && name == name.to_lowercase(), "{name}");
    }
}
