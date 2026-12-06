//! Keeps the computer and its screens awake while Lumora records or streams
//! (a long event, or the 3-hour test event): Windows would otherwise sleep or
//! turn the displays off in the middle of it.

use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::AppState;

/// How often the recording and streaming state is looked at.
const EVERY: Duration = Duration::from_secs(10);

/// Whether something is running that must not be cut off by sleep.
pub fn wanted(status: &crate::capture::CaptureStatus) -> bool {
    status.recording.is_some()
        || status.streaming.is_some()
        || status.vertical.is_some()
        || status.ndi.is_some()
        || status.finishing
}

/// Watches the recording and streaming state from its own thread for as long
/// as Lumora runs (Windows ties the request to the thread that made it).
pub fn start(app: AppHandle) {
    std::thread::spawn(move || {
        let mut on = false;
        loop {
            let now = app
                .try_state::<AppState>()
                .is_some_and(|s| wanted(&s.capture.status()));
            if now != on {
                on = now;
                set(on);
            }
            std::thread::sleep(EVERY);
        }
    });
}

#[cfg(windows)]
#[allow(unsafe_code, reason = "one plain Windows call with constant flags")]
fn set(on: bool) {
    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };
    let flags = if on {
        ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
    } else {
        ES_CONTINUOUS
    };
    // SAFETY: takes only flags and touches no memory of ours.
    unsafe {
        SetThreadExecutionState(flags);
    }
}

#[cfg(not(windows))]
fn set(_on: bool) {}

/// Free space on the drive that holds `folder`, in bytes (None: not found).
pub fn free_space(folder: &std::path::Path) -> Option<u64> {
    let disks = sysinfo::Disks::new_with_refreshed_list();
    // Not canonicalize: on Windows it gives \\?\C:\… paths that no mount point starts.
    let folder = std::path::absolute(folder).unwrap_or_else(|_| folder.to_path_buf());
    // The drive whose mount point is the longest start of the folder's path.
    disks
        .list()
        .iter()
        .filter(|d| folder.starts_with(d.mount_point()))
        .max_by_key(|d| d.mount_point().as_os_str().len())
        .map(sysinfo::Disk::available_space)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn awake_only_while_something_runs() {
        let idle = crate::capture::CaptureStatus::default();
        assert!(!wanted(&idle));
        let finishing = crate::capture::CaptureStatus {
            finishing: true,
            ..Default::default()
        };
        assert!(wanted(&finishing));
    }

    #[test]
    fn the_free_space_of_a_real_folder_is_found() {
        let dir = std::env::temp_dir();
        assert!(free_space(&dir).is_some_and(|b| b > 0));
    }
}
