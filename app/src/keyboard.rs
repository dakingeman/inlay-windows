//! The keyboard window (design hand-over §4): a WebView2 page in a window that never takes the focus. The page
//! draws the keys and decides what a job types; Rust owns the controller, the placement and the sending.
//! Tauri runs on the main thread; everything here may be called from the input thread.
use crate::jobs::{self, Mode};
use crate::synth;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use windows_sys::Win32::Foundation::{POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// How WebView2 starts, the same for both windows (they share its processes). The first line is wry's own default. The
/// rest keeps it offline: left alone it connects to Microsoft by itself (seen 27 Dec 2026), and Inlay never goes online.
/// Every name is unfindable, and a dead proxy catches what goes to a bare address. The pages come from inside the exe.
pub const BROWSER: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required \
    --disable-background-networking --disable-component-update --disable-domain-reliability --disable-sync --no-pings \
    --host-resolver-rules=\"MAP * ~NOTFOUND , EXCLUDE tauri.localhost , EXCLUDE ipc.localhost\" --proxy-server=127.0.0.1:9 --proxy-bypass-list=*.localhost";

static APP: OnceLock<AppHandle> = OnceLock::new();
static OPEN: AtomicBool = AtomicBool::new(false);
static TYPING: OnceLock<Mutex<Sender<Out>>> = OnceLock::new();

/// The window in logical pixels: the panel (10 columns of 72; the tool strip of 26, then four rows of 31, 4 between;
/// 10 padding; Android's floating TV panel) plus room round it for the open motion and the shadow.
pub const PANEL: (f64, f64) = (740.0, 186.0);
/// L3 cycles the size (Android: 1, 1.2, 1.4).
const SIZES: [f64; 3] = [1.0, 1.2, 1.4];
fn size() -> f64 {
    SIZES[crate::settings::get().kb_size]
}
const ROOM: f64 = 24.0;
/// Clear of the screen's edge.
const MARGIN: f64 = 24.0;

enum Out {
    Text(String),
    Key(u16),
    Combo(Vec<u16>),
}

pub fn is_open() -> bool {
    OPEN.load(Relaxed)
}

/// Tauri, once it runs (for other windows: Settings).
pub fn app() -> Option<&'static AppHandle> {
    APP.get()
}

/// The keyboard window's handle (it always exists, hidden or not).
pub fn window_handle() -> Option<isize> {
    // Asked once: every question to Tauri waits for the main thread, and the input loop asks while the keyboard moves.
    static H: OnceLock<isize> = OnceLock::new();
    if let Some(&h) = H.get() {
        return Some(h);
    }
    let h = window()?.hwnd().ok()?.0 as isize;
    Some(*H.get_or_init(|| h))
}

/// Where the keyboard window is now, in real pixels.
fn window_rect() -> Option<RECT> {
    let mut r: RECT = unsafe { std::mem::zeroed() };
    (unsafe { GetWindowRect(window_handle()? as _, &mut r) } != 0).then_some(r)
}

fn window() -> Option<WebviewWindow> {
    APP.get()?.get_webview_window("keys")
}

/// The keyboard has been on screen at least once.
static SHOWN: AtomicBool = AtomicBool::new(false);

/// Asks WebView2 to give memory back while hidden, normal again when shown (probe 1: 23 MB instead of 72 hidden).
fn memory_low(w: &WebviewWindow, low: bool) {
    let _ = w.with_webview(move |wv| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::*;
        use windows::core::Interface;
        let ctl = wv.controller();
        if !low {
            let _ = ctl.SetIsVisible(true); // wakes a sleeping page by itself
        }
        if let Ok(c) = ctl.CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_19>()) {
            let _ = c.SetMemoryUsageTargetLevel(if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
            if low && SHOWN.load(Relaxed) && std::env::var("INLAY_NO_SLEEP").is_err() {
                // Hidden: the page sleeps outright (only allowed while marked not visible). Never before it was first
                // shown: a page put to sleep then stayed invisible when it opened.
                let _ = ctl.SetIsVisible(false);
                let _ = c.TrySuspend(None::<&ICoreWebView2TrySuspendCompletedHandler>);
            }
        }
    });
}

