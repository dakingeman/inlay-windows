//! The Settings window (design hand-over §7, W15): a normal window with its own page, made when opened and destroyed
//! when closed, so it costs nothing the rest of the time. The page shows and changes `settings`; while it is in front
//! the controller moves its focus (the input loop sends `nav` events) instead of the pointer.
use crate::buttons::{self, Act, Set, Slot};
use crate::jobs::{self, How, Layer, Mode};
use crate::settings;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU8, Ordering::Relaxed};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

const LABEL: &str = "settings";
/// The window's handle while it exists (0 = closed), for the input loop's "is it in front" check.
static HWND: AtomicIsize = AtomicIsize::new(0);
/// The first-run setup is showing: every controller press goes to the page as it is (`press` events), no clicks.
static RAW: AtomicBool = AtomicBool::new(false);

/// Opens Settings, or brings it to the front if it is open. Safe from any thread.
pub fn open() {
    show("settings.html", false);
}

/// Opens the first-run setup (design hand-over §6) in the Settings window.
pub fn open_setup() {
    show("settings.html#setup", true);
}

fn show(page: &'static str, setup: bool) {
    let Some(app) = crate::keyboard::app() else { return };
    let a = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(w) = a.get_webview_window(LABEL) {
            if setup {
                let _ = w.emit("setup", ());
            }
            let _ = w.unminimize();
            let _ = w.set_focus();
            return;
        }
        let built = WebviewWindowBuilder::new(&a, LABEL, WebviewUrl::App(page.into()))
            .title("Inlay Settings")
            .additional_browser_args(crate::keyboard::BROWSER)
            .inner_size(SIZE.0, SIZE.1)
            .min_inner_size(560.0, 440.0) // fits a 1366 × 768 laptop at 125 % (W18 §2)
            .theme(Some(tauri::Theme::Dark))
            .background_color(tauri::window::Color(14, 14, 16, 255))
            .center()
            .visible(false) // shown by the page once drawn: no white flash
            .build();
        match built {
            Ok(w) => {
                if let Ok(h) = w.hwnd() {
                    HWND.store(h.0 as isize, Relaxed);
                    *WAS.lock().unwrap() = None;
                    place(h.0 as _);
                    // W18 §7: Windows' own title bar, its colour the page's background so the two read as one.
                    let colour: u32 = 0x000D0B0B; // #0B0B0D as 0x00BBGGRR
                    unsafe {
                        windows_sys::Win32::Graphics::Dwm::DwmSetWindowAttribute(h.0 as _, windows_sys::Win32::Graphics::Dwm::DWMWA_CAPTION_COLOR as u32, (&colour as *const u32).cast(), 4);
                    }
                }
                w.on_window_event(|e| match e {
                    tauri::WindowEvent::CloseRequested { .. } => remember(HWND.load(Relaxed) as _),
                    tauri::WindowEvent::Destroyed => {
                        HWND.store(0, Relaxed);
                        TEST.store(false, Relaxed);
                        CAPTURE.store(false, Relaxed);
                        // Closed during setup: drop anything only being tried (a trial speed lives in memory until saved).
                        if RAW.swap(false, Relaxed) {
                            settings::load();
                        }
                    }
                    _ => {}
                });
            }
            Err(e) => crate::log::note(&format!("Settings window not made: {e}")),
        }
    });
}

/// The page's size when it isn't maximised and has never been sized by hand (W38: room for the side list, the rows and the
/// picture beside them).
const SIZE: (f64, f64) = (1280.0, 820.0);

