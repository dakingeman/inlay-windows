//! Other programs that also act on the controller (setup step 2, design hand-over §6): they would press twice.
//! Read only: process names, two registry values and Steam's own saved setting; nothing is changed. How to switch each off is shown by the
//! page, written from Emre's real screenshots only. Not found here (no setting to read): Game Bar's gamepad cursor and
//! a Flydigi pad taken over by another program; both show as "the stick moves nothing", which setup tests live.
use windows_sys::Win32::System::Diagnostics::ToolHelp::*;
use windows_sys::Win32::System::Registry::*;

/// Programs that turn controller presses into mouse or keyboard presses (lower-case exe names).
const PROGRAMS: [(&str, &str, &str); 6] = [
    ("steam.exe", "steam", "Steam"),
    // Not joyxsvc.exe: that helper service always runs, also while JoyXoff itself is closed (Emre, 27 Dec 2026).
    ("joyxoff.exe", "joyxoff", "JoyXoff"),
    ("ds4windows.exe", "ds4windows", "DS4Windows"),
    ("rewasd.exe", "rewasd", "reWASD"),
    ("antimicrox.exe", "antimicrox", "AntiMicroX"),
    ("joytokey.exe", "joytokey", "JoyToKey"),
];

/// Which known program an exe name is (id, name shown).
fn known(exe: &str) -> Option<(&'static str, &'static str)> {
    let exe = exe.to_ascii_lowercase();
    PROGRAMS.iter().find(|p| p.0 == exe).map(|p| (p.1, p.2))
}

fn running() -> Vec<(&'static str, &'static str)> {
    let mut out: Vec<(&str, &str)> = Vec::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap.is_null() || snap == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE {
            return out;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut ok = Process32FirstW(snap, &mut e);
        while ok != 0 {
            let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
            if let Some(k) = known(&String::from_utf16_lossy(&e.szExeFile[..len])) {
                if !out.contains(&k) {
                    out.push(k);
                }
            }
            ok = Process32NextW(snap, &mut e);
        }
        windows_sys::Win32::Foundation::CloseHandle(snap);
    }
    out
}

fn dword(root: HKEY, key: &str, name: &str) -> Option<u32> {
    let key: Vec<u16> = key.encode_utf16().chain([0]).collect();
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let (mut v, mut n) = (0u32, 4u32);
    let r = unsafe { RegGetValueW(root, key.as_ptr(), name.as_ptr(), RRF_RT_REG_DWORD, std::ptr::null_mut(), (&mut v as *mut u32).cast(), &mut n) };
    (r == 0).then_some(v)
}

/// Steam's own saved controller settings (localconfig.vdf of the account used last; Steam saves a change at once).
/// Read only. Each value is None when Steam hasn't saved it (then its own default applies, which Inlay can't see).
struct Steam {
    /// Steam's Desktop Layout really presses something outside games. Most controllers have an empty one (Emre, 27 Dec
    /// 2026: the row said "in use" while his was empty all along), so the switches alone don't say.
    desktop: Option<bool>,
    /// "Guide button focuses Steam": on = the Xbox button also brings up Steam.
    guide: Option<bool>,
}

