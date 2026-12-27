//! The door to Ludock (vault `9 🗂️ System/App Studio/Contracts/Inlay door.md`, agreed 11 Dec 2026): one local named
//! pipe, Inlay listens, Ludock connects. One JSON message per line. Served on its own thread, never in the input loop
//! (that loop can run 100 ms late, and Ludock waits at most 80 ms while its panel opens). Nothing private crosses it:
//! message names only in the log, never typed text.
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU8, Ordering::Relaxed};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Security::Authorization::{ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1};
use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
use windows_sys::Win32::Storage::FileSystem::*;
use windows_sys::Win32::System::Pipes::*;
use windows_sys::Win32::System::Threading::*;
use windows_sys::Win32::System::IO::{GetOverlappedResult, OVERLAPPED};

pub const VERSION: u64 = 1;
/// Another program in front this long with Ludock's panel still "open": the closing message got lost.
const PANEL_LOST: Duration = Duration::from_secs(5);

/// What Ludock said about itself in its `hello`.
#[derive(Clone, Debug, PartialEq)]
pub struct Peer {
    pub app: String,
    /// Ludock answers the Xbox button / both sticks.
    pub guide: bool,
    pub both: bool,
    /// Ludock's window switcher is built (`can: ["apps"]`).
    pub apps: bool,
}

static PEER: Mutex<Option<Peer>> = Mutex::new(None);
/// A newer door than Inlay's knocked (its `v`), for the Together row.
static NEWER: AtomicBool = AtomicBool::new(false);
static CONNECTED: AtomicBool = AtomicBool::new(false);
/// Ludock's panel is opening or open: Inlay is quiet until `panel closed`.
static PANEL: AtomicBool = AtomicBool::new(false);
/// When the panel opened: the window in front and whether the keyboard was open there.
static BEFORE: Mutex<(isize, bool)> = Mutex::new((0, false));
/// Ludock asked for the keyboard over its own text field: 0 no, 1 asked, 2 open.
static KEYS: AtomicU8 = AtomicU8::new(0);
static KEYS_ASKED: Mutex<Option<Instant>> = Mutex::new(None);
/// A store window's pointer turn (its window), 0 for none.
static TURN: AtomicIsize = AtomicIsize::new(0);
/// A game shortcut from Ludock's panel, for the input loop to send (leave.rs `Waiting`).
static RUN: Mutex<Option<crate::leave::Waiting>> = Mutex::new(None);
static OUT: Mutex<Vec<String>> = Mutex::new(Vec::new());
static SEND: AtomicIsize = AtomicIsize::new(0);

// ---- What the rest of Inlay asks ----

pub fn peer() -> Option<Peer> {
    PEER.lock().unwrap().clone()
}
pub fn panel_open() -> bool {
    PANEL.load(Relaxed)
}
/// Ludock's text field has the keyboard: Inlay runs the keyboard only, though Ludock is in front.
pub fn keys_for_ludock() -> bool {
    KEYS.load(Relaxed) != 0
}
/// The window in front has a pointer turn from Ludock (so it's never taken for a game).
pub fn turn_is(front: isize) -> bool {
    let t = TURN.load(Relaxed);
    t != 0 && t == front
}
pub fn take_run() -> Option<crate::leave::Waiting> {
    RUN.lock().unwrap().take()
}
/// Ludock answers the Xbox button: always while it runs, unless its `hello` said it doesn't.
pub fn ludock_guide() -> bool {
    crate::leave::ludock_running() && peer().is_none_or(|p| p.guide)
}
/// Ludock answers both sticks: a stick click waits to see if the other follows.
pub fn ludock_both() -> bool {
    crate::leave::ludock_running() && peer().is_none_or(|p| p.both)
}
/// For Settings' "Together" row.
pub fn status() -> Option<String> {
    if NEWER.load(Relaxed) {
        return Some("This Inlay needs an update to work with this Ludock".into());
    }
    let p = peer().filter(|_| CONNECTED.load(Relaxed))?;
    Some(format!("Connected · Ludock {}", p.app))
}

