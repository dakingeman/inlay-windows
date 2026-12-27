//! The layer card (design hand-over §1): hold RT a moment and a small card by the pointer lists what each button
//! does now, read from the map. A quick RT + button never shows it, and using a second job hides it at once.
//! The same card for View held: your shortcuts (controller-language.md rule 5, "show it, don't make people remember").
use crate::canvas::{self, Canvas};
use crate::badge;
use crate::jobs::{self, Button, Layer, Mode};
use crate::overlay::Overlay;
use std::time::Instant;
use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};

/// Held this long before it shows (seconds).
const AFTER: f32 = 0.35;
const IN: f32 = 0.14;
const OUT: f32 = 0.12;

/// The second jobs now (W26: the user's own included), each with its words.
type Line = (Vec<Button>, Option<&'static str>, String);

fn lines(layer: Layer) -> Vec<Line> {
    let live = crate::buttons::live();
    jobs::lines(&live.map, Mode::Pointer, layer).into_iter().map(|(b, w, j)| (b, w, crate::buttons::job_name(j))).collect()
}

fn build(layer: Layer, s: f32) -> Canvas {
    let (size, pad, row, gap, k) = (14.0 * s, 12.0 * s, 25.0 * s, 14.0 * s, 1.45 * s); // k: Android's badge size in lists
    let lines = lines(layer);
    let title = if layer == Layer::Shortcut { "Your shortcuts" } else { "Second jobs" };
    let bgap = 3.0 * k;
    let who_w = |l: &Line| l.0.iter().map(|&b| badge::width(b, k) + bgap).sum::<f32>() - bgap + l.1.map_or(0.0, |w| 5.0 * k + canvas::measure(w, size).0);
    let lw = lines.iter().map(who_w).fold(0.0, f32::max);
    let jw = lines.iter().map(|l| canvas::measure(&l.2, size).0).fold(0.0, f32::max);
    let rt = if layer == Layer::Shortcut { crate::buttons::SHORTCUT_BUTTON } else { crate::buttons::live().layer_button().unwrap_or(Button::RT) };
    let tw = badge::width(rt, k) + 8.0 * s + canvas::measure(title, size).0;
    let w = (pad + lw + gap + jw + pad).max(pad * 2.0 + tw).ceil();
    let head = 32.0 * s;
    let h = (head + row * lines.len() as f32 + pad * 0.5).ceil();
    let mut c = Canvas::new(w as i32, h as i32);
    c.rrect(0.0, 0.0, w, h, 12.0 * s, canvas::CARD, 0.96);
    c.ring(0.0, 0.0, w, h, 12.0 * s, s.max(1.0), canvas::TEXT, 0.08);
    let mid = |top: f32, height: f32, t: &str| top + (height - canvas::measure(t, size).1) / 2.0;
    let hx = badge::draw(&mut c, rt, pad, head / 2.0 + s, k) + 8.0 * s;
    c.text(hx, mid(s, head, title), title, size, canvas::accent(), 1.0);
    for (i, l) in lines.iter().enumerate() {
        let y = head + row * i as f32;
        let mut x = pad;
        for &b in &l.0 {
            x = badge::draw(&mut c, b, x, y + row / 2.0, k) + bgap;
        }
        if let Some(word) = l.1 {
            c.text(x - bgap + 5.0 * k, mid(y, row, word), word, size, canvas::TEXT2, 1.0);
        }
        c.text(pad + lw + gap, mid(y, row, &l.2), &l.2, size, canvas::TEXT, 1.0);
    }
    c
}

/// Work area and scale of the screen at `p`.
pub fn screen_at(p: POINT) -> (windows_sys::Win32::Foundation::RECT, f32) {
    unsafe {
        let m = MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(m, &mut mi);
        let (mut dx, mut dy) = (96, 96);
        GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        (mi.rcWork, dx as f32 / 96.0)
    }
}

pub struct Card {
    layer: Layer,
    ov: Overlay,
    c: Option<(Canvas, f32, usize, usize)>, // drawn at this scale, in this button style, from this map
    held_at: Option<Instant>,
    used: bool,
    alpha: f32,
    last: (Instant, f32, POINT),
}

impl Card {
    pub fn new(layer: Layer) -> Card {
        Card { layer, ov: Overlay::new(), c: None, held_at: None, used: false, alpha: 0.0, last: (Instant::now(), -1.0, POINT { x: 0, y: 0 }) }
    }

    /// On the screen for a button still held.
    pub fn up(&self) -> bool {
        self.held_at.is_some() && self.alpha > 0.0
    }

    /// Each tick: `held` = RT down in pointer mode; `used` = a second job fired during this hold.
    pub fn tick(&mut self, held: bool, used: bool) {
        let now = Instant::now();
        let dt = (now - self.last.0).as_secs_f32();
        self.last.0 = now;
        let held = held && crate::settings::get().card && !(self.layer == Layer::Shortcut && lines(Layer::Shortcut).is_empty());
        if held {
            self.held_at.get_or_insert(now);
            self.used |= used;
        } else {
            (self.held_at, self.used) = (None, false);
        }
        let want = !self.used && self.held_at.is_some_and(|t| t.elapsed().as_secs_f32() >= AFTER);
        self.alpha = if want { (self.alpha + dt / IN).min(1.0) } else { (self.alpha - dt / OUT).max(0.0) };
        if self.alpha == 0.0 {
            // The picture is kept (under 2 MB): drawing it again each time held up the pointer for 20 to 45 ms.
            if self.last.1 >= 0.0 {
                self.ov.hide();
                self.last.1 = -1.0;
            }
            return;
        }
        let p = crate::pointer::cursor();
        let (r, s) = screen_at(p);
        let st = crate::settings::style();
        let map = std::sync::Arc::as_ptr(&crate::buttons::live()) as usize;
        if self.c.as_ref().is_none_or(|(_, cs, cst, cm)| *cs != s || *cst != st || *cm != map) {
            self.c = Some((build(self.layer, s), s, st, map));
            self.last.1 = -1.0;
        }
        let Some((c, _, _, _)) = &self.c else { return };
        // Right of the lit key; flipped left near the screen's edge; never off the bottom.
        let mut x = p.x + (64.0 * s) as i32;
        if x + c.w > r.right {
            x = p.x - (24.0 * s) as i32 - c.w;
        }
        let y = (p.y + (8.0 * s) as i32).min(r.bottom - c.h).max(r.top);
        let ease = 1.0 - (1.0 - self.alpha).powi(3);
        let rise = ((1.0 - ease) * 8.0 * s) as i32;
        if self.last.1 < 0.0 {
            self.ov.draw(c, x, y + rise, ease);
            self.last.1 = self.alpha;
        } else if self.last.1 != self.alpha {
            self.ov.show(x, y + rise, ease);
            self.last.1 = self.alpha;
        } else if (self.last.2.x, self.last.2.y) != (p.x, p.y) {
            self.ov.move_to(x, y);
        }
        self.last.2 = p;
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_job_on_two_buttons_is_one_line() {
        let l = super::lines(crate::jobs::Layer::Second);
        use crate::jobs::Button;
        assert!(l.iter().any(|(b, _, j)| *b == [Button::Left, Button::Right] && *j == "Switch windows"), "{l:?}");
        assert_eq!(l.iter().filter(|(_, _, j)| *j == "Switch windows").count(), 1);
        assert!(l.iter().any(|(b, w, _)| *b == [Button::L3] && *w == Some("click")), "a stick press says so");
    }
}

/// Review pictures of both cards as the app draws them (your buttons included), at three scalings: `--card-shots <folder>`.
pub fn shots(dir: &str) {
    for pct in [100, 150, 200] {
        for (layer, name) in [(Layer::Second, "rt"), (Layer::Shortcut, "view")] {
            let c = build(layer, pct as f32 / 100.0);
            let _ = std::fs::write(format!("{dir}/card-{name}-{pct}.bmp"), crate::litkey::bmp(c.w, c.h, &c.bgra(), 0x2A3442, 1));
        }
    }
}