fn steam() -> Option<Steam> {
    let path = std::path::PathBuf::from(string(HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath")?);
    let newest = std::fs::read_dir(path.join("userdata"))
        .ok()?
        .flatten()
        .map(|d| d.path().join("config").join("localconfig.vdf"))
        .filter_map(|p| Some((std::fs::metadata(&p).ok()?.modified().ok()?, p)))
        .max()?
        .1;
    let vdf = std::fs::read_to_string(newest).ok()?;
    let desktop = if vdf_flag(&vdf, "SteamController_XBoxSupport") == Some(false) { Some(false) } else { desktop_layout(&path.join("logs").join("controller_ui.txt")) };
    Some(Steam { desktop, guide: vdf_flag(&vdf, "Controller_CheckGuideButton") })
}

/// Whether the desktop layout Steam loaded last presses anything, from Steam's own log (read only, shared, never locked).
/// Read again only when Steam wrote to it. None = can't tell: no log, no such line, or another format some day.
fn desktop_layout(log: &std::path::Path) -> Option<bool> {
    use std::io::{Read, Seek, SeekFrom};
    type Seen = (std::path::PathBuf, std::time::SystemTime, u64, Option<bool>);
    static LAST: std::sync::Mutex<Option<Seen>> = std::sync::Mutex::new(None);
    const TAIL: u64 = 1 << 20; // Steam starts a new file at a quarter of this
    let mut f = std::fs::File::open(log).ok()?;
    let meta = f.metadata().ok()?;
    let (when, len) = (meta.modified().ok()?, meta.len());
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((p, w, l, answer)) = last.as_ref() {
        if p == log && *w == when && *l == len {
            return *answer;
        }
    }
    f.seek(SeekFrom::Start(len.saturating_sub(TAIL))).ok()?;
    let mut text = Vec::new();
    f.take(TAIL).read_to_end(&mut text).ok()?;
    let answer = layout_in(&String::from_utf8_lossy(&text));
    *last = Some((log.to_path_buf(), when, len, answer));
    answer
}

/// 413080 is Steam's number for the desktop. "…for App ID 413080, Controller 0: controller_base/empty.vdf" presses nothing.
fn layout_in(log: &str) -> Option<bool> {
    let line = log.lines().rev().find(|l| l.contains("Loaded Config") && l.contains("App ID 413080,"))?;
    let file = line.split_once("App ID 413080,")?.1.split_once(": ")?.1.trim().to_ascii_lowercase();
    (file.ends_with(".vdf") || file.ends_with(".bin")).then(|| !file.ends_with("empty.vdf"))
}

fn vdf_flag(vdf: &str, key: &str) -> Option<bool> {
    let line = vdf.lines().find(|l| l.trim_start().starts_with(&format!("\"{key}\"")))?;
    Some(line.trim_end().trim_end_matches('"').ends_with('1'))
}

fn string(root: HKEY, key: &str, name: &str) -> Option<String> {
    let key: Vec<u16> = key.encode_utf16().chain([0]).collect();
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let mut buf = [0u16; 520];
    let mut n = (buf.len() * 2) as u32;
    let r = unsafe { RegGetValueW(root, key.as_ptr(), name.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut n) };
    (r == 0).then(|| String::from_utf16_lossy(&buf[..(n as usize / 2).saturating_sub(1)]))
}

// ---- Game Bar's two controller switches: per user (HKCU), so Inlay may flip them with no administrator prompt ----
// Emre, 5 Dec 2026: yes, with an undo. The value before is kept in %APPDATA%\Inlay\undo.ini ("none" = there was none),
// and Undo puts exactly that back. These are the same values Windows' Settings › Gaming › Game Bar switches.

const GAMEBAR: &str = r"Software\Microsoft\GameBar";
/// (row id, value name, Windows' default when the value is missing)
const SWITCHES: [(&str, &str, bool); 2] = [("gamebar-guide", "UseNexusForGameBarEnabled", true), ("gamebar-chord", "GamepadNexusChordEnabled", false)];

fn switch_of(id: &str) -> Option<(&'static str, bool)> {
    SWITCHES.iter().find(|s| s.0 == id).map(|s| (s.1, s.2))
}

fn undo_file() -> Option<std::path::PathBuf> {
    Some(std::path::PathBuf::from(std::env::var("APPDATA").ok()?).join("Inlay").join("undo.ini"))
}
fn undo_read() -> Vec<(String, String)> {
    let text = undo_file().and_then(|f| std::fs::read_to_string(f).ok()).unwrap_or_default();
    text.lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k.trim().to_string(), v.trim().to_string())).collect()
}
fn undo_write(list: &[(String, String)]) {
    let Some(f) = undo_file() else { return };
    let _ = std::fs::create_dir_all(f.parent().unwrap());
    let _ = std::fs::write(f, list.iter().map(|(k, v)| format!("{k} = {v}\n")).collect::<String>());
}

