//! A click-through, always-on-top window that never takes the focus, drawn from a `Canvas` (probe 9.1: 2.6 MB,
//! same frame as the pointer). Used for the chip now, the lit key and grab outline later.
use crate::canvas::Canvas;
use windows_sys::Win32::Foundation::*;
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

pub struct Overlay {
    hwnd: HWND,
    shown: bool,
    /// The last picture, kept so a fade or a move needs no new bitmap.
    dc: HDC,
    dib: HBITMAP,
    size: SIZE,
}

unsafe extern "system" fn proc_(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    DefWindowProcW(h, m, w, l)
}

impl Overlay {
    pub fn new() -> Overlay {
        unsafe {
            let inst = GetModuleHandleW(std::ptr::null());
            let class: Vec<u16> = "InlayOverlay\0".encode_utf16().collect();
            let wc = WNDCLASSW { lpfnWndProc: Some(proc_), hInstance: inst, lpszClassName: class.as_ptr(), ..std::mem::zeroed() };
            RegisterClassW(&wc); // fails harmlessly when already registered
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
                class.as_ptr(),
                std::ptr::null(),
                WS_POPUP,
                0, 0, 1, 1,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                inst,
                std::ptr::null(),
            );
            Overlay { hwnd, shown: false, dc: CreateCompatibleDC(std::ptr::null_mut()), dib: std::ptr::null_mut(), size: SIZE { cx: 0, cy: 0 } }
        }
    }

    /// Puts the canvas on screen with its top-left at (x, y), at `alpha` (0..1).
    pub fn draw(&mut self, c: &Canvas, x: i32, y: i32, alpha: f32) {
        unsafe {
            let px = c.bgra();
            let mut bi: BITMAPINFO = std::mem::zeroed();
            bi.bmiHeader = BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: c.w, biHeight: -c.h, biPlanes: 1, biBitCount: 32, ..std::mem::zeroed() };
            let mut bits = std::ptr::null_mut();
            let dib = CreateDIBSection(self.dc, &bi, DIB_RGB_COLORS, &mut bits, std::ptr::null_mut(), 0);
            std::ptr::copy_nonoverlapping(px.as_ptr(), bits as *mut u32, px.len());
            SelectObject(self.dc, dib);
            if !self.dib.is_null() {
                DeleteObject(self.dib);
            }
            (self.dib, self.size) = (dib, SIZE { cx: c.w, cy: c.h });
        }
        self.show(x, y, alpha);
    }

    /// The last picture again, at (x, y) and `alpha`: a fade costs no drawing.
    pub fn show(&mut self, x: i32, y: i32, alpha: f32) {
        unsafe {
            let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: (alpha.clamp(0.0, 1.0) * 255.0) as u8, AlphaFormat: AC_SRC_ALPHA as u8 };
            let (dst, src) = (POINT { x, y }, POINT { x: 0, y: 0 });
            UpdateLayeredWindow(self.hwnd, std::ptr::null_mut(), &dst, &self.size, self.dc, &src, 0, &blend, ULW_ALPHA);
            if !self.shown {
                ShowWindow(self.hwnd, SW_SHOWNOACTIVATE);
                SetWindowPos(self.hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE);
                self.shown = true;
            }
        }
    }

    /// Moves without redrawing (the pointer moved, nothing else changed): the same call that draws it, so the
    /// move and the picture go to the screen together. True if Windows took it.
    pub fn move_to(&mut self, x: i32, y: i32) -> bool {
        let dst = POINT { x, y };
        unsafe { UpdateLayeredWindow(self.hwnd, std::ptr::null_mut(), &dst, std::ptr::null(), std::ptr::null_mut(), std::ptr::null(), 0, std::ptr::null(), 0) != 0 }
    }

    /// Where Windows has the window now (for the lag log).
    pub fn at(&self) -> POINT {
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        unsafe { GetWindowRect(self.hwnd, &mut r) };
        POINT { x: r.left, y: r.top }
    }

    /// Answers Windows' messages for windows made on this thread; without it Windows decides after a few
    /// seconds that they hang and freezes them on screen.
    pub fn pump() {
        unsafe {
            let mut m: MSG = std::mem::zeroed();
            while PeekMessageW(&mut m, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                DispatchMessageW(&m);
            }
        }
    }

    pub fn hide(&mut self) {
        if self.shown {
            unsafe { ShowWindow(self.hwnd, SW_HIDE) };
            self.shown = false;
        }
    }
}
