//! Every value the user can change, in one place: read by the input loop, the keyboard and the card while running,
//! changed by the Settings page (and the tray), saved to %APPDATA%\Inlay\settings.ini as `name = value` lines.
//! Start with Windows is not stored here: it is the shortcut in the Startup folder itself.
use crate::pointer::Feel;
use std::sync::RwLock;

/// The pointer's response curves (probe 6: Emre tried all three; Straight was his pick).
pub const RESPONSES: [(&str, f64); 3] = [("straight", 1.0), ("gentle", 1.5), ("precise", 2.2)];
/// Snap to the top or bottom edge when let go within this share of the screen height (Emre, 4 Dec: 15 % too eager).
pub const SNAPS: [(&str, f64); 3] = [("off", 0.0), ("close", 0.06), ("far", 0.15)];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Settings {
    /// Screen heights a second at full push (Emre's pick 1.5).
    pub speed: f64,
    /// Index into RESPONSES.
    pub response: usize,
    pub boost: bool,
    /// LT fully pulled = this share of normal speed.
    pub slowest: f64,
    /// Wheel notches a second at full push (Emre's pick 130).
    pub scroll: f64,
    /// The second-jobs card while RT is held.
    pub card: bool,
    /// The keyboard opens by itself after a controller click into a text box.
    pub auto_open: bool,
    /// Index into SNAPS.
    pub snap: usize,
    /// Keyboard size: 0 Normal, 1 Large, 2 Largest.
    pub kb_size: usize,
    /// Where the keyboard was left by hand: screen corner x, y, then its centre in thousandths of the free area.
    pub kb_spots: [Option<[i32; 4]>; 4],
    /// Started with Windows: on straight away, or waiting for View + Menu (Emre, 4 Dec: off by default).
    pub start_on: bool,
    /// A controller connecting switches Inlay on; the controller gone (2 s) switches it off (Emre, 4 Dec).
    pub pad_on: bool,
    pub pad_off: bool,
    /// How firmly a carried window settles (Strong by default: Emre, 4 Dec, "needs to lock in a little bit more") on screen edges and the windows beside it: index into grab::EDGE_REACH.
    pub edges: usize,
    /// Vibration for Inlay's own moments: index into pad::BUZZ_STRENGTH (normal by default).
    pub buzz: usize,
    /// The first-run setup has been offered (it opens by itself once; Settings can run it again).
    pub setup_done: bool,
    /// "Yes" is the right-hand face button (Nintendo style): A and B trade places everywhere (pad.rs).
    pub yes_right: bool,
    /// Where the Settings window was left (left, top, right, bottom in screen pixels), so it opens there again (W18 §2).
    pub settings_window: Option<[i32; 4]>,
    /// Settings was maximised when it closed (its normal place above is kept for when it is restored).
    pub settings_max: bool,
    /// Look (Android 1.4's rows): index into THEMES, COLOURS, HL_STYLES, HL_MOTIONS; the map's buttons on the keys.
    pub theme: usize,
    pub colour: usize,
    pub hl_style: usize,
    pub hl_motion: usize,
    pub key_hints: bool,
    /// Key corners and the keyboard's sounds: index into KEY_SHAPES and SOUNDS.
    pub key_shape: usize,
    pub sounds: usize,
    /// Badge style (W24): index into BUTTON_STYLES, or None = from the controller's maker (maker_style).
    pub button_style: Option<usize>,
    /// The Xbox button's stand-in with a game in front, for pads without one (leave.rs `stand_in`). Both sticks unless chosen.
    pub leave_hold: (crate::jobs::Button, crate::jobs::Button),
    /// Leave a game with the Xbox button or both sticks (leave.rs). On unless switched off.
    pub leave_games: bool,
    /// W39 Comfort: how long a hold takes, index into HOLD_TIMES.
    pub hold_time: usize,
    /// Drag without holding: Click held that long keeps the mouse button down after it is let go, until the next press.
    pub hold_click: bool,
    /// W30: the family of the controller seen last (BUTTON_STYLES), so the pictures keep its look with none connected.
    pub last_pad: usize,
}

