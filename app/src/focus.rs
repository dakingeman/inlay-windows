//! The keyboard opens by itself (design §4, W13) after a controller click into a text box. Windows' UI Automation
//! "focus moved" notice, not a hook; a typing place = a text cursor at least 1 px wide (probe 9.3: clicks on a page
//! or a link fire the notice too, but have no cursor). Also notes where the text cursor is, to place the keyboard.
//! Never reads any text.
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use windows::core::*;
use windows::Win32::Foundation::*;
use windows::Win32::System::Com::*;
use windows::Win32::System::Ole::*;
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::WindowsAndMessaging::*;

/// Set when a controller click put a text cursor somewhere; the input loop opens the keyboard once the button is up.
pub static WANT_OPEN: Mutex<Option<Instant>> = Mutex::new(None);
/// The focus notice comes 30–50 ms after the click (probe 9.3); anything much later was the app's own doing.
const AFTER_CLICK: Duration = Duration::from_millis(700);

#[implement(IUIAutomationFocusChangedEventHandler)]
struct Notice(mpsc::Sender<()>);
impl IUIAutomationFocusChangedEventHandler_Impl for Notice_Impl {
    fn HandleFocusChangedEvent(&self, _: Ref<IUIAutomationElement>) -> Result<()> {
        let _ = self.0.send(());
        Ok(())
    }
}

/// A real, live text cursor: at least 1 px wide (stale ones report 0).
fn live(r: RECT) -> Option<RECT> {
    (r.right - r.left >= 1 && r.bottom > r.top).then_some(r)
}

/// The classic caret of the thread in front (Notepad, older apps).
fn thread_caret(fg: HWND) -> Option<RECT> {
    unsafe {
        let tid = GetWindowThreadProcessId(fg, None);
        let mut g = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        GetGUIThreadInfo(tid, &mut g).ok()?;
        if g.hwndCaret.is_invalid() {
            return None;
        }
        let c = g.rcCaret;
        let mut p = [POINT { x: c.left, y: c.top }, POINT { x: c.right, y: c.bottom }];
        windows::Win32::Graphics::Gdi::MapWindowPoints(Some(g.hwndCaret), None, &mut p);
        live(RECT { left: p[0].x, top: p[0].y, right: p[1].x, bottom: p[1].y })
    }
}

/// The accessibility (MSAA) caret of the focused window (browsers, Electron apps).
fn msaa_caret(fg: HWND) -> Option<RECT> {
    unsafe {
        let tid = GetWindowThreadProcessId(fg, None);
        let mut g = GUITHREADINFO { cbSize: size_of::<GUITHREADINFO>() as u32, ..Default::default() };
        GetGUIThreadInfo(tid, &mut g).ok()?;
        let w = if g.hwndFocus.is_invalid() { fg } else { g.hwndFocus };
        let mut p = std::ptr::null_mut();
        AccessibleObjectFromWindow(w, OBJID_CARET.0 as u32, &IAccessible::IID, &mut p).ok()?;
        let acc = IAccessible::from_raw(p);
        let (mut x, mut y, mut cx, mut cy) = (0, 0, 0, 0);
        acc.accLocation(&mut x, &mut y, &mut cx, &mut cy, &VARIANT::from(0i32)).ok()?;
        live(RECT { left: x, top: y, right: x + cx, bottom: y + cy })
    }
}

fn first_rect(range: &IUIAutomationTextRange) -> Option<RECT> {
    unsafe {
        let a = range.GetBoundingRectangles().ok()?;
        if a.is_null() {
            return None;
        }
        let mut out = None;
        if SafeArrayGetUBound(a, 1).unwrap_or(-1) >= 3 {
            let mut d = std::ptr::null_mut();
            if SafeArrayAccessData(a, &mut d).is_ok() {
                let v = std::slice::from_raw_parts(d as *const f64, 4);
                out = Some(RECT { left: v[0] as i32, top: v[1] as i32, right: (v[0] + v[2]) as i32, bottom: (v[1] + v[3]) as i32 });
                let _ = SafeArrayUnaccessData(a);
            }
        }
        let _ = SafeArrayDestroy(a);
        out
    }
}

/// UI Automation's caret (Explorer, Windows search): only while it is active, widened to a letter when it has no size.
fn uia_caret(ui: &IUIAutomation) -> Option<RECT> {
    unsafe {
        let e = ui.GetFocusedElement().ok()?;
        let tp: IUIAutomationTextPattern2 = e.GetCurrentPatternAs(UIA_TextPattern2Id).ok()?;
        let mut active = BOOL(0);
        let range = tp.GetCaretRange(&mut active).ok()?;
        if !active.as_bool() {
            return None;
        }
        first_rect(&range).or_else(|| {
            let wide = range.Clone().ok()?;
            wide.ExpandToEnclosingUnit(TextUnit_Character).ok()?;
            first_rect(&wide)
        })
    }
}

/// Watches for focus notices on its own thread (asking can take up to 0.6 s the first time in some apps).
pub fn run() {
    std::thread::spawn(|| unsafe {
        crate::true_pixels();
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(ui) = CoCreateInstance::<_, IUIAutomation>(&CUIAutomation8, None, CLSCTX_INPROC_SERVER) else { return };
        let (tx, rx) = mpsc::channel();
        let handler: IUIAutomationFocusChangedEventHandler = Notice(tx).into();
        if ui.AddFocusChangedEventHandler(None, &handler).is_err() {
            return;
        }
        while rx.recv().is_ok() {
            std::thread::sleep(Duration::from_millis(30)); // the app places its cursor just after the notice
            while rx.try_recv().is_ok() {} // only the latest counts
            if !crate::at_work() {
                continue; // off, or a game in front: other programs are left in peace
            }
            let fg = GetForegroundWindow();
            let caret = thread_caret(fg).or_else(|| msaa_caret(fg)).or_else(|| uia_caret(&ui));
            *crate::keyboard::CARET.lock().unwrap() = caret.map(|r| (fg.0 as isize, windows_sys::Win32::Foundation::POINT { x: r.left, y: r.bottom }));
            let clicked = crate::pointer::CLICKED.lock().unwrap().is_some_and(|t| t.elapsed() < AFTER_CLICK);
            if let Ok(path) = std::env::var("INLAY_FOCUS_LOG") {
                // Tests only: positions and yes/no, never text.
                use std::io::Write;
                if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                    let _ = writeln!(f, "notice: caret {:?}, controller click just before {clicked}", caret.map(|r| (r.left, r.top, r.right - r.left, r.bottom - r.top)));
                }
            }
            if caret.is_some() && clicked && crate::settings::get().auto_open {
                *WANT_OPEN.lock().unwrap() = Some(Instant::now());
            }
        }
    });
}
