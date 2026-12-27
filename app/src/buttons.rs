//! W26: your own buttons. Pointer mode's buttons, each on its own (press and hold), with RT held, and with the
//! shortcut button held, are Inlay's defaults (`jobs::DEFAULT`, `SHORTCUTS`) with the user's changes on top. Only
//! what differs is saved, to %APPDATA%\Inlay\buttons.ini; the set before the last reset is kept beside it
//! (buttons-before.ini). Everything reads `live()`: the input loop, Settings, the second jobs card, hints.
//! The keyboard and a lifted window keep their own buttons (not remappable in v1).
use crate::jobs::{self, Button, Entry, How, Job, Kind, Layer, Mode, Side, DEFAULT};
use std::collections::BTreeMap;
use std::sync::{Arc, RwLock};

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Hash)]
pub enum Slot {
    Press,
    Hold,
}

/// A mouse button that isn't Click or Right-click.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mouse {
    /// Right-click as a mouse button, so it can be held or switched on / off (W27 #8); a plain tap stays the job.
    Right,
    Middle,
    Back,
    Forward,
    Double,
}

/// What a slot does.
#[derive(Clone, PartialEq, Eq, Debug)]
pub enum Act {
    Job(Job),
    /// One key, or a shortcut: pressed in order, let go in reverse.
    Keys(Vec<u16>),
    Mouse(Mouse),
    /// Typed one letter at a time (synth::LETTER_GAP_MS).
    Text(String),
    /// A program, file, folder or web address.
    Open(String),
    /// Cleared: the slot is free.
    Nothing,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct Set {
    pub act: Act,
    pub how: How,
}

/// A slot: which layer, which button, press or hold.
pub type At = (Layer, Button, Slot);

use Button::*;

/// Buttons that can be given jobs (the sticks stay the pointer and scrolling).
pub const BUTTONS: [Button; 16] = [A, B, X, Y, LB, RB, LT, RT, View, Menu, L3, R3, Up, Down, Left, Right];

/// The shortcut button (W26 §5): View for now. The Xbox button comes when Inlay reads it (W26 state 24).
pub const SHORTCUT_BUTTON: Button = View;

/// The shortcut layer's defaults (W25 brief §5): hold the shortcut button, press one of these.
const SHORTCUTS: &[(Button, Job, How)] = &[
    // X: free. Switch windows is the Xbox button (leave.rs) or RT + ← / →: one way per job (controller-language.md).
    (B, Job::CloseWindow, How::Tap),
    (Y, Job::StartWithKeyboard, How::Tap),
    (Up, Job::TaskManager, How::Tap),
    (Down, Job::ShowDesktop, How::Tap),
    (LB, Job::VolumeDown, How::Repeat),
    (RB, Job::VolumeUp, How::Repeat),
];

/// Jobs that must stay on some button, or the controller can't get back (W25 §3 guard rails).
pub const PROTECTED: [Job; 3] = [Job::Click, Job::SecondJobs, Job::OpenSettings];
/// Jobs only one button can hold.
pub const UNIQUE: [Job; 1] = [Job::SecondJobs];

/// Buttons that hold a game shortcut (the switcher: A, B, the D-pad and LB / RB move it).
pub const GAME_BUTTONS: [Button; 2] = [X, Y];

/// Every slot there is, in page order.
pub fn all_slots() -> Vec<At> {
    let mut v = Vec::new();
    let layer_button = default_layer_button();
    for b in BUTTONS {
        v.push((Layer::Base, b, Slot::Press));
        // View is the shortcut button: holding it is the shortcut layer.
        if b != SHORTCUT_BUTTON {
            v.push((Layer::Base, b, Slot::Hold));
        }
    }
    for b in BUTTONS {
        if Some(b) != layer_button {
            v.push((Layer::Second, b, Slot::Press));
        }
    }
    for b in BUTTONS {
        // Menu with the shortcut button is Inlay on / off (always kept).
        if b != SHORTCUT_BUTTON && b != Menu {
            v.push((Layer::Shortcut, b, Slot::Press));
        }
    }
    for b in GAME_BUTTONS {
        v.push((Layer::Game, b, Slot::Press));
    }
    v
}

fn default_layer_button() -> Option<Button> {
    DEFAULT.iter().find(|e| e.mode == Mode::Pointer && e.job == Job::SecondJobs).map(|e| e.button)
}

/// Inlay's own set, slot by slot.
pub fn defaults() -> BTreeMap<At, Set> {
    let mut m = BTreeMap::new();
    for e in DEFAULT.iter().filter(|e| e.mode == Mode::Pointer && BUTTONS.contains(&e.button)) {
        let slot = match e.kind {
            Kind::Chord(_) | Kind::Flick => continue,
            Kind::Hold => Slot::Hold,
            _ => Slot::Press,
        };
        let how = match (e.kind, e.job) {
            (Kind::Mirror, _) => How::Held,
            (_, Job::Arrows) => How::Repeat,
            _ => How::Tap,
        };
        m.insert((e.layer, e.button, slot), Set { act: Act::Job(e.job), how });
    }
    for &(b, j, how) in SHORTCUTS {
        m.insert((Layer::Shortcut, b, Slot::Press), Set { act: Act::Job(j), how });
    }
    m
}

/// Heavy actions fire only after a 0.6 s hold, so a tap can't close a game (W26 state 11).
pub fn heavy(act: &Act) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    match act {
        Act::Job(j) => matches!(j, Job::CloseWindow | Job::Lock),
        Act::Keys(k) => {
            let mut k = k.clone();
            k.sort();
            let is = |w: &[u16]| { let mut w = w.to_vec(); w.sort(); w == k };
            is(&[VK_MENU, VK_F4]) || is(&[VK_LWIN, b'L' as u16]) || is(&[VK_LWIN, VK_CONTROL, VK_F4])
        }
        _ => false,
    }
}
pub const HEAVY_HOLD_MS: u64 = 600;