pub const DEFAULT: Settings = Settings { hold_time: 1, hold_click: false, speed: 1.5, response: 0, boost: false, slowest: 0.25, scroll: 130.0, card: true, auto_open: true, snap: 1, kb_size: 0, kb_spots: [None; 4], start_on: false, pad_on: true, pad_off: true, edges: 3, buzz: 2, setup_done: false, yes_right: false, settings_window: None, settings_max: false, theme: 1, colour: 2, hl_style: 0, hl_motion: 1, key_hints: true, key_shape: 1, sounds: 1, button_style: None, leave_hold: (crate::jobs::Button::L3, crate::jobs::Button::R3), leave_games: true, last_pad: 0 };

/// Android Inlay's themes (Palette.tones, without Clear and Wallpaper), Graphite the default; the page holds their colours.
pub const THEMES: [&str; 10] = ["oled", "graphite", "midnight", "forest", "mocha", "slate", "plum", "ocean", "light", "outline"];
/// Android Inlay's 16 highlight colours (Palette.accents), Inlay's own the default.
pub const COLOURS: [(&str, u32); 16] = [
    ("sky", 0x8AB4F8), ("ocean", 0x4FA8FF), ("inlay", 0x72D6E8), ("teal", 0x3FD1B0), ("mint", 0x7EE6A8), ("lime", 0xB5E853),
    ("lemon", 0xF5E46A), ("amber", 0xFFC857), ("tangerine", 0xFF9F5A), ("coral", 0xFF8A80), ("cherry", 0xFF5C6C), ("rose", 0xF48FB1),
    ("orchid", 0xE27AE8), ("lavender", 0xB39DFF), ("sand", 0xD9C7A7), ("ice", 0xE8EAED),
];
pub const HL_STYLES: [&str; 4] = ["glow", "solid", "outline", "lift"];
pub const HL_MOTIONS: [&str; 3] = ["instant", "subtle", "fluid"];
/// Android Inlay's key shapes and sound packs, same order (lookcode.rs counts on it); "off" is Windows' own, first.
pub const KEY_SHAPES: [&str; 3] = ["sharp", "soft", "round"];
pub const SOUNDS: [&str; 10] = ["off", "soft", "thock", "tactile", "typewriter", "felt", "chime", "glass", "pop", "retro"];
/// How badges draw the buttons (W24): Xbox, PlayStation or Switch.
pub const HOLD_TIMES: [&str; 3] = ["short", "normal", "long"];
pub const HOLD_MS: [u64; 3] = [350, 500, 900];
pub const BUTTON_STYLES: [&str; 3] = ["xbox", "playstation", "switch"];

/// The badge style in use: the user's pick, else a guess from the controller's maker.
pub fn style() -> usize {
    get().button_style.unwrap_or_else(maker_style)
}

