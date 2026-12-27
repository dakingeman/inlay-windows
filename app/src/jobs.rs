//! The one job map (design hand-over §0.2): every button's job in every mode, read by everything else
//! (the input loop, the layer card, hints, the button guide, Settings). Nothing names a button by hand.
//! `check` keeps the rule "no button has two jobs that would fire on the same press".

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Hash)]
pub enum Button {
    A, B, X, Y, LB, RB, LT, RT, View, Menu, L3, R3, Up, Down, Left, Right, LeftStick, RightStick,
}

impl Button {
    /// The name on the controller, for hints and the layer card.
    pub fn label(self) -> &'static str {
        use Button::*;
        match self {
            A => "A", B => "B", X => "X", Y => "Y", LB => "LB", RB => "RB", LT => "LT", RT => "RT",
            View => "View", Menu => "Menu", L3 => "Left stick click", R3 => "Right stick click",
            Up => "D-pad up", Down => "D-pad down", Left => "D-pad left", Right => "D-pad right",
            LeftStick => "Left stick", RightStick => "Right stick",
        }
    }
    fn analog(self) -> bool {
        matches!(self, Button::LT | Button::RT | Button::LeftStick | Button::RightStick)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    /// The controller as a mouse (keyboard closed).
    Pointer,
    /// A window is lifted (W8-D).
    Grab,
    /// The keyboard is open: Android Inlay's controls (README "Controls").
    Keyboard,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Hash)]
pub enum Layer {
    Base,
    /// While the button with `Job::SecondJobs` is held (RT).
    Second,
    /// While the shortcut button is held (W26: View): the shortcut layer, the same on the desktop and in games.
    Shortcut,
    /// Game shortcuts (5 Dec 2026): X or Y while the window switcher is open; sent once the game is back in front
    /// (leave.rs). Not in the map: slots only.
    Game,
}

