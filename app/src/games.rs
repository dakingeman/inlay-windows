//! "Is a game in front?" judged by where the program runs from (Ludock's rule, launch.rs `is_game_window`), never by
//! "full screen": anything inside Steam's library folders, an Epic, GOG or Xbox app install folder is a game, and so is
//! every program on Windows' own list of games (26 Dec 2026: emulators, Riot and games in the user's own folders).
//! Read-only: files and registry are only read.
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::{CloseHandle, HWND};
use windows_sys::Win32::System::Registry::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

fn norm(p: &str) -> String {
    let mut s = p.replace('/', "\\").to_lowercase();
    if !s.ends_with('\\') {
        s.push('\\');
    }
    s
}

fn reg_string(root: HKEY, key: &str, value: &str) -> Option<String> {
    let mut buf = [0u16; 1024];
    let mut len = (buf.len() * 2) as u32;
    let r = unsafe {
        RegGetValueW(root, wide(key).as_ptr(), wide(value).as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut len)
    };
    (r == 0).then(|| String::from_utf16_lossy(&buf[..(len as usize / 2).saturating_sub(1)]))
}

/// Every folder whose programs count as games.
pub fn folders() -> Vec<String> {
    let mut out = Vec::new();
    // Steam: each library's steamapps\common
    if let Some(steam) = reg_string(HKEY_CURRENT_USER, "Software\\Valve\\Steam", "SteamPath") {
        let vdf = std::fs::read_to_string(PathBuf::from(&steam).join("steamapps/libraryfolders.vdf")).unwrap_or_default();
        for line in vdf.lines() {
            let parts: Vec<&str> = line.split('"').collect();
            if parts.len() >= 4 && parts[1] == "path" {
                out.push(norm(&format!("{}\\steamapps\\common", parts[3].replace("\\\\", "\\"))));
            }
        }
    }
    // Epic: each manifest's InstallLocation
    if let Ok(dir) = std::fs::read_dir("C:\\ProgramData\\Epic\\EpicGamesLauncher\\Data\\Manifests") {
        for e in dir.flatten() {
            let text = std::fs::read_to_string(e.path()).unwrap_or_default();
            if let Some(rest) = text.split("\"InstallLocation\": \"").nth(1) {
                if let Some(loc) = rest.split('"').next() {
                    out.push(norm(&loc.replace("\\\\", "\\")));
                }
            }
        }
    }
    // GOG: each game's "path" in the registry
    unsafe {
        let mut key: HKEY = std::ptr::null_mut();
        let base = "SOFTWARE\\WOW6432Node\\GOG.com\\Games";
        if RegOpenKeyExW(HKEY_LOCAL_MACHINE, wide(base).as_ptr(), 0, KEY_READ, &mut key) == 0 {
            for i in 0.. {
                let mut name = [0u16; 256];
                let mut len = name.len() as u32;
                let r = RegEnumKeyExW(key, i, name.as_mut_ptr(), &mut len, std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
                if r != 0 {
                    break;
                }
                let sub = format!("{base}\\{}", String::from_utf16_lossy(&name[..len as usize]));
                if let Some(p) = reg_string(HKEY_LOCAL_MACHINE, &sub, "path") {
                    out.push(norm(&p));
                }
            }
            RegCloseKey(key);
        }
    }
    // Never a whole drive or a top folder (Ludock's rule): at least a drive and two folders.
    out.retain(|d| d.matches('\\').count() >= 3);
    out.sort();
    out.dedup();
    out
}

/// The full path of the program a window belongs to, lower case.
pub fn exe_of(hwnd: HWND) -> Option<String> {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    let exe = exe_of_pid(pid)?;
    // A Store app's window belongs to Windows' frame; the app itself (a game, say) is the window inside it.
    if file_name(&exe) == "applicationframehost.exe" {
        let mut inside = (pid, 0u32);
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::EnumChildWindows(hwnd, Some(other_owner), &mut inside as *mut _ as isize) };
        if inside.1 != 0 {
            return exe_of_pid(inside.1).or(Some(exe));
        }
    }
    Some(exe)
}

/// Finds the first child window owned by another program than the frame's (`(frame, found)`).
unsafe extern "system" fn other_owner(h: HWND, to: isize) -> i32 {
    let to = &mut *(to as *mut (u32, u32));
    let mut pid = 0;
    GetWindowThreadProcessId(h, &mut pid);
    if pid != 0 && pid != to.0 {
        to.1 = pid;
        return 0;
    }
    1
}

