//! The test event's commands (Settings → Run a test event…; the screens are in
//! app/src/testevent/). The person's own show and recording settings are put
//! aside in a marker file (`lumora_testevent`) while a temporary test show
//! runs, and put back exactly afterwards — or on the next start, if Lumora
//! closed in the middle of a test.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use lumora_engine::persist::{load_json, save_json};
use lumora_engine::Show;
use lumora_testevent::{self as te, Marker, Media, Probe, Saved};
use serde::Serialize;
use tauri::{Manager, State};

use crate::capture::{CaptureSettings, Destination};
use crate::{lock, now_ms, publish, AppState};

/// Lumora put the person's show back at start, after a test event was cut short.
static RESTORED_AT_START: AtomicBool = AtomicBool::new(false);
/// A test event was cut short last time (kept for the whole run, unlike
/// `RESTORED_AT_START`, which the control window takes once).
static CUT_SHORT: AtomicBool = AtomicBool::new(false);

/// Lumora stopped in the middle of a test event last time: the screens open
/// then were the test's, and are not reopened.
pub fn cut_short() -> bool {
    CUT_SHORT.load(Ordering::SeqCst)
}

/// Where a rehearsal stream "goes" during the test: nowhere (this computer,
/// a port nothing listens on). A rehearsal sends nothing anyway; this makes
/// sure the person's real destinations can never be reached by the test.
pub const LOCAL_SINK: &str = "rtmp://127.0.0.1:1/lumora-test";

/// A destination the test event made (its local sink or a receiver on this
/// computer), never one of the person's own.
fn is_test_sink(d: &Destination) -> bool {
    d.id.starts_with("lumora-test") && d.url.starts_with("rtmp://127.0.0.1:")
}

/// The settings without any destination the test made. Outside a test they
/// must never be saved: an older Lumora could leave the test's destination in
/// place of the person's own.
pub fn without_test_sinks(mut s: CaptureSettings) -> CaptureSettings {
    s.destinations.retain(|d| !is_test_sink(d));
    s
}

/// True while a test event is running (its restore marker is there).
pub fn running(dir: &Path) -> bool {
    te::read_marker(dir).is_some()
}

/// The recording settings while the test runs: the person's picture quality
/// and bitrates, the test folder, no NDI, and only the local sink as a
/// destination (with a vertical one when the person streams vertical too).
pub fn test_settings(own: &CaptureSettings, folder: &Path) -> CaptureSettings {
    let wants_vertical = own.destinations.iter().any(|d| d.enabled && d.vertical);
    let sink = |id: &str, vertical: bool| Destination {
        id: id.to_owned(),
        name: "Test (nothing is sent)".to_owned(),
        url: LOCAL_SINK.to_owned(),
        key: String::new(),
        enabled: true,
        vertical,
        captions_url: String::new(),
        video_kbps: None,
        quality: None,
        backup_url: String::new(),
        account: None,
    };
    let mut destinations = vec![sink("lumora-test", false)];
    if wants_vertical {
        destinations.push(sink("lumora-test-vertical", true));
    }
    CaptureSettings {
        folder: Some(folder.to_string_lossy().into_owned()),
        ndi: false,
        destinations,
        ..own.clone()
    }
}

/// The test show: a fresh show with this computer's settings (displays,
/// stingers), named so nobody mistakes it for the real event.
pub fn test_show(current: &Show) -> Show {
    let mut show = crate::events::fresh(current);
    show.event.name = "Lumora test event".to_owned();
    show.event.set_up = true;
    show
}

/// Every connected screen gets something to show in the test: an output with
/// no screen of its own (none chosen, or the chosen one isn't connected) goes
/// on a free extra screen, in order Live, Back, Monitor, multiview. `extra`
/// is the extra screens' ids (not the main one). Only the test show changes.
pub fn fill_displays(show: &mut Show, extra: &[String]) {
    let mut used: Vec<String> = lumora_engine::ScreenId::ALL
        .iter()
        .filter_map(|s| show.settings.displays.get(*s).clone())
        .chain(show.settings.multiview.display.clone())
        .filter(|id| extra.contains(id))
        .collect();
    let mut free = extra
        .iter()
        .filter(|id| !used.contains(id))
        .cloned()
        .collect::<Vec<_>>()
        .into_iter();
    for screen in lumora_engine::ScreenId::ALL {
        let has = show
            .settings
            .displays
            .get(screen)
            .as_ref()
            .is_some_and(|id| extra.contains(id));
        if !has {
            let Some(id) = free.next() else { return };
            used.push(id.clone());
            *show.settings.displays.get_mut(screen) = Some(id);
        }
    }
    let mv = show
        .settings
        .multiview
        .display
        .as_ref()
        .is_some_and(|id| extra.contains(id));
    if !mv {
        if let Some(id) = free.next() {
            show.settings.multiview.display = Some(id);
        }
    }
}

/// The person's show and settings from a marker (None: the marker is unreadable).
pub fn from_marker(m: &Marker) -> Option<(Show, CaptureSettings)> {
    let show = load_json(&m.show).ok()?;
    let capture = serde_json::from_value(m.capture.clone()).ok()?;
    Some((show, capture))
}

