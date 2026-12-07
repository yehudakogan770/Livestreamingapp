//! Lumora's own log: the Rust side's `lumora: …` lines and any crash message.
//!
//! A Windows app started from its icon has nowhere to write them, so they were
//! lost. When nothing is listening (no terminal), they now go to
//! `lumora-log.txt` in the app's data folder; the test event puts the lines
//! written while it ran into its report. Started from a terminal, they stay
//! in the terminal.

use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// The log, in the app's data folder.
pub const FILE: &str = "lumora-log.txt";
/// The one before, kept when the log grows past `KEEP` bytes at start.
#[cfg_attr(not(windows), allow(dead_code))]
pub const OLD_FILE: &str = "lumora-log.old.txt";
#[cfg_attr(not(windows), allow(dead_code))]
const KEEP: u64 = 4_000_000;

pub fn path(dir: &Path) -> PathBuf {
    dir.join(FILE)
}

/// Sends the Rust side's messages to the log (only when nothing else gets them).
pub fn start(dir: &Path, version: &str) {
    #[cfg(windows)]
    {
        use std::os::windows::io::IntoRawHandle;
        use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
        use windows_sys::Win32::System::Console::{GetStdHandle, SetStdHandle, STD_ERROR_HANDLE};
        // SAFETY: GetStdHandle only reads the process's standard error handle.
        #[allow(unsafe_code)]
        let current = unsafe { GetStdHandle(STD_ERROR_HANDLE) };
        if !current.is_null() && current != INVALID_HANDLE_VALUE {
            return;
        }
        let p = path(dir);
        if std::fs::metadata(&p).is_ok_and(|m| m.len() > KEEP) {
            let _ = std::fs::rename(&p, dir.join(OLD_FILE));
        }
        let Ok(file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&p)
        else {
            return;
        };
        // The handle stays open for the life of the app (it is the app's stderr now).
        let handle = file.into_raw_handle();
        // SAFETY: `handle` is a valid, open file handle that is never closed;
        // Rust's standard error looks the handle up on every write.
        #[allow(unsafe_code)]
        unsafe {
            SetStdHandle(STD_ERROR_HANDLE, handle);
        }
    }
    #[cfg(not(windows))]
    let _ = dir;
    eprintln!(
        "lumora: started, version {version}, {} ms since 1970",
        crate::now_ms()
    );
}

/// How long the log is now: pass it to `since` later.
pub fn mark(dir: &Path) -> u64 {
    std::fs::metadata(path(dir)).map_or(0, |m| m.len())
}

/// What was written to the log after `offset`, at most the last `max` bytes.
pub fn since(dir: &Path, offset: u64, max: u64) -> String {
    since_in(&path(dir), offset, max)
}

/// What came after `offset` when Lumora last ran: the log was started again
/// at this start if it had grown big (then the older lines are in the old file).
pub fn since_last_run(dir: &Path, offset: u64, max: u64) -> String {
    if mark(dir) < offset {
        let old = since_in(&dir.join(OLD_FILE), offset, max);
        let now = since_in(&path(dir), 0, max);
        return format!("{old}{now}");
    }
    since(dir, offset, max)
}

fn since_in(file: &Path, offset: u64, max: u64) -> String {
    let Ok(mut f) = std::fs::File::open(file) else {
        return String::new();
    };
    let len = f.metadata().map_or(0, |m| m.len());
    // A smaller file was started again: everything in it is new.
    let from = if offset > len { 0 } else { offset };
    let from = from.max(len.saturating_sub(max));
    let mut buf = Vec::new();
    if f.seek(SeekFrom::Start(from)).is_err() || f.read_to_end(&mut buf).is_err() {
        return String::new();
    }
    String::from_utf8_lossy(&buf).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_came_after_the_mark() {
        let d = std::env::temp_dir().join(format!("lumora-rustlog-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        assert_eq!(mark(&d), 0);
        assert_eq!(since(&d, 0, 100), "");
        std::fs::write(path(&d), "before\n").unwrap();
        let m = mark(&d);
        std::fs::write(path(&d), "before\nduring\n").unwrap();
        assert_eq!(since(&d, m, 100), "during\n");
        // Only the last bytes of a long log.
        assert_eq!(since(&d, 0, 7), "during\n");
        // Started again (smaller): all of it.
        std::fs::write(path(&d), "new\n").unwrap();
        assert_eq!(since(&d, m, 100), "new\n");
        let _ = std::fs::remove_dir_all(&d);
    }
}