/// When a job fires.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// On press.
    Press,
    /// On let-go, only if nothing else used the press (lets View and Menu also form a chord).
    Release,
    /// After holding a moment.
    Hold,
    /// Down while the button is down (click and drag).
    Mirror,
    /// A mode that lasts while the button is held (layer, wheel).
    While,
    /// Analog: how far a stick or trigger is pushed.
    Amount,
    /// A quick push of a stick to one side.
    Flick,
    /// Both held together for a moment, with this partner.
    Chord(Button),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Side {
    Back,
    Forward,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Job {
    MovePointer, Scroll, Click, RightClick, Escape, OpenKeyboard, Enter, TaskView, Slow, SecondJobs, Arrows,
    QuickWheel, FindPointer, InlayOnOff, OpenSettings,
    SwitchWindow, StartWithKeyboard, ShowDesktop, GrabWindow, CloseWindow, Undo, Copy, Paste, SelectAll, BackForward, OtherScreen,
    /// The right stick pressed in while it scrolls: all the way up or down (Thimble's, Emre 10 Dec 2026).
    ScrollEnds,
    MoveWindow, ResizeWindow, Snap, SendToOtherScreen, PutDown, PutBack,
    MoveHighlight, Type, Delete, Space, Shift, Symbols, CloseKeyboard, MoveCursor, Select, KeyboardSize, TakeWord, AccentLetter,
    MoveWord, MoveKeyboard,
    // Only on the wheel (W3-D)
    Screenshot, VoiceTyping, Volume, TaskManager,
    // W26: Windows by name, for the picker
    EmojiPanel, ClipboardHistory, Lock, Explorer, WindowsSettings, Notifications, VolumeUp, VolumeDown, Mute,
    PlayPause, NextTrack, PreviousTrack, NextDesktop, PreviousDesktop,
    /// The user's own: a key, a shortcut, a mouse button, text or something to open (buttons.rs keeps the list).
    Custom(u16),
}

impl Job {
    /// What it does, in the words the user sees.
    pub fn name(self) -> &'static str {
        use Job::*;
        match self {
            MovePointer => "Move the pointer", Scroll => "Scroll", Click => "Click · hold to drag", RightClick => "Right-click",
            Escape => "Go back", OpenKeyboard => "Open the keyboard", Enter => "Confirm", TaskView => "All windows",
            Slow => "Slow and precise", SecondJobs => "Second jobs", Arrows => "Move the selection", QuickWheel => "Quick actions",
            FindPointer => "Find my pointer", InlayOnOff => "Inlay on / off", OpenSettings => "Inlay Settings",
            SwitchWindow => "Switch windows", StartWithKeyboard => "Start, ready to type", ShowDesktop => "Show desktop",
            GrabWindow => "Grab the window", CloseWindow => "Close window", Undo => "Undo", Copy => "Copy", Paste => "Paste",
            SelectAll => "Select all", BackForward => "Back / forward", ScrollEnds => "To the top or end", OtherScreen => "Pointer to the other screen",
            MoveWindow => "Move", ResizeWindow => "Resize", Snap => "Snap: halves, full, back", SendToOtherScreen => "Other screen",
            PutDown => "Put down", PutBack => "Put back",
            MoveHighlight => "Move the highlight", Type => "Type · hold for accents", Delete => "Delete", Space => "Space",
            Shift => "Shift · tap twice for caps lock", Symbols => "Symbols and numbers", CloseKeyboard => "Close the keyboard",
            MoveCursor => "Move the text cursor", Select => "Select text · twice for everything",
            KeyboardSize => "Keyboard size", TakeWord => "Take the first suggested word", AccentLetter => "Accent the last letter",
            MoveWord => "Jump a whole word", MoveKeyboard => "Move the keyboard",
            Screenshot => "Screenshot", VoiceTyping => "Voice typing", Volume => "Volume", TaskManager => "Task Manager",
            EmojiPanel => "Emoji panel", ClipboardHistory => "Clipboard history", Lock => "Lock the PC", Explorer => "File Explorer",
            WindowsSettings => "Windows Settings", Notifications => "Notifications", VolumeUp => "Volume up", VolumeDown => "Volume down",
            Mute => "Mute", PlayPause => "Play / pause", NextTrack => "Next track", PreviousTrack => "Previous track",
            NextDesktop => "Next desktop", PreviousDesktop => "Previous desktop",
            Custom(_) => "Your own", // buttons::name says which
        }
    }

    /// The keys a job sends when it is one key or one combination (main.rs sends exactly these; Settings shows them).
    pub fn keys(self) -> Option<&'static [u16]> {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
        use Job::*;
        Some(match self {
            Escape => &[VK_ESCAPE], Enter => &[VK_RETURN], TaskView => &[VK_LWIN, VK_TAB], StartWithKeyboard => &[VK_LWIN],
            ShowDesktop => &[VK_LWIN, b'D' as u16], CloseWindow => &[VK_MENU, VK_F4], Undo => &[VK_CONTROL, b'Z' as u16],
            Copy => &[VK_CONTROL, b'C' as u16], Paste => &[VK_CONTROL, b'V' as u16], SelectAll => &[VK_CONTROL, b'A' as u16],
            SwitchWindow => &[VK_MENU, VK_TAB], Delete => &[VK_BACK],
            Screenshot => &[VK_LWIN, VK_SHIFT, b'S' as u16], VoiceTyping => &[VK_LWIN, b'H' as u16], Volume => &[VK_LWIN, VK_CONTROL, b'V' as u16],
            TaskManager => &[VK_CONTROL, VK_SHIFT, VK_ESCAPE],
            EmojiPanel => &[VK_LWIN, VK_OEM_PERIOD], ClipboardHistory => &[VK_LWIN, b'V' as u16], Explorer => &[VK_LWIN, b'E' as u16],
            WindowsSettings => &[VK_LWIN, b'I' as u16], Notifications => &[VK_LWIN, b'N' as u16], VolumeUp => &[VK_VOLUME_UP],
            VolumeDown => &[VK_VOLUME_DOWN], Mute => &[VK_VOLUME_MUTE], PlayPause => &[VK_MEDIA_PLAY_PAUSE], NextTrack => &[VK_MEDIA_NEXT_TRACK],
            PreviousTrack => &[VK_MEDIA_PREV_TRACK], NextDesktop => &[VK_LWIN, VK_CONTROL, VK_RIGHT], PreviousDesktop => &[VK_LWIN, VK_CONTROL, VK_LEFT],
            _ => return None,
        })
    }

    /// What it is on a mouse or keyboard (W22 "acts as"). Nothing for Inlay's own jobs, or for typing.
    pub fn acts(self) -> Option<Acts> {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
        use Job::*;
        Some(match self {
            MovePointer => Acts::Mouse("move"), Scroll | ScrollEnds => Acts::Mouse("scroll"), BackForward => Acts::Mouse("back-forward"), Click => Acts::Mouse("left"), RightClick => Acts::Mouse("right"),
            Arrows => Acts::Keys(vec![vec![VK_LEFT, VK_UP, VK_DOWN, VK_RIGHT]]),
            MoveCursor => Acts::Keys(vec![vec![VK_LEFT, VK_RIGHT]]),
            MoveWord => Acts::Keys(vec![vec![VK_CONTROL], vec![VK_LEFT, VK_RIGHT]]),
            j => Acts::Keys(j.keys()?.iter().map(|&k| vec![k]).collect()),
        })
    }
}