/// Jobs with a direction take it from the button: left-hand ones go back.
fn sided(j: Job) -> bool {
    matches!(j, Job::SwitchWindow | Job::BackForward | Job::SendToOtherScreen)
}

/// The map everything reads, built from the defaults and the user's changes.
pub struct Live {
    pub map: Vec<Entry>,
    /// What each `Job::Custom(i)` is.
    pub custom: Vec<Set>,
    /// Every slot and what it does now (free slots hold `Act::Nothing`).
    pub slots: BTreeMap<At, Set>,
    /// The user's changes (what's saved).
    pub over: BTreeMap<At, Set>,
}

impl Live {
    /// What a custom job is.
    pub fn custom(&self, j: Job) -> Option<&Set> {
        match j {
            Job::Custom(i) => self.custom.get(i as usize),
            _ => None,
        }
    }
    /// The button holding the second jobs now.
    pub fn layer_button(&self) -> Option<Button> {
        self.map.iter().find(|e| e.mode == Mode::Pointer && e.layer == Layer::Base && e.job == Job::SecondJobs).map(|e| e.button)
    }
}

pub fn build(over: &BTreeMap<At, Set>) -> Live {
    let mut slots = defaults();
    for at in all_slots() {
        slots.entry(at).or_insert(Set { act: Act::Nothing, how: How::Tap });
    }
    for (at, s) in over {
        slots.insert(*at, s.clone());
    }
    // A button holding the second jobs has none of its own there.
    let layer_button = slots.iter().find(|(at, s)| at.0 == Layer::Base && at.2 == Slot::Press && s.act == Act::Job(Job::SecondJobs)).map(|(at, _)| at.1);
    slots.retain(|at, _| !(at.0 == Layer::Second && Some(at.1) == layer_button));
    let mut map: Vec<Entry> = DEFAULT
        .iter()
        .copied()
        .filter(|e| e.mode != Mode::Pointer || !BUTTONS.contains(&e.button) || matches!(e.kind, Kind::Chord(_) | Kind::Flick))
        .collect();
    let mut custom = Vec::new();
    let waits = |b: Button| slots.get(&(Layer::Base, b, Slot::Hold)).is_some_and(|s| s.act != Act::Nothing) || matches!(b, View | Menu);
    for (&(layer, b, slot), s) in slots.iter().filter(|(at, _)| at.0 != Layer::Game) {
        let job = match &s.act {
            Act::Nothing => continue,
            Act::Job(j) => *j,
            _ => {
                custom.push(s.clone());
                Job::Custom(custom.len() as u16 - 1)
            }
        };
        let kind = match slot {
            Slot::Hold => Kind::Hold,
            Slot::Press if job == Job::SecondJobs => Kind::While,
            Slot::Press if job == Job::Slow => if matches!(b, LT | RT) { Kind::Amount } else { Kind::While },
            Slot::Press if heavy(&s.act) => Kind::Hold,
            Slot::Press if layer == Layer::Base && waits(b) => Kind::Release,
            Slot::Press if s.how == How::Held || job == Job::Click => Kind::Mirror,
            Slot::Press => Kind::Press,
        };
        let side = sided(job).then(|| if matches!(b, Left | LB | Up) { Side::Back } else { Side::Forward });
        map.push(Entry { mode: Mode::Pointer, layer, button: b, kind, job, side, how: s.how });
    }
    Live { map, custom, slots, over: over.clone() }
}

static LIVE: RwLock<Option<Arc<Live>>> = RwLock::new(None);

/// The map now (cheap: one shared copy, rebuilt on each change).
pub fn live() -> Arc<Live> {
    if let Some(l) = LIVE.read().unwrap().as_ref() {
        return l.clone();
    }
    let l = Arc::new(build(&BTreeMap::new()));
    *LIVE.write().unwrap() = Some(l.clone());
    l
}

// ---- Saving: `base X press = tap keys 17 67` ----

fn dir() -> Option<std::path::PathBuf> {
    Some(std::path::PathBuf::from(std::env::var("APPDATA").ok()?).join("Inlay"))
}
fn file() -> Option<std::path::PathBuf> {
    dir().map(|d| d.join("buttons.ini"))
}
fn backup() -> Option<std::path::PathBuf> {
    dir().map(|d| d.join("buttons-before.ini"))
}

