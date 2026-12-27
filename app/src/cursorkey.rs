//! The lit key drawn into the arrow itself (Emre, 4 Dec 2026: "the icon needs to be linked to the cursor properly").
//! A separate window always trails the pointer a little: Windows draws the pointer on the graphics card, windows a
//! moment later, and when Windows is busy the window stalls while the pointer keeps going. So while the arrow shows,
//! the arrow is Windows' own arrow (copied pixel for pixel from the screen it is on) with the key beside it.
//!
//! Safe by design: Windows' pointer settings are never edited. Whenever the key goes away (quit, off, a game in front,
//! another screen not yet measured) Windows is asked to load the user's own pointers again (SPI_SETCURSORS), and
//! Inlay does the same as it starts, which also tidies up after a crash. A sign-out does it too.
use crate::canvas::Canvas;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed};
use std::sync::mpsc::{channel, Sender};
use std::sync::OnceLock;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// The user's arrow: premultiplied BGRA, its hot spot (the tip).
#[derive(Clone)]
pub struct Arrow {
    pub w: i32,
    pub h: i32,
    pub hot: (i32, i32),
    pub px: Vec<u32>,
    /// The key can be drawn into it. Not into a moving arrow (it would stand still) or one that inverts what is under
    /// it (it would turn plain white, lost on a white page): those stay exactly as they are, the key in its window.
    pub still: bool,
}

impl Arrow {
    /// Rows from the first to the last visible pixel (sizes the key, as before).
    pub fn visible_height(&self) -> Option<f32> {
        let rows: Vec<i32> = (0..self.h).filter(|y| (0..self.w).any(|x| self.px[(y * self.w + x) as usize] >> 24 != 0)).collect();
        Some((rows.last()? - rows.first()? + 1) as f32)
    }
}

static INSTALLED: AtomicBool = AtomicBool::new(false);
/// Held while the arrow changes hands, so a waiting picture can never land after the user's own arrow is back.
static HAND: std::sync::Mutex<()> = std::sync::Mutex::new(());
/// Pointer changes waiting for the worker (Windows takes up to ~30 ms for a reload: never on the input loop).
static PENDING: AtomicUsize = AtomicUsize::new(0);

enum Op {
    Put { w: i32, h: i32, hot: (i32, i32), px: Vec<u32> },
    Restore,
}

fn worker() -> &'static Sender<Op> {
    static TX: OnceLock<Sender<Op>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = channel::<Op>();
        std::thread::spawn(move || {
            while let Ok(mut op) = rx.recv() {
                let mut n = 1;
                while let Ok(next) = rx.try_recv() {
                    op = next; // only the newest matters
                    n += 1;
                }
                match op {
                    Op::Restore => unsafe { _ = SystemParametersInfoW(SPI_SETCURSORS, 0, std::ptr::null_mut(), 0) },
                    Op::Put { w, h, hot, px } => {
                        let _hand = HAND.lock();
                        if installed() {
                            put(w, h, hot, &px);
                        }
                    }
                }
                PENDING.fetch_sub(n, Relaxed);
            }
        });
        tx
    })
}

fn send(op: Op) {
    PENDING.fetch_add(1, Relaxed);
    if worker().send(op).is_err() {
        PENDING.fetch_sub(1, Relaxed);
    }
}

pub fn installed() -> bool {
    INSTALLED.load(Relaxed)
}

/// Windows loads the user's own pointers again (their scheme, size and colour, as set in Settings). In the background.
pub fn restore() {
    INSTALLED.store(false, Relaxed);
    send(Op::Restore);
}

/// The same, done before returning: at start, on quit, if anything goes wrong.
pub fn restore_now() {
    INSTALLED.store(false, Relaxed);
    // Not a plain lock: this also runs while Inlay is crashing.
    let _hand = (0..100).find_map(|_| HAND.try_lock().ok().or_else(|| {
        std::thread::sleep(std::time::Duration::from_millis(1));
        None
    }));
    unsafe { SystemParametersInfoW(SPI_SETCURSORS, 0, std::ptr::null_mut(), 0) };
}

/// The arrow with the key beside it: the key's top-left `at` from the tip, `alpha` for fades. The arrow is drawn
/// over the key, as the pointer was over the key window. Made at the main scaling's size; Windows resizes it for each
/// screen exactly as it resizes the user's own arrow.
pub fn install(arrow: &Arrow, key: &Canvas, at: (i32, i32), alpha: f32) {
    let (w, h, px) = compose(arrow, key, at, alpha);
    INSTALLED.store(true, Relaxed);
    send(Op::Put { w, h, hot: arrow.hot, px });
}

