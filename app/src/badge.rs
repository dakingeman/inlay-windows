//! Controller button badges, as Android Inlay draws them (BadgePainter.kt, Xbox style): a dark plate with a 30 %
//! white edge; A B X Y as their coloured letters; LB, RB, LT, RT as words in a pill; a stick seen from above with
//! L or R; the D-pad as a quiet cross with the pressed arm lit; View and Menu as their symbols.
//! Sizes are Android's dp; `k` is pixels per dp (the screen's scale × the badge size).
//! W24: three styles (settings::BUTTON_STYLES): PlayStation's shapes and Switch's letters and − / + from the design's
//! badge-styles.ts, in a 16-unit glyph box at 64 % of the badge. Letters sit on the centre by their ink.
use crate::canvas::{hex, measure_w, Canvas, Rgb};
use crate::jobs::Button;

const PLATE: Rgb = hex(0x0A0A0D);
const PLATE_A: f32 = 0.95;
const EDGE_A: f32 = 0.30;
const INK: Rgb = hex(0xFFFFFF);
const DPAD_REST: f32 = 0.32;

const XBOX: usize = 0;
const PS: usize = 1;
const SWITCH: usize = 2;

/// Face buttons by position (A bottom, B right, X left, Y top): Xbox's letters, Switch's (B at the bottom, A on the
/// right, white as printed). PlayStation's are shapes (`mark`).
fn face(b: Button, st: usize) -> Option<(&'static str, Rgb)> {
    let i = [Button::A, Button::B, Button::X, Button::Y].iter().position(|&x| x == b)?;
    Some(match st {
        SWITCH => (["B", "A", "Y", "X"][i], INK),
        PS => return None,
        _ => (["A", "B", "X", "Y"][i], [hex(0x6CC24A), hex(0xF0503C), hex(0x3E9BFF), hex(0xF5C518)][i]),
    })
}

/// Strokes in the 16-unit glyph box: (x0, y0, x1, y1) lines, a circle (r) or a square (left, side, corner).
enum Mark {
    Lines(&'static [(f32, f32, f32, f32)]),
    Circle(f32),
    Square(f32, f32, f32),
}

fn mark(b: Button, st: usize) -> Option<(Mark, Rgb)> {
    Some(match (st, b) {
        (PS, Button::A) => (Mark::Lines(&[(3.17, 3.17, 12.83, 12.83), (12.83, 3.17, 3.17, 12.83)]), hex(0x8FB4FF)),
        (PS, Button::B) => (Mark::Circle(5.38), hex(0xFF6B6B)),
        (PS, Button::X) => (Mark::Square(3.61, 8.78, 0.4), hex(0xF59BD5)),
        (PS, Button::Y) => (Mark::Lines(&[(8.0, 2.26, 14.03, 12.70), (14.03, 12.70, 1.97, 12.70), (1.97, 12.70, 8.0, 2.26)]), hex(0x4DD6B5)),
        (PS, Button::View) => (Mark::Lines(&[(4.60, 11.23, 2.65, 6.40), (8.0, 10.61, 8.0, 5.39), (11.40, 11.23, 13.35, 6.40)]), INK),
        (PS, Button::Menu) => (Mark::Lines(&[(3.5, 4.5, 12.5, 4.5), (3.5, 8.0, 12.5, 8.0), (3.5, 11.5, 12.5, 11.5)]), INK),
        (SWITCH, Button::View) => (Mark::Lines(&[(2.51, 8.0, 13.49, 8.0)]), INK),
        (SWITCH, Button::Menu) => (Mark::Lines(&[(2.51, 8.0, 13.49, 8.0), (8.0, 2.51, 8.0, 13.49)]), INK),
        _ => return None,
    })
}

fn shoulder(b: Button, st: usize) -> Option<&'static str> {
    let i = [Button::LB, Button::RB, Button::LT, Button::RT].iter().position(|&x| x == b)?;
    Some([["LB", "RB", "LT", "RT"], ["L1", "R1", "L2", "R2"], ["L", "R", "ZL", "ZR"]][st.min(2)][i])
}

fn stick(b: Button, st: usize) -> Option<&'static str> {
    let left = match b {
        Button::LeftStick | Button::L3 => true,
        Button::RightStick | Button::R3 => false,
        _ => return None,
    };
    Some(match (st, left) {
        (PS, true) => "L3",
        (PS, false) => "R3",
        (_, true) => "L",
        _ => "R",
    })
}