/// At start: if a test event was cut short, put the person's show and
/// settings back (before anything else sees the test show).
pub fn restore_at_start(dir: &Path, show: &mut Show, capture: &crate::capture::Capture) {
    let Some(m) = te::read_marker(dir) else {
        return;
    };
    CUT_SHORT.store(true, Ordering::SeqCst);
    if let Some((own, settings)) = from_marker(&m) {
        *show = own;
        capture.set_settings(settings);
        RESTORED_AT_START.store(true, Ordering::SeqCst);
        eprintln!("lumora: put the event back after a test event that was cut short");
    } else {
        eprintln!("lumora: the test event's restore marker could not be read");
    }
    if let Some(f) = &m.folder {
        let _ = te::remove_folder(Path::new(f));
    }
    te::clear_marker(dir);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Begun {
    /// Where the test's files go (removed afterwards).
    pub folder: String,
    /// The person's own recording folder is on the drive tested.
    pub user_drive: bool,
}

fn refuse_if_busy(state: &AppState) -> Result<(), String> {
    let s = state.capture.status();
    if s.recording.is_some() {
        return Err("Lumora is recording. Stop the recording first; the test event can't run during a real one.".to_owned());
    }
    if s.streaming.is_some() || s.vertical.is_some() {
        return Err("Lumora is streaming. The test event can't run while you are live.".to_owned());
    }
    Ok(())
}

/// Puts the person's show and settings aside and switches to the test show.
#[tauri::command]
pub fn test_event_begin(
    user_drive: bool,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<Begun, String> {
    refuse_if_busy(&state)?;
    if te::read_marker(&state.dir).is_some() {
        return Err("A test event is already running.".to_owned());
    }
    let own_settings = without_test_sinks(state.capture.settings());
    let base = if user_drive {
        state.capture.folder()
    } else {
        std::env::temp_dir()
    };
    std::fs::create_dir_all(&base)
        .map_err(|e| format!("Could not use the recording folder: {e}"))?;
    let folder = te::new_folder(&base)?;
    let mut engine = lock(&state);
    let marker = Marker {
        version: 1,
        started_at: now_ms(),
        show: save_json(engine.show()),
        capture: serde_json::to_value(&own_settings).map_err(|e| e.to_string())?,
        folder: Some(folder.to_string_lossy().into_owned()),
    };
    if let Err(e) = te::write_marker(&state.dir, &marker) {
        let _ = te::remove_folder(&folder);
        return Err(e);
    }
    let _ = std::fs::remove_file(state.dir.join(CLOSED_FLAG));
    // Opens Lumora again if it stops in the middle (the test carries on).
    crate::watchdog::start(&state.dir);
    state
        .capture
        .set_settings(test_settings(&own_settings, &folder));
    // The event's own file must never get the test show.
    state.store.set_target(None);
    let mut show = test_show(engine.show());
    let extra: Vec<String> = crate::outputs::displays(&app)
        .into_iter()
        .filter(|d| !d.primary)
        .map(|d| d.id)
        .collect();
    fill_displays(&mut show, &extra);
    engine.replace(show);
    publish(&app, &state, &engine);
    Ok(Begun {
        folder: folder.to_string_lossy().into_owned(),
        user_drive,
    })
}

/// Where Lumora's own log is now (the test reads what came after it at the end).
#[tauri::command]
pub fn test_event_log_mark(state: State<'_, AppState>) -> u64 {
    eprintln!("lumora: test event started, {} ms since 1970", now_ms());
    crate::rustlog::mark(&state.dir)
}

/// Lumora's own log since `offset` (the last 60 KB at most).
#[tauri::command]
pub fn test_event_log_since(offset: u64, state: State<'_, AppState>) -> String {
    eprintln!("lumora: test event finished, {} ms since 1970", now_ms());
    crate::rustlog::since(&state.dir, offset, 60_000)
}

/// The whole-screen recording while the test runs.
struct ScreenRec {
    child: std::process::Child,
    file: PathBuf,
}

fn screen_rec() -> std::sync::MutexGuard<'static, Option<ScreenRec>> {
    static REC: Mutex<Option<ScreenRec>> = Mutex::new(None);
    REC.lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Where the screen recording went.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenStarted {
    pub folder: String,
    pub file: String,
    /// When it started (ms since 1970), to line its times up with the steps.
    pub started_at: u64,
}

/// Records the whole desktop (every screen) while the test runs, into its own
/// folder next to the reports, so a glitch the numbers miss can be seen. It
/// runs at a lower priority than Lumora and stops by itself after `max_s`.
#[tauri::command]
pub async fn test_event_screen_start(
    name: String,
    max_s: u32,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<ScreenStarted, String> {
    let ffmpeg = state.ffmpeg.clone().ok_or("FFmpeg was not found")?;
    let folder = reports_folder(&app)?.join(te::safe_name(&format!("{name} screen")));
    tauri::async_runtime::spawn_blocking(move || start_screen(&ffmpeg, &folder, max_s))
        .await
        .map_err(|e| e.to_string())?
}

fn start_screen(ffmpeg: &Path, folder: &Path, max_s: u32) -> Result<ScreenStarted, String> {
    stop_screen();
    std::fs::create_dir_all(folder)
        .map_err(|e| format!("Could not make the screen recording folder: {e}"))?;
    let file = folder.join("screen.mp4");
    let mut cmd = crate::capture::quiet(ffmpeg);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No window, below-normal priority: Lumora always comes first.
        cmd.creation_flags(0x0800_0000 | 0x0000_4000);
    }
    let mut child = cmd
        .args(te::screen_args(&file, max_s.clamp(60, 4 * 3600)))
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|e| format!("The screen recording could not start: {e}"))?;
    let started_at = now_ms();
    std::thread::sleep(std::time::Duration::from_millis(1500));
    if let Ok(Some(status)) = child.try_wait() {
        return Err(format!("The screen recording stopped at once ({status})."));
    }
    *screen_rec() = Some(ScreenRec {
        child,
        file: file.clone(),
    });
    Ok(ScreenStarted {
        folder: folder.to_string_lossy().into_owned(),
        file: file.to_string_lossy().into_owned(),
        started_at,
    })
}

/// Asks FFmpeg to finish the screen recording (waits up to 10 s, then stops it).
fn stop_screen() -> Option<PathBuf> {
    let ScreenRec { mut child, file } = screen_rec().take()?;
    if let Some(mut stdin) = child.stdin.take() {
        use std::io::Write;
        let _ = stdin.write_all(b"q");
    }
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while std::time::Instant::now() < deadline {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return Some(file);
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
    Some(file)
}

/// What the screen recording kept.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenDone {
    pub file: String,
    pub bytes: u64,
    #[serde(flatten)]
    pub stills: te::Stills,
}

/// Stops the screen recording and makes its contact sheets and the stills of
/// every sudden change. None: it was not recording.
#[tauri::command]
pub async fn test_event_screen_stop(
    state: State<'_, AppState>,
) -> Result<Option<ScreenDone>, String> {
    let ffmpeg = state.ffmpeg.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let file = stop_screen()?;
        let bytes = std::fs::metadata(&file).map(|m| m.len()).unwrap_or(0);
        let stills = match (&ffmpeg, bytes > 0) {
            (Some(f), true) => te::screen_stills(f, &file),
            _ => te::Stills::default(),
        };
        Some(ScreenDone {
            file: file.to_string_lossy().into_owned(),
            bytes,
            stills,
        })
    })
    .await
    .map_err(|e| e.to_string())
}

