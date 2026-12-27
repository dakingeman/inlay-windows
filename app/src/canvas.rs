//! A tiny software canvas for Inlay's small overlays (chip, tray icon, later the lit key): anti-aliased rounded
//! shapes, Inlay's symbol and text in Atkinson Hyperlegible Next. Premultiplied colour, so it goes straight into a
//! layered window. No graphics library: a few hundred pixels a frame need none.
use std::sync::Once;
use windows_sys::Win32::Graphics::Gdi::*;

pub type Rgb = (f32, f32, f32);

pub const fn hex(c: u32) -> Rgb {
    (((c >> 16) & 255) as f32 / 255.0, ((c >> 8) & 255) as f32 / 255.0, (c & 255) as f32 / 255.0)
}

// Inlay tokens (Android Design.kt, Graphite tone; design hand-over §0.6)
/// The user's highlight colour (Settings › Look; Inlay #72D6E8 by default).
pub fn accent() -> Rgb {
    hex(crate::settings::COLOURS[crate::settings::get().colour].1)
}
pub const CARD: Rgb = hex(0x111114);
pub const TEXT: Rgb = hex(0xFFFFFF);
pub const TEXT2: Rgb = hex(0x9A9DA5);
pub const KEY_WHITE: Rgb = hex(0xF2F3F5);

const FONT: &[u8] = include_bytes!("../assets/atkinson_next.ttf");
const FACE: &str = "Atkinson Hyperlegible Next";

pub struct Canvas {
    pub w: i32,
    pub h: i32,
    px: Vec<[f32; 4]>, // premultiplied r, g, b, a
}

