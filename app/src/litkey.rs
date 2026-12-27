//! The lit key beside the pointer (W21-B, hand-over §13): one black edge as thick as the arrow's outline (no white rim),
//! side 13 of 40, corner 26 %, every edge on a whole pixel, at least 1 px clear of the user's own arrow. With the arrow
//! showing, the key is drawn into the arrow itself (cursorkey.rs: it can never trail); with other pointers (hand, text)
//! it is its own click-through window. Sized from the user's own pointer picture size, times each screen's scaling.
use crate::canvas::{self, Canvas};
use crate::cursorkey;
use crate::overlay::Overlay;
use std::time::Instant;
use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const INK: canvas::Rgb = canvas::hex(0x0B0F17);
/// The key's one edge: black, like the arrow's own outline (W21-B).
const EDGE: canvas::Rgb = canvas::hex(0x000000);

/// W21-B: the key for a pointer picture `b` px square, in whole pixels from the picture's top-left:
/// (x, y, side, edge, corner). Side 13 of 40, centre 31 of 40, edge as thick as the arrow's outline, corner 26 %.
/// Rounded like the design's table (halves to even: at 40 px the key starts at 24, not 25).
pub fn geometry(b: i32) -> (i32, i32, i32, i32, i32) {
    let r = |v: f64| v.round_ties_even() as i32;
    let u = b as f64 / 40.0;
    let side = r(13.0 * u);
    let xy = r(31.0 * u - side as f64 / 2.0);
    (xy, xy, side, r(b as f64 / 32.0).max(1), r(side as f64 * 0.26).max(2))
}

/// A smaller whole-pixel side (pressed 82 %, a step of the appear), and its offset inside the full side.
fn shrunk(side: i32, k: f32) -> (i32, i32) {
    let s = ((side as f64 * k as f64).round_ties_even() as i32).clamp(3, side);
    (s, (side - s) / 2)
}

/// Where the key goes on this arrow: the table's place, slid out along 45° until it keeps 1 px clear of the arrow's
/// solid pixels (a custom arrow can reach that far). Faint edge pixels (under half opaque) don't count.
pub fn place_on(arrow: &cursorkey::Arrow) -> (i32, i32) {
    let (mut x, mut y, side, ..) = geometry(arrow.w);
    let solid = |px: i32, py: i32| px >= 0 && py >= 0 && px < arrow.w && py < arrow.h && arrow.px[(py * arrow.w + px) as usize] >> 24 >= 128;
    for _ in 0..arrow.w {
        if !(y - 1..y + side + 1).any(|py| (x - 1..x + side + 1).any(|px| solid(px, py))) {
            break;
        }
        (x, y) = (x + 1, y + 1);
    }
    (x, y)
}

// ---- How big Windows draws the pointer on each screen ---------------------------------------------------------

fn dpi_at(p: POINT) -> u32 {
    unsafe {
        let m = MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST);
        let (mut dx, mut dy) = (96, 96);
        GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        dx
    }
}

fn arrow_showing() -> bool {
    unsafe {
        let mut ci: CURSORINFO = std::mem::zeroed();
        ci.cbSize = size_of::<CURSORINFO>() as u32;
        GetCursorInfo(&mut ci) != 0 && ci.hCursor == LoadCursorW(std::ptr::null_mut(), IDC_ARROW)
    }
}

fn system_dpi() -> f32 {
    unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForSystem() as f32 }
}

/// The pointer picture's size at the main scaling (CursorBaseSize × scaling: 32, 40, 48, 64, 96 …).
fn system_box() -> i32 {
    cursorkey::users_arrow().map_or((32.0 * system_dpi() / 96.0).round() as i32, |a| a.w)
}

/// The same on the screen at `p` (Windows resizes the pointer by that screen's scaling).
fn box_at(p: POINT) -> i32 {
    (system_box() as f32 * dpi_at(p) as f32 / system_dpi()).round() as i32
}
// ---- The key ------------------------------------------------------------------------------------------------

