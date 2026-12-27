//! The only file that calls `SendInput` (Ludock's synth.rs pattern). Nothing is sent to a window run as
//! administrator: Windows drops it silently, so we say so instead.
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

// ---- The hard rule (Emre, 26 Dec 2026: "not in a game"): nothing Inlay makes up reaches a game, full screen or in a window,
// in front or behind. Everything goes through `send`, `button` and `scroll` here, on whatever thread, and each asks again at
// that moment: the input loop's own pause can be one pass behind, and typing runs on a thread of its own.

thread_local! {
    static PASS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// The few things meant for over a game: the window switcher, and a game shortcut into the window it was opened over.
pub fn over_game<T>(f: impl FnOnce() -> T) -> T {
    let was = PASS.replace(true);
    let r = f();
    PASS.set(was);
    r
}
/// This thread may send over a game now (to hand on to a thread it starts).
pub fn passing() -> bool {
    PASS.get()
}

/// The window is off limits. Ludock's two exceptions (door.rs): a store window it gave the pointer, and the keyboard over
/// its own text field.
fn off_limits(h: HWND) -> bool {
    !PASS.get() && !crate::door::turn_is(h as isize) && !(crate::door::keys_for_ludock() && crate::games::reads_pad_itself(h) == Some("Ludock")) && crate::games::closed(h)
}

/// The window the wheel or a click would reach: the one under the pointer, in front or not.
fn under_pointer() -> HWND {
    unsafe {
        let mut p = std::mem::zeroed();
        GetCursorPos(&mut p);
        GetAncestor(WindowFromPoint(p), GA_ROOT)
    }
}

/// Mouse buttons whose press was held back over a game: their let-go is too.
static HELD_BACK: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

fn key(vk: u16, scan: u16, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
    }
}

/// Gap between letters. Windows 11 Notepad garbled bursts (accents, then "3333…") at 0–3 ms; 8 ms and up were
/// clean, 15 ms held 12/12 (3 Dec 2026).
pub const LETTER_GAP_MS: u64 = 15;