/// The full path of a program by its process id, lower case.
pub fn exe_of_pid(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return None;
        }
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, buf.as_mut_ptr(), &mut len) != 0;
        CloseHandle(h);
        ok.then(|| String::from_utf16_lossy(&buf[..len as usize]).to_lowercase())
    }
}

/// The programs Windows itself has seen as games (Game Bar's list, kept up to date by Windows): full paths, lower case.
fn known() -> Vec<String> {
    const LIST: &str = "System\\GameConfigStore\\Children";
    let mut out = vec![];
    unsafe {
        let mut key: HKEY = std::ptr::null_mut();
        if RegOpenKeyExW(HKEY_CURRENT_USER, wide(LIST).as_ptr(), 0, KEY_READ, &mut key) != 0 {
            return out;
        }
        for i in 0.. {
            let mut name = [0u16; 256];
            let mut len = name.len() as u32;
            if RegEnumKeyExW(key, i, name.as_mut_ptr(), &mut len, std::ptr::null(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) != 0 {
                break;
            }
            let sub = format!("{LIST}\\{}", String::from_utf16_lossy(&name[..len as usize]));
            if let Some(p) = reg_string(HKEY_CURRENT_USER, &sub, "MatchedExeFullPath").filter(|p| !p.is_empty()) {
                out.push(p.replace('/', "\\").to_lowercase());
            }
        }
        RegCloseKey(key);
    }
    out
}

/// `exe` is a full path in lower case, as `exe_of` gives it.
fn is_game(exe: &str, folders: &[String], known: &[String]) -> bool {
    folders.iter().any(|d| exe.starts_with(d.as_str())) || known.iter().any(|k| k == exe)
        // The Xbox app's folder, at the top of any drive.
        || exe.get(1..).is_some_and(|p| p.starts_with(":\\xboxgames\\"))
}

fn file_name(exe: &str) -> &str {
    exe.rsplit('\\').next().unwrap_or("")
}

// ---- The user's own say (tray › "Stay quiet in …"): beats every list. For a game nobody knows, or a program that isn't
// a game but lives in Steam's folder. Kept in %APPDATA%\Inlay\games.ini, one `quiet = path` or `works = path` a line.

static CHOSEN: Mutex<Option<BTreeMap<String, bool>>> = Mutex::new(None);

fn chosen_file() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var("APPDATA").ok()?).join("Inlay").join("games.ini"))
}

fn read_chosen(text: &str) -> BTreeMap<String, bool> {
    text.lines().filter_map(|l| l.split_once('=')).filter_map(|(k, v)| {
        let quiet = match k.trim() { "quiet" => true, "works" => false, _ => return None };
        Some((v.trim().to_lowercase(), quiet)).filter(|(p, _)| !p.is_empty())
    }).collect()
}

/// The user's choice for a program, if they made one.
fn chosen(exe: &str) -> Option<bool> {
    CHOSEN.lock().unwrap().get_or_insert_with(|| read_chosen(&chosen_file().and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default())).get(exe).copied()
}

/// The user's say for one program; None hands it back to the lists.
pub fn choose(exe: &str, quiet: Option<bool>) {
    chosen(exe); // read the file first
    {
        let mut c = CHOSEN.lock().unwrap();
        let c = c.get_or_insert_default();
        put(c, exe, quiet);
        if let Some(f) = chosen_file() {
            _ = std::fs::create_dir_all(f.parent().unwrap());
            _ = std::fs::write(f, chosen_text(c));
        }
    }
    if quiet.is_none() {
        BACK.lock().unwrap().insert(exe.to_string());
    }
    let now = quiet.unwrap_or_else(|| quiet_in(exe));
    if let Some(a) = LAST.lock().unwrap().as_mut().filter(|a| a.exe == exe) {
        a.quiet = quiet.unwrap_or(now || a.aside);
    }
    RECHECK.store(true, std::sync::atomic::Ordering::Relaxed);
}

fn put(c: &mut BTreeMap<String, bool>, exe: &str, quiet: Option<bool>) {
    match quiet {
        Some(q) => _ = c.insert(exe.to_string(), q),
        None => _ = c.remove(exe),
    }
}