/// Puts the person's show and settings back. False: there was nothing to put back.
#[tauri::command]
pub fn test_event_end(state: State<'_, AppState>, app: tauri::AppHandle) -> Result<bool, String> {
    stop_receivers(std::time::Duration::ZERO);
    let Some(m) = te::read_marker(&state.dir) else {
        return Ok(false);
    };
    let (show, settings) = from_marker(&m)
        .ok_or("The saved event could not be read back. It is still kept in the restore file.")?;
    state.capture.set_settings(settings);
    crate::live::set_window_spots(&[]);
    let mut engine = lock(&state);
    engine.replace(show);
    let target = state
        .files
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .current
        .clone();
    state.store.set_target(target.map(PathBuf::from));
    publish(&app, &state, &engine);
    drop(engine);
    te::clear_marker(&state.dir);
    Ok(true)
}

/// Lumora put the person's event back at start (asked once, for a notice).
#[tauri::command]
pub fn test_event_restored_at_start() -> bool {
    RESTORED_AT_START.swap(false, Ordering::SeqCst)
}

/// A test event is running now (its restore marker is there).
pub fn test_running<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> bool {
    app.path()
        .app_data_dir()
        .is_ok_and(|dir| te::read_marker(&dir).is_some())
}

pub const CLOSED_FLAG: &str = "test-event-closed.flag";

/// Lumora was closed by the person while a test ran.
pub fn note_closed_by_person(dir: &Path) {
    let _ = std::fs::write(dir.join(CLOSED_FLAG), b"closed");
}

/// The last test ended because the person closed Lumora (asked once: then forgotten).
#[tauri::command]
pub fn test_event_closed_by_person(app: tauri::AppHandle) -> bool {
    app.path()
        .app_data_dir()
        .is_ok_and(|dir| std::fs::remove_file(dir.join(CLOSED_FLAG)).is_ok())
}

/// The test's running record while it runs, next to the reports: if Lumora
/// closes in the middle (a crash), the next start makes a report from it.
fn journal_path(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
    Ok(reports_folder(app)?.join(format!("{} {JOURNAL_END}", te::safe_name(name))))
}

const JOURNAL_END: &str = "unfinished.json";

/// Keeps the test's record so far (replaced every few seconds).
#[tauri::command]
pub fn test_event_journal(name: String, json: String, app: tauri::AppHandle) -> Result<(), String> {
    if json.len() > 8_000_000 {
        return Err("The record is too big".to_owned());
    }
    let p = journal_path(&app, &name)?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Written beside it, then swapped in: a crash mid-write keeps the last whole one.
    let tmp = p.with_extension("json.part");
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

/// The test finished (or was stopped): its running record is not needed.
#[tauri::command]
pub fn test_event_journal_done(name: String, app: tauri::AppHandle) {
    if let Ok(p) = journal_path(&app, &name) {
        let _ = std::fs::remove_file(&p);
        let _ = std::fs::remove_file(p.with_extension("json.part"));
    }
}

/// A test that was cut short: its record, and Lumora's log from then on.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CutShort {
    pub json: String,
    pub log: String,
}

/// Tests cut short last time (Lumora closed in the middle). Each record is
/// handed over once: it is removed as it is read.
#[tauri::command]
pub fn test_event_cut_short(app: tauri::AppHandle, state: State<'_, AppState>) -> Vec<CutShort> {
    let Ok(dir) = reports_folder(&app) else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for e in entries.flatten() {
        let p = e.path();
        let is_journal = p
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(JOURNAL_END));
        if !is_journal {
            continue;
        }
        let Ok(json) = std::fs::read_to_string(&p) else {
            continue;
        };
        let _ = std::fs::remove_file(&p);
        // The log mark the test noted, so the lines from the crash come with it
        // (the log starts again in a new file only past 4 MB).
        let mark = serde_json::from_str::<serde_json::Value>(&json)
            .ok()
            .and_then(|v| v.get("logMark").and_then(serde_json::Value::as_u64));
        let log = mark.map_or_else(String::new, |m| {
            crate::rustlog::since_last_run(&state.dir, m, 60_000)
        });
        out.push(CutShort { json, log });
    }
    out
}

fn test_folder(folder: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(folder);
    if te::is_test_folder(&p) {
        Ok(p)
    } else {
        Err("Not a test event folder".to_owned())
    }
}

fn inside_test_folder(file: &str) -> Result<PathBuf, String> {
    let p = PathBuf::from(file);
    if p.ancestors().any(te::is_test_folder) {
        Ok(p)
    } else {
        Err("Not a test event file".to_owned())
    }
}

/// Makes the test video, picture and slides.
#[tauri::command]
pub async fn test_event_media(folder: String, state: State<'_, AppState>) -> Result<Media, String> {
    let folder = test_folder(&folder)?;
    let ffmpeg = state.ffmpeg.clone().ok_or("FFmpeg was not found")?;
    tauri::async_runtime::spawn_blocking(move || te::make_media(&ffmpeg, &folder))
        .await
        .map_err(|e| e.to_string())
}

/// One long 4K test video, as the test plays it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LongVideoInfo {
    pub name: String,
    pub seconds: u32,
    pub fps: u32,
    /// Already made by an earlier test (no waiting).
    pub ready: bool,
    pub path: String,
}