use windows_sys::Win32::Foundation::{HWND as Hwnd, POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// Where the window was before setup grew it (restored after setup, and remembered instead of setup's size).
static WAS: std::sync::Mutex<Option<RECT>> = std::sync::Mutex::new(None);
/// Show it maximised: the first time ever (the previews want the room, Emre 5 Dec), or when it was closed maximised.
static MAX: AtomicBool = AtomicBool::new(false);

fn work(m: HMONITOR) -> RECT {
    let mut i: MONITORINFO = unsafe { std::mem::zeroed() };
    i.cbSize = size_of::<MONITORINFO>() as u32;
    unsafe { GetMonitorInfoW(m, &mut i) };
    i.rcWork
}

/// W18 §2: where it was left, if that screen is still there and the box still fits on it; else `SIZE`, shrunk to
/// 90 % of the free area of the screen the pointer is on, centred there. The window is still hidden: no jump.
fn place(h: Hwnd) {
    const FLAGS: SET_WINDOW_POS_FLAGS = SWP_NOZORDER | SWP_NOACTIVATE;
    unsafe {
        if let Some([l, t, r, b]) = settings::get().settings_window {
            let m = MonitorFromRect(&RECT { left: l, top: t, right: r, bottom: b }, MONITOR_DEFAULTTONULL);
            let w = work(m);
            if !m.is_null() && r - l <= w.right - w.left && b - t <= w.bottom - w.top {
                // Onto that screen first, so its scaling applies before the size is set.
                SetWindowPos(h, std::ptr::null_mut(), l, t, 0, 0, FLAGS | SWP_NOSIZE);
                SetWindowPos(h, std::ptr::null_mut(), l, t, r - l, b - t, FLAGS);
                MAX.store(settings::get().settings_max, Relaxed);
                return;
            }
        }
        // Never opened before: full screen, with the box below as its restored size. Check mode sizes it itself.
        MAX.store(std::env::var("INLAY_CHECK").is_err(), Relaxed);
        let mut p = POINT { x: 0, y: 0 };
        GetCursorPos(&mut p);
        let w = work(MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST));
        SetWindowPos(h, std::ptr::null_mut(), w.left, w.top, 0, 0, FLAGS | SWP_NOSIZE);
        let s = windows_sys::Win32::UI::HiDpi::GetDpiForWindow(h) as f64 / 96.0;
        let (mut wr, mut cr) = (std::mem::zeroed::<RECT>(), std::mem::zeroed::<RECT>());
        GetWindowRect(h, &mut wr);
        GetClientRect(h, &mut cr);
        // The frame (title bar, borders) on top of the page's own size.
        let (fx, fy) = (wr.right - wr.left - cr.right, wr.bottom - wr.top - cr.bottom);
        let (ww, wh) = (w.right - w.left, w.bottom - w.top);
        let x = ((SIZE.0 * s) as i32 + fx).min(ww * 9 / 10);
        let y = ((SIZE.1 * s) as i32 + fy).min(wh * 9 / 10);
        SetWindowPos(h, std::ptr::null_mut(), w.left + (ww - x) / 2, w.top + (wh - y) / 2, x, y, FLAGS);
    }
}

/// The window is closing: keep its place for next time (setup's big size never counts; maximised or minimised keeps
/// the last normal place).
fn remember(h: Hwnd) {
    if h.is_null() {
        return;
    }
    let was = WAS.lock().unwrap().take();
    // Closed during setup: drop the trial values first, or saving would keep them.
    if RAW.swap(false, Relaxed) {
        settings::load();
    }
    unsafe {
        if IsIconic(h) != 0 {
            return;
        }
        let max = IsZoomed(h) != 0 || (was.is_some() && MAX.load(Relaxed));
        let r = was.unwrap_or_else(|| {
            let mut r = std::mem::zeroed();
            if IsZoomed(h) != 0 {
                // Its size when restored (workspace coordinates: the screen's own with the taskbar at the bottom).
                let mut p: WINDOWPLACEMENT = std::mem::zeroed();
                p.length = size_of::<WINDOWPLACEMENT>() as u32;
                GetWindowPlacement(h, &mut p);
                r = p.rcNormalPosition;
            } else {
                GetWindowRect(h, &mut r);
            }
            r
        });
        settings::set("settings-window", &format!("{} {} {} {}{}", r.left, r.top, r.right, r.bottom, if max { " max" } else { "" }), true);
    }
}

/// Windows' Text size (Settings › Accessibility, 1.0–2.25; W18 §3). `INLAY_TEXT_SCALE` overrides it for checks.
fn text_scale() -> f64 {
    let own = std::env::var("INLAY_TEXT_SCALE").ok().and_then(|v| v.parse::<f64>().ok());
    let ts = own.unwrap_or_else(|| windows::UI::ViewManagement::UISettings::new().and_then(|u| u.TextScaleFactor()).unwrap_or(1.0));
    ts.clamp(1.0, 2.25)
}

/// Settings is the window in front (the controller drives it).
pub fn in_front() -> bool {
    let h = HWND.load(Relaxed);
    h != 0 && unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() } as isize == h
}

/// A controller move for the page: up, down, left, right, choose, back, prev-tab, next-tab, or scroll by `amount` px.
pub fn nav(what: &str, amount: f64) {
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "nav", serde_json::json!({ "what": what, "amount": amount }));
    }
}

/// A controller came or went (input thread): the page updates Your controller and setup's waiting note.
pub fn pads_changed(connected: bool) {
    if HWND.load(Relaxed) == 0 {
        return;
    }
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "pads", connected);
    }
}

/// Inlay was switched on or off (the chord, the tray, the page itself): the switch in the side list follows.
pub fn on_changed(on: bool) {
    if HWND.load(Relaxed) == 0 {
        return;
    }
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "inlay-on", on);
    }
}

/// Setup is showing: presses go to the page as they are.
pub fn raw() -> bool {
    RAW.load(Relaxed)
}

