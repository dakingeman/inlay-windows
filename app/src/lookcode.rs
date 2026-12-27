//! The look code: six characters Inlay for Android shows (its Settings, "Inlay for Windows"), typed once here to get the
//! same look and sound. Reads what Android's LookCode.kt writes, 30 bits in Crockford's 32 signs: theme 5, colour 8,
//! highlight style 2, key shape 2, button signs 2, highlight motion 2, sound pack 4, check 5. Android's lists only ever
//! grow at the end, and the ones it shares with settings.rs are in the same order.
use crate::settings::{self, Settings};

const SIGNS: &[u8] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/// Colour numbers after the 16 in the list: the theme's own, then your own colour (36 hues, 3 strengths, 2 brightnesses).
const THEMES_OWN: usize = 16;
const OWN: usize = 17;

#[derive(Debug, PartialEq, Clone, Copy)]
struct Code { theme: usize, colour: usize, style: usize, shape: usize, buttons: usize, motion: usize, pack: usize }

/// Times 2 to the nth in the field of 32 (x⁵ + x² + 1), so one wrong or two swapped characters never pass.
fn times(v: u32, n: u32) -> u32 {
    (0..=n).fold(v, |x, _| if x & 16 != 0 { (x << 1) ^ 37 } else { x << 1 })
}

fn read(typed: &str) -> Option<Code> {
    let mut all = 0u32;
    let mut n = 0;
    for c in typed.chars().filter(|c| c.is_alphanumeric()) {
        let c = match c.to_ascii_uppercase() { 'O' => '0', 'I' | 'L' => '1', c => c };
        n += 1;
        if n > 6 {
            return None;
        }
        all = all << 5 | SIGNS.iter().position(|&s| s as char == c)? as u32;
    }
    let b = all >> 5;
    if n != 6 || (0..5).fold(0, |c, i| c ^ times(b >> (i * 5) & 31, i)) != all & 31 {
        return None;
    }
    let at = |shift: u32, mask: u32| (b >> shift & mask) as usize;
    Some(Code { theme: at(20, 31), colour: at(12, 255), style: at(10, 3), shape: at(8, 3), buttons: at(6, 3), motion: at(4, 3), pack: at(0, 15) })
}

/// OKLab a and b of a colour: where it sits on the colour wheel, and how strong it is.
fn ab(rgb: u32) -> (f64, f64) {
    let lin = |s: u32| { let c = (rgb >> s & 255) as f64 / 255.0; if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) } };
    let (r, g, b) = (lin(16), lin(8), lin(0));
    let l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b).cbrt();
    let m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b).cbrt();
    let s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b).cbrt();
    (1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s)
}

/// Windows has the 16 colours only, so your own becomes the nearest of them.
// ponytail: brightness is ignored and strength taken as if every hue reached the same; a hex setting would keep it exact.
fn nearest(own: usize) -> usize {
    let (hue, strength) = ((own / 6 * 10) as f64, (own % 6 / 2) as f64);
    let c = 0.05 + 0.05 * strength;
    let (a, b) = (c * hue.to_radians().cos(), c * hue.to_radians().sin());
    let far = |rgb: u32| { let (x, y) = ab(rgb); (x - a).powi(2) + (y - b).powi(2) };
    (0..settings::COLOURS.len()).min_by(|&i, &j| far(settings::COLOURS[i].1).total_cmp(&far(settings::COLOURS[j].1))).unwrap()
}

