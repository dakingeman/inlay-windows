//! The quick actions wheel (design hand-over §1, W3-D): hold RB, push the right stick towards a slot, let go. B
//! cancels. Eight slots from `jobs::WHEEL`, clockwise from the top. Opens where the pointer is (kept on its screen)
//! and stays there; the picked slot is filled with the user's colour.
use crate::badge;
use crate::canvas::{self, Canvas};
use crate::jobs::{Button, Job, WHEEL};
use crate::overlay::Overlay;
use std::time::Instant;
use windows_sys::Win32::Foundation::POINT;

const IN: f32 = 0.12;
const OUT: f32 = 0.10;
/// The stick picks a slot once pushed this far; nearer the middle the last pick stays (the stick springs back).
const REACH: f64 = 0.5;
/// Degrees past a slot's edge before the next slot takes over, so a push along a border doesn't flicker.
const STICKY: f64 = 6.0;

/// The slot the right stick points at (y up is positive), or `last` when it is near the middle or close to the
/// border of `last`'s slot.
pub fn pick(stick: (f64, f64), last: Option<usize>) -> Option<usize> {
    let (x, y) = stick;
    if x.hypot(y) < REACH {
        return last;
    }
    let a = x.atan2(y).to_degrees().rem_euclid(360.0); // 0 = up, clockwise
    if let Some(l) = last {
        let off = (a - l as f64 * 45.0 + 540.0).rem_euclid(360.0) - 180.0;
        if off.abs() <= 22.5 + STICKY {
            return last;
        }
    }
    Some(((a / 45.0).round() as usize) % 8)
}

/// A slot's words: the job's own name, shorter where the wheel's list (W3-D) is.
fn label(j: Job) -> &'static str {
    match j {
        Job::OpenKeyboard => "Keyboard",
        _ => j.name(),
    }
}

/// The slots' pills: centre (from the wheel's centre) and width, all PH × s tall. W32 #9: on a circle of radius 152, so
/// neighbours keep 12 or more apart (the design said 140, but Keyboard and Switch windows, top and top-right, only part
/// vertically: 140 left 9; 12 needs 151; they were 4–8 on the old 124 × 120 oval).
const PH: f32 = 32.0;
const RADIUS: f32 = 152.0;
fn slots(s: f32) -> Vec<(f32, f32, f32)> {
    (0..8).map(|i| {
        let a = (i as f32 * 45.0).to_radians();
        (a.sin() * RADIUS * s, -a.cos() * RADIUS * s, canvas::measure_w(label(WHEEL[i]), 14.0 * s, true).0 + 28.0 * s)
    }).collect()
}

fn build(s: f32, picked: Option<usize>) -> Canvas {
    // Badges 20 tall (W31 #4; badge.rs draws them 13 k tall).
    let (size, ph, k) = (14.0 * s, PH * s, 20.0 / 13.0 * s);
    let sl = slots(s);
    // Just big enough for the slots' far corners and a margin.
    let half = sl.iter().map(|&(x, y, w)| (x.abs() + w / 2.0).hypot(y.abs() + ph / 2.0)).fold(0.0, f32::max);
    let half = (half + 14.0 * s).ceil();
    let side = (2.0 * half) as i32;
    let mut c = Canvas::new(side, side);
    let (cx, cy) = (half, half);
    c.rrect(0.0, 0.0, 2.0 * half, 2.0 * half, half, canvas::CARD, 0.96);
    c.ring(0.0, 0.0, 2.0 * half, 2.0 * half, half, s.max(1.0), canvas::TEXT, 0.08);
    for (i, j) in WHEEL.iter().enumerate() {
        let (x, y, w) = sl[i];
        let (x, y, t) = (cx + x, cy + y, label(*j));
        let (l, top) = (x - w / 2.0, y - ph / 2.0);
        let ink = if picked == Some(i) {
            c.rrect(l, top, w, ph, ph / 2.0, canvas::accent(), 1.0);
            c.ring(l, top, w, ph, ph / 2.0, s.max(1.0), canvas::CARD, 1.0);
            canvas::CARD
        } else {
            c.rrect(l, top, w, ph, ph / 2.0, canvas::TEXT, 0.06);
            canvas::TEXT
        };
        let (tw, th) = canvas::measure_w(t, size, true);
        c.text_w(x - tw / 2.0, y - th / 2.0, t, size, true, ink, 1.0);
    }
    // The middle: the picked job's name, or the stick that picks; under it, how to cancel.
    let line = |c: &mut Canvas, b: Button, t: &str, y: f32| {
        let w = badge::width(b, k) + 5.0 * s + canvas::measure(t, 13.0 * s).0;
        let x = badge::draw(c, b, cx - w / 2.0, y, k) + 5.0 * s;
        c.text(x, y - canvas::measure(t, 13.0 * s).1 / 2.0, t, 13.0 * s, canvas::TEXT2, 1.0);
    };
    match picked {
        Some(i) => {
            let t = label(WHEEL[i]);
            let (tw, th) = canvas::measure_w(t, 16.0 * s, true);
            c.text_w(cx - tw / 2.0, cy - 12.0 * s - th / 2.0, t, 16.0 * s, true, canvas::TEXT, 1.0);
            line(&mut c, Button::RB, "Let go", cy + 16.0 * s);
        }
        None => {
            line(&mut c, Button::RightStick, "Pick", cy - 15.0 * s);
            line(&mut c, Button::B, "Cancel", cy + 15.0 * s);
        }
    }
    c
}