static BUZZ: AtomicU8 = AtomicU8::new(0);

/// The page: a controller press changed something (a new row, a value, a tab), so the hand gets a light tick.
#[tauri::command]
pub fn settings_buzz(tab: Option<bool>) {
    BUZZ.store(if tab == Some(true) { 2 } else { 1 }, Relaxed);
}

/// For the input thread: a tick is due (once): 1 a row or value, 2 a tab.
pub fn take_buzz() -> u8 {
    BUZZ.swap(0, Relaxed)
}

/// One controller press for the setup page, by name (A, B, LB, Up, …).
pub fn press(button: &str) {
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "press", button);
    }
}

/// Any press while Settings is in front, for the controller map's flash (W28 §5). Only the button's name.
pub fn seen(button: &str) {
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "seen", button);
    }
}

/// Setup showing: how far the left stick is pushed (0..1) and LT, about 60 times a second, so the fitting can tell
/// "pinned at full push and still slow" (too slow) from careful steering. Input thread only.
pub fn stick(left: (f64, f64), lt: f64) {
    thread_local!(static LAST: std::cell::Cell<Option<std::time::Instant>> = const { std::cell::Cell::new(None) });
    if LAST.get().is_some_and(|t| t.elapsed().as_millis() < 16) {
        return;
    }
    LAST.set(Some(std::time::Instant::now()));
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "stick", serde_json::json!({ "tilt": left.0.hypot(left.1).min(1.0), "lt": lt }));
    }
}

/// The page starts or ends the setup. The window nearly fills the screen while it shows, so far keys in the fitting really
/// are far (a short trip at full push says nothing about "too slow").
#[tauri::command]
pub fn settings_raw(window: tauri::WebviewWindow, on: bool) {
    RAW.store(on, Relaxed);
    // W32 #8: the title says what is showing (the taskbar and Alt+Tab read it).
    let _ = window.set_title(if on { "Inlay setup" } else { "Inlay Settings" });
    // Check mode photographs first run at the size it's testing (a resize would restart its run).
    if std::env::var("INLAY_CHECK").is_ok() {
        return;
    }
    // Sized by hand, not maximised: maximised, the page's bottom row (the hints) fell below the screen.
    let Ok(h) = window.hwnd() else { return };
    let h = h.0 as Hwnd;
    unsafe {
        if on {
            if IsZoomed(h) != 0 {
                ShowWindow(h, SW_RESTORE); // MAX stays set: maximised again when setup ends
            }
            let mut r = std::mem::zeroed();
            GetWindowRect(h, &mut r);
            WAS.lock().unwrap().get_or_insert(r);
            // A margin all round: a taskbar that hides itself leaves rcWork as the whole screen, then covers the hints.
            let w = work(MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST));
            let (dx, dy) = ((w.right - w.left) / 16, (w.bottom - w.top) / 16);
            SetWindowPos(h, std::ptr::null_mut(), w.left + dx, w.top + dy, w.right - w.left - 2 * dx, w.bottom - w.top - 2 * dy, SWP_NOZORDER | SWP_NOACTIVATE);
        } else if let Some(r) = WAS.lock().unwrap().take() {
            SetWindowPos(h, std::ptr::null_mut(), r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
            if MAX.load(Relaxed) {
                ShowWindow(h, SW_MAXIMIZE);
            }
        }
    }
}

fn acts_json(a: Option<jobs::Acts>) -> serde_json::Value {
    match a {
        Some(jobs::Acts::Mouse(m)) => serde_json::json!({ "mouse": m }),
        Some(jobs::Acts::Keys(g)) => serde_json::json!({ "keys": g.iter().map(|k| k.iter().map(|&v| key_name(v)).collect::<Vec<_>>()).collect::<Vec<_>>() }),
        None => serde_json::Value::Null,
    }
}

fn lines(map: &[jobs::Entry], mode: Mode, layer: Layer) -> serde_json::Value {
    jobs::lines(map, mode, layer)
        .into_iter()
        .map(|(b, word, job)| {
            let mut badges = jobs::spec(map, mode, layer, job);
            if layer == Layer::Shortcut {
                // "hold:B" becomes "hold:View+B": the HOLD capsule round both (W27 #1, it showed as raw text).
                let sc = format!("{:?}", buttons::SHORTCUT_BUTTON);
                badges = badges.split('|').map(|x| match x.strip_prefix("hold:") { Some(r) => format!("hold:{sc}+{r}"), None => format!("{sc}+{x}") }).collect::<Vec<_>>().join("|");
            }
            serde_json::json!({ "buttons": b.iter().map(|b| format!("{b:?}")).collect::<Vec<_>>(), "word": word, "job": buttons::job_name(job), "badges": badges, "acts": acts_json(buttons::acts(job)), "id": format!("{job:?}") })
        })
        .collect()
}

