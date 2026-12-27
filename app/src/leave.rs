//! Leave the game (5 Dec 2026, Emre: "tab switch easily with a controller while you're in a game"). The same gesture
//! as Ludock, so the hands never need to know which app runs: a quick tap of the Xbox button, or both sticks pressed in
//! and held half a second (for pads without one, like the Odin 2 Portal; with a game in front only). Games don't use
//! either, so the press can't do something in the game too. One owner: while Ludock runs, its Quick panel answers and
//! Inlay leaves the gesture alone. Inlay's answer is Alt + Tab: the window used before comes to the front, and a tap
//! from there goes back to the game. 5 Dec 2026, Emre: he wants the switcher itself ("you can see all of the tabs and you
//! can switch between them"): it stays open, the controller steps through it (`Switcher`).
use crate::jobs::Button;
use std::time::{Duration, Instant};

/// A tap: let go within this long (Ludock's GUIDE_TAP_MS; longer belongs to Windows and the controller's power).
const TAP: Duration = Duration::from_millis(400);
/// Both sticks held this long (Ludock's BOTH_HOLD).
const BOTH: Duration = Duration::from_millis(500);

#[derive(Default)]
pub struct Leave {
    guide_since: Option<Instant>,
    both_since: Option<Instant>,
    both_done: bool,
}

impl Leave {
    /// Each pass: true once when the gesture is complete. `both` = both sticks pressed in; `sticks` = that counts
    /// now (a game in front).
    pub fn tick(&mut self, now: Instant, guide: bool, both: bool, sticks: bool) -> bool {
        let mut go = false;
        match (guide, self.guide_since) {
            (true, None) => self.guide_since = Some(now),
            (false, Some(t)) => {
                self.guide_since = None;
                go |= now - t <= TAP;
            }
            _ => {}
        }
        if both && sticks {
            let t = *self.both_since.get_or_insert(now);
            if !self.both_done && now - t >= BOTH {
                self.both_done = true;
                go = true;
            }
        } else {
            (self.both_since, self.both_done) = (None, false);
        }
        go
    }
}

/// The Xbox button's stand-in (for pads without one, like the Portal): two buttons held together, with a game in
/// front only. The Xbox tap always works too; this only adds a second way. Guard rails, in one place:
/// - two different buttons, from the shoulders, triggers, stick clicks, View and Menu;
/// - never A, B, X, Y or the D-pad: they work the switcher and the game shortcuts once it's open;
/// - never View + Menu: that hold is Inlay on / off.
/// A bad or old value falls back to both sticks (settings.rs).
pub const STAND_IN_BUTTONS: [Button; 8] = [Button::LB, Button::RB, Button::LT, Button::RT, Button::L3, Button::R3, Button::View, Button::Menu];

pub fn stand_in(v: &str) -> Result<(Button, Button), &'static str> {
    let b: Vec<Button> = v.split_whitespace().filter_map(crate::buttons::button_of).collect();
    let [a, c] = b[..] else { return Err("two buttons") };
    if !STAND_IN_BUTTONS.contains(&a) || !STAND_IN_BUTTONS.contains(&c) {
        return Err("A, B, X, Y and the D-pad work the switcher");
    }
    if a == c {
        return Err("two different buttons");
    }
    if matches!((a, c), (Button::View, Button::Menu) | (Button::Menu, Button::View)) {
        return Err("View + Menu is Inlay on / off");
    }
    Ok((a, c))
}

/// Ludock is running (its own single-instance marker, `Local\Ludock-running`): the gesture is Ludock's.
pub fn ludock_running() -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenMutexW, SYNCHRONIZATION_SYNCHRONIZE};
    let name: Vec<u16> = "Local\\Ludock-running".encode_utf16().chain([0]).collect();
    let h = unsafe { OpenMutexW(SYNCHRONIZATION_SYNCHRONIZE, 0, name.as_ptr()) };
    if h.is_null() {
        return false;
    }
    unsafe { CloseHandle(h) };
    true
}

const ALT: u16 = 0x12;
const TAB: u16 = 0x09;
const ESC: u16 = 0x1B;

/// Inlay's answer: Windows' own window switcher (Alt + Tab), kept open while you pick, as with a keyboard: Alt held,
/// Tab and the arrows step, letting go of Alt switches (synth.rs: keys a keyboard would press, nothing into the game).
pub struct Switcher {
    open: bool,
    /// The window in front when it opened (the game): game shortcuts wait for it to be back in front.
    front: isize,
    /// "[A] Switch · [B] Stay" under Windows' switcher: it doesn't say how to use it with a controller.
    chip: crate::overlay::Overlay,
}

/// What a press does while the switcher is open.
#[derive(Debug, PartialEq)]
pub enum Step {
    Key(u16),
    Pick,
    Cancel,
}

/// The controller in the switcher: D-pad moves (Windows' arrows), LB / RB a window back or on, A switches, B stays put.
pub fn step(b: crate::jobs::Button) -> Option<Step> {
    use crate::jobs::Button::*;
    Some(match b {
        Left => Step::Key(0x25),
        Up => Step::Key(0x26),
        Right => Step::Key(0x27),
        Down => Step::Key(0x28),
        LB => Step::Key(0x25),
        RB => Step::Key(TAB),
        A => Step::Pick,
        B => Step::Cancel,
        _ => return None,
    })
}

