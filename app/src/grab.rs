//! Grab any window (design W8-D, probe 9.5): RT + A lifts the window under the pointer, then the controller is the
//! window's until A puts it down or B puts it back exactly. The left stick carries it (it follows the pointer), the
//! right stick resizes from the nearest corner, the D-pad snaps (← → halves, ↑ full, ↓ back, then down to the
//! taskbar), LB / RB send it to the other screen. Window-positioning calls only, never fake drags; they run on a
//! thread of their own (an app repaints before a resize call returns, ~25 ms) and only the newest is made.
use crate::canvas::{self, Canvas};
use crate::overlay::Overlay;
use std::sync::mpsc::{channel, Sender};
use std::sync::OnceLock;
use std::time::Duration;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

/// Right stick at full tilt: this share of the screen height a second.
const RESIZE_SPEED: f64 = 0.9;
/// Edges (Emre, 4 Dec: firmer for a controller's broad moves, "a slider to make it more snappy"): a carried window's
/// visible edge settles on a screen edge or a neighbouring window's edge within the reach (logical px, by strength),
/// and stays there until the stick has carried it HOLD times that far past.
pub const EDGE_REACH: [(&str, f64); 4] = [("off", 0.0), ("light", 12.0), ("medium", 20.0), ("strong", 32.0)]; // 4 Dec: a fifth softer each (Emre: "just a tiny bit too strong");
const HOLD: f64 = 3.0;
/// And for at least this long (s), however hard the stick pushes: at full tilt the hold distance passes in ~50 ms,
/// which a controller's broad moves never notice.
const LOCK: f32 = 0.25;
/// Smallest size a resize leaves (logical px); Windows and the app may keep it larger.
const SMALLEST: (i32, i32) = (240, 160);

#[derive(Clone, Copy)]
enum Op {
    /// Where the whole window (invisible borders included) goes.
    Pos(isize, RECT),
    /// Only where its top-left goes: the size stays the app's (it resizes itself between screens' scalings, and
    /// sending the old size as well made the two fight, Emre 4 Dec).
    Move(isize, i32, i32),
    Show(isize, i32),
    /// A message the app reads as "a resize by the mouse starts / ends" (WM_ENTERSIZEMOVE / WM_EXITSIZEMOVE).
    Tell(isize, u32),
    /// To the front and active, as a mouse grab on its title bar does (else it slides behind other windows).
    Front(isize),
}

fn worker() -> &'static Sender<Op> {
    static TX: OnceLock<Sender<Op>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = channel::<Op>();
        std::thread::spawn(move || {
            while let Ok(first) = rx.recv() {
                let mut ops = vec![first];
                ops.extend(rx.try_iter());
                for (i, op) in ops.iter().enumerate() {
                    match *op {
                        // A newer place right behind it: skip this one.
                        Op::Pos(..) | Op::Move(..) if matches!(ops.get(i + 1), Some(Op::Pos(..) | Op::Move(..))) => {}
                        Op::Move(h, x, y) => unsafe {
                            SetWindowPos(h as HWND, std::ptr::null_mut(), x, y, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
                        },
                        Op::Pos(h, r) => unsafe {
                            SetWindowPos(h as HWND, std::ptr::null_mut(), r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
                        },
                        Op::Show(h, cmd) => unsafe {
                            ShowWindow(h as HWND, cmd);
                        },
                        Op::Front(h) => unsafe {
                            if SetForegroundWindow(h as HWND) == 0 {
                                SetWindowPos(h as HWND, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
                            }
                        },
                        Op::Tell(h, msg) => unsafe {
                            let mut res = 0;
                            SendMessageTimeoutW(h as HWND, msg, 0, 0, SMTO_ABORTIFHUNG, 100, &mut res);
                        },
                    }
                }
            }
        });
        tx
    })
}

fn send(op: Op) {
    _ = worker().send(op);
}

/// What you see of the window (Windows 11 windows have invisible borders that GetWindowRect includes).
pub fn frame(h: HWND) -> RECT {
    let mut r = rect(h);
    unsafe { DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS as u32, &mut r as *mut _ as _, size_of::<RECT>() as u32) };
    r
}