pub fn layer_word(l: Layer) -> &'static str {
    match l {
        Layer::Base => "base",
        Layer::Second => "rt",
        Layer::Shortcut => "shortcut",
        Layer::Game => "game",
    }
}
pub fn how_word(h: How) -> &'static str {
    match h {
        How::Tap => "tap",
        How::Held => "held",
        How::Repeat => "repeat",
        How::Toggle => "toggle",
    }
}
fn parse_how(w: &str) -> Option<How> {
    Some(match w {
        "tap" => How::Tap,
        "held" => How::Held,
        "repeat" => How::Repeat,
        "toggle" => How::Toggle,
        _ => return None,
    })
}
pub fn button_of(name: &str) -> Option<Button> {
    BUTTONS.into_iter().find(|b| format!("{b:?}") == name)
}
pub fn layer_of(w: &str) -> Option<Layer> {
    [Layer::Base, Layer::Second, Layer::Shortcut, Layer::Game].into_iter().find(|l| layer_word(*l) == w)
}
pub fn job_of(id: &str) -> Option<Job> {
    CATALOGUE.iter().map(|c| c.1).chain(DEFAULT.iter().map(|e| e.job)).find(|j| format!("{j:?}") == id)
}
fn mouse_word(m: Mouse) -> &'static str {
    match m {
        Mouse::Right => "right",
        Mouse::Middle => "middle",
        Mouse::Back => "back",
        Mouse::Forward => "forward",
        Mouse::Double => "double",
    }
}
pub fn mouse_of(w: &str) -> Option<Mouse> {
    [Mouse::Right, Mouse::Middle, Mouse::Back, Mouse::Forward, Mouse::Double].into_iter().find(|m| mouse_word(*m) == w)
}

/// One slot as a line, or None.
fn line(at: &At, s: &Set) -> String {
    let act = match &s.act {
        Act::Job(j) => format!("job {j:?}"),
        Act::Keys(k) => format!("keys {}", k.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(" ")),
        Act::Mouse(m) => format!("mouse {}", mouse_word(*m)),
        Act::Text(t) => format!("text {t}"),
        Act::Open(p) => format!("open {p}"),
        Act::Nothing => "nothing".into(),
    };
    format!("{} {:?} {} = {} {act}", layer_word(at.0), at.1, if at.2 == Slot::Hold { "hold" } else { "press" }, how_word(s.how))
}

/// Text that came in from a file or the page: one line, at most 200 characters.
pub fn clean_text(t: &str) -> String {
    t.chars().filter(|c| !c.is_control()).take(200).collect()
}

pub fn parse_act(kind: &str, rest: &str) -> Option<Act> {
    Some(match kind {
        "job" => Act::Job(job_of(rest.trim()).filter(|j| !matches!(j, Job::Custom(_)))?),
        "keys" => {
            let k: Vec<u16> = rest.split_whitespace().filter_map(|v| v.parse().ok()).filter(|&v| v > 0 && v < 256).collect();
            if k.is_empty() || k.len() > 5 {
                return None;
            }
            Act::Keys(k)
        }
        "mouse" => Act::Mouse(mouse_of(rest.trim())?),
        "text" if !clean_text(rest).is_empty() => Act::Text(clean_text(rest)),
        "open" if !rest.trim().is_empty() => Act::Open(rest.trim().to_string()),
        "nothing" => Act::Nothing,
        _ => return None,
    })
}

/// Bad lines are left out (W25 §3), unknown slots too.
fn parse(text: &str) -> BTreeMap<At, Set> {
    let slots = all_slots();
    let mut m = BTreeMap::new();
    for l in text.lines() {
        let Some((k, v)) = l.split_once('=') else { continue };
        let k: Vec<&str> = k.split_whitespace().collect();
        let v = v.trim_start();
        let (Some(layer), Some(b), Some(slot)) = (k.first().and_then(|w| layer_of(w)), k.get(1).and_then(|w| button_of(w)), k.get(2).map(|w| if *w == "hold" { Slot::Hold } else { Slot::Press })) else { continue };
        let mut w = v.splitn(3, ' ');
        let (Some(how), Some(kind)) = (w.next().and_then(parse_how), w.next()) else { continue };
        let Some(act) = parse_act(kind, w.next().unwrap_or("")) else { continue };
        if slots.contains(&(layer, b, slot)) {
            m.insert((layer, b, slot), Set { act, how });
        }
    }
    m
}

fn text_of(over: &BTreeMap<At, Set>) -> String {
    over.iter().map(|(at, s)| line(at, s) + "\n").collect()
}

/// Reads the saved set. One that would make a press do two things, or lose a protected job, falls back to Inlay's
/// own (noted in the log).
pub fn load() {
    let over = file().and_then(|f| std::fs::read_to_string(f).ok()).map(|t| parse(&t)).unwrap_or_default();
    let l = build(&over);
    let l = match problem(&l) {
        None => l,
        Some(p) => {
            crate::log::note(&format!("buttons.ini not used: {p:?}"));
            build(&BTreeMap::new())
        }
    };
    *LIVE.write().unwrap() = Some(Arc::new(l));
}

fn save(over: &BTreeMap<At, Set>) {
    let Some(f) = file() else { return };
    let _ = std::fs::create_dir_all(f.parent().unwrap());
    let _ = std::fs::write(&f, text_of(over));
}

/// Why a set can't be used, if it can't.
#[derive(Debug, PartialEq)]
pub enum Refusal {
    /// The job would be on no button.
    Protected(Job),
    /// Only one button can hold it; this other one has it too.
    Taken(Job, Button),
    /// One press would do two things (jobs::check).
    Clash(String),
}