/// Draws the key (W21-B) for a pointer picture `b` px square, on a canvas of the full key's side: one black edge
/// and the user's colour inside, every edge on a whole pixel. `k` shrinks it (pressed 0.82, the appear's steps)
/// to a whole-pixel side, centred; `shade` darkens the colour (0.22 while held); `hold` = the RT hold ring (W16: how
/// far it has swept, its opacity): a dark ring inside, a lit rim and a lit centre kept, never under 1.5 px.
fn draw_key(b: i32, k: f32, shade: f32, hold: Option<(f32, f32)>) -> Canvas {
    let (_, _, side, e, corner) = geometry(b);
    let mut c = Canvas::new(side, side);
    let (s, o) = shrunk(side, k);
    let (s, o, e, r) = (s as f32, o as f32, e as f32, corner as f32);
    c.rrect(o, o, s, s, r.min(s / 2.0), EDGE, 1.0);
    let a = canvas::accent();
    c.rrect(o + e, o + e, s - 2.0 * e, s - 2.0 * e, (r - e).max(1.0), (a.0 * (1.0 - shade), a.1 * (1.0 - shade), a.2 * (1.0 - shade)), 1.0);
    if let Some((frac, alpha)) = hold {
        let m = e + (s * 0.12).round().max(1.0);
        c.ring_sweep(o + m, o + m, s - 2.0 * m, s - 2.0 * m, (r - m).max(1.0), (s * 0.14).max(1.5), INK, alpha, frac);
    }
    c
}

/// CSS cubic-bezier(0.2, 0, 0, 1) at progress `p` (0..1): the hold ring's sweep.
fn sweep_ease(p: f32) -> f32 {
    let p = p.clamp(0.0, 1.0);
    let bez = |a: f32, b: f32, t: f32| 3.0 * a * t * (1.0 - t).powi(2) + 3.0 * b * t * t * (1.0 - t) + t.powi(3);
    // Find t where x(t) = p (x rises steadily), then return y(t).
    let (mut lo, mut hi) = (0.0, 1.0);
    for _ in 0..24 {
        let mid = (lo + hi) / 2.0;
        if bez(0.2, 0.0, mid) < p { lo = mid } else { hi = mid }
    }
    bez(0.0, 1.0, (lo + hi) / 2.0)
}

/// W16 timing: the ring waits 120 ms after RT goes down, sweeps in 380 ms, stays; on let-go it fades in 120 ms.
const HOLD_WAIT: f32 = 0.12;
const HOLD_SWEEP: f32 = 0.38;
const HOLD_FADE: f32 = 0.12;

/// Find my pointer (W11-C): two rings spread from the key, 0.7 s each, 0.18 s apart, dark under-ring for contrast.
fn draw_rings(u: f32, t: f32) -> Canvas {
    let side = (110.0 * u).ceil() as i32;
    let mut c = Canvas::new(side, side);
    let m = side as f32 / 2.0;
    for start in [0.0, 0.18] {
        let p = ((t - start) / 0.7).clamp(0.0, 1.0);
        if p <= 0.0 || p >= 1.0 {
            continue;
        }
        let ease = 1.0 - (1.0 - p).powi(3);
        let r = (7.0 + 45.0 * ease) * u;
        let a = 1.0 - p;
        c.ring(m - r - u, m - r - u, 2.0 * (r + u), 2.0 * (r + u), r + u, 3.4 * u, INK, a * 0.6);
        c.ring(m - r, m - r, 2.0 * r, 2.0 * r, r, 2.0 * u, canvas::accent(), a);
    }
    c
}

fn spring(t: f32) -> f32 {
    if t <= 0.0 { 0.0 } else if t >= 1.0 { 1.0 } else { 1.0 - (-6.0 * t).exp() * (9.0 * t).cos() }
}

/// A key picture in the steps it changes by: (pointer size, side, shade, opacity, hold ring).
type Sig = (i32, i32, i32, i32, Option<(i32, i32)>);

pub struct LitKey {
    key: Overlay,
    rings: Overlay,
    bx: i32,
    on_at: Option<Instant>,
    off_at: Option<Instant>,
    held: (bool, Instant),
    find_at: Option<Instant>,
    last: Option<(i32, i32)>,
    hidden: bool,
    /// RT held since, or let go at (with how far the ring had swept).
    rt: Option<Instant>,
    rt_off: Option<(Instant, f32)>,
    /// Inlay's arrow (key inside) in place since, and which picture.
    cur: Option<(Instant, Sig)>,
}

