//! Inlay for Windows, built step by step. Step 3: runs by the clock, View + Menu (held) switches it on and off,
//! pauses itself while a game is in front. The controller's other jobs arrive with pointer mode (step 4).
#![windows_subsystem = "windows"]
mod anticheat;
mod badge;
mod buttons;
mod canvas;
mod card;
mod chip;
mod focus;
mod winkb;
mod cursorkey;
mod games;
mod conflicts;
mod door;
mod grab;
mod jobs;
mod keyboard;
mod leave;
mod litkey;
mod log;
mod lookcode;
mod overlay;
mod pad;
mod pointer;
mod settings;
mod settings_window;
mod synth;
mod startup;
mod steady;
mod tray;
mod wheel;

use chip::{Chip, State};
use jobs::*;
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering::Relaxed};
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::CreateMutexW;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// How long View + Menu must be held together to switch Inlay on or off.
const CHORD_HOLD: Duration = Duration::from_millis(500);
const WM_STATE: u32 = WM_APP + 2;
/// A short message on the chip: wparam = index into NOTES.
const WM_NOTE: u32 = WM_APP + 3;
const NOTES: [&str; 3] = ["Can't reach this window: it runs as administrator", "Controller battery low", "Controller battery nearly empty"];
/// Inlay was opened again while it runs: show Settings (without this a second click on its icon did nothing at all).
const WM_AGAIN: u32 = WM_APP + 40;
/// How often the controller's battery is asked.
const BATTERY_EVERY: Duration = Duration::from_secs(30);

fn note(i: usize) {
    unsafe { PostMessageW(UI.load(Relaxed) as HWND, WM_NOTE, i, 0) };
}

/// A note with a program's name in it (shown as index NOTES.len()).
static NAMED: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
fn note_named(s: String) {
    *NAMED.lock().unwrap() = s;
    note(NOTES.len());
}

static ON: AtomicBool = AtomicBool::new(true);
static PAUSED: AtomicBool = AtomicBool::new(false);
/// While paused: the program in front that reads the controller itself (else it is a game).
static ASIDE: std::sync::Mutex<Option<&'static str>> = std::sync::Mutex::new(None);
static UI: AtomicIsize = AtomicIsize::new(0);

fn state() -> State {
    if !ON.load(Relaxed) {
        State::Off
    } else if PAUSED.load(Relaxed) {
        ASIDE.lock().unwrap().map_or(State::Paused, State::Aside)
    } else {
        State::On
    }
}

/// Inlay is switched on (any thread).
pub fn is_on() -> bool {
    ON.load(Relaxed)
}

/// Switches Inlay on or off (any thread).
pub fn set_on(on: bool) {
    ON.store(on, Relaxed);
    changed();
}

/// Switched on, with nothing in front that has the controller to itself (any thread).
pub fn at_work() -> bool {
    is_on() && !PAUSED.load(Relaxed)
}

/// A game, or a program that reads the controller itself, is in front (any thread).
pub fn quiet() -> bool {
    PAUSED.load(Relaxed)
}

/// Tells the window thread the state may have changed.
fn changed() {
    unsafe { PostMessageW(UI.load(Relaxed) as HWND, WM_STATE, 0, 0) };
}

/// The highlight colour changed: the tray icon is drawn again in it.
pub fn recolour() {
    unsafe { PostMessageW(UI.load(Relaxed) as HWND, WM_STATE, 1, 0) };
}

/// The on/off chord, from the job map.
fn chord() -> (Button, Button) {
    DEFAULT
        .iter()
        .find_map(|e| match e.kind {
            Kind::Chord(p) if e.job == Job::InlayOnOff => Some((e.button, p)),
            _ => None,
        })
        .expect("the map has an on/off chord")
}

/// The layer a button reads now: the second jobs while their button is held, for buttons that have one there;
/// sticks and triggers without a second job keep their normal one (the pointer still moves while RT is held).
/// W26: the shortcut button held (a press of another button is a shortcut, not its own job).
fn shortcut_held(held: u32, b: Button) -> bool {
    b != buttons::SHORTCUT_BUTTON && held & pad::bit(buttons::SHORTCUT_BUTTON) != 0
}

fn entry(map: &[Entry], held: u32, b: Button, kinds: &[Kind]) -> Option<Entry> {
    let layer_button = map.iter().find(|e| e.mode == Mode::Pointer && e.layer == Layer::Base && e.job == Job::SecondJobs).map(|e| e.button);
    let layer = if shortcut_held(held, b) {
        Layer::Shortcut
    } else if layer_button.is_some_and(|l| l != b && held & pad::bit(l) != 0) {
        Layer::Second
    } else {
        Layer::Base
    };
    let has = map.iter().any(|e| e.mode == Mode::Pointer && e.layer == layer && e.button == b);
    let layer = if layer != Layer::Base && !has && matches!(b, Button::LeftStick | Button::RightStick | Button::LT | Button::RT) { Layer::Base } else { layer };
    kinds.iter().find_map(|&k| find(map, Mode::Pointer, layer, b, k))
}

/// How long a hold job waits: the hold slot, or a heavy action (it must never fire on a tap).
fn hold_wait(e: &Entry, live: &buttons::Live) -> Duration {
    let heavy = match live.custom(e.job) {
        Some(s) => buttons::heavy(&s.act),
        None => buttons::heavy(&buttons::Act::Job(e.job)),
    };
    let ms = settings::HOLD_MS[settings::get().hold_time];
    Duration::from_millis(if heavy { ms.max(buttons::HEAVY_HOLD_MS) } else { ms })
}

/// One press of a job from the map: the user's own keys may be held down or switched on and off (W26 "How long it
/// acts"). True when it repeats while the button is held.
fn fire(e: &Entry, b: Button, live: &buttons::Live, ptr: &mut pointer::Pointer, key: &mut litkey::LitKey, kept: &mut buttons::Held) -> bool {
    if let Some(s) = live.custom(e.job) {
        if kept.press(b, s) {
            return false;
        }
    }
    once(e.job, b, ptr, key);
    e.how == How::Repeat
}

/// Leave the game (leave.rs): the Xbox button tapped, or its stand-in held with a game in front, opens Windows' window
/// switcher and keeps it open; the controller steps through it until A or B, and X / Y send a game shortcut once the game
/// is back in front. Ludock's while it runs; over a game, paused while an anti-cheat program runs (made-up keys). True
/// while the switcher or a waiting game shortcut has the controller (this pass's presses are its own).
fn leave_now(l: &mut leave::Leave, sw: &mut leave::Switcher, wait: &mut Option<leave::Waiting>, r: &pad::Reading, in_game: bool, ptr: &mut pointer::Pointer, key: &mut litkey::LitKey) -> bool {
    if let Some(w) = wait {
        // Only into the window the switcher opened over; dropped if it isn't back in front soon.
        if Instant::now() < w.after {
            // not yet
        } else if leave::front() == w.front {
            if ON.load(Relaxed) && anticheat::running().is_none() {
                synth::over_game(|| match w.set.act {
                    buttons::Act::Job(j) => once(j, Button::X, ptr, key),
                    _ => buttons::tap(&w.set),
                });
                log::note("game shortcut sent");
            }
            *wait = None;
        } else if Instant::now() > w.until {
            log::note("game shortcut dropped: its window didn't come back to the front");
            *wait = None;
        }
        return true;
    }
    let (a, b) = settings::get().leave_hold;
    let pair = pad::bit(a) | pad::bit(b);
    // Each way out belongs to whoever answers it: Ludock while it runs, unless it said it leaves that one alone.
    let gesture = l.tick(Instant::now(), r.guide && !door::ludock_guide(), r.held & pair == pair, in_game && !door::ludock_both());
    if sw.is_open() {
        if !r.connected || !ON.load(Relaxed) {
            sw.close(false);
        } else if gesture {
            sw.open(); // on one window
        } else if let Some(w) = pad::buttons(r.pressed).find_map(|b| sw.game(b)) {
            *wait = Some(w);
        } else if let Some(s) = pad::buttons(r.pressed).find_map(leave::step) {
            sw.press(s);
        }
        return true;
    }
    if gesture && ON.load(Relaxed) && settings::get().leave_games && !(in_game && anticheat::running().is_some()) {
        if !sw.open() {
            note(0); // runs as administrator: said, never a controller that goes dead
            return false;
        }
        return true;
    }
    false
}

/// Drag without holding: any press drops what is carried, except those that only help carrying (slow, second jobs, steps).
fn drops(pressed: u32) -> bool {
    pad::buttons(pressed).any(|b| !matches!(b, Button::LT | Button::RT | Button::Up | Button::Down | Button::Left | Button::Right))
}

fn arrow(b: Button) -> u16 {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    match b {
        Button::Up => VK_UP,
        Button::Down => VK_DOWN,
        Button::Left => VK_LEFT,
        _ => VK_RIGHT,
    }
}

/// LT pulled at least this far turns the D-pad into a one-step pointer nudge; first repeat after, then every (ms).
const NUDGE_LT: f64 = 0.3;
const NUDGE_REPEAT: (u64, u64) = (350, 45);