/// Each pass: Ludock never said its panel closed, yet another program has had the front for a while. Inlay comes back
/// (in a game it stays quiet anyway).
pub fn panel_tick() {
    static SINCE: Mutex<Option<Instant>> = Mutex::new(None);
    let mut since = SINCE.lock().unwrap();
    let front = crate::leave::front();
    if !panel_open() || front == 0 || crate::games::reads_pad_itself(front as HWND) == Some("Ludock") {
        *since = None;
    } else if since.get_or_insert_with(Instant::now).elapsed() >= PANEL_LOST {
        crate::log::note("door: Ludock's panel never said it closed; back");
        PANEL.store(false, Relaxed);
        *since = None;
    }
}

/// Each pass of the input loop: notices the keyboard Ludock asked for opening and closing.
pub fn keys_tick(open: bool) {
    match KEYS.load(Relaxed) {
        1 if open => KEYS.store(2, Relaxed),
        // Never opened (Inlay off, or no controller): Ludock gets the controller back.
        1 if KEYS_ASKED.lock().unwrap().is_some_and(|t| t.elapsed() > Duration::from_millis(1500)) => keys_closed(),
        2 if !open => keys_closed(),
        _ => {}
    }
}
fn keys_closed() {
    KEYS.store(0, Relaxed);
    send(keys_open_false());
}

fn send(line: String) {
    if CONNECTED.load(Relaxed) {
        OUT.lock().unwrap().push(line);
        unsafe { SetEvent(SEND.load(Relaxed) as HANDLE) };
    }
}

// ---- Messages (exact text: the example file test reads them) ----