fn chosen_text(c: &BTreeMap<String, bool>) -> String {
    c.iter().map(|(p, q)| format!("{} = {p}\n", if *q { "quiet" } else { "works" })).collect()
}

/// Programs handed back to the lists since Inlay started: they keep their row in Settings, so it doesn't vanish under
/// the hand that set it to Auto.
static BACK: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

/// Settings › Games, "Your programs": the one used last first, then every one with a rule of its own.
pub fn programs() -> serde_json::Value {
    chosen(""); // read the file first
    let last = last_app();
    let mut rest = BACK.lock().unwrap().clone();
    rest.extend(CHOSEN.lock().unwrap().get_or_insert_default().keys().cloned());
    if let Some(a) = &last {
        rest.remove(&a.exe);
    }
    let first = last.iter().map(|a| a.exe.clone());
    first.chain(rest).map(|exe| {
        let (rule, last) = (chosen(&exe), last.as_ref().filter(|a| a.exe == exe));
        serde_json::json!({
            "name": title(&exe), "last": last.is_some(),
            "rule": match rule { None => "auto", Some(true) => "quiet", Some(false) => "works" },
            "quiet": rule.unwrap_or_else(|| quiet_in(&exe) || last.is_some_and(|a| a.aside)),
            "exe": exe,
        })
    }).collect()
}

/// A program's own name for itself (what Task Manager shows), else its file name. Read once each: never on the input loop.
fn title(exe: &str) -> String {
    static NAMES: Mutex<BTreeMap<String, String>> = Mutex::new(BTreeMap::new());
    NAMES.lock().unwrap().entry(exe.to_string()).or_insert_with(|| description(exe).unwrap_or_else(|| {
        let mut c = file_name(exe).trim_end_matches(".exe").chars();
        c.next().into_iter().flat_map(char::to_uppercase).chain(c).collect()
    })).clone()
}

fn description(exe: &str) -> Option<String> {
    use windows_sys::Win32::Storage::FileSystem::*;
    unsafe {
        let path = wide(exe);
        let n = GetFileVersionInfoSizeW(path.as_ptr(), std::ptr::null_mut());
        // u32s, so the block is aligned for the numbers read out of it.
        let mut buf = vec![0u32; (n as usize).div_ceil(4)];
        if n == 0 || GetFileVersionInfoW(path.as_ptr(), 0, n, buf.as_mut_ptr().cast()) == 0 {
            return None;
        }
        let read = |what: &str| {
            let (mut p, mut len) = (std::ptr::null_mut(), 0u32);
            (VerQueryValueW(buf.as_ptr().cast(), wide(what).as_ptr(), &mut p, &mut len) != 0 && len > 0 && !p.is_null()).then_some((p as *const u16, len as usize))
        };
        let (lang, _) = read("\\VarFileInfo\\Translation").filter(|(_, len)| *len >= 4)?;
        let (p, len) = read(&format!("\\StringFileInfo\\{:04x}{:04x}\\FileDescription", *lang, *lang.add(1)))?;
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
        Some(s.trim_end_matches('\0').trim().to_string()).filter(|s| !s.is_empty())
    }
}

static RECHECK: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The program last in front (never Windows' own shell or Inlay), for the tray menu.
#[derive(Clone)]
pub struct App {
    pub exe: String,
    pub name: String,
    pub quiet: bool,
    /// It reads the controller itself (`reads_pad_itself`): quiet too, whatever the lists say.
    aside: bool,
}
static LAST: Mutex<Option<App>> = Mutex::new(None);
pub fn last_app() -> Option<App> {
    LAST.lock().unwrap().clone()
}

/// Windows' own programs, which are only ever passed through.
fn shell(exe: &str) -> bool {
    exe.contains("\\windows\\") || exe.contains("\\systemapps\\") || file_name(exe) == "inlay.exe"
}

/// Programs made for the controller, which read it themselves: while one is in front Inlay sends nothing, or each
/// press would arrive twice (7 Dec 2026: Ludock heard every D-pad press twice and its hints flickered between
/// controller and keyboard, because it also takes the arrows, Enter and Esc).
pub fn reads_pad_itself(hwnd: HWND) -> Option<&'static str> {
    let exe = exe_of(hwnd)?;
    let name = exe.rsplit('\\').next().unwrap_or("");
    // ponytail: Ludock is "launcher.exe", so its own running marker must be there too; the local door can name its windows later.
    if matches!(name, "ludock.exe" | "launcher.exe") && crate::leave::ludock_running() {
        return Some("Ludock");
    }
    // Inlay's own windows: never. Asking one for its title waits for the main thread, and while that built Settings the
    // pointer stood still for a quarter of a second (first run on a clean start, 26 Dec 2026).
    if name == "inlay.exe" {
        return None;
    }
    if name == "playnite.fullscreenapp.exe" {
        return Some("Playnite");
    }
    let mut title = [0u16; 64];
    let n = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetWindowTextW(hwnd, title.as_mut_ptr(), title.len() as i32) };
    (String::from_utf16_lossy(&title[..n.max(0) as usize]) == "Steam Big Picture Mode").then_some("Steam Big Picture")
}