fn nudge_pointer(ptr: &mut pointer::Pointer, b: Button) {
    let step = (unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForSystem() } as f64 / 96.0).round().max(1.0) as i32;
    let p = pointer::cursor();
    let (dx, dy) = match b {
        Button::Up => (0, -step),
        Button::Down => (0, step),
        Button::Left => (-step, 0),
        _ => (step, 0),
    };
    ptr.jump(POINT { x: p.x + dx, y: p.y + dy });
}

/// The window switcher, stepped by Inlay: first repeat after, then every (ms).
const SWITCH_REPEAT: (u64, u64) = (400, 180);

/// Windows itself steps the window switcher with the controller, unless its controller navigation is turned off
/// (`tools/windows-controller-switch`: ControllerToVKMapping Enabled = 0; read only, takes effect after a restart).
fn windows_steps_switcher() -> bool {
    use windows_sys::Win32::System::Registry::*;
    let key: Vec<u16> = "SOFTWARE\\Microsoft\\Input\\Settings\\ControllerProcessor\\ControllerToVKMapping\0".encode_utf16().collect();
    let name: Vec<u16> = "Enabled\0".encode_utf16().collect();
    let (mut v, mut n) = (1u32, 4u32);
    let r = unsafe { RegGetValueW(HKEY_LOCAL_MACHINE, key.as_ptr(), name.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), (&mut v as *mut u32).cast(), &mut n) };
    r != 0 || v != 0
}

/// The desktop or the taskbar is in front (no window to close).
fn desktop_in_front() -> bool {
    desktop_window(unsafe { GetForegroundWindow() })
}

/// The desktop or a taskbar.
fn desktop_window(h: HWND) -> bool {
    let mut class = [0u16; 64];
    let n = unsafe { GetClassNameW(h, class.as_mut_ptr(), class.len() as i32) };
    let class = String::from_utf16_lossy(&class[..n.max(0) as usize]);
    matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "")
}

/// The same spot, in proportion, on the next screen (none when there is only one).
fn other_screen(p: POINT) -> Option<POINT> {
    use windows_sys::Win32::Graphics::Gdi::*;
    unsafe extern "system" fn add(m: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> windows_sys::core::BOOL {
        let mut mi: MONITORINFO = unsafe { std::mem::zeroed() };
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        if unsafe { GetMonitorInfoW(m, &mut mi) } != 0 {
            unsafe { (*(data as *mut Vec<RECT>)).push(mi.rcMonitor) };
        }
        1
    }
    let mut screens: Vec<RECT> = Vec::new();
    unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(add), &mut screens as *mut _ as LPARAM) };
    let i = screens.iter().position(|r| p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom)?;
    if screens.len() < 2 {
        return None;
    }
    let (a, b) = (screens[i], screens[(i + 1) % screens.len()]);
    let fx = (p.x - a.left) as f64 / (a.right - a.left) as f64;
    let fy = (p.y - a.top) as f64 / (a.bottom - a.top) as f64;
    Some(POINT { x: b.left + (fx * (b.right - b.left) as f64) as i32, y: b.top + (fy * (b.bottom - b.top) as f64) as i32 })
}

/// A job that fires once (press or let-go).
fn once(job: Job, b: Button, ptr: &mut pointer::Pointer, key: &mut litkey::LitKey) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    if let Some(s) = buttons::live().custom(job) {
        return buttons::tap(s);
    }
    match job {
        Job::RightClick => {
            ptr.button(synth::Button::Right, true);
            ptr.button(synth::Button::Right, false);
        }
        // One key or one combination: the keys from the map (Settings shows the same ones, W22).
        Job::Escape | Job::Enter | Job::TaskView | Job::ShowDesktop | Job::Undo | Job::Copy | Job::Paste | Job::SelectAll
        | Job::VoiceTyping | Job::Volume | Job::TaskManager | Job::EmojiPanel | Job::ClipboardHistory | Job::Notifications
        | Job::VolumeUp | Job::VolumeDown | Job::Mute | Job::PlayPause | Job::NextTrack | Job::PreviousTrack | Job::NextDesktop
        | Job::PreviousDesktop => {
            _ = synth::combo(job.keys().unwrap_or(&[]))
        }
        // Asked for by name where Windows answers that way (some games block the Win key).
        Job::Lock => unsafe { _ = windows_sys::Win32::System::Shutdown::LockWorkStation() },
        Job::Explorer => buttons::open("explorer.exe"),
        Job::WindowsSettings => buttons::open("ms-settings:"),
        // Windows' own snipping bar, asked for by name: Win + Shift + S from Inlay didn't open it (5 Dec 2026).
        Job::Screenshot => unsafe {
            let uri: Vec<u16> = "ms-screenclip:\0".encode_utf16().collect();
            windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), std::ptr::null(), uri.as_ptr(), std::ptr::null(), std::ptr::null(), 1);
        },
        Job::Arrows => _ = synth::tap(arrow(b)),
        Job::FindPointer => key.find(),
        Job::ScrollEnds => ptr.to_end(),
        Job::OpenSettings => settings_window::open(),
        Job::OpenKeyboard => {
            ptr.release_all();
            keyboard::open();
        }
        // RT's second jobs (design §1).
        Job::SwitchWindow => {
            // Only the first press opens the switcher. Once it is open, Windows' switcher reads the controller itself
            // (D-pad and left stick): a Tab from Inlay as well made every press step twice (Emre, 4 Dec).
            // A button Windows doesn't read (the shortcut layer's X) steps it while it is open.
            let back = matches!(b, Button::Left | Button::LB);
            // Outside games and Ludock it is always this one, with Ludock running or not (Emre, 26 Dec 2026).
            if !ptr.alt_held() {
                ptr.alt(true); // let go when RT or the shortcut button is (input loop), or anything else stops Inlay (release_all)
                if back { synth::combo(&[VK_SHIFT, VK_TAB]) } else { synth::tap(VK_TAB) };
            } else if !matches!(b, Button::Up | Button::Down | Button::Left | Button::Right) {
                if back { synth::combo(&[VK_SHIFT, VK_TAB]) } else { synth::tap(VK_TAB) };
            }
        }
        Job::StartWithKeyboard => {
            synth::tap(VK_LWIN);
            // Start's search box gets the cursor a moment later; open then (as after a click into a text box).
            std::thread::spawn(|| {
                std::thread::sleep(Duration::from_millis(400));
                *focus::WANT_OPEN.lock().unwrap() = Some(Instant::now());
            });
        }
        // Never on the desktop itself, where Alt + F4 opens the shut-down box.
        Job::CloseWindow => {
            if !desktop_in_front() {
                synth::combo(job.keys().unwrap_or(&[]));
            }
        }
        Job::OtherScreen => {
            if let Some(p) = other_screen(pointer::cursor()) {
                ptr.jump(p);
            }
        }
        // Grab (W8-D) and the wheel (W3-D) are the next slices.
        _ => {}
    }
}

/// Android's held D-pad: one move, a pause, then a move every so often (Design.kt). Delete and the text cursor
/// repeat like a held touch key.
const MOVE_REPEAT: (u64, u64) = (230, 80);
const KEY_REPEAT: (u64, u64) = (420, 75);
/// The left stick moves the highlight once pushed this far, and stops below the second number.
const STICK_STEP: (f64, f64) = (0.5, 0.35);
/// The right stick moves the text cursor a step every this many ms: just past the dead zone, and at full tilt.
const CURSOR_SLOW: f64 = 260.0;
const CURSOR_FAST: f64 = 30.0;
/// RT + left stick at full tilt moves the keyboard this many logical pixels a second.
const KEYBOARD_SPEED: f64 = 1400.0;
/// A click into a text box opens the keyboard when A is let go, unless it was held longer than this (a drag).
const AUTO_OPEN_WAIT: Duration = Duration::from_millis(1500);
/// While Ludock runs, a stick click waits this long for the other stick (both = Ludock's way out).
const STICK_WAIT: Duration = Duration::from_millis(80);

/// Keyboard mode: buttons become jobs for the page (it knows the highlighted key, shift, the accents). Repeats and
/// the sticks are timed here.
#[derive(Default)]
struct Kb {
    /// (job, the button holding it or None for a stick, next time, every)
    repeat: Option<(String, Option<Button>, Instant, Duration)>,
    stick: Option<&'static str>,
    /// Right stick: next text-cursor step, and the up/down direction being held.
    cursor_next: Option<Instant>,
    line: Option<&'static str>,
    line_next: Option<Instant>,
    line_steps: u32,
    /// RT + left stick is moving the keyboard.
    moving: bool,
    /// Buttons whose let-go the page also needs (A for the accents, RT for shift, LT for a quick symbol).
    held_jobs: Vec<(Button, &'static str)>,
}

fn kb_name(j: Job) -> &'static str {
    match j {
        Job::Type => "type",
        Job::Shift => "shift",
        Job::Symbols => "symbols",
        Job::Space => "space",
        Job::Enter => "enter",
        Job::Select => "select",
        Job::TakeWord => "takeword",
        Job::Undo => "undo",
        Job::AccentLetter => "accent",
        Job::CloseKeyboard => "close",
        _ => "",
    }
}

impl Kb {
    fn fire(&mut self, job: String, from: Option<Button>, timing: Option<(u64, u64)>) {
        keyboard::job(&job);
        self.repeat = timing.map(|(first, every)| (job, from, Instant::now() + Duration::from_millis(first), Duration::from_millis(every)));
    }

