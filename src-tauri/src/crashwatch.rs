//! What stopped Lumora when it wasn't Lumora's own code (a panic is already
//! written by `lumora_crash` and Rust): Windows ending it with an exception,
//! or one of the WebView processes that draw the windows failing. Both are
//! written to Lumora's log (`rustlog`), so a crash in a long test can be
//! traced. A window whose page process died is loaded again instead of
//! staying blank.

use tauri::plugin::TauriPlugin;
use tauri::{Manager, Runtime};

/// Watches every Lumora window's WebView.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("crashwatch")
        .on_webview_ready(|webview| {
            #[cfg(windows)]
            win::watch(&webview);
            #[cfg(not(windows))]
            let _ = webview;
        })
        .build()
}

/// Lumora is starting again by itself: its screens reopen as after a crash.
pub static RESTARTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The WebView itself stopped (kind 0): every window is dead and can't be
/// loaded again, and nothing else notices (Lumora's process carries on, its
/// windows blank or frozen, until closed by hand). Lumora starts again on its
/// own instead; the event comes back as it was (`comeback`).
#[cfg_attr(not(windows), allow(dead_code))]
fn webview_stopped<R: Runtime>(app: &tauri::AppHandle<R>) {
    // Every window reports the same failure: start again once.
    if RESTARTING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    eprintln!("lumora: starting again, as the WebView stopped");
    let app = app.clone();
    std::thread::spawn(move || {
        // A moment for the log line and the event file to be written.
        std::thread::sleep(std::time::Duration::from_millis(1500));
        if let Some(state) = app.try_state::<crate::AppState>() {
            state.capture.stop_all();
        }
        app.restart();
    });
}

/// Notes in the log an exception Windows is about to end Lumora for.
pub fn install() {
    #[cfg(windows)]
    win::install();
}

/// The words for a WebView process failure (WebView2's numbers).
#[cfg_attr(not(windows), allow(dead_code))]
fn kind_name(kind: i32) -> &'static str {
    match kind {
        0 => "the WebView itself (all windows) stopped",
        1 => "a window's page process stopped",
        2 => "a window's page stopped responding",
        3 => "a frame's page process stopped",
        4 => "the graphics process stopped",
        5 => "a utility process stopped",
        6 => "the sandbox helper stopped",
        _ => "a WebView process stopped",
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn reason_name(reason: i32) -> &'static str {
    match reason {
        1 => "unresponsive",
        2 => "ended",
        3 => "crashed",
        4 => "could not start",
        5 => "out of memory",
        6 => "profile deleted",
        _ => "unknown",
    }
}