/// The look in the code put into `s`, and what to tell the user. None when it isn't a code (a slip of the finger).
fn wear(s: &mut Settings, typed: &str) -> Option<String> {
    let c = read(typed)?;
    // A code from a newer Android Inlay may name something this version hasn't got: checked before anything changes.
    if c.style >= settings::HL_STYLES.len() || c.shape >= settings::KEY_SHAPES.len() || c.buttons >= settings::BUTTON_STYLES.len() || c.motion >= settings::HL_MOTIONS.len() {
        return None;
    }
    // Android's themes after the ten both have, and the closest here, with the highlight that belongs to it.
    let (theme, own, theirs) = match c.theme {
        t if t < settings::THEMES.len() => (t, 2, None),
        10 => (0, 2, Some("Clear")),
        11 => (2, 15, Some("Blueprint")), // white pencil on deep blue: Midnight, Ice
        12 => (0, 7, Some("Terminal")),   // amber on black: OLED, Amber
        _ => (0, 2, Some("That theme")),
    };
    let mut swaps = Vec::new();
    let title = |n: &str| if n == "oled" { "OLED".into() } else { n[..1].to_uppercase() + &n[1..] };
    if let Some(t) = theirs {
        swaps.push(format!("{t} is only on Android, so this is {}", title(settings::THEMES[theme])));
    }
    s.theme = theme;
    s.colour = match c.colour {
        THEMES_OWN => own,
        n if n < THEMES_OWN => n,
        n => {
            let i = nearest(n - OWN);
            swaps.push(format!("the nearest to your own colour is {}", title(settings::COLOURS[i].0)));
            i
        }
    };
    (s.hl_style, s.key_shape, s.hl_motion) = (c.style, c.shape, c.motion);
    s.button_style = Some(c.buttons);
    s.sounds = if c.pack + 1 < settings::SOUNDS.len() { c.pack + 1 } else { 1 };
    Some(if swaps.is_empty() { "Done: it looks and sounds like your Android".into() } else { format!("Done. {}", { let t = swaps.join("; "); t[..1].to_uppercase() + &t[1..] }) })
}

/// Settings › Look › "Look code from Android". `null` when the code is mistyped; nothing changes then.
#[tauri::command]
pub fn settings_look_code(typed: String) -> serde_json::Value {
    let mut s = settings::get();
    let Some(said) = wear(&mut s, &typed) else { return serde_json::Value::Null };
    settings::replace(s);
    crate::keyboard::look_changed();
    crate::recolour();
    serde_json::json!({ "settings": settings::json(), "said": said })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Codes worked out from Android's LookCode.kt itself, not from this file.
    #[test]
    fn android_codes_read_back() {
        let c = |theme, colour, style, shape, buttons, motion, pack| Some(Code { theme, colour, style, shape, buttons, motion, pack });
        assert_eq!(read("1088GF"), c(1, 2, 0, 1, 0, 1, 0));
        assert_eq!(read("00E 31H"), c(0, 3, 2, 0, 1, 2, 1));
        assert_eq!(read("81bm85"), c(8, 10, 3, 2, 2, 0, 8));
        assert_eq!(read("BZIOGA"), None);
        assert_eq!(read("b2iOga"), c(11, 16, 1, 0, 0, 1, 0), "O is 0, I is 1");
        assert_eq!(read("1JG8GS"), c(1, 148, 0, 1, 0, 1, 0));
        for bad in ["", "1088G", "1088GFF", "1088GG", "0188GF", "108U8F", "1088Gé"] {
            assert_eq!(read(bad), None, "{bad}");
        }
    }

    #[test]
    fn a_code_changes_the_look_and_a_slip_changes_nothing() {
        let mut s = settings::DEFAULT;
        assert!(wear(&mut s, "81BM85").unwrap().starts_with("Done: "));
        assert_eq!((settings::THEMES[s.theme], settings::COLOURS[s.colour].0, settings::HL_STYLES[s.hl_style], settings::KEY_SHAPES[s.key_shape], s.button_style, settings::SOUNDS[s.sounds]), ("light", "cherry", "lift", "round", Some(2), "retro"));
        let before = s;
        assert_eq!(wear(&mut s, "81BM86"), None);
        assert_eq!(s, before);
        assert!(wear(&mut s, "C210KQ").unwrap().contains("Terminal is only on Android, so this is OLED"));
        assert_eq!(settings::COLOURS[s.colour].0, "amber");
        assert!(wear(&mut s, "A248MF").unwrap().contains("nearest to your own colour"));
    }

    /// Every colour in the list, given as "your own", comes back as itself or a close neighbour on the wheel.
    #[test]
    fn own_colours_land_on_a_near_hue() {
        for own in 0..216 {
            let (a, b) = ab(settings::COLOURS[nearest(own)].1);
            let off = (b.atan2(a).to_degrees() - (own / 6 * 10) as f64).rem_euclid(360.0);
            assert!(off.min(360.0 - off) < 45.0 || own % 6 < 2, "own {own}: {} is {off:.0}° off", settings::COLOURS[nearest(own)].0);
        }
    }
}