/// A key's name as Windows writes it in the user's keyboard language (German "Strg"), for the "acts as" column (W22).
/// Arrows are pictures, the Windows key is the word "Win" (never the logo).
pub fn key_name(vk: u16) -> String {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    match vk {
        VK_LEFT => return "arrow-left".into(),
        VK_UP => return "arrow-up".into(),
        VK_DOWN => return "arrow-down".into(),
        VK_RIGHT => return "arrow-right".into(),
        VK_LWIN | VK_RWIN => return "Win".into(),
        // Media and browser keys have no printed name: the page draws their icon (W31 #1).
        VK_VOLUME_UP => return "media-volume-up".into(),
        VK_VOLUME_DOWN => return "media-volume-down".into(),
        VK_VOLUME_MUTE => return "media-mute".into(),
        VK_MEDIA_PLAY_PAUSE => return "media-play-pause".into(),
        VK_MEDIA_NEXT_TRACK => return "media-next".into(),
        VK_MEDIA_PREV_TRACK => return "media-previous".into(),
        VK_MEDIA_STOP => return "media-stop".into(),
        VK_BROWSER_BACK => return "media-back".into(),
        VK_BROWSER_FORWARD => return "media-forward".into(),
        VK_BROWSER_REFRESH => return "media-refresh".into(),
        VK_BROWSER_HOME => return "media-home".into(),
        _ => {}
    }
    let mut buf = [0u16; 32];
    let n = unsafe {
        // The extended bit (24) too, or Home reads as the number pad's 7 and Volume up as B (W31 #1).
        let (scan, ext) = crate::synth::scan_code(vk);
        GetKeyNameTextW(((scan as u32) << 16 | if ext { 1 << 24 } else { 0 }) as i32, buf.as_mut_ptr(), buf.len() as i32)
    };
    let name = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
    if name.is_empty() {
        return char::from_u32(vk as u32).map(String::from).unwrap_or_default();
    }
    // Some languages write key names in capitals (STRG, EINGABE): as words, like the rest of Inlay.
    if name.chars().count() > 1 && !name.chars().any(char::is_lowercase) {
        let mut c = name.chars();
        return c.next().into_iter().chain(c.flat_map(char::to_lowercase)).collect();
    }
    name
}

/// Everything the page shows: the settings and what the buttons do (read from the one map).
#[tauri::command]
pub fn settings_state() -> serde_json::Value {
    serde_json::json!({
        "settings": settings::json(),
        "map": map_json(),
        "buttons": buttons_json(),
        "version": env!("CARGO_PKG_VERSION"),
        "textScale": text_scale(),
        "pads": crate::pad::status(),
        "check": std::env::var("INLAY_CHECK").ok(),
        "checkFull": std::env::var("INLAY_CHECK_FULL").is_ok(), // check.ps1 -Full: long pages photographed top to bottom
        "pc": std::env::var("COMPUTERNAME").ok(), // the link sheet names this PC as the handheld will see it
    })
}

/// One change from the page. `save`: false while a slider is dragged, true on let-go. Returns the settings now.
#[tauri::command]
pub fn settings_set(name: String, value: String, save: bool) -> serde_json::Value {
    match name.as_str() {
        "start-with-windows" => _ = crate::startup::set(value == "on"),
        // How Inlay is now, not a setting: never saved (starting switched on or off has its own row).
        "on" => crate::set_on(value == "on"),
        "keyboard-size" => {
            if let Ok(i) = value.parse::<usize>() {
                crate::keyboard::set_size(i.min(2));
            }
        }
        _ if name.starts_with("program:") => crate::games::choose(&name["program:".len()..], match value.as_str() {
            "quiet" => Some(true),
            "works" => Some(false),
            _ => None,
        }),
        _ => _ = settings::set(&name, &value, save),
    }
    if matches!(name.as_str(), "theme" | "highlight-colour" | "highlight-style" | "highlight-motion" | "button-hints-on-keys" | "button-style" | "key-shape" | "keyboard-sounds") {
        crate::keyboard::look_changed();
        if name == "highlight-colour" {
            crate::recolour();
        }
    }
    settings::json()
}

/// The page has drawn its first frame: show the window (never a blank one).
#[tauri::command]
pub fn settings_ready(window: tauri::WebviewWindow) {
    if MAX.load(Relaxed) && !RAW.load(Relaxed) {
        let _ = window.maximize();
    }
    let _ = window.show();
    let _ = window.set_focus();
}

/// Check mode (`INLAY_CHECK`, W18 §8): the page reports what overflows on each screen, into the private log.
#[tauri::command]
pub fn settings_check(report: String) {
    crate::log::note(&format!("check: {report}"));
}