impl LitKey {
    pub fn new() -> LitKey {
        LitKey {
            key: Overlay::new(),
            rings: Overlay::new(),
            bx: 0,
            on_at: None,
            off_at: None,
            held: (false, Instant::now()),
            find_at: None,
            last: None,
            hidden: true,
            rt: None,
            rt_off: None,
            cur: None,
        }
    }

    /// RT (second jobs) held or not: the hold ring.
    pub fn layer(&mut self, held: bool) {
        match (held, self.rt) {
            (true, None) => (self.rt, self.rt_off) = (Some(Instant::now()), None),
            (false, Some(t)) => {
                let swept = t.elapsed().as_secs_f32() - HOLD_WAIT;
                self.rt = None;
                // Let go before the wait was over: it never showed, so nothing fades.
                self.rt_off = (swept > 0.0).then(|| (Instant::now(), sweep_ease(swept / HOLD_SWEEP)));
            }
            _ => {}
        }
    }

    /// The hold ring now (swept, opacity), and whether it is still changing.
    fn hold_ring(&mut self) -> (Option<(f32, f32)>, bool) {
        if let Some(t) = self.rt {
            let s = t.elapsed().as_secs_f32() - HOLD_WAIT;
            return if s <= 0.0 { (None, true) } else { (Some((sweep_ease(s / HOLD_SWEEP), 1.0)), s < HOLD_SWEEP + 0.05) };
        }
        if let Some((t, frac)) = self.rt_off {
            let f = t.elapsed().as_secs_f32() / HOLD_FADE;
            if f < 1.0 {
                return (Some((frac, 1.0 - f)), true);
            }
            self.rt_off = None;
            return (None, true); // one last frame without it
        }
        (None, false)
    }

    /// Switch on: appears with the logo's press (80 % → 100 %, small spring, ~0.45 s). Off: fades out.
    pub fn switch(&mut self, on: bool) {
        if on {
            (self.on_at, self.off_at) = (Some(Instant::now()), None);
        } else if self.on_at.is_some() {
            (self.on_at, self.off_at) = (None, Some(Instant::now()));
        }
        self.last = None;
    }

    /// While something is held (a click, a grabbed window) the key stays pressed: 82 %, 22 % darker.
    pub fn hold(&mut self, held: bool) {
        if held != self.held.0 {
            self.held = (held, Instant::now());
            self.last = None;
        }
    }

    pub fn find(&mut self) {
        self.find_at = Some(Instant::now());
    }