/// A job on a mouse or keyboard: a mouse action ("left", "right", "move", "scroll"), or keys in groups joined by
/// "+", the keys in a group side by side (← → are either way, not together).
#[derive(Debug, PartialEq)]
pub enum Acts {
    Mouse(&'static str),
    Keys(Vec<Vec<u16>>),
}


#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Entry {
    pub mode: Mode,
    pub layer: Layer,
    pub button: Button,
    pub kind: Kind,
    pub job: Job,
    /// Which way, for jobs with two directions (D-pad left/right, stick flicks).
    pub side: Option<Side>,
    /// How long it acts (W26): the user's own keys and mouse buttons can be held or switched on and off.
    pub how: How,
}

/// How long a job acts (W26 "More"): one tap, down while the button is held, repeating while held, or on / off.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum How {
    Tap,
    Held,
    Repeat,
    Toggle,
}

const fn e(mode: Mode, layer: Layer, button: Button, kind: Kind, job: Job) -> Entry {
    Entry { mode, layer, button, kind, job, side: None, how: How::Tap }
}
const fn s(mode: Mode, layer: Layer, button: Button, kind: Kind, job: Job, side: Side) -> Entry {
    Entry { mode, layer, button, kind, job, side: Some(side), how: How::Tap }
}

use Button as Bt;
use Job as J;
use Kind as K;
use Layer::{Base, Second};
use Mode::{Grab, Keyboard, Pointer};
use Side::{Back, Forward};