/// W32-1A: the smallest window grows with Windows' text size (the page works it out). A window already smaller grows
/// to it at once, unless it's maximised (that is big enough).
#[tauri::command]
pub fn settings_min(window: tauri::WebviewWindow, w: f64, h: f64) {
    // Not while it fills the screen: Tauri un-maximises a window to set its smallest size, and the page asks on every
    // focus, so each click on a maximised Settings shrank and moved it (Emre, 27 Dec 2026). Once restored, the page
    // asks again as soon as it is too small.
    if window.is_maximized().unwrap_or(false) || window.is_minimized().unwrap_or(false) {
        return;
    }
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(w, h)));
    if let (Ok(now), Ok(k)) = (window.inner_size(), window.scale_factor()) {
        let now = now.to_logical::<f64>(k);
        if now.width < w - 0.5 || now.height < h - 0.5 {
            let _ = window.set_size(tauri::LogicalSize::new(now.width.max(w), now.height.max(h)));
        }
    }
}

/// B or Esc on the page.
#[tauri::command]
pub fn settings_close(window: tauri::WebviewWindow) {
    CAPTURE.store(false, Relaxed); // no listening left behind
    TEST.store(false, Relaxed);
    let _ = window.close();
}

/// Every list of button lines the pages show, read from the live map (W26).
fn map_json() -> serde_json::Value {
    let live = buttons::live();
    serde_json::json!({
        "pointer": lines(&live.map, Mode::Pointer, Layer::Base),
        "pointer-rt": lines(&live.map, Mode::Pointer, Layer::Second),
        "pointer-sc": lines(&live.map, Mode::Pointer, Layer::Shortcut),
        "keyboard": lines(jobs::DEFAULT, Mode::Keyboard, Layer::Base),
        "keyboard-rt": lines(jobs::DEFAULT, Mode::Keyboard, Layer::Second),
    })
}


fn act_json(s: &Set) -> serde_json::Value {
    let (kind, extra) = match &s.act {
        Act::Job(j) => ("job", serde_json::json!({ "id": format!("{j:?}") })),
        Act::Keys(k) => ("keys", serde_json::json!({ "keys": k, "names": k.iter().map(|&v| key_name(v)).collect::<Vec<_>>() })),
        Act::Mouse(m) => ("mouse", serde_json::json!({ "id": format!("{m:?}").to_lowercase() })),
        Act::Text(t) => ("text", serde_json::json!({ "text": t })),
        Act::Open(p) => ("open", serde_json::json!({ "path": p, "found": p.contains("://") || std::path::Path::new(p).exists() })),
        Act::Nothing => ("nothing", serde_json::json!({})),
    };
    let mut v = extra;
    v["kind"] = kind.into();
    v
}

fn slot_acts(s: &Set) -> serde_json::Value {
    acts_json(match &s.act {
        Act::Job(j) => j.acts(),
        Act::Keys(k) => Some(jobs::Acts::Keys(k.iter().map(|&v| vec![v]).collect())),
        Act::Mouse(buttons::Mouse::Right) => Some(jobs::Acts::Mouse("right")),
        Act::Mouse(buttons::Mouse::Middle) => Some(jobs::Acts::Mouse("middle")),
        _ => None,
    })
}

fn mice() -> serde_json::Value {
    let all = [buttons::Mouse::Middle, buttons::Mouse::Back, buttons::Mouse::Forward, buttons::Mouse::Double];
    serde_json::json!(all.into_iter().map(|m| serde_json::json!({ "id": format!("{m:?}").to_lowercase(), "name": buttons::mouse_name(m) })).collect::<Vec<_>>())
}

/// Settings › Buttons (W26): every slot, what it does, whether it was changed, plus the picker's lists.
fn buttons_json() -> serde_json::Value {
    let live = buttons::live();
    let defaults = buttons::defaults();
    let none = Set { act: Act::Nothing, how: How::Tap };
    let slots: Vec<serde_json::Value> = live
        .slots
        .iter()
        .map(|(at, s)| {
            let d = defaults.get(at).unwrap_or(&none);
            serde_json::json!({
                "layer": buttons::layer_word(at.0), "button": format!("{:?}", at.1), "slot": if at.2 == Slot::Hold { "hold" } else { "press" },
                "name": buttons::name(s), "how": buttons::how_word(s.how), "act": act_json(s), "acts": slot_acts(s),
                "changed": live.over.contains_key(at), "def": buttons::name(d), "defAct": act_json(d), "defHow": buttons::how_word(d.how), "heavy": buttons::heavy(&s.act),
            })
        })
        .collect();
    serde_json::json!({
        "slots": slots,
        "changed": live.over.len(),
        "backup": buttons::backup_time(),
        "shortcut": format!("{:?}", buttons::SHORTCUT_BUTTON),
        "layer": live.layer_button().map(|b| format!("{b:?}")),
        "catalogue": buttons::CATALOGUE.iter().map(|(g, j)| serde_json::json!({ "group": g, "id": format!("{j:?}"), "name": j.name(), "acts": acts_json(j.acts()), "heavy": buttons::heavy(&Act::Job(*j)), "game": buttons::game_safe(*j) && !buttons::heavy(&Act::Job(*j)) })).collect::<Vec<_>>(),
        "mice": mice(),
        "anticheat": crate::anticheat::running(),
    })
}