    /// Each tick: follow the pointer, animate. `hide`: a game in front, the keyboard open.
    pub fn tick(&mut self, hide: bool) {
        let p = crate::pointer::cursor();
        let showing = unsafe {
            let mut ci: CURSORINFO = std::mem::zeroed();
            ci.cbSize = size_of::<CURSORINFO>() as u32;
            GetCursorInfo(&mut ci) != 0 && ci.flags & CURSOR_SHOWING != 0 && !ci.hCursor.is_null() // a page may show none (Settings, steered by the controller)
        };
        // Faded out after switching off, or hidden: nothing to draw.
        let fade = self.off_at.map(|t| t.elapsed().as_secs_f32());
        if hide || !showing || (self.on_at.is_none() && fade.is_none_or(|f| f >= 0.12)) {
            if cursorkey::installed() {
                cursorkey::restore(); // the user's own arrow back (a game in front, off, the keyboard open)
                self.cur = None;
            }
            if !self.hidden {
                self.key.hide();
                self.rings.hide();
                self.hidden = true;
            }
            self.off_at = self.off_at.filter(|_| fade.is_some_and(|f| f < 0.12));
            return;
        }
        // Only look the screen up again when the pointer has moved.
        let bx = if self.last == Some((p.x, p.y)) && self.bx > 0 { self.bx } else { box_at(p) };
        let t_on = self.on_at.map_or(9.0, |t| t.elapsed().as_secs_f32());
        let t_held = self.held.1.elapsed().as_secs_f32();
        let (hold, hold_changing) = self.hold_ring();
        let moving = t_on < 0.5 || t_held < 0.5 || fade.is_some() || bx != self.bx || self.hidden || hold_changing;
        // Pressing is immediate (82 %, darker); the appear and the let-go spring back in whole-pixel steps.
        let look = |held: bool| {
            let (scale, shade) = if t_on < 0.5 {
                (0.8 + 0.2 * spring(t_on / 0.45), 0.0)
            } else if held {
                (0.82, 0.22)
            } else {
                (if t_held < 0.5 { 0.82 + 0.18 * spring(t_held / 0.45) } else { 1.0 }, 0.0)
            };
            let alpha = match fade {
                Some(f) => 1.0 - f / 0.12,
                None => (t_on / 0.12).min(1.0),
            };
            (scale, shade, alpha)
        };
        // What the picture would be, in the steps it can really change by: a new one is made only when this differs.
        let sig = |b: i32, (scale, shade, alpha): (f32, f32, f32), hold: Option<(f32, f32)>| -> Sig {
            (b, shrunk(geometry(b).2, scale).0, (shade * 10.0).round() as i32, (alpha * 4.0).round() as i32, hold.map(|(f, a)| ((f * 8.0).round() as i32, (a * 4.0).round() as i32)))
        };
        // The arrow showing: the key goes into the arrow itself, so it moves with it exactly. A new picture only
        // when it changes (a few per press or appear, W21 §1), and every 3 s in case something reloaded the pointers.
        if let Some(arrow) = arrow_showing().then(cursorkey::users_arrow).flatten().filter(|a| a.still) {
            if !self.hidden {
                self.key.hide();
                self.hidden = true;
            }
            // On a screen scaled unlike the main one Windows resizes every new pointer picture, and a stream of them
            // flickered there (Emre, 4 Dec): the finished look straight away instead.
            let plain = dpi_at(p) as f32 != system_dpi();
            let l = if plain { (if self.held.0 { 0.82 } else { 1.0 }, if self.held.0 { 0.22 } else { 0.0 }, 1.0) } else { look(self.held.0) };
            let h = if plain { hold.filter(|_| self.rt.is_some()).map(|(_, a)| (1.0, a)) } else { hold };
            let now = sig(arrow.w, l, h);
            if self.cur.as_ref().is_none_or(|(t, was)| *was != now || t.elapsed().as_secs() >= 3) {
                let (x, y) = place_on(&arrow);
                cursorkey::install(&arrow, &draw_key(arrow.w, l.0, l.1, h), (x - arrow.hot.0, y - arrow.hot.1), (now.3 as f32 / 4.0).min(1.0));
                self.cur = Some((Instant::now(), now));
            }
            (self.bx, self.last) = (bx, Some((p.x, p.y)));
            self.rings_tick(p, bx);
            return;
        }
        // Another pointer (hand, text): Inlay's arrow isn't showing then. An arrow that moves, inverts or can't be read:
        // the user's own back. Either way, the key window, placed as on the arrow (its tip scaled to this screen).
        if cursorkey::installed() && arrow_showing() {
            cursorkey::restore();
            self.cur = None;
        }
        let tip = cursorkey::users_arrow().map_or((0, 0), |a| ((a.hot.0 * bx + a.w / 2) / a.w, (a.hot.1 * bx + a.w / 2) / a.w));
        let (kx, ky, ..) = geometry(bx);
        let at = POINT { x: p.x + kx - tip.0, y: p.y + ky - tip.1 };
        if moving {
            let (scale, shade, alpha) = look(self.held.0);
            let c = draw_key(bx, scale, shade, hold);
            self.key.draw(&c, at.x, at.y, alpha);
            (self.bx, self.hidden, self.last) = (bx, false, Some((p.x, p.y)));
        } else if self.last != Some((p.x, p.y)) {
            let took = self.key.move_to(at.x, at.y);
            let now = self.key.at();
            if !took || (now.x, now.y) != (at.x, at.y) {
                crate::log::note(&format!("lit key not moved: asked {},{} got {},{} (accepted {took})", at.x, at.y, now.x, now.y));
            }
            self.last = Some((p.x, p.y));
        }
        self.rings_tick(p, bx);
    }