/// The defaults (design hand-over §1). LB and RT + Menu are free: yours to set.
pub const DEFAULT: &[Entry] = &[
    // Pointer mode
    e(Pointer, Base, Bt::LeftStick, K::Amount, J::MovePointer),
    e(Pointer, Base, Bt::RightStick, K::Amount, J::Scroll),
    e(Pointer, Base, Bt::A, K::Mirror, J::Click),
    e(Pointer, Base, Bt::X, K::Press, J::RightClick),
    e(Pointer, Base, Bt::B, K::Press, J::Escape),
    e(Pointer, Base, Bt::Y, K::Press, J::OpenKeyboard),
    e(Pointer, Base, Bt::Menu, K::Release, J::Enter),
    e(Pointer, Base, Bt::View, K::Release, J::TaskView),
    e(Pointer, Base, Bt::View, K::Chord(Bt::Menu), J::InlayOnOff),
    e(Pointer, Base, Bt::LT, K::Amount, J::Slow),
    e(Pointer, Base, Bt::RT, K::While, J::SecondJobs),
    e(Pointer, Base, Bt::Up, K::Press, J::Arrows),
    e(Pointer, Base, Bt::Down, K::Press, J::Arrows),
    e(Pointer, Base, Bt::Left, K::Press, J::Arrows),
    e(Pointer, Base, Bt::Right, K::Press, J::Arrows),
    // RB: free. The quick actions wheel (wheel.rs, QuickWheel on RB While) is paused until it has a clear use (Emre, 5 Dec).
    e(Pointer, Base, Bt::L3, K::Press, J::FindPointer),
    e(Pointer, Base, Bt::R3, K::Press, J::ScrollEnds),
    // Pointer mode, RT held
    s(Pointer, Second, Bt::Left, K::Press, J::SwitchWindow, Back),
    s(Pointer, Second, Bt::Right, K::Press, J::SwitchWindow, Forward),
    e(Pointer, Second, Bt::Up, K::Press, J::StartWithKeyboard),
    e(Pointer, Second, Bt::Down, K::Press, J::ShowDesktop),
    e(Pointer, Second, Bt::A, K::Press, J::GrabWindow),
    e(Pointer, Second, Bt::B, K::Press, J::CloseWindow),
    e(Pointer, Second, Bt::X, K::Press, J::Undo),
    e(Pointer, Second, Bt::LB, K::Press, J::Copy),
    e(Pointer, Second, Bt::RB, K::Press, J::Paste),
    e(Pointer, Second, Bt::Y, K::Press, J::SelectAll),
    s(Pointer, Second, Bt::RightStick, K::Flick, J::BackForward, Back),
    s(Pointer, Second, Bt::RightStick, K::Flick, J::BackForward, Forward),
    e(Pointer, Second, Bt::L3, K::Press, J::OtherScreen),
    e(Pointer, Second, Bt::Menu, K::Press, J::OpenSettings),
    // Grab: a window is lifted
    e(Grab, Base, Bt::LeftStick, K::Amount, J::MoveWindow),
    e(Grab, Base, Bt::RightStick, K::Amount, J::ResizeWindow),
    e(Grab, Base, Bt::Left, K::Press, J::Snap),
    e(Grab, Base, Bt::Right, K::Press, J::Snap),
    e(Grab, Base, Bt::Up, K::Press, J::Snap),
    e(Grab, Base, Bt::Down, K::Press, J::Snap),
    e(Grab, Base, Bt::LB, K::Press, J::SendToOtherScreen),
    e(Grab, Base, Bt::RB, K::Press, J::SendToOtherScreen),
    e(Grab, Base, Bt::LT, K::Amount, J::Slow),
    e(Grab, Base, Bt::A, K::Press, J::PutDown),
    e(Grab, Base, Bt::B, K::Press, J::PutBack),
    e(Grab, Base, Bt::X, K::Press, J::CloseWindow),
    // Keyboard open (Android Inlay's controls, README "Controls"; Menu = Start, View = Select). RT is shift while
    // held, and its own second jobs; a tap (nothing pressed with it) cycles shift.
    e(Keyboard, Base, Bt::LeftStick, K::Amount, J::MoveHighlight),
    e(Keyboard, Base, Bt::Up, K::Press, J::MoveHighlight),
    e(Keyboard, Base, Bt::Down, K::Press, J::MoveHighlight),
    e(Keyboard, Base, Bt::Left, K::Press, J::MoveHighlight),
    e(Keyboard, Base, Bt::Right, K::Press, J::MoveHighlight),
    e(Keyboard, Base, Bt::A, K::Mirror, J::Type),
    e(Keyboard, Base, Bt::X, K::Press, J::Delete),
    e(Keyboard, Base, Bt::Y, K::Press, J::Space),
    e(Keyboard, Base, Bt::RT, K::While, J::Shift),
    e(Keyboard, Base, Bt::LT, K::While, J::Symbols),
    e(Keyboard, Base, Bt::Menu, K::Release, J::Enter),
    e(Keyboard, Base, Bt::View, K::Release, J::Select),
    e(Keyboard, Base, Bt::View, K::Chord(Bt::Menu), J::InlayOnOff),
    e(Keyboard, Base, Bt::B, K::Press, J::CloseKeyboard),
    s(Keyboard, Base, Bt::LB, K::Press, J::MoveCursor, Back),
    s(Keyboard, Base, Bt::RB, K::Press, J::MoveCursor, Forward),
    e(Keyboard, Base, Bt::RightStick, K::Amount, J::MoveCursor),
    e(Keyboard, Base, Bt::L3, K::Press, J::KeyboardSize),
    e(Keyboard, Base, Bt::R3, K::Press, J::TakeWord),
    // Keyboard, RT held
    e(Keyboard, Second, Bt::X, K::Press, J::Undo),
    e(Keyboard, Second, Bt::Y, K::Press, J::AccentLetter),
    s(Keyboard, Second, Bt::LB, K::Press, J::MoveWord, Back),
    s(Keyboard, Second, Bt::RB, K::Press, J::MoveWord, Forward),
    e(Keyboard, Second, Bt::RightStick, K::Amount, J::MoveWord),
    e(Keyboard, Second, Bt::LeftStick, K::Amount, J::MoveKeyboard),
];