fn rect(h: HWND) -> RECT {
    let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
    unsafe { GetWindowRect(h, &mut r) };
    r
}

/// The work area (screen minus taskbar) and scaling of the screen with most of `r`, or at `p`.
fn work(m: HMONITOR) -> (RECT, f64) {
    unsafe {
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = size_of::<MONITORINFO>() as u32;
        GetMonitorInfoW(m, &mut mi);
        let (mut dx, mut dy) = (96, 96);
        GetDpiForMonitor(m, MDT_EFFECTIVE_DPI, &mut dx, &mut dy);
        (mi.rcWork, dx as f64 / 96.0)
    }
}

fn screens() -> Vec<HMONITOR> {
    unsafe extern "system" fn add(m: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> windows_sys::core::BOOL {
        unsafe { (*(data as *mut Vec<HMONITOR>)).push(m) };
        1
    }
    let mut out: Vec<HMONITOR> = Vec::new();
    unsafe { EnumDisplayMonitors(std::ptr::null_mut(), std::ptr::null(), Some(add), &mut out as *mut _ as LPARAM) };
    out
}

/// A line something can rest against: at `at` (x for an upright edge, y for a level one), from..to along it.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Edge {
    upright: bool,
    at: i32,
    from: i32,
    to: i32,
}

fn edges_of(r: &RECT) -> [Edge; 4] {
    [
        Edge { upright: true, at: r.left, from: r.top, to: r.bottom },
        Edge { upright: true, at: r.right, from: r.top, to: r.bottom },
        Edge { upright: false, at: r.top, from: r.left, to: r.right },
        Edge { upright: false, at: r.bottom, from: r.left, to: r.right },
    ]
}

/// The parts of `e` not hidden under `over`.
fn uncovered(e: Edge, over: &RECT) -> Vec<Edge> {
    let (lo, hi, a, b) = if e.upright { (over.left, over.right, over.top, over.bottom) } else { (over.top, over.bottom, over.left, over.right) };
    if e.at <= lo || e.at >= hi || b <= e.from || a >= e.to {
        return vec![e];
    }
    [(e.from, a), (b, e.to)].into_iter().filter(|(s, t)| t > s).map(|(from, to)| Edge { from, to, ..e }).collect()
}

/// What a carried window can settle against: every screen's work area, and the visible edges of the other windows
/// (an edge hidden behind a window in front of it doesn't count).
fn edges(me: HWND) -> Vec<Edge> {
    unsafe extern "system" fn each(h: HWND, data: LPARAM) -> windows_sys::core::BOOL {
        let (me, front, out) = unsafe { &mut *(data as *mut (HWND, Vec<RECT>, Vec<Edge>)) };
        unsafe {
            let ex = GetWindowLongW(h, GWL_EXSTYLE) as u32;
            let mut cloaked = 0u32;
            DwmGetWindowAttribute(h, windows_sys::Win32::Graphics::Dwm::DWMWA_CLOAKED as u32, &mut cloaked as *mut _ as _, 4);
            if h == *me || IsWindowVisible(h) == 0 || IsIconic(h) != 0 || cloaked != 0 || ex & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE) != 0 || crate::desktop_window(h) {
                return 1;
            }
            let f = frame(h);
            if w(&f) <= 80 || h_(&f) <= 60 {
                return 1;
            }
            // Windows come front to back: whatever is already listed sits in front of this one.
            if IsZoomed(h) == 0 {
                for e in edges_of(&f) {
                    let mut parts = vec![e];
                    for over in front.iter() {
                        parts = parts.into_iter().flat_map(|p| uncovered(p, over)).collect();
                    }
                    out.extend(parts);
                }
            }
            front.push(f);
        }
        1
    }
    let mut data: (HWND, Vec<RECT>, Vec<Edge>) = (me, Vec::new(), Vec::new());
    unsafe { EnumWindows(Some(each), &mut data as *mut _ as LPARAM) };
    data.2.extend(screens().into_iter().flat_map(|m| edges_of(&work(m).0)));
    data.2
}