fn radius(k: f32) -> f32 {
    6.5 * k
}

/// How wide the badge is, in the user's button style.
pub fn width(b: Button, k: f32) -> f32 {
    width_in(b, k, crate::settings::style())
}

fn width_in(b: Button, k: f32, st: usize) -> f32 {
    let h = 2.0 * radius(k);
    if let Some(t) = stick(b, st) {
        h + measure_w(t, 7.0 * k, true).0 + 6.0 * k
    } else if let Some(t) = shoulder(b, st) {
        measure_w(t, 7.0 * k, true).0 + 8.0 * k
    } else {
        h
    }
}

/// Text with its ink centred on (cx, cy): drawn once aside to find where the letters' ink really sits (a font's box
/// carries room above and below, so box-centred letters sat high, W24).
fn centred(c: &mut Canvas, t: &str, cx: f32, cy: f32, size: f32, col: Rgb) {
    let (w, h) = measure_w(t, size, true);
    let mut aside = Canvas::new(w.ceil() as i32 + 4, h.ceil() as i32 + 4);
    aside.text_w(2.0, 2.0, t, size, true, INK, 1.0);
    let (ix, iy) = match ink(&aside.bgra(), aside.w) {
        Some((x0, y0, x1, y1)) => ((x0 + x1) / 2.0 - 2.0, (y0 + y1) / 2.0 - 2.0),
        None => (w / 2.0, h / 2.0),
    };
    c.text_w(cx - ix, cy - iy, t, size, true, col, 1.0);
}

/// The box (x0, y0, x1, y1) of the pixels at least half covered.
fn ink(px: &[u32], w: i32) -> Option<(f32, f32, f32, f32)> {
    let mut b: Option<(i32, i32, i32, i32)> = None;
    for (i, p) in px.iter().enumerate() {
        if p >> 24 >= 128 {
            let (x, y) = (i as i32 % w, i as i32 / w);
            b = Some(b.map_or((x, y, x, y), |(a, c, d, e)| (a.min(x), c.min(y), d.max(x), e.max(y))));
        }
    }
    b.map(|(x0, y0, x1, y1)| (x0 as f32, y0 as f32, x1 as f32 + 1.0, y1 as f32 + 1.0))
}

/// A glyph from the 16-unit box, the box 64 % of the badge's height, centred on (cx, cy).
fn draw_mark(c: &mut Canvas, m: &Mark, cx: f32, cy: f32, h: f32, col: Rgb) {
    let u = h * 0.64 / 16.0;
    let (sw, at) = (1.5 * u, |x: f32, y: f32| (cx + (x - 8.0) * u, cy + (y - 8.0) * u));
    match *m {
        Mark::Lines(ls) => {
            for &(x0, y0, x1, y1) in ls {
                let ((a, b), (d, e)) = (at(x0, y0), at(x1, y1));
                c.line(a, b, d, e, sw, col, 1.0);
            }
        }
        Mark::Circle(r) => {
            let r = r * u;
            c.ring(cx - r - sw / 2.0, cy - r - sw / 2.0, 2.0 * r + sw, 2.0 * r + sw, r + sw / 2.0, sw, col, 1.0);
        }
        Mark::Square(l, side, corner) => {
            let (x, y) = at(l, l);
            let side = side * u;
            c.ring(x - sw / 2.0, y - sw / 2.0, side + sw, side + sw, corner * u + sw / 2.0, sw, col, 1.0);
        }
    }
}

/// Draws with its left edge at `left`, centred on `cy`, in the user's button style. Returns its right edge.
pub fn draw(c: &mut Canvas, b: Button, left: f32, cy: f32, k: f32) -> f32 {
    draw_in(c, b, left, cy, k, crate::settings::style())
}