/// The quick actions wheel (W3-D: hold RB, push the right stick, let go): its eight slots clockwise from the top.
pub const WHEEL: [Job; 8] = [
    J::OpenKeyboard, J::SwitchWindow, J::ShowDesktop, J::Screenshot, J::CloseWindow, J::TaskManager, J::Volume, J::VoiceTyping,
];

/// One line of a layer, for the layer card, the Settings lists and hints: the buttons (badges), a word after them
/// if the badge alone is unclear, and the job.
pub type Line = (Vec<Button>, Option<&'static str>, Job);

/// A layer's lines in map order, a job on two buttons said once (D-pad left and right: Switch windows); a chord shows
/// both buttons.
pub fn lines(map: &[Entry], mode: Mode, layer: Layer) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    for e in map.iter().filter(|e| e.mode == mode && e.layer == layer) {
        let job = e.job;
        let mut buttons = vec![e.button];
        if let K::Chord(p) = e.kind {
            buttons.push(p);
        }
        match out.iter_mut().find(|l| l.2 == job) {
            Some(l) => buttons.into_iter().for_each(|b| if !l.0.contains(&b) { l.0.push(b) }),
            None => {
                let word = match e.kind {
                    K::Chord(_) => Some("hold"),
                    _ if matches!(e.button, Bt::L3 | Bt::R3) => Some("click"),
                    _ => None,
                };
                out.push((buttons, word, job));
            }
        }
    }
    out
}

/// How a line's buttons are pressed, for the one badge system (W17 §1), as a short spec every page reads the same way:
/// alternatives split by `|`; `hold:` = the HOLD capsule (hold, or pull and keep pulling); `+` = together; button
/// names A B X Y LB RB LT RT View Menu; `Dpad` (all four) or `Dpad:` + the lit arms (U D L R); `LS` / `RS` = press the
/// stick in; `LS>ALL`, `RS>UD`, `RS>LR` = push or flick it.
pub fn spec(map: &[Entry], mode: Mode, layer: Layer, job: Job) -> String {
    let mine: Vec<Entry> = map.iter().copied().filter(|e| e.mode == mode && e.layer == layer && e.job == job).collect();
    let mut alts: Vec<String> = Vec::new();
    let arms: String = mine.iter().filter_map(|e| match e.button {
        Bt::Up => Some('U'), Bt::Down => Some('D'), Bt::Left => Some('L'), Bt::Right => Some('R'), _ => None,
    }).collect();
    for e in &mine {
        let name = |b: Button| match b {
            Bt::L3 => "LS".to_string(),
            Bt::R3 => "RS".to_string(),
            b => format!("{b:?}"),
        };
        let one = match (e.button, e.kind) {
            (Bt::Up | Bt::Down | Bt::Left | Bt::Right, _) => continue, // said once below
            (_, K::Chord(p)) => format!("hold:{}+{}", name(e.button), name(p)),
            (Bt::LeftStick | Bt::RightStick, k) => {
                let st = if e.button == Bt::LeftStick { "LS" } else { "RS" };
                let way = match (k, e.job) {
                    (K::Flick, _) | (_, J::MoveCursor | J::MoveWord) => "LR",
                    (_, J::Scroll) => "UD",
                    _ => "ALL",
                };
                format!("{st}>{way}")
            }
            // Held for as long as it works: the second jobs, the wheel, slow (pull and keep pulling). Shift and symbols
            // are taps too, so they stay plain.
            (b, K::While | K::Amount | K::Hold) if !matches!(e.job, J::Shift | J::Symbols) => format!("hold:{}", name(b)),
            (b, _) => name(b),
        };
        if !alts.contains(&one) {
            alts.push(one);
        }
    }
    if !arms.is_empty() {
        alts.push(if arms.len() == 4 { "Dpad".into() } else { format!("Dpad:{arms}") });
    }
    alts.join("|")
}