/// Where the long videos are kept between tests.
fn long_video_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_local_data_dir()
        .map_err(|e| e.to_string())?
        .join("test media"))
}

/// The long 4K videos a test this many minutes long plays (whether each is
/// made yet). Videos no test uses any more are removed.
#[tauri::command]
pub fn test_event_long_videos(
    app: tauri::AppHandle,
    minutes: u32,
) -> Result<Vec<LongVideoInfo>, String> {
    let dir = long_video_dir(&app)?;
    let all: Vec<PathBuf> = [30, 180]
        .iter()
        .flat_map(|m| te::long_video_plan(*m))
        .map(|(v, s)| te::long_video_file(&dir, &v, s))
        .collect();
    te::tidy_long_videos(&dir, &all);
    Ok(te::long_video_plan(minutes)
        .into_iter()
        .map(|(v, seconds)| {
            let path = te::long_video_file(&dir, &v, seconds);
            LongVideoInfo {
                name: v.name.to_owned(),
                seconds,
                fps: v.fps,
                ready: path.is_file(),
                path: path.to_string_lossy().into_owned(),
            }
        })
        .collect())
}

/// Makes one long 4K video (the first time only; after, it is there at once).
#[tauri::command]
pub async fn test_event_make_long_video(
    app: tauri::AppHandle,
    minutes: u32,
    index: usize,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let ffmpeg = state.ffmpeg.clone().ok_or("FFmpeg was not found")?;
    let dir = long_video_dir(&app)?;
    let (v, seconds) = *te::long_video_plan(minutes)
        .get(index)
        .ok_or("No such test video")?;
    let path = te::long_video_file(&dir, &v, seconds);
    if !path.is_file() {
        let _ = std::fs::create_dir_all(&dir);
        // Room for it and 5 GB to spare (the recording needs the drive too).
        let need = u64::from(seconds) * te::LONG_BYTES_PER_SECOND + 5_000_000_000;
        if crate::awake::free_space(&dir).is_some_and(|free| free < need) {
            return Err(format!(
                "Not enough free space for the 4K test video “{}” (about {} GB needed).",
                v.name,
                need / 1_000_000_000
            ));
        }
    }
    tauri::async_runtime::spawn_blocking(move || te::make_long_video(&ffmpeg, &dir, &v, seconds))
        .await
        .map_err(|e| e.to_string())?
        .map(|p| p.to_string_lossy().into_owned())
}

/// How fast the test folder's drive writes, MB/s.
#[tauri::command]
pub async fn test_event_disk_speed(folder: String) -> Result<f64, String> {
    let folder = test_folder(&folder)?;
    tauri::async_runtime::spawn_blocking(move || te::disk_write_speed(&folder, 128))
        .await
        .map_err(|e| e.to_string())?
}

/// Free space on the test folder's drive, in bytes (None: not known).
#[tauri::command]
pub fn test_event_free_space(folder: String) -> Result<Option<u64>, String> {
    Ok(crate::awake::free_space(&test_folder(&folder)?))
}

/// The video files the test recorded.
#[tauri::command]
pub fn test_event_videos(folder: String) -> Result<Vec<lumora_selftest::VideoFile>, String> {
    Ok(lumora_selftest::videos_in(&test_folder(&folder)?))
}

/// Decodes a recording the test made with FFmpeg.
#[tauri::command]
pub async fn test_event_probe(file: String, state: State<'_, AppState>) -> Result<Probe, String> {
    let file = inside_test_folder(&file)?;
    let ffmpeg = state.ffmpeg.clone().ok_or("FFmpeg was not found")?;
    tauri::async_runtime::spawn_blocking(move || te::probe(&ffmpeg, &file))
        .await
        .map_err(|e| e.to_string())?
}

/// Removes the test folder and the replays the test made.
#[tauri::command]
pub fn test_event_cleanup(
    folder: String,
    replays: Vec<String>,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    let removed = te::remove_replays(&state.dir.join("replays"), &replays);
    te::remove_folder(&test_folder(&folder)?)?;
    Ok(removed)
}

// ----- the stream test: local receivers -----

/// A local receiver: FFmpeg listening on a port, started again each time a
/// stream ends (an RTMP listener takes one connection), so a stream that
/// reconnects is still received. Each connection writes its own part.
struct Receiver {
    stop: Arc<Mutex<Option<std::time::Instant>>>,
    thread: std::thread::JoinHandle<()>,
}

static RECEIVERS: std::sync::Mutex<Vec<Receiver>> = std::sync::Mutex::new(Vec::new());

fn receivers() -> std::sync::MutexGuard<'static, Vec<Receiver>> {
    RECEIVERS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// The file for the n-th connection: the first is `file` itself.
fn part_path(file: &Path, n: usize) -> PathBuf {
    if n <= 1 {
        return file.to_path_buf();
    }
    let stem = file.file_stem().unwrap_or_default().to_string_lossy();
    let ext = file.extension().unwrap_or_default().to_string_lossy();
    file.with_file_name(format!("{stem}-part{n}.{ext}"))
}

/// After the receiver stops: the biggest part (the longest connection) ends
/// up as `file`, the one the test checks; the other parts are removed.
fn keep_biggest(file: &Path, parts: usize) {
    let size = |p: &Path| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let best = (1..=parts)
        .map(|n| part_path(file, n))
        .max_by_key(|p| size(p))
        .unwrap_or_else(|| file.to_path_buf());
    if best != file && size(&best) > size(file) {
        let _ = std::fs::rename(&best, file);
    }
    for n in 2..=parts {
        let _ = std::fs::remove_file(part_path(file, n));
    }
}

