//! Start with Windows: a shortcut to this inlay.exe in the user's Startup folder (no registry, no admin). On = the
//! shortcut is there. `INLAY_STARTUP_DIR` points it at another folder (tests never touch the real one).
use std::path::PathBuf;

fn folder() -> Option<PathBuf> {
    if let Ok(d) = std::env::var("INLAY_STARTUP_DIR") {
        return Some(PathBuf::from(d));
    }
    use windows_sys::Win32::UI::Shell::{FOLDERID_Startup, SHGetKnownFolderPath};
    unsafe {
        let mut p = std::ptr::null_mut();
        if SHGetKnownFolderPath(&FOLDERID_Startup, 0, std::ptr::null_mut(), &mut p) != 0 {
            return None;
        }
        let len = (0..).take_while(|&i| *p.add(i) != 0).count();
        let s = String::from_utf16_lossy(std::slice::from_raw_parts(p, len));
        windows_sys::Win32::System::Com::CoTaskMemFree(p as _);
        Some(PathBuf::from(s))
    }
}

/// What the shortcut passes, so Inlay knows it was started with Windows (and may start switched off).
pub const ARG: &str = "--startup";

pub fn by_windows() -> bool {
    std::env::args().any(|a| a == ARG)
}

fn link() -> Option<PathBuf> {
    Some(folder()?.join("Inlay.lnk"))
}

pub fn on() -> bool {
    link().is_some_and(|l| l.exists())
}

/// Makes or removes the shortcut. Returns whether it is now on.
pub fn set(want: bool) -> bool {
    let Some(l) = link() else { return false };
    if !want {
        let _ = std::fs::remove_file(&l);
        return on();
    }
    let Ok(exe) = std::env::current_exe() else { return false };
    // Shell objects need COM; a short thread of its own keeps it apart from Tauri's and the focus watcher's.
    let _ = std::thread::spawn(move || unsafe {
        use windows::core::{Interface, HSTRING};
        use windows::Win32::System::Com::*;
        use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let made = (|| -> windows::core::Result<()> {
            let s: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            s.SetPath(&HSTRING::from(exe.as_os_str()))?;
            s.SetArguments(&HSTRING::from(ARG))?;
            if let Some(dir) = exe.parent() {
                s.SetWorkingDirectory(&HSTRING::from(dir.as_os_str()))?;
            }
            s.SetDescription(&HSTRING::from("Inlay for Windows"))?;
            s.cast::<IPersistFile>()?.Save(&HSTRING::from(l.as_os_str()), true)
        })();
        if let Err(e) = made {
            crate::log::note(&format!("start with Windows: shortcut not made ({e})"));
        }
        CoUninitialize();
    })
    .join();
    on()
}
