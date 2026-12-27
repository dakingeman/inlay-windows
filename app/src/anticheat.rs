//! W26: shortcuts over games pause while a strict anti-cheat program runs. Looked for by process name every few
//! seconds on its own thread (a list of the common ones, named as their makers do). Read only: nothing is touched.
use std::sync::Mutex;
use std::time::Duration;

/// (process name, lower case, without ".exe" where it varies) → the name people know.
const KNOWN: &[(&str, &str)] = &[
    ("easyanticheat", "Easy Anti-Cheat"),
    ("beservice", "BattlEye"),
    // Vanguard's own service runs all the time once installed (5 Dec 2026: Emre's PC, no Riot game open), so it
    // counts only through a Riot game running.
    ("valorant-win64-shipping", "Riot Vanguard"),
    ("league of legends", "Riot Vanguard"),
    ("faceit", "FACEIT"),
    ("faceitservice", "FACEIT"),
    ("eaanticheat", "EA anticheat"),
    ("pnkbstra", "PunkBuster"),
    ("gameguard", "nProtect GameGuard"),
    ("gamemon", "nProtect GameGuard"),
    ("xigncode", "XIGNCODE3"),
    ("ace-guard client", "Anti-Cheat Expert"),
    ("sguard64", "Anti-Cheat Expert"),
];

static FOUND: Mutex<Option<&'static str>> = Mutex::new(None);

/// The anti-cheat program running now, by name, if any.
pub fn running() -> Option<&'static str> {
    *FOUND.lock().unwrap()
}

/// What a process name (e.g. "EasyAntiCheat_EOS.exe") is, if it's one of them.
fn known(exe: &str) -> Option<&'static str> {
    let n = exe.to_lowercase();
    let n = n.trim_end_matches(".exe");
    KNOWN.iter().find(|(k, _)| n == *k || (k.len() > 3 && n.starts_with(k))).map(|(_, v)| *v)
}

fn look() -> Option<&'static str> {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::*;
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return None;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut found = None;
        let mut ok = Process32FirstW(snap, &mut e) != 0;
        while ok && found.is_none() {
            let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
            found = known(&String::from_utf16_lossy(&e.szExeFile[..len]));
            ok = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
        found
    }
}

/// Starts looking: every 3 s with a game in front, at once when one comes to the front, else every 15 s.
pub fn run() {
    std::thread::spawn(|| loop {
        let f = look();
        let mut was = FOUND.lock().unwrap();
        if *was != f {
            crate::log::note(&format!("anti-cheat: {}", f.unwrap_or("none")));
        }
        *was = f;
        drop(was);
        let game = crate::quiet();
        for _ in 0..if game { 6 } else { 30 } {
            std::thread::sleep(Duration::from_millis(500));
            if !game && crate::quiet() {
                break;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn names() {
        assert_eq!(super::known("EasyAntiCheat_EOS.exe"), Some("Easy Anti-Cheat"));
        assert_eq!(super::known("BEService_x64.exe"), Some("BattlEye"));
        assert_eq!(super::known("VALORANT-Win64-Shipping.exe"), Some("Riot Vanguard"));
        assert_eq!(super::known("vgc.exe"), None, "Vanguard's always-on service alone isn't a game");
        assert_eq!(super::known("notepad.exe"), None);
    }
}