/// One axis: the move (px) that puts the window's low or high side on the nearest edge within `reach`, among edges
/// running alongside the window's span on the other axis.
fn nearest(sides: (i32, i32), span: (i32, i32), upright: bool, edges: &[Edge], reach: i32) -> Option<i32> {
    edges
        .iter()
        .filter(|e| e.upright == upright && e.from < span.1 + reach && e.to > span.0 - reach)
        .flat_map(|e| [e.at - sides.0, e.at - sides.1])
        .filter(|d| d.abs() <= reach)
        .min_by_key(|d| d.abs())
}

/// Where a window settles: `free` (whole window, invisible borders `b`) is where the stick alone puts it; `held` per
/// axis is the left / top it rests at and when it got there (seconds, `now` on the same clock). Held until the stick
/// is more than `hold` px past it, and never sooner than LOCK: until then `free` is kept within the hold.
fn settle(free: &mut RECT, b: (i32, i32, i32, i32), edges: &[Edge], reach: i32, hold: i32, held: &mut [Option<(i32, f32)>; 2], now: f32) -> RECT {
    let (fw, fh) = (w(free), h_(free));
    for (axis, at) in [(0, free.left), (1, free.top)] {
        if let Some((edge, since)) = held[axis] {
            let off = at - edge;
            if now - since < LOCK && off.abs() > hold {
                let kept = edge + off.signum() * hold;
                if axis == 0 { free.left = kept } else { free.top = kept }
            } else if off.abs() > hold {
                held[axis] = None;
            }
        }
    }
    *free = RECT { left: free.left, top: free.top, right: free.left + fw, bottom: free.top + fh };
    let f = RECT { left: free.left + b.0, top: free.top + b.1, right: free.right - b.2, bottom: free.bottom - b.3 };
    if held[0].is_none() {
        held[0] = nearest((f.left, f.right), (f.top, f.bottom), true, edges, reach).map(|d| (free.left + d, now));
    }
    if held[1].is_none() {
        held[1] = nearest((f.top, f.bottom), (f.left, f.right), false, edges, reach).map(|d| (free.top + d, now));
    }
    let (x, y) = (held[0].map_or(free.left, |h| h.0), held[1].map_or(free.top, |h| h.0));
    RECT { left: x, top: y, right: x + fw, bottom: y + fh }
}
fn h_(r: &RECT) -> i32 {
    r.bottom - r.top
}

fn w(r: &RECT) -> i32 {
    r.right - r.left
}
fn h(r: &RECT) -> i32 {
    r.bottom - r.top
}

/// Why a window can't be lifted.
pub enum Refused {
    /// The desktop, the taskbar, nothing there: nothing to say.
    Nothing,
    /// Runs as administrator: Windows ignores us, so we say so.
    Admin,
}

pub struct Grab {
    hwnd: HWND,
    /// As it was, for B.
    place: WINDOWPLACEMENT,
    was: RECT,
    /// Where it has been asked to be (calls run behind).
    target: RECT,
    /// Where the stick alone would have put it; `target` is this settled on a nearby edge.
    free: RECT,
    /// Edges it can settle on (visible frames: screens' work areas and the other windows), taken at lift.
    edges: Vec<Edge>,
    /// Left / top it rests at on an edge (see `settle`).
    held: [Option<(i32, f32)>; 2],
    since: std::time::Instant,
    /// The pointer's spot on the window (it rides along, as on a title bar dragged with a mouse), and the part of a
    /// pixel the stick has asked for but not yet moved.
    anchor: (i32, i32),
    frac: (f64, f64),
    zoomed: bool,
    /// Its place before a snap, for ↓.
    before_snap: Option<RECT>,
    /// Which corner the right stick moves: -1 left / top, 1 right / bottom.
    corner: (i32, i32),
    carry: (f64, f64),
    /// The app has been told a resize is under way: most apps then hold back their full redraw until it ends,
    /// which is what stops the flicker of a redraw at every step (Emre, 4 Dec).
    sizing: bool,
    drawn: (i32, i32, i32),
    /// It has just come to rest on an edge (the main loop reads it, for a tick in the hand, and clears it).
    pub caught: bool,
}

thread_local! {
    /// The outline's four edges, made once and kept (windows are made on the input thread and live as long as it).
    static OUTLINE: std::cell::RefCell<Option<[Overlay; 4]>> = const { std::cell::RefCell::new(None) };
}