fn set_dword(name: &str, v: Option<u32>) -> bool {
    let key: Vec<u16> = GAMEBAR.encode_utf16().chain([0]).collect();
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let r = unsafe {
        match v {
            Some(v) => RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr(), REG_DWORD, (&v as *const u32).cast(), 4),
            None => RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), name.as_ptr()),
        }
    };
    r == 0
}

/// A row's button: Steam's settings opened (Inlay can't change Steam), or a Game Bar switch turned off (kept for Undo).
#[tauri::command]
pub fn settings_fix(id: String) -> bool {
    if id.starts_with("steam") {
        crate::buttons::open("steam://settings/controller");
        return true;
    }
    let Some((name, _)) = switch_of(&id) else { return false };
    let mut undo = undo_read();
    if !undo.iter().any(|(k, _)| *k == id) {
        undo.push((id.clone(), dword(HKEY_CURRENT_USER, GAMEBAR, name).map_or("none".into(), |v| v.to_string())));
        undo_write(&undo);
    }
    crate::log::note(&format!("other programs: {id} switched off"));
    set_dword(name, Some(0))
}

/// Puts back what was there before Inlay switched it off.
#[tauri::command]
pub fn settings_unfix(id: String) -> bool {
    let Some((name, _)) = switch_of(&id) else { return false };
    let mut undo = undo_read();
    let Some(i) = undo.iter().position(|(k, _)| *k == id) else { return false };
    let ok = set_dword(name, undo[i].1.parse().ok());
    if ok {
        undo.remove(i);
        undo_write(&undo);
        crate::log::note(&format!("other programs: {id} put back"));
    }
    ok
}

/// Every switch Inlay turned off, as it was before.
pub fn put_all_back() {
    for (id, _) in undo_read() {
        settings_unfix(id);
    }
}

/// Everything that can clash now, one row each. `on`: true = clashes, false = fine, null = can't tell.
/// `fix`: "open" (Inlay opens the place), "switch" (Inlay can switch it off), "" (explained only). `undo`: Inlay switched it.
#[tauri::command]
pub fn settings_conflicts() -> serde_json::Value {
    let mut list = Vec::new();
    let item = |id: &str, name: &str, on: Option<bool>, fix: &str| serde_json::json!({ "id": id, "name": name, "on": on, "fix": fix, "undo": false });
    if crate::leave::ludock_running() {
        list.push(serde_json::json!({ "id": "ludock", "name": "Ludock", "on": false, "fix": "", "undo": false, "partner": true, "door": crate::door::status() }));
    }
    for (id, name) in running() {
        if id == "steam" {
            // Steam counts only through its own settings: they say whether it acts outside games.
            let s = steam();
            let g = s.as_ref().and_then(|s| s.guide);
            list.push(item("steam-desktop", "Steam also moves the mouse", s.as_ref().and_then(|s| s.desktop), "open"));
            list.push(item("steam-guide", "Steam on the Xbox button", if s.is_some() { Some(g != Some(false)) } else { None }, "open"));
        } else {
            list.push(item(id, name, Some(true), ""));
        }
    }
    let undo = undo_read();
    for (id, name, default) in SWITCHES {
        let on = dword(HKEY_CURRENT_USER, GAMEBAR, name).map_or(default, |v| v != 0);
        let title = if id == "gamebar-guide" { "Game Bar on the Xbox button" } else { "Game Bar on View + Menu" };
        let mut v = item(id, title, Some(on), "switch");
        v["undo"] = undo.iter().any(|(k, _)| k == id).into();
        list.push(v);
    }
    // Windows' own controller navigation (Start, Settings, its gamepad keyboard). Needs an administrator to change: explained only.
    let nav = dword(HKEY_LOCAL_MACHINE, "SOFTWARE\\Microsoft\\Input\\Settings\\ControllerProcessor\\ControllerToVKMapping", "Enabled") != Some(0);
    list.push(item("windows-nav", "Windows' own controller controls", Some(nav), ""));
    serde_json::Value::Array(list)
}