    /// Find my pointer: rings spreading from the key's centre.
    fn rings_tick(&mut self, p: POINT, bx: i32) {
        if let Some(t) = self.find_at.map(|t| t.elapsed().as_secs_f32()) {
            if t < 0.9 {
                let c = draw_rings(bx as f32 / 32.0, t);
                let tip = cursorkey::users_arrow().map_or((0, 0), |a| ((a.hot.0 * bx + a.w / 2) / a.w, (a.hot.1 * bx + a.w / 2) / a.w));
                let (kx, ky, side, ..) = geometry(bx);
                let centre = (p.x + kx - tip.0 + side / 2, p.y + ky - tip.1 + side / 2);
                self.rings.draw(&c, centre.0 - c.w / 2, centre.1 - c.h / 2, 1.0);
            } else {
                self.rings.hide();
                self.find_at = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// W21-B's table (docs/design-W21/W21-lit-key-table.json): 100 / 125 / 150 / 200 / 300 %.
    #[test]
    fn key_matches_the_design_table() {
        for (b, want) in [(32, (20, 20, 10, 1, 3)), (40, (24, 24, 13, 1, 3)), (48, (29, 29, 16, 2, 4)), (64, (39, 39, 21, 2, 5)), (96, (59, 59, 31, 3, 8))] {
            assert_eq!(geometry(b), want, "pointer {b} px");
        }
    }

    #[test]
    fn pressed_key_is_82_percent_in_whole_pixels() {
        assert_eq!(shrunk(16, 0.82), (13, 1));
        assert_eq!(shrunk(10, 1.0), (10, 0));
    }
}

/// `inlay.exe --key-shots <folder>`: the picture Inlay hands Windows for the user's own arrow at 100 / 150 / 200 %
/// (32 / 48 / 64 px), at rest, pressed and with RT held, on a white and a dark page, at 1× and 8× (for the design
/// review, W21). Made with exactly the code the pointer uses; nothing on screen changes.
pub fn shots(dir: &str) {
    for (pct, b) in [(100, 32), (150, 48), (200, 64)] {
        let Some(arrow) = cursorkey::users_arrow_at(b) else { return };
        let (x, y) = place_on(&arrow);
        crate::log::note(&format!("key shots: {pct} % pointer {b} px, key at {x},{y} (table {:?})", geometry(b)));
        for (state, k, shade, hold) in [("rest", 1.0, 0.0, None), ("pressed", 0.82, 0.22, None), ("rt-held", 1.0, 0.0, Some((1.0, 1.0)))] {
            let (w, h, px) = cursorkey::compose(&arrow, &draw_key(b, k, shade, hold), (x - arrow.hot.0, y - arrow.hot.1), 1.0);
            for (page, bg) in [("light", 0xFFFFFFu32), ("dark", 0x0B0B0D)] {
                for zoom in [1, 8] {
                    let _ = std::fs::write(format!("{dir}/key-{pct}-{state}-{page}-{zoom}x.bmp"), bmp(w, h, &px, bg, zoom));
                }
            }
        }
    }
}

/// A 24-bit BMP of premultiplied pixels over a flat `bg`, blown up `zoom` times (nearest pixel).
pub fn bmp(w: i32, h: i32, px: &[u32], bg: u32, zoom: i32) -> Vec<u8> {
    let (zw, zh) = (w * zoom, h * zoom);
    let row = ((zw * 3 + 3) / 4 * 4) as usize;
    let mut out = Vec::with_capacity(54 + row * zh as usize);
    let size = 54 + row * zh as usize;
    out.extend_from_slice(b"BM");
    for v in [size as u32, 0, 54, 40, zw as u32, zh as u32] {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&24u16.to_le_bytes());
    out.extend_from_slice(&[0u8; 24]);
    for zy in (0..zh).rev() {
        let start = out.len();
        for zx in 0..zw {
            let p = px[((zy / zoom) * w + zx / zoom) as usize];
            let a = p >> 24;
            for s in [0, 8, 16] {
                out.push((((p >> s) & 0xFF) + ((bg >> s) & 0xFF) * (255 - a) / 255) as u8);
            }
        }
        out.resize(start + row, 0);
    }
    out
}