/// A game pad's maker as Windows reports it (its USB vendor: Sony, Nintendo), looked up at most every 5 s. Xbox
/// otherwise, which XInput pads and most others are. With no pad connected: the family seen last (W30), remembered
/// in settings.ini (`last-controller`), so the pictures don't switch to Xbox when the pad is unplugged.
pub fn maker_style() -> usize {
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    static LAST: Mutex<Option<(Instant, usize)>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap();
    if let Some((t, v)) = *last {
        if t.elapsed() < Duration::from_secs(5) {
            return v;
        }
    }
    let v = unsafe {
        use windows_sys::Win32::UI::Input::*;
        let size = size_of::<RAWINPUTDEVICELIST>() as u32;
        let mut n = 0u32;
        GetRawInputDeviceList(std::ptr::null_mut(), &mut n, size);
        let mut list = vec![std::mem::zeroed::<RAWINPUTDEVICELIST>(); n as usize];
        let got = GetRawInputDeviceList(list.as_mut_ptr(), &mut n, size);
        let mut v = None;
        for d in list.iter().take(if got == u32::MAX { 0 } else { got as usize }) {
            if d.dwType != RIM_TYPEHID {
                continue;
            }
            let mut info: RID_DEVICE_INFO = std::mem::zeroed();
            info.cbSize = size_of::<RID_DEVICE_INFO>() as u32;
            let mut sz = info.cbSize;
            GetRawInputDeviceInfoW(d.hDevice, RIDI_DEVICEINFO, &mut info as *mut _ as *mut _, &mut sz);
            let h = info.Anonymous.hid;
            if h.usUsagePage == 1 && matches!(h.usUsage, 4 | 5) {
                let f = match h.dwVendorId {
                    0x054C => 1,
                    0x057E => 2,
                    _ => 0,
                };
                v = Some(v.unwrap_or(0).max(f));
            }
        }
        v
    };
    let v = match v {
        Some(f) => {
            if get().last_pad != f {
                S.write().unwrap().last_pad = f;
                save();
            }
            f
        }
        None => get().last_pad,
    };
    *last = Some((Instant::now(), v));
    v
}

/// The ranges the Settings sliders cover.
pub const SPEED: (f64, f64) = (0.6, 3.0);
pub const SLOWEST: (f64, f64) = (0.1, 0.6);
pub const SCROLL: (f64, f64) = (40.0, 260.0);

static S: RwLock<Settings> = RwLock::new(DEFAULT);

pub fn get() -> Settings {
    *S.read().unwrap()
}

pub fn feel() -> Feel {
    let s = get();
    Feel { speed: s.speed, curve: RESPONSES[s.response].1, slowest: s.slowest, scroll: s.scroll, boost: s.boost }
}

fn file() -> Option<std::path::PathBuf> {
    Some(std::path::PathBuf::from(std::env::var("APPDATA").ok()?).join("Inlay").join("settings.ini"))
}

