//! The controller as a mouse: moving, scrolling, slow-and-precise, holding mouse buttons. Feel from probe 6
//! (Emre's pick, 3 Dec: Straight curve, boost off, 1.5 screen heights a second, scroll 130 notches a second).
//! Absolute positioning, so Windows' "enhance pointer precision" never bends the feel.
use crate::synth::{self, Button};
use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// When the controller last pressed the left button (the keyboard opens by itself only after one of those).
pub static CLICKED: std::sync::Mutex<Option<std::time::Instant>> = std::sync::Mutex::new(None);

/// What the user tunes (Settings › Pointer; the first-run fitting finds it).
#[derive(Clone, Copy, Debug)]
pub struct Feel {
    /// Full tilt crosses this many screen heights a second.
    pub speed: f64,
    /// 1 = straight; higher = slower start, faster finish.
    pub curve: f64,
    /// LT fully pulled = this fraction of normal speed.
    pub slowest: f64,
    /// Full tilt on the right stick = this many wheel notches a second.
    pub scroll: f64,
    /// Held at full tilt, speed grows up to ×2 (long trips across screens).
    pub boost: bool,
}

/// Stick travel ignored around the centre (round, not square).
const DEAD: f64 = 0.15;
const SCROLL_CURVE: f64 = 2.0;
const BOOST: f64 = 2.0;
const BOOST_AFTER: f64 = 0.25;
const BOOST_RAMP: f64 = 0.4;

/// Stick (-1..1, y up) -> 0..1 strength with the dead zone and curve, in screen directions (y down).
pub fn shape(x: f64, y: f64, curve: f64) -> (f64, f64) {
    let r = (x * x + y * y).sqrt().min(1.0);
    if r <= DEAD {
        return (0.0, 0.0);
    }
    let m = ((r - DEAD) / (1.0 - DEAD)).powf(curve);
    (x / r * m, -y / r * m)
}

pub fn cursor() -> POINT {
    let mut p = POINT { x: 0, y: 0 };
    unsafe { GetCursorPos(&mut p) };
    p
}

#[derive(Default)]
pub struct Pointer {
    at: (f64, f64),
    placed: POINT,
    wheel: (f64, f64),
    full_for: f64,
    left: bool,
    right: bool,
    /// Alt held down while RT switches windows.
    alt: bool,
    /// Which way the right stick scrolls now: 1 up, -1 down, 0 resting or sideways.
    going: i8,
    /// The last way it scrolled, and when: a click of the stick often comes as the thumb eases off the tilt.
    went: Option<(i8, std::time::Instant)>,
}

/// Full wheel messages (270 notches each) for "to the top or end": ~2,000 notches, past the end of nearly any page.
const TO_END: usize = 8;
/// A stick click this soon after scrolling still means "that way".
const RECENT: std::time::Duration = std::time::Duration::from_millis(1000);

impl Pointer {
    pub fn new() -> Pointer {
        let c = cursor();
        Pointer { at: (c.x as f64, c.y as f64), placed: c, ..Default::default() }
    }

    /// Moves by the left stick (`slow` = LT, 0..1). Returns where the pointer now is, if Inlay moved it.
    pub fn step(&mut self, stick: (f64, f64), slow: f64, feel: &Feel, dt: f64) -> Option<POINT> {
        // A real mouse moved it: carry on from there.
        let c = cursor();
        if (c.x - self.placed.x).abs() + (c.y - self.placed.y).abs() > 1 {
            self.at = (c.x as f64, c.y as f64);
            self.placed = c;
        }
        let (mx, my) = self.travel(stick, slow, feel, dt);
        if mx == 0.0 && my == 0.0 {
            return None;
        }
        let (vx, vy, vw, vh) = unsafe {
            (
                GetSystemMetrics(SM_XVIRTUALSCREEN) as f64,
                GetSystemMetrics(SM_YVIRTUALSCREEN) as f64,
                GetSystemMetrics(SM_CXVIRTUALSCREEN) as f64,
                GetSystemMetrics(SM_CYVIRTUALSCREEN) as f64,
            )
        };
        self.at = ((self.at.0 + mx).clamp(vx, vx + vw - 1.0), (self.at.1 + my).clamp(vy, vy + vh - 1.0));
        let p = POINT { x: self.at.0.round() as i32, y: self.at.1.round() as i32 };
        if (p.x, p.y) == (self.placed.x, self.placed.y) {
            return None;
        }
        synth::pointer_to(p.x, p.y);
        self.placed = p;
        Some(p)
    }