/// Jobs that make sense with a game in front: keys, Windows and opening things, never the pointer or Inlay itself.
pub fn game_safe(j: Job) -> bool {
    !matches!(j, Job::Click | Job::RightClick | Job::OpenKeyboard | Job::FindPointer | Job::GrabWindow | Job::Slow | Job::SecondJobs | Job::OtherScreen | Job::Arrows | Job::OpenSettings | Job::SwitchWindow)
}

/// What a game shortcut may do: one tap of something safe in a game. No mouse (it would click into the game), nothing
/// that closes it, nothing held.
pub fn game_ok(s: &Set) -> bool {
    s.how == How::Tap && !heavy(&s.act) && match &s.act {
        Act::Job(j) => game_safe(*j),
        Act::Mouse(_) => false,
        _ => true,
    }
}

fn problem(l: &Live) -> Option<Refusal> {
    if let Some((at, _)) = l.slots.iter().find(|(at, s)| at.0 == Layer::Game && !game_ok(s)) {
        return Some(Refusal::Clash(format!("{:?} in the window switcher: not something to send to a game", at.1)));
    }
    for j in PROTECTED {
        if !l.slots.values().any(|s| s.act == Act::Job(j)) {
            return Some(Refusal::Protected(j));
        }
    }
    for j in UNIQUE {
        let on: Vec<&At> = l.slots.iter().filter(|(_, s)| s.act == Act::Job(j)).map(|(at, _)| at).collect();
        if on.len() > 1 {
            return Some(Refusal::Taken(j, on[0].1));
        }
        if on.iter().any(|at| at.0 != Layer::Base || at.2 != Slot::Press) {
            return Some(Refusal::Clash(format!("{} only works on a button's press", j.name())));
        }
    }
    let bad = jobs::check(&l.map);
    bad.first().map(|b| Refusal::Clash(b.clone()))
}

/// Several changes at once (a move or a swap is two), kept only if the result is sound. `None` = back to Inlay's own.
pub fn apply(changes: &[(At, Option<Set>)]) -> Result<(), Refusal> {
    let mut over = live().over.clone();
    let defaults = defaults();
    for (at, s) in changes {
        let s = s.clone().map(|mut s| {
            if let Act::Text(t) = &s.act {
                s.act = Act::Text(clean_text(t));
            }
            s
        });
        let default = defaults.get(at).cloned().unwrap_or(Set { act: Act::Nothing, how: How::Tap });
        match s {
            Some(s) if s != default => _ = over.insert(*at, s),
            _ => _ = over.remove(at),
        }
    }
    let l = build(&over);
    if let Some(p) = problem(&l) {
        return Err(p);
    }
    save(&over);
    *LIVE.write().unwrap() = Some(Arc::new(l));
    Ok(())
}

/// Reset all buttons: the set before is kept as the backup first.
pub fn reset_all() {
    let over = live().over.clone();
    if !over.is_empty() {
        if let Some(b) = backup() {
            let _ = std::fs::write(b, text_of(&over));
        }
    }
    save(&BTreeMap::new());
    *LIVE.write().unwrap() = Some(Arc::new(build(&BTreeMap::new())));
}

/// Back to the set before the last reset (and the current one becomes the backup, so this can be taken back too).
pub fn restore() -> Result<(), Refusal> {
    let Some(b) = backup() else { return Ok(()) };
    let Ok(text) = std::fs::read_to_string(&b) else { return Ok(()) };
    let over = parse(&text);
    let l = build(&over);
    if let Some(p) = problem(&l) {
        return Err(p);
    }
    let _ = std::fs::write(&b, text_of(&live().over));
    save(&over);
    *LIVE.write().unwrap() = Some(Arc::new(l));
    Ok(())
}

/// When the backup was saved ("02:58"), if there is one with something in it.
pub fn backup_time() -> Option<String> {
    let b = backup()?;
    let meta = std::fs::metadata(&b).ok()?;
    if meta.len() == 0 {
        return None;
    }
    let t = meta.modified().ok()?;
    let ft = t.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64 * 10_000_000 + 116_444_736_000_000_000;
    unsafe {
        use windows_sys::Win32::Foundation::{FILETIME, SYSTEMTIME};
        use windows_sys::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToTzSpecificLocalTime};
        let f = FILETIME { dwLowDateTime: ft as u32, dwHighDateTime: (ft >> 32) as u32 };
        let (mut u, mut l): (SYSTEMTIME, SYSTEMTIME) = (std::mem::zeroed(), std::mem::zeroed());
        if FileTimeToSystemTime(&f, &mut u) == 0 || SystemTimeToTzSpecificLocalTime(std::ptr::null(), &u, &mut l) == 0 {
            return None;
        }
        Some(format!("{:02}:{:02}", l.wHour, l.wMinute))
    }
}

// ---- Names ----