/// One `name = value`, checked; false if the name or value is not known. Values out of range are clamped.
fn apply(s: &mut Settings, name: &str, v: &str) -> bool {
    let num = |r: (f64, f64)| v.parse::<f64>().ok().filter(|x| x.is_finite()).map(|x| x.clamp(r.0, r.1));
    let on = match v {
        "on" | "true" => Some(true),
        "off" | "false" => Some(false),
        _ => None,
    };
    let pick = |list: &[(&str, f64)]| list.iter().position(|(n, _)| *n == v);
    let find = |list: &[&str]| list.iter().position(|n| *n == v);
    match name {
        "pointer-speed" => num(SPEED).map(|x| s.speed = x),
        "pointer-response" => pick(&RESPONSES).map(|i| s.response = i),
        "pointer-boost" => on.map(|b| s.boost = b),
        "pointer-slowest" => num(SLOWEST).map(|x| s.slowest = x),
        "scroll-speed" => num(SCROLL).map(|x| s.scroll = x),
        "second-jobs-card" => on.map(|b| s.card = b),
        "keyboard-auto-open" => on.map(|b| s.auto_open = b),
        "hold-click" => on.map(|b| s.hold_click = b),
        "keyboard-snap" => pick(&SNAPS).map(|i| s.snap = i),
        "start-switched-on" => on.map(|b| s.start_on = b),
        "pad-connect-on" => on.map(|b| s.pad_on = b),
        "pad-gone-off" => on.map(|b| s.pad_off = b),
        "window-edges" => pick(&crate::grab::EDGE_REACH).map(|i| s.edges = i),
        "setup-done" => on.map(|b| s.setup_done = b),
        "yes-button" => match v {
            "bottom" => Some(s.yes_right = false),
            "right" => Some(s.yes_right = true),
            _ => None,
        },
        "settings-window" => {
            let n: Vec<i32> = v.split_whitespace().filter_map(|x| x.parse().ok()).collect();
            (n.len() == 4 && n[2] > n[0] && n[3] > n[1]).then(|| {
                s.settings_window = Some([n[0], n[1], n[2], n[3]]);
                s.settings_max = v.trim_end().ends_with("max");
            })
        }
        "vibration" => pick(&crate::pad::BUZZ_STRENGTH).map(|i| s.buzz = i),
        "keyboard-size" => v.parse::<usize>().ok().filter(|&i| i < 3).map(|i| s.kb_size = i),
        "keyboard-spots" => {
            let n: Option<Vec<i32>> = v.split_whitespace().map(|x| x.parse().ok()).collect();
            n.filter(|n| !n.is_empty() && n.len() % 4 == 0).map(|n| {
                s.kb_spots = [None; 4];
                for (slot, c) in s.kb_spots.iter_mut().zip(n.chunks_exact(4)) {
                    *slot = Some([c[0], c[1], c[2].clamp(0, 1000), c[3].clamp(0, 1000)]);
                }
            })
        }
        "theme" => find(&THEMES).map(|i| s.theme = i),
        "highlight-colour" => COLOURS.iter().position(|(n, _)| *n == v).map(|i| s.colour = i),
        "highlight-style" => find(&HL_STYLES).map(|i| s.hl_style = i),
        "highlight-motion" => find(&HL_MOTIONS).map(|i| s.hl_motion = i),
        "button-hints-on-keys" => on.map(|b| s.key_hints = b),
        "key-shape" => find(&KEY_SHAPES).map(|i| s.key_shape = i),
        "keyboard-sounds" => find(&SOUNDS).map(|i| s.sounds = i),
        "button-style" => find(&BUTTON_STYLES).map(|i| s.button_style = Some(i)),
        "leave-hold" => crate::leave::stand_in(v).ok().map(|p| s.leave_hold = p),
        "hold-time" => find(&HOLD_TIMES).map(|i| s.hold_time = i),
        "leave-games" => on.map(|b| s.leave_games = b),
        "last-controller" => find(&BUTTON_STYLES).map(|i| s.last_pad = i),
        _ => None,
    }
    .is_some()
}