fn draw_in(c: &mut Canvas, b: Button, left: f32, cy: f32, k: f32, st: usize) -> f32 {
    let r = radius(k);
    let w = width_in(b, k, st);
    c.rrect(left, cy - r, w, 2.0 * r, r, PLATE, PLATE_A);
    c.ring(left, cy - r, w, 2.0 * r, r, k.max(1.0), INK, EDGE_A);
    let g = r * 0.48;
    let stroke = 1.3 * k;
    let cx = left + if stick(b, st).is_some() || shoulder(b, st).is_some() { w / 2.0 } else { r };
    if let Some((m, col)) = mark(b, st) {
        draw_mark(c, &m, cx, cy, 2.0 * r, col);
    } else if let (Some(t), true) = (stick(b, st), matches!(b, Button::LeftStick | Button::RightStick)) {
        // Moving a stick: the press sign with its cap pushed over, and an arrow each way (badges.ts `moving`, same numbers).
        // ponytail: the right stick is only ever flicked sideways on these cards; pass the ways in if that changes.
        let (u, sx, all) = (0.08 * r, left + 7.25 * k, b == Button::LeftStick);
        c.ring(sx - 5.15 * u, cy - 5.15 * u, 10.3 * u, 10.3 * u, 5.15 * u, 1.3 * u, INK, 1.0);
        let (dx, dy) = if all { (1.55 * u, -1.55 * u) } else { (2.2 * u, 0.0) };
        c.rrect(sx + dx - 2.5 * u, cy + dy - 2.5 * u, 5.0 * u, 5.0 * u, 2.5 * u, INK, 1.0);
        for (x, y) in [(1.0, 0.0), (-1.0, 0.0), (0.0, -1.0), (0.0, 1.0)].into_iter().take(if all { 4 } else { 2 }) {
            // Its tip 8.8 out from the middle, its foot 7 out and 2.1 to each side.
            let at = |out: f32, side: f32| (sx + (x * out - y * side) * u, cy + (y * out + x * side) * u);
            c.tri([at(8.8, 0.0), at(7.0, 2.1), at(7.0, -2.1)], 0.4 * u, crate::canvas::accent(), 1.0);
        }
        let (_, h) = measure_w(t, 7.0 * k, true);
        c.text_w(left + 13.8 * k, cy - h / 2.0, t, 7.0 * k, true, INK, 1.0);
    } else if let Some(t) = stick(b, st) {
        // The ring the stick sits in, its cap, then which one: Settings' sign (badges.ts `stick`), a pair with the one above.
        let (u, sx) = (0.08 * r, left + r);
        let (q, stroke) = (5.4 * u, 1.4 * u);
        c.ring(sx - q - stroke / 2.0, cy - q - stroke / 2.0, 2.0 * q + stroke, 2.0 * q + stroke, q + stroke / 2.0, stroke, INK, 1.0);
        c.rrect(sx - 2.6 * u, cy - 2.6 * u, 5.2 * u, 5.2 * u, 2.6 * u, INK, 1.0);
        let (_, h) = measure_w(t, 7.0 * k, true);
        c.text_w(sx + q + 3.2 * k, cy - h / 2.0, t, 7.0 * k, true, INK, 1.0);
    } else if let Some(t) = shoulder(b, st) {
        centred(c, t, cx, cy, 7.0 * k, INK);
    } else if let Some((t, col)) = face(b, st) {
        centred(c, t, cx, cy, 8.5 * k, col);
    } else if let Some(dir) = match b { Button::Up => Some(0), Button::Down => Some(1), Button::Left => Some(2), Button::Right => Some(3), _ => None } {
        // The cross quiet, the pressed arm solid.
        let (a, t) = (r * 0.62, r * 0.22);
        c.rrect(cx - t, cy - a, 2.0 * t, 2.0 * a, 0.0, INK, DPAD_REST);
        c.rrect(cx - a, cy - t, a - t, 2.0 * t, 0.0, INK, DPAD_REST);
        c.rrect(cx + t, cy - t, a - t, 2.0 * t, 0.0, INK, DPAD_REST);
        let arm = [(cx - t, cy - a, 2.0 * t, a - t), (cx - t, cy + t, 2.0 * t, a - t), (cx - a, cy - t, a - t, 2.0 * t), (cx + t, cy - t, a - t, 2.0 * t)][dir];
        // The vertical bar's quiet part already covers up/down: draw the lit arm over it.
        c.rrect(arm.0, arm.1, arm.2, arm.3, 0.0, INK, 1.0);
    } else if b == Button::Menu && st == XBOX {
        for i in [-1.0, 0.0, 1.0] {
            let y = cy + i * g * 0.62;
            c.line(cx - g * 0.9, y, cx + g * 0.9, y, stroke, INK, 1.0);
        }
    } else if b == Button::View && st == XBOX {
        // The front window, and only the visible corner of the one behind it.
        let g = g * 0.9;
        let q = g * 1.15;
        let (fx, fy) = (cx + g - q, cy + g - q);
        c.ring(fx - stroke / 2.0, fy - stroke / 2.0, q + stroke, q + stroke, stroke * 0.5, stroke, INK, 1.0);
        let (bx, by) = (cx - g, cy - g);
        c.line(bx, fy - stroke, bx, by, stroke, INK, 1.0);
        c.line(bx, by, bx + q, by, stroke, INK, 1.0);
        c.line(bx + q, by, bx + q, fy - stroke, stroke, INK, 1.0);
    }
    left + w
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_button_draws_something_inside_its_plate() {
        use Button::*;
        for b in [A, B, X, Y, LB, RB, LT, RT, View, Menu, L3, R3, Up, Down, Left, Right, LeftStick, RightStick] {
            for st in 0..3 {
                let k = 2.0;
                let mut c = Canvas::new(width_in(b, k, st).ceil() as i32 + 2, (2.0 * radius(k)).ceil() as i32 + 2);
                draw_in(&mut c, b, 1.0, 1.0 + radius(k), k, st);
                let px = c.bgra();
                // The centre area holds more than the dark plate: some bright pixel (glyph or letter).
                let bright = px.iter().filter(|p| [*p >> 16, *p >> 8, **p].iter().any(|v| v & 255 > 120)).count();
                assert!(bright > 4, "{b:?} style {st} has no visible glyph");
            }
        }
    }

    /// W24's check: every badge in every style at 120 px tall, its ink (the bright pixels) inside the keyline, icons
    /// inside the 64 % glyph box, and the ink's centre within 1 % of the height of the badge's centre (the
    /// PlayStation triangle sits on its visual centre on purpose; sticks and the D-pad are drawn off-centre).
    #[test]
    fn every_style_stays_inside_and_centred() {
        use Button::*;
        let h = 120.0;
        let k = h / 13.0;
        for st in 0..3 {
            for b in [A, B, X, Y, LB, RB, LT, RT, View, Menu, L3, R3, LeftStick, RightStick, Up, Down, Left, Right] {
                let w = width_in(b, k, st);
                let mut c = Canvas::new(w.ceil() as i32 + 2, h as i32 + 2);
                let (left, cy) = (1.0, 1.0 + h / 2.0);
                draw_in(&mut c, b, left, cy, k, st);
                let bright: Vec<u32> = c.bgra().iter().map(|p| if [p >> 16, p >> 8, *p].iter().any(|v| v & 255 > 120) { 0xFF00_0000 } else { 0 }).collect();
                let (x0, y0, x1, y1) = ink(&bright, c.w).expect("drawn");
                let edge = k;
                assert!(x0 >= left + edge - 1.0 && x1 <= left + w - edge + 1.0 && y0 >= cy - h / 2.0 + edge - 1.0 && y1 <= cy + h / 2.0 - edge + 1.0, "{b:?} style {st} leaves its keyline");
                let cx = left + if stick(b, st).is_some() || shoulder(b, st).is_some() { w / 2.0 } else { h / 2.0 };
                if mark(b, st).is_some() {
                    let half = h * 0.32 + 1.0;
                    assert!(x0 >= cx - half && x1 <= cx + half && y0 >= cy - half && y1 <= cy + half, "{b:?} style {st} leaves the 64 % box");
                }
                let skip = stick(b, st).is_some() || matches!(b, Up | Down | Left | Right) || (st == PS && b == Y);
                if !skip {
                    let (mx, my) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
                    assert!((mx - cx).abs() <= h * 0.01 + 0.5 && (my - cy).abs() <= h * 0.01 + 0.5, "{b:?} style {st} off centre by {:.1}, {:.1} px", mx - cx, my - cy);
                }
            }
        }
    }

    #[test]
    fn no_style_borrows_another_ones_glyph() {
        use Button::*;
        for b in [A, B, X, Y, View, Menu] {
            assert!(face(b, PS).is_none() && mark(b, PS).is_some(), "{b:?}: PlayStation draws shapes");
        }
        assert_eq!(face(A, SWITCH).map(|f| f.0), Some("B"), "Switch prints B at the bottom");
        assert!(mark(View, SWITCH).is_some() && mark(View, XBOX).is_none());
        assert_eq!(shoulder(RT, PS), Some("R2"));
        assert_eq!(shoulder(LT, SWITCH), Some("ZL"));
    }
}