/// WebView2 draws the keyboard in programs of its own. Should one of those crash, the keyboard would open empty from then
/// on: Inlay starts afresh instead (a second or two).
fn watch_page(w: &WebviewWindow) {
    let _ = w.with_webview(|wv| unsafe {
        use webview2_com::{Microsoft::Web::WebView2::Win32::*, ProcessFailedEventHandler};
        let Ok(c) = wv.controller().CoreWebView2() else { return };
        let gone = ProcessFailedEventHandler::create(Box::new(|_, e| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(e) = e {
                e.ProcessFailedKind(&mut kind)?;
            }
            // The others (graphics, helpers) WebView2 starts again by itself.
            if [COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED, COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED].contains(&kind) {
                crate::steady::start_again("the keyboard's page crashed");
            }
            crate::log::note(&format!("a WebView2 helper stopped (kind {})", kind.0));
            Ok(())
        }));
        let mut token = Default::default();
        let _ = c.add_ProcessFailed(&gone, &mut token);
    });
}

/// Where the text cursor is, from the focus watcher (most apps only report it through accessibility), for the window
/// it belongs to.
pub static CARET: Mutex<Option<(isize, POINT)>> = Mutex::new(None);

/// Where the text goes: the caret if the app in front reports one, else the pointer.
fn typing_spot() -> POINT {
    unsafe {
        let mut g: GUITHREADINFO = std::mem::zeroed();
        g.cbSize = size_of::<GUITHREADINFO>() as u32;
        if GetGUIThreadInfo(0, &mut g) != 0 && !g.hwndCaret.is_null() {
            let mut p = POINT { x: g.rcCaret.left, y: g.rcCaret.bottom };
            windows_sys::Win32::Graphics::Gdi::ClientToScreen(g.hwndCaret, &mut p);
            return p;
        }
        if let Some((w, p)) = *CARET.lock().unwrap() {
            if w == GetForegroundWindow() as isize {
                return p;
            }
        }
        crate::pointer::cursor()
    }
}

/// The screen a point is on: its top-left corner (its name in settings.ini: handles change with every start), the area free of taskbars, and logical-to-real pixels (Windows' scale × the
/// keyboard size).
fn screen(spot: POINT) -> ([i32; 2], RECT, f64) {
    unsafe {
        let m = MonitorFromPoint(spot, MONITOR_DEFAULTTONEAREST);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(m, &mut mi);
        let (mut dx, mut dy) = (96, 96);
        GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        // Some set-ups (auto-hide, Windhawk) let the taskbar cover the "free" area: stay clear of it anyway.
        let mut work = mi.rcWork;
        for class in ["Shell_TrayWnd\0", "Shell_SecondaryTrayWnd\0"] {
            let name: Vec<u16> = class.encode_utf16().collect();
            let mut h = FindWindowExW(std::ptr::null_mut(), std::ptr::null_mut(), name.as_ptr(), std::ptr::null());
            while !h.is_null() {
                let mut t: RECT = std::mem::zeroed();
                if IsWindowVisible(h) != 0 && GetWindowRect(h, &mut t) != 0 && MonitorFromWindow(h, MONITOR_DEFAULTTONULL) == m {
                    let mid = (mi.rcMonitor.top + mi.rcMonitor.bottom) / 2;
                    if t.right - t.left > t.bottom - t.top {
                        if t.top > mid { work.bottom = work.bottom.min(t.top) } else { work.top = work.top.max(t.bottom) }
                    }
                }
                h = FindWindowExW(std::ptr::null_mut(), h, name.as_ptr(), std::ptr::null());
            }
        }
        ([mi.rcMonitor.left, mi.rcMonitor.top], work, dx as f64 / 96.0 * size())
    }
}

/// The window's size in real pixels, and where it sits docked at the bottom or the top of the free area.
fn docked(work: RECT, scale: f64) -> ((f64, f64), f64, f64) {
    let size = (((PANEL.0 + 2.0 * ROOM) * scale).round(), ((PANEL.1 + 2.0 * ROOM) * scale).round());
    let bottom = work.bottom as f64 - (MARGIN - ROOM) * scale - size.1;
    let top = work.top as f64 + (MARGIN - ROOM) * scale;
    (size, bottom, top)
}

/// While moving by hand: the window's top-left in real pixels (kept fractional so slow moves still move).
static MOVING: Mutex<Option<(f64, f64)>> = Mutex::new(None);