fn start_receiver(ffmpeg: PathBuf, port: u16, file: PathBuf) -> Result<Receiver, String> {
    let spawn = move |out: &Path| {
        crate::capture::quiet(&ffmpeg)
            .args(te::receiver_args(port, out))
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
    };
    let mut child = spawn(&file).map_err(|e| format!("The test receiver could not start: {e}"))?;
    let stop: Arc<Mutex<Option<std::time::Instant>>> = Arc::new(Mutex::new(None));
    let flag = stop.clone();
    let thread = std::thread::spawn(move || {
        let mut parts = 1;
        loop {
            let deadline = *flag
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let exited = matches!(child.try_wait(), Ok(Some(_)));
            match deadline {
                // Stopping: let FFmpeg finish its file, up to the deadline.
                Some(d) => {
                    // Still waiting for a connection that never came: nothing to finish.
                    let idle = !part_path(&file, parts).exists();
                    if !exited && (idle || std::time::Instant::now() >= d) {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                    if exited || idle || std::time::Instant::now() >= d {
                        break;
                    }
                }
                // The stream ended (or dropped): listen again for the next connection.
                None if exited => {
                    parts += 1;
                    match spawn(&part_path(&file, parts)) {
                        Ok(c) => child = c,
                        Err(_) => break,
                    }
                }
                None => {}
            }
            std::thread::sleep(std::time::Duration::from_millis(200));
        }
        keep_biggest(&file, parts);
    });
    Ok(Receiver { stop, thread })
}

/// A local stream receiver: where Lumora streams to, and where it keeps what it got.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiverInfo {
    pub port: u16,
    pub file: String,
    pub vertical: bool,
}

/// Starts local RTMP receivers (one, plus one for the vertical version) with
/// FFmpeg and points the test's destinations at them, so Lumora's real
/// streaming path runs end to end without anything leaving this computer.
#[tauri::command]
pub fn test_event_receivers(
    folder: String,
    vertical: bool,
    state: State<'_, AppState>,
) -> Result<Vec<ReceiverInfo>, String> {
    let folder = test_folder(&folder)?;
    let ffmpeg = state.ffmpeg.clone().ok_or("FFmpeg was not found")?;
    stop_receivers(std::time::Duration::ZERO);
    let mut out = Vec::new();
    let mut destinations = Vec::new();
    for v in if vertical {
        vec![false, true]
    } else {
        vec![false]
    } {
        let port = te::free_port()?;
        let file = folder.join(if v {
            "received-vertical.flv"
        } else {
            "received.flv"
        });
        receivers().push(start_receiver(ffmpeg.clone(), port, file.clone())?);
        let (url, key) = te::receiver_url(port);
        destinations.push(Destination {
            id: format!("lumora-test-{port}"),
            name: if v {
                "Test receiver (vertical)"
            } else {
                "Test receiver"
            }
            .to_owned(),
            url,
            key,
            enabled: true,
            vertical: v,
            captions_url: String::new(),
            video_kbps: None,
            quality: None,
            backup_url: String::new(),
            account: None,
        });
        out.push(ReceiverInfo {
            port,
            file: file.to_string_lossy().into_owned(),
            vertical: v,
        });
    }
    // Give the receivers a moment to listen before anything connects.
    std::thread::sleep(std::time::Duration::from_millis(600));
    let settings = state.capture.settings();
    state.capture.set_settings(CaptureSettings {
        destinations,
        ..settings
    });
    Ok(out)
}

/// Waits (up to `wait`) for the receivers to finish their files, then stops them.
fn stop_receivers(wait: std::time::Duration) {
    let deadline = std::time::Instant::now() + wait;
    let all = std::mem::take(&mut *receivers());
    for r in &all {
        *r.stop
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(deadline);
    }
    for r in all {
        let _ = r.thread.join();
    }
}

/// Stops the receivers (after the stream has ended) and points the test's
/// destinations back at nowhere.
#[tauri::command]
pub async fn test_event_stop_receivers(state: State<'_, AppState>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| stop_receivers(std::time::Duration::from_secs(10)))
        .await
        .map_err(|e| e.to_string())?;
    if let Some(folder) = state.capture.settings().folder {
        let own = te::read_marker(&state.dir)
            .and_then(|m| from_marker(&m))
            .map(|(_, s)| s)
            .unwrap_or_default();
        state
            .capture
            .set_settings(test_settings(&own, Path::new(&folder)));
    }
    Ok(())
}

/// Checks the person's own destinations: stream key there, server answers.
/// Nothing is streamed to them.
#[tauri::command]
pub async fn test_event_preflight(state: State<'_, AppState>) -> Result<Vec<te::Reach>, String> {
    let own = te::read_marker(&state.dir)
        .and_then(|m| from_marker(&m))
        .map_or_else(|| state.capture.settings(), |(_, s)| s);
    let list: Vec<(String, String, String)> = own
        .destinations
        .iter()
        .filter(|d| d.enabled && !d.url.trim().is_empty())
        .map(|d| (d.name.clone(), d.url.clone(), d.key.clone()))
        .collect();
    tauri::async_runtime::spawn_blocking(move || {
        list.iter().map(|(n, u, k)| te::reach(n, u, k)).collect()
    })
    .await
    .map_err(|e| e.to_string())
}

/// The person chose (and confirmed) a short test to one of their own
/// destinations: only that one is streamed to (never the vertical ones).
#[tauri::command]
pub fn test_event_real_destination(
    id: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let (_, own) = te::read_marker(&state.dir)
        .and_then(|m| from_marker(&m))
        .ok_or("No test event is running")?;
    let d = own
        .destinations
        .into_iter()
        .find(|d| d.id == id)
        .ok_or("That destination was not found")?;
    let name = d.name.clone();
    let settings = state.capture.settings();
    state.capture.set_settings(CaptureSettings {
        destinations: vec![Destination {
            vertical: false,
            enabled: true,
            captions_url: String::new(),
            video_kbps: None,
            ..d
        }],
        ..settings
    });
    Ok(name)
}

// ----- output windows -----

/// How the output windows were set out.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Arranged {
    /// Extra displays connected (besides the main one).
    pub extra_displays: usize,
    /// Each window: its label and whether it is full screen on its own display.
    pub windows: Vec<(String, bool)>,
}