/// What the picker offers by name: (group, job). The Windows ones run by whatever route Windows answers.
pub const CATALOGUE: &[(&str, Job)] = &[
    ("Inlay", Job::OpenKeyboard), ("Inlay", Job::FindPointer), ("Inlay", Job::GrabWindow), ("Inlay", Job::Slow),
    ("Inlay", Job::SecondJobs), ("Inlay", Job::OpenSettings), ("Inlay", Job::OtherScreen),
    ("Mouse", Job::Click), ("Mouse", Job::RightClick), ("Mouse", Job::ScrollEnds),
    ("Windows", Job::TaskView), ("Windows", Job::ShowDesktop), ("Windows", Job::SwitchWindow), ("Windows", Job::CloseWindow),
    ("Windows", Job::StartWithKeyboard), ("Windows", Job::TaskManager),
    ("Windows", Job::Screenshot), ("Windows", Job::VoiceTyping), ("Windows", Job::EmojiPanel), ("Windows", Job::ClipboardHistory),
    ("Windows", Job::Lock), ("Windows", Job::Explorer), ("Windows", Job::WindowsSettings), ("Windows", Job::Notifications),
    ("Windows", Job::VolumeUp), ("Windows", Job::VolumeDown), ("Windows", Job::Mute), ("Windows", Job::PlayPause),
    ("Windows", Job::NextTrack), ("Windows", Job::PreviousTrack), ("Windows", Job::NextDesktop), ("Windows", Job::PreviousDesktop),
    ("Windows", Job::Escape), ("Windows", Job::Enter), ("Windows", Job::Copy), ("Windows", Job::Paste), ("Windows", Job::Undo),
    ("Windows", Job::SelectAll),
];

pub fn mouse_name(m: Mouse) -> &'static str {
    match m {
        Mouse::Right => "Right-click",
        Mouse::Middle => "Middle-click",
        Mouse::Back => "Back button",
        Mouse::Forward => "Forward button",
        Mouse::Double => "Double-click",
    }
}

/// What a slot does, in the words the user sees.
pub fn name(s: &Set) -> String {
    match &s.act {
        Act::Job(j) => j.name().to_string(),
        Act::Keys(k) => {
            // A shortcut Inlay knows by name reads as that name (Ctrl + C = Copy).
            let mut sorted = k.clone();
            sorted.sort();
            if let Some(j) = CATALOGUE.iter().map(|c| c.1).find(|j| j.keys().is_some_and(|jk| { let mut jk = jk.to_vec(); jk.sort(); jk == sorted })) {
                return j.name().to_string();
            }
            // Otherwise the keys themselves (W31 #16: "Your shortcut" read as an empty slot).
            if k.len() == 1 { format!("{} key", crate::settings_window::key_name(k[0])) } else { k.iter().map(|&v| crate::settings_window::key_name(v).to_string()).collect::<Vec<_>>().join(" + ") }
        }
        Act::Mouse(m) => mouse_name(*m).into(),
        Act::Text(t) => format!("Type “{}”", if t.chars().count() > 24 { t.chars().take(23).collect::<String>() + "…" } else { t.clone() }),
        Act::Open(p) => format!("Open {}", open_name(p)),
        Act::Nothing => String::new(),
    }
}

/// A program, file, folder or address as people name it: the shortcut's or file's name, or the address.
pub fn open_name(p: &str) -> String {
    if p.contains("://") {
        return p.split("://").nth(1).unwrap_or(p).trim_end_matches('/').to_string();
    }
    let path = std::path::Path::new(p);
    path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| p.to_string())
}

/// A job's name, the user's own included.
pub fn job_name(j: Job) -> String {
    match live().custom(j) {
        Some(s) => name(s),
        None => j.name().to_string(),
    }
}

/// What a job is on a mouse or keyboard ("acts as", W22), the user's own included.
pub fn acts(j: Job) -> Option<jobs::Acts> {
    match live().custom(j).map(|s| s.act.clone()) {
        Some(Act::Keys(k)) => Some(jobs::Acts::Keys(k.iter().map(|&v| vec![v]).collect())),
        // W27 #9: a picture for left, right and middle only.
        Some(Act::Mouse(Mouse::Right)) => Some(jobs::Acts::Mouse("right")),
        Some(Act::Mouse(Mouse::Middle)) => Some(jobs::Acts::Mouse("middle")),
        Some(_) => None,
        None => j.acts(),
    }
}

// ---- Doing it ----

/// What a slot does on one press (Tap), for custom jobs. Text is typed on its own thread (15 ms a letter).
pub fn tap(s: &Set) {
    use crate::synth;
    match &s.act {
        Act::Keys(k) => {
            use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
            // Win + L is Windows' own: no program can send it, but Inlay can ask Windows to lock.
            if k.len() == 2 && k.contains(&VK_LWIN) && k.contains(&(b'L' as u16)) {
                unsafe { windows_sys::Win32::System::Shutdown::LockWorkStation() };
            } else {
                synth::combo(k);
            }
        }
        Act::Mouse(Mouse::Double) => {
            for _ in 0..2 {
                synth::button(synth::Button::Left, true);
                synth::button(synth::Button::Left, false);
            }
        }
        Act::Mouse(m) => {
            let b = mouse_button(*m);
            synth::button(b, true);
            synth::button(mouse_button(*m), false);
        }
        Act::Text(t) => {
            let t = t.clone();
            let over = synth::passing(); // a game shortcut that types
            std::thread::spawn(move || if over { synth::over_game(|| synth::unicode(&t)) } else { synth::unicode(&t) });
        }
        Act::Open(p) => open(p),
        Act::Job(_) | Act::Nothing => {}
    }
}

