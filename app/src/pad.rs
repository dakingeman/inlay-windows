//! The controller, read in the background through XInput (XInputGetStateEx, xinput1_4.dll ordinal 100, as in
//! Ludock and the probe). All connected pads count as one. One owner per press: a button already held when Inlay
//! wakes (or starts) never counts, only presses that begin after.
use crate::jobs::Button;
use std::ffi::c_void;

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Raw {
    packet: u32,
    buttons: u16,
    lt: u8,
    rt: u8,
    lx: i16,
    ly: i16,
    rx: i16,
    ry: i16,
}
type GetStateFn = unsafe extern "system" fn(u32, *mut Raw) -> u32;
#[repr(C)]
struct Vibration {
    left: u16,
    right: u16,
}
type SetStateFn = unsafe extern "system" fn(u32, *mut Vibration) -> u32;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn LoadLibraryA(name: *const u8) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
}

/// A trigger counts as pressed past half way, and as let go only below a third: a finger resting near half way
/// must not flicker RT off (that lets go of Alt and picks a window mid-switch).
const TRIGGER_DOWN: u8 = 128;
const TRIGGER_UP: u8 = 85;
/// A let-go counts once the button has stayed up this many reads (~4 ms each): a bounce is not a second press.
const BOUNCE_READS: u8 = 8;
/// An Xbox press that begins this soon after a pad joined is the one that switched it on.
const JOINING: std::time::Duration = std::time::Duration::from_secs(1);

fn trigger(v: u8, was_down: bool, b: Button) -> u32 {
    if v >= TRIGGER_DOWN || (was_down && v >= TRIGGER_UP) { bit(b) } else { 0 }
}

/// XInput's bits, plus two of ours for the triggers.
const BITS: [(u32, Button); 16] = [
    (0x0001, Button::Up), (0x0002, Button::Down), (0x0004, Button::Left), (0x0008, Button::Right),
    (0x0010, Button::Menu), (0x0020, Button::View), (0x0040, Button::L3), (0x0080, Button::R3),
    (0x0100, Button::LB), (0x0200, Button::RB), (0x1000, Button::A), (0x2000, Button::B),
    (0x4000, Button::X), (0x8000, Button::Y), (0x1_0000, Button::LT), (0x2_0000, Button::RT),
];

/// Which buttons are in a bit mask.
pub fn buttons(mask: u32) -> impl Iterator<Item = Button> {
    BITS.into_iter().filter(move |(b, _)| mask & b != 0).map(|(_, n)| n)
}

pub fn bit(b: Button) -> u32 {
    BITS.iter().find(|(_, n)| *n == b).map_or(0, |(m, _)| *m)
}

/// Sticks as -1..1 (y up = positive, as the controller reports it), triggers as 0..1.
#[derive(Default, Clone, Copy, Debug)]
pub struct Analog {
    pub left: (f64, f64),
    pub right: (f64, f64),
    pub lt: f64,
    pub rt: f64,
}

#[derive(Default, Clone, Copy, Debug)]
pub struct Reading {
    pub connected: bool,
    /// Held now (only buttons whose press Inlay owns).
    pub held: u32,
    /// Pressed since the last reading.
    pub pressed: u32,
    /// Let go since the last reading.
    pub released: u32,
    pub analog: Analog,
    /// The Xbox button, held now. Never in `held`: only the leave-the-game gesture reads it (leave.rs).
    pub guide: bool,
}

/// Press and let-go edges, with the ownership rule. Pure, so it can be tested without a controller.
#[derive(Default)]
pub struct Edges {
    prev: u32,
    owned: u32,
    /// Per bit: reads in a row it has been up (a let-go counts only once it stays up: switches bounce).
    up_for: [u8; 32],
}

impl Edges {
    /// Forget everything held right now: those presses belong to whoever had them (a game, another program).
    pub fn wake(&mut self, now: u32) {
        self.prev = now;
        self.owned = 0;
    }

