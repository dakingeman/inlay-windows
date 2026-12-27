//! A small private log of timings, to catch the lit key falling behind in real use: slow loop passes (and which part
//! was slow), the key's window not where it was put, the screen dropping frames while the pointer moves, and the
//! pointer-size measurement. Only times and positions: never a key, a letter or a window title. Stays on this PC
//! (%LOCALAPPDATA%\Inlay\inlay.log), at most ~256 KB (the older half is kept as inlay.old.log).
use std::io::Write;
use std::sync::Mutex;
use std::time::Instant;

static FILE: Mutex<Option<std::fs::File>> = Mutex::new(None);
static START: Mutex<Option<Instant>> = Mutex::new(None);
const MAX: u64 = 128 * 1024;

pub fn note(s: &str) {
    let Ok(dir) = std::env::var("LOCALAPPDATA").map(|d| std::path::PathBuf::from(d).join("Inlay")) else { return };
    let Ok(mut f) = FILE.try_lock().or_else(|e| match e {
        std::sync::TryLockError::Poisoned(p) => Ok(p.into_inner()),
        // Busy: a moment's wait, never for ever (a crash can be noted while the log itself is in use).
        std::sync::TryLockError::WouldBlock => {
            std::thread::sleep(std::time::Duration::from_millis(2));
            FILE.try_lock().map_err(|_| ())
        }
    }) else { return };
    let since = START.lock().unwrap().get_or_insert_with(Instant::now).elapsed().as_secs_f64();
    if f.as_ref().is_none_or(|f| f.metadata().is_ok_and(|m| m.len() > MAX)) {
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("inlay.log");
        if f.is_some() || std::fs::metadata(&path).is_ok_and(|m| m.len() > MAX) {
            let _ = std::fs::rename(&path, dir.join("inlay.old.log"));
        }
        *f = std::fs::OpenOptions::new().create(true).append(true).open(&path).ok();
    }
    if let Some(f) = f.as_mut() {
        let _ = writeln!(f, "{since:10.3}s  {s}");
    }
}

/// How long Inlay has been running (since its first note).
pub fn running() -> std::time::Duration {
    START.lock().unwrap().get_or_insert_with(Instant::now).elapsed()
}

/// Frames the screen's compositor missed or dropped so far (it draws every window; the arrow has its own path).
pub fn dwm_frames() -> u64 {
    use windows_sys::Win32::Graphics::Dwm::*;
    unsafe {
        let mut t: DWM_TIMING_INFO = std::mem::zeroed();
        t.cbSize = size_of::<DWM_TIMING_INFO>() as u32;
        if DwmGetCompositionTimingInfo(std::ptr::null_mut(), &mut t) != 0 {
            return 0;
        }
        t.cFramesMissed + t.cFramesDropped
    }
}

/// Times the parts of one loop pass; notes the pass if it took longer than 20 ms.
pub struct Laps {
    start: Instant,
    last: Instant,
    parts: Vec<(&'static str, f64)>,
}

impl Laps {
    pub fn new() -> Laps {
        let now = Instant::now();
        Laps { start: now, last: now, parts: Vec::new() }
    }

    pub fn mark(&mut self, part: &'static str) {
        let now = Instant::now();
        self.parts.push((part, (now - self.last).as_secs_f64() * 1000.0));
        self.last = now;
    }

    pub fn done(self) {
        let total = self.start.elapsed().as_secs_f64() * 1000.0;
        if total > 20.0 {
            let parts: Vec<String> = self.parts.iter().filter(|p| p.1 >= 1.0).map(|(n, ms)| format!("{n} {ms:.0}")).collect();
            note(&format!("slow pass {total:.0} ms: {}", parts.join(", ")));
        }
    }
}
