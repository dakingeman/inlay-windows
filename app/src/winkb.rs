//! Windows' own controller keyboard (the touch keyboard's gamepad layout) pops up over Start and text boxes when the
//! real controller is used, on top of Inlay's. Windows has no setting for it and hooks are out, so while Inlay's
//! keyboard is open Inlay asks Windows, through the documented InputPane, to hide it again. Windows' own panels that
//! share the same host (clipboard history, emoji, voice typing) are left alone when Inlay just asked for one.
//! Every showing is noted in the private log (times only), so a real controller round tells us what happened.
use std::sync::Mutex;
use std::time::{Duration, Instant};
use windows::UI::ViewManagement::InputPane;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::WinRT::IInputPaneInterop;
use windows_sys::Win32::Foundation::{CloseHandle, HWND as HWND_, POINT};
use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY};
use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId, WindowFromPoint};

static ASKED: Mutex<Option<Instant>> = Mutex::new(None);
static PRESSED: Mutex<Option<Instant>> = Mutex::new(None);

/// A controller press while Inlay's keyboard is open (Windows may answer it with its own keyboard).
pub fn pad_pressed() {
    *PRESSED.lock().unwrap() = Some(Instant::now());
}

/// Inlay just sent Win+V (or another Win combo): the panel that follows was wanted.
pub fn panel_asked() {
    *ASKED.lock().unwrap() = Some(Instant::now());
}

/// Windows' keyboard is on screen: where it sits (bottom centre of the screen in front), Windows' input host answers
/// "what is here?". Its windows don't show in the usual window lists and stay "cloaked", so asking the screen is the
/// one test that holds (measured 4 Dec 2026 with clipboard history, which the same host draws).
fn host_showing() -> bool {
    unsafe {
        let mon = MonitorFromWindow(GetForegroundWindow(), MONITOR_DEFAULTTOPRIMARY);
        let mut mi: MONITORINFO = std::mem::zeroed();
        mi.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(mon, &mut mi) == 0 {
            return false;
        }
        let r = mi.rcMonitor;
        let (w, h) = ((r.right - r.left) as f32, (r.bottom - r.top) as f32);
        [0.38, 0.5, 0.62].iter().any(|fx| {
            let at = POINT { x: r.left + (w * fx) as i32, y: r.top + (h * 0.84) as i32 };
            host_owns(WindowFromPoint(at))
        })
    }
}

fn host_owns(hwnd: HWND_) -> bool {
    use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
    static HOST: AtomicU32 = AtomicU32::new(0); // TextInputHost's process id, once found
    if hwnd.is_null() {
        return false;
    }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    if pid == 0 {
        return false;
    }
    if HOST.load(Relaxed) == pid {
        return true;
    }
    let name = unsafe {
        let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if p.is_null() {
            return false;
        }
        let mut buf = [0u16; 260];
        let mut n = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(p, 0, buf.as_mut_ptr(), &mut n) != 0;
        CloseHandle(p);
        if !ok {
            return false;
        }
        String::from_utf16_lossy(&buf[..n as usize])
    };
    let host = name.to_ascii_lowercase().ends_with("\\textinputhost.exe");
    if host {
        HOST.store(pid, Relaxed);
    }
    host
}

fn pane() -> Option<InputPane> {
    let hwnd = crate::keyboard::window_handle()?;
    let got = windows::core::factory::<InputPane, IInputPaneInterop>().and_then(|i| unsafe { i.GetForWindow::<InputPane>(HWND(hwnd as _)) });
    if let Err(e) = &got {
        crate::log::note(&format!("  Windows input pane not available: {e}"));
    }
    got.ok()
}

pub fn run() {
    std::thread::spawn(|| {
        unsafe { _ = windows::Win32::System::Com::CoInitializeEx(None, windows::Win32::System::Com::COINIT_APARTMENTTHREADED) };
        let mut pane_: Option<InputPane> = None;
        let mut was = false;
        let mut wanted = false; // this showing came from Inlay's Win+V: never hidden
        let mut tried = false; // one hide per showing, also when Inlay's keyboard opens after it
        let mut since: Option<(Instant, bool)> = None; // when this showing was first seen, Inlay's keyboard open then
        loop {
            let open = crate::keyboard::is_open();
            // Just after a controller press on Inlay's keyboard, Windows (reading the same press) tends to bring its
            // own keyboard up: look every 8 ms then, and tell it to stay away before it is seen. Else every 100 ms.
            let busy = open && PRESSED.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_millis(400));
            std::thread::sleep(Duration::from_millis(if busy { 8 } else { 100 }));
            // Inlay's keyboard closed and nothing being followed: nothing to look for.
            if !open && !was {
                continue;
            }
            if pane_.is_none() && open {
                pane_ = pane();
            }
            let wanted_now = ASKED.lock().unwrap().is_some_and(|t| t.elapsed() < Duration::from_millis(1500));
            // ponytail: hiding before it is seen (TryHide every 8 ms after a press) made it worse (Emre, 4 Dec: it
            // took the controller over), so one hide per showing, as soon as it is seen.
            let showing = host_showing();
            if showing && !was {
                wanted = wanted_now;
                since = Some((Instant::now(), open));
            }
            if !showing {
                if let (true, Some((t, kb))) = (was, since) {
                    crate::log::note(&format!("Windows keyboard/panel on screen {} ms (Inlay keyboard {}, asked for {wanted})", t.elapsed().as_millis(), if kb { "open" } else { "closed" }));
                }
                since = None;
                wanted = false;
                tried = false;
            } else if open && !wanted && !tried {
                tried = true;
                if let Some(p) = &pane_ {
                    _ = p.TryHide();
                }
            }
            was = showing;
        }
    });
}