    /// The map entry a button reads now: its second job while shift (RT) is held, when it has one.
    fn entry(held: u32, b: Button, kinds: &[Kind]) -> Option<Entry> {
        let layer_held = DEFAULT.iter().any(|e| e.mode == Mode::Keyboard && e.layer == Layer::Base && layer_job(e.job) && e.button != b && held & pad::bit(e.button) != 0);
        let second = layer_held.then(|| kinds.iter().find_map(|&k| find(DEFAULT, Mode::Keyboard, Layer::Second, b, k))).flatten();
        second.or_else(|| kinds.iter().find_map(|&k| find(DEFAULT, Mode::Keyboard, Layer::Base, b, k)))
    }

    fn step(&mut self, r: &pad::Reading, pressed: u32, released: u32, dt: f64) {
        let dir = |b: Button| match b {
            Button::Up => "up",
            Button::Down => "down",
            Button::Left => "left",
            _ => "right",
        };
        for b in pad::buttons(pressed) {
            let Some(e) = Self::entry(r.held, b, &[Kind::Press, Kind::Mirror, Kind::While]) else { continue };
            let side = if e.side == Some(Side::Back) { "back" } else { "forward" };
            if matches!(e.kind, Kind::Mirror | Kind::While) {
                self.held_jobs.push((b, kb_name(e.job)));
            }
            match e.job {
                Job::MoveHighlight => self.fire(format!("move:{}", dir(b)), Some(b), Some(MOVE_REPEAT)),
                Job::Delete => self.fire("delete".into(), Some(b), Some(KEY_REPEAT)),
                Job::MoveCursor => self.fire(format!("cursor:{side}"), Some(b), Some(KEY_REPEAT)),
                Job::MoveWord => self.fire(format!("word:{side}"), Some(b), Some(KEY_REPEAT)),
                Job::KeyboardSize => keyboard::cycle_size(),
                j if matches!(e.kind, Kind::Mirror | Kind::While) => keyboard::job(&format!("{}:down", kb_name(j))),
                j => keyboard::job(kb_name(j)),
            }
        }
        for b in pad::buttons(released) {
            if let Some(i) = self.held_jobs.iter().position(|h| h.0 == b) {
                let (_, name) = self.held_jobs.remove(i);
                keyboard::job(&format!("{name}:up"));
            } else if let Some(e) = Self::entry(r.held, b, &[Kind::Release]) {
                keyboard::job(kb_name(e.job));
            }
        }
        // RT + left stick moves the keyboard itself; letting go (stick or RT) may snap it to an edge.
        let push = pointer::shape(r.analog.left.0, r.analog.left.1, 1.5);
        if Self::entry(r.held, Button::LeftStick, &[Kind::Amount]).is_some_and(|e| e.job == Job::MoveKeyboard) && push != (0.0, 0.0) {
            if !self.moving {
                self.moving = true;
                keyboard::job("moving"); // RT was used for something: letting it go is not a shift tap
            }
            let speed = KEYBOARD_SPEED * keyboard::scale() * dt;
            keyboard::nudge(push.0 * speed, push.1 * speed);
        } else if self.moving {
            self.moving = false;
            keyboard::let_go();
        }
        // The left stick: one step when pushed past half, then repeats while held that way.
        if Self::entry(r.held, Button::LeftStick, &[Kind::Amount]).is_some_and(|e| e.job == Job::MoveHighlight) {
            let (x, y) = r.analog.left;
            let len = x.hypot(y);
            let now = if len >= STICK_STEP.0 || (self.stick.is_some() && len >= STICK_STEP.1) {
                Some(if x.abs() > y.abs() { if x > 0.0 { "right" } else { "left" } } else if y > 0.0 { "up" } else { "down" })
            } else {
                None
            };
            if now != self.stick {
                if self.repeat.as_ref().is_some_and(|r| r.1.is_none()) {
                    self.repeat = None;
                }
                if let Some(d) = now {
                    self.fire(format!("move:{d}"), None, Some(MOVE_REPEAT));
                }
                self.stick = now;
            }
        }
        // The right stick moves the text cursor, faster the further it's pushed; up and down: a line at a time.
        // With RT held, whole words.
        if let Some(e) = Self::entry(r.held, Button::RightStick, &[Kind::Amount]) {
            let what = if e.job == Job::MoveWord { "word" } else { "cursor" };
            let (sx, sy) = pointer::shape(r.analog.right.0, r.analog.right.1, 1.0);
            if sx.abs() > sy.abs() && sx.abs() > 0.1 {
                let every = Duration::from_millis((CURSOR_SLOW - (CURSOR_SLOW - CURSOR_FAST) * sx.abs()) as u64);
                let now = Instant::now();
                if self.cursor_next.is_none_or(|t| now >= t) {
                    keyboard::job(&format!("{what}:{}", if sx < 0.0 { "back" } else { "forward" }));
                    self.cursor_next = Some(now + every);
                }
            } else {
                self.cursor_next = None;
            }
            let line = (sy.abs() > 0.5 && sy.abs() > sx.abs()).then_some(if sy < 0.0 { "up" } else { "down" });
            if line != self.line {
                self.line = line;
                self.line_next = line.map(|_| Instant::now());
                self.line_steps = 0;
            }
            if let (Some(l), Some(t)) = (self.line, self.line_next) {
                if Instant::now() >= t {
                    keyboard::job(&format!("line:{l}"));
                    self.line_next = Some(t + Duration::from_millis(if self.line_steps == 0 { MOVE_REPEAT.0 } else { MOVE_REPEAT.1 }));
                    self.line_steps += 1;
                }
            }
        }
        if let Some((job, from, next, every)) = self.repeat.clone() {
            if from.is_some_and(|b| r.held & pad::bit(b) == 0) {
                self.repeat = None;
            } else if Instant::now() >= next {
                keyboard::job(&format!("{job}:repeat"));
                self.repeat = Some((job, from, next + every, every));
            }
        }
    }
}

/// Every Inlay thread works in real screen pixels on every screen (per-monitor DPI v2). Set per thread: since the
/// keyboard window (Tauri) arrived, new threads no longer pick it up from the process.
pub fn true_pixels() {
    use windows_sys::Win32::UI::HiDpi::*;
    unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
}

