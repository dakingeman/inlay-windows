//! Inlay's icon by the clock: always shows the state (W3-A). Inlay's symbol, middle key lit when on, dimmed when off
//! or paused. Right- or left-click: switch on/off, quit.
use crate::canvas::{self, Canvas};
use crate::chip::State;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::UI::HiDpi::GetSystemMetricsForDpi;
use windows_sys::Win32::UI::Shell::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

pub const WM_TRAY: u32 = WM_APP + 1;
pub const CMD_TOGGLE: u32 = 1;
pub const CMD_QUIT: u32 = 2;
pub const CMD_CARD: u32 = 3;
pub const CMD_SETTINGS: u32 = 4;
pub const CMD_GAME: u32 = 5;

fn icon(state: State) -> HICON {
    unsafe {
        let dpi = windows_sys::Win32::UI::HiDpi::GetDpiForSystem();
        let n = GetSystemMetricsForDpi(SM_CXSMICON, dpi).max(16);
        let mut c = Canvas::new(n, n);
        let (lit, keys, a) = match state {
            State::On => (canvas::accent(), canvas::KEY_WHITE, 1.0),
            State::Off => (canvas::TEXT2, canvas::TEXT2, 0.8),
            State::Paused | State::Aside(_) => (canvas::accent(), canvas::KEY_WHITE, 0.45),
        };
        // the symbol's keys fill about two thirds of its box; draw it larger so they fill the icon
        let size = n as f32 * 1.5;
        c.symbol(-(size - n as f32) / 2.0, -(size - n as f32) / 2.0, size, lit, keys, a);
        let px = c.bgra();
        let mut bi: BITMAPINFO = std::mem::zeroed();
        bi.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: n, biHeight: -n, biPlanes: 1, biBitCount: 32, ..std::mem::zeroed() };
        let mut bits = std::ptr::null_mut();
        let colour = CreateDIBSection(std::ptr::null_mut(), &bi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
        std::ptr::copy_nonoverlapping(px.as_ptr(), bits as *mut u32, px.len());
        let mask_bits = vec![0u8; ((n + 15) / 16 * 2 * n) as usize];
        let mask = CreateBitmap(n, n, 1, 1, mask_bits.as_ptr() as _);
        let ii = ICONINFO { fIcon: 1, xHotspot: 0, yHotspot: 0, hbmMask: mask, hbmColor: colour };
        let h = CreateIconIndirect(&ii);
        DeleteObject(colour);
        DeleteObject(mask);
        h
    }
}

fn data(hwnd: HWND, state: State) -> NOTIFYICONDATAW {
    let mut d: NOTIFYICONDATAW = unsafe { std::mem::zeroed() };
    d.cbSize = size_of::<NOTIFYICONDATAW>() as u32;
    d.hWnd = hwnd;
    d.uID = 1;
    d.uFlags = NIF_ICON | NIF_MESSAGE | NIF_TIP;
    d.uCallbackMessage = WM_TRAY;
    d.hIcon = icon(state);
    let tip: String = match state {
        State::On => "Inlay on".into(),
        State::Off => "Inlay off".into(),
        State::Paused => "Inlay paused · game in front".into(),
        State::Aside(name) => format!("Inlay paused · {name} has the controller"),
    };
    for (i, ch) in tip.encode_utf16().take(d.szTip.len() - 1).enumerate() {
        d.szTip[i] = ch;
    }
    d
}

/// Adds the icon (again after Explorer restarts: `TaskbarCreated`), or changes it.
pub fn set(hwnd: HWND, state: State, add: bool) {
    let d = data(hwnd, state);
    unsafe {
        if add || Shell_NotifyIconW(NIM_MODIFY, &d) == 0 {
            Shell_NotifyIconW(NIM_ADD, &d);
        }
        DestroyIcon(d.hIcon);
    }
}

pub fn remove(hwnd: HWND) {
    let mut d: NOTIFYICONDATAW = unsafe { std::mem::zeroed() };
    d.cbSize = size_of::<NOTIFYICONDATAW>() as u32;
    d.hWnd = hwnd;
    d.uID = 1;
    unsafe { Shell_NotifyIconW(NIM_DELETE, &d) };
}

/// The menu at the pointer; returns the chosen command, if any.
/// `card`: the second-jobs card is switched on (ticked). `app`: the program used last, and whether Inlay is quiet in it.
pub fn menu(hwnd: HWND, on: bool, card: bool, app: Option<(&str, bool)>) -> u32 {
    let w = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    unsafe {
        let m = CreatePopupMenu();
        AppendMenuW(m, MF_STRING, CMD_SETTINGS as usize, w("Settings…").as_ptr());
        AppendMenuW(m, MF_SEPARATOR, 0, std::ptr::null());
        AppendMenuW(m, MF_STRING, CMD_TOGGLE as usize, w(if on { "Switch Inlay off" } else { "Switch Inlay on" }).as_ptr());
        if let Some((name, quiet)) = app {
            let name = name.replace('&', "&&"); // a single & would underline the next letter
            AppendMenuW(m, MF_STRING | if quiet { MF_CHECKED } else { MF_UNCHECKED }, CMD_GAME as usize, w(&format!("Stay quiet in {name}")).as_ptr());
        }
        AppendMenuW(m, MF_STRING | if card { MF_CHECKED } else { MF_UNCHECKED }, CMD_CARD as usize, w("Show the second jobs card").as_ptr());
        AppendMenuW(m, MF_SEPARATOR, 0, std::ptr::null());
        AppendMenuW(m, MF_STRING, CMD_QUIT as usize, w("Quit Inlay").as_ptr());
        let mut p = POINT { x: 0, y: 0 };
        GetCursorPos(&mut p);
        SetForegroundWindow(hwnd); // so the menu closes when you click elsewhere
        let cmd = TrackPopupMenu(m, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN, p.x, p.y, 0, hwnd, std::ptr::null());
        PostMessageW(hwnd, WM_NULL, 0, 0);
        DestroyMenu(m);
        cmd as u32
    }
}