/// Lifts the top-level window under `p`.
pub fn lift(p: POINT) -> Result<Grab, Refused> {
    unsafe {
        let hwnd = GetAncestor(WindowFromPoint(p), GA_ROOT);
        if hwnd.is_null() || crate::desktop_window(hwnd) || IsWindowVisible(hwnd) == 0 {
            return Err(Refused::Nothing);
        }
        if crate::synth::elevated(hwnd) {
            return Err(Refused::Admin);
        }
        send(Op::Front(hwnd as isize));
        let mut place: WINDOWPLACEMENT = std::mem::zeroed();
        place.length = size_of::<WINDOWPLACEMENT>() as u32;
        GetWindowPlacement(hwnd, &mut place);
        let was = rect(hwnd);
        let f = frame(hwnd);
        let corner = (if p.x < (f.left + f.right) / 2 { -1 } else { 1 }, if p.y < (f.top + f.bottom) / 2 { -1 } else { 1 });
        Ok(Grab {
            hwnd,
            place,
            was,
            target: was,
            free: was,
            edges: if crate::settings::get().edges > 0 { edges(hwnd) } else { Vec::new() },
            held: [None, None],
            since: std::time::Instant::now(),
            anchor: (p.x - was.left, p.y - was.top),
            frac: (0.0, 0.0),
            zoomed: IsZoomed(hwnd) != 0,
            before_snap: None,
            corner,
            carry: (0.0, 0.0),
            sizing: false,
            drawn: (0, 0, 0),
            caught: false,
        })
    }
}

impl Grab {
    /// Still there to hold (closed by its app, or hidden).
    pub fn alive(&self) -> bool {
        unsafe { IsWindow(self.hwnd) != 0 && IsWindowVisible(self.hwnd) != 0 && IsIconic(self.hwnd) == 0 }
    }

    fn put(&mut self, r: RECT) {
        (self.target, self.free, self.held) = (r, r, [None, None]);
        let p = crate::pointer::cursor();
        self.anchor = (p.x - r.left, p.y - r.top);
        send(Op::Pos(self.hwnd as isize, r));
    }