#[tauri::command]
/// Each change: { layer, button, slot, act: { kind, value } or null (back to Inlay's own), how }.
pub fn buttons_apply(changes: serde_json::Value) -> serde_json::Value {
    let mut list = Vec::new();
    let text = |v: &serde_json::Value, k: &str| v[k].as_str().unwrap_or("").to_string();
    for c in changes.as_array().cloned().unwrap_or_default() {
        let (Some(layer), Some(b)) = (buttons::layer_of(&text(&c, "layer")), buttons::button_of(&text(&c, "button"))) else { continue };
        let slot = if text(&c, "slot") == "hold" { Slot::Hold } else { Slot::Press };
        let how = match text(&c, "how").as_str() { "held" => How::Held, "repeat" => How::Repeat, "toggle" => How::Toggle, _ => How::Tap };
        let set = match c["act"].is_object() {
            false => None,
            true => match buttons::parse_act(&text(&c["act"], "kind"), &text(&c["act"], "value")) {
                Some(act) => Some(Set { act, how }),
                None => continue,
            },
        };
        list.push(((layer, b, slot), set));
    }
    match buttons::apply(&list) {
        Ok(()) => serde_json::json!({ "ok": true, "map": map_json(), "buttons": buttons_json() }),
        Err(buttons::Refusal::Protected(j)) => serde_json::json!({ "refused": "protected", "job": format!("{j:?}"), "name": j.name() }),
        Err(buttons::Refusal::Taken(j, b)) => serde_json::json!({ "refused": "taken", "job": format!("{j:?}"), "name": j.name(), "button": format!("{b:?}") }),
        Err(buttons::Refusal::Clash(why)) => serde_json::json!({ "refused": "clash", "why": why }),
    }
}

#[tauri::command]
pub fn buttons_reset_all() -> serde_json::Value {
    buttons::reset_all();
    serde_json::json!({ "ok": true, "map": map_json(), "buttons": buttons_json() })
}

#[tauri::command]
pub fn buttons_restore() -> serde_json::Value {
    match buttons::restore() {
        Ok(()) => serde_json::json!({ "ok": true, "map": map_json(), "buttons": buttons_json() }),
        Err(_) => serde_json::json!({ "refused": "clash", "why": "The saved set can't be used" }),
    }
}

/// The key list for "A key" and "Build", grouped the way a keyboard is, named in the user's keyboard language.
#[tauri::command]
pub fn buttons_keys() -> serde_json::Value {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    let mut groups: Vec<(&str, Vec<u16>)> = vec![
        ("Letters", (b'A'..=b'Z').map(u16::from).collect()),
        ("Numbers", (b'0'..=b'9').map(u16::from).collect()),
        ("Function keys", (VK_F1..=VK_F24).collect()),
        ("Editing", vec![VK_ESCAPE, VK_TAB, VK_RETURN, VK_SPACE, VK_BACK, VK_DELETE, VK_INSERT]),
        ("Moving", vec![VK_UP, VK_DOWN, VK_LEFT, VK_RIGHT, VK_HOME, VK_END, VK_PRIOR, VK_NEXT]),
        ("System", vec![VK_SNAPSHOT, VK_PAUSE, VK_CAPITAL, VK_NUMLOCK, VK_SCROLL, VK_APPS]),
        ("Media and browser", vec![VK_VOLUME_UP, VK_VOLUME_DOWN, VK_VOLUME_MUTE, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PREV_TRACK, VK_MEDIA_STOP, VK_BROWSER_BACK, VK_BROWSER_FORWARD, VK_BROWSER_REFRESH, VK_BROWSER_HOME]),
        ("Modifiers", vec![VK_CONTROL, VK_MENU, VK_SHIFT, VK_LWIN]),
    ];
    // Punctuation as the user's own keyboard has it.
    groups.insert(2, ("Punctuation", vec![VK_OEM_1, VK_OEM_PLUS, VK_OEM_COMMA, VK_OEM_MINUS, VK_OEM_PERIOD, VK_OEM_2, VK_OEM_3, VK_OEM_4, VK_OEM_5, VK_OEM_6, VK_OEM_7]));
    let named = |v: u16| match v {
        VK_UP => "Up arrow".into(), VK_DOWN => "Down arrow".into(), VK_LEFT => "Left arrow".into(), VK_RIGHT => "Right arrow".into(),
        VK_VOLUME_UP => "Volume up".into(), VK_VOLUME_DOWN => "Volume down".into(), VK_VOLUME_MUTE => "Mute".into(),
        VK_MEDIA_PLAY_PAUSE => "Play / pause".into(), VK_MEDIA_NEXT_TRACK => "Next track".into(), VK_MEDIA_PREV_TRACK => "Previous track".into(), VK_MEDIA_STOP => "Stop".into(),
        VK_BROWSER_BACK => "Browser back".into(), VK_BROWSER_FORWARD => "Browser forward".into(), VK_BROWSER_REFRESH => "Refresh".into(), VK_BROWSER_HOME => "Browser home".into(),
        VK_APPS => "Menu key".into(), VK_LWIN => "Win".into(),
        v => key_name(v),
    };
    serde_json::json!(groups.into_iter().map(|(g, ks)| serde_json::json!({ "group": g, "keys": ks.into_iter().map(|v| serde_json::json!({ "vk": v, "name": named(v), "cap": key_name(v) })).filter(|k| k["name"] != "").collect::<Vec<_>>() })).collect::<Vec<_>>())
}