type Lists = (Vec<String>, Vec<String>);
/// The lists in use, shared with the gate in synth.rs.
static LISTS: Mutex<Lists> = Mutex::new((Vec::new(), Vec::new()));
/// Programs seen drawing full screen by themselves (Windows' own word for it), for as long as Inlay runs: games on no list.
static FULL: Mutex<Vec<String>> = Mutex::new(Vec::new());
/// What the gate found out about each window; emptied whenever the window in front or a list changes.
static SEEN: Mutex<Vec<(isize, bool)>> = Mutex::new(Vec::new());

/// Inlay stays quiet in this program: the user's say, else the lists.
fn quiet_in(exe: &str) -> bool {
    chosen(exe).unwrap_or_else(|| {
        let l = LISTS.lock().unwrap();
        is_game(exe, &l.0, &l.1) || FULL.lock().unwrap().iter().any(|f| f == exe)
    })
}

/// Ludock put its game in front: a game here too while Inlay runs, whatever the lists say (not over the user's own say).
pub fn ludock_says_game(h: HWND) {
    let Some(exe) = exe_of(h).filter(|e| !shell(e) && !quiet_in(e) && reads_pad_itself(h).is_none()) else { return };
    crate::log::note("a game from Ludock that no list knows: quiet there");
    FULL.lock().unwrap().push(exe);
    SEEN.lock().unwrap().clear();
    RECHECK.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Programs that fill the screen without being a game: the on/off hold switches Inlay off there, as anywhere else.
const FILMS: [&str; 18] = ["chrome.exe", "msedge.exe", "firefox.exe", "zen.exe", "brave.exe", "opera.exe", "vivaldi.exe", "arc.exe", "librewolf.exe", "floorp.exe", "vlc.exe", "mpv.exe", "mpc-hc64.exe", "mpc-be64.exe", "potplayermini64.exe", "kodi.exe", "plex.exe", "stremio.exe"];

/// Covers its whole screen without being an ordinary maximised window (that one fills a screen with no taskbar too).
fn fills_the_screen(h: HWND) -> bool {
    use windows_sys::Win32::Graphics::Gdi::*;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    unsafe {
        let mut r = std::mem::zeroed();
        let mut m: MONITORINFO = std::mem::zeroed();
        m.cbSize = size_of::<MONITORINFO>() as u32;
        if GetWindowRect(h, &mut r) == 0 || GetMonitorInfoW(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST), &mut m) == 0 {
            return false;
        }
        let ordinary = IsZoomed(h) != 0 && GetWindowLongW(h, GWL_STYLE) as u32 & WS_CAPTION == WS_CAPTION;
        !ordinary && r.left <= m.rcMonitor.left && r.top <= m.rcMonitor.top && r.right >= m.rcMonitor.right && r.bottom >= m.rcMonitor.bottom
    }
}

fn may_be_a_game(exe: &str) -> bool {
    !exe.is_empty() && !shell(exe) && !FILMS.contains(&file_name(exe))
}

/// The on/off hold over a program that fills the screen and that no list knows: quiet in it from now on (its name), kept
/// like the choice in Settings › Games. None: the hold means what it always does.
pub fn quiet_here(h: HWND) -> Option<String> {
    let exe = exe_of(h).filter(|e| may_be_a_game(e) && fills_the_screen(h) && !quiet_in(e) && reads_pad_itself(h).is_none())?;
    crate::log::note("the on/off hold over an unknown full-screen program: quiet there from now on");
    choose(&exe, Some(true));
    Some(title(&exe))
}