#[cfg(windows)]
#[allow(
    unsafe_code,
    reason = "WebView2 is a COM API and the exception filter a Windows call: their calls are unsafe"
)]
mod win {
    use std::sync::OnceLock;
    use tauri::{Manager, Runtime};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2ProcessFailedEventArgs, ICoreWebView2ProcessFailedEventArgs2,
        COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_REASON,
    };
    use webview2_com::ProcessFailedEventHandler;
    use windows_core::Interface;
    use windows_sys::Win32::System::Diagnostics::Debug::{
        SetUnhandledExceptionFilter, EXCEPTION_POINTERS, LPTOP_LEVEL_EXCEPTION_FILTER,
    };
    use windows_sys::Win32::System::LibraryLoader::{
        GetModuleFileNameW, GetModuleHandleExW, GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS,
        GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
    };

    pub fn watch<R: Runtime>(webview: &tauri::Webview<R>) {
        let label = webview.label().to_owned();
        let app = webview.app_handle().clone();
        let _ = webview.with_webview(move |wv| {
            // SAFETY: COM calls on the live WebView2 objects this window owns.
            unsafe {
                let Ok(core) = wv.controller().CoreWebView2() else {
                    return;
                };
                let handler = ProcessFailedEventHandler::create(Box::new(
                    move |sender: Option<ICoreWebView2>,
                          args: Option<ICoreWebView2ProcessFailedEventArgs>| {
                        // In a test event the control window starts the whole
                        // app again (not just its page): the test then carries
                        // on by itself from a clean start.
                        let testing = label == "control" && crate::testevent::test_running(&app);
                        match failed(&label, sender, args, testing) {
                            Failed::Browser => super::webview_stopped(&app),
                            Failed::Page if testing => super::webview_stopped(&app),
                            _ => {}
                        }
                        Ok(())
                    },
                ));
                let mut token = 0i64;
                let _ = core.add_ProcessFailed(&handler, &raw mut token);
            }
        });
    }

    /// What stopped.
    enum Failed {
        /// The whole WebView.
        Browser,
        /// One window's page (it died or stopped answering).
        Page,
        Other,
    }

    /// Notes the failure (and loads a dead page again, unless the whole app
    /// starts again for a test event).
    fn failed(
        label: &str,
        sender: Option<ICoreWebView2>,
        args: Option<ICoreWebView2ProcessFailedEventArgs>,
        testing: bool,
    ) -> Failed {
        let Some(args) = args else {
            return Failed::Other;
        };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND(-1);
        let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON(0);
        let mut code = 0i32;
        // SAFETY: reading the event's own values into locals.
        unsafe {
            let _ = args.ProcessFailedKind(&raw mut kind);
            if let Ok(a2) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
                let _ = a2.Reason(&raw mut reason);
                let _ = a2.ExitCode(&raw mut code);
            }
        }
        eprintln!(
            "lumora: {} in window {label} ({}, exit code {code:#x}), {} ms since 1970",
            super::kind_name(kind.0),
            super::reason_name(reason.0),
            crate::now_ms()
        );
        // The window's page died: load it again rather than leave it blank
        // (the show is kept on the Rust side; the page catches up).
        if kind.0 == 1 && !testing {
            if let Some(core) = sender {
                // SAFETY: the WebView that sent the event is alive.
                let _ = unsafe { core.Reload() };
                eprintln!("lumora: window {label} loaded again");
            }
        }
        match kind.0 {
            0 => Failed::Browser,
            // Its page ended, or stopped answering.
            1 | 2 => Failed::Page,
            _ => Failed::Other,
        }
    }

    static PREVIOUS: OnceLock<LPTOP_LEVEL_EXCEPTION_FILTER> = OnceLock::new();

    pub fn install() {
        // SAFETY: sets the process's last-chance exception filter to ours.
        let prev = unsafe { SetUnhandledExceptionFilter(Some(on_exception)) };
        let _ = PREVIOUS.set(prev);
    }

    unsafe extern "system" fn on_exception(info: *const EXCEPTION_POINTERS) -> i32 {
        // SAFETY: Windows passes valid exception pointers to the filter.
        let record = unsafe { info.as_ref().and_then(|i| i.ExceptionRecord.as_ref()) };
        if let Some(r) = record {
            let addr = r.ExceptionAddress;
            let mut module = std::ptr::null_mut();
            let mut name = [0u16; 260];
            // SAFETY: looks up the module holding `addr` without keeping it loaded.
            let found = unsafe {
                GetModuleHandleExW(
                    GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS
                        | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
                    addr.cast(),
                    &raw mut module,
                )
            } != 0;
            let (file, offset) = if found {
                // SAFETY: `name` has room for 260 characters.
                let n = unsafe { GetModuleFileNameW(module, name.as_mut_ptr(), 260) } as usize;
                let path = String::from_utf16_lossy(&name[..n.min(260)]);
                let file = path.rsplit('\\').next().unwrap_or("").to_owned();
                (file, (addr as usize).wrapping_sub(module as usize))
            } else {
                ("unknown".to_owned(), addr as usize)
            };
            eprintln!(
                "lumora: Windows stopped Lumora: exception {:#010x} in {file} at +{offset:#x}, thread {}, {} ms since 1970",
                r.ExceptionCode.cast_unsigned(),
                std::thread::current().name().unwrap_or("unnamed"),
                crate::now_ms()
            );
        }
        match PREVIOUS.get().copied().flatten() {
            // SAFETY: the filter that was set before ours, with the same pointers.
            Some(prev) => unsafe { prev(info) },
            None => 0, // EXCEPTION_CONTINUE_SEARCH: Windows carries on as before.
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failures_are_named_in_words() {
        assert_eq!(kind_name(1), "a window's page process stopped");
        assert_eq!(kind_name(4), "the graphics process stopped");
        assert_eq!(reason_name(5), "out of memory");
        assert_eq!(reason_name(99), "unknown");
    }
}