/// Where the n-th small test window goes on the main display (640×360, tiled
/// from the right edge so the control window's left side stays clear).
pub fn tile(n: usize, display: (i32, i32, u32, u32)) -> (i32, i32) {
    const TW: i32 = 640;
    const TH: i32 = 360;
    let (x, y, w, h) = display;
    let w = i32::try_from(w).unwrap_or(i32::MAX);
    let h = i32::try_from(h).unwrap_or(i32::MAX);
    let cols = (w / TW).max(1);
    let n = i32::try_from(n).unwrap_or(0);
    let (col, row) = (n % cols, n / cols);
    let px = x + w - (col + 1) * TW;
    let py = y + 40 + row * TH;
    (px.max(x), py.min((y + h - TH).max(y)))
}

/// Sets out the open output windows: those placed full screen on their own
/// display stay; the others become small windows tiled on the main display.
#[tauri::command]
pub async fn test_event_arrange_outputs(app: tauri::AppHandle) -> Arranged {
    let displays = crate::outputs::displays(&app);
    let main = displays
        .iter()
        .find(|d| d.primary)
        .or_else(|| displays.first())
        .map_or((0, 0, 1920, 1080), |d| (d.x, d.y, d.width, d.height));
    let mut labels: Vec<String> = lumora_engine::ScreenId::ALL
        .iter()
        .map(|s| crate::outputs::label(*s))
        .collect();
    labels.push(crate::outputs::MULTIVIEW.to_owned());
    let mut windows = Vec::new();
    let mut n = 0;
    for label in labels {
        let Some(w) = app.get_webview_window(&label) else {
            continue;
        };
        let full = w.is_fullscreen().unwrap_or(false);
        if !full {
            let (x, y) = tile(n, main);
            n += 1;
            let _ = w.set_size(tauri::PhysicalSize::new(640, 360));
            let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        }
        windows.push((label, full));
    }
    // Settings → Engine → Unified (beta): its screens are the engine's own
    // windows; the ones not on a screen of their own are set out the same way.
    if let (Some(live), Some(state)) = (
        app.try_state::<crate::live::Live>(),
        app.try_state::<AppState>(),
    ) {
        let show = lock(&state).show().clone();
        let ids: Vec<String> = displays.iter().map(|d| d.id.clone()).collect();
        let on_own = |id: &Option<String>| id.as_ref().is_some_and(|id| ids.contains(id));
        let mut spots = Vec::new();
        for screen in live.open_screens() {
            let label = crate::outputs::label(screen);
            if windows.iter().any(|(l, _)| *l == label) {
                continue;
            }
            let full = on_own(show.settings.displays.get(screen));
            if !full {
                let (x, y) = tile(n, main);
                n += 1;
                spots.push((crate::live::screen_spot_name(screen), (x, y, 640, 360)));
            }
            windows.push((label, full));
        }
        if live.multiview_open() && !windows.iter().any(|(l, _)| l == crate::outputs::MULTIVIEW) {
            let full = on_own(&show.settings.multiview.display);
            if !full {
                let (x, y) = tile(n, main);
                spots.push(("multiview", (x, y, 640, 360)));
            }
            windows.push((crate::outputs::MULTIVIEW.to_owned(), full));
        }
        if !spots.is_empty() {
            crate::live::set_window_spots(&spots);
            live.replace_windows(&app, &show);
        }
    }
    Arranged {
        extra_displays: displays.len().saturating_sub(1),
        windows,
    }
}

/// Puts an output window full screen (or back), to check full screen works.
#[tauri::command]
pub async fn test_event_fullscreen(
    label: String,
    on: bool,
    app: tauri::AppHandle,
) -> Result<bool, String> {
    if !label.starts_with("output-") {
        return Err("Not an output window".to_owned());
    }
    let w = app
        .get_webview_window(&label)
        .ok_or("That output is not open")?;
    w.set_fullscreen(on).map_err(|e| e.to_string())?;
    std::thread::sleep(std::time::Duration::from_millis(400));
    w.is_fullscreen().map_err(|e| e.to_string())
}

/// This computer, for the report.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub os: String,
    pub arch: String,
    pub cpu: String,
    pub cores: usize,
    pub mem_total_mb: u64,
    pub ffmpeg: bool,
}

#[tauri::command]
pub fn test_event_system(state: State<'_, AppState>) -> SystemInfo {
    use sysinfo::{CpuRefreshKind, MemoryRefreshKind, RefreshKind, System};
    let sys = System::new_with_specifics(
        RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::nothing())
            .with_memory(MemoryRefreshKind::nothing().with_ram()),
    );
    SystemInfo {
        os: System::long_os_version().unwrap_or_else(|| std::env::consts::OS.to_owned()),
        arch: std::env::consts::ARCH.to_owned(),
        cpu: sys
            .cpus()
            .first()
            .map(|c| c.brand().trim().to_owned())
            .unwrap_or_default(),
        cores: sys.cpus().len(),
        mem_total_mb: sys.total_memory() / 1024 / 1024,
        ffmpeg: state.ffmpeg.is_some(),
    }
}

fn reports_folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let docs = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    Ok(docs.join("Lumora").join("Test reports"))
}

/// Saves the report (Markdown and JSON) in Documents/Lumora/Test reports.
#[tauri::command]
pub fn test_event_save_report(
    name: String,
    markdown: String,
    json: String,
    app: tauri::AppHandle,
) -> Result<Saved, String> {
    te::save_report(&reports_folder(&app)?, &name, &markdown, &json)
}

/// Opens a saved report, or shows it in its folder.
#[tauri::command]
pub fn test_event_open_report(
    path: String,
    reveal: bool,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let folder = reports_folder(&app)?;
    let p = PathBuf::from(&path);
    // A report, or its screen recording folder and stills.
    let inside = p.starts_with(&folder)
        && p != folder
        && !p
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir));
    if !inside {
        return Err("Not a test report".to_owned());
    }
    let mut cmd = open_command(&p, reveal);
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the report: {e}"))
}

