//! The state chip (design W3-A): top centre of the screen with the pointer, for 2 s on each change, then the tray
//! icon carries the state. "Inlay on · [View]+[Menu] hold to switch off". Sizes are the design's (logical px).
use crate::canvas::{self, Canvas};
use crate::jobs::Button;
use crate::overlay::Overlay;
use std::time::{Duration, Instant};
use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum State {
    On,
    Off,
    Paused,
    /// A program that reads the controller itself is in front (games.rs `reads_pad_itself`): never on the chip.
    Aside(&'static str),
}

const SHOW: f32 = 2.0;
const IN: f32 = 0.14; // rise 12 px + fade in (hand-over §4 motion)
const OUT: f32 = 0.12; // sink 8 px + fade out

pub struct Chip {
    ov: Overlay,
    c: Option<Canvas>,
    at: (i32, i32),
    scale: f32,
    start: Instant,
}

/// Top centre and scale of the screen the pointer is on.
fn screen() -> (i32, i32, f32) {
    unsafe {
        let mut p = POINT { x: 0, y: 0 };
        GetCursorPos(&mut p);
        let m = MonitorFromPoint(p, MONITOR_DEFAULTTOPRIMARY);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(m, &mut mi);
        let (mut dx, mut dy) = (96, 96);
        GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        let r = mi.rcWork;
        ((r.left + r.right) / 2, r.top, dx as f32 / 96.0)
    }
}

fn build(state: State, chord: (Button, Button), s: f32) -> Canvas {
    let title = match state {
        State::On => "Inlay on",
        State::Off => "Inlay off",
        State::Paused | State::Aside(_) => "Paused · game in front",
    };
    let hint = match state {
        State::On => Some("hold to switch off"),
        State::Off => Some("hold to switch on"),
        State::Paused | State::Aside(_) => None,
    };
    draw(title, hint, state == State::On, chord, s)
}

/// The chip: Inlay's symbol (lit when `lit`), a title, and the chord with its hint when there is one.
fn draw(title: &str, hint: Option<&str>, lit: bool, chord: (Button, Button), s: f32) -> Canvas {
    let (size, small) = (17.0 * s, 14.0 * s);
    let (pad_l, pad_r, h, sym, gap, bd) = (12.0 * s, 18.0 * s, 42.0 * s, 26.0 * s, 10.0 * s, 22.0 * s);
    let tw = canvas::measure(title, size).0;
    let mut w = pad_l + sym + gap + tw + pad_r;
    if let Some(hint) = hint {
        w += gap + canvas::measure("·", size).0 + gap + bd + 6.0 * s + canvas::measure("+", small).0 + 6.0 * s + bd + 6.0 * s + canvas::measure(hint, size).0;
    }
    let mut c = Canvas::new(w.ceil() as i32, h.ceil() as i32);
    c.rrect(0.0, 0.0, w.ceil(), h.ceil(), h / 2.0, canvas::CARD, 0.95);
    c.ring(0.0, 0.0, w.ceil(), h.ceil(), h / 2.0, s.max(1.0), canvas::TEXT, 0.08);
    c.symbol(pad_l, (h - sym) / 2.0, sym, if lit { canvas::accent() } else { canvas::TEXT2 }, canvas::KEY_WHITE, if lit { 1.0 } else { 0.6 });
    let mut x = pad_l + sym + gap;
    let line_y = |th: f32| (h - th) / 2.0;
    x += c.text(x, line_y(canvas::measure(title, size).1), title, size, canvas::TEXT, 1.0);
    if let Some(hint) = hint {
        x += gap;
        x += c.text(x, line_y(canvas::measure("·", size).1), "·", size, canvas::TEXT2, 1.0) + gap;
        crate::badge::draw(&mut c, chord.0, x, h / 2.0, bd / 13.0);
        x += bd + 6.0 * s;
        x += c.text(x, line_y(canvas::measure("+", small).1), "+", small, canvas::TEXT2, 1.0) + 6.0 * s;
        crate::badge::draw(&mut c, chord.1, x, h / 2.0, bd / 13.0);
        x += bd + 6.0 * s;
        c.text(x, line_y(canvas::measure(hint, size).1), hint, size, canvas::TEXT2, 1.0);
    }
    c
}

/// How to use something with the controller, one pill: [A] Switch · [B] Stay (the window switcher, leave.rs).
/// Bottom centre of the screen with the pointer, clear of Windows' own switcher in the middle. Returns where it goes.
pub fn how_to(items: &[(Button, &str)]) -> (Canvas, i32, i32) {
    let (cx, _, s) = screen();
    let (size, pad, h, bd, gap) = (16.0 * s, 16.0 * s, 40.0 * s, 22.0 * s, 18.0 * s);
    let w = pad * 2.0 + items.iter().map(|(_, t)| bd + 8.0 * s + canvas::measure(t, size).0).sum::<f32>() + gap * (items.len().max(1) - 1) as f32;
    let mut c = Canvas::new(w.ceil() as i32, h.ceil() as i32);
    c.rrect(0.0, 0.0, w.ceil(), h.ceil(), h / 2.0, canvas::CARD, 0.95);
    c.ring(0.0, 0.0, w.ceil(), h.ceil(), h / 2.0, s.max(1.0), canvas::TEXT, 0.08);
    let mut x = pad;
    for (b, t) in items {
        crate::badge::draw(&mut c, *b, x, h / 2.0, bd / 13.0);
        x += bd + 8.0 * s;
        x += c.text(x, (h - canvas::measure(t, size).1) / 2.0, t, size, canvas::TEXT, 1.0) + gap;
    }
    let bottom = unsafe {
        let mut p = POINT { x: 0, y: 0 };
        GetCursorPos(&mut p);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(MonitorFromPoint(p, MONITOR_DEFAULTTOPRIMARY), &mut mi);
        mi.rcWork.bottom
    };
    let (x, y) = (cx - c.w / 2, bottom - c.h - (48.0 * s) as i32);
    (c, x, y)
}

impl Chip {
    pub fn new() -> Chip {
        Chip { ov: Overlay::new(), c: None, at: (0, 0), scale: 1.0, start: Instant::now() }
    }

    pub fn show(&mut self, state: State, chord: (Button, Button)) {
        let s = screen().2;
        self.put(build(state, chord, s));
    }

    /// A short message in the same place ("Can't move this window").
    pub fn note(&mut self, text: &str, chord: (Button, Button)) {
        let s = screen().2;
        self.put(draw(text, None, false, chord, s));
    }

    fn put(&mut self, c: Canvas) {
        let (cx, top, s) = screen();
        self.at = (cx - c.w / 2, top + (24.0 * s) as i32);
        self.scale = s;
        self.c = Some(c);
        self.start = Instant::now();
    }

    /// Draws the next frame. False once it has gone.
    pub fn tick(&mut self) -> bool {
        let Some(c) = &self.c else { return false };
        let t = self.start.elapsed().as_secs_f32();
        let ease = |u: f32| 1.0 - (1.0 - u.clamp(0.0, 1.0)).powi(3);
        let (alpha, dy) = if t < IN {
            (ease(t / IN), 12.0 * (1.0 - ease(t / IN)))
        } else if t < SHOW {
            (1.0, 0.0)
        } else if t < SHOW + OUT {
            let u = ease((t - SHOW) / OUT);
            (1.0 - u, 8.0 * u)
        } else {
            self.ov.hide();
            self.c = None;
            return false;
        };
        self.ov.draw(c, self.at.0, self.at.1 + (dy * self.scale) as i32, alpha);
        true
    }

    /// Time until the next frame is needed (a frame each refresh while moving, nothing while still).
    pub fn wait(&self) -> Option<Duration> {
        self.c.as_ref()?;
        let t = self.start.elapsed().as_secs_f32();
        Some(if t < IN || t >= SHOW { Duration::ZERO } else { Duration::from_secs_f32(SHOW - t) })
    }
}