fn mouse_button(m: Mouse) -> crate::synth::Button {
    match m {
        Mouse::Right => crate::synth::Button::Right,
        Mouse::Back => crate::synth::Button::Back,
        Mouse::Forward => crate::synth::Button::Forward,
        _ => crate::synth::Button::Middle,
    }
}

/// Opens a program, file, folder or address the way a double-click would.
pub fn open(p: &str) {
    let w: Vec<u16> = p.encode_utf16().chain([0]).collect();
    unsafe { windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), std::ptr::null(), w.as_ptr(), std::ptr::null(), std::ptr::null(), 1) };
}

/// Keys and mouse buttons a mapping holds down ("While held", "On / off"). Everything is let go when the button
/// is, and all of it when Inlay stops, a game comes to the front or the controller goes.
#[derive(Default)]
pub struct Held {
    /// (button, what's down, on / off)
    list: Vec<(Button, Act, bool)>,
}

impl Held {
    fn down(act: &Act, down: bool) {
        use crate::synth;
        match act {
            Act::Keys(k) => {
                if down {
                    k.iter().for_each(|&v| _ = synth::hold(v, true));
                } else {
                    k.iter().rev().for_each(|&v| _ = synth::hold(v, false));
                }
            }
            Act::Mouse(m) if *m != Mouse::Double => _ = synth::button(mouse_button(*m), down),
            _ => {}
        }
    }

    /// A press of a "While held" or "On / off" slot. True when it did something.
    pub fn press(&mut self, b: Button, s: &Set) -> bool {
        if !matches!(s.act, Act::Keys(_) | Act::Mouse(_)) {
            return false;
        }
        match s.how {
            How::Held => {
                Self::down(&s.act, true);
                self.list.push((b, s.act.clone(), false));
                true
            }
            How::Toggle => {
                if let Some(i) = self.list.iter().position(|(_, a, t)| *t && *a == s.act) {
                    Self::down(&s.act, false);
                    self.list.remove(i);
                } else {
                    Self::down(&s.act, true);
                    self.list.push((b, s.act.clone(), true));
                }
                true
            }
            _ => false,
        }
    }

    /// The button let go: what it held while held goes up (on / off stays).
    pub fn release(&mut self, b: Button) {
        self.list.retain(|(x, a, t)| {
            if *x == b && !*t {
                Self::down(a, false);
                return false;
            }
            true
        });
    }

    pub fn release_all(&mut self) {
        for (_, a, _) in self.list.drain(..) {
            Self::down(&a, false);
        }
    }
}

// ---- For Settings ----

/// Windows' own key combinations, in plain words (W26 state 16, "what listens"): (keys, words, heavy).
pub fn windows_shortcut(keys: &[u16]) -> Option<(&'static str, bool)> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    let mut k = keys.to_vec();
    k.sort();
    const W: u16 = VK_LWIN;
    const C: u16 = VK_CONTROL;
    const S: u16 = VK_SHIFT;
    const A: u16 = VK_MENU;
    let l = |c: char| c as u16;
    let list: &[(&[u16], &str, bool)] = &[
        (&[W], "opens Start", false), (&[W, l('D')], "shows the desktop", false), (&[W, l('E')], "opens File Explorer", false),
        (&[W, l('L')], "locks the PC", true), (&[W, S, l('S')], "opens the snipping bar", false), (&[W, l('V')], "opens clipboard history", false),
        (&[W, VK_OEM_PERIOD], "opens the emoji panel", false), (&[W, l('H')], "starts voice typing", false), (&[W, l('I')], "opens Windows Settings", false),
        (&[W, l('A')], "opens quick settings", false), (&[W, l('N')], "opens notifications", false), (&[W, VK_TAB], "shows all windows", false),
        (&[W, l('M')], "minimises every window", false), (&[W, l('R')], "opens Run", false), (&[W, l('X')], "opens the Start button's menu", false),
        (&[W, l('P')], "changes how screens are used", false), (&[W, l('K')], "opens Cast", false), (&[W, l('G')], "opens Game Bar", false),
        (&[W, A, l('R')], "records the screen (Game Bar)", false), (&[W, VK_SNAPSHOT], "saves a screenshot", false), (&[W, l('S')], "opens search", false),
        (&[W, l('U')], "opens accessibility settings", false), (&[W, l('W')], "opens widgets", false), (&[W, l('C')], "opens Copilot", false),
        (&[W, C, l('D')], "adds a virtual desktop", false), (&[W, C, VK_F4], "closes this virtual desktop", true),
        (&[W, C, VK_LEFT], "goes to the previous desktop", false), (&[W, C, VK_RIGHT], "goes to the next desktop", false),
        (&[W, VK_UP], "maximises the window", false), (&[W, VK_DOWN], "restores or minimises the window", false),
        (&[W, VK_LEFT], "snaps the window left", false), (&[W, VK_RIGHT], "snaps the window right", false), (&[W, l('Z')], "opens snap layouts", false),
        (&[W, C, l('V')], "opens sound output", false), (&[W, C, S, l('B')], "restarts the graphics driver", false),
        (&[A, VK_TAB], "switches windows", false), (&[A, VK_F4], "closes the window in front", true), (&[A, VK_ESCAPE], "steps through windows", false),
        (&[A, VK_SPACE], "opens the window menu", false), (&[C, S, VK_ESCAPE], "opens Task Manager", false), (&[C, VK_ESCAPE], "opens Start", false),
        (&[C, l('C')], "copies, in most programs", false), (&[C, l('V')], "pastes, in most programs", false), (&[C, l('X')], "cuts, in most programs", false),
        (&[C, l('Z')], "undoes, in most programs", false), (&[C, l('Y')], "redoes, in most programs", false), (&[C, l('A')], "selects everything, in most programs", false),
        (&[C, l('S')], "saves, in most programs", false), (&[C, l('W')], "closes the tab or window, in most programs", true), (&[C, l('F')], "finds, in most programs", false),
        (&[C, VK_TAB], "next tab, in most programs", false), (&[C, S, VK_TAB], "previous tab, in most programs", false),
        (&[VK_SNAPSHOT], "opens the snipping bar", false),
    ];
    list.iter().find(|(w, _, _)| { let mut w = w.to_vec(); w.sort(); w == k }).map(|(_, t, h)| (*t, *h))
}