fn q(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_default()
}
fn hello((a, b): (crate::jobs::Button, crate::jobs::Button)) -> String {
    format!(r#"{{"v":1,"m":"hello","app":{},"pair":[{},{}]}}"#, q(env!("CARGO_PKG_VERSION")), q(&format!("{a:?}")), q(&format!("{b:?}")))
}
fn ok(re: &str) -> String {
    format!(r#"{{"v":1,"m":"ok","re":{}}}"#, q(re))
}
fn refused(re: &str, why: &str) -> String {
    format!(r#"{{"v":1,"m":"refused","re":{},"why":{}}}"#, q(re), q(why))
}
fn shortcuts(list: &[(&str, String)]) -> String {
    let items: Vec<String> = list.iter().map(|(id, name)| format!(r#"{{"id":{},"name":{}}}"#, q(id), q(name))).collect();
    format!(r#"{{"v":1,"m":"shortcuts","list":[{}]}}"#, items.join(","))
}
fn keys_open_false() -> String {
    r#"{"v":1,"m":"keys","open":false}"#.into()
}

/// A message from Ludock, understood.
#[derive(Debug, PartialEq)]
enum In {
    Hello(Peer),
    PanelOpening,
    /// True: Ludock put its game in front, one Inlay's own lists may not know.
    PanelClosed(bool),
    Keys(bool),
    Pointer(Option<isize>),
    /// The window of a game Ludock started (contract §5, 27 Dec 2026).
    Game(isize),
    Shortcuts,
    Run(String, isize),
}

/// None: not for this door (another version, unknown, or not Ludock's).
fn parse(line: &str) -> Result<In, String> {
    let m: Value = serde_json::from_str(line).map_err(|_| "not JSON".to_string())?;
    let v = m["v"].as_u64().unwrap_or(0);
    if v != VERSION {
        if v > VERSION {
            NEWER.store(true, Relaxed);
        }
        return Err(format!("door {v}"));
    }
    let name = m["m"].as_str().unwrap_or("");
    let b = |k: &str| m[k].as_bool();
    let win = |k: &str| m[k].as_i64().map(|w| w as isize);
    Ok(match name {
        "hello" if m["app"].is_string() && m.get("pair").is_none() => In::Hello(Peer {
            app: m["app"].as_str().unwrap_or("").chars().take(20).collect(),
            guide: b("guide").unwrap_or(true),
            both: b("both").unwrap_or(true),
            apps: m["can"].as_array().is_some_and(|c| c.iter().any(|x| x == "apps")),
        }),
        "panel" if m["state"] == "opening" => In::PanelOpening,
        "panel" if m["state"] == "closed" => In::PanelClosed(m["to"] == "game"),
        "keys" if b("show").is_some() => In::Keys(b("show").unwrap_or(false)),
        "pointer" if b("on") == Some(true) => In::Pointer(Some(win("window").ok_or("pointer without window")?)),
        "pointer" if b("on") == Some(false) => In::Pointer(None),
        "game" => In::Game(win("window").ok_or("game without window")?),
        "shortcuts?" => In::Shortcuts,
        "run" => In::Run(m["shortcut"].as_str().ok_or("run without shortcut")?.to_string(), win("window").ok_or("run without window")?),
        _ => return Err(format!("unknown {:?}", name.chars().take(20).collect::<String>())),
    })
}

/// What Inlay answers, if anything.
fn handle(msg: In) -> Option<String> {
    use crate::leave;
    match msg {
        In::Hello(p) => {
            crate::log::note(&format!("door: hello from Ludock {} (Xbox button {}, both sticks {}, switcher {})", p.app, p.guide, p.both, p.apps));
            *PEER.lock().unwrap() = Some(p);
            Some(hello(crate::settings::get().leave_hold))
        }
        In::PanelOpening => {
            // Hidden at once, before Ludock takes its still of the screen; held keys and buttons are let go and the
            // pass's stick clicks dropped by the input loop, which treats this like a game in front (main.rs).
            PANEL.store(true, Relaxed);
            *BEFORE.lock().unwrap() = (leave::front(), crate::keyboard::is_open());
            KEYS.store(0, Relaxed);
            crate::keyboard::hide_now();
            if crate::cursorkey::installed() {
                crate::cursorkey::restore_now(); // the lit key out of the arrow at once
            }
            Some(ok("panel"))
        }
        In::PanelClosed(game) => {
            if game {
                crate::games::ludock_says_game(leave::front() as HWND); // before Inlay wakes
            }
            PANEL.store(false, Relaxed);
            let (front, kb) = std::mem::take(&mut *BEFORE.lock().unwrap());
            if kb && front == leave::front() {
                *crate::focus::WANT_OPEN.lock().unwrap() = Some(Instant::now()); // reopened where it was
            }
            None
        }
        In::Keys(true) => {
            KEYS.store(1, Relaxed);
            *KEYS_ASKED.lock().unwrap() = Some(Instant::now());
            *crate::focus::WANT_OPEN.lock().unwrap() = Some(Instant::now());
            None
        }
        In::Keys(false) => {
            KEYS.store(0, Relaxed);
            crate::keyboard::close();
            None
        }
        In::Pointer(Some(w)) => Some(if !crate::is_on() {
            refused("pointer", "busy")
        } else if crate::synth::elevated(w as HWND) {
            refused("pointer", "elevated")
        } else {
            TURN.store(w, Relaxed);
            ok("pointer")
        }),
        In::Pointer(None) => {
            TURN.store(0, Relaxed);
            Some(ok("pointer"))
        }
        In::Game(w) => {
            crate::games::ludock_says_game(w as HWND);
            None
        }
        In::Shortcuts => {
            let list: Vec<(&str, String)> = [("game-x", crate::jobs::Button::X), ("game-y", crate::jobs::Button::Y)]
                .into_iter()
                .filter_map(|(id, b)| leave::game_shortcut(b).map(|s| (id, crate::buttons::name(&s))))
                .collect();
            Some(shortcuts(&list))
        }
        In::Run(id, w) => {
            let b = match id.as_str() {
                "game-x" => crate::jobs::Button::X,
                "game-y" => crate::jobs::Button::Y,
                _ => return Some(refused("run", "busy")),
            };
            let Some(set) = leave::game_shortcut(b) else { return Some(refused("run", "busy")) };
            Some(if leave::front() != w {
                refused("run", "wrong_window")
            } else if crate::anticheat::running().is_some() {
                refused("run", "anti_cheat")
            } else if crate::synth::elevated(w as HWND) {
                refused("run", "elevated")
            } else if !crate::is_on() {
                refused("run", "busy")
            } else {
                // The input loop sends it into that window only (leave.rs), after 80 ms, as from Inlay's own switcher.
                let now = Instant::now();
                *RUN.lock().unwrap() = Some(leave::Waiting { set, front: w, after: now + Duration::from_millis(80), until: now + Duration::from_millis(1500) });
                ok("run")
            })
        }
    }
}

// ---- The pipe ----

pub fn name() -> String {
    let mut session = 0u32;
    unsafe { windows_sys::Win32::System::RemoteDesktop::ProcessIdToSessionId(GetCurrentProcessId(), &mut session) };
    format!(r"\\.\pipe\inlay-door-{session}")
}
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// Only Ludock's program, or Inlay's own (`--door-check`), may talk through the door.
fn peer_ok(pipe: HANDLE) -> Option<String> {
    let mut pid = 0;
    unsafe { GetNamedPipeClientProcessId(pipe, &mut pid) };
    let path = crate::games::exe_of_pid(pid)?;
    let me = std::env::current_exe().ok()?.to_string_lossy().to_lowercase();
    let file = path.rsplit('\\').next().unwrap_or("").to_string();
    // Inlay itself by name too (as Ludock checks it), so a newer build's --door-check can test a running Inlay.
    (file == "launcher.exe" || file == "ludock.exe" || file == "inlay.exe" || path == me).then_some(file)
}

pub fn run() {
    std::thread::spawn(|| unsafe {
        // Only the signed-in user (the pipe's owner) and Windows itself; first instance only, so nobody takes the name first.
        let mut sd = std::ptr::null_mut();
        ConvertStringSecurityDescriptorToSecurityDescriptorW(wide("D:P(A;;GA;;;OW)(A;;GA;;;SY)").as_ptr(), SDDL_REVISION_1, &mut sd, std::ptr::null_mut());
        let sa = SECURITY_ATTRIBUTES { nLength: size_of::<SECURITY_ATTRIBUTES>() as u32, lpSecurityDescriptor: sd, bInheritHandle: 0 };
        let pipe = CreateNamedPipeW(
            wide(&name()).as_ptr(),
            PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            4096,
            4096,
            0,
            if sd.is_null() { std::ptr::null() } else { &sa },
        );
        if pipe == INVALID_HANDLE_VALUE {
            crate::log::note(&format!("door: can't open {} (error {}); Inlay runs without it", name(), GetLastError()));
            return;
        }
        let ev_read = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
        let ev_write = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
        SEND.store(CreateEventW(std::ptr::null(), 0, 0, std::ptr::null()) as isize, Relaxed);
        loop {
            let mut ov: OVERLAPPED = std::mem::zeroed();
            ov.hEvent = ev_read;
            if ConnectNamedPipe(pipe, &mut ov) == 0 {
                match GetLastError() {
                    ERROR_IO_PENDING => {
                        let mut n = 0;
                        GetOverlappedResult(pipe, &ov, &mut n, 1);
                    }
                    ERROR_PIPE_CONNECTED => {}
                    e => {
                        crate::log::note(&format!("door: connect failed (error {e})"));
                        std::thread::sleep(Duration::from_secs(2));
                        DisconnectNamedPipe(pipe);
                        continue;
                    }
                }
            }
            match peer_ok(pipe) {
                Some(who) => {
                    crate::log::note(&format!("door: {who} connected"));
                    CONNECTED.store(true, Relaxed);
                    talk(pipe, ev_read, ev_write);
                    crate::log::note("door: closed");
                }
                None => crate::log::note("door: refused a program that isn't Ludock"),
            }
            // Ludock gone: everything it held comes back to Inlay.
            CONNECTED.store(false, Relaxed);
            PANEL.store(false, Relaxed);
            KEYS.store(0, Relaxed);
            TURN.store(0, Relaxed);
            *PEER.lock().unwrap() = None;
            OUT.lock().unwrap().clear();
            DisconnectNamedPipe(pipe);
        }
    });
}

unsafe fn write(pipe: HANDLE, ev: HANDLE, line: &str) -> bool {
    let mut ov: OVERLAPPED = std::mem::zeroed();
    ov.hEvent = ev;
    let bytes = format!("{line}\n");
    let mut n = 0;
    if WriteFile(pipe, bytes.as_ptr(), bytes.len() as u32, std::ptr::null_mut(), &mut ov) == 0 && GetLastError() != ERROR_IO_PENDING {
        return false;
    }
    GetOverlappedResult(pipe, &ov, &mut n, 1) != 0
}

/// Until the pipe breaks: reads lines, answers, and sends what the rest of Inlay queued. However it ends, a read still
/// in flight is cancelled and waited for, so Windows never writes into `buf` after this returns.
unsafe fn talk(pipe: HANDLE, ev_read: HANDLE, ev_write: HANDLE) {
    let mut buf = [0u8; 4096];
    let mut ov: OVERLAPPED = std::mem::zeroed();
    talking(pipe, ev_read, ev_write, &mut ov, &mut buf);
    windows_sys::Win32::System::IO::CancelIoEx(pipe, &ov);
    let mut n = 0;
    GetOverlappedResult(pipe, &ov, &mut n, 1);
}

unsafe fn talking(pipe: HANDLE, ev_read: HANDLE, ev_write: HANDLE, ov: &mut OVERLAPPED, buf: &mut [u8; 4096]) {
    let mut line: Vec<u8> = Vec::new();
    let mut pair = crate::settings::get().leave_hold;
    let read = |ov: &mut OVERLAPPED, buf: &mut [u8; 4096]| {
        *ov = std::mem::zeroed();
        ov.hEvent = ev_read;
        ReadFile(pipe, buf.as_mut_ptr(), buf.len() as u32, std::ptr::null_mut(), ov) != 0 || GetLastError() == ERROR_IO_PENDING
    };
    if !read(ov, buf) {
        return;
    }
    let send_ev = SEND.load(Relaxed) as HANDLE;
    loop {
        // A 1 s wake to notice a changed stand-in pair (Settings) and say hello again.
        match WaitForMultipleObjects(2, [ev_read, send_ev].as_ptr(), 0, 1000) {
            WAIT_OBJECT_0 => {
                let mut n = 0;
                if GetOverlappedResult(pipe, ov, &mut n, 0) == 0 {
                    return; // closed
                }
                line.extend_from_slice(&buf[..n as usize]);
                while let Some(i) = line.iter().position(|&c| c == b'\n') {
                    let one: Vec<u8> = line.drain(..=i).collect();
                    let text = String::from_utf8_lossy(&one);
                    match parse(text.trim()) {
                        Ok(msg) => {
                            if let Some(answer) = handle(msg) {
                                if !write(pipe, ev_write, &answer) {
                                    return;
                                }
                            }
                        }
                        Err(why) => crate::log::note(&format!("door: ignored a message ({why})")),
                    }
                }
                if line.len() > 4096 {
                    crate::log::note("door: a message over 4 KB; closed");
                    return;
                }
                if !read(ov, buf) {
                    return;
                }
            }
            r if r == WAIT_OBJECT_0 + 1 => {
                for l in std::mem::take(&mut *OUT.lock().unwrap()) {
                    if !write(pipe, ev_write, &l) {
                        return;
                    }
                }
            }
            WAIT_TIMEOUT => {
                let now = crate::settings::get().leave_hold;
                if now != pair && peer().is_some() {
                    pair = now;
                    if !write(pipe, ev_write, &hello(now)) {
                        return;
                    }
                }
            }
            _ => return,
        }
    }
}

// ---- inlay.exe --door-check: plays Ludock's part against the running Inlay ----

pub fn check() -> bool {
    use std::io::{BufRead, BufReader, Write};
    let path = name();
    let Ok(f) = std::fs::OpenOptions::new().read(true).write(true).open(&path) else {
        println!("FAIL  no door at {path}: is Inlay running?");
        return false;
    };
    let mut w = f.try_clone().expect("pipe");
    let mut r = BufReader::new(f);
    let mut pass = true;
    let mut ask = |pre: &[&str], send: &str, want: &str, budget: u128| {
        for p in pre {
            let _ = writeln!(w, "{p}"); // no answer expected
        }
        let t = Instant::now();
        let _ = writeln!(w, "{send}");
        let mut got = String::new();
        let _ = r.read_line(&mut got);
        let ms = t.elapsed().as_millis();
        let ok = got.contains(want) && ms <= budget;
        println!("{}  {send}\n      → {} ({ms} ms, budget {budget} ms)", if ok { "pass" } else { "FAIL" }, got.trim());
        pass &= ok;
    };
    ask(&[], r#"{"v":1,"m":"hello","app":"door-check","guide":true,"both":true,"can":[]}"#, r#""m":"hello""#, 300);
    ask(&[], r#"{"v":1,"m":"shortcuts?"}"#, r#""m":"shortcuts""#, 300);
    ask(&[], r#"{"v":1,"m":"panel","state":"opening"}"#, r#""re":"panel""#, 80);
    println!("      watch: the keyboard should be gone for 2 s, then come back (if it was open)");
    std::thread::sleep(Duration::from_secs(2)); // a panel stays open a while; without this the keyboard was back within a frame
    ask(&[r#"{"v":1,"m":"panel","state":"closed","to":"window"}"#, r#"{"v":1,"m":"nonsense"}"#], r#"{"v":1,"m":"run","shortcut":"game-x","window":0}"#, r#""m":"refused""#, 300);
    ask(&[], r#"{"v":1,"m":"pointer","on":false}"#, r#""re":"pointer""#, 300);
    println!("{}", if pass { "Door check passed" } else { "Door check FAILED" });
    pass
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The contract's example messages (vault note §8): Ludock's are understood, Inlay's are produced exactly.
    #[test]
    fn example_file() {
        use crate::jobs::Button::*;
        let mine = [
            hello((L3, R3)).replace(env!("CARGO_PKG_VERSION"), "1.0.0"),
            ok("panel"),
            keys_open_false(),
            ok("pointer"),
            shortcuts(&[("game-x", "Lossless Scaling".into()), ("game-y", "Mute microphone".into())]),
            refused("run", "wrong_window"),
            r#"{"v":1,"m":"switch","to":"apps"}"#.into(),
        ];
        for line in include_str!("inlay-door-v1.jsonl").lines().filter(|l| !l.trim().is_empty()) {
            if parse(line).is_err() {
                assert!(mine.iter().any(|m| m == line), "neither understood nor produced: {line}");
            }
        }
        for m in &mine {
            assert!(include_str!("inlay-door-v1.jsonl").lines().any(|l| l == m), "Inlay sends a line the example lacks: {m}");
        }
    }

    /// The real pipe on this PC: `cargo test -- --ignored door_live` (needs no Inlay running with a door).
    #[test]
    #[ignore]
    fn door_live() {
        run();
        std::thread::sleep(Duration::from_millis(300));
        assert!(check());
        assert_eq!(peer().map(|p| p.app), Some("door-check".into()));
        assert!(!panel_open(), "closed again");
    }

    #[test]
    fn reads_ludock() {
        let p = |s| parse(s).unwrap();
        assert_eq!(p(r#"{"v":1,"m":"hello","app":"0.1.0","guide":true,"both":false,"can":["apps"]}"#), In::Hello(Peer { app: "0.1.0".into(), guide: true, both: false, apps: true }));
        assert_eq!(p(r#"{"v":1,"m":"hello","app":"0.1.0"}"#), In::Hello(Peer { app: "0.1.0".into(), guide: true, both: true, apps: false }), "missing = as before");
        assert_eq!(p(r#"{"v":1,"m":"panel","state":"opening","extra":5}"#), In::PanelOpening, "unknown fields ignored");
        assert_eq!((p(r#"{"v":1,"m":"panel","state":"closed","to":"game"}"#), p(r#"{"v":1,"m":"panel","state":"closed","to":"window"}"#)), (In::PanelClosed(true), In::PanelClosed(false)));
        assert_eq!(p(r#"{"v":1,"m":"game","window":42}"#), In::Game(42));
        assert_eq!(p(r#"{"v":1,"m":"pointer","on":true,"window":42}"#), In::Pointer(Some(42)));
        assert!(parse(r#"{"v":2,"m":"panel","state":"opening"}"#).is_err(), "another door version");
        assert!(parse(r#"{"v":1,"m":"type","text":"x"}"#).is_err(), "no typing through the door");
        assert!(parse("not json").is_err());
    }
}