/// Text as Unicode key events: any letter, whatever the keyboard layout. One letter per send, LETTER_GAP_MS apart.
pub fn unicode(text: &str) -> usize {
    let mut sent = 0;
    for (i, c) in text.chars().enumerate() {
        if i > 0 {
            std::thread::sleep(std::time::Duration::from_millis(LETTER_GAP_MS));
        }
        let mut b = [0u16; 2];
        let mut v = Vec::new();
        for &u in c.encode_utf16(&mut b).iter() {
            v.push(key(0, u, KEYEVENTF_UNICODE));
        }
        for &u in c.encode_utf16(&mut b).iter() {
            v.push(key(0, u, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
        }
        sent += send(&v);
    }
    sent
}

/// Plain letters, digits and space as real key presses (scan codes), for games that read the keyboard directly.
pub fn keycodes(text: &str) -> usize {
    let mut v = Vec::new();
    for c in text.chars() {
        let vk = match c {
            'a'..='z' => c.to_ascii_uppercase() as u16,
            '0'..='9' | ' ' => c as u16,
            _ => continue,
        };
        let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16;
        v.push(key(vk, scan, KEYEVENTF_SCANCODE));
        v.push(key(vk, scan, KEYEVENTF_SCANCODE | KEYEVENTF_KEYUP));
    }
    send(&v)
}

fn mouse(dx: i32, dy: i32, data: i32, flags: u32) -> INPUT {
    INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 { mi: MOUSEINPUT { dx, dy, mouseData: data as u32, dwFlags: flags, time: 0, dwExtraInfo: 0 } },
    }
}

/// Puts the pointer on physical pixel (x, y) of the whole desktop. Absolute, so Windows' "enhance pointer precision"
/// can't bend the stick's speed curve.
pub fn pointer_to(x: i32, y: i32) -> usize {
    let (vx, vy, vw, vh) = unsafe {
        (
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        )
    };
    // 0..65535 across the desktop; the +half rounds to the pixel centre so Windows maps back to the same pixel
    let nx = (((x - vx) as i64 * 65536 + 32768) / vw as i64) as i32;
    let ny = (((y - vy) as i64 * 65536 + 32768) / vh as i64) as i32;
    send(&[mouse(nx, ny, 0, MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK)])
}

#[derive(Clone, Copy)]
pub enum Button {
    Left,
    Right,
    Middle,
    /// The mouse's side buttons (X1, X2).
    Back,
    Forward,
}

pub fn button(b: Button, down: bool) -> usize {
    let (f, data) = match (b, down) {
        (Button::Left, true) => (MOUSEEVENTF_LEFTDOWN, 0),
        (Button::Left, false) => (MOUSEEVENTF_LEFTUP, 0),
        (Button::Right, true) => (MOUSEEVENTF_RIGHTDOWN, 0),
        (Button::Right, false) => (MOUSEEVENTF_RIGHTUP, 0),
        (Button::Middle, true) => (MOUSEEVENTF_MIDDLEDOWN, 0),
        (Button::Middle, false) => (MOUSEEVENTF_MIDDLEUP, 0),
        (Button::Back, d) => (if d { MOUSEEVENTF_XDOWN } else { MOUSEEVENTF_XUP }, 1), // XBUTTON1
        (Button::Forward, d) => (if d { MOUSEEVENTF_XDOWN } else { MOUSEEVENTF_XUP }, 2), // XBUTTON2
    };
    use std::sync::atomic::Ordering::Relaxed;
    let bit = 1u8 << b as u8;
    // A let-go is always sent, whatever is in front, so a button can never stay stuck.
    if !down {
        if HELD_BACK.fetch_and(!bit, Relaxed) & bit != 0 {
            return 0;
        }
        return let_go(mouse(0, 0, data, f));
    }
    // A game's window behind the one in front: a click brings it to the front, as you'd expect, but never lands in it.
    let under = under_pointer();
    if off_limits(under) {
        HELD_BACK.fetch_or(bit, Relaxed);
        if matches!(b, Button::Left) && under != unsafe { GetForegroundWindow() } {
            // As Alt + Tab would: Windows refuses the polite way to a program that isn't in front itself.
            unsafe { SwitchToThisWindow(under, 1) };
        }
        return 0;
    }
    send(&[mouse(0, 0, data, f)])
}

/// Scroll by wheel units (120 = one notch); smaller amounts give smooth scrolling where programs support it.
pub fn scroll(vertical: i32, horizontal: i32) -> usize {
    let mut v = Vec::new();
    if vertical != 0 {
        v.push(mouse(0, 0, vertical, MOUSEEVENTF_WHEEL));
    }
    if horizontal != 0 {
        v.push(mouse(0, 0, horizontal, MOUSEEVENTF_HWHEEL));
    }
    // Windows scrolls the window under the pointer, in front or not.
    if v.is_empty() || off_limits(under_pointer()) { 0 } else { send(&v) }
}

/// One tap of a virtual key (e.g. VK_ESCAPE).
pub fn tap(vk: u16) -> usize {
    combo(&[vk])
}

/// Keys pressed in order and let go in reverse, in one send (e.g. Win + Tab). Arrows and the keys around them are
/// "extended" keys, marked as such so programs never read them as the number pad.
pub fn combo(vks: &[u16]) -> usize {
    let mut v: Vec<INPUT> = vks.iter().map(|&vk| vkey(vk, false)).collect();
    v.extend(vks.iter().rev().map(|&vk| vkey(vk, true)));
    send(&v)
}

fn vkey(vk: u16, up: bool) -> INPUT {
    let (scan, ext) = scan_code(vk);
    key(vk, scan, if ext { KEYEVENTF_EXTENDEDKEY } else { 0 } | if up { KEYEVENTF_KEYUP } else { 0 })
}

/// A key's scan code and whether it is an "extended" (E0) key, as Windows' own keyboard sends it. Without the flag a
/// program reading scan codes sees another key: Volume up (E0 30) read as B, Home (E0 47) as the number pad's 7
/// (W31 #1, 6 Dec 2026). The list covers layouts where Windows doesn't report the E0.
pub fn scan_code(vk: u16) -> (u16, bool) {
    let sc = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC_EX) };
    let listed = matches!(vk, VK_LEFT | VK_RIGHT | VK_UP | VK_DOWN | VK_HOME | VK_END | VK_PRIOR | VK_NEXT | VK_INSERT | VK_DELETE | VK_LWIN | VK_RWIN | VK_APPS)
        || (VK_BROWSER_BACK..=VK_LAUNCH_APP2).contains(&vk);
    ((sc & 0xFF) as u16, sc >> 8 == 0xE0 || listed)
}