/// The controller, every 4 ms, on its own thread: the on/off chord, then pointer mode from the job map.
fn input() {
    true_pixels();
    steady::first_in_line();
    let (a, b) = chord();
    let both = pad::bit(a) | pad::bit(b);

    // A crash or a forced stop last time can leave Inlay's arrow in place: the user's own arrow back first.
    cursorkey::restore_now();
    focus::run();
    winkb::run();
    door::run();
    let mut p = pad::Pad::open();
    let mut guard = games::Guard::new();
    let mut ptr = pointer::Pointer::new();
    let mut key = litkey::LitKey::new();
    let mut card = card::Card::new(Layer::Second);
    let mut sc_card = card::Card::new(Layer::Shortcut); // View held: your shortcuts
    let mut wheel = wheel::Wheel::new();
    let mut wheel_fire: Option<(Job, Instant)> = None; // fires once the wheel is off the screen
    let mut was_on = ON.load(Relaxed);
    key.switch(was_on);
    let windows_steps = windows_steps_switcher();
    let mut alt_stick: Option<(u16, Instant)> = None; // switcher open: the left stick's direction, next step
    let mut since: Option<Instant> = None;
    let mut pads_were = false; // last reading had a controller (Settings is told when that changes)
    let mut pad_up: Option<bool> = None; // controller connected (None before the first reading)
    let mut battery: (Instant, u8, u8) = (Instant::now().checked_sub(BATTERY_EVERY).unwrap_or_else(Instant::now), 0, 0); // last asked, level shown (0 none, 1 low, 2 nearly empty), level now
    let mut slots_were: Option<u8> = None; // which XInput slots had a pad (a new one = another controller joined, e.g. the stream's)
    let mut pad_gone: Option<Instant> = None;
    let mut fired = false;
    let mut was_testing = false;
    let mut test_end = settings_window::Leaving::default();
    let mut told: Option<String> = None; // the on/off hold made this program quiet, or took that back: said once it has happened
    let mut swallow = 0u32; // chord buttons: their own jobs must not fire
    let mut mirror = 0u32; // buttons holding a mouse button down, released whatever the layer is by then
    let mut drag: Option<(Button, Instant, bool)> = None; // Drag without holding: the Click button, since when, true once it buzzed
    let mut repeat: Option<(Button, Instant, Job)> = None; // D-pad arrows (and "Repeats" jobs) repeat while held
    let mut holds: Vec<(Button, Instant, Entry, bool)> = Vec::new(); // W26 hold jobs waiting for their time (true once fired)
    let mut kept = buttons::Held::default(); // keys and mouse buttons a mapping holds down
    let mut leave = leave::Leave::default(); // the Xbox button or both sticks: leave the game
    let mut switcher = leave::Switcher::new(); // Windows' window switcher, held open by Inlay
    let mut game_wait: Option<leave::Waiting> = None; // a game shortcut waiting for its game to be in front again
    anticheat::run();
    let mut kb_was_open = false; // the keyboard's opening gets a tick
    let check = std::env::var("INLAY_CHECK").is_ok(); // W18 §8 check run: Settings opens by itself and walks its tabs
    let mut setup_offered = !check && (settings::get().setup_done || startup::by_windows()); // first run: setup opens by itself once
    let mut last = Instant::now();
    let mut kb = Kb::default();
    let mut grab: Option<grab::Grab> = None; // a window lifted with RT + A
    let mut nudge: Option<(Button, Instant)> = None; // LT + D-pad: the pointer one step at a time, repeating
    let mut flicked = false; // RT + right stick: waits for the stick to come back before the next back / forward
    let mut stick_wait: Option<(Button, Instant)> = None; // a stick click held back while Ludock might be getting both sticks (door.rs)
    let mut was_settings = false;
    let mut nav_rep: Option<(Button, &str, Instant)> = None; // Settings: a held D-pad repeats after 400 ms, every 120 ms
    let mut nav_last: Option<bool> = None;
    let mut trig: Option<(Button, Instant, bool)> = None; // Settings: LT / RT pressed (when, another button since) // Settings: true = the D-pad was used last, false = the stick
    // Test mode (no controller needed): `inlay.exe --demo "open Right Right A …"` plays button presses, 150 ms apart,
    // through the same path as the controller.
    let mut demo: std::collections::VecDeque<String> = std::env::args().skip_while(|a| a != "--demo").nth(1).unwrap_or_default().split_whitespace().map(String::from).collect();
    let mut demo_next = Instant::now() + Duration::from_millis(1500);
    let mut demo_up = 0u32;
    let mut demo_held = 0u32; // "+RT" holds RT down until "-RT"
    let mut demo_stick = (0.0, 0.0); // "LS:0,-1" holds the left stick there until "LS:0,0"
    let mut demo_rstick = (0.0, 0.0); // same for the right stick ("RS:1,0")
    let mut dwm = (log::dwm_frames(), Instant::now(), pointer::cursor()); // frames dropped, last noted, pointer
    log::note(if steady::after_crash() { "Inlay started again after a crash" } else { "Inlay started" });
    let mut busy = Instant::now(); // when something last happened (steady.rs: the loop slows down while nothing does)
    let mut nap = steady::FAST;
    let mut late = (Instant::now(), 0u32, 0.0f64); // late passes since the last note: when, how many, the worst
    loop {
        std::thread::sleep(nap);
        let gap = last.elapsed().as_secs_f64();
        let over = gap - nap.as_secs_f64();
        if over > 0.036 {
            late = (late.0, late.1 + 1, late.2.max(over));
        }
        if late.1 > 0 && late.0.elapsed() >= Duration::from_secs(10) {
            log::note(&format!("loop late {} times in 10 s, worst {:.0} ms{}", late.1, late.2 * 1000.0, if PAUSED.load(Relaxed) { " (a game in front)" } else { "" }));
            late = (Instant::now(), 0, 0.0);
        } else if late.1 == 0 {
            late.0 = Instant::now();
        }
        let dt = gap.min(0.05);
        last = Instant::now();
        let mut laps = log::Laps::new();
        let feel = settings::feel(); // the Settings page changes it live
        p.buzz_tick();
        // Never anything while a game is in front, not even the chord. Anything held is let go first.
        // A store window Ludock gave a pointer turn is never a game (door.rs).
        let game = guard.game().is_some() && !door::turn_is(leave::front());
        // A program that reads the controller itself (Ludock, Big Picture) gets it alone, like a game; except the
        // keyboard Ludock asked for over its own text field (door.rs).
        let aside = guard.aside().filter(|_| !game && !door::keys_for_ludock());
        // Ludock's panel opening: quiet, everything held let go, as over a game, until it has closed.
        let paused = game || aside.is_some() || door::panel_open();
        door::keys_tick(keyboard::is_open());
        door::panel_tick();
        synth::settle();
        if let Some(w) = door::take_run() {
            game_wait = Some(w); // a game shortcut from Ludock's panel: sent by leave_now once its window is in front
        }
        // Battery (W11-B, Emre 10 Dec 2026: "a good idea"). XInput says only full, about half, low or nearly empty, so
        // the chip says just that. Asked every 30 s; shown once per drop; "low" waits until no game is in front.
        if battery.0.elapsed() >= BATTERY_EVERY {
            battery.0 = Instant::now();
            let rank = pad::status().iter().map(|s| match *s { "empty" => 2, "low" => 1, _ => 0 }).max().unwrap_or(0);
            battery.2 = rank;
            if rank == 0 {
                battery.1 = 0; // charged (or gone): the next drop shows again
            }
        }
        if battery.2 > battery.1 && ON.load(Relaxed) && (!paused || battery.2 == 2) {
            battery.1 = battery.2;
            log::note(&format!("controller battery {}: noted", if battery.2 == 2 { "nearly empty" } else { "low" }));
            note(battery.2 as usize);
        }
        laps.mark("game check");
        if aside != *ASIDE.lock().unwrap() {
            log::note(&match aside {
                Some(n) => format!("stepped aside: {n} in front reads the controller itself"),
                None => "back: no controller program in front".into(),
            });
            *ASIDE.lock().unwrap() = aside;
            changed();
        }
        if paused != PAUSED.load(Relaxed) {
            PAUSED.store(paused, Relaxed);
            if aside.is_none() {
                log::note(if game { "a game in front: quiet" } else if paused { "Ludock's panel: quiet" } else { "no game in front: back" });
            }
            changed();
            if paused {
                p.buzz_stop();
                grab = None; // put down where it is
                ptr.release_all(); // ponytail: this one let-go reaches the game; a stuck button would be worse
                kept.release_all();
                holds.clear();
                repeat = None;
                mirror = 0;
                keyboard::close();
                if let Some(name) = told.take() {
                    note_named(format!("Quiet in {name} from now on"));
                    p.buzz(pad::Buzz::Off);
                }
            } else {
                p.wake(); // buttons held in the game never count
                if let Some(name) = told.take() {
                    note_named(format!("Working in {name} again"));
                    p.buzz(pad::Buzz::On);
                }
            }
            since = None;
        }
        if paused {
            // A game in front: only the window switcher (leave.rs) and its game shortcuts. No pointer, clicks, typing,
            // second jobs or your desktop shortcuts. Buttons held as the game came to the front never count.
            let r = p.read();
            // A program made quiet by hand (this hold, or Settings): the same hold takes that back. Games Inlay knows by
            // itself never answer it.
            if r.held & both != both {
                since = None;
                fired = false;
            } else if !fired && game && ON.load(Relaxed) && since.get_or_insert_with(Instant::now).elapsed() >= CHORD_HOLD {
                fired = true;
                told = games::undo_quiet(leave::front() as HWND);
            }
            // Not over Ludock or Big Picture: their own Xbox button (Ludock owns the gesture anyway, leave.rs).
            if (aside.is_none() || switcher.is_open() || game_wait.is_some()) && leave_now(&mut leave, &mut switcher, &mut game_wait, &r, true, &mut ptr, &mut key) {
                p.wake(); // the switcher's presses are its own: none of them acts again later
            }
            key.tick(true);
            card.tick(false, false);
            sc_card.tick(false, false);
            wheel.cancel();
            wheel_fire = None;
            wheel.tick();
            overlay::Overlay::pump();
            // Buttons held don't count here: in a game something always is, and the leave gesture is slow enough.
            nap = steady::pace(r.connected, true, switcher.is_open() || game_wait.is_some());
            continue;
        }
        if !setup_offered && keyboard::app().is_some() {
            setup_offered = true;
            if check { settings_window::open() } else { settings_window::open_setup() }
        }
        let mut r = p.read();
        laps.mark("pad");
        let testing = settings_window::testing();
        if !testing && leave_now(&mut leave, &mut switcher, &mut game_wait, &r, false, &mut ptr, &mut key) {
            // The window switcher has the controller: no pointer, clicks or jobs until A or B.
            if mirror == 0 {
                ptr.button(synth::Button::Left, false); // something carried without holding is dropped first
            }
            p.wake();
            key.tick(true);
            card.tick(false, false);
            sc_card.tick(false, false);
            wheel.tick();
            overlay::Overlay::pump();
            busy = Instant::now();
            nap = steady::FAST;
            continue;
        }
        if !demo.is_empty() || demo_up != 0 || demo_held != 0 || demo_stick != (0.0, 0.0) || demo_rstick != (0.0, 0.0) {
            r.connected = true;
            r.released |= demo_up;
            demo_up = 0;
            r.held |= demo_held;
            if demo_stick != (0.0, 0.0) {
                r.analog.left = demo_stick;
            }
            if demo_rstick != (0.0, 0.0) {
                r.analog.right = demo_rstick;
            }
            if let Some((which, s)) = demo.front().and_then(|t| t.split_once(':')).filter(|(w, _)| *w == "LS" || *w == "RS") {
                let mut v = s.split(',').map(|n| n.parse().unwrap_or(0.0));
                let at = (v.next().unwrap_or(0.0), v.next().unwrap_or(0.0));
                if which == "LS" { demo_stick = at } else { demo_rstick = at }
                demo.pop_front();
            }
            if Instant::now() >= demo_next {
                demo_next = Instant::now() + Duration::from_millis(150);
                let find = |n: &str| pad::buttons(u32::MAX).find(|b| format!("{b:?}") == n).map(pad::bit);
                match demo.pop_front().as_deref() {
                    Some("open") => once(Job::OpenKeyboard, Button::Y, &mut ptr, &mut key),
                    Some("settings") => settings_window::open(),
                    Some("test") => settings_window::test_open(), // the button test, as its row starts it
                    Some("crash") => panic!("asked for by --demo"), // tests the fresh start (steady.rs)
                    Some(m) if m.starts_with("mark") => log::note(&format!("demo {m}")), // the check script shoots here
                    Some(n) if n.starts_with('+') => {
                        if let Some(b) = find(&n[1..]) {
                            r.pressed |= b;
                            r.held |= b;
                            demo_held |= b;
                        }
                    }
                    Some(n) if n.starts_with('-') => {
                        if let Some(b) = find(&n[1..]) {
                            r.released |= b;
                            r.held &= !b;
                            demo_held &= !b;
                        }
                    }
                    Some(name) => {
                        if let Some(b) = find(name) {
                            r.pressed |= b;
                            r.held |= b;
                            demo_up = b;
                        }
                    }
                    None => {}
                }
            }
        }
        if r.connected != pads_were {
            pads_were = r.connected;
            settings_window::pads_changed(r.connected); // Settings › Your controller, setup's "waiting for your controller"
        }
        if !r.connected {
            keyboard::close();
        }
        if !r.connected && (ptr.holding() || !holds.is_empty()) {
            ptr.release_all();
            kept.release_all();
            holds.clear();
            mirror = 0;
        }
        // A controller came or went: Inlay switches itself on or off, if the user wants that. Gone means 2 s without
        // one (a wireless pad can drop out for a moment). The state at start is not a change. Another controller joining
        // counts too (Emre, 10 Dec 2026: the Portal's pad arrives with the stream while the Vader is already there).
        let slots = p.slots();
        let joined = slots_were.is_some_and(|w| slots & !w != 0);
        slots_were = Some(slots);
        if r.connected {
            pad_gone = None;
            if (pad_up == Some(false) || joined) && settings::get().pad_on && !ON.load(Relaxed) {
                ON.store(true, Relaxed);
                changed();
                log::note("controller connected: switched on");
            }
            pad_up = Some(true);
        } else if pad_up.is_none() {
            pad_up = Some(false);
        } else if pad_up == Some(true) && pad_gone.get_or_insert_with(Instant::now).elapsed() >= Duration::from_secs(2) {
            pad_up = Some(false);
            if settings::get().pad_off && ON.load(Relaxed) {
                ON.store(false, Relaxed);
                changed();
                log::note("controller gone: switched off");
            }
        }
        // The button test in Settings: nothing here acts, not the sticks, the on/off hold or the Xbox button. As it starts
        // and as it ends, whatever is held then is nobody's press.
        if testing != was_testing {
            was_testing = testing;
            grab = None;
            ptr.release_all();
            kept.release_all();
            holds.clear();
            wheel.cancel();
            wheel_fire = None;
            keyboard::close();
            (repeat, trig, stick_wait, since, mirror) = (None, None, None, None, 0);
            p.wake_all();
            continue;
        }
        if testing {
            if !settings_window::test_leaving(&mut test_end, &r) {
                settings_window::test_state(&r);
            }
            key.tick(false);
            card.tick(false, false);
            sc_card.tick(false, false);
            wheel.tick();
            overlay::Overlay::pump();
            busy = Instant::now();
            nap = steady::FAST;
            continue;
        }
        if r.held & both == both {
            swallow |= both;
            let t = *since.get_or_insert_with(Instant::now);
            if !fired && t.elapsed() >= CHORD_HOLD {
                fired = true;
                // Over a program that fills the screen and isn't known (a game on no list): quiet there, and remembered.
                told = if ON.load(Relaxed) { games::quiet_here(leave::front() as HWND) } else { None };
                if told.is_none() {
                    ON.fetch_xor(true, Relaxed);
                    changed();
                    p.buzz(if ON.load(Relaxed) { pad::Buzz::On } else { pad::Buzz::Off });
                }
            }
        } else {
            since = None;
            fired = false;
        }
        // Both sticks are Ludock's way out while it runs: a stick click waits up to 80 ms for the other one, and if it
        // comes, neither acts (no keyboard resize, no word taken, no jump; the vault contract, conflict #15).
        let sticks = pad::bit(Button::L3) | pad::bit(Button::R3);
        if (r.pressed & sticks != 0 || stick_wait.is_some()) && door::ludock_both() {
            if r.held & sticks == sticks {
                swallow |= sticks;
                stick_wait = None;
            } else if let Some((b, t)) = stick_wait {
                if r.held & pad::bit(b) == 0 || t.elapsed() >= STICK_WAIT {
                    r.pressed |= pad::bit(b); // alone after all: it acts now
                    stick_wait = None;
                }
            } else if let Some(b) = pad::buttons(r.pressed & sticks).next() {
                r.pressed &= !sticks;
                stick_wait = Some((b, Instant::now()));
            }
        } else if stick_wait.take().is_some_and(|(b, _)| r.held & pad::bit(b) != 0) {
            r.pressed |= sticks & r.held; // Ludock went meanwhile
        }
        let pressed = r.pressed & !swallow;
        let released = r.released & !swallow;
        swallow &= r.held;
        let on = ON.load(Relaxed);
        // A lifted window is put down where it is when Inlay stops, the controller goes, the keyboard opens or the
        // window itself goes away.
        if grab.as_ref().is_some_and(|g| !on || !r.connected || keyboard::is_open() || !g.alive()) {
            grab = None;
        }
        if on != was_on {
            key.switch(on);
            if !on {
                ptr.release_all();
                kept.release_all();
                holds.clear();
                keyboard::close();
                mirror = 0;
                repeat = None;
            }
            was_on = on;
        }
        // Opens by itself after a controller click into a text box (focus.rs), once the click is let go.
        if on && mirror == 0 && !ptr.left_held() && !keyboard::is_open() {
            let want = focus::WANT_OPEN.lock().unwrap().take();
            if want.is_some_and(|t| t.elapsed() < AUTO_OPEN_WAIT) {
                ptr.release_all();
                keyboard::open();
            }
        }
        if !keyboard::is_open() {
            kb = Kb::default();
        }
        if on && keyboard::is_open() && !kb_was_open {
            p.buzz(pad::Buzz::Open);
        }
        kb_was_open = keyboard::is_open();
        // Settings in front: the sticks stay the pointer and scrolling (as everywhere); the D-pad moves the page's
        // highlight, LB/RB change tabs, B closes, and A chooses when the D-pad was used last (else it clicks).
        laps.mark("before settings check");
        let in_settings = on && !keyboard::is_open() && settings_window::in_front();
        laps.mark("settings check");
        // W32: the map keeps a pressed button lit while it is held, so it hears each let-go too ("-A").
        if in_settings {
            for b in pad::buttons(r.released) {
                settings_window::seen(&format!("-{b:?}"));
            }
        }
        if in_settings && settings_window::raw() {
            settings_window::stick(r.analog.left, r.analog.lt);
        }
        match settings_window::take_buzz() {
            1 => p.buzz(pad::Buzz::Tick),
            2 => p.buzz(pad::Buzz::Turn),
            _ => {}
        }
        // LT / RT tapped in Settings: the sub-tabs (Press · Hold RT · Shortcuts, the picker's groups), as LB / RB are the
        // tabs. On the let-go, only if nothing else was pressed meanwhile and within 400 ms: RT held keeps its second jobs.
        if in_settings && !settings_window::raw() {
            for b in pad::buttons(r.pressed) {
                if matches!(b, Button::LT | Button::RT) {
                    trig = Some((b, Instant::now(), false));
                } else if let Some(t) = trig.as_mut() {
                    t.2 = true;
                }
            }
            if let Some((b, t0, used)) = trig {
                if r.released & pad::bit(b) != 0 {
                    if !used && t0.elapsed() < Duration::from_millis(400) {
                        settings_window::nav(if b == Button::LT { "prev-sub" } else { "next-sub" }, 0.0);
                    }
                    trig = None;
                }
            }
        } else {
            trig = None;
        }
        if in_settings != was_settings {
            was_settings = in_settings;
            nav_rep = None;
            nav_last = None;
        }
        if let (true, Some(g)) = (on, grab.as_mut()) {
            // A window lifted: the left stick carries it (with the pointer), the right stick resizes it, LT slows both.
            let has = |b: Button, k: Kind| find(DEFAULT, Mode::Grab, Layer::Base, b, k).map(|e| e.job);
            let slow = if has(Button::LT, Kind::Amount) == Some(Job::Slow) { r.analog.lt } else { 0.0 };
            if has(Button::LeftStick, Kind::Amount) == Some(Job::MoveWindow) {
                let d = ptr.travel(r.analog.left, slow, &feel, dt);
                if let Some(p) = g.carry(d) {
                    ptr.jump(p);
                }
                if std::mem::take(&mut g.caught) {
                    p.buzz(pad::Buzz::Catch);
                }
            }
            if has(Button::RightStick, Kind::Amount) == Some(Job::ResizeWindow) {
                let (x, y) = pointer::shape(r.analog.right.0, r.analog.right.1, 1.5);
                let k = 1.0 - (1.0 - feel.slowest) * slow.clamp(0.0, 1.0);
                g.resize((x * k, y * k), dt, pointer::cursor());
            }
            let mut done: Option<u8> = None; // 0 put down, 1 put back, 2 close
            for b in pad::buttons(pressed) {
                match has(b, Kind::Press) {
                    Some(Job::Snap) => {
                        if g.snap(b) {
                            p.buzz(pad::Buzz::Snap);
                        } else {
                            done = Some(0);
                        }
                    }
                    Some(Job::SendToOtherScreen) => {
                        if let Some(at) = g.other_screen(b == Button::RB, pointer::cursor()) {
                            ptr.jump(at);
                            p.buzz(pad::Buzz::Snap);
                        }
                    }
                    Some(Job::PutDown) => done = Some(0),
                    Some(Job::PutBack) => done = Some(1),
                    Some(Job::CloseWindow) => done = Some(2),
                    _ => {}
                }
                if done.is_some() {
                    break;
                }
            }
            match done {
                Some(how) => {
                    if let Some(g) = grab.take() {
                        match how {
                            1 => g.put_back(),
                            2 => g.close(),
                            _ => {}
                        }
                    }
                    p.buzz(if how == 2 { pad::Buzz::Close } else { pad::Buzz::Drop });
                }
                None => g.tick(),
            }
            laps.mark("grab");
        } else if on && keyboard::is_open() {
            if pressed != 0 {
                winkb::pad_pressed();
            }
            kb.step(&r, pressed, released, dt);
            laps.mark("keyboard");
        } else if on {
            let live = buttons::live();
            let map = &live.map[..];
            // Sticks and triggers. Slow and precise on a trigger goes by how far it's pulled; on a button, held = full.
            let mut slow = if entry(map, r.held, Button::LT, &[Kind::Amount]).is_some_and(|e| e.job == Job::Slow) { r.analog.lt } else { 0.0 };
            if entry(map, r.held, Button::RT, &[Kind::Amount]).is_some_and(|e| e.job == Job::Slow) {
                slow = slow.max(r.analog.rt);
            }
            if map.iter().any(|e| e.mode == Mode::Pointer && e.layer == Layer::Base && e.job == Job::Slow && e.kind == Kind::While && r.held & pad::bit(e.button) != 0) {
                slow = 1.0;
            }
            // Frozen while the window switcher is open: a hovered thumbnail lights up and looks like a second selection.
            if !ptr.alt_held() && entry(map, r.held, Button::LeftStick, &[Kind::Amount]).is_some_and(|e| e.job == Job::MovePointer) {
                ptr.step(r.analog.left, slow, &feel, dt);
            }
            laps.mark("pointer move");
            if !wheel.is_open() && entry(map, r.held, Button::RightStick, &[Kind::Amount]).is_some_and(|e| e.job == Job::Scroll) {
                ptr.scroll(r.analog.right, slow, &feel, dt);
            }
            laps.mark("scroll");
            // Alt (switching windows) is held exactly as long as RT, or the shortcut button.
            let layer_held = live.layer_button().is_some_and(|l| r.held & pad::bit(l) != 0);
            let sc_held = r.held & pad::bit(buttons::SHORTCUT_BUTTON) != 0;
            if !layer_held && !sc_held {
                ptr.alt(false);
            }
            // RT + a right-stick flick: the mouse's back / forward buttons, once per flick (Emre, 10 Dec 2026: was Ctrl + Tab).
            let x = r.analog.right.0;
            if !layer_held || x.abs() < 0.3 {
                flicked = false;
            } else if !flicked && x.abs() > 0.7 {
                flicked = true;
                let side = if x < 0.0 { Side::Back } else { Side::Forward };
                if map.iter().any(|e| e.mode == Mode::Pointer && e.layer == Layer::Second && e.button == Button::RightStick && e.kind == Kind::Flick && e.job == Job::BackForward && e.side == Some(side)) {
                    let b = if side == Side::Back { synth::Button::Back } else { synth::Button::Forward };
                    ptr.button(b, true);
                    ptr.button(b, false);
                }
            }
            // Settings: which was used last, the stick (A clicks) or the D-pad (A chooses the highlighted row).
            let (lx, ly) = r.analog.left;
            if lx.abs().max(ly.abs()) > 0.25 {
                nav_last = Some(false);
            }
            if let Some((b, what, next)) = nav_rep {
                if !in_settings || r.held & pad::bit(b) == 0 {
                    nav_rep = None;
                } else if Instant::now() >= next {
                    settings_window::nav(what, 0.0);
                    nav_rep = Some((b, what, next + Duration::from_millis(120)));
                }
            }
            // The window switcher open and Windows not stepping it (its controller navigation turned off): the D-pad and
            // the left stick step it, one step per push, then repeating while held.
            let switching = ptr.alt_held() && !windows_steps;
            let (lx, ly) = r.analog.left;
            let dir = (switching && lx.hypot(ly) >= STICK_STEP.0).then(|| if lx.abs() > ly.abs() { if lx > 0.0 { Button::Right } else { Button::Left } } else if ly > 0.0 { Button::Up } else { Button::Down });
            match (dir, alt_stick) {
                (None, _) => alt_stick = None,
                (Some(d), Some((vk, next))) if arrow(d) == vk => {
                    if Instant::now() >= next {
                        synth::tap(vk);
                        p.buzz(pad::Buzz::Step);
                        alt_stick = Some((vk, Instant::now() + Duration::from_millis(SWITCH_REPEAT.1)));
                    }
                }
                (Some(d), _) => {
                    synth::tap(arrow(d));
                    p.buzz(pad::Buzz::Step);
                    alt_stick = Some((arrow(d), Instant::now() + Duration::from_millis(SWITCH_REPEAT.0)));
                }
            }
            // The quick actions wheel: RB held opens it (a fresh press only), the right stick picks, letting go does it.
            if wheel.is_open() {
                if r.held & pad::bit(Button::RB) == 0 {
                    if let Some(job) = wheel.fire() {
                        wheel_fire = Some((job, Instant::now() + Duration::from_millis(60)));
                    }
                } else if wheel.steer(r.analog.right) {
                    p.buzz(pad::Buzz::Tick);
                }
            }
            // Drag without holding: the mouse button is down though nothing holds it. The next press drops it (below).
            let dragging = ptr.left_held() && mirror == 0;
            // Buttons
            for b in pad::buttons(pressed) {
                if wheel.is_open() {
                    if b == Button::B {
                        wheel.cancel();
                        swallow |= pad::bit(b); // its own let-go job must not follow
                    }
                    continue;
                }
                // W28: Settings in front sees every press, so its controller map can flash it (it changes nothing).
                if in_settings {
                    settings_window::seen(&format!("{b:?}"));
                }
                // W26 "Find by pressing" and "Try it": the page gets the press (with what's held), nothing happens.
                if settings_window::capturing() {
                    let with = if sc_held && b != buttons::SHORTCUT_BUTTON { format!("{:?}+", buttons::SHORTCUT_BUTTON) } else if layer_held && Some(b) != live.layer_button() { format!("{:?}+", live.layer_button().unwrap_or(Button::RT)) } else { String::new() };
                    settings_window::press(&format!("{with}{b:?}"));
                    if sc_held {
                        swallow |= pad::bit(buttons::SHORTCUT_BUTTON);
                    }
                    continue;
                }
                if !in_settings && !layer_held && entry(map, r.held, b, &[Kind::While]).is_some_and(|e| e.job == Job::QuickWheel) {
                    wheel.open();
                    continue;
                }
                // Setup showing: the page gets each press as it is (which is yes, the fitting's dots, try A / B).
                if in_settings && settings_window::raw() {
                    settings_window::press(&format!("{b:?}"));
                    continue;
                }
                if switching && matches!(b, Button::Up | Button::Down | Button::Left | Button::Right) {
                    synth::tap(arrow(b));
                    p.buzz(pad::Buzz::Step);
                    repeat = Some((b, Instant::now() + Duration::from_millis(SWITCH_REPEAT.0), Job::Arrows));
                    continue;
                }
                // The window switcher open: the D-pad steps it (Windows itself, or Inlay above), never a shortcut.
                if ptr.alt_held() && matches!(b, Button::Up | Button::Down | Button::Left | Button::Right) {
                    continue;
                }
                // Holding the shortcut button and pressing another is a shortcut: its own tap (View: All windows) won't follow.
                if sc_held && b != buttons::SHORTCUT_BUTTON {
                    swallow |= pad::bit(buttons::SHORTCUT_BUTTON);
                }
                // Settings' own controls, whatever the map says (W26 §2): nobody can lock themselves out.
                if in_settings && !layer_held && !sc_held {
                    let what = match b {
                        Button::Up => Some("up"),
                        Button::Down => Some("down"),
                        Button::Left => Some("left"),
                        Button::Right => Some("right"),
                        Button::LB => Some("prev-tab"),
                        Button::RB => Some("next-tab"),
                        Button::B => Some("back"),
                        Button::X => Some("more"),
                        Button::Y => Some("helper"),
                        Button::A if nav_last == Some(true) => Some("choose"),
                        Button::A => Some("click"),
                        _ => None,
                    };
                    if what == Some("click") {
                        ptr.button(synth::Button::Left, true);
                        mirror |= pad::bit(b);
                        continue;
                    }
                    if let Some(what) = what {
                        settings_window::nav(what, 0.0);
                        if matches!(b, Button::Up | Button::Down | Button::Left | Button::Right) {
                            nav_last = Some(true);
                            nav_rep = Some((b, what, Instant::now() + Duration::from_millis(400)));
                        }
                        continue;
                    }
                }
                // LT pulled + D-pad: the pointer moves one step (one point of the screen's scaling) for small targets.
                if !layer_held && r.analog.lt >= NUDGE_LT && matches!(b, Button::Up | Button::Down | Button::Left | Button::Right) {
                    nudge_pointer(&mut ptr, b);
                    nudge = Some((b, Instant::now() + Duration::from_millis(NUDGE_REPEAT.0)));
                    continue;
                }
                if let Some(e) = entry(map, r.held, b, &[Kind::Hold]) {
                    holds.push((b, Instant::now(), e, false));
                    if e.layer == Layer::Second {
                        swallow |= pad::bit(b);
                    }
                }
                match entry(map, r.held, b, &[Kind::Press, Kind::Mirror]) {
                    Some(e) if e.job == Job::GrabWindow => {
                        swallow |= pad::bit(b);
                        match grab::lift(pointer::cursor()) {
                            Ok(g) => {
                                grab = Some(g);
                                ptr.release_all();
                                kept.release_all();
                                holds.clear();
                                mirror = 0;
                                repeat = None;
                                p.buzz(pad::Buzz::Lift);
                            }
                            Err(grab::Refused::Admin) => {
                                note(0);
                                p.buzz(pad::Buzz::No);
                            }
                            Err(grab::Refused::Nothing) => {}
                        }
                        break; // the rest of this pass's presses belong to the lifted window
                    }
                    Some(e) if e.kind == Kind::Mirror && live.custom(e.job).is_some() => {
                        fire(&e, b, &live, &mut ptr, &mut key, &mut kept);
                    }
                    Some(e) if e.kind == Kind::Mirror && e.job == Job::Click && dragging => swallow |= pad::bit(b), // this press only drops it
                    Some(e) if e.kind == Kind::Mirror && e.job == Job::Click => {
                        // Windows ignores made-up clicks on windows run as administrator: say so, never fail silently.
                        if synth::elevated(unsafe { WindowFromPoint(pointer::cursor()) }) {
                            note(0);
                            p.buzz(pad::Buzz::No);
                        }
                        ptr.button(synth::Button::Left, true);
                        mirror |= pad::bit(b);
                        drag = (settings::get().hold_click && !in_settings).then(|| (b, Instant::now(), false));
                    }
                    Some(e) => {
                        let again = fire(&e, b, &live, &mut ptr, &mut key, &mut kept);
                        if e.job == Job::FindPointer {
                            p.buzz(pad::Buzz::Find);
                        }
                        if e.layer != Layer::Base {
                            swallow |= pad::bit(b); // RT let go first: the button's own let-go job (Menu = Enter) must not follow
                        }
                        if e.job == Job::Arrows || again {
                            repeat = Some((b, Instant::now() + Duration::from_millis(400), e.job));
                        }
                    }
                    None => {}
                }
            }
            if dragging && drops(pressed) {
                ptr.button(synth::Button::Left, false);
                p.buzz(pad::Buzz::Drop);
            }
            if let Some(d) = drag.as_mut().filter(|d| !d.2 && mirror & pad::bit(d.0) != 0 && d.1.elapsed() >= Duration::from_millis(settings::HOLD_MS[settings::get().hold_time])) {
                d.2 = true;
                p.buzz(pad::Buzz::Lift);
            }
            laps.mark("presses");
            // Hold jobs whose time has come (W26): the hold slot at 0.5 s, a heavy action at 0.6 s.
            for h in holds.iter_mut().filter(|h| !h.3 && r.held & pad::bit(h.0) != 0 && h.1.elapsed() >= hold_wait(&h.2, &live)) {
                h.3 = true;
                fire(&h.2, h.0, &live, &mut ptr, &mut key, &mut kept);
                p.buzz(pad::Buzz::Tick);
                if h.2.layer == Layer::Shortcut {
                    swallow |= pad::bit(buttons::SHORTCUT_BUTTON);
                }
            }
            for b in pad::buttons(released) {
                // Settings' hold-to-confirm (Reset all) needs to know A was let go early.
                if in_settings && b == Button::A {
                    settings_window::nav("let-go", 0.0);
                }
                kept.release(b);
                let held_long = holds.iter().any(|h| h.0 == b && h.3);
                holds.retain(|h| h.0 != b);
                if mirror & pad::bit(b) != 0 {
                    mirror &= !pad::bit(b);
                    if !drag.take().is_some_and(|d| d.0 == b && d.2) {
                        ptr.button(synth::Button::Left, false);
                    }
                } else if held_long {
                    // its hold job ran: the tap job doesn't follow
                } else if let Some(e) = entry(map, r.held, b, &[Kind::Release]) {
                    fire(&e, b, &live, &mut ptr, &mut key, &mut kept);
                }
            }
            if let Some((b, next)) = nudge {
                if r.held & pad::bit(b) == 0 || r.analog.lt < NUDGE_LT {
                    nudge = None;
                } else if Instant::now() >= next {
                    nudge_pointer(&mut ptr, b);
                    nudge = Some((b, next + Duration::from_millis(NUDGE_REPEAT.1)));
                }
            }
            if let Some((b, next, j)) = repeat {
                if r.held & pad::bit(b) == 0 {
                    repeat = None;
                } else if Instant::now() >= next {
                    if j == Job::Arrows {
                        synth::tap(arrow(b));
                    } else {
                        once(j, b, &mut ptr, &mut key);
                    }
                    if ptr.alt_held() {
                        p.buzz(pad::Buzz::Step);
                    }
                    repeat = Some((b, next + Duration::from_millis(if ptr.alt_held() { SWITCH_REPEAT.1 } else if j == Job::Arrows { 33 } else { 120 }), j));
                }
            }
        }
        laps.mark("buttons and sticks");
        let rt = buttons::live().layer_button().map_or(0, pad::bit);
        key.hold(ptr.holding() || grab.is_some());
        let rt_jobs = on && !keyboard::is_open() && grab.is_none() && r.held & rt != 0;
        key.layer(rt_jobs);
        key.tick(keyboard::is_open());
        laps.mark("lit key");
        card.tick(rt_jobs, pressed & !rt != 0 || flicked || ptr.alt_held());
        let sc = pad::bit(buttons::SHORTCUT_BUTTON);
        sc_card.tick(on && !keyboard::is_open() && grab.is_none() && !rt_jobs && r.held & sc != 0, pressed & !sc != 0);
        if sc_card.up() {
            swallow |= sc; // you held it to read the card: letting go must not open All windows too
        }
        laps.mark("card");
        // Closed without doing anything when Inlay stops, the controller goes, the keyboard opens, a window is lifted
        // or Settings comes to the front.
        if wheel.is_open() && !(on && r.connected && !keyboard::is_open() && grab.is_none() && !in_settings) {
            wheel.cancel();
        }
        wheel.tick();
        if let Some((job, at)) = wheel_fire {
            if Instant::now() >= at {
                wheel_fire = None;
                if job == Job::SwitchWindow {
                    _ = synth::combo(job.keys().unwrap_or(&[])); // one Alt + Tab: back to the last window
                } else {
                    once(job, Button::RB, &mut ptr, &mut key);
                }
            }
        }
        overlay::Overlay::pump();
        laps.mark("messages");
        laps.done();
        // The screen dropping frames while the pointer moves (the arrow keeps going, the key waits): noted at most
        // once a second.
        let at = pointer::cursor();
        if (at.x, at.y) != (dwm.2.x, dwm.2.y) && dwm.1.elapsed() >= Duration::from_secs(1) {
            let f = log::dwm_frames();
            if f > dwm.0 && dwm.0 > 0 {
                log::note(&format!("screen dropped {} frames while the pointer moved (pointer {},{})", f - dwm.0, at.x, at.y));
            }
            (dwm.0, dwm.1) = (f, Instant::now());
        }
        // Anything going on: the controller, the pointer (also the user's own mouse: the key follows it), a window lifted,
        // or something waiting for its time.
        let stick = |(x, y): (f64, f64)| x.hypot(y) > 0.1;
        let moved = (at.x, at.y) != (dwm.2.x, dwm.2.y);
        if r.held | r.pressed | r.released != 0 || r.guide || stick(r.analog.left) || stick(r.analog.right) || r.analog.lt > 0.05 || r.analog.rt > 0.05
            || (on && moved) || on != ON.load(Relaxed) || grab.is_some() || wheel.is_open() || wheel_fire.is_some() || game_wait.is_some() || stick_wait.is_some() || !demo.is_empty()
        {
            busy = Instant::now();
        }
        nap = if check { steady::FAST } else { steady::pace(r.connected, !on, busy.elapsed() < steady::QUIET) };
        dwm.2 = at;
    }
}