/// The picture `install` hands Windows: (width, height, premultiplied BGRA).
pub fn compose(arrow: &Arrow, key: &Canvas, at: (i32, i32), alpha: f32) -> (i32, i32, Vec<u32>) {
    let (kx, ky) = (arrow.hot.0 + at.0, arrow.hot.1 + at.1);
    // ponytail: a key left of or above the tip isn't needed (it always sits down-right of it).
    let (w, h) = (arrow.w.max(kx + key.w), arrow.h.max(ky + key.h));
    let mut px = vec![0u32; (w * h) as usize];
    let kp = key.bgra();
    for y in 0..key.h {
        for x in 0..key.w {
            let (tx, ty) = (kx + x, ky + y);
            if tx >= 0 && ty >= 0 {
                px[(ty * w + tx) as usize] = scale(kp[(y * key.w + x) as usize], alpha);
            }
        }
    }
    for y in 0..arrow.h {
        for x in 0..arrow.w {
            let i = (y * w + x) as usize;
            px[i] = over(arrow.px[(y * arrow.w + x) as usize], px[i]);
        }
    }
    (w, h, px)
}

/// Hands Windows the picture as the arrow. SetSystemCursor takes the cursor over (and frees it); it lasts only until
/// the pointers are reloaded or the user signs out, nothing is saved.
fn put(w: i32, h: i32, hot: (i32, i32), px: &[u32]) -> bool {
    unsafe {
        let mut bi: BITMAPINFO = std::mem::zeroed();
        bi.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..std::mem::zeroed() };
        let mut bits = std::ptr::null_mut();
        let colour = CreateDIBSection(std::ptr::null_mut(), &bi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        if colour.is_null() {
            return false;
        }
        std::ptr::copy_nonoverlapping(px.as_ptr(), bits as *mut u32, px.len());
        let mask = CreateBitmap(w, h, 1, 1, std::ptr::null());
        let ii = ICONINFO { fIcon: 0, xHotspot: hot.0 as u32, yHotspot: hot.1 as u32, hbmMask: mask, hbmColor: colour };
        let cur = CreateIconIndirect(&ii);
        DeleteObject(mask);
        DeleteObject(colour);
        let ok = !cur.is_null() && SetSystemCursor(cur, OCR_NORMAL) != 0;
        if !ok && !cur.is_null() {
            DestroyCursor(cur);
        }
        ok
    }
}

/// The user's own arrow, from the file Windows loads it from (their scheme, colour and size choice), at the size
/// Windows uses on the main scaling. Read again whenever the file or the size changes (Settings → Mouse pointer).
/// Never copied off the screen: a screen copy can hand over the arrow as drawn on another screen (4 Dec 2026).
pub fn users_arrow() -> Option<Arrow> {
    use std::sync::Mutex;
    use windows_sys::Win32::System::Registry::*;
    type Id = (String, u32, Option<std::time::SystemTime>);
    static CACHE: Mutex<Option<(std::time::Instant, Id, Option<Arrow>)>> = Mutex::new(None);
    let mut cache = CACHE.lock().unwrap();
    if let Some((_, _, a)) = cache.as_ref().filter(|(t, ..)| t.elapsed().as_millis() < 500) {
        return a.clone();
    }
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let key = wide("Control Panel\\Cursors");
    let mut buf = [0u16; 520];
    let mut n = (buf.len() * 2) as u32;
    // REG_EXPAND_SZ values come back expanded.
    let r = unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), wide("Arrow").as_ptr(), RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut n) };
    let path = if r == 0 { String::from_utf16_lossy(&buf[..(n as usize / 2).saturating_sub(1)]) } else { String::new() };
    let (mut base, mut n) = (32u32, 4u32);
    unsafe { RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), wide("CursorBaseSize").as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), (&mut base as *mut u32).cast(), &mut n) };
    let size = (base.clamp(16, 256) * unsafe { windows_sys::Win32::UI::HiDpi::GetDpiForSystem() } + 48) / 96;
    ARROW_PATH.lock().unwrap().clone_from(&path);
    // Windows' accessibility page writes a new colour into the same file: its time says so.
    let id = (path.clone(), size, std::fs::metadata(&path).and_then(|m| m.modified()).ok());
    let now = std::time::Instant::now();
    if let Some((t, k, a)) = cache.as_mut() {
        if *k == id {
            *t = now;
            return a.clone();
        }
    }
    // No file (the scheme "None"), or one that can't be read: Windows shows its own plain arrow, and so does Inlay.
    let Some(a) = (!path.is_empty()).then(|| load(&wide(&path), size as i32)).flatten() else {
        crate::log::note("the user's arrow has no file Inlay can read: the key stays in its own window");
        *cache = Some((now, id, None));
        return None;
    };
    if !a.still {
        crate::log::note("the user's arrow moves or inverts: left as it is, the key stays in its own window");
    }
    crate::log::note(&format!("the user's arrow: {}x{} (tip {},{}), drawn {:?} px tall, asked for {size}", a.w, a.h, a.hot.0, a.hot.1, a.visible_height()));
    *cache = Some((now, id, Some(a.clone())));
    Some(a)
}