    /// A maximised window can't move: back to its normal size first, hanging from the pointer like a dragged title.
    fn unzoom(&mut self, p: POINT) {
        if !self.zoomed {
            return;
        }
        self.zoomed = false;
        let normal = self.before_snap.take().unwrap_or(self.place.rcNormalPosition);
        let (nw, nh) = (w(&normal), h(&normal));
        send(Op::Show(self.hwnd as isize, SW_RESTORE));
        let top = p.y - (12.0 * work(unsafe { MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST) }).1) as i32;
        self.put(RECT { left: p.x - nw / 2, top, right: p.x - nw / 2 + nw, bottom: top + nh });
    }

    /// The left stick asks to go `d` px: the window goes (settling on edges), and returns where the pointer now goes
    /// to stay on its spot on the window.
    pub fn carry(&mut self, d: (f64, f64)) -> Option<POINT> {
        self.frac = (self.frac.0 + d.0, self.frac.1 + d.1);
        let (dx, dy) = (self.frac.0.trunc() as i32, self.frac.1.trunc() as i32);
        if dx == 0 && dy == 0 {
            return None;
        }
        self.frac = (self.frac.0 - dx as f64, self.frac.1 - dy as f64);
        let to = crate::pointer::cursor();
        if self.zoomed {
            self.unzoom(to);
            return None;
        }
        self.before_snap = None;
        // The size as the app has it now (it may have resized itself on another screen).
        let now = rect(self.hwnd);
        let was = (self.free, self.held);
        let f = self.free;
        self.free = RECT { left: f.left + dx, top: f.top + dy, right: f.left + dx + w(&now), bottom: f.top + dy + h(&now) };
        let s = work(unsafe { MonitorFromPoint(to, MONITOR_DEFAULTTONEAREST) }).1;
        let reach = EDGE_REACH[crate::settings::get().edges].1 * s;
        let b = self.border();
        let now = self.since.elapsed().as_secs_f32();
        let r = settle(&mut self.free, b, &self.edges, reach.round() as i32, (reach * HOLD).round() as i32, &mut self.held, now);
        // Its title bar never leaves the screens (else it could be lost where no screen is): stop there instead.
        let bar = RECT { left: r.left + b.0, top: r.top + b.1, right: r.right - b.2, bottom: r.top + b.1 + (8.0 * s) as i32 };
        if unsafe { MonitorFromRect(&bar, MONITOR_DEFAULTTONULL) }.is_null() {
            (self.free, self.held) = was;
            return None;
        }
        // Newly resting on an edge it wasn't already sitting on.
        let at = [was.0.left, was.0.top];
        self.caught |= (0..2).any(|a| was.1[a].is_none() && self.held[a].is_some_and(|h| h.0 != at[a]));
        self.target = r;
        send(Op::Move(self.hwnd as isize, r.left, r.top));
        Some(POINT { x: r.left + self.anchor.0, y: r.top + self.anchor.1 })
    }

    /// The invisible borders: whole window minus what you see (left, top, right, bottom).
    fn border(&self) -> (i32, i32, i32, i32) {
        let (r, v) = (rect(self.hwnd), frame(self.hwnd));
        (v.left - r.left, v.top - r.top, r.right - v.right, r.bottom - v.bottom)
    }

    /// Right stick (already shaped, -1..1, up = negative y): the nearest corner follows it.
    pub fn resize(&mut self, stick: (f64, f64), dt: f64, p: POINT) {
        if stick == (0.0, 0.0) {
            self.carry = (0.0, 0.0);
            self.end_sizing();
            return;
        }
        if !self.sizing {
            self.sizing = true;
            send(Op::Tell(self.hwnd as isize, WM_ENTERSIZEMOVE));
        }
        if self.zoomed {
            self.unzoom(p);
        }
        self.before_snap = None;
        let (area, s) = work(unsafe { MonitorFromWindow(self.hwnd, MONITOR_DEFAULTTONEAREST) });
        let speed = RESIZE_SPEED * h(&area) as f64 * dt;
        self.carry.0 += stick.0 * speed;
        self.carry.1 += stick.1 * speed;
        let (dx, dy) = (self.carry.0.trunc() as i32, self.carry.1.trunc() as i32);
        if dx == 0 && dy == 0 {
            return;
        }
        self.carry.0 -= dx as f64;
        self.carry.1 -= dy as f64;
        let (min_w, min_h) = ((SMALLEST.0 as f64 * s) as i32, (SMALLEST.1 as f64 * s) as i32);
        let mut r = self.target;
        if self.corner.0 < 0 { r.left = (r.left + dx).min(r.right - min_w) } else { r.right = (r.right + dx).max(r.left + min_w) }
        if self.corner.1 < 0 { r.top = (r.top + dy).min(r.bottom - min_h) } else { r.bottom = (r.bottom + dy).max(r.top + min_h) }
        self.put(r);
    }

    /// The whole-window rectangle that shows exactly `f` (adds the invisible borders back).
    fn showing(&self, f: RECT) -> RECT {
        let (r, v) = (rect(self.hwnd), frame(self.hwnd));
        RECT { left: f.left - (v.left - r.left), top: f.top - (v.top - r.top), right: f.right + (r.right - v.right), bottom: f.bottom + (r.bottom - v.bottom) }
    }

    /// D-pad: ← / → halves, ↑ full, ↓ back to before the snap (from full or a half), then down to the taskbar.
    /// Returns false when the window went down to the taskbar (the grab ends).
    pub fn snap(&mut self, b: crate::jobs::Button) -> bool {
        use crate::jobs::Button;
        let m = unsafe { MonitorFromWindow(self.hwnd, MONITOR_DEFAULTTONEAREST) };
        let (a, _) = work(m);
        match b {
            Button::Left | Button::Right => {
                if self.zoomed {
                    send(Op::Show(self.hwnd as isize, SW_RESTORE));
                    self.zoomed = false;
                    self.before_snap.get_or_insert(self.place.rcNormalPosition);
                } else {
                    self.before_snap.get_or_insert(self.target);
                }
                let mid = a.left + w(&a) / 2;
                let half = if b == Button::Left { RECT { right: mid, ..a } } else { RECT { left: mid, ..a } };
                let r = self.showing(half);
                self.put(r);
            }
            Button::Up => {
                if !self.zoomed {
                    self.before_snap.get_or_insert(self.target);
                    send(Op::Show(self.hwnd as isize, SW_MAXIMIZE));
                    self.zoomed = true;
                }
            }
            _ => {
                if self.zoomed {
                    send(Op::Show(self.hwnd as isize, SW_RESTORE));
                    self.zoomed = false;
                    if let Some(r) = self.before_snap.take() {
                        self.put(r);
                    }
                } else if let Some(r) = self.before_snap.take() {
                    self.put(r);
                } else {
                    send(Op::Show(self.hwnd as isize, SW_MINIMIZE));
                    return false;
                }
            }
        }
        true
    }

    /// LB / RB: the same spot, in proportion, on the previous / next screen (maximised stays maximised). Returns the
    /// pointer's new spot, so the window stays in hand.
    pub fn other_screen(&mut self, forward: bool, p: POINT) -> Option<POINT> {
        let all = screens();
        if all.len() < 2 {
            return None;
        }
        let here = unsafe { MonitorFromWindow(self.hwnd, MONITOR_DEFAULTTONEAREST) };
        let i = all.iter().position(|&m| m == here).unwrap_or(0);
        let there = all[(i + if forward { 1 } else { all.len() - 1 }) % all.len()];
        let ((a, _), (b, _)) = (work(here), work(there));
        let map = |x: i32, y: i32| {
            let fx = (x - a.left) as f64 / w(&a).max(1) as f64;
            let fy = (y - a.top) as f64 / h(&a).max(1) as f64;
            POINT { x: b.left + (fx * w(&b) as f64) as i32, y: b.top + (fy * h(&b) as f64) as i32 }
        };
        let zoomed = self.zoomed;
        if zoomed {
            send(Op::Show(self.hwnd as isize, SW_RESTORE));
        }
        let r = if zoomed { self.place.rcNormalPosition } else { self.target };
        let (rw, rh) = (w(&r).min(w(&b)), h(&r).min(h(&b)));
        let tl = map(r.left, r.top);
        let left = tl.x.clamp(b.left, b.right - rw);
        let top = tl.y.clamp(b.top, b.bottom - rh);
        self.put(RECT { left, top, right: left + rw, bottom: top + rh });
        if zoomed {
            send(Op::Show(self.hwnd as isize, SW_MAXIMIZE));
        }
        self.before_snap = None;
        Some(map(p.x, p.y))
    }

    /// B: back exactly where it was (maximised: its saved placement; twice when it changed screens, because an app
    /// that moves between scalings resizes itself on the way back). Then the grab ends.
    pub fn put_back(self) {
        let (hwnd, place, was) = (self.hwnd as isize, self.place, self.was);
        drop(self);
        std::thread::spawn(move || {
            // Whatever is still on its way first.
            std::thread::sleep(Duration::from_millis(60));
            unsafe {
                let hwnd = hwnd as HWND;
                if place.showCmd == SW_SHOWMAXIMIZED as u32 {
                    SetWindowPlacement(hwnd, &place);
                    return;
                }
                if IsZoomed(hwnd) != 0 {
                    ShowWindow(hwnd, SW_RESTORE);
                }
                for _ in 0..2 {
                    SetWindowPos(hwnd, std::ptr::null_mut(), was.left, was.top, w(&was), h(&was), SWP_NOZORDER | SWP_NOACTIVATE);
                    std::thread::sleep(Duration::from_millis(150));
                    let now = rect(hwnd);
                    if (now.left, now.top, now.right, now.bottom) == (was.left, was.top, was.right, was.bottom) {
                        break;
                    }
                }
            }
        });
    }

    /// The 2 px outline in the highlight colour, just inside what you see of the window. Each tick: follows the
    /// window wherever its app has got to.
    pub fn tick(&mut self) {
        let f = frame(self.hwnd);
        let s = work(unsafe { MonitorFromWindow(self.hwnd, MONITOR_DEFAULTTONEAREST) }).1;
        let t = (2.0 * s).round().max(2.0) as i32;
        let size = (w(&f), h(&f), t);
        if size.0 <= 2 * t || size.1 <= 2 * t {
            return;
        }
        let redraw = size != self.drawn;
        self.drawn = size;
        OUTLINE.with_borrow_mut(|o| {
        let o = o.get_or_insert_with(|| [Overlay::new(), Overlay::new(), Overlay::new(), Overlay::new()]);
        if redraw {
            let bar = |cw: i32, ch: i32| {
                let mut c = Canvas::new(cw, ch);
                c.rrect(0.0, 0.0, cw as f32, ch as f32, 0.0, canvas::accent(), 1.0);
                c
            };
            let (top, side) = (bar(size.0, t), bar(t, size.1 - 2 * t));
            o[0].draw(&top, f.left, f.top, 1.0);
            o[1].draw(&top, f.left, f.bottom - t, 1.0);
            o[2].draw(&side, f.left, f.top + t, 1.0);
            o[3].draw(&side, f.right - t, f.top + t, 1.0);
        } else {
            o[0].move_to(f.left, f.top);
            o[1].move_to(f.left, f.bottom - t);
            o[2].move_to(f.left, f.top + t);
            o[3].move_to(f.right - t, f.top + t);
        }
        });
    }
}