/// W26 state 16: what already listens to a combination. Only what Inlay really knows.
#[tauri::command]
pub fn buttons_listens(keys: Vec<u16>) -> serde_json::Value {
    let start = buttons::shortcut_files().into_iter().find(|(_, _, k)| { let (mut a, mut b) = (k.clone(), keys.clone()); a.sort(); b.sort(); !a.is_empty() && a == b }).map(|(n, _, _)| n);
    let windows = buttons::windows_shortcut(&keys);
    serde_json::json!({
        "windows": windows.map(|w| w.0),
        "heavy": buttons::heavy(&Act::Keys(keys.clone())) || windows.is_some_and(|w| w.1),
        "start": start,
        "claimed": windows.is_none() && start.is_none() && buttons::claimed(&keys),
        "keeps": buttons::windows_keeps(&keys),
        "names": keys.iter().map(|&v| key_name(v)).collect::<Vec<_>>(),
    })
}

/// Programs from the Start menu and the desktop, for "Open".
#[tauri::command]
pub fn buttons_programs() -> serde_json::Value {
    let mut v: Vec<(String, String)> = buttons::shortcut_files().into_iter().map(|(n, p, _)| (n, p)).filter(|(n, _)| !n.to_lowercase().contains("uninstall")).collect();
    v.sort_by_key(|(n, _)| n.to_lowercase());
    v.dedup_by(|a, b| a.0.eq_ignore_ascii_case(&b.0));
    serde_json::json!(v.into_iter().map(|(n, p)| serde_json::json!({ "name": n, "path": p })).collect::<Vec<_>>())
}

/// W39 Comfort: Windows' own page for the pointer's size and colour.
#[tauri::command]
pub fn settings_open_pointer() {
    buttons::open("ms-settings:easeofaccess-mousepointer");
}

static CAPTURE: AtomicBool = AtomicBool::new(false);

/// W26 "Find by pressing" and "Try it": the next controller presses go to the page (`press` events) and do nothing.
#[tauri::command]
pub fn settings_capture(on: bool) {
    CAPTURE.store(on, Relaxed);
}

pub fn capturing() -> bool {
    CAPTURE.load(Relaxed) && in_front()
}

static TEST: AtomicBool = AtomicBool::new(false);

/// "Test buttons" (Emre, 27 Dec 2026: "all the buttons can be pressed without it doing anything"): while it is on and
/// Settings is in front, the whole controller only goes to the page. Another window in front has it back at once.
#[tauri::command]
pub fn settings_test(on: bool) {
    LEAVING.store(!on && TEST.load(Relaxed), Relaxed);
    TEST.store(on, Relaxed);
}

/// The test is over, but the press that ended it isn't (Emre, 27 Dec 2026: B twice closed the test, then Settings too).
static LEAVING: AtomicBool = AtomicBool::new(false);

/// How long the controller stays the test's after it ends: until every button has been up for `QUIET`. A stuck button or
/// one gone wild can't keep it for longer than `ENOUGH`; what is held then is nobody's press (`Pad::wake_all`).
#[derive(Default)]
pub struct Leaving(Option<(std::time::Instant, std::time::Instant)>); // since when, and since when all is up
const QUIET: std::time::Duration = std::time::Duration::from_millis(300);
const ENOUGH: std::time::Duration = std::time::Duration::from_secs(3);
impl Leaving {
    fn over(&mut self, held: bool, now: std::time::Instant) -> bool {
        let (since, up) = self.0.get_or_insert((now, now));
        if held {
            *up = now;
        }
        let over = now - *up >= QUIET || now - *since >= ENOUGH;
        if over {
            self.0 = None;
        }
        over
    }
}

