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

/// How often `focus_game` looks which window is in front, and when it stops.
#[cfg(windows)]
const FOCUS_CHECK: std::time::Duration = std::time::Duration::from_millis(500);
/// Games often replace their first window (splash, then full screen), so the game must stay in front this many checks.
#[cfg(windows)]
const FOCUS_STEADY_CHECKS: u32 = 6;
#[cfg(windows)]
const FOCUS_MAX_CHECKS: u32 = 40;

/// What is in front of the player right now, seen from a game that just opened its window.
#[cfg(any(windows, test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum InFront {
    Game,
    /// GameHub, Steam or nothing: the player is waiting for the game.
    Waiting,
    /// Another program: the player does something else, so the game must not push itself in front.
    Other,
}

/// `exe`: lower-cased exe name of the window in front, None when there is no such window.
#[cfg(any(windows, test))]
fn in_front(exe: Option<&str>, is_own: bool, game: &str) -> InFront {
    match exe {
        _ if is_own => InFront::Waiting,
        None | Some("steam.exe" | "steamwebhelper.exe") => InFront::Waiting,
        Some(exe) if exe == game => InFront::Game,
        Some(_) => InFront::Other,
    }
}

/// Brings a freshly started game to the front. Windows does not let a program that starts long after the
/// click do this itself: its window opens behind GameHub and only flashes in the taskbar. GameHub, being
/// in front, may hand over. Returns once the game stayed in front, or after 20 s.
pub async fn focus_game(image_name: &str) {
    #[cfg(windows)]
    {
        let wanted = image_name.to_lowercase();
        let mut steady = 0;
        let mut last = None;
        for _ in 0..FOCUS_MAX_CHECKS {
            let game = wanted.clone();
            // None: no window right now, for example between splash and full screen.
            let now = tokio::task::spawn_blocking(move || win::focus_step(&game)).await.ok().flatten();
            if last != Some(now) {
                log::info!("[Launch] {image_name}: in front is {now:?}");
                last = Some(now);
            }
            steady = if now == Some(InFront::Game) { steady + 1 } else { 0 };
            if steady >= FOCUS_STEADY_CHECKS {
                return;
            }
            tokio::time::sleep(FOCUS_CHECK).await;
        }
    }
    #[cfg(not(windows))]
    let _ = image_name;
}

#[cfg(windows)]
mod win {
    use super::InFront;
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT};
    use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindow, GetWindowRect, GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindowAsync,
        GW_OWNER, SW_RESTORE,
    };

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

    /// What `visit` looks for (lower-cased exe name), and the window it found.
    struct Search<'a> {
        wanted: &'a str,
        found: Option<HWND>,
    }

    unsafe extern "system" fn visit(hwnd: HWND, search: LPARAM) -> BOOL {
        if !is_main_window(hwnd) {
            return 1;
        }
        let mut pid = 0u32;
        // SAFETY: hwnd comes from EnumWindows; `search` points at the Search in find_window.
        unsafe {
            GetWindowThreadProcessId(hwnd, &mut pid);
            let search = &mut *(search as *mut Search);
            if pid != 0 && image_name(pid).as_deref() == Some(search.wanted) {
                search.found = Some(hwnd);
                return 0; // stop enumerating
            }
        }
        1
    }

    fn find_window(wanted: &str) -> Option<HWND> {
        let mut search = Search { wanted, found: None };
        // SAFETY: `search` lives until EnumWindows returns, which is when `visit` stops being called.
        unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
        search.found
    }

    pub fn window_open(wanted: &str) -> bool {
        find_window(wanted).is_some()
    }

    /// Looks what is in front and, while the player waits, brings the game's window there. Returns what
    /// was in front before; None when the game has no window right now.
    pub fn focus_step(game: &str) -> Option<InFront> {
        let window = find_window(game)?;
        // SAFETY: plain Win32 calls; a window handle that went stale meanwhile only makes them fail.
        unsafe {
            let front = GetForegroundWindow();
            let mut pid = 0u32;
            let thread = if front.is_null() { 0 } else { GetWindowThreadProcessId(front, &mut pid) };
            let is_own = pid == std::process::id();
            let exe = if front.is_null() { None } else { Some(image_name(pid).unwrap_or_default()) };
            let state = super::in_front(exe.as_deref(), is_own, game);
            if state == InFront::Waiting {
                // A full-screen game that lost the focus while starting is minimised.
                if IsIconic(window) != 0 {
                    ShowWindowAsync(window, SW_RESTORE);
                }
                if SetForegroundWindow(window) == 0 && !is_own && thread != 0 {
                    // Steam is in front, so Windows refuses GameHub: allowed while sharing Steam's input state.
                    let me = GetCurrentThreadId();
                    if AttachThreadInput(me, thread, 1) != 0 {
                        SetForegroundWindow(window);
                        AttachThreadInput(me, thread, 0);
                    }
                }
            }
            Some(state)
        }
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

    #[test]
    fn brings_the_game_forward_only_while_the_player_waits() {
        use super::{in_front, InFront};
        let game = "dayz_x64.exe";
        assert_eq!(in_front(Some("gamehub.exe"), true, game), InFront::Waiting);
        assert_eq!(in_front(Some("steamwebhelper.exe"), false, game), InFront::Waiting);
        assert_eq!(in_front(None, false, game), InFront::Waiting);
        assert_eq!(in_front(Some(game), false, game), InFront::Game);
        assert_eq!(in_front(Some("chrome.exe"), false, game), InFront::Other);
        assert_eq!(in_front(Some(""), false, game), InFront::Other);
    }

    #[cfg(windows)]
    #[test]
    fn reads_own_image_name() {
        let name = super::win::image_name(std::process::id()).expect("own process");
        assert!(name.ends_with(".exe") && name == name.to_lowercase(), "{name}");
    }
}