impl Switcher {
    pub fn new() -> Switcher {
        Switcher { open: false, front: 0, chip: crate::overlay::Overlay::new() }
    }
    pub fn is_open(&self) -> bool {
        self.open
    }
    /// Opens it (the window used before is picked), or steps on one window if it already is.
    /// False: Windows won't let it (a window run as administrator in front).
    pub fn open(&mut self) -> bool {
        if !self.open {
            self.front = front();
            if crate::synth::over_game(|| crate::synth::hold(ALT, true)) == 0 {
                return false;
            }
            self.open = true;
            let mut items: Vec<(Button, String)> = vec![(Button::A, "Switch".into()), (Button::B, "Stay".into()), (Button::RB, "Next".into())];
            // Only what can really run: under an anti-cheat program they wait and are dropped.
            for b in crate::buttons::GAME_BUTTONS.into_iter().filter(|_| crate::anticheat::running().is_none()) {
                if let Some(s) = game_shortcut(b) {
                    items.push((b, short(&crate::buttons::name(&s))));
                }
            }
            let items: Vec<(Button, &str)> = items.iter().map(|(b, t)| (*b, t.as_str())).collect();
            let (c, x, y) = crate::chip::how_to(&items);
            self.chip.draw(&c, x, y, 1.0);
            crate::log::note("window switcher: open");
        }
        crate::synth::over_game(|| crate::synth::tap(TAB));
        true
    }
    /// X or Y with a game shortcut: the switcher closes (back to the window it opened over) and the shortcut waits
    /// for that window to be in front again (`Waiting`).
    pub fn game(&mut self, b: Button) -> Option<Waiting> {
        let s = game_shortcut(b)?;
        self.close(false);
        crate::log::note("window switcher: game shortcut waiting");
        Some(Waiting { set: s, front: self.front, after: Instant::now(), until: Instant::now() + WAIT })
    }
    pub fn press(&mut self, s: Step) {
        match s {
            Step::Key(vk) => {
                crate::synth::over_game(|| crate::synth::tap(vk));
            }
            Step::Pick => self.close(true),
            Step::Cancel => self.close(false),
        }
    }
    /// Let go of Alt: switches to the picked window, or (cancel) Esc first so nothing changes.
    pub fn close(&mut self, pick: bool) {
        if !self.open {
            return;
        }
        if !pick {
            crate::synth::over_game(|| crate::synth::tap(ESC));
        }
        crate::synth::hold(ALT, false);
        self.chip.hide();
        self.open = false;
        crate::log::note(if pick { "window switcher: picked" } else { "window switcher: cancelled" });
    }
}

/// How long a game shortcut waits for its window to be back in front; then it's dropped, never sent elsewhere.
const WAIT: Duration = Duration::from_millis(1500);

/// A game shortcut on its way: sent only into the window the switcher opened over.
pub struct Waiting {
    pub set: crate::buttons::Set,
    pub front: isize,
    /// Not sent before this (a shortcut from Ludock's panel waits 80 ms, as the door says).
    pub after: Instant,
    pub until: Instant,
}

/// What X or Y does in the switcher, if anything (buttons.rs keeps it safe for games: `game_ok`).
pub fn game_shortcut(b: Button) -> Option<crate::buttons::Set> {
    use crate::buttons::{Act, Slot};
    let s = crate::buttons::live().slots.get(&(crate::jobs::Layer::Game, b, Slot::Press)).cloned()?;
    (s.act != Act::Nothing && crate::buttons::game_ok(&s)).then_some(s)
}

pub fn front() -> isize {
    unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() as isize }
}

/// A name short enough for the chip.
fn short(t: &str) -> String {
    if t.chars().count() <= 22 { t.into() } else { t.chars().take(21).collect::<String>() + "…" }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stand_in_rules() {
        assert_eq!(stand_in("L3 R3"), Ok((Button::L3, Button::R3)));
        assert_eq!(stand_in("LB RB"), Ok((Button::LB, Button::RB)));
        assert!(stand_in("View Menu").is_err(), "on / off");
        assert!(stand_in("Menu View").is_err());
        for b in ["A", "B", "X", "Y", "Up", "Down", "Left", "Right"] {
            assert!(stand_in(&format!("LB {b}")).is_err(), "{b} works the switcher");
        }
        assert!(stand_in("LB LB").is_err());
        assert!(stand_in("LB").is_err());
        assert!(stand_in("LB RB LT").is_err());
        assert!(stand_in("nonsense").is_err());
    }

    #[test]
    fn switcher_controls() {
        use crate::jobs::Button::*;
        assert_eq!(step(Right), Some(Step::Key(0x27)));
        assert_eq!(step(RB), Some(Step::Key(TAB)));
        assert_eq!(step(A), Some(Step::Pick));
        assert_eq!(step(B), Some(Step::Cancel));
        assert_eq!(step(X), None, "anything else does nothing while it's open");
    }

    #[test]
    fn tap_and_hold() {
        let t0 = Instant::now();
        let ms = |n| t0 + Duration::from_millis(n);
        let mut l = Leave::default();
        assert!(!l.tick(ms(0), true, false, true));
        assert!(l.tick(ms(200), false, false, true), "a quick tap");
        assert!(!l.tick(ms(300), true, false, true));
        assert!(!l.tick(ms(900), false, false, true), "a long press is Windows' and the controller's");
        let mut l = Leave::default();
        assert!(!l.tick(ms(0), false, true, true));
        assert!(!l.tick(ms(400), false, true, true));
        assert!(l.tick(ms(500), false, true, true), "both sticks, half a second");
        assert!(!l.tick(ms(900), false, true, true), "once per hold");
        let mut l = Leave::default();
        assert!(!l.tick(ms(0), false, true, false));
        assert!(!l.tick(ms(600), false, true, false), "both sticks only count with a game in front");
    }
}