/// Combinations Windows keeps for itself: no program sees them while recording, and some no program can send.
pub fn windows_keeps(keys: &[u16]) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    keys.contains(&VK_LWIN) || (keys.contains(&VK_MENU) && keys.contains(&VK_TAB)) || (keys.contains(&VK_CONTROL) && keys.contains(&VK_ESCAPE))
}

/// Start menu and desktop shortcuts: (name, path, hotkey as keys). Hotkeys are kept in the file's header.
pub fn shortcut_files() -> Vec<(String, String, Vec<u16>)> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    let mut roots = Vec::new();
    for (var, sub) in [("APPDATA", "Microsoft\\Windows\\Start Menu"), ("ProgramData", "Microsoft\\Windows\\Start Menu"), ("USERPROFILE", "Desktop"), ("PUBLIC", "Desktop")] {
        if let Ok(v) = std::env::var(var) {
            roots.push(std::path::PathBuf::from(v).join(sub));
        }
    }
    let mut out = Vec::new();
    let mut stack = roots;
    let mut seen = 0;
    while let Some(d) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            seen += 1;
            if seen > 5000 {
                return out; // ponytail: a huge Start menu is cut off here
            }
            let p = e.path();
            if p.is_dir() {
                stack.push(p);
            } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("lnk")) {
                let mut keys = Vec::new();
                if let Ok(b) = std::fs::read(&p) {
                    if b.len() > 0x42 && b[0] == 0x4C {
                        let (vk, mods) = (b[0x40] as u16, b[0x41]);
                        if vk != 0 {
                            if mods & 2 != 0 { keys.push(VK_CONTROL) }
                            if mods & 4 != 0 { keys.push(VK_MENU) }
                            if mods & 1 != 0 { keys.push(VK_SHIFT) }
                            keys.push(vk);
                        }
                    }
                }
                let name = p.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
                out.push((name, p.to_string_lossy().to_string(), keys));
            }
        }
    }
    out
}