    /// (pressed, released, held), counting only presses that began after the last wake.
    pub fn step(&mut self, raw: u32) -> (u32, u32, u32) {
        let mut now = raw;
        for (i, n) in self.up_for.iter_mut().enumerate() {
            *n = if raw & (1 << i) != 0 { 0 } else { n.saturating_add(1) };
            if self.prev & (1 << i) != 0 && *n < BOUNCE_READS {
                now |= 1 << i; // only just let go: still held, in case it bounces back
            }
        }
        let pressed = now & !self.prev;
        let released = self.prev & !now & self.owned;
        self.owned = (self.owned | pressed) & now;
        self.prev = now;
        (pressed, released, self.owned)
    }
}

/// Settings › Controller › Vibration (a multiplier on every feel below). Normal = 0.75: Emre, 4 Dec, "a touch too strong".
pub const BUZZ_STRENGTH: [(&str, f64); 4] = [("off", 0.0), ("light", 0.5), ("normal", 0.75), ("strong", 1.0)];

/// The feels in the hand, one per moment (4 Dec 2026 pass). The heavy motor gives weight (lift, "no"), the light one
/// crisp ticks (steps, catching). Short and quiet: felt, not heard. Nothing for typing or moving the pointer.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Buzz {
    /// Inlay switched on: two rising ticks.
    On,
    /// Switched off: one soft, lower thump.
    Off,
    /// A window picked up.
    Lift,
    /// Put down or put back.
    Drop,
    /// A carried window comes to rest on an edge.
    Catch,
    /// Snapped to half / full screen, or sent to the other screen.
    Snap,
    /// A window closed: a double tick.
    Close,
    /// One step in the window switcher: a detent.
    Step,
    /// The keyboard opened.
    Open,
    /// Can't do that (a window run as administrator): a low double buzz.
    No,
    /// Settings, with the controller: the highlight moved, a value changed or a tab turned. The lightest there is.
    Tick,
    /// Settings: a new tab (LB / RB), a touch firmer than a row.
    Turn,
    /// Find my pointer: two soft ticks, one with each ring spreading from the key (0.18 s apart).
    Find,
}

impl Buzz {
    /// (heavy, light, milliseconds) pulses, played in order. ponytail: hand-tuned guesses; tune with Emre's hands.
    fn pulses(self) -> &'static [(f32, f32, u64)] {
        match self {
            Buzz::On => &[(0.0, 0.55, 25), (0.0, 0.0, 45), (0.25, 0.8, 30)],
            Buzz::Off => &[(0.45, 0.0, 60)],
            Buzz::Lift => &[(0.6, 0.3, 55)],
            Buzz::Drop => &[(0.2, 0.35, 30)],
            Buzz::Catch => &[(0.0, 0.5, 18)],
            Buzz::Snap => &[(0.25, 0.5, 35)],
            Buzz::Close => &[(0.0, 0.6, 22), (0.0, 0.0, 55), (0.0, 0.6, 22)],
            Buzz::Step => &[(0.0, 0.4, 15)],
            Buzz::Open => &[(0.0, 0.4, 22)],
            Buzz::No => &[(0.5, 0.0, 45), (0.0, 0.0, 60), (0.5, 0.0, 45)],
            Buzz::Tick => &[(0.0, 0.38, 16)],
            Buzz::Turn => &[(0.12, 0.45, 20)],
            Buzz::Find => &[(0.0, 0.45, 20), (0.0, 0.0, 160), (0.0, 0.35, 20)],
        }
    }
}

pub struct Pad {
    get: Option<GetStateFn>,
    set: Option<SetStateFn>,
    edges: Edges,
    slots: u8,
    /// Empty slots are slow to ask (Windows looks for a device each time), so they're asked once a second.
    empty_checked: std::time::Instant,
    /// A feel playing: when each pulse starts, and its two motor strengths (the last one is the stop).
    buzzing: Vec<(std::time::Instant, f32, f32)>,
    buzz_step: Option<usize>,
    /// "Yes" is the right-hand face button (Nintendo style, setup step 1): the bottom and right buttons trade places,
    /// so A is always yes and B always back, for every job at once.
    swapped: bool,
    /// A pad joined just now: the Xbox press that switched it on isn't the way out, and what it holds isn't pressed.
    joined: Option<std::time::Instant>,
    guide_off: bool,
}