/// The lines for the file: only what differs from the defaults, so new defaults reach everyone else.
fn lines(s: &Settings) -> Vec<String> {
    let d = DEFAULT;
    let onoff = |b: bool| if b { "on" } else { "off" };
    let mut out = Vec::new();
    let mut put = |differs: bool, name: &str, v: String| {
        if differs {
            out.push(format!("{name} = {v}"));
        }
    };
    put(s.speed != d.speed, "pointer-speed", format!("{:.3}", s.speed));
    put(s.response != d.response, "pointer-response", RESPONSES[s.response].0.into());
    put(s.boost != d.boost, "pointer-boost", onoff(s.boost).into());
    put(s.slowest != d.slowest, "pointer-slowest", format!("{:.3}", s.slowest));
    put(s.scroll != d.scroll, "scroll-speed", format!("{:.0}", s.scroll));
    put(s.card != d.card, "second-jobs-card", onoff(s.card).into());
    put(s.auto_open != d.auto_open, "keyboard-auto-open", onoff(s.auto_open).into());
    put(s.snap != d.snap, "keyboard-snap", SNAPS[s.snap].0.into());
    put(s.kb_size != d.kb_size, "keyboard-size", s.kb_size.to_string());
    put(s.start_on != d.start_on, "start-switched-on", onoff(s.start_on).into());
    put(s.pad_on != d.pad_on, "pad-connect-on", onoff(s.pad_on).into());
    put(s.pad_off != d.pad_off, "pad-gone-off", onoff(s.pad_off).into());
    put(s.edges != d.edges, "window-edges", crate::grab::EDGE_REACH[s.edges].0.into());
    put(s.buzz != d.buzz, "vibration", crate::pad::BUZZ_STRENGTH[s.buzz].0.into());
    put(s.setup_done != d.setup_done, "setup-done", onoff(s.setup_done).into());
    put(s.yes_right != d.yes_right, "yes-button", (if s.yes_right { "right" } else { "bottom" }).into());
    put(s.theme != d.theme, "theme", THEMES[s.theme].into());
    put(s.colour != d.colour, "highlight-colour", COLOURS[s.colour].0.into());
    put(s.hl_style != d.hl_style, "highlight-style", HL_STYLES[s.hl_style].into());
    put(s.hl_motion != d.hl_motion, "highlight-motion", HL_MOTIONS[s.hl_motion].into());
    put(s.key_hints != d.key_hints, "button-hints-on-keys", onoff(s.key_hints).into());
    put(s.key_shape != d.key_shape, "key-shape", KEY_SHAPES[s.key_shape].into());
    put(s.sounds != d.sounds, "keyboard-sounds", SOUNDS[s.sounds].into());
    put(s.leave_hold != d.leave_hold, "leave-hold", format!("{:?} {:?}", s.leave_hold.0, s.leave_hold.1));
    put(s.hold_click != d.hold_click, "hold-click", onoff(s.hold_click).into());
    put(s.hold_time != d.hold_time, "hold-time", HOLD_TIMES[s.hold_time].into());
    put(s.leave_games != d.leave_games, "leave-games", onoff(s.leave_games).into());
    put(s.last_pad != d.last_pad, "last-controller", BUTTON_STYLES[s.last_pad].into());
    if s.kb_spots[0].is_some() {
        let n: Vec<String> = s.kb_spots.iter().flatten().flatten().map(i32::to_string).collect();
        out.push(format!("keyboard-spots = {}", n.join(" ")));
    }
    if let Some(i) = s.button_style {
        out.push(format!("button-style = {}", BUTTON_STYLES[i]));
    }
    if let Some([l, t, r, b]) = s.settings_window {
        out.push(format!("settings-window = {l} {t} {r} {b}{}", if s.settings_max { " max" } else { "" }));
    }
    out
}

fn parse(text: &str) -> Settings {
    let mut s = DEFAULT;
    for l in text.lines() {
        if let Some((k, v)) = l.split_once('=') {
            apply(&mut s, k.trim(), v.trim());
        }
    }
    s
}

pub fn load() {
    if let Some(text) = file().and_then(|f| std::fs::read_to_string(f).ok()) {
        *S.write().unwrap() = parse(&text);
    }
}

fn save() {
    let Some(f) = file() else { return };
    let _ = std::fs::create_dir_all(f.parent().unwrap());
    let _ = std::fs::write(&f, lines(&get()).join("\n") + "\n");
}

/// Several at once (the look code), saved together.
pub fn replace(s: Settings) {
    *S.write().unwrap() = s;
    save();
}

/// Changes one setting; `save` writes the file (sliders pass false while being dragged, true on let-go).
pub fn set(name: &str, value: &str, save_now: bool) -> bool {
    let ok = apply(&mut S.write().unwrap(), name, value);
    if ok && save_now {
        save();
    }
    ok
}

/// The keyboard was left here by hand: the share of this screen's free area its centre sits at. The four screens used
/// last are kept, newest first. `save_spots` writes them.
pub fn keyboard_left(screen: [i32; 2], cx: f64, cy: f64) {
    let share = |x: f64| (x * 1000.0).round().clamp(0.0, 1000.0) as i32;
    let mut s = S.write().unwrap();
    let old = s.kb_spots;
    s.kb_spots = [None; 4];
    s.kb_spots[0] = Some([screen[0], screen[1], share(cx), share(cy)]);
    for (slot, o) in s.kb_spots[1..].iter_mut().zip(old.iter().flatten().filter(|o| o[..2] != screen)) {
        *slot = Some(*o);
    }
}

pub fn save_spots() {
    save();
}

