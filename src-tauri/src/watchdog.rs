//! The test event's watchdog: a small second copy of Lumora that only waits.
//! If Lumora itself stops in the middle of a test (a crash the WebView watch
//! can't catch, like the process being ended by Windows), it opens Lumora
//! again, and the test carries on by itself. It ends as soon as the test does,
//! and does nothing when the person closed Lumora on purpose.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

const FLAG: &str = "--test-watchdog";

/// Starts the watchdog for this Lumora (at the start of a test).
pub fn start(dir: &Path) {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let mut cmd = Command::new(exe);
    cmd.arg(FLAG).arg(std::process::id().to_string()).arg(dir);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No window, and not ended with Lumora (that is the point).
        cmd.creation_flags(0x0800_0000 | 0x0000_0008 | 0x0100_0000);
    }
    if let Err(e) = cmd.spawn() {
        eprintln!("lumora: the test watchdog could not start: {e}");
    }
}

/// When Lumora was started as the watchdog: the Lumora it watches, and the app's data folder.
pub fn from_args() -> Option<(u32, PathBuf)> {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some(FLAG) {
        return None;
    }
    let pid = args.next()?.parse().ok()?;
    Some((pid, PathBuf::from(args.next()?)))
}

/// What the watchdog does next.
#[derive(Debug, PartialEq, Eq)]
pub enum Next {
    /// Keep waiting.
    Wait,
    /// The test is over (or Lumora was closed on purpose): stop watching.
    Done,
    /// Lumora stopped in the middle of the test: open it again.
    Reopen,
}

/// Decides, from whether the test is still on, whether it was closed on
/// purpose, and whether the watched Lumora (or another) is running.
pub fn next(
    test_on: bool,
    closed_on_purpose: bool,
    watched_alive: bool,
    other_lumora: bool,
) -> Next {
    if !test_on || closed_on_purpose {
        Next::Done
    } else if watched_alive {
        Next::Wait
    } else if other_lumora {
        // Lumora started again by itself (the WebView watch did it).
        Next::Done
    } else {
        Next::Reopen
    }
}

/// The watchdog's whole life (it never opens a window).
pub fn run(pid: u32, dir: &Path) {
    use sysinfo::{Pid, ProcessesToUpdate, System};
    let me = std::process::id();
    let exe = std::env::current_exe().ok();
    let mut sys = System::new();
    let mut gone_for = 0u32;
    loop {
        std::thread::sleep(Duration::from_secs(2));
        sys.refresh_processes(ProcessesToUpdate::All, true);
        let alive = sys.process(Pid::from_u32(pid)).is_some();
        let other = sys.processes().iter().any(|(p, proc_)| {
            p.as_u32() != me && p.as_u32() != pid && exe.is_some() && proc_.exe() == exe.as_deref()
        });
        let test_on = lumora_testevent::read_marker(dir).is_some();
        let closed = dir.join(crate::testevent::CLOSED_FLAG).exists();
        // A few seconds' grace once it has gone (it may be starting again).
        gone_for = if alive { 0 } else { gone_for + 1 };
        match next(
            test_on,
            closed,
            alive || (gone_for > 0 && gone_for < 5),
            other,
        ) {
            Next::Wait => {}
            Next::Done => return,
            Next::Reopen => {
                if let Some(exe) = &exe {
                    let _ = Command::new(exe).spawn();
                }
                return;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decides() {
        assert_eq!(next(false, false, false, false), Next::Done);
        assert_eq!(next(true, true, false, false), Next::Done);
        assert_eq!(next(true, false, true, false), Next::Wait);
        assert_eq!(next(true, false, false, true), Next::Done);
        assert_eq!(next(true, false, false, false), Next::Reopen);
    }
}