thread_local! {
    static CHIP: RefCell<Option<Chip>> = const { RefCell::new(None) };
}

unsafe extern "system" fn wndproc(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    static TASKBAR: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    let taskbar = *TASKBAR.get_or_init(|| RegisterWindowMessageW("TaskbarCreated\0".encode_utf16().collect::<Vec<_>>().as_ptr()));
    match m {
        WM_NOTE => {
            CHIP.with_borrow_mut(|c| c.as_mut().map(|c| c.note(NOTES.get(w).copied().unwrap_or(&NAMED.lock().unwrap()), chord())));
            0
        }
        WM_AGAIN => {
            settings_window::open();
            0
        }
        WM_STATE => {
            thread_local!(static SHOWN: std::cell::Cell<State> = const { std::cell::Cell::new(State::On) });
            let s = state();
            // The chip only for a real change of state; a new colour (w = 1) just redraws the tray icon.
            let was = SHOWN.replace(s);
            if was != s {
                // Not for a controller program coming to the front or leaving it: Inlay just steps aside, quietly.
                if !matches!(s, State::Aside(_)) && !matches!(was, State::Aside(_)) {
                    CHIP.with_borrow_mut(|c| c.as_mut().map(|c| c.show(s, chord())));
                }
                tray::set(h, s, false);
                settings_window::on_changed(is_on());
            } else if w == 1 {
                tray::set(h, s, false);
            }
            0
        }
        tray::WM_TRAY => {
            let ev = l as u32 & 0xFFFF;
            if ev == WM_RBUTTONUP || ev == WM_LBUTTONUP {
                let app = games::last_app();
                match tray::menu(h, ON.load(Relaxed), settings::get().card, app.as_ref().map(|a| (a.name.as_str(), a.quiet))) {
                    tray::CMD_GAME => if let Some(a) = app { games::choose(&a.exe, Some(!a.quiet)) },
                    tray::CMD_SETTINGS => settings_window::open(),
                    tray::CMD_CARD => _ = settings::set("second-jobs-card", if settings::get().card { "off" } else { "on" }, true),
                    tray::CMD_TOGGLE => {
                        ON.fetch_xor(true, Relaxed);
                        changed();
                    }
                    tray::CMD_QUIT => leave(h),
                    _ => {}
                }
            }
            0
        }
        // The installer closing Inlay for an update, or Windows signing out: the same tidy way out as Quit.
        WM_ENDSESSION if w != 0 => leave(h),
        WM_CLOSE => leave(h),
        _ if m == taskbar => {
            tray::set(h, state(), true);
            0
        }
        _ => DefWindowProcW(h, m, w, l),
    }
}