#[cfg(windows)]
fn open_command(p: &Path, reveal: bool) -> std::process::Command {
    let mut c = std::process::Command::new("explorer");
    if reveal {
        c.arg(format!("/select,{}", p.display()));
    } else {
        c.arg(p);
    }
    c
}

#[cfg(target_os = "macos")]
fn open_command(p: &Path, reveal: bool) -> std::process::Command {
    let mut c = std::process::Command::new("open");
    if reveal {
        c.arg("-R");
    }
    c.arg(p);
    c
}

#[cfg(not(any(windows, target_os = "macos")))]
fn open_command(p: &Path, reveal: bool) -> std::process::Command {
    let mut c = std::process::Command::new("xdg-open");
    c.arg(if reveal { p.parent().unwrap_or(p) } else { p });
    c
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stream_that_reconnected_keeps_its_longest_part() {
        let dir = std::env::temp_dir().join(format!("lumora-te-parts-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("received.flv");
        std::fs::write(&file, b"short").unwrap();
        std::fs::write(part_path(&file, 2), b"the longer connection").unwrap();
        std::fs::write(part_path(&file, 3), b"x").unwrap();
        assert_eq!(part_path(&file, 2), dir.join("received-part2.flv"));
        keep_biggest(&file, 3);
        assert_eq!(std::fs::read(&file).unwrap(), b"the longer connection");
        assert!(!part_path(&file, 2).exists() && !part_path(&file, 3).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_test_destination_left_in_the_settings_is_taken_out() {
        let own = CaptureSettings {
            destinations: vec![Destination {
                id: "yt".into(),
                url: "rtmp://a.rtmp.youtube.com/live2".into(),
                ..Destination::default()
            }],
            ..CaptureSettings::default()
        };
        let leaked = test_settings(&own, Path::new("/rec/x"));
        assert!(without_test_sinks(leaked).destinations.is_empty());
        let kept = without_test_sinks(own);
        assert_eq!(kept.destinations.len(), 1);
        assert_eq!(kept.destinations[0].id, "yt");
    }

    #[test]
    fn the_test_never_reaches_real_destinations() {
        let own = CaptureSettings {
            ndi: true,
            video_kbps: 9000,
            destinations: vec![
                Destination {
                    id: "yt".into(),
                    url: "rtmp://a.rtmp.youtube.com/live2".into(),
                    key: "secret".into(),
                    ..Destination::default()
                },
                Destination {
                    id: "tt".into(),
                    url: "rtmp://tiktok".into(),
                    key: "k2".into(),
                    vertical: true,
                    ..Destination::default()
                },
            ],
            ..CaptureSettings::default()
        };
        let t = test_settings(&own, Path::new("/rec/lumora-test-event-1"));
        assert_eq!(t.folder.as_deref(), Some("/rec/lumora-test-event-1"));
        assert!(!t.ndi);
        assert_eq!(t.video_kbps, 9000);
        assert_eq!(t.destinations.len(), 2);
        assert!(t
            .destinations
            .iter()
            .all(|d| d.url == LOCAL_SINK && d.key.is_empty()));
        assert!(t.destinations.iter().any(|d| d.vertical));
        let plain = test_settings(&CaptureSettings::default(), Path::new("x"));
        assert_eq!(plain.destinations.len(), 1);
        assert!(!plain.destinations[0].vertical);
    }

    #[test]
    fn the_test_show_keeps_this_computers_settings_and_the_marker_round_trips() {
        let mut own = Show::default();
        own.event.name = "Gala".into();
        own.settings.fade_to_black_ms = 4321;
        let t = test_show(&own);
        assert_eq!(t.event.name, "Lumora test event");
        assert!(t.event.set_up);
        assert_eq!(t.settings.fade_to_black_ms, 4321);
        let m = Marker {
            version: 1,
            started_at: 1,
            show: save_json(&own),
            capture: serde_json::to_value(CaptureSettings::default()).unwrap(),
            folder: None,
        };
        let (back, settings) = from_marker(&m).unwrap();
        assert_eq!(back, own);
        assert_eq!(settings, CaptureSettings::default());
        let broken = Marker {
            show: "nope".into(),
            ..m
        };
        assert!(from_marker(&broken).is_none());
    }

    #[test]
    fn every_connected_screen_gets_an_output_in_the_test() {
        let extra = vec!["P1".to_owned(), "P2".to_owned(), "P3".to_owned()];
        let mut show = Show::default();
        // Back already has P2; Monitor's screen is not connected.
        *show
            .settings
            .displays
            .get_mut(lumora_engine::ScreenId::Back) = Some("P2".into());
        *show
            .settings
            .displays
            .get_mut(lumora_engine::ScreenId::Monitor) = Some("gone".into());
        fill_displays(&mut show, &extra);
        let d = |s| show.settings.displays.get(s).clone();
        assert_eq!(d(lumora_engine::ScreenId::Live).as_deref(), Some("P1"));
        assert_eq!(d(lumora_engine::ScreenId::Back).as_deref(), Some("P2"));
        assert_eq!(d(lumora_engine::ScreenId::Monitor).as_deref(), Some("P3"));
        // No screen left for the multiview: it stays a window.
        assert_eq!(show.settings.multiview.display, None);
        // No extra screens: nothing changes.
        let mut plain = Show::default();
        fill_displays(&mut plain, &[]);
        assert_eq!(
            plain.settings.displays.get(lumora_engine::ScreenId::Live),
            &None
        );
    }

    #[test]
    fn small_windows_tile_on_the_main_display() {
        let d = (0, 0, 1920, 1080);
        assert_eq!(tile(0, d), (1280, 40));
        assert_eq!(tile(1, d), (640, 40));
        assert_eq!(tile(3, d), (1280, 400));
        // A small display: never off its left or bottom edge.
        let small = (100, 0, 600, 300);
        let (x, y) = tile(5, small);
        assert!(x >= 100 && y >= 0);
    }

    #[test]
    fn a_cut_short_test_is_put_back_at_start() {
        let dir = std::env::temp_dir().join(format!("lumora-te-start-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let folder = te::new_folder(&dir).unwrap();
        let mut own = Show::default();
        own.event.name = "Wedding".into();
        let own_settings = CaptureSettings {
            video_kbps: 7777,
            ..CaptureSettings::default()
        };
        te::write_marker(
            &dir,
            &Marker {
                version: 1,
                started_at: 1,
                show: save_json(&own),
                capture: serde_json::to_value(&own_settings).unwrap(),
                folder: Some(folder.to_string_lossy().into_owned()),
            },
        )
        .unwrap();
        let capture = crate::capture::Capture::new(None, dir.clone(), None, |_| {});
        capture.set_settings(test_settings(&own_settings, &folder));
        let mut show = test_show(&own);
        restore_at_start(&dir, &mut show, &capture);
        assert_eq!(show, own);
        assert_eq!(capture.settings(), own_settings);
        assert!(te::read_marker(&dir).is_none());
        assert!(!folder.exists());
        assert!(test_event_restored_at_start());
        let _ = std::fs::remove_dir_all(dir);
    }
}

/// What one zip for help holds: Lumora's log, the newest test reports and
/// the newest test's screen recording (when not too big to send).
const GATHER_REPORTS: usize = 6;
const GATHER_VIDEO_MAX: u64 = 3_000_000_000;

/// Puts the files to send for help in one zip at `out`; the names put in.
fn gather_into(app_dir: &Path, reports: &Path, out: &Path) -> Result<Vec<String>, String> {
    use std::io::Write;
    let newest = |want_dir: bool| -> Vec<(std::time::SystemTime, PathBuf)> {
        let mut v: Vec<_> = std::fs::read_dir(reports)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let m = e.metadata().ok()?;
                (m.is_dir() == want_dir).then_some(())?;
                Some((m.modified().ok()?, e.path()))
            })
            .collect();
        v.sort_by_key(|x| std::cmp::Reverse(x.0));
        v
    };
    let mut files: Vec<(String, PathBuf)> = Vec::new();
    for name in [crate::rustlog::FILE, crate::rustlog::OLD_FILE] {
        let p = app_dir.join(name);
        if p.is_file() {
            files.push((name.to_owned(), p));
        }
    }
    for (_, p) in newest(false)
        .into_iter()
        .filter(|(_, p)| p.extension().is_some_and(|x| x == "md" || x == "json"))
        .take(GATHER_REPORTS)
    {
        if let Some(n) = p.file_name().and_then(|n| n.to_str()) {
            files.push((n.to_owned(), p.clone()));
        }
    }
    if let Some((_, dir)) = newest(true).into_iter().find(|(_, p)| {
        p.file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(" screen"))
    }) {
        let video = dir.join("screen.mp4");
        if std::fs::metadata(&video).is_ok_and(|m| m.len() <= GATHER_VIDEO_MAX) {
            files.push(("screen.mp4".to_owned(), video));
        }
    }
    if files.is_empty() {
        return Err("There are no test files yet. Run a test event first.".to_owned());
    }
    let part = out.with_extension("zip.part");
    let made = (|| -> Result<(), Box<dyn std::error::Error>> {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&part)?);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Stored)
            .large_file(true);
        for (name, path) in &files {
            zip.start_file(name.as_str(), opts)?;
            std::io::copy(&mut std::fs::File::open(path)?, &mut zip)?;
        }
        zip.finish()?.flush()?;
        Ok(())
    })();
    if let Err(e) = made {
        let _ = std::fs::remove_file(&part);
        return Err(format!("The files could not be put together: {e}"));
    }
    std::fs::rename(&part, out).map_err(|e| format!("The files could not be saved: {e}"))?;
    Ok(files.into_iter().map(|(n, _)| n).collect())
}