/// What the keyboard page needs to draw itself (Settings › Look).
pub fn look() -> serde_json::Value {
    let s = get();
    serde_json::json!({ "theme": THEMES[s.theme], "accent": format!("#{:06X}", COLOURS[s.colour].1), "style": HL_STYLES[s.hl_style], "motion": HL_MOTIONS[s.hl_motion], "hints": s.key_hints, "shape": KEY_SHAPES[s.key_shape], "sounds": SOUNDS[s.sounds], "buttons": BUTTON_STYLES[style()] })
}

/// Everything, for the Settings page.
pub fn json() -> serde_json::Value {
    let s = get();
    serde_json::json!({
        "pointer-speed": s.speed, "pointer-response": RESPONSES[s.response].0, "pointer-boost": s.boost,
        "pointer-slowest": s.slowest, "scroll-speed": s.scroll, "second-jobs-card": s.card,
        "keyboard-auto-open": s.auto_open, "keyboard-snap": SNAPS[s.snap].0, "keyboard-size": s.kb_size,
        "start-with-windows": crate::startup::on(), "start-switched-on": s.start_on, "pad-connect-on": s.pad_on, "pad-gone-off": s.pad_off, "window-edges": crate::grab::EDGE_REACH[s.edges].0, "vibration": crate::pad::BUZZ_STRENGTH[s.buzz].0, "yes-button": if s.yes_right { "right" } else { "bottom" },
        "theme": THEMES[s.theme], "highlight-colour": COLOURS[s.colour].0, "highlight-style": HL_STYLES[s.hl_style], "highlight-motion": HL_MOTIONS[s.hl_motion], "button-hints-on-keys": s.key_hints, "key-shape": KEY_SHAPES[s.key_shape], "keyboard-sounds": SOUNDS[s.sounds],
        "button-style": BUTTON_STYLES[style()], "leave-hold": [format!("{:?}", s.leave_hold.0), format!("{:?}", s.leave_hold.1)], "leave-games": s.leave_games, "hold-time": HOLD_TIMES[s.hold_time], "hold-click": s.hold_click, "ludock": crate::leave::ludock_running(),
        // How things are now, for the page only (never saved with the settings).
        "on": crate::is_on(), "programs": crate::games::programs(),
        "ranges": { "pointer-speed": SPEED, "pointer-slowest": SLOWEST, "scroll-speed": SCROLL },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_lines_read_back_and_bad_lines_are_ignored() {
        let mut s = DEFAULT;
        assert!(apply(&mut s, "pointer-response", "precise"));
        assert!(apply(&mut s, "pointer-speed", "9"), "out of range is clamped, not refused");
        assert!(apply(&mut s, "second-jobs-card", "off"));
        assert!(apply(&mut s, "highlight-colour", "cherry"));
        assert!(apply(&mut s, "hold-click", "on") && s.hold_click && !DEFAULT.hold_click);
        assert!(apply(&mut s, "theme", "light"));
        assert!(!apply(&mut s, "highlight-style", "sparkly"));
        assert!(!apply(&mut s, "pointer-response", "wobbly"));
        assert!(!apply(&mut s, "nonsense", "on"));
        assert!(apply(&mut s, "settings-window", "-1920 40 -900 820"));
        assert!(!s.settings_max);
        assert!(apply(&mut s, "settings-window", "0 0 980 780 max") && s.settings_max, "closed maximised");
        assert!(!apply(&mut s, "settings-window", "10 10 5 5"), "an empty or flipped box is refused");
        assert!(apply(&mut s, "keyboard-spots", "0 0 500 1000 -1920 40 250 0") && s.kb_spots[1] == Some([-1920, 40, 250, 0]));
        assert!(!apply(&mut s, "keyboard-spots", "0 0 500"), "half a spot is refused");
        assert_eq!(s.speed, SPEED.1);
        let back = parse(&(lines(&s).join("\n") + "\nnot a line\nkeyboard-size = 7\n"));
        assert_eq!(back, s);
        assert!(lines(&DEFAULT).is_empty(), "defaults are not written");
        assert!(!parse("second-jobs-card = off").card, "the file written by the tray switch still reads");
    }
}