/// Whether some program has claimed the combination with Windows (RegisterHotKey refuses it). Windows doesn't say who.
pub fn claimed(keys: &[u16]) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    let mut mods = MOD_NOREPEAT;
    let mut main = 0u32;
    for &k in keys {
        match k {
            VK_CONTROL => mods |= MOD_CONTROL,
            VK_MENU => mods |= MOD_ALT,
            VK_SHIFT => mods |= MOD_SHIFT,
            VK_LWIN => mods |= MOD_WIN,
            v => main = v as u32,
        }
    }
    if main == 0 {
        return false;
    }
    unsafe {
        if RegisterHotKey(std::ptr::null_mut(), 0xB7A1, mods, main) != 0 {
            UnregisterHotKey(std::ptr::null_mut(), 0xB7A1);
            false
        } else {
            windows_sys::Win32::Foundation::GetLastError() == 1409 // ERROR_HOTKEY_ALREADY_REGISTERED
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_defaults_build_clean() {
        let l = build(&BTreeMap::new());
        assert_eq!(problem(&l), None);
        // The same pointer jobs as the old fixed map, plus the shortcut layer.
        assert!(l.map.iter().any(|e| e.button == A && e.kind == Kind::Mirror && e.job == Job::Click));
        assert!(l.map.iter().any(|e| e.button == Menu && e.kind == Kind::Release && e.job == Job::Enter));
        assert!(l.map.iter().any(|e| e.layer == Layer::Second && e.button == B && e.kind == Kind::Hold && e.job == Job::CloseWindow), "heavy: a hold");
        assert!(l.map.iter().any(|e| e.layer == Layer::Shortcut && e.button == Y && e.job == Job::StartWithKeyboard));
        assert!(!l.map.iter().any(|e| e.layer == Layer::Shortcut && e.job == Job::SwitchWindow), "one way per job");
        assert_eq!(l.map.iter().find(|e| e.layer == Layer::Second && e.button == Left).unwrap().side, Some(Side::Back));
        assert_eq!(jobs::check(&l.map), Vec::<String>::new());
    }

    /// No buttons.ini = the old fixed map, press for press: same job, same kind (no tap turned into a let-go, drag
    /// still a mirror). The one intended change: RT + B Close window is now a 0.6 s hold.
    #[test]
    fn the_defaults_feel_the_same() {
        let l = build(&BTreeMap::new());
        for e in DEFAULT.iter().filter(|e| e.mode == Mode::Pointer && BUTTONS.contains(&e.button) && !matches!(e.kind, Kind::Chord(_) | Kind::Flick)) {
            let want = if e.layer == Layer::Second && e.button == B && e.job == Job::CloseWindow { Kind::Hold } else { e.kind };
            assert!(
                l.map.iter().any(|n| n.layer == e.layer && n.button == e.button && n.job == e.job && n.kind == want && n.side == e.side),
                "{:?} {:?} {:?} was {:?}, now {:?}",
                e.layer, e.button, e.job, e.kind,
                l.map.iter().filter(|n| n.layer == e.layer && n.button == e.button).map(|n| (n.job, n.kind)).collect::<Vec<_>>()
            );
        }
    }

    #[test]
    fn saved_lines_come_back_the_same() {
        let mut over = BTreeMap::new();
        over.insert((Layer::Base, X, Slot::Press), Set { act: Act::Keys(vec![0x11, b'C' as u16]), how: How::Tap });
        over.insert((Layer::Base, LB, Slot::Press), Set { act: Act::Text("gg, well played!".into()), how: How::Tap });
        over.insert((Layer::Shortcut, A, Slot::Press), Set { act: Act::Open("C:\\Program Files\\x.exe".into()), how: How::Tap });
        over.insert((Layer::Base, RB, Slot::Hold), Set { act: Act::Mouse(Mouse::Middle), how: How::Held });
        over.insert((Layer::Base, Y, Slot::Press), Set { act: Act::Nothing, how: How::Tap });
        assert_eq!(parse(&text_of(&over)), over);
        assert!(parse("base X press = tap keys\nnonsense\nbase Q press = tap job Copy\nbase X press = tap job Nope\n").is_empty(), "bad lines are left out");
    }

    #[test]
    fn guard_rails() {
        let with = |changes: &[(At, Set)]| {
            let mut over = BTreeMap::new();
            for (at, s) in changes {
                over.insert(*at, s.clone());
            }
            problem(&build(&over))
        };
        let nothing = Set { act: Act::Nothing, how: How::Tap };
        let job = |j| Set { act: Act::Job(j), how: How::Tap };
        assert_eq!(with(&[((Layer::Base, A, Slot::Press), nothing.clone())]), Some(Refusal::Protected(Job::Click)));
        assert_eq!(with(&[((Layer::Base, A, Slot::Press), nothing.clone()), ((Layer::Base, X, Slot::Press), job(Job::Click))]), None, "moved, not removed");
        assert!(matches!(with(&[((Layer::Base, X, Slot::Press), job(Job::SecondJobs))]), Some(Refusal::Taken(Job::SecondJobs, _))));
        assert_eq!(with(&[((Layer::Base, X, Slot::Press), job(Job::SecondJobs)), ((Layer::Base, RT, Slot::Press), job(Job::Copy))]), None, "a swap");
        // A hold on a button makes its press wait for the let-go.
        let l = build(&[((Layer::Base, Y, Slot::Hold), job(Job::Copy))].into_iter().collect());
        assert!(l.map.iter().any(|e| e.button == Y && e.kind == Kind::Release && e.job == Job::OpenKeyboard));
        assert_eq!(problem(&l), None);
    }

    #[test]
    fn game_shortcuts() {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
        let at = (Layer::Game, X, Slot::Press);
        let one = |s: Set| problem(&build(&[(at, s)].into_iter().collect()));
        let lossless = Set { act: Act::Keys(vec![VK_CONTROL, VK_MENU, b'S' as u16]), how: How::Tap };
        assert_eq!(one(lossless.clone()), None);
        assert_eq!(one(Set { act: Act::Job(Job::VolumeUp), how: How::Tap }), None);
        assert!(one(Set { act: Act::Job(Job::Click), how: How::Tap }).is_some(), "the pointer never reaches a game");
        assert!(one(Set { act: Act::Job(Job::OpenSettings), how: How::Tap }).is_some(), "protected jobs can't hide here");
        assert!(one(Set { act: Act::Keys(vec![VK_MENU, VK_F4]), how: How::Tap }).is_some(), "nothing that closes the game");
        assert!(one(Set { act: Act::Mouse(Mouse::Middle), how: How::Tap }).is_some());
        assert!(one(Set { act: Act::Keys(vec![b'S' as u16]), how: How::Held }).is_some(), "one tap, nothing held");
        let l = build(&[(at, lossless.clone())].into_iter().collect());
        assert!(!l.map.iter().any(|e| e.layer == Layer::Game), "not in the map: only the switcher reads it");
        let over: BTreeMap<At, Set> = [(at, lossless)].into_iter().collect();
        assert_eq!(parse(&text_of(&over)), over, "saved and read back");
    }

    #[test]
    fn heavy_ones() {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
        assert!(heavy(&Act::Keys(vec![VK_F4, VK_MENU])));
        assert!(heavy(&Act::Job(Job::CloseWindow)));
        assert!(!heavy(&Act::Keys(vec![VK_CONTROL, b'C' as u16])));
        assert_eq!(windows_shortcut(&[b'S' as u16, VK_SHIFT, VK_LWIN]), Some(("opens the snipping bar", false)));
    }
}