/// Everything to send for help after a test, in one zip on the Desktop,
/// shown in its folder.
#[tauri::command]
pub async fn test_event_gather_files(app: tauri::AppHandle) -> Result<String, String> {
    let reports = reports_folder(&app)?;
    let app_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let desktop = app.path().desktop_dir().unwrap_or_else(|_| reports.clone());
    let out = desktop.join("Lumora files for help.zip");
    let out2 = out.clone();
    tauri::async_runtime::spawn_blocking(move || gather_into(&app_dir, &reports, &out2))
        .await
        .map_err(|e| e.to_string())??;
    let _ = open_command(&out, true).spawn();
    Ok(out.display().to_string())
}

#[cfg(test)]
mod gather_tests {
    use super::*;

    #[test]
    fn one_zip_holds_the_log_the_newest_reports_and_the_screen() {
        let base = std::env::temp_dir().join(format!("lumora-gather-{}", std::process::id()));
        let (app, reports) = (base.join("app"), base.join("reports"));
        std::fs::create_dir_all(reports.join("Test A screen")).unwrap();
        std::fs::create_dir_all(&app).unwrap();
        std::fs::write(app.join(crate::rustlog::FILE), "lumora: started").unwrap();
        std::fs::write(reports.join("Test A (cut short).md"), "# cut short").unwrap();
        std::fs::write(reports.join("Test A screen").join("screen.mp4"), b"video").unwrap();
        let out = base.join("help.zip");
        let names = gather_into(&app, &reports, &out).unwrap();
        assert_eq!(
            names,
            ["lumora-log.txt", "Test A (cut short).md", "screen.mp4"]
        );
        let mut z = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        assert_eq!(z.len(), 3);
        let mut s = String::new();
        std::io::Read::read_to_string(&mut z.by_name("lumora-log.txt").unwrap(), &mut s).unwrap();
        assert_eq!(s, "lumora: started");
        // Nothing yet: said plainly.
        let empty = base.join("empty");
        std::fs::create_dir_all(&empty).unwrap();
        assert!(gather_into(&empty, &empty, &base.join("x.zip")).is_err());
        let _ = std::fs::remove_dir_all(base);
    }
}