/// Windows 11 puts programs with no window in front on "efficiency mode" (slower cores, timers left late), and the
/// timing log showed the input loop waking 40–100 ms late now and then: the pointer stuttered over the stream (Emre,
/// 10 Dec 2026). Inlay asks to keep normal speed and its timers; the loop does a few microseconds of work each pass.
fn no_efficiency_mode() {
    use windows_sys::Win32::System::Threading::*;
    let s = PROCESS_POWER_THROTTLING_STATE {
        Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
        ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION,
        StateMask: 0,
    };
    let ok = unsafe { SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, (&s as *const PROCESS_POWER_THROTTLING_STATE).cast(), size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32) };
    if ok == 0 {
        log::note("efficiency mode: Windows refused the opt-out");
    }
}

/// Out, tidily: the user's own arrow back, no dead icon in the tray.
fn leave(h: HWND) -> ! {
    steady::let_go();
    tray::remove(h);
    std::process::exit(0)
}

fn main() {
    no_efficiency_mode();
    if std::env::args().any(|a| a == "--put-back") {
        conflicts::put_all_back(); // the uninstaller, when the settings go too (installer/hooks.nsh)
        return;
    }
    if std::env::args().any(|a| a == "--door-check") {
        // Plays Ludock's part against the running Inlay; prints into the PowerShell window it was started from.
        unsafe { windows_sys::Win32::System::Console::AttachConsole(windows_sys::Win32::System::Console::ATTACH_PARENT_PROCESS) };
        std::process::exit(if door::check() { 0 } else { 1 });
    }
    if let Some(dir) = std::env::args().skip_while(|a| a != "--wheel-shots").nth(1) {
        settings::load();
        wheel::shots(&dir); // review pictures only, then out
        return;
    }
    if let Some(dir) = std::env::args().skip_while(|a| a != "--card-shots").nth(1) {
        settings::load();
        buttons::load();
        card::shots(&dir); // review pictures only, then out; runs beside a running Inlay
        return;
    }
    if let Some(dir) = std::env::args().skip_while(|a| a != "--key-shots").nth(1) {
        settings::load();
        litkey::shots(&dir); // review pictures only (W21), then out; runs beside a running Inlay
        return;
    }
    unsafe {
        // One Inlay at a time.
        let name: Vec<u16> = "Local\\InlayForWindows\0".encode_utf16().collect();
        // Started again after a crash: the old one may need a moment to be gone.
        let mut tries = if steady::after_crash() { 50 } else { 0 };
        loop {
            let one = CreateMutexW(std::ptr::null(), 0, name.as_ptr());
            if GetLastError() != ERROR_ALREADY_EXISTS {
                break;
            }
            if tries == 0 {
                let class: Vec<u16> = "InlayMain\0".encode_utf16().collect();
                let running = FindWindowW(class.as_ptr(), std::ptr::null());
                if !running.is_null() && !std::env::args().any(|a| a == startup::ARG) {
                    AllowSetForegroundWindow(ASFW_ANY); // this start has the right to come to the front; pass it on
                    PostMessageW(running, WM_AGAIN, 0, 0);
                }
                return;
            }
            tries -= 1;
            CloseHandle(one);
            std::thread::sleep(Duration::from_millis(100));
        }
        windows_sys::Win32::UI::HiDpi::SetProcessDpiAwarenessContext(windows_sys::Win32::UI::HiDpi::DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    settings::load();
    buttons::load();
    // Started with Windows: switched on only if the user chose that (off by default). Started by hand: on.
    ON.store((!startup::by_windows() || settings::get().start_on) && !steady::stay_off(), Relaxed);
    if startup::on() {
        std::thread::spawn(|| startup::set(true)); // older shortcuts lack the startup mark
    }
    // Should anything go wrong, on any thread, Inlay starts afresh (before 26 Dec 2026 it stayed in the tray and did
    // nothing).
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        default_hook(info);
        // Where, never what: a crash's own words could hold typed text.
        steady::start_again(&info.location().map_or("crash".into(), |l| format!("crash at {}:{}", l.file(), l.line())));
    }));
    // The tray icon and the chip have their own thread; the main thread belongs to the keyboard window (Tauri).
    std::thread::spawn(ui);
    keyboard::run(input);
}