/// The user's arrow file, as last read by `users_arrow`.
static ARROW_PATH: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());

/// The user's arrow at another pointer size (for the review pictures, `--key-shots`).
pub fn users_arrow_at(size: i32) -> Option<Arrow> {
    users_arrow()?;
    let path: Vec<u16> = ARROW_PATH.lock().unwrap().encode_utf16().chain([0]).collect();
    load(&path, size)
}

/// A pointer file at `size`, as premultiplied pixels: drawn once on black and once on white, which also gives the
/// see-through parts (and works for every kind of pointer file).
fn load(path: &[u16], size: i32) -> Option<Arrow> {
    unsafe {
        let cur = LoadImageW(std::ptr::null_mut(), path.as_ptr(), IMAGE_CURSOR, size, size, LR_LOADFROMFILE);
        if cur.is_null() {
            return None;
        }
        let mut ii: ICONINFO = std::mem::zeroed();
        let ok = GetIconInfo(cur as _, &mut ii) != 0;
        if !ii.hbmMask.is_null() {
            DeleteObject(ii.hbmMask);
        }
        if !ii.hbmColor.is_null() {
            DeleteObject(ii.hbmColor);
        }
        if !ok {
            DestroyCursor(cur as _);
            return None;
        }
        let dc = CreateCompatibleDC(std::ptr::null_mut());
        let mut bi: BITMAPINFO = std::mem::zeroed();
        bi.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: size, biHeight: -size, biPlanes: 1, biBitCount: 32, ..std::mem::zeroed() };
        let mut bits = std::ptr::null_mut();
        let bmp = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        let mut shots = [Vec::new(), Vec::new()];
        if !bmp.is_null() {
            let old = SelectObject(dc, bmp);
            for (i, bg) in [0u8, 255].into_iter().enumerate() {
                std::ptr::write_bytes(bits as *mut u8, bg, (size * size * 4) as usize);
                DrawIconEx(dc, 0, 0, cur as _, size, size, 0, std::ptr::null_mut(), DI_NORMAL);
                GdiFlush();
                shots[i] = std::slice::from_raw_parts(bits as *const u32, (size * size) as usize).to_vec();
            }
            SelectObject(dc, old);
            DeleteObject(bmp);
        }
        DeleteDC(dc);
        DestroyCursor(cur as _);
        if shots[0].is_empty() {
            return None;
        }
        let still = !moves(path) && !shots[0].iter().zip(&shots[1]).any(|(&b, &w)| inverts(b, w));
        let px = shots[0].iter().zip(&shots[1]).map(|(&b, &w)| from_black_white(b, w)).collect();
        Some(Arrow { w: size, h: size, hot: (ii.xHotspot as i32, ii.yHotspot as i32), px, still })
    }
}

/// An animated pointer file (.ani, whatever its name says).
fn moves(path: &[u16]) -> bool {
    let mut head = [0u8; 4];
    let path = String::from_utf16_lossy(path);
    std::fs::File::open(path.trim_end_matches('\0')).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut head)).is_ok() && &head == b"RIFF"
}

/// A pixel that turns over what is under it: light on black, dark on white.
fn inverts(b: u32, w: u32) -> bool {
    (b >> 8) & 0xFF > ((w >> 8) & 0xFF) + 8
}

/// One pixel drawn on black (`b`) and on white (`w`) -> premultiplied BGRA.
fn from_black_white(b: u32, w: u32) -> u32 {
    let ch = |p: u32, s: u32| (p >> s) & 0xFF;
    let a = 255 - (ch(w, 8).saturating_sub(ch(b, 8))).min(255);
    let c = |s: u32| ch(b, s).min(a);
    (a << 24) | (c(16) << 16) | (c(8) << 8) | c(0)
}