/// Opens on the half of the screen away from where you type (W12-A), centred across it.
pub fn open() {
    let Some(w) = window() else { return };
    if OPEN.swap(true, Relaxed) {
        return;
    }
    *SENT.lock().unwrap() = Some(std::time::Instant::now()); // test timing: how long until the page has drawn it
    let low = place(&w);
    memory_low(&w, false);
    SHOWN.store(true, Relaxed);
    // Shown without activating: over Inlay's own Settings, Windows would let a plain show take the focus (same
    // program), and the letters would land in the keyboard instead of the search box.
    match w.hwnd() {
        Ok(h) => unsafe {
            use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
            ShowWindow(h.0 as _, SW_SHOWNOACTIVATE);
        },
        Err(_) => _ = w.show(),
    }
    let _ = w.emit("open", serde_json::json!({ "badges": badges(), "low": low, "size": size(), "look": crate::settings::look(), "timing": std::env::var("INLAY_TIMING").is_ok() }));
}

/// L3: the next size, placed again on the same side of the text.
pub fn cycle_size() {
    set_size((crate::settings::get().kb_size + 1) % SIZES.len());
}

/// Settings › Look changed: the open (or next) keyboard draws itself again.
pub fn look_changed() {
    if let Some(w) = window() {
        let _ = w.emit("look", crate::settings::look());
    }
}

/// A size from Settings or L3: saved, and the open keyboard follows at once.
pub fn set_size(i: usize) {
    crate::settings::set("keyboard-size", &i.to_string(), true);
    let Some(w) = window() else { return };
    if is_open() {
        let _ = w.emit("size", size());
        place(&w);
    }
}

/// Sizes and places the window; true when it sits low (the text is in the top half).
fn place(w: &WebviewWindow) -> bool {
    *MOVING.lock().unwrap() = None; // a move cut short (closed, resized) starts afresh from where the window is
    let spot = typing_spot();
    let (m, work, scale) = screen(spot);
    let ((ww, wh), bottom, top) = docked(work, scale);
    let (fw, fh) = ((work.right - work.left) as f64, (work.bottom - work.top) as f64);
    let (x, y, low) = match crate::settings::get().kb_spots.iter().flatten().find(|s| s[..2] == m) {
        // Put there by hand on this screen: same place (kept inside the free area). At an edge the share is 0 or 1, so it
        // stays at that edge in every size.
        Some(s) => {
            let (cx, cy) = (s[2] as f64 / 1000.0, s[3] as f64 / 1000.0);
            let x = (work.left as f64 + cx * fw - ww / 2.0).clamp(work.left as f64 - ROOM * scale, work.right as f64 + ROOM * scale - ww);
            let y = (work.top as f64 + cy * fh - wh / 2.0).clamp(top, bottom);
            (x, y, cy >= 0.5)
        }
        None => {
            let low = spot.y < (work.top + work.bottom) / 2;
            ((work.left + work.right) as f64 / 2.0 - ww / 2.0, if low { bottom } else { top }, low)
        }
    };
    let (y, low) = clear_of_panel(x, y, low, ww, wh, top, bottom);
    // Position first: arriving on a screen with another scale resizes the window, so the size goes last.
    let _ = w.set_position(PhysicalPosition::new(x.round() as i32, y.round() as i32));
    let _ = w.set_size(PhysicalSize::new(ww as u32, wh as u32));
    low
}

/// Windows' own panels (Start, Search) sit above every program's always-on-top window, and only UIAccess programs
/// can draw over them (ruled out, 4 Dec 2026). So with one in front the keyboard goes to whichever of top or bottom
/// it overlaps least (Emre, 10 Dec 2026: RT + ↑ put it half behind Start). Its rect is logged, to check the rule.
fn clear_of_panel(x: f64, y: f64, low: bool, ww: f64, wh: f64, top: f64, bottom: f64) -> (f64, bool) {
    let fg = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    let exe = crate::games::exe_of(fg).unwrap_or_default();
    if !matches!(exe.rsplit('\\').next(), Some("startmenuexperiencehost.exe" | "searchhost.exe" | "searchapp.exe")) {
        return (y, low);
    }
    let r = crate::grab::frame(fg);
    let over = |y: f64| {
        let w = (x + ww).min(r.right as f64) - x.max(r.left as f64);
        let h = (y + wh).min(r.bottom as f64) - y.max(r.top as f64);
        w.max(0.0) * h.max(0.0)
    };
    let (best, low) = if over(top) < over(bottom) { (top, false) } else if over(bottom) < over(top) { (bottom, true) } else { (y, low) };
    crate::log::note(&format!("keyboard: Windows panel in front at ({},{})-({},{}); keyboard {} ({:.0} of {:.0} px² under it)",
        r.left, r.top, r.right, r.bottom, if low { "low" } else { "high" }, over(best), ww * wh));
    (best, low)
}