    /// How far (px) the left stick asks to go this tick, with the user's feel; moves nothing (a carried window uses it
    /// directly, so a window still moves when the pointer is against the screen's edge).
    pub fn travel(&mut self, stick: (f64, f64), slow: f64, feel: &Feel, dt: f64) -> (f64, f64) {
        let (mx, my) = shape(stick.0, stick.1, feel.curve);
        self.full_for = if (mx * mx + my * my).sqrt() > 0.9 { self.full_for + dt } else { 0.0 };
        let boost = if feel.boost { 1.0 + (BOOST - 1.0) * ((self.full_for - BOOST_AFTER) / BOOST_RAMP).clamp(0.0, 1.0) } else { 1.0 };
        let speed = feel.speed * unsafe { GetSystemMetrics(SM_CYSCREEN) } as f64 * (1.0 - (1.0 - feel.slowest) * slow.clamp(0.0, 1.0)) * boost * dt;
        (mx * speed, my * speed)
    }

    /// Scrolls by the right stick: small wheel steps carried between ticks (smooth where programs allow it). `slow` (LT)
    /// slows it like the pointer (Emre, 10 Dec 2026).
    pub fn scroll(&mut self, stick: (f64, f64), slow: f64, feel: &Feel, dt: f64) {
        let (sx, sy) = shape(stick.0, stick.1, SCROLL_CURVE);
        let rate = feel.scroll * 120.0 * (1.0 - (1.0 - feel.slowest) * slow.clamp(0.0, 1.0)) * dt;
        self.wheel.0 += sx * rate;
        self.wheel.1 += -sy * rate; // stick up = scroll up
        self.going = if sy == 0.0 || sx.abs() > sy.abs() { 0 } else if sy < 0.0 { 1 } else { -1 };
        if self.going != 0 {
            self.went = Some((self.going, std::time::Instant::now()));
        }
        let (h, v) = (self.wheel.0.trunc() as i32, self.wheel.1.trunc() as i32);
        if v != 0 || h != 0 {
            synth::scroll(v, h);
            self.wheel.0 -= h as f64;
            self.wheel.1 -= v as f64;
        }
        if sx == 0.0 {
            self.wheel.0 = 0.0;
        }
        if sy == 0.0 {
            self.wheel.1 = 0.0;
        }
    }

    /// The right stick pressed in while it scrolls up or down: all the way there, under the pointer like the wheel
    /// (Thimble's). A wheel message carries at most 32767, so a few full ones. The click often comes as the thumb eases
    /// off the tilt (Emre, 10 Dec 2026: "works sometimes"), so the way it scrolled within the last second counts too.
    pub fn to_end(&mut self) {
        let dir = if self.going != 0 { self.going } else { self.went.filter(|(_, t)| t.elapsed() < RECENT).map_or(0, |(d, _)| d) };
        crate::log::note(&format!("to the {}: stick {}", if dir > 0 { "top" } else if dir < 0 { "end" } else { "(no way)" }, if self.going != 0 { "tilted" } else { "resting" }));
        for _ in 0..TO_END {
            synth::scroll(dir as i32 * 270 * 120, 0);
        }
    }

    pub fn button(&mut self, b: Button, down: bool) {
        let held = match b {
            Button::Left => &mut self.left,
            Button::Right => &mut self.right,
            _ => { synth::button(b, down); return; } // the other buttons: held by buttons::Held
        };
        if *held != down {
            let left = matches!(b, Button::Left);
            synth::button(b, down);
            *held = down;
            if down && left {
                *CLICKED.lock().unwrap() = Some(std::time::Instant::now());
            }
        }
    }

    /// Alt down for window switching (held exactly as long as RT), or up.
    pub fn alt(&mut self, down: bool) {
        if self.alt != down {
            // Refused over a window run as administrator: then no switcher is open, and nothing may wait for one.
            self.alt = synth::hold(windows_sys::Win32::UI::Input::KeyboardAndMouse::VK_MENU, down) != 0 && down;
        }
    }

    pub fn alt_held(&self) -> bool {
        self.alt
    }

    /// Puts the pointer at a spot (RT + left stick click: the other screen).
    pub fn jump(&mut self, p: POINT) {
        synth::pointer_to(p.x, p.y);
        self.at = (p.x as f64, p.y as f64);
        self.placed = p;
    }

    pub fn left_held(&self) -> bool {
        self.left
    }

    pub fn holding(&self) -> bool {
        self.left || self.right
    }

    /// Lets go of anything held, so nothing ever stays stuck (switching off, a game in front, pad gone).
    pub fn release_all(&mut self) {
        self.button(Button::Left, false);
        self.button(Button::Right, false);
        self.alt(false);
        self.wheel = (0.0, 0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::shape;

    #[test]
    fn dead_zone_and_full_tilt() {
        assert_eq!(shape(0.09, -0.09, 1.0), (0.0, 0.0), "resting stick drift does nothing");
        let (x, y) = shape(1.0, 0.0, 1.0);
        assert!((x - 1.0).abs() < 1e-9 && y == 0.0, "full right = full speed right");
        assert!(shape(0.0, 1.0, 1.0).1 < -0.99, "stick up = pointer up");
        let (half, _) = shape(0.5, 0.0, 2.2);
        assert!(half > 0.0 && half < 0.3, "with a steep curve, half tilt is fine control");
    }
}
