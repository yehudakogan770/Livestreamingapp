//! Lumora Producer, the desktop app: the same app as docs/producer, built into
//! dist-producer with every recorded sound inside it (so it plays and exports
//! with no internet; only signing in and syncing use it), with the system's
//! Save dialog, files opened by double-click, and a USB keyboard's MIDI
//! allowed without asking.

use std::path::Path;

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::webview::{PermissionKind, PermissionResponse};
use tauri::{Emitter, Manager, Url};

/// Files Lumora Producer opens when double-clicked or dropped on its icon:
/// its projects, Yamaha styles and MIDI files.
const OPENS: &[&str] = &[
    "lumbeat", "sty", "prs", "bcs", "sst", "fps", "mid", "midi", "kar",
];
/// The largest file read (a style or MIDI file is far smaller).
const MAX_READ: u64 = 256 * 1024 * 1024;

/// The first file in `args` Lumora Producer opens.
fn file_in(args: impl IntoIterator<Item = String>) -> Option<String> {
    args.into_iter().find(|a| {
        Path::new(a)
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| OPENS.iter().any(|x| x.eq_ignore_ascii_case(e)))
    })
}

/// The file Lumora Producer was opened with.
#[tauri::command]
fn initial_file() -> Option<String> {
    file_in(std::env::args().skip(1))
}

/// `%XX` escapes back to text (header values are sent encoded).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3])
                .ok()
                .and_then(|h| u8::from_str_radix(h, 16).ok())
            {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn header(request: &Request<'_>, name: &str) -> Result<String, String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .ok_or_else(|| format!("Missing {name}."))
}

fn body<'a>(request: &'a Request<'_>) -> Result<&'a [u8], String> {
    match request.body() {
        InvokeBody::Raw(bytes) => Ok(bytes),
        InvokeBody::Json(_) => Err("Expected the file's bytes.".to_owned()),
    }
}

/// Write through a temporary file so a failed save never leaves half a file.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| format!("Could not make {}: {e}", dir.display()))?;
    }
    let tmp = path.with_extension("lumora-saving");
    std::fs::write(&tmp, bytes).map_err(|e| format!("Could not save {}: {e}", path.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("Could not save {}: {e}", path.display())
    })
}

#[tauri::command]
fn producer_read(path: String) -> Result<Response, String> {
    let p = Path::new(&path);
    let len = std::fs::metadata(p)
        .map_err(|_| "The file is not there.".to_owned())?
        .len();
    if len > MAX_READ {
        return Err("The file is too big to open.".to_owned());
    }
    let bytes = std::fs::read(p).map_err(|e| format!("Could not read it: {e}"))?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn producer_write(request: Request<'_>) -> Result<(), String> {
    let path = header(&request, "x-path")?;
    write_atomic(Path::new(&path), body(&request)?)
}

/// The Lumora website (the same as `SITE_URL` in app/src/site.ts and Lumora's lib.rs).
const SITE_URL: &str = "https://lumoraproduction.com/";

/// The pages of the website the app may open in the browser (only these).
const SITE_PAGES: [&str; 2] = ["terms.html", "privacy.html"];

/// Opens a web address in the computer's browser.
fn open_in_browser(url: &str) -> Result<(), String> {
    #[cfg(windows)]
    let mut cmd = {
        let mut c = std::process::Command::new("rundll32");
        c.args(["url.dll,FileProtocolHandler", url]);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(url);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(url);
        c
    };
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("The browser could not be opened: {e}"))?;
    // Reaped once the opener hands the address to the browser.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Opens a page of the Lumora website (Terms of Use or Privacy Policy) in the browser.
#[tauri::command]
fn open_site_page(page: String) -> Result<(), String> {
    if !SITE_PAGES.contains(&page.as_str()) {
        return Err("That page is not part of the Lumora website.".to_owned());
    }
    open_in_browser(&format!("{SITE_URL}{page}"))
}

/// Lumora Producer's own page (built in, or the dev server while developing):
/// never another site.
fn own_page(url: &Url) -> bool {
    match url.host_str() {
        Some("tauri.localhost") => matches!(url.scheme(), "http" | "https" | "tauri"),
        Some("localhost") => cfg!(debug_assertions) && url.port() == Some(1437),
        _ => url.scheme() == "tauri" && url.host_str() == Some("localhost"),
    }
}

/// The answer to the page's request: a USB keyboard's MIDI (with its
/// system-exclusive messages, which Web MIDI asks for as one) and starting
/// sound are allowed for Lumora Producer's own page without asking; anything
/// else is asked as usual.
fn answer(url: Option<&Url>, kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Midi | PermissionKind::Autoplay if url.is_some_and(own_page) => {
            PermissionResponse::Allow
        }
        _ => PermissionResponse::Default,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Opening Lumora Producer again brings the open one forward instead of
        // a second copy, and opens the file it was given there.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            if let Some(f) = file_in(args.into_iter().skip(1)) {
                let _ = app.emit_to("main", "producer-open-file", f);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .on_permission_request(|webview, kind| answer(webview.url().ok().as_ref(), kind))
        .setup(|app| {
            // A crash leaves a note for an (opt-in) error report next time.
            if let Ok(dir) = app.path().app_data_dir() {
                lumora_crash::install(dir, app.package_info().version.to_string());
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initial_file,
            producer_read,
            producer_write,
            open_site_page,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Lumora Producer");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_headers() {
        assert_eq!(
            percent_decode("C%3A%5CUsers%5Cann%5CMy%20beat.sty"),
            "C:\\Users\\ann\\My beat.sty"
        );
        assert_eq!(percent_decode("100%"), "100%");
    }

    #[test]
    fn opens_styles_projects_and_midi() {
        let args = |v: &[&str]| v.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(
            file_in(args(&["--flag", "C:\\a\\Pop.STY"])),
            Some("C:\\a\\Pop.STY".to_owned())
        );
        assert_eq!(file_in(args(&["x.lumbeat"])), Some("x.lumbeat".to_owned()));
        assert_eq!(file_in(args(&["song.mid"])), Some("song.mid".to_owned()));
        assert_eq!(file_in(args(&["notes.txt", "picture.png"])), None);
    }

    #[test]
    fn midi_is_allowed_only_for_its_own_page() {
        let own = Url::parse("http://tauri.localhost/index.html").unwrap();
        assert_eq!(
            answer(Some(&own), PermissionKind::Midi),
            PermissionResponse::Allow
        );
        assert_eq!(
            answer(Some(&own), PermissionKind::Autoplay),
            PermissionResponse::Allow
        );
        // Nothing else is given away.
        assert_eq!(
            answer(Some(&own), PermissionKind::Camera),
            PermissionResponse::Default
        );
        assert_eq!(
            answer(Some(&own), PermissionKind::Geolocation),
            PermissionResponse::Default
        );
        // Another site (never loaded, but if it were) is asked as usual.
        let other = Url::parse("https://example.com/").unwrap();
        assert_eq!(
            answer(Some(&other), PermissionKind::Midi),
            PermissionResponse::Default
        );
        assert_eq!(
            answer(None, PermissionKind::Midi),
            PermissionResponse::Default
        );
    }
}