/// Holds a key down (Alt while RT switches windows) or lets it go. Letting go is always sent, whatever is in front,
/// so a key can never stay stuck.
pub fn hold(vk: u16, down: bool) -> usize {
    if down { send(&[vkey(vk, false)]) } else { let_go(vkey(vk, true)) }
}

/// Let-gos Windows didn't take: the lock screen, an administrator question or an administrator window was in front.
static OWED: std::sync::Mutex<Vec<INPUT>> = std::sync::Mutex::new(Vec::new());

fn let_go(i: INPUT) -> usize {
    let n = unsafe { SendInput(1, &i, size_of::<INPUT>() as i32) as usize };
    if n == 0 || elevated(unsafe { GetForegroundWindow() }) {
        OWED.lock().unwrap().push(i);
    }
    n
}

/// Each pass of the input loop, before anything new is pressed: let-gos still owed are sent as soon as Windows takes them.
pub fn settle() {
    let mut owed = OWED.lock().unwrap();
    if !owed.is_empty() && !elevated(unsafe { GetForegroundWindow() }) {
        owed.retain(|i| unsafe { SendInput(1, i, size_of::<INPUT>() as i32) } == 0);
    }
}

/// Returns how many events Windows accepted (0 = refused or blocked).
fn send(inputs: &[INPUT]) -> usize {
    let front = unsafe { GetForegroundWindow() };
    if off_limits(front) || elevated(front) {
        return 0;
    }
    unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), size_of::<INPUT>() as i32) as usize }
}

/// Whether the window's program runs as administrator while we don't. Can't look = counts as elevated.
pub fn elevated(hwnd: HWND) -> bool {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    pid != 0 && elevated_pid(pid).unwrap_or(true) && !elevated_pid(std::process::id()).unwrap_or(false)
}