pub struct Wheel {
    ov: Overlay,
    open: bool,
    picked: Option<usize>,
    at: POINT,
    alpha: f32,
    c: Option<(Canvas, f32, Option<usize>, usize)>, // scale, pick, button style
    last: Instant,
    shown: f32,
}

impl Wheel {
    pub fn new() -> Wheel {
        Wheel { ov: Overlay::new(), open: false, picked: None, at: POINT { x: 0, y: 0 }, alpha: 0.0, c: None, last: Instant::now(), shown: -1.0 }
    }

    pub fn is_open(&self) -> bool {
        self.open
    }

    pub fn open(&mut self) {
        (self.open, self.picked, self.at) = (true, None, crate::pointer::cursor());
    }

    /// Closed without doing anything (B, Inlay off, a game, the controller gone): fades out.
    pub fn cancel(&mut self) {
        self.open = false;
    }

    /// RB let go: the picked job, and the wheel gone at once so a screenshot never catches it.
    pub fn fire(&mut self) -> Option<Job> {
        self.open = false;
        self.alpha = 0.0;
        self.draw();
        self.picked.map(|i| WHEEL[i])
    }

    /// The right stick, while open. True when the pick changed (a tick on the controller).
    pub fn steer(&mut self, stick: (f64, f64)) -> bool {
        let p = pick(stick, self.picked);
        std::mem::replace(&mut self.picked, p) != p
    }

    pub fn tick(&mut self) {
        let now = Instant::now();
        let dt = (now - self.last).as_secs_f32();
        self.last = now;
        self.alpha = if self.open { (self.alpha + dt / IN).min(1.0) } else { (self.alpha - dt / OUT).max(0.0) };
        self.draw();
    }

    fn draw(&mut self) {
        if self.alpha == 0.0 {
            if self.c.take().is_some() {
                self.ov.hide();
                self.shown = -1.0;
            }
            return;
        }
        let (r, s) = crate::card::screen_at(self.at);
        let st = crate::settings::style();
        let fresh = self.c.as_ref().is_none_or(|(_, cs, cp, cst)| *cs != s || *cp != self.picked || *cst != st);
        if fresh {
            self.c = Some((build(s, self.picked), s, self.picked, st));
        }
        let Some((c, _, _, _)) = &self.c else { return };
        let x = (self.at.x - c.w / 2).clamp(r.left, (r.right - c.w).max(r.left));
        let y = (self.at.y - c.h / 2).clamp(r.top, (r.bottom - c.h).max(r.top));
        let ease = 1.0 - (1.0 - self.alpha).powi(3);
        if fresh {
            self.ov.draw(c, x, y, ease);
        } else if self.shown != self.alpha {
            self.ov.show(x, y, ease);
        }
        self.shown = self.alpha;
    }
}

/// Review pictures (`inlay.exe --wheel-shots <folder>`): nothing picked and each slot picked, at 100, 150 and 200 %.
pub fn shots(dir: &str) {
    for pct in [100, 150, 200] {
        let s = pct as f32 / 100.0;
        for p in std::iter::once(None).chain((0..8).map(Some)) {
            let c = build(s, p);
            let name = p.map_or("none".to_string(), |i| format!("{i}"));
            let _ = std::fs::write(format!("{dir}/wheel-{pct}-{name}.bmp"), crate::litkey::bmp(c.w, c.h, &c.bgra(), 0x2A3442, 1));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{pick, slots, PH};

    /// W32 #9: neighbouring pills keep 12 or more apart, at every scale.
    #[test]
    fn wheel_pills_keep_apart() {
        for s in [1.0f32, 1.25, 1.5, 2.0] {
            let sl = slots(s);
            for i in 0..8 {
                let ((x1, y1, w1), (x2, y2, w2)) = (sl[i], sl[(i + 1) % 8]);
                let dx = ((x1 - x2).abs() - (w1 + w2) / 2.0).max(0.0);
                let dy = ((y1 - y2).abs() - PH * s).max(0.0);
                let gap = dx.hypot(dy) / s;
                assert!(gap >= 12.0, "slots {i} and {} are {gap:.1} apart at {s}x", (i + 1) % 8);
            }
        }
    }

    #[test]
    fn the_stick_picks_a_slot_and_keeps_it() {
        assert_eq!(pick((0.0, 1.0), None), Some(0), "up is the first slot");
        assert_eq!(pick((1.0, 0.0), None), Some(2), "right is the third, clockwise");
        assert_eq!(pick((0.0, -1.0), None), Some(4));
        assert_eq!(pick((-0.7, 0.7), None), Some(7), "up-left");
        assert_eq!(pick((0.1, 0.1), None), None, "near the middle picks nothing");
        assert_eq!(pick((0.0, 0.0), Some(3)), Some(3), "the stick springing back keeps the pick");
        // 25° from up is past the border (22.5°) but within the sticky margin: up stays.
        let a = 25f64.to_radians();
        assert_eq!(pick((a.sin(), a.cos()), Some(0)), Some(0));
        assert_eq!(pick((a.sin(), a.cos()), None), Some(1));
        let a = 35f64.to_radians();
        assert_eq!(pick((a.sin(), a.cos()), Some(0)), Some(1));
    }
}
