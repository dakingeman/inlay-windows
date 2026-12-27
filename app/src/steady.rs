//! Light, smooth and always there (Emre, 26 Dec 2026: "super smooth and stable and lightweight"). Three things: how often
//! the input loop looks (fast only while something is happening), its place in the queue when the PC is busy, and a fresh
//! start should Inlay ever crash.
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::time::Duration;

/// Something is happening: the pointer, a button, a drawing on the move.
pub const FAST: Duration = Duration::from_millis(4);
/// Nothing for `QUIET`: a first press still waits less than a screen refresh.
const REST: Duration = Duration::from_millis(8);
/// Off, or a game in front: only the switch-on hold or the leave gesture can come (both last far longer).
const ASIDE: Duration = Duration::from_millis(16);
/// No controller at all: one joining is looked for once a second anyway (pad.rs).
const NOBODY: Duration = Duration::from_millis(50);
pub const QUIET: Duration = Duration::from_secs(2);

/// How long the loop may sleep now.
pub fn pace(connected: bool, aside: bool, busy: bool) -> Duration {
    if busy {
        FAST
    } else if !connected {
        NOBODY
    } else if aside {
        ASIDE
    } else {
        REST
    }
}

/// This thread goes first when the PC is busy (a game loading, a stream being encoded): it needs microseconds each time,
/// but late ones are felt as stutter.
pub fn first_in_line() {
    use windows_sys::Win32::System::Threading::*;
    unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST) };
}

const AGAIN: &str = "--after-crash";
const OFF: &str = "--off";
static LEAVING: AtomicBool = AtomicBool::new(false);

fn arg(a: &str) -> bool {
    std::env::args().any(|x| x == a)
}
pub fn after_crash() -> bool {
    arg(AGAIN)
}
/// Started again after a crash while it was switched off: stays off.
pub fn stay_off() -> bool {
    arg(OFF)
}

/// Something broke that Inlay can't mend: nothing stays pressed, the user's own arrow back, and Inlay starts afresh.
/// Twice within a minute: it stays closed instead of going round in circles.
pub fn start_again(why: &str) -> ! {
    if LEAVING.swap(true, Relaxed) {
        loop {
            std::thread::park(); // another thread is already seeing to it
        }
    }
    let_go();
    let again = !(after_crash() && crate::log::running() < Duration::from_secs(60));
    crate::log::note(&format!("{why}: {}", if again { "starting again" } else { "twice in a minute, staying closed" }));
    if let (true, Ok(exe)) = (again, std::env::current_exe()) {
        let mut c = std::process::Command::new(exe);
        c.arg(AGAIN);
        if !crate::is_on() {
            c.arg(OFF);
        }
        _ = c.spawn();
    }
    std::process::exit(1)
}

/// Before Inlay goes, for whatever reason: no mouse button or Ctrl, Alt, Shift, Windows key stays down, and the user's
/// own arrow is back.
pub fn let_go() {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
    let down = |vk: u16| unsafe { GetAsyncKeyState(vk as i32) } < 0;
    if down(VK_LBUTTON) {
        crate::synth::button(crate::synth::Button::Left, false);
    }
    if down(VK_RBUTTON) {
        crate::synth::button(crate::synth::Button::Right, false);
    }
    for vk in [VK_MENU, VK_CONTROL, VK_SHIFT, VK_LWIN] {
        if down(vk) {
            crate::synth::hold(vk, false);
        }
    }
    crate::cursorkey::restore_now();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn fast_only_while_something_happens() {
        assert_eq!(pace(true, false, true), FAST);
        assert_eq!(pace(false, true, true), FAST, "the switcher over a game, an animation");
        assert_eq!(pace(true, false, false), REST);
        assert_eq!(pace(true, true, false), ASIDE);
        assert_eq!(pace(false, false, false), NOBODY);
    }

    /// How late a 4 ms nap ends while every core is busy, in line as usual and first in line.
    /// `cargo test -- --ignored late_wakes --nocapture` (about 8 s of full load)
    #[test]
    #[ignore = "keeps every core busy for a few seconds"]
    fn late_wakes() {
        for first in [false, true] {
            let stop = std::sync::Arc::new(AtomicBool::new(false));
            let load: Vec<_> = (0..2 * std::thread::available_parallelism().unwrap().get()).map(|_| { let s = stop.clone(); std::thread::spawn(move || while !s.load(Relaxed) { std::hint::spin_loop() }) }).collect();
            let mut v = std::thread::spawn(move || {
                if first {
                    first_in_line();
                }
                let end = Instant::now() + Duration::from_secs(4);
                let mut v = vec![];
                while Instant::now() < end {
                    let t = Instant::now();
                    std::thread::sleep(FAST);
                    v.push(t.elapsed().as_secs_f64() * 1000.0);
                }
                v
            }).join().unwrap();
            stop.store(true, Relaxed);
            load.into_iter().for_each(|l| l.join().unwrap());
            v.sort_by(f64::total_cmp);
            println!("first in line {first}: {} naps, middle {:.1} ms, worst 1 % {:.1} ms, worst {:.1} ms, over 40 ms: {}", v.len(), v[v.len() / 2], v[v.len() * 99 / 100], v[v.len() - 1], v.iter().filter(|m| **m > 40.0).count());
        }
    }
}