/// The hidden main window: tray icon, chip, state changes.
fn ui() {
    true_pixels();
    unsafe {
        let inst = GetModuleHandleW(std::ptr::null());
        let class: Vec<u16> = "InlayMain\0".encode_utf16().collect();
        let wc = WNDCLASSW { lpfnWndProc: Some(wndproc), hInstance: inst, lpszClassName: class.as_ptr(), ..std::mem::zeroed() };
        RegisterClassW(&wc);
        // A hidden top-level window (not message-only, so it hears Explorer restart and re-adds the icon).
        let hwnd = CreateWindowExW(WS_EX_TOOLWINDOW, class.as_ptr(), std::ptr::null(), WS_POPUP, 0, 0, 0, 0, std::ptr::null_mut(), std::ptr::null_mut(), inst, std::ptr::null());
        UI.store(hwnd as isize, Relaxed);
        tray::set(hwnd, State::On, true);
        CHIP.with_borrow_mut(|c| {
            let mut chip = Chip::new();
            chip.show(State::On, chord());
            *c = Some(chip);
        });

        // Messages; a frame each screen refresh only while the chip moves.
        let mut msg: MSG = std::mem::zeroed();
        loop {
            let wait = CHIP.with_borrow(|c| c.as_ref().and_then(|c| c.wait()));
            match wait {
                Some(d) => {
                    if d.is_zero() {
                        windows_sys::Win32::Graphics::Dwm::DwmFlush();
                    } else {
                        MsgWaitForMultipleObjects(0, std::ptr::null(), 0, d.as_millis() as u32, QS_ALLINPUT);
                    }
                    while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                        if msg.message == WM_QUIT {
                            return;
                        }
                        DispatchMessageW(&msg);
                    }
                    CHIP.with_borrow_mut(|c| c.as_mut().map(|c| c.tick()));
                }
                None => {
                    if GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) <= 0 {
                        return;
                    }
                    DispatchMessageW(&msg);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_press_drops_what_is_carried() {
        assert!([Button::A, Button::B, Button::X, Button::Y, Button::Menu, Button::View, Button::RB].into_iter().all(|b| drops(pad::bit(b))));
        assert!(!drops(pad::bit(Button::LT) | pad::bit(Button::RT) | pad::bit(Button::Up)) && !drops(0));
    }
}