/// The keyboard window's real pixels per logical pixel (Windows' scale for its screen).
pub fn scale() -> f64 {
    let dpi = window_handle().map_or(0, |h| unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForWindow(h as _) });
    if dpi == 0 { 1.0 } else { dpi as f64 / 96.0 }
}

/// RT + left stick: moves the keyboard freely (real pixels), kept inside the screen it is on.
pub fn nudge(dx: f64, dy: f64) {
    let (Some(w), Some(r)) = (window(), window_rect()) else { return };
    let mut moving = MOVING.lock().unwrap();
    let (x, y) = moving.unwrap_or((r.left as f64, r.top as f64));
    let (ww, wh) = ((r.right - r.left) as f64, (r.bottom - r.top) as f64);
    let centre = POINT { x: (x + ww / 2.0) as i32, y: (y + wh / 2.0) as i32 };
    let (_, work, scale) = screen(centre);
    let room = ROOM * scale;
    let nx = (x + dx).clamp(work.left as f64 - room, work.right as f64 + room - ww);
    let ny = (y + dy).clamp(work.top as f64 - room, work.bottom as f64 + room - wh);
    *moving = Some((nx, ny));
    move_to(&w, nx, ny);
}

/// Moves the shown window; WebView2 is told, or it keeps drawing where the window was. Only the newest place counts: on a
/// slow PC the moves would queue up on the main thread and the keyboard trail behind the stick.
fn move_to(w: &WebviewWindow, x: f64, y: f64) {
    static NEXT: Mutex<Option<(i32, i32)>> = Mutex::new(None);
    if NEXT.lock().unwrap().replace((x.round() as i32, y.round() as i32)).is_some() {
        return; // one is on its way already and takes this place along
    }
    let Some(h) = window_handle() else { return };
    let sent = w.with_webview(move |wv| unsafe {
        let Some((x, y)) = NEXT.lock().unwrap().take() else { return };
        SetWindowPos(h as _, std::ptr::null_mut(), x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        let _ = wv.controller().NotifyParentWindowPositionChanged();
    });
    if sent.is_err() {
        NEXT.lock().unwrap().take();
    }
}

/// Let go after moving: within the Settings snap distance (settings::SNAPS) of the top or bottom it springs to that edge (W12-A); the spot is remembered for this
/// screen.
pub fn let_go() {
    let Some((x, y)) = MOVING.lock().unwrap().take() else { return };
    let (Some(w), Some(r)) = (window(), window_rect()) else { return };
    let (ww, wh) = ((r.right - r.left) as f64, (r.bottom - r.top) as f64);
    let (m, work, scale) = screen(POINT { x: (x + ww / 2.0) as i32, y: (y + wh / 2.0) as i32 });
    let (_, bottom, top) = docked(work, scale);
    let fh = (work.bottom - work.top) as f64;
    let band = fh * crate::settings::SNAPS[crate::settings::get().snap].1;
    let to = if y + wh - ROOM * scale > work.bottom as f64 - band { bottom } else if y + ROOM * scale < work.top as f64 + band { top } else { y };
    let cx = (x + ww / 2.0 - work.left as f64) / (work.right - work.left) as f64;
    let cy = if to >= bottom { 1.0 } else if to <= top { 0.0 } else { (to + wh / 2.0 - work.top as f64) / fh };
    crate::settings::keyboard_left(m, cx, cy);
    let _ = w.emit("side", cy >= 0.5);
    std::thread::spawn(move || {
        crate::settings::save_spots(); // written here, so the input loop never waits for the disk
        // A small spring: ease out with a slight overshoot, about 180 ms. Taken hold of again, or closed: it stops there.
        let began = std::time::Instant::now();
        let mut t = 0.0;
        while to != y && t < 1.0 && is_open() && MOVING.lock().unwrap().is_none() {
            t = (began.elapsed().as_secs_f64() / 0.18).min(1.0);
            move_to(&w, x, y + (to - y) * spring(t));
            std::thread::sleep(std::time::Duration::from_millis(8));
        }
    });
}

fn spring(t: f64) -> f64 {
    1.0 + 2.2 * (t - 1.0).powi(3) + 1.2 * (t - 1.0).powi(2)
}

/// Counts closes, so a late check only acts for the close that armed it.
static CLOSES: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
/// How long the page gets to play the close motion and answer `closed` before Inlay hides the window itself.
const CLOSE_GRACE: std::time::Duration = std::time::Duration::from_secs(1);

/// The page plays the close motion, then calls `closed`. Should it never answer, Inlay hides the window itself: a
/// shown keyboard window with its panel faded out is invisible but still catches clicks (7 Dec 2026: other apps'
/// title bars on the upper screen stopped answering until Inlay quit).
pub fn close() {
    if OPEN.swap(false, Relaxed) {
        if let Some(w) = window() {
            let _ = w.emit("close", ());
        }
        let n = CLOSES.fetch_add(1, Relaxed) + 1;
        std::thread::spawn(move || {
            std::thread::sleep(CLOSE_GRACE);
            if CLOSES.load(Relaxed) == n && !OPEN.load(Relaxed) {
                if let Some(r) = hide() {
                    crate::log::note(&format!("keyboard: the page never finished closing; hidden by Inlay at ({},{})-({},{})", r.left, r.top, r.right, r.bottom));
                }
            }
        });
    }
}

/// Gone at once, no motion (Ludock's panel is opening and takes a still of the screen next; door.rs). Any thread.
pub fn hide_now() {
    if OPEN.swap(false, Relaxed) {
        CLOSES.fetch_add(1, Relaxed); // a pending late check stands down
        if let Some(w) = window() {
            let _ = w.emit("close", ()); // the page resets; its `closed` later finds the window hidden already
        }
        hide();
    }
}

/// Hides the keyboard window and gives memory back; where it was if it was still on screen.
fn hide() -> Option<RECT> {
    let w = window()?;
    let h = w.hwnd().ok()?.0 as windows_sys::Win32::Foundation::HWND;
    let mut r: RECT = unsafe { std::mem::zeroed() };
    let shown = unsafe { IsWindowVisible(h) != 0 && GetWindowRect(h, &mut r) != 0 };
    if shown {
        // Shown with ShowWindow (open), so hidden with it: Tauri still thinks the window is hidden and its hide()
        // does nothing (7 Dec 2026: the keyboard stayed on screen, see-through, from its first opening on).
        unsafe { ShowWindow(h, SW_HIDE) };
        memory_low(&w, true);
    }
    shown.then_some(r)
}

/// Test timing (INLAY_TIMING=file): when the last job left, for the page's "painted" reply.
static SENT: Mutex<Option<std::time::Instant>> = Mutex::new(None);

/// A job for the page (it knows which key is highlighted and what that types).
pub fn job(name: &str) {
    *SENT.lock().unwrap() = Some(std::time::Instant::now());
    if let Some(w) = window() {
        let _ = w.emit("job", name);
    }
}

/// Which button does what on the keyboard, from the one map, for the badges on the keys.
fn badges() -> serde_json::Value {
    let mut m = serde_json::Map::new();
    for e in jobs::DEFAULT.iter().filter(|e| e.mode == Mode::Keyboard && e.layer == jobs::Layer::Base) {
        m.entry(format!("{:?}", e.job)).or_insert_with(|| e.button.label().into());
    }
    serde_json::Value::Object(m)
}

/// Sends one thing at a time, LETTER_GAP_MS apart (probe 2), so the input loop never waits on typing.
fn typist() -> Sender<Out> {
    let (tx, rx) = channel::<Out>();
    std::thread::spawn(move || {
        crate::true_pixels();
        for s in rx {
            // Hard rule: nothing is sent once a game is in front or Inlay is off, even if it was already queued.
            if !crate::ON.load(Relaxed) || crate::PAUSED.load(Relaxed) {
                continue;
            }
            let front = unsafe { GetForegroundWindow() };
            if synth::elevated(front) {
                // Windows drops made-up input to administrator windows: say so, honestly, instead.
                job("admin");
                continue;
            }
            match s {
                Out::Text(t) => _ = synth::unicode(&t),
                Out::Key(vk) => _ = synth::tap(vk),
                Out::Combo(v) => {
                    if v.first() == Some(&VK_LWIN) {
                        crate::winkb::panel_asked(); // clipboard history: Windows' panel was wanted, leave it be
                    }
                    _ = synth::combo(&v)
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(synth::LETTER_GAP_MS));
        }
    });
    tx
}

fn queue(s: Out) {
    if let Some(t) = TYPING.get() {
        let _ = t.lock().unwrap().send(s);
    }
}

/// The page has drawn the last job (two animation frames later): log how long that took, if asked to.
#[tauri::command]
fn painted(audio: String) {
    if let (Ok(path), Some(t)) = (std::env::var("INLAY_TIMING"), SENT.lock().unwrap().take()) {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(f, "{:.1} {audio}", t.elapsed().as_secs_f64() * 1000.0);
        }
    }
}

#[tauri::command]
fn type_text(text: String) {
    queue(Out::Text(text));
}

/// Named keys the page may press.
#[tauri::command]
fn press(key: String) {
    let s = match key.as_str() {
        "Backspace" => Out::Key(VK_BACK),
        "Enter" => Out::Key(VK_RETURN),
        "Left" => Out::Key(VK_LEFT),
        "Right" => Out::Key(VK_RIGHT),
        "Up" => Out::Key(VK_UP),
        "Down" => Out::Key(VK_DOWN),
        "WordLeft" => Out::Combo(vec![VK_CONTROL, VK_LEFT]),
        "WordRight" => Out::Combo(vec![VK_CONTROL, VK_RIGHT]),
        // Select mode: the same moves with Shift held.
        "ShiftLeft" => Out::Combo(vec![VK_SHIFT, VK_LEFT]),
        "ShiftRight" => Out::Combo(vec![VK_SHIFT, VK_RIGHT]),
        "ShiftUp" => Out::Combo(vec![VK_SHIFT, VK_UP]),
        "ShiftDown" => Out::Combo(vec![VK_SHIFT, VK_DOWN]),
        "ShiftWordLeft" => Out::Combo(vec![VK_CONTROL, VK_SHIFT, VK_LEFT]),
        "ShiftWordRight" => Out::Combo(vec![VK_CONTROL, VK_SHIFT, VK_RIGHT]),
        "Undo" => Out::Combo(vec![VK_CONTROL, 'Z' as u16]),
        "Cut" => Out::Combo(vec![VK_CONTROL, 'X' as u16]),
        "Copy" => Out::Combo(vec![VK_CONTROL, 'C' as u16]),
        "Paste" => Out::Combo(vec![VK_CONTROL, 'V' as u16]),
        "SelectAll" => Out::Combo(vec![VK_CONTROL, 'A' as u16]),
        // Windows' own clipboard history.
        "Clipboard" => Out::Combo(vec![VK_LWIN, 'V' as u16]),
        _ => return,
    };
    queue(s);
}

/// The page asks to close (B, or a click on its close key).
#[tauri::command]
fn close_keyboard() {
    close();
}

/// The close motion has finished: hide and give memory back.
#[tauri::command]
fn closed() {
    if !OPEN.load(Relaxed) {
        hide();
    }
}

/// Runs Tauri on this (the main) thread; `then` starts once the keyboard window exists.
pub fn run(then: fn()) {
    TYPING.get_or_init(|| Mutex::new(typist()));
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            type_text, press, close_keyboard, closed, painted,
            crate::settings_window::settings_state, crate::settings_window::settings_set, crate::lookcode::settings_look_code,
            crate::settings_window::settings_ready, crate::settings_window::settings_close, crate::settings_window::settings_min, crate::settings_window::settings_raw, crate::settings_window::settings_check, crate::settings_window::settings_buzz, crate::conflicts::settings_conflicts, crate::conflicts::settings_fix, crate::conflicts::settings_unfix,
            crate::settings_window::buttons_apply, crate::settings_window::buttons_reset_all, crate::settings_window::buttons_restore, crate::settings_window::buttons_keys,
            crate::settings_window::buttons_listens, crate::settings_window::buttons_programs, crate::settings_window::settings_capture, crate::settings_window::settings_test, crate::settings_window::settings_open_pointer, crate::settings_window::settings_keyboard
        ])
        .setup(move |app| {
            APP.set(app.handle().clone()).ok();
            let w = WebviewWindowBuilder::new(app, "keys", WebviewUrl::App("index.html".into()))
                .title("Inlay keyboard")
                .additional_browser_args(BROWSER)
                .inner_size(PANEL.0 + 2.0 * ROOM, PANEL.1 + 2.0 * ROOM)
                .resizable(false)
                .decorations(false)
                .transparent(true)
                .shadow(false)
                .always_on_top(true)
                .focusable(false)
                .skip_taskbar(true)
                .visible(false)
                .build()?;
            memory_low(&w, true);
            watch_page(&w);
            std::thread::spawn(then);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("keyboard window")
        // The keyboard is only hidden, never closed: Inlay keeps running from the tray.
        .run(|_, e| {
            if let tauri::RunEvent::ExitRequested { api, code: None, .. } = e {
                api.prevent_exit();
            }
        });
}