/// Input thread, every reading while `testing`: ends the leaving, and tells the page.
pub fn test_leaving(l: &mut Leaving, r: &crate::pad::Reading) -> bool {
    if !LEAVING.load(Relaxed) {
        *l = Leaving::default();
        return false;
    }
    if l.over(r.held != 0 || r.guide, std::time::Instant::now()) {
        LEAVING.store(false, Relaxed);
        if let Some(app) = crate::keyboard::app() {
            let _ = app.emit_to(LABEL, "test-over", ());
        }
    }
    true
}

/// `--demo "test"`: the page opens its button test, both halves, without a controller's row to press.
pub fn test_open() {
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "test-open", ());
    }
}

pub fn testing() -> bool {
    (TEST.load(Relaxed) || LEAVING.load(Relaxed)) && in_front()
}

/// The button test's reading: every button held now (the Xbox button and a pushed stick too) and where the sticks are.
/// Sent when something changed, the sticks at most about 60 times a second. Input thread only.
pub fn test_state(r: &crate::pad::Reading) {
    type Sent = (u32, bool, [i32; 4]);
    thread_local!(static LAST: std::cell::Cell<Option<(std::time::Instant, Sent)>> = const { std::cell::Cell::new(None) });
    let s = [r.analog.left.0, r.analog.left.1, r.analog.right.0, r.analog.right.1].map(|v| (v * 50.0).round() as i32);
    let now: Sent = (r.held, r.guide, s);
    if let Some((t, was)) = LAST.get() {
        if was == now || ((was.0, was.1) == (now.0, now.1) && t.elapsed().as_millis() < 16) {
            return;
        }
    }
    LAST.set(Some((std::time::Instant::now(), now)));
    let mut held: Vec<String> = crate::pad::buttons(r.held).map(|b| format!("{b:?}")).collect();
    let pushed = |(x, y): (f64, f64)| x.hypot(y) > 0.5;
    held.extend([(r.guide, "Xbox"), (pushed(r.analog.left), "LeftStick"), (pushed(r.analog.right), "RightStick")].iter().filter(|h| h.0).map(|h| h.1.to_string()));
    if let Some(app) = crate::keyboard::app() {
        let _ = app.emit_to(LABEL, "test", serde_json::json!({ "held": held, "l": r.analog.left, "r": r.analog.right }));
    }
}

/// The page asks for Inlay's keyboard (Type text, Search): it types into the focused box.
#[tauri::command]
pub fn settings_keyboard() {
    crate::keyboard::open();
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_press_that_ends_the_button_test_ends_with_it() {
        use std::time::{Duration, Instant};
        let (t, ms, mut l) = (Instant::now(), Duration::from_millis, super::Leaving::default());
        assert!(!l.over(true, t), "B still held");
        assert!(!l.over(true, t + ms(1500)));
        assert!(!l.over(false, t + ms(1700)), "let go: a short pause first");
        assert!(!l.over(true, t + ms(1750)), "a third press in the pause is used up too");
        assert!(!l.over(false, t + ms(2000)));
        assert!(l.over(false, t + ms(2050)), "300 ms with nothing held");
        assert!(!l.over(true, t + ms(9000)), "the next test starts afresh");
        assert!(l.over(true, t + ms(12000)), "a stuck button doesn't keep the controller for ever");
    }

    /// Everything the page is told, for looking at the page in a plain browser: `cargo test -- --ignored page_state --nocapture`.
    #[test]
    #[ignore = "prints the page's state"]
    fn page_state() {
        println!("STATE {}", super::settings_state());
    }

    /// W31 #1: a keycap never shows another key's letter or digit (Volume up once showed "B": its scan code read
    /// without the extended bit). Every key the picker offers (the keys jobs send are among them).
    #[test]
    fn no_key_wears_another_keys_letter() {
        let vks: Vec<u16> = super::buttons_keys().as_array().unwrap().iter()
            .flat_map(|g| g["keys"].as_array().unwrap().iter().map(|k| k["vk"].as_u64().unwrap() as u16).collect::<Vec<_>>()).collect();
        for vk in vks {
            let name = super::key_name(vk);
            let own = (b'A' as u16..=b'Z' as u16).contains(&vk) || (b'0' as u16..=b'9' as u16).contains(&vk);
            let one = name.chars().count() == 1 && name.chars().all(char::is_alphanumeric);
            assert!(own || !one, "vk {vk:#x} shows \"{name}\"");
            assert!(!name.is_empty(), "vk {vk:#x} has no name");
        }
    }
}