/// The same hold again: takes back a quiet that was somebody's own choice (its name). None: a game Inlay knows by itself.
pub fn undo_quiet(h: HWND) -> Option<String> {
    let exe = exe_of(h).filter(|e| chosen(e) == Some(true))?;
    crate::log::note("the on/off hold: working there again");
    choose(&exe, None);
    (!quiet_in(&exe)).then(|| title(&exe))
}

/// The hard rule, asked before anything is sent (synth.rs, any thread): this window is a game's, or a program's that reads
/// the controller itself.
pub fn closed(h: HWND) -> bool {
    if h.is_null() {
        return false;
    }
    if let Some(&(_, c)) = SEEN.lock().unwrap().iter().find(|s| s.0 == h as isize) {
        return c;
    }
    let exe = exe_of(h).unwrap_or_default();
    let c = quiet_in(&exe) || (chosen(&exe) != Some(false) && reads_pad_itself(h).is_some());
    let mut s = SEEN.lock().unwrap();
    s.truncate(15);
    s.insert(0, (h as isize, c));
    c
}

/// A program has the whole screen to itself, the old full-screen way only games (and a few video players) use. A borderless
/// window doesn't count: those are found by the lists.
/// Windows can take half a second to answer while a window opens (612 ms measured, 27 Dec 2026): never ask on the input loop.
fn owns_the_screen() -> bool {
    use windows_sys::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN};
    let mut s = 0;
    unsafe { SHQueryUserNotificationState(&mut s) == 0 && s == QUNS_RUNNING_D3D_FULL_SCREEN }
}

/// Asked every tick: is a game in front? Looks the program up only when the window in front changes. The lists of games
/// are read again on a thread of their own when a program Inlay doesn't know comes to the front (Windows adds a new game
/// to its list as it starts), at most every 10 s: reading files never holds up the pointer.
pub struct Guard {
    loaded: Instant,
    /// When a program on no list was last asked about (`owns_the_screen`).
    asked: Instant,
    /// The answer still to come, and the window it was asked about.
    asking: Option<(HWND, std::sync::mpsc::Receiver<bool>)>,
    reading: Option<std::sync::mpsc::Receiver<Lists>>,
    last: (HWND, Option<String>),
    /// Look at the lists again at this time: a game's first start reaches Windows' list a moment after its window.
    again: Option<Instant>,
    /// The controller program in front (`reads_pad_itself`), looked up with `last`.
    aside: Option<&'static str>,
}

impl Guard {
    pub fn new() -> Guard {
        *LISTS.lock().unwrap() = (folders(), known());
        Guard { loaded: Instant::now(), asked: Instant::now(), asking: None, reading: None, last: (std::ptr::null_mut(), None), again: None, aside: None }
    }

    /// A program that reads the controller itself is in front (call after `game`).
    pub fn aside(&self) -> Option<&'static str> {
        self.aside
    }

    /// The game's program name while one is in front.
    pub fn game(&mut self) -> Option<String> {
        let fg = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
        let fresh = self.reading.as_ref().and_then(|r| r.try_recv().ok());
        let mut look = fg != self.last.0 || RECHECK.swap(false, std::sync::atomic::Ordering::Relaxed);
        if look {
            self.again = Some(Instant::now() + Duration::from_secs(5));
        }
        // Looked up once more then too: a Store app's own window can arrive after its frame.
        let due = self.again.is_some_and(|t| Instant::now() >= t);
        if due {
            self.again = None;
            look = true;
        }
        if let Some(l) = fresh {
            self.reading = None;
            let mut now = LISTS.lock().unwrap();
            look |= *now != l;
            *now = l;
        }
        if self.last.1.is_none() && self.asking.is_none() && self.asked.elapsed() > Duration::from_millis(500) {
            self.asked = Instant::now();
            let (tx, rx) = std::sync::mpsc::channel();
            self.asking = Some((fg, rx));
            std::thread::spawn(move || tx.send(owns_the_screen()));
        }
        if let Some((of, answer)) = self.asking.as_ref().map(|(h, r)| (*h, r.try_recv())).filter(|(_, a)| *a != Err(std::sync::mpsc::TryRecvError::Empty)) {
            self.asking = None;
            // Another window came to the front meanwhile: the answer may be about either, so ask again.
            if answer == Ok(true) && of == fg {
                if let Some(exe) = exe_of(fg).filter(|e| !shell(e) && !quiet_in(e)) {
                    crate::log::note("a program has the whole screen to itself: quiet there");
                    FULL.lock().unwrap().push(exe);
                    look = true;
                }
            }
        }
        if look {
            SEEN.lock().unwrap().clear();
            let exe = exe_of(fg).unwrap_or_default();
            let quiet = quiet_in(&exe);
            self.last = (fg, quiet.then(|| file_name(&exe).to_string()));
            self.aside = if chosen(&exe) == Some(false) { None } else { reads_pad_itself(fg) };
            if !exe.is_empty() && !shell(&exe) {
                *LAST.lock().unwrap() = Some(App { name: file_name(&exe).trim_end_matches(".exe").to_string(), quiet: quiet || self.aside.is_some(), aside: self.aside.is_some(), exe });
            }
        }
        // Not while a game is in front: nothing to find out, and the game keeps the PC to itself.
        if (look || due) && self.last.1.is_none() && self.reading.is_none() && (due || self.loaded.elapsed() > Duration::from_secs(10)) {
            self.loaded = Instant::now();
            let (tx, rx) = std::sync::mpsc::channel();
            self.reading = Some(rx);
            std::thread::spawn(move || tx.send((folders(), known())));
        }
        self.last.1.clone()
    }
}