/// The job for a button, or None (free).
pub fn find(map: &[Entry], mode: Mode, layer: Layer, button: Button, kind: Kind) -> Option<Entry> {
    map.iter().copied().find(|x| x.mode == mode && x.layer == layer && x.button == button && x.kind == kind)
}

/// Jobs whose button, while held, gives the others their second jobs: RT in pointer mode; on the keyboard RT is
/// shift, and shift + a button is its second job (as on Android).
pub fn layer_job(j: Job) -> bool {
    matches!(j, Job::SecondJobs | Job::Shift)
}

/// Every way the map could make one press do two things. Empty = clean.
pub fn check(map: &[Entry]) -> Vec<String> {
    let mut bad = Vec::new();
    let mut say = |x: &Entry, why: &str| bad.push(format!("{:?} {:?} {}: {why}", x.mode, x.layer, x.button.label()));
    for (i, x) in map.iter().enumerate() {
        let same: Vec<&Entry> = map.iter().filter(|y| y.mode == x.mode && y.layer == x.layer && y.button == x.button).collect();
        // 1. one job per kind (two directions of the same job count once)
        if map[..i].iter().any(|y| y.mode == x.mode && y.layer == x.layer && y.button == x.button && y.kind == x.kind && (y.side.is_none() || y.side == x.side)) {
            say(x, "two jobs of the same kind");
        }
        // 2. press, release, drag and held modes all use the same press: at most one of them
        let owns = |k: Kind| matches!(k, K::Press | K::Release | K::Mirror | K::While);
        if owns(x.kind) && same.iter().any(|y| owns(y.kind) && y.kind != x.kind) {
            say(x, "press, release, drag or hold-mode clash");
        }
        // 3. a hold only works with a job that waits for the let-go
        if x.kind == K::Hold && same.iter().any(|y| matches!(y.kind, K::Press | K::Mirror | K::While)) {
            say(x, "hold next to a job that fires at once");
        }
        // 4. sticks: amounts and flicks; buttons: never amounts or flicks; triggers: both (pulled past half = a press)
        let trigger = matches!(x.button, Bt::LT | Bt::RT);
        if !trigger && matches!(x.kind, K::Amount | K::Flick) != x.button.analog() && !(x.kind == K::While && x.button.analog()) {
            say(x, "wrong kind for this button");
        }
        if x.kind == K::Amount && same.iter().any(|y| y.kind == K::Flick) {
            say(x, "stick both moves and flicks");
        }
        // 5. chord partners must wait for the let-go, or the chord would also fire their own job
        if let K::Chord(p) = x.kind {
            for b in [x.button, p] {
                if map.iter().any(|y| y.mode == x.mode && y.layer == x.layer && y.button == b && matches!(y.kind, K::Press | K::Mirror | K::While)) {
                    say(x, "chord partner fires at once");
                }
            }
        }
        // 6. second jobs need a held layer button, and that button has no second job itself
        if x.layer == Second {
            match map.iter().find(|y| y.mode == x.mode && y.layer == Base && layer_job(y.job)) {
                None => say(x, "second job but no layer button"),
                Some(l) if l.button == x.button => say(x, "the layer button can't have a second job"),
                _ => {}
            }
        }
    }
    bad
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_map_is_clean() {
        assert_eq!(check(DEFAULT), Vec::<String>::new());
    }

    #[test]
    fn clashes_are_caught() {
        let bad = |extra: Entry| {
            let mut m = DEFAULT.to_vec();
            m.push(extra);
            !check(&m).is_empty()
        };
        assert!(bad(e(Pointer, Base, Bt::A, K::Mirror, J::Enter)), "same kind twice");
        assert!(bad(e(Pointer, Base, Bt::X, K::Release, J::Enter)), "press and release on one button");
        assert!(bad(e(Pointer, Base, Bt::A, K::Hold, J::Enter)), "hold next to drag");
        assert!(bad(e(Pointer, Base, Bt::Menu, K::Press, J::Copy)), "chord partner fires at once");
        assert!(bad(e(Pointer, Base, Bt::LB, K::Amount, J::Slow)), "amount on a button");
        assert!(bad(e(Pointer, Second, Bt::RT, K::Press, J::Copy)), "second job on the layer button");
        assert!(bad(e(Grab, Second, Bt::A, K::Press, J::Copy)), "second job without a layer button");
        assert!(!bad(e(Pointer, Base, Bt::LB, K::Press, J::Copy)), "LB is free");
        assert!(!bad(e(Pointer, Base, Bt::Menu, K::Hold, J::Copy)), "hold next to a release is fine");
        assert!(bad(e(Keyboard, Base, Bt::Menu, K::Press, J::Copy)), "keyboard: Menu is a chord partner too");
        assert!(bad(e(Keyboard, Base, Bt::LeftStick, K::Press, J::Copy)), "a press on a stick");
    }

    #[test]
    fn badge_specs_say_how() {
        let sp = |m, l, j| spec(DEFAULT, m, l, j);
        assert_eq!(sp(Pointer, Base, J::InlayOnOff), "hold:View+Menu");
        assert_eq!(sp(Pointer, Base, J::MovePointer), "LS>ALL");
        assert_eq!(sp(Pointer, Base, J::Scroll), "RS>UD");
        assert_eq!(sp(Pointer, Base, J::Arrows), "Dpad");
        assert_eq!(sp(Pointer, Base, J::SecondJobs), "hold:RT");
        assert_eq!(sp(Pointer, Base, J::Slow), "hold:LT");
        assert_eq!(sp(Pointer, Base, J::FindPointer), "LS");
        assert_eq!(sp(Pointer, Second, J::SwitchWindow), "Dpad:LR");
        assert_eq!(sp(Pointer, Second, J::BackForward), "RS>LR");
        assert_eq!(sp(Keyboard, Base, J::MoveHighlight), "LS>ALL|Dpad");
        assert_eq!(sp(Keyboard, Base, J::Shift), "RT");
    }

    #[test]
    fn acts_as_the_w22_defaults() {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
        let keys = |j: Job| match j.acts() { Some(Acts::Keys(k)) => k, a => panic!("{j:?}: {a:?}") };
        assert_eq!(J::Click.acts(), Some(Acts::Mouse("left")));
        assert_eq!(J::RightClick.acts(), Some(Acts::Mouse("right")));
        assert_eq!(keys(J::Escape), [[VK_ESCAPE]]);
        assert_eq!(keys(J::Enter), [[VK_RETURN]]);
        assert_eq!(keys(J::TaskView), [[VK_LWIN], [VK_TAB]]);
        assert_eq!(keys(J::SwitchWindow), [[VK_MENU], [VK_TAB]]);
        assert_eq!(keys(J::CloseWindow), [[VK_MENU], [VK_F4]]);
        assert_eq!(keys(J::Copy), [[VK_CONTROL], [b'C' as u16]]);
        // Inlay's own jobs act as nothing.
        for j in [J::OpenKeyboard, J::QuickWheel, J::FindPointer, J::InlayOnOff, J::SecondJobs, J::GrabWindow] {
            assert_eq!(j.acts(), None, "{j:?}");
        }
    }
}