/// Signed distance to a rounded rectangle centred at the origin with half-size (bx, by) and radius r.
fn rrect_d(x: f32, y: f32, bx: f32, by: f32, r: f32) -> f32 {
    let qx = x.abs() - bx + r;
    let qy = y.abs() - by + r;
    (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt() + qx.max(qy).min(0.0) - r
}

impl Canvas {
    pub fn new(w: i32, h: i32) -> Canvas {
        Canvas { w, h, px: vec![[0.0; 4]; (w * h) as usize] }
    }

    fn blend(&mut self, x: i32, y: i32, c: Rgb, a: f32) {
        if a <= 0.0 || x < 0 || y < 0 || x >= self.w || y >= self.h {
            return;
        }
        let p = &mut self.px[(y * self.w + x) as usize];
        let k = 1.0 - a;
        *p = [c.0 * a + p[0] * k, c.1 * a + p[1] * k, c.2 * a + p[2] * k, a + p[3] * k];
    }

    /// Fills by coverage over a box (x0, y0, x1, y1): `cover(px, py)` gives 0..1 at each pixel centre.
    fn fill(&mut self, b: (f32, f32, f32, f32), c: Rgb, a: f32, cover: impl Fn(f32, f32) -> f32) {
        for y in (b.1.floor() as i32 - 1)..=(b.3.ceil() as i32) {
            for x in (b.0.floor() as i32 - 1)..=(b.2.ceil() as i32) {
                let k = cover(x as f32 + 0.5, y as f32 + 0.5);
                self.blend(x, y, c, a * k);
            }
        }
    }

    pub fn rrect(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32, c: Rgb, a: f32) {
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        self.fill((x, y, x + w, y + h), c, a, |px, py| (0.5 - rrect_d(px - cx, py - cy, w / 2.0, h / 2.0, r)).clamp(0.0, 1.0));
    }

    /// An outline `t` wide, drawn just inside the edge.
    pub fn ring(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32, t: f32, c: Rgb, a: f32) {
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        self.fill((x, y, x + w, y + h), c, a, |px, py| {
            let d = rrect_d(px - cx, py - cy, w / 2.0, h / 2.0, r);
            ((0.5 - d).clamp(0.0, 1.0) - (0.5 - d - t).clamp(0.0, 1.0)).max(0.0)
        });
    }

    /// Inlay's symbol (docs/brand/inlay-symbol.svg): five light keys, the middle one lit, and the space bar.
    pub fn symbol(&mut self, x: f32, y: f32, size: f32, lit: Rgb, keys: Rgb, a: f32) {
        let u = size / 72.0; // the SVG's 72-unit view box starts at 18,18
        let at = |v: f32| (v - 18.0) * u;
        for (kx, ky, w, lit_key) in [
            (30.25, 31.5, 13.0, false), (47.5, 31.5, 13.0, false), (64.75, 31.5, 13.0, false),
            (30.25, 48.75, 13.0, false), (47.5, 48.75, 13.0, true), (64.75, 48.75, 13.0, false),
        ] {
            self.rrect(x + at(kx), y + at(ky), w * u, 13.0 * u, 3.8 * u, if lit_key { lit } else { keys }, a);
        }
        self.rrect(x + at(30.25), y + at(66.0), 47.5 * u, 9.5 * u, 3.8 * u, keys, a);
    }

    /// `ring`, drawn only `frac` of the way round: clockwise from the top centre (a sweep).
    pub fn ring_sweep(&mut self, x: f32, y: f32, w: f32, h: f32, r: f32, t: f32, c: Rgb, a: f32, frac: f32) {
        let (cx, cy) = (x + w / 2.0, y + h / 2.0);
        let end = frac.clamp(0.0, 1.0) * std::f32::consts::TAU;
        self.fill((x, y, x + w, y + h), c, a, |px, py| {
            let d = rrect_d(px - cx, py - cy, w / 2.0, h / 2.0, r);
            let ring = ((0.5 - d).clamp(0.0, 1.0) - (0.5 - d - t).clamp(0.0, 1.0)).max(0.0);
            // Angle clockwise from straight up, 0..TAU; the sweep's front edge softened over about a pixel.
            let ang = (px - cx).atan2(-(py - cy)).rem_euclid(std::f32::consts::TAU);
            let dist = ((px - cx).powi(2) + (py - cy).powi(2)).sqrt();
            ring * if frac >= 1.0 { 1.0 } else { ((end - ang) * dist + 0.5).clamp(0.0, 1.0) }
        });
    }

    /// A straight line `t` wide with round ends.
    pub fn line(&mut self, x0: f32, y0: f32, x1: f32, y1: f32, t: f32, c: Rgb, a: f32) {
        let (dx, dy) = (x1 - x0, y1 - y0);
        let len2 = (dx * dx + dy * dy).max(1e-6);
        let b = (x0.min(x1) - t, y0.min(y1) - t, x0.max(x1) + t, y0.max(y1) + t);
        self.fill(b, c, a, |px, py| {
            let k = (((px - x0) * dx + (py - y0) * dy) / len2).clamp(0.0, 1.0);
            let d = ((px - x0 - k * dx).powi(2) + (py - y0 - k * dy).powi(2)).sqrt() - t / 2.0;
            (0.5 - d).clamp(0.0, 1.0)
        });
    }

    /// A filled triangle (corners clockwise on the screen), its edges moved out by `grow`.
    pub fn tri(&mut self, p: [(f32, f32); 3], grow: f32, c: Rgb, a: f32) {
        let (xs, ys) = (p.map(|q| q.0), p.map(|q| q.1));
        let m = grow + 1.0;
        let b = (xs[0].min(xs[1]).min(xs[2]) - m, ys[0].min(ys[1]).min(ys[2]) - m, xs[0].max(xs[1]).max(xs[2]) + m, ys[0].max(ys[1]).max(ys[2]) + m);
        self.fill(b, c, a, |px, py| {
            let out = |i: usize| {
                let ((x0, y0), (x1, y1)) = (p[i], p[(i + 1) % 3]);
                ((y1 - y0) * (px - x0) - (x1 - x0) * (py - y0)) / (x1 - x0).hypot(y1 - y0)
            };
            (0.5 + grow - out(0).max(out(1)).max(out(2))).clamp(0.0, 1.0)
        });
    }

    /// Writes `s` with its top-left at (x, y), `size` pixels tall (CSS font-size). Returns its width.
    pub fn text(&mut self, x: f32, y: f32, s: &str, size: f32, c: Rgb, a: f32) -> f32 {
        self.text_w(x, y, s, size, false, c, a)
    }

    /// `text`, bold or not.
    pub fn text_w(&mut self, x: f32, y: f32, s: &str, size: f32, bold: bool, c: Rgb, a: f32) -> f32 {
        let (w, h, cov) = render_text(s, size, bold);
        for ty in 0..h {
            for tx in 0..w {
                self.blend(x.round() as i32 + tx, y.round() as i32 + ty, c, a * cov[(ty * w + tx) as usize]);
            }
        }
        w as f32
    }

    /// Premultiplied BGRA for a layered window or an icon.
    pub fn bgra(&self) -> Vec<u32> {
        let b = |v: f32| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u32;
        self.px.iter().map(|p| b(p[3]) << 24 | b(p[0]) << 16 | b(p[1]) << 8 | b(p[2])).collect()
    }
}

/// Width and height of `s` at `size`, without drawing it.
pub fn measure(s: &str, size: f32) -> (f32, f32) {
    measure_w(s, size, false)
}

pub fn measure_w(s: &str, size: f32, bold: bool) -> (f32, f32) {
    let (w, h, _) = render_text(s, size, bold);
    (w as f32, h as f32)
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain([0]).collect()
}

/// Text as grey-scale coverage, drawn by Windows (white on black, smoothed, no colour fringes).
fn render_text(s: &str, size: f32, bold: bool) -> (i32, i32, Vec<f32>) {
    static ADD: Once = Once::new();
    ADD.call_once(|| unsafe {
        let mut n = 0;
        AddFontMemResourceEx(FONT.as_ptr() as _, FONT.len() as u32, std::ptr::null(), &mut n);
    });
    unsafe {
        let dc = CreateCompatibleDC(std::ptr::null_mut());
        let face = wide(FACE);
        let font = CreateFontW(-(size.round() as i32), 0, 0, 0, if bold { FW_BOLD } else { FW_NORMAL } as i32, 0, 0, 0, DEFAULT_CHARSET as u32, OUT_TT_PRECIS as u32, CLIP_DEFAULT_PRECIS as u32, ANTIALIASED_QUALITY as u32, 0, face.as_ptr());
        let old = SelectObject(dc, font);
        let t: Vec<u16> = s.encode_utf16().collect();
        let mut sz = std::mem::zeroed();
        GetTextExtentPoint32W(dc, t.as_ptr(), t.len() as i32, &mut sz);
        let (w, h) = (sz.cx.max(1) + 2, sz.cy.max(1));
        let mut bi: BITMAPINFO = std::mem::zeroed();
        bi.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..std::mem::zeroed() };
        let mut bits = std::ptr::null_mut();
        let dib = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        let old_bm = SelectObject(dc, dib);
        SetTextColor(dc, 0xFFFFFF);
        SetBkMode(dc, TRANSPARENT as i32);
        TextOutW(dc, 1, 0, t.as_ptr(), t.len() as i32);
        GdiFlush();
        let px = std::slice::from_raw_parts(bits as *const u32, (w * h) as usize);
        let cov = px.iter().map(|p| ((p >> 8) & 255) as f32 / 255.0).collect();
        SelectObject(dc, old_bm);
        SelectObject(dc, old);
        DeleteObject(dib);
        DeleteObject(font);
        DeleteDC(dc);
        (w, h, cov)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn font_loads_and_text_draws() {
        let (w, h) = measure("Inlay on", 26.0);
        assert!(w > 60.0 && h >= 26.0, "{w}x{h}");
        let mut c = Canvas::new(w as i32, h as i32);
        c.text(0.0, 0.0, "Inlay on", 26.0, TEXT, 1.0);
        assert!(c.bgra().iter().any(|p| p >> 24 > 200), "some pixels fully drawn");
    }

    #[test]
    fn rounded_rect_is_solid_inside_and_clear_outside() {
        let mut c = Canvas::new(20, 20);
        c.rrect(2.0, 2.0, 16.0, 16.0, 4.0, accent(), 1.0);
        let p = c.bgra();
        assert_eq!(p[10 * 20 + 10] >> 24, 255);
        assert_eq!(p[0] >> 24, 0, "corner stays clear");
    }
}