/// "wired" means XInput reports no battery: a cable, or a wireless dongle that passes as wired (Flydigi's does).
/// The controllers there now, for Settings › Your controller (§11 A): per pad "wired", "full", "medium", "low",
/// "empty" or "unknown". Any thread; asks XInput directly, so it costs nothing while Settings is closed.
pub fn status() -> Vec<&'static str> {
    #[repr(C)]
    struct Battery {
        kind: u8,
        level: u8,
    }
    type BatteryFn = unsafe extern "system" fn(u32, u8, *mut Battery) -> u32;
    let (get, battery) = unsafe {
        let dll = LoadLibraryA(c"xinput1_4.dll".as_ptr().cast());
        if dll.is_null() {
            return Vec::new();
        }
        let (g, b) = (GetProcAddress(dll, 100usize as *const u8), GetProcAddress(dll, c"XInputGetBatteryInformation".as_ptr().cast()));
        if g.is_null() {
            return Vec::new();
        }
        (std::mem::transmute::<*mut c_void, GetStateFn>(g), (!b.is_null()).then(|| std::mem::transmute::<*mut c_void, BatteryFn>(b)))
    };
    (0..4)
        .filter(|&i| unsafe { get(i, &mut Raw::default()) } == 0)
        .map(|i| {
            let mut b = Battery { kind: 0xFF, level: 0 };
            if let Some(f) = battery {
                unsafe { f(i, 0, &mut b) };
            }
            match (b.kind, b.level) {
                (1, _) => "wired",
                (2 | 3, 3) => "full",
                (2 | 3, 2) => "medium",
                (2 | 3, 1) => "low",
                (2 | 3, 0) => "empty",
                _ => "unknown",
            }
        })
        .collect()
}

/// A and B trade places (XInput's bottom 0x1000 and right 0x2000 buttons).
fn swap_yes(buttons: u16) -> u16 {
    let (a, b) = (buttons & 0x1000, buttons & 0x2000);
    buttons & !0x3000 | a << 1 | b >> 1
}

impl Pad {
    /// Starts with everything held now ignored.
    pub fn open() -> Pad {
        let (get, set) = unsafe {
            let dll = LoadLibraryA(c"xinput1_4.dll".as_ptr().cast());
            let f = |name: *const u8| if dll.is_null() { std::ptr::null_mut() } else { GetProcAddress(dll, name) };
            let (g, s) = (f(100usize as *const u8), f(c"XInputSetState".as_ptr().cast()));
            (
                (!g.is_null()).then(|| std::mem::transmute::<*mut c_void, GetStateFn>(g)),
                (!s.is_null()).then(|| std::mem::transmute::<*mut c_void, SetStateFn>(s)),
            )
        };
        let mut p = Pad { get, set, edges: Edges::default(), slots: 0, buzzing: Vec::new(), buzz_step: None, swapped: crate::settings::get().yes_right, joined: None, guide_off: false, empty_checked: std::time::Instant::now().checked_sub(std::time::Duration::from_secs(2)).unwrap_or_else(std::time::Instant::now) };
        let now = p.raw().1;
        p.edges.wake(now);
        p
    }

    /// See `Edges::wake`: call when Inlay wakes or a game leaves the front.
    pub fn wake(&mut self) {
        let now = self.raw().1;
        self.edges.wake(now);
    }

    /// The same, and a held Xbox button isn't a press either until it's let go.
    pub fn wake_all(&mut self) {
        self.wake();
        self.guide_off = true;
    }

    /// Which XInput slots had a pad at the last reading (empty ones are asked once a second).
    pub fn slots(&self) -> u8 {
        self.slots
    }