impl Grab {
    fn end_sizing(&mut self) {
        if self.sizing {
            self.sizing = false;
            send(Op::Tell(self.hwnd as isize, WM_EXITSIZEMOVE));
        }
    }

    /// X: closes the window as its own close button would (the app may still ask to save first).
    pub fn close(mut self) {
        self.end_sizing();
        unsafe { PostMessageW(self.hwnd, WM_SYSCOMMAND, SC_CLOSE as usize, 0) };
    }
}

impl Drop for Grab {
    fn drop(&mut self) {
        self.end_sizing();
        OUTLINE.with_borrow_mut(|o| o.iter_mut().flatten().for_each(|o| o.hide()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(l: i32, t: i32, r: i32, b: i32) -> RECT {
        RECT { left: l, top: t, right: r, bottom: b }
    }

    #[test]
    fn settles_near_an_edge_holds_then_lets_go() {
        let screen = r(0, 0, 1000, 800);
        let other = r(600, 100, 900, 500);
        let mut all: Vec<Edge> = edges_of(&screen).into();
        all.extend(edges_of(&other));
        // The stick alone puts it at x; returns where it shows, and where `free` was kept.
        let go = |x: i32, y: i32, held: &mut [Option<(i32, f32)>; 2], t: f32| {
            let mut free = r(x, y, x + 200, y + 150);
            (settle(&mut free, (0, 0, 0, 0), &all, 10, 25, held, t).left, free.left)
        };
        let mut held = [None, None];
        assert_eq!(go(40, 300, &mut held, 0.0).0, 40, "far from anything: free");
        assert_eq!(go(8, 300, &mut held, 1.0).0, 0, "within reach of the screen edge: on it");
        assert_eq!(go(-20, 300, &mut held, 1.1).0, 0, "pushed past, less than the hold: still on it");
        assert_eq!(go(-90, 300, &mut held, 1.2), (0, -25), "pushed hard but too soon: held, the push kept to the hold");
        assert_eq!(go(-30, 300, &mut held, 1.4).0, -30, "past the hold and the lock time: lets go");
        let mut held = [None, None];
        assert_eq!(go(392, 200, &mut held, 0.0).0, 400, "right side settles against the window beside it");
        let mut held = [None, None];
        assert_eq!(go(392, 600, &mut held, 0.0).0, 392, "that window ends higher up: no pull");
        let mut held = [None, None];
        let mut free = r(-3, 300, 197, 450);
        assert_eq!(settle(&mut free, (7, 0, 7, 7), &all, 10, 25, &mut held, 0.0).left, -7, "the visible frame, not the invisible border, meets the edge");
    }
    #[test]
    fn edges_behind_a_window_dont_count() {
        let e = Edge { upright: true, at: 500, from: 0, to: 800 };
        assert_eq!(uncovered(e, &r(400, 200, 700, 300)), vec![Edge { to: 200, ..e }, Edge { from: 300, ..e }]);
        assert_eq!(uncovered(e, &r(600, 200, 700, 300)), vec![e], "beside it, not over it");
    }
}