fn scale(p: u32, a: f32) -> u32 {
    if a >= 1.0 {
        return p;
    }
    let f = |s: u32| (((p >> s) & 0xFF) as f32 * a.max(0.0)) as u32;
    (f(24) << 24) | (f(16) << 16) | (f(8) << 8) | f(0)
}

/// Premultiplied `top` over `under`.
fn over(top: u32, under: u32) -> u32 {
    let ta = top >> 24;
    if ta == 255 {
        return top;
    }
    if ta == 0 {
        return under;
    }
    let mix = |s: u32| ((top >> s) & 0xFF) + ((under >> s) & 0xFF) * (255 - ta) / 255;
    (mix(24) << 24) | (mix(16) << 16) | (mix(8) << 8) | mix(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// How long Windows takes to swap the arrow, and how long that keeps other pointer calls waiting (the input loop,
    /// the user's own mouse). `cargo test --release -- --ignored cursor_cost --nocapture`
    #[test]
    #[ignore = "changes the pointer for a few seconds"]
    fn cursor_cost() {
        use std::time::{Duration, Instant};
        let a = users_arrow().unwrap();
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let s2 = stop.clone();
        let watcher = std::thread::spawn(move || {
            let mut worst = vec![];
            while !s2.load(Relaxed) {
                std::thread::sleep(Duration::from_millis(4));
                let t = Instant::now();
                _ = crate::pointer::cursor();
                let mut ci: CURSORINFO = unsafe { std::mem::zeroed() };
                ci.cbSize = size_of::<CURSORINFO>() as u32;
                unsafe { GetCursorInfo(&mut ci) };
                worst.push(t.elapsed().as_secs_f64() * 1000.0);
            }
            worst.sort_by(f64::total_cmp);
            worst
        });
        let times = |n: usize, f: &dyn Fn()| {
            let mut v: Vec<f64> = (0..n).map(|_| { let t = Instant::now(); f(); let ms = t.elapsed().as_secs_f64() * 1000.0; std::thread::sleep(Duration::from_millis(100)); ms }).collect();
            v.sort_by(f64::total_cmp);
            format!("middle {:.1} ms, worst {:.1} ms", v[n / 2], v[n - 1])
        };
        println!("swap the arrow: {}", times(30, &|| _ = put(a.w, a.h, a.hot, &a.px)));
        println!("load the user's pointers again: {}", times(10, &|| restore_now()));
        stop.store(true, Relaxed);
        let w = watcher.join().unwrap();
        println!("another thread asking for the pointer meanwhile: middle {:.2} ms, worst {:.1} ms ({} asks)", w[w.len() / 2], w[w.len() - 1], w.len());
        restore_now();
    }

    #[test]
    fn only_still_ordinary_arrows_get_the_key() {
        let at = |f: &str, size| load(&format!("C:\\Windows\\Cursors\\{f}").encode_utf16().chain([0]).collect::<Vec<u16>>(), size);
        for (f, still) in [("aero_arrow.cur", true), ("arrow_r.cur", true), ("arrow_i.cur", false), ("aero_busy.ani", false)] {
            for size in [32, 48, 256] {
                assert_eq!(at(f, size).unwrap().still, still, "{f} at {size}");
            }
        }
        assert!(at("not there.cur", 32).is_none());
    }

    #[test]
    fn arrow_covers_the_key_where_they_meet() {
        assert_eq!(over(0xFF00_0000, 0xFF11_2233), 0xFF00_0000);
        assert_eq!(over(0, 0xFF11_2233), 0xFF11_2233);
        assert_eq!(scale(0xFF80_8080, 0.5) >> 24, 127);
    }

    #[test]
    fn black_and_white_shots_give_the_see_through_parts() {
        assert_eq!(from_black_white(0xFF00_0000, 0xFFFF_FFFF), 0, "same as the background both times: see-through");
        assert_eq!(from_black_white(0xFFFF_FFFF, 0xFFFF_FFFF), 0xFFFF_FFFF, "white on both: solid white");
        assert_eq!(from_black_white(0xFF00_0000, 0xFF00_0000), 0xFF00_0000, "black on both: solid black");
        assert_eq!(from_black_white(0xFF40_4040, 0xFFBF_BFBF) >> 24, 0x80, "half see-through shadow");
    }
}