    /// All pads as one: buttons combined, each stick and trigger from whichever pad pushes it furthest.
    fn raw(&mut self) -> (bool, u32, Raw) {
        let Some(get) = self.get else { return (false, 0, Raw::default()) };
        let mut out = Raw::default();
        let mut connected = false;
        let mut slots = 0u8;
        let check_empty = self.empty_checked.elapsed().as_secs() >= 1;
        if check_empty {
            self.empty_checked = std::time::Instant::now();
        }
        let len = |x: i16, y: i16| (x as i32).abs() + (y as i32).abs();
        for i in 0..4 {
            if self.slots & (1 << i) == 0 && !check_empty {
                continue;
            }
            let mut s = Raw::default();
            if unsafe { get(i, &mut s) } != 0 {
                continue;
            }
            connected = true;
            slots |= 1 << i;
            out.buttons |= s.buttons;
            out.lt = out.lt.max(s.lt);
            out.rt = out.rt.max(s.rt);
            if len(s.lx, s.ly) > len(out.lx, out.ly) {
                (out.lx, out.ly) = (s.lx, s.ly);
            }
            if len(s.rx, s.ry) > len(out.rx, out.ry) {
                (out.rx, out.ry) = (s.rx, s.ry);
            }
        }
        let joined = slots & !self.slots != 0;
        self.slots = slots;
        if self.swapped {
            out.buttons = swap_yes(out.buttons);
        }
        let mask = out.buttons as u32 & 0xF3FF // leave out the Guide button and unused bits
            | trigger(out.lt, self.edges.prev & bit(Button::LT) != 0, Button::LT)
            | trigger(out.rt, self.edges.prev & bit(Button::RT) != 0, Button::RT);
        if joined {
            self.edges.prev |= mask; // held as it joined: nobody's press
            self.joined = Some(std::time::Instant::now());
        }
        (connected, mask, out)
    }

    /// Both motors on every connected pad, 0..1: `heavy` = the left one (a thump), `light` = the right one (a tick).
    fn motors(&self, heavy: f32, light: f32) {
        let Some(set) = self.set else { return };
        let v = |s: f32| (s.clamp(0.0, 1.0) * 65535.0) as u16;
        for i in 0..4 {
            if self.slots & (1 << i) != 0 {
                unsafe { set(i, &mut Vibration { left: v(heavy), right: v(light) }) };
            }
        }
    }

    /// Plays a feel (only for Inlay's own actions, hand-over §5) at the user's strength. A new one replaces one still
    /// playing.
    pub fn buzz(&mut self, b: Buzz) {
        let k = BUZZ_STRENGTH[crate::settings::get().buzz.min(BUZZ_STRENGTH.len() - 1)].1 as f32;
        if k == 0.0 {
            return;
        }
        let mut at = std::time::Instant::now();
        self.buzzing.clear();
        for &(heavy, light, ms) in b.pulses() {
            self.buzzing.push((at, heavy * k, light * k));
            at += std::time::Duration::from_millis(ms);
        }
        self.buzzing.push((at, 0.0, 0.0));
        self.buzz_step = None;
        self.buzz_tick();
    }

    /// Every loop pass: moves a playing feel on to its next pulse.
    pub fn buzz_tick(&mut self) {
        let now = std::time::Instant::now();
        let Some(i) = self.buzzing.iter().rposition(|p| p.0 <= now) else { return };
        if self.buzz_step != Some(i) {
            self.buzz_step = Some(i);
            let (_, heavy, light) = self.buzzing[i];
            self.motors(heavy, light);
        }
        if i == self.buzzing.len() - 1 {
            self.buzzing.clear();
        }
    }

    /// Stops at once (a game came to the front).
    pub fn buzz_stop(&mut self) {
        if !self.buzzing.is_empty() {
            self.buzzing.clear();
            self.motors(0.0, 0.0);
        }
    }