fn elevated_pid(pid: u32) -> Option<bool> {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows_sys::Win32::System::Threading::{OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if p.is_null() {
            return None;
        }
        let mut t: HANDLE = std::ptr::null_mut();
        let opened = OpenProcessToken(p, TOKEN_QUERY, &mut t) != 0;
        CloseHandle(p);
        if !opened {
            return None;
        }
        let mut e = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut len = 0;
        let ok = GetTokenInformation(t, TokenElevation, &mut e as *mut _ as _, size_of::<TOKEN_ELEVATION>() as u32, &mut len) != 0;
        CloseHandle(t);
        ok.then_some(e.TokenIsElevated != 0)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn we_are_not_elevated() {
        assert_eq!(super::elevated_pid(std::process::id()), Some(false));
    }

    #[test]
    fn media_and_moving_keys_are_extended() {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
        for vk in [VK_VOLUME_UP, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PREV_TRACK, VK_HOME, VK_END, VK_DELETE, VK_LEFT, VK_LWIN] {
            assert!(super::scan_code(vk).1, "vk {vk:#x} sent without the extended flag");
        }
        assert!(!super::scan_code(b'A' as u16).1);
        assert!(!super::scan_code(VK_RETURN).1);
    }

    /// The window in front and the one under the pointer pretend to be games: no key, letter, click, wheel or move is sent.
    #[test]
    fn nothing_reaches_a_game() {
        use super::*;
        crate::true_pixels();
        let front = unsafe { GetForegroundWindow() };
        let (Some(a), Some(b)) = (crate::games::exe_of(front), crate::games::exe_of(under_pointer())) else { return }; // no desktop (a locked PC)
        crate::games::pretend(&a, true);
        crate::games::pretend(&b, true);
        assert_eq!(tap(VK_F24) + combo(&[VK_SHIFT, VK_F24]) + hold(VK_F24, true) + unicode("ab"), 0, "keys and text");
        assert_eq!(scroll(120, 0), 0, "wheel");
        assert_eq!(button(Button::Forward, true) + button(Button::Forward, false), 0, "a click held back holds back its let-go");
        assert_eq!(std::thread::spawn(|| tap(VK_F24)).join().unwrap(), 0, "a thread of its own");
        assert!(over_game(|| off_limits(front) == false), "the window switcher may");
        assert!(off_limits(front), "and only while it's asked");
        crate::games::pretend(&a, false);
        crate::games::pretend(&b, false);
        assert!(!off_limits(front), "an ordinary program");
    }

    /// The same with a real window standing in for a game, which writes down whatever reaches it, and the window switcher
    /// opened with that "game" behind. Takes the front for about four seconds: `cargo test -- --ignored live_game_behind`.
    #[test]
    #[ignore = "takes the front for a few seconds"]
    fn live_game_behind() {
        use super::*;
        crate::true_pixels();
        let wait = |ms| std::thread::sleep(std::time::Duration::from_millis(ms));
        let log = std::env::temp_dir().join("inlay-game-test.txt");
        _ = std::fs::write(&log, "");
        let script = format!(
            "Add-Type -A System.Windows.Forms;$f=New-Object Windows.Forms.Form;$f.Text='Inlay test game';$f.StartPosition='Manual';$f.Location='200,200';$f.Size='400,300';$f.KeyPreview=$true;\
             $w={{param($t)[IO.File]::AppendAllText('{0}',$t+' ')}};$f.add_KeyDown({{&$w('key:'+$_.KeyCode)}});$f.add_KeyPress({{&$w 'letter'}});$f.add_MouseDown({{&$w 'click'}});$f.add_MouseUp({{&$w 'up'}});$f.add_MouseWheel({{&$w 'wheel'}});\
             $t=New-Object Windows.Forms.Timer;$t.Interval=15000;$t.add_Tick({{$f.Close()}});$t.Start();[void]$f.ShowDialog()",
            log.display()
        );
        let before = unsafe { GetForegroundWindow() };
        let mut child = std::process::Command::new("pwsh").args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &script]).spawn().unwrap();
        let title: Vec<u16> = "Inlay test game\0".encode_utf16().collect();
        let mut game: HWND = std::ptr::null_mut();
        for _ in 0..80 {
            wait(100);
            game = unsafe { FindWindowW(std::ptr::null(), title.as_ptr()) };
            if !game.is_null() { break }
        }
        wait(500);
        let got = || std::fs::read_to_string(&log).unwrap_or_default();
        let front = || unsafe { GetForegroundWindow() };
        let mut p = unsafe { std::mem::zeroed() };
        unsafe { GetCursorPos(&mut p) };
        let exe = crate::games::exe_of(game).unwrap();
        crate::games::pretend(&exe, true);
        // Behind another window: on top so the pointer can reach it, but not in front.
        unsafe {
            SwitchToThisWindow(before, 1);
            wait(300);
            SetWindowPos(game, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        let mut said = vec![];
        let mut check = |what: &str, ok: bool| said.push(format!("{} {what}", if ok { "ok  " } else { "FAIL" }));
        check("the other window is in front to begin with", front() == before);
        // The window switcher stays up while Alt is held, and Esc leaves you where you were.
        hold(VK_MENU, true);
        tap(VK_TAB);
        wait(700);
        let up = front();
        check("the switcher is up, the game didn't come forward", up != game && up != before);
        wait(500);
        check("and it stays up", front() == up);
        tap(VK_ESCAPE);
        hold(VK_MENU, false);
        wait(400);
        check("Esc: back where you were", front() == before);
        pointer_to(400, 380);
        wait(100);
        scroll(120, 0);
        wait(150);
        check("wheel over a game behind", got().is_empty());
        button(Button::Left, true);
        button(Button::Left, false);
        wait(500);
        check("a click there brings it to the front", front() == game);
        check("but doesn't land in it", got().is_empty());
        tap(VK_F24);
        unicode("a");
        button(Button::Left, true);
        button(Button::Left, false);
        scroll(120, 0);
        wait(200);
        check("nothing reaches it in front", got().is_empty());
        over_game(|| tap(VK_F24));
        wait(200);
        check("a game shortcut does (so the log works)", got().contains("key:F24"));
        eprintln!("{}\nreached the game: [{}]", said.join("\n"), got());
        _ = child.kill();
        unsafe { SwitchToThisWindow(before, 1) };
        pointer_to(p.x, p.y);
        crate::games::pretend(&exe, false);
        assert!(said.iter().all(|s| s.starts_with("ok")));
    }

    #[test]
    fn only_synth_sends_input() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            if p.file_name().is_some_and(|n| n != "synth.rs") {
                let code = std::fs::read_to_string(&p).unwrap();
                assert!(!code.contains("SendInput("), "{} calls SendInput", p.display());
            }
        }
    }
}
