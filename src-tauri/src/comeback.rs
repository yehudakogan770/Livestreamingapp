//! Back after a crash: the show goes on.
//!
//! While Lumora runs, a small note in its folder says which screens are open.
//! A normal exit removes it. If the note is still there at the next start,
//! Lumora stopped unexpectedly: the event is already back (store.rs), and
//! here its screens open again and the crew is told. On Windows, Lumora also
//! asks Windows to start it again by itself after a crash or a freeze.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use lumora_engine::ScreenId;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const NOTE: &str = "running.json";

/// What was running, kept up to date while Lumora is open.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Running {
    /// The screens whose output was open.
    pub screens: Vec<ScreenId>,
}

/// Lumora stopped unexpectedly last time: what to bring back (None: it closed normally).
#[derive(Default)]
pub struct CameBack(pub Mutex<Option<Running>>);

fn note(dir: &Path) -> PathBuf {
    dir.join(NOTE)
}

/// At start: what the last run left behind if it never closed properly,
/// then a fresh note for this run.
pub fn start(dir: &Path) -> Option<Running> {
    let before = std::fs::read_to_string(note(dir))
        .ok()
        // An unreadable note still means it stopped unexpectedly.
        .map(|t| serde_json::from_str(&t).unwrap_or_default());
    write(dir, &Running::default());
    before
}

/// Write the note (a failure only means nothing comes back after a crash).
pub fn write(dir: &Path, running: &Running) {
    if let Ok(text) = serde_json::to_string(running) {
        let _ = crate::store::write_file_atomic(&note(dir), &text);
    }
}

/// Lumora is closing normally: nothing to bring back next time.
pub fn closed(dir: &Path) {
    let _ = std::fs::remove_file(note(dir));
}

/// Keep the note in step with the open screens, every two seconds.
pub fn watch(app: AppHandle, dir: PathBuf) {
    std::thread::spawn(move || {
        let mut last = Running::default();
        loop {
            std::thread::sleep(Duration::from_secs(2));
            let mut now = Running {
                screens: crate::live::all_open(&app),
            };
            now.screens.sort_by_key(|s| s.label());
            if now != last {
                write(&dir, &now);
                last = now;
            }
        }
    });
}

/// Open again the screens that were open before the crash.
pub fn reopen(app: &AppHandle, running: &Running) {
    if running.screens.is_empty() {
        return;
    }
    let app = app.clone();
    let screens = running.screens.clone();
    std::thread::spawn(move || {
        // Let the control window and the engine finish starting first.
        std::thread::sleep(Duration::from_secs(2));
        let state = app.state::<crate::AppState>();
        let show = crate::lock(&state).show().clone();
        for s in screens {
            let engine = app.state::<crate::live::Live>().open_output(&app, &show, s);
            if !matches!(engine, Ok(true)) {
                if let Err(e) = crate::outputs::open(&app, &show, s) {
                    eprintln!("lumora: could not reopen the {} output: {e}", s.label());
                }
            }
        }
    });
}

/// Ask Windows to start Lumora again if it crashes or stops responding (after
/// it has run a minute), but not after Windows restarts for an update.
#[cfg(windows)]
#[allow(unsafe_code, reason = "plain Windows calls with a constant string")]
pub fn restart_after_crash() {
    use windows_sys::Win32::System::Recovery::{
        RegisterApplicationRestart, RESTART_NO_PATCH, RESTART_NO_REBOOT,
    };
    let args: Vec<u16> = "--restarted".encode_utf16().chain([0]).collect();
    // SAFETY: the string is ours, ends in a zero and outlives the call (Windows copies it).
    unsafe {
        RegisterApplicationRestart(args.as_ptr(), RESTART_NO_PATCH | RESTART_NO_REBOOT);
        // A window busy for a moment is never swapped for Windows' "not
        // responding" one, whose close button ends Lumora in the middle of a show.
        windows_sys::Win32::UI::WindowsAndMessaging::DisableProcessWindowsGhosting();
    }
}

#[cfg(not(windows))]
pub fn restart_after_crash() {}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("lumora-comeback-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_normal_close_brings_nothing_back() {
        let dir = folder("clean");
        assert_eq!(start(&dir), None);
        write(
            &dir,
            &Running {
                screens: vec![ScreenId::Live],
            },
        );
        closed(&dir);
        assert_eq!(start(&dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn after_a_crash_the_open_screens_come_back_once() {
        let dir = folder("crash");
        assert_eq!(start(&dir), None);
        let open = Running {
            screens: vec![ScreenId::Live, ScreenId::Monitor],
        };
        write(&dir, &open);
        // No close: the next start finds the note.
        assert_eq!(start(&dir), Some(open));
        // That start wrote a fresh note: a crash right away brings back nothing open.
        assert_eq!(start(&dir), Some(Running::default()));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unreadable_note_still_counts_as_a_crash() {
        let dir = folder("garbled");
        std::fs::write(note(&dir), "{not json").unwrap();
        assert_eq!(start(&dir), Some(Running::default()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