#[cfg(test)]
mod tests {
    /// `cargo test -- --ignored --nocapture`: what this PC has now.
    #[test]
    #[ignore]
    fn show_this_pc() {
        println!("{}", super::settings_conflicts());
    }

    /// `cargo test -- --ignored game_bar_round_trip`: switches Game Bar's Xbox-button setting off and puts it back
    /// (changes this PC's setting for a moment; run it only with the value set to 1).
    #[test]
    #[ignore]
    fn game_bar_round_trip() {
        use windows_sys::Win32::System::Registry::HKEY_CURRENT_USER;
        let before = super::dword(HKEY_CURRENT_USER, super::GAMEBAR, "UseNexusForGameBarEnabled");
        assert!(super::settings_fix("gamebar-guide".into()));
        assert_eq!(super::dword(HKEY_CURRENT_USER, super::GAMEBAR, "UseNexusForGameBarEnabled"), Some(0));
        assert!(super::settings_unfix("gamebar-guide".into()));
        assert_eq!(super::dword(HKEY_CURRENT_USER, super::GAMEBAR, "UseNexusForGameBarEnabled"), before, "put back exactly");
    }

    #[test]
    fn steam_settings() {
        let vdf = "\t\"SteamController_XBoxSupport\"\t\t\"1\"\n\t\"Controller_CheckGuideButton\"\t\t\"0\"";
        assert_eq!(super::vdf_flag(vdf, "SteamController_XBoxSupport"), Some(true));
        assert_eq!(super::vdf_flag(vdf, "Controller_CheckGuideButton"), Some(false));
        assert_eq!(super::vdf_flag(vdf, "Nope"), None);
    }

    #[test]
    fn steam_desktop_layout() {
        let line = |app: &str, file: &str| format!("[2026-12-27 15:30:19] Loaded Config for Local Selection Path for App ID {app}, Controller 0: {file}\r\n");
        let (empty, real) = (line("413080", "controller_base/empty.vdf"), line("413080", "C:\\Steam\\workshop\\922639654\\1_legacy.bin"));
        let game = line("2868840", "C:\\Steam\\1_legacy.bin");
        assert_eq!(super::layout_in(&format!("{real}{empty}{game}")), Some(false), "the last one counts, a game's doesn't");
        assert_eq!(super::layout_in(&format!("{empty}{real}")), Some(true));
        assert_eq!(super::layout_in(&line("413080", "controller_base/desktop_xboxone.vdf")), Some(true));
        for odd in ["", "rubbish", &game, "Loaded Config App ID 413080, nothing", &line("413080", "?")] {
            assert_eq!(super::layout_in(odd), None, "{odd}");
        }
        // The file itself: missing, a folder, not text, very large, changed since.
        let dir = std::env::temp_dir().join(format!("inlay-steam-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("controller_ui.txt");
        assert_eq!(super::desktop_layout(&f), None);
        assert_eq!(super::desktop_layout(&dir), None);
        std::fs::write(&f, [0xff, 0xfe, 0, 0x80]).unwrap();
        assert_eq!(super::desktop_layout(&f), None);
        std::fs::write(&f, format!("{real}{}{empty}", "x".repeat(5 << 20) + "\n")).unwrap();
        assert_eq!(super::desktop_layout(&f), Some(false));
        assert_eq!(super::desktop_layout(&f), Some(false), "remembered");
        std::fs::write(&f, format!("{empty}{real}")).unwrap();
        assert_eq!(super::desktop_layout(&f), Some(true));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn known_programs_by_exe_name() {
        assert_eq!(super::known("Steam.exe"), Some(("steam", "Steam")));
        assert_eq!(super::known("Joyxoff.exe"), Some(("joyxoff", "JoyXoff")));
        assert_eq!(super::known("JoyxSvc.exe"), None, "its helper service runs all the time");
        assert_eq!(super::known("notepad.exe"), None);
    }
}