/// Tests: a program is a game (or isn't) without touching the user's file.
#[cfg(test)]
pub fn pretend(exe: &str, quiet: bool) {
    CHOSEN.lock().unwrap().get_or_insert_default().insert(exe.into(), quiet);
    SEEN.lock().unwrap().clear();
}

#[cfg(test)]
mod tests {
    #[test]
    fn never_a_whole_drive() {
        assert!(super::folders().iter().all(|d| d.matches('\\').count() >= 3));
    }

    #[test]
    fn the_hold_never_marks_films_or_windows_itself() {
        for e in ["c:\\windows\\explorer.exe", "c:\\x\\inlay.exe", "c:\\p\\zen.exe", "c:\\p\\vlc.exe", ""] {
            assert!(!super::may_be_a_game(e), "{e}");
        }
        assert!(super::may_be_a_game("d:\\games\\odd\\odd.exe"));
        // The desktop covers a whole screen; an ordinary window (none) doesn't count.
        assert!(!super::fills_the_screen(std::ptr::null_mut()));
    }

    #[test]
    fn games_outside_the_shops_count() {
        let (folders, known) = (vec!["d:\\steam\\steamapps\\common\\".to_string()], vec!["c:\\emu\\dolphin.exe".to_string()]);
        let game = |exe| super::is_game(exe, &folders, &known);
        assert!(game("d:\\steam\\steamapps\\common\\fez\\fez.exe") && game("c:\\emu\\dolphin.exe") && game("e:\\xboxgames\\halo\\content\\halo.exe"));
        assert!(!game("c:\\emu\\readme.exe") && !game("c:\\windows\\explorer.exe") && !game("c:\\users\\me\\xboxgames\\x.exe") && !game(""));
        // The user's own list, as saved.
        let c = super::read_chosen("quiet = C:\\Games\\Odd.exe\nworks = d:\\steam\\steamapps\\common\\tool\\tool.exe\nrubbish\nquiet =\n");
        assert_eq!(c.len(), 2);
        assert_eq!((c.get("c:\\games\\odd.exe"), c.get("d:\\steam\\steamapps\\common\\tool\\tool.exe")), (Some(&true), Some(&false)));
        // Quiet, then handed back: its line goes, the other one stays.
        let mut c = c;
        super::put(&mut c, "c:\\games\\odd.exe", None);
        assert_eq!(super::chosen_text(&c), "works = d:\\steam\\steamapps\\common\\tool\\tool.exe\n");
        super::put(&mut c, "c:\\games\\odd.exe", Some(true));
        assert_eq!(super::read_chosen(&super::chosen_text(&c)), c);
        assert_eq!(super::title("c:\\nowhere\\odd.exe"), "Odd");
        assert_eq!(super::title("c:\\windows\\explorer.exe"), "Windows Explorer");
        // Windows' list never holds a program Inlay must work in.
        assert!(super::known().iter().all(|k| k.contains(":\\") && !k.ends_with("\\explorer.exe")));
    }
}