    pub fn read(&mut self) -> Reading {
        // Yes button changed (setup or Settings): whatever is held then never counts, so the press that chose it
        // doesn't arrive again as the other button.
        let sw = crate::settings::get().yes_right;
        if sw != self.swapped {
            self.swapped = sw;
            self.wake();
        }
        let (connected, mask, r) = self.raw();
        let (pressed, released, held) = self.edges.step(mask);
        let guide = r.buttons & 0x0400 != 0;
        self.guide_off = guide && (self.guide_off || self.joined.is_some_and(|t| t.elapsed() < JOINING));
        let st = |v: i16| (v as f64 / 32767.0).clamp(-1.0, 1.0);
        Reading {
            connected,
            held,
            pressed,
            released,
            analog: Analog { left: (st(r.lx), st(r.ly)), right: (st(r.rx), st(r.ry)), lt: r.lt as f64 / 255.0, rt: r.rt as f64 / 255.0 },
            guide: guide && !self.guide_off,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: u32 = 0x1000;
    const B: u32 = 0x2000;

    #[test]
    fn held_as_a_pad_joins_is_nobodys_press() {
        let mut e = Edges::default();
        assert_eq!(e.step(A), (A, 0, A), "the first pad's own press");
        e.prev |= A | B; // a second pad joins holding B (`raw`)
        assert_eq!(e.step(A | B), (0, 0, A), "B isn't a press; A is still held");
        for _ in 0..BOUNCE_READS { e.step(A); }
        assert_eq!(e.step(A | B), (B, 0, A | B), "its next press counts");
    }

    #[test]
    fn held_at_wake_never_counts() {
        let mut e = Edges::default();
        e.wake(A); // A was held by a game when Inlay woke
        assert_eq!(e.step(A), (0, 0, 0), "still held: not ours");
        assert_eq!(e.step(A | B), (B, 0, B), "B pressed after waking: ours");
        assert_eq!(e.step(B), (0, 0, B), "letting go of A: not ours, so no release either");
        let released = (0..BOUNCE_READS).fold(0, |r, _| r | e.step(0).1);
        assert_eq!(released, B, "let go of B (once it stays up)");
        assert_eq!(e.step(A), (A, 0, A), "A pressed again: now ours");
    }

    #[test]
    fn a_bounce_is_one_press() {
        let mut e = Edges::default();
        assert_eq!(e.step(A), (A, 0, A));
        assert_eq!(e.step(0), (0, 0, A), "up for one read: still held");
        assert_eq!(e.step(A), (0, 0, A), "back again: the switch bounced, no second press");
        let mut released = 0;
        for _ in 0..BOUNCE_READS {
            released |= e.step(0).1;
        }
        assert_eq!(released, A, "stays up: let go, once");
        assert_eq!(e.step(A).0, A, "a real second press counts");
    }

    #[test]
    fn yes_on_the_right_trades_a_and_b_only() {
        assert_eq!(swap_yes(0x1000), 0x2000, "bottom button reads as B");
        assert_eq!(swap_yes(0x2000), 0x1000, "right button reads as A");
        assert_eq!(swap_yes(0x3000 | 0x4000 | 0x0010), 0x3000 | 0x4000 | 0x0010, "both held, X and Menu untouched");
    }

    #[test]
    fn every_feel_is_short_and_ends_still() {
        use Buzz::*;
        for b in [On, Off, Lift, Drop, Catch, Snap, Close, Step, Open, No, Find] {
            let p = b.pulses();
            let total: u64 = p.iter().map(|x| x.2).sum();
            assert!(total <= 200, "{b:?} lasts {total} ms: felt, not a buzz"); // Find: two ticks 0.18 s apart
            assert!(p.iter().all(|x| x.0 <= 1.0 && x.1 <= 1.0), "{b:?} past full strength");
        }
    }

    #[test]
    fn trigger_has_a_margin() {
        assert_eq!(trigger(100, false, Button::RT), 0, "not yet half way");
        assert_ne!(trigger(100, true, Button::RT), 0, "already held: a dip toward half way keeps it held");
        assert_eq!(trigger(60, true, Button::RT), 0);
    }

    #[test]
    fn every_map_button_has_a_bit() {
        for (_, b) in BITS {
            assert_eq!(buttons(bit(b)).collect::<Vec<_>>(), vec![b]);
        }
    }
}
