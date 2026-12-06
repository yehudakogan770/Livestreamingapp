//! Settings → Engine: the Standard engine (every window draws its own copy
//! in its WebView: the default) or the Unified engine (beta,
//! `crates/live-engine`): one engine that opens each camera once, draws each
//! screen once on the GPU and feeds the outputs from there. See
//! `docs/ENGINE.md`.
//!
//! In Unified mode:
//! - the Live, Back and Monitor screens' output windows are the engine's own
//!   native windows (the Monitor's words are drawn by the Live Screen's
//!   overlay renderer);
//! - each engine screen's graphics (titles, lower thirds, countdowns…) are
//!   drawn by a hidden overlay renderer window (`overlay-live`,
//!   `overlay-back`: `app/src/engine/overlayRenderer.ts`) that sends what
//!   changed (`live_engine_graphics`) — also the Next previews' graphics
//!   while they are seen, the multiview's and the Monitor's words and the
//!   captions written into the stream (`live_engine_renderer_wants`);
//! - background removal, blur behind people and auto-framing run the web's
//!   person-finding models in a hidden vision worker (`overlay-vision`,
//!   `live_engine_vision_frames` / `live_engine_vision_result`), opened only
//!   while an input uses them;
//! - instant replay keeps the last minute of the engine's Live Screen as
//!   hardware-encoded pieces on disk (`live_engine_replay_*`);
//! - the control window's camera pictures are the engine's small previews
//!   (`live_engine_preview`), so the WebView never opens a camera itself;
//! - each input's health comes from the engine (`live_engine_health`), for
//!   the backup lineup;
//! - recordings and streams are encoded from the engine's own picture of the
//!   Live Screen, with the control window's sound mix sent here as PCM
//!   (`live_engine_capture_start`, `live_engine_audio`): the control window
//!   opens no camera for them; each camera's ISO file comes from the
//!   engine's frames of it;
//! - "Test the engine's recording" sends ten seconds of the Live Screen
//!   through the engine's encoder feed into the normal recording code.
//!
//! The choice is kept in `live-engine.json` in the app's data folder.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use live_engine::audio::AudioBus;
use live_engine::encoder::{EncoderFeed, FeedArgs, PcmChunk};
use live_engine::engine::{Config, DefaultFactory, Runner, Stats};
use live_engine::feeds::{FeedSource, FeedSpec, MakeFeed};
use live_engine::present::Placement;
use live_engine::source::SourceState;
use lumora_engine::{ScreenId, Show};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::capture::Kind;
use crate::encode::{self, Codec, Rate, VideoEncode};
use crate::store::write_file_atomic;

const FILE: &str = "live-engine.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    #[default]
    Standard,
    Unified,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    mode: Mode,
    options: EngineOptions,
}

/// Settings → Engine: the unified engine's graphics card, and how each
/// output window shows (see `crates/live-engine/src/adapters.rs` and HDR in
/// `present.rs`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EngineOptions {
    /// The graphics card's key; None: the high-performance one (automatic).
    pub adapter: Option<String>,
    /// Outputs (`live`, `back`, `monitor`, `multiview`) presented by the card
    /// their display hangs off (the engine copies the picture across).
    pub own_card: Vec<String>,
    /// Outputs shown in HDR10 when their display shows HDR.
    pub hdr: Vec<String>,
    /// SDR white in HDR outputs, in nits.
    pub sdr_white: u32,
}

impl Default for EngineOptions {
    fn default() -> Self {
        EngineOptions {
            adapter: None,
            own_card: Vec::new(),
            hdr: Vec::new(),
            sdr_white: live_engine::gpu::SDR_WHITE_NITS,
        }
    }
}

/// A window's place: x, y, width, height (physical pixels).
pub type Spot = (i32, i32, u32, u32);

/// Where each engine window goes when it is not on a screen of its own, set
/// by the test event to tile them (empty: each screen's usual spot).
static WINDOW_SPOTS: Mutex<Vec<(String, Spot)>> = Mutex::new(Vec::new());

/// Set (or, with none, clear) the windows' spots. Takes effect when they are next placed.
pub fn set_window_spots(spots: &[(&str, Spot)]) {
    *WINDOW_SPOTS.lock().unwrap_or_else(PoisonError::into_inner) =
        spots.iter().map(|(n, r)| ((*n).to_owned(), *r)).collect();
}

/// The engine's name for a screen's window (as `window_spot` knows it).
pub fn screen_spot_name(screen: ScreenId) -> &'static str {
    live_engine::engine::screen_name(screen)
}

/// Where window `name` goes when it is not on a screen of its own: each
/// screen a little further down and right, so none hides another.
fn window_spot(name: &str) -> (i32, i32, u32, u32) {
    if let Some((_, r)) = WINDOW_SPOTS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .iter()
        .find(|(n, _)| n == name)
    {
        return *r;
    }
    let i = ["live", "back", "monitor", "multiview"]
        .iter()
        .position(|n| *n == name)
        .unwrap_or(0);
    let step = i32::try_from(i).unwrap_or(0) * 60;
    (120 + step, 120 + step, 960, 540)
}

impl EngineOptions {
    /// How output `name`'s window is placed: on `display`, with `title`.
    fn placement(
        &self,
        name: &str,
        display: Option<(i32, i32, u32, u32)>,
        title: String,
    ) -> Placement {
        Placement {
            display,
            window: window_spot(name),
            title,
            own_card: self.own_card.iter().any(|o| o == name),
            hdr_white: self
                .hdr
                .iter()
                .any(|o| o == name)
                .then_some(self.sdr_white.clamp(80, 1000)),
        }
    }
}

#[derive(Default)]
struct Inner {
    mode: Mode,
    options: EngineOptions,
    runner: Option<Arc<Runner>>,
    error: Option<String>,
    /// Screens shown in the engine's own windows.
    native: Vec<ScreenId>,
    /// Engine windows the crew made fill the main display (no display chosen).
    full: Vec<ScreenId>,
    /// Recordings and streams the engine encodes, with their ISO files.
    captures: std::collections::HashMap<u64, Vec<u64>>,
    /// The engine shows the multiview in its own window (on this display: None, a window).
    multiview: Option<Option<String>>,
    /// An input uses background removal, blur behind people or auto-framing:
    /// the vision worker (`overlay-vision`) runs the person-finding models.
    vision: bool,
    /// Instant replay: the ring of pieces the engine's replay feed writes.
    replay: Option<Arc<Mutex<live_engine::replay::Ring>>>,
    /// Counts replays started (an old one's encoder stopping leaves a new one alone).
    replay_generation: u64,
}

pub struct Live {
    file: PathBuf,
    ffmpeg: Option<PathBuf>,
    /// Stream, web page, screen-capture and guest inputs' pictures (`browser.rs`'s store).
    pictures: Option<Arc<dyn live_engine::source::EncodedFrames>>,
    inner: Mutex<Inner>,
    /// The control window's sound mixes, to the engine's encoders.
    audio: Arc<AudioBus>,
}

fn lock(m: &Mutex<Inner>) -> MutexGuard<'_, Inner> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The size and rate every engine screen is drawn at.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct Size {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
}

/// What the Engine settings show.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    pub mode: Mode,
    pub running: bool,
    /// The engine's screens (for the overlay renderers); None when it isn't running.
    pub size: Option<Size>,
    pub error: Option<String>,
    pub stats: Option<Stats>,
    /// The engine shows the Live and Back Screens in its own windows here (Windows).
    pub native_outputs: bool,
    pub options: EngineOptions,
}

/// One input's health, as the engine sees it.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Health {
    pub id: String,
    /// "starting", "live", "noSignal" or "failed".
    pub state: &'static str,
    pub detail: Option<String>,
    pub frames: u64,
}

/// The screens the engine draws in its own windows: Live and Back, and the
/// stage monitor (its words are the Live Screen's overlay renderer's plane `mon`).
fn native_screen(screen: ScreenId) -> bool {
    cfg!(windows) && matches!(screen, ScreenId::Live | ScreenId::Back | ScreenId::Monitor)
}

/// The hidden window that runs the person-finding models for the engine
/// (`app/src/engine/visionWorker.ts`; see `crates/live-engine/src/vision.rs`).
pub const VISION_LABEL: &str = "overlay-vision";

/// The hidden graphics renderer window of a screen.
pub fn renderer_label(screen: ScreenId) -> &'static str {
    match screen {
        ScreenId::Back => "overlay-back",
        _ => "overlay-live",
    }
}

/// The overlay renderers' web view runs its own browser process (its own data
/// folder) so it can be told never to slow down while hidden: a hidden page's
/// timers and drawing are otherwise throttled.
const RENDERER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling \
--disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

/// Open (or close) the screens' overlay renderers: the Live Screen's while
/// the engine runs (the recording and stream need its graphics too), the
/// Back Screen's while the engine shows it; and the vision worker while an
/// input uses the person-finding models.
pub fn sync_renderers(app: &AppHandle) {
    let Some(live) = app.try_state::<Live>() else {
        return;
    };
    let (running, native, vision) = {
        let inner = lock(&live.inner);
        (inner.runner.is_some(), inner.native.clone(), inner.vision)
    };
    let windows = [
        (
            renderer_label(ScreenId::Live),
            "Live Screen graphics".to_owned(),
            running,
        ),
        (
            renderer_label(ScreenId::Back),
            "Back Screen graphics".to_owned(),
            running && native.contains(&ScreenId::Back),
        ),
        (VISION_LABEL, "person finding".to_owned(), running && vision),
    ];
    for (label, what, wanted) in windows {
        let open = app.get_webview_window(label);
        match (wanted, open) {
            (true, None) => {
                let mut b = WebviewWindowBuilder::new(app, label, WebviewUrl::default())
                    .title(format!("Lumora — {what}"))
                    .visible(false)
                    .focused(false)
                    .skip_taskbar(true)
                    .inner_size(320.0, 180.0)
                    .additional_browser_args(RENDERER_ARGS);
                if let Ok(dir) = app.path().app_local_data_dir() {
                    b = b.data_directory(dir.join("overlay-webview"));
                }
                if let Err(e) = b.build() {
                    eprintln!("lumora: the {what} window could not start: {e}");
                }
            }
            (false, Some(w)) => {
                let _ = w.close();
            }
            _ => {}
        }
    }
}

impl Live {
    pub fn new(
        dir: &Path,
        ffmpeg: Option<PathBuf>,
        pictures: Option<Arc<dyn live_engine::source::EncodedFrames>>,
    ) -> Self {
        let file = dir.join(FILE);
        let saved: Saved = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Live {
            file,
            ffmpeg,
            pictures,
            inner: Mutex::new(Inner {
                mode: saved.mode,
                options: saved.options,
                ..Inner::default()
            }),
            audio: Arc::default(),
        }
    }

    pub fn mode(&self) -> Mode {
        lock(&self.inner).mode
    }

    pub(crate) fn runner(&self) -> Option<Arc<Runner>> {
        lock(&self.inner).runner.clone()
    }

    /// The running engine and FFmpeg, for feeds started elsewhere (a
    /// Blackmagic card's program out, `decklink.rs`).
    pub(crate) fn feed_parts(&self) -> Option<(Arc<Runner>, PathBuf)> {
        Some((self.runner()?, self.ffmpeg.clone()?))
    }

    /// Start the engine when Unified is chosen (at start-up and when switched on).
    fn start(&self, show: &Show) {
        let mut inner = lock(&self.inner);
        if inner.mode != Mode::Unified || inner.runner.is_some() {
            return;
        }
        let fake = std::env::var_os("LUMORA_FAKE_CAMERAS").is_some();
        let mut factory = DefaultFactory::new(self.ffmpeg.clone(), fake);
        factory.pictures = self.pictures.clone();
        let config = Config {
            adapter: inner.options.adapter.clone(),
            ..Config::default()
        };
        match Runner::start(config, Box::new(factory)) {
            Ok(r) => {
                r.set_show(show.clone());
                inner.vision = live_engine::vision::wanted(show);
                inner.runner = Some(Arc::new(r));
                inner.error = None;
                eprintln!("lumora: unified engine started");
            }
            Err(e) => {
                eprintln!("lumora: unified engine could not start: {e}");
                inner.error = Some(e);
            }
        }
    }

    /// The show changed.
    pub fn sync(&self, show: &Show) {
        if let Some(r) = self.runner() {
            r.set_show(show.clone());
        }
    }

    /// The show changed: the vision worker runs while an input uses the
    /// person-finding models (and only then).
    pub fn sync_vision(&self, app: &AppHandle, show: &Show) {
        let changed = {
            let mut inner = lock(&self.inner);
            let wanted = inner.runner.is_some() && live_engine::vision::wanted(show);
            std::mem::replace(&mut inner.vision, wanted) != wanted
        };
        if changed {
            sync_renderers(app);
        }
    }

    /// The show changed: the engine's multiview follows a new display choice.
    pub fn place_multiview(&self, app: &AppHandle, show: &Show) {
        let moved = lock(&self.inner)
            .multiview
            .as_ref()
            .is_some_and(|d| *d != show.settings.multiview.display);
        if moved {
            let _ = self.open_multiview(app, show);
        }
    }

    /// Open (or move) the multiview in the engine's own window, drawn from
    /// the same frames as the screens. False: not the engine's to show
    /// (Standard mode, not on Windows).
    ///
    /// # Errors
    /// The window could not be made.
    pub fn open_multiview(&self, app: &AppHandle, show: &Show) -> Result<bool, String> {
        let Some(r) = self.runner().filter(|_| cfg!(windows)) else {
            return Ok(false);
        };
        let wanted = show.settings.multiview.display.clone();
        let display = wanted
            .as_deref()
            .and_then(|id| {
                crate::outputs::displays(app)
                    .into_iter()
                    .find(|d| d.id == id)
            })
            .map(|d| (d.x, d.y, d.width, d.height));
        let placement = lock(&self.inner).options.placement(
            "multiview",
            display,
            "Lumora — Multiview".to_owned(),
        );
        r.set_multiview(Some(placement))?;
        lock(&self.inner).multiview = Some(wanted);
        notify(app);
        Ok(true)
    }

    /// Close the engine's multiview. False: it wasn't open.
    pub fn close_multiview(&self, app: &AppHandle) -> bool {
        let was = lock(&self.inner).multiview.take().is_some();
        if was {
            if let Some(r) = self.runner() {
                let _ = r.set_multiview(None);
            }
            notify(app);
        }
        was
    }

    /// The engine shows the multiview now.
    pub fn multiview_open(&self) -> bool {
        lock(&self.inner).multiview.is_some()
    }

    fn info(&self) -> Info {
        let inner = lock(&self.inner);
        let c = Config::default();
        Info {
            mode: inner.mode,
            running: inner.runner.is_some(),
            size: inner.runner.as_ref().map(|_| Size {
                width: c.width,
                height: c.height,
                fps: c.fps,
            }),
            error: inner.error.clone(),
            stats: inner.runner.as_ref().map(|r| r.stats()),
            native_outputs: cfg!(windows),
            options: inner.options.clone(),
        }
    }

    /// Screens open in the engine's windows.
    pub fn open_screens(&self) -> Vec<ScreenId> {
        lock(&self.inner).native.clone()
    }

    /// Place the engine's open windows again (after their spots changed).
    pub fn replace_windows(&self, app: &AppHandle, show: &Show) {
        let Some(r) = self.runner() else { return };
        for screen in self.open_screens() {
            let _ = r.set_output(screen, Some(self.placement(app, show, screen)));
        }
        if self.multiview_open() {
            let _ = self.open_multiview(app, show);
        }
    }

    /// Where a screen's window goes (its assigned display, else a window).
    fn placement(&self, app: &AppHandle, show: &Show, screen: ScreenId) -> Placement {
        let wanted = show.settings.displays.get(screen).as_deref();
        let full = lock(&self.inner).full.contains(&screen);
        let display = crate::outputs::displays(app)
            .into_iter()
            .find(|d| match wanted {
                Some(id) => d.id == id,
                // "Full screen" on a windowed output fills the main display.
                None => full && d.primary,
            })
            .map(|d| (d.x, d.y, d.width, d.height));
        lock(&self.inner).options.placement(
            live_engine::engine::screen_name(screen),
            display,
            format!("Lumora — {} output", screen.label()),
        )
    }

    /// Open (or move) a screen in the engine's own window. False: not the
    /// engine's to show (Standard mode, not on Windows).
    ///
    /// # Errors
    /// The window could not be made.
    pub fn open_output(
        &self,
        app: &AppHandle,
        show: &Show,
        screen: ScreenId,
    ) -> Result<bool, String> {
        let Some(r) = self.runner().filter(|_| native_screen(screen)) else {
            return Ok(false);
        };
        r.set_output(screen, Some(self.placement(app, show, screen)))?;
        {
            let mut inner = lock(&self.inner);
            if !inner.native.contains(&screen) {
                inner.native.push(screen);
            }
        }
        notify(app);
        sync_renderers(app);
        Ok(true)
    }

    /// Make an engine window fill the main display, or a window again.
    /// None: not the engine's window. Some(true): it fills the screen now.
    ///
    /// # Errors
    /// The window could not be moved.
    pub fn toggle_full(
        &self,
        app: &AppHandle,
        show: &Show,
        screen: ScreenId,
    ) -> Result<Option<bool>, String> {
        let now = {
            let mut inner = lock(&self.inner);
            if !inner.native.contains(&screen) {
                return Ok(None);
            }
            let now = !inner.full.contains(&screen);
            inner.full.retain(|s| *s != screen);
            if now {
                inner.full.push(screen);
            }
            now
        };
        self.open_output(app, show, screen)?;
        Ok(Some(now))
    }

    /// Close a screen's engine window. False: it wasn't one.
    pub fn close_output(&self, app: &AppHandle, screen: ScreenId) -> bool {
        let was = {
            let mut inner = lock(&self.inner);
            let was = inner.native.contains(&screen);
            inner.native.retain(|s| *s != screen);
            inner.full.retain(|s| *s != screen);
            was
        };
        if was {
            if let Some(r) = self.runner() {
                let _ = r.set_output(screen, None);
            }
            notify(app);
            sync_renderers(app);
        }
        was
    }

    /// A display choice changed: move the engine's window there.
    pub fn place(&self, app: &AppHandle, show: &Show, screen: ScreenId) {
        if self.open_screens().contains(&screen) {
            let _ = self.open_output(app, show, screen);
        }
    }
}

/// Every open output, WebView or native, to the windows that list them.
fn notify(app: &AppHandle) {
    let _ = app.emit("outputs-changed", all_open(app));
}

/// The open outputs of both kinds.
pub fn all_open(app: &AppHandle) -> Vec<ScreenId> {
    let mut v = crate::outputs::open_screens(app);
    if let Some(l) = app.try_state::<Live>() {
        for s in l.open_screens() {
            if !v.contains(&s) {
                v.push(s);
            }
        }
    }
    v
}

/// At start-up: start the engine if Unified was chosen last time.
pub fn start_saved(app: &AppHandle) {
    let (Some(l), Some(state)) = (app.try_state::<Live>(), app.try_state::<crate::AppState>())
    else {
        return;
    };
    let show = crate::lock(&state).show().clone();
    l.start(&show);
    sync_renderers(app);
}

#[tauri::command]
pub fn live_engine_info(live: State<'_, Live>) -> Info {
    live.info()
}

/// Switch engines. Open output windows move over to the chosen engine.
#[tauri::command]
pub async fn live_engine_set_mode(
    mode: Mode,
    live: State<'_, Live>,
    state: State<'_, crate::AppState>,
    app: AppHandle,
) -> Result<Info, String> {
    if live.mode() == mode {
        return Ok(live.info());
    }
    // Each engine records and streams its own way: switching in the middle would end them.
    let st = state.capture.status();
    if st.recording.is_some() || st.streaming.is_some() || st.vertical.is_some() || st.ndi.is_some()
    {
        return Err("Stop recording, streaming and NDI before switching engines.".to_owned());
    }
    let show = crate::lock(&state).show().clone();
    let options = lock(&live.inner).options.clone();
    let data = serde_json::to_string_pretty(&Saved { mode, options }).map_err(|e| e.to_string())?;
    write_file_atomic(&live.file, &data).map_err(|e| e.to_string())?;
    match mode {
        Mode::Unified => {
            lock(&live.inner).mode = Mode::Unified;
            live.start(&show);
            // The multiview and the Live and Back windows become the engine's.
            if app.get_webview_window(crate::outputs::MULTIVIEW).is_some()
                && live.runner().is_some()
            {
                let _ = crate::outputs::close_multiview(&app);
                if !matches!(live.open_multiview(&app, &show), Ok(true)) {
                    let _ = crate::outputs::open_multiview(&app, &show);
                }
            }
            for s in crate::outputs::open_screens(&app) {
                if native_screen(s) && live.runner().is_some() {
                    let _ = crate::outputs::close(&app, s);
                    if let Err(e) = live.open_output(&app, &show, s) {
                        eprintln!("lumora: unified output {s:?}: {e}");
                        let _ = crate::outputs::open(&app, &show, s);
                    }
                }
            }
        }
        Mode::Standard => {
            let reopen = live.open_screens();
            let multiview = live.multiview_open();
            let (runner, replay) = {
                let mut inner = lock(&live.inner);
                inner.mode = Mode::Standard;
                inner.native.clear();
                inner.multiview = None;
                inner.error = None;
                (inner.runner.take(), inner.replay.take())
            };
            // Instant replay was the engine's: it stops with it (turned on again, it is the WebView's).
            if let Some(ring) = replay {
                let dir = ring
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .dir
                    .clone();
                let _ = std::fs::remove_dir_all(dir);
                let _ = app.emit(
                    "live-engine-replay-lost",
                    "Instant replay stopped: the engine was switched.",
                );
            }
            // Dropping the last handle stops the engine thread (and its windows).
            drop(runner);
            for s in reopen {
                let _ = crate::outputs::open(&app, &show, s);
            }
            if multiview {
                let _ = crate::outputs::open_multiview(&app, &show);
            }
        }
    }
    notify(&app);
    sync_renderers(&app);
    let info = live.info();
    let _ = app.emit("live-engine-changed", &info);
    Ok(info)
}

/// Settings → Engine's graphics card and output choices. A new graphics card
/// starts the engine again on it (its windows reopen there; not while
/// recording or streaming); the outputs' choices apply at once.
#[tauri::command]
pub async fn live_engine_set_options(
    options: EngineOptions,
    live: State<'_, Live>,
    state: State<'_, crate::AppState>,
    app: AppHandle,
) -> Result<Info, String> {
    let before = lock(&live.inner).options.clone();
    if before == options {
        return Ok(live.info());
    }
    let new_card = before.adapter != options.adapter;
    if new_card && live.runner().is_some() {
        let st = state.capture.status();
        if st.recording.is_some()
            || st.streaming.is_some()
            || st.vertical.is_some()
            || st.ndi.is_some()
            || lock(&live.inner).replay.is_some()
        {
            return Err(
                "Stop recording, streaming, NDI and instant replay before changing the graphics card."
                    .to_owned(),
            );
        }
    }
    let mode = live.mode();
    let data = serde_json::to_string_pretty(&Saved {
        mode,
        options: options.clone(),
    })
    .map_err(|e| e.to_string())?;
    write_file_atomic(&live.file, &data).map_err(|e| e.to_string())?;
    lock(&live.inner).options = options;
    let show = crate::lock(&state).show().clone();
    let screens = live.open_screens();
    let multiview = live.multiview_open();
    if new_card && live.runner().is_some() {
        // The engine again, on the other card: its windows reopen there and
        // the graphics and person masks are sent again.
        let old = {
            let mut inner = lock(&live.inner);
            inner.native.clear();
            inner.multiview = None;
            inner.runner.take()
        };
        drop(old);
        live.start(&show);
        if let Some(r) = live.runner() {
            r.shared
                .graphics_lost
                .store(true, std::sync::atomic::Ordering::SeqCst);
            r.shared
                .vision_lost
                .store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }
    for s in screens {
        if let Err(e) = live.open_output(&app, &show, s) {
            eprintln!("lumora: unified output {s:?}: {e}");
        }
    }
    if multiview {
        let _ = live.open_multiview(&app, &show);
    }
    notify(&app);
    sync_renderers(&app);
    let info = live.info();
    let _ = app.emit("live-engine-changed", &info);
    Ok(info)
}

/// Changed graphics from a screen's overlay renderer (the wire format in
/// `crates/live-engine/src/overlay.rs`); checked before the engine takes it.
#[tauri::command]
pub fn live_engine_graphics(
    request: tauri::ipc::Request<'_>,
    live: State<'_, Live>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected bytes".to_owned());
    };
    let r = live.runner().ok_or("The unified engine is not running.")?;
    r.graphics(bytes.clone())
}

/// The newest small frames of the inputs that use the person-finding models,
/// for the vision worker (`crates/live-engine/src/vision.rs`, "LVF1"); waits
/// a moment for some to come, so the worker has each frame at once.
#[tauri::command]
pub async fn live_engine_vision_frames(
    live: State<'_, Live>,
) -> Result<tauri::ipc::Response, String> {
    let Some(r) = live.runner() else {
        return Ok(tauri::ipc::Response::new(Vec::new()));
    };
    let frames = tauri::async_runtime::spawn_blocking(move || {
        r.vision_frames(std::time::Duration::from_millis(250))
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(
        live_engine::vision::encode_frames(&frames),
    ))
}

/// What the vision worker found: masks, shots and pictures behind people ("LVR1").
#[tauri::command]
pub fn live_engine_vision_result(
    request: tauri::ipc::Request<'_>,
    live: State<'_, Live>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected bytes".to_owned());
    };
    let r = live.runner().ok_or("The unified engine is not running.")?;
    r.vision(bytes)
}

impl Live {
    /// A preview tile as JPEG (`program/live`, `next/back`, `source/<id>`), once the engine has drawn one.
    pub(crate) fn preview_jpeg(&self, key: &str) -> Option<Vec<u8>> {
        let p = self.runner()?.preview(key)?;
        let (w, h) = (u16::try_from(p.width).ok()?, u16::try_from(p.height).ok()?);
        let mut out = Vec::new();
        jpeg_encoder::Encoder::new(&mut out, 80)
            .encode(&p.rgba, w, h, jpeg_encoder::ColorType::Rgba)
            .ok()?;
        Some(out)
    }

    /// Input `id`'s small picture (control surfaces' input keys), while the
    /// unified engine runs.
    pub(crate) fn source_picture(&self, id: &str) -> Option<Vec<u8>> {
        self.preview_jpeg(&format!("source/{id}"))
    }
}

/// A preview tile as JPEG (`program/live`, `next/back`, `source/<id>`); empty when there is none yet.
#[tauri::command]
pub fn live_engine_preview(key: String, live: State<'_, Live>) -> tauri::ipc::Response {
    tauri::ipc::Response::new(live.preview_jpeg(&key).unwrap_or_default())
}

/// Each input's health as the engine sees it (the backup lineup's watch in Unified mode).
#[tauri::command]
pub fn live_engine_health(live: State<'_, Live>) -> Vec<Health> {
    let Some(r) = live.runner() else {
        return Vec::new();
    };
    r.health()
        .into_iter()
        .map(|(id, h)| {
            let (state, detail) = match h.state {
                SourceState::Starting => ("starting", None),
                SourceState::Live => ("live", None),
                SourceState::NoSignal => ("noSignal", None),
                SourceState::Failed(why) => ("failed", Some(why)),
            };
            Health {
                id: id.to_string(),
                state,
                detail,
                frames: h.frames,
            }
        })
        .collect()
}

/// Sound from the control window's sound engine (a mix tapped by an audio
/// worklet, `app/src/audio/engineTap.ts`): 16-bit stereo, the wall-clock
/// time of its first sample, its rate and its mix in the headers.
#[tauri::command]
pub fn live_engine_audio(
    request: tauri::ipc::Request<'_>,
    live: State<'_, Live>,
) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected bytes".to_owned());
    };
    let header = |k: &str| {
        request
            .headers()
            .get(k)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned)
    };
    let mix = header("mix").ok_or("no mix")?;
    let at_ms: f64 = header("at").and_then(|v| v.parse().ok()).ok_or("no time")?;
    let rate: u32 = header("rate")
        .and_then(|v| v.parse().ok())
        .ok_or("no rate")?;
    if bytes.len() % 4 != 0 || !(8_000..=192_000).contains(&rate) {
        return Err("not 16-bit stereo sound".to_owned());
    }
    live.audio.push(
        &mix,
        &PcmChunk {
            at_ms,
            rate,
            pcm: Arc::new(bytes.clone()),
        },
    );
    Ok(())
}

/// The test event's check of an engine screen (in the engine's own window, or not shown).
#[tauri::command]
pub fn live_engine_probe(
    screen: ScreenId,
    live: State<'_, Live>,
) -> Option<live_engine::engine::ScreenProbe> {
    live.runner()?.probe(screen)
}

/// What a screen's overlay renderer is asked to draw besides its screen's graphics.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RendererWants {
    /// The multiview's words (the Live Screen's renderer, while the engine shows it).
    pub multiview: Option<live_engine::multiview::Layout>,
    /// The Next preview's graphics (while the control window or the multiview shows it).
    pub next: bool,
    /// The stage monitor's words (the Live Screen's renderer, while the engine shows the Monitor).
    pub monitor: bool,
}

/// Next previews looked at within this long count as seen.
const NEXT_SEEN: std::time::Duration = std::time::Duration::from_millis(2500);

/// What `screen`'s overlay renderer draws now besides the screen's own graphics.
#[tauri::command]
pub fn live_engine_renderer_wants(screen: ScreenId, live: State<'_, Live>) -> RendererWants {
    let Some(r) = live.runner() else {
        return RendererWants {
            multiview: None,
            next: false,
            monitor: false,
        };
    };
    let multiview = live
        .multiview_open()
        .then(|| r.multiview_layout())
        .flatten();
    let in_multiview = multiview.as_ref().is_some_and(|l| {
        l.tiles.iter().any(
            |t| matches!(&t.content, live_engine::multiview::TileContent::Next(s) if *s == screen),
        )
    });
    let next = in_multiview
        || r.seen_recently(
            &live_engine::engine::PreviewId::Next(screen).key(),
            NEXT_SEEN,
        );
    let live_screen = screen == ScreenId::Live;
    RendererWants {
        multiview: multiview.filter(|_| live_screen),
        next,
        monitor: live_screen && live.open_screens().contains(&ScreenId::Monitor),
    }
}

/// The engine's multiview layout while it shows the multiview (for its
/// words, drawn by the Live Screen's overlay renderer); None otherwise.
#[tauri::command]
pub fn live_engine_multiview_layout(
    live: State<'_, Live>,
) -> Option<live_engine::multiview::Layout> {
    if !live.multiview_open() {
        return None;
    }
    live.runner()?.multiview_layout()
}

/// The mixes the engine's encoders are listening to (the control window taps only these).
#[tauri::command]
pub fn live_engine_audio_wanted(live: State<'_, Live>) -> Vec<String> {
    live.audio.wanted()
}

/// A recording, stream, vertical stream or NDI output the engine encodes.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureRequest {
    pub kind: Kind,
    pub name: String,
    #[serde(default)]
    pub rehearse: bool,
    /// The picture sent (the engine draws the screen at its own size and scales it).
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    /// The 9:16 version.
    #[serde(default)]
    pub vertical: bool,
    /// The sound: `master` (the Stream mix) or `b` (the Recording mix).
    pub mix: String,
    /// The control window's sound rate.
    pub sample_rate: u32,
    /// Each camera to its own file (recordings), but these.
    #[serde(default)]
    pub iso: bool,
    #[serde(default)]
    pub iso_skip: Vec<String>,
    pub iso_kbps: Option<u32>,
}

/// A camera's own file, made by the engine from the camera's frames.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IsoFile {
    pub id: u64,
    pub source_id: String,
    pub name: String,
    pub path: String,
}

/// What `live_engine_capture_start` started.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineCapture {
    pub running: crate::capture::Running,
    pub isos: Vec<IsoFile>,
}

/// ISO feeds are numbered apart from the sessions' own.
const ISO_FEEDS: u64 = 1 << 40;
/// The instant replay's feed.
const REPLAY_FEED: u64 = 1 << 41;

/// Keep the last minute of the engine's Live Screen (and the Stream mix's
/// sound) for instant replays: pieces of a few seconds, encoded with the
/// recordings' hardware encoder, on disk (`crates/live-engine/src/replay.rs`).
#[tauri::command]
pub async fn live_engine_replay_start(
    sample_rate: u32,
    live: State<'_, Live>,
    state: State<'_, crate::AppState>,
    app: AppHandle,
) -> Result<(), String> {
    use live_engine::replay::{container_args, keyframe_args, Ring, PIECE_S};
    let runner = live
        .runner()
        .ok_or("The unified engine is not running (Settings → Engine).")?;
    if lock(&live.inner).replay.is_some() {
        return Ok(());
    }
    let ffmpeg = live
        .ffmpeg
        .clone()
        .ok_or("FFmpeg is needed for instant replay with the unified engine.")?;
    let ring = Ring::new(&state.dir.join("replay-ring"), PIECE_S)
        .map_err(|e| format!("Could not keep replays: {e}"))?;
    let settings = state.capture.settings();
    let family = state.capture.engine_family();
    let c = Config::default();
    // As the WebView's replay buffer: 30 frames a second, 8 Mb/s.
    let ve = VideoEncode {
        family,
        codec: Codec::H264,
        rate: Rate::Cbr { kbps: 8000 },
        preset: settings.preset,
        fps: 30,
        size: None,
    };
    let mut video = encode::video_args(&ve);
    video.extend(keyframe_args(PIECE_S));
    let audio = live_engine::encoder::AudioIn {
        rate: sample_rate,
        encode: ["-c:a", "libopus", "-b:a", "160k"]
            .map(str::to_owned)
            .to_vec(),
        chunks: live.audio.subscribe("master"),
    };
    let dir = ring.dir.clone();
    let to = app.clone();
    // This replay (a newer one started meanwhile is left alone).
    let generation = {
        let mut inner = lock(&live.inner);
        inner.replay_generation += 1;
        inner.replay_generation
    };
    let on_end: live_engine::encoder::OnEnd = Box::new(move |asked, said| {
        if asked {
            return;
        }
        let said = said.unwrap_or_else(|| "it stopped".to_owned());
        eprintln!("lumora: the engine's replay encoder stopped: {said}");
        // A hardware encoder that failed isn't used again (as for recordings).
        if family.hardware() && encode::encoder_failed(&said) {
            to.state::<crate::AppState>()
                .capture
                .engine_hw_failed(family);
        }
        if let Some(l) = to.try_state::<Live>() {
            let (ring, runner) = {
                let mut inner = lock(&l.inner);
                if inner.replay_generation != generation {
                    return;
                }
                (inner.replay.take(), inner.runner.clone())
            };
            // Off everywhere: the engine lets the dead feed go and the pieces go.
            // (On its own thread: this is the encoder's, which finishing waits for.)
            std::thread::spawn(move || {
                if let Some(r) = runner {
                    drop(r.stop_feed(REPLAY_FEED));
                }
                if let Some(ring) = ring {
                    let dir = ring
                        .lock()
                        .unwrap_or_else(PoisonError::into_inner)
                        .dir
                        .clone();
                    let _ = std::fs::remove_dir_all(dir);
                }
            });
        }
        let _ = to.emit(
            "live-engine-replay-lost",
            format!("Instant replay stopped ({said})."),
        );
    });
    let make: MakeFeed = Box::new(move |shape| {
        EncoderFeed::start(
            &ffmpeg,
            FeedArgs {
                width: shape.width,
                height: shape.height,
                fps: shape.fps,
                pix_fmt: shape.pix_fmt,
                encode: video,
                container: container_args(&dir, PIECE_S),
                audio: Some(audio),
            },
            Box::new(|_| {}),
            Some(on_end),
        )
    });
    let spec = FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical: false,
            captions: false,
        },
        width: c.width,
        height: c.height,
        fps: 30,
        // A keyframe at every piece's start.
        zero_copy: zero_copy(&ve, 30 * PIECE_S),
    };
    let r = Arc::clone(&runner);
    tauri::async_runtime::spawn_blocking(move || r.start_feed(REPLAY_FEED, spec, make))
        .await
        .map_err(|e| e.to_string())??;
    let ring = Arc::new(Mutex::new(Ring {
        t0_ms: live_engine::engine::now_ms(),
        ..ring
    }));
    lock(&live.inner).replay = Some(Arc::clone(&ring));
    // Only the last minute is kept.
    let to = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(2));
        let on = to.try_state::<Live>().is_some_and(|l| {
            lock(&l.inner)
                .replay
                .as_ref()
                .is_some_and(|r| Arc::ptr_eq(r, &ring))
        });
        if !on {
            break;
        }
        ring.lock()
            .unwrap_or_else(PoisonError::into_inner)
            .prune(live_engine::engine::now_ms());
    });
    Ok(())
}

/// Stop keeping replays (the pieces kept go; replays already made stay).
#[tauri::command]
pub async fn live_engine_replay_stop(live: State<'_, Live>) -> Result<(), String> {
    let ring = lock(&live.inner).replay.take();
    if let Some(r) = live.runner() {
        tauri::async_runtime::spawn_blocking(move || r.stop_feed(REPLAY_FEED))
            .await
            .map_err(|e| e.to_string())?;
    }
    if let Some(ring) = ring {
        let dir = ring
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .dir
            .clone();
        let _ = std::fs::remove_dir_all(dir);
    }
    Ok(())
}

/// One piece of a replay, kept in the replays folder.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplayFile {
    pub path: String,
    pub duration_s: f64,
}

/// The last `seconds` of the Live Screen as pieces copied into the replays
/// folder (named `<name>-<n>.mkv`): the piece being written is finished first.
#[tauri::command]
pub async fn live_engine_replay_take(
    seconds: f64,
    name: String,
    live: State<'_, Live>,
    state: State<'_, crate::AppState>,
) -> Result<Vec<ReplayFile>, String> {
    let ring = lock(&live.inner)
        .replay
        .clone()
        .ok_or("Turn on instant replay first.")?;
    let to = state.dir.join("replays");
    let ms = (seconds.clamp(1.0, 60.0) * 1000.0) as u64;
    let now = live_engine::engine::now_ms();
    let files = tauri::async_runtime::spawn_blocking(move || {
        let ring = ring.lock().unwrap_or_else(PoisonError::into_inner);
        let wait = std::time::Duration::from_secs(u64::from(ring.piece_s) + 2);
        let pieces = ring.take(ms, now, wait);
        live_engine::replay::copy_out(&pieces, &to, &name)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("Could not keep the replay: {e}"))?;
    Ok(files
        .into_iter()
        .map(|(p, d)| ReplayFile {
            path: p.to_string_lossy().into_owned(),
            duration_s: d,
        })
        .collect())
}

/// The settings for the graphics card's encoder to take the engine's picture
/// as a texture (zero-copy, `live_engine::zerocopy`): the same encoder,
/// bitrate and speed as FFmpeg would use (`encode.rs`), a keyframe every
/// `gop` frames. None for the processor encoder (x264 reads back as before),
/// or when `LUMORA_NO_ZERO_COPY` is set.
fn zero_copy(e: &VideoEncode, gop: u32) -> Option<live_engine::zerocopy::Settings> {
    use live_engine::zerocopy::{Rate as ZRate, Settings, Speed, Vendor};
    if std::env::var_os("LUMORA_NO_ZERO_COPY").is_some() {
        return None;
    }
    let vendor = match e.family {
        encode::Family::Nvenc => Vendor::Nvidia,
        encode::Family::Qsv => Vendor::Intel,
        encode::Family::Amf => Vendor::Amd,
        encode::Family::Software => return None,
    };
    Some(Settings {
        vendor,
        hevc: e.codec == Codec::Hevc,
        rate: match e.rate {
            Rate::Cbr { kbps } => ZRate::Cbr { kbps },
            Rate::Quality { level, max_kbps } => ZRate::Quality { level, max_kbps },
        },
        speed: match e.preset {
            encode::Preset::Speed => Speed::Speed,
            encode::Preset::Balanced => Speed::Balanced,
            encode::Preset::Quality => Speed::Quality,
        },
        gop,
    })
}

/// An encoder feed from the engine into `on_chunk`, with sound from `audio` (when given).
fn engine_feed(
    ffmpeg: PathBuf,
    encode: Vec<String>,
    audio: Option<live_engine::encoder::AudioIn>,
    on_chunk: Box<dyn FnMut(Vec<u8>) + Send>,
    on_end: Option<live_engine::encoder::OnEnd>,
) -> MakeFeed {
    Box::new(move |shape| {
        EncoderFeed::start(
            &ffmpeg,
            FeedArgs {
                width: shape.width,
                height: shape.height,
                fps: shape.fps,
                pix_fmt: shape.pix_fmt,
                encode,
                container: ["-f", "matroska", "-"].map(str::to_owned).to_vec(),
                audio,
            },
            on_chunk,
            on_end,
        )
    })
}

/// Start a recording or stream whose picture (and each camera's ISO file)
/// the engine encodes, with the control window's sound mix — so the control
/// window opens no camera for it. The encoded stream goes to the same
/// recording and streaming sessions as the WebView's own encoder's would
/// (`capture.rs`): files, destinations, reconnects and backups are theirs.
#[tauri::command]
pub async fn live_engine_capture_start(
    request: CaptureRequest,
    live: State<'_, Live>,
    state: State<'_, crate::AppState>,
    app: AppHandle,
) -> Result<EngineCapture, String> {
    let runner = live
        .runner()
        .ok_or("The unified engine is not running (Settings → Engine).")?;
    let ffmpeg = live
        .ffmpeg
        .clone()
        .ok_or("FFmpeg is needed to record and stream with the unified engine.")?;
    let r = request;
    let settings = state.capture.settings();
    let mime = "video/x-matroska;codecs=avc1,opus";
    let running = state
        .capture
        .start_with(r.kind, mime, &r.name, r.rehearse)?;
    let session = running.session;
    let family = state.capture.engine_family();
    let fps = r.fps.clamp(1, 60);
    let kbps = running.source_kbps.unwrap_or(settings.video_kbps).max(500);
    let ve = VideoEncode {
        family,
        codec: Codec::H264,
        rate: Rate::Cbr { kbps },
        preset: settings.preset,
        fps,
        size: None,
    };
    let video = encode::video_args(&ve);
    let audio = live_engine::encoder::AudioIn {
        rate: r.sample_rate,
        encode: vec![
            "-c:a".to_owned(),
            "libopus".to_owned(),
            "-b:a".to_owned(),
            format!("{}k", settings.audio_kbps.clamp(64, 320)),
        ],
        chunks: live.audio.subscribe(&r.mix),
    };
    let kind = r.kind;
    let to = app.clone();
    let on_chunk = Box::new(move |chunk: Vec<u8>| {
        let _ = to.state::<crate::AppState>().capture.chunk(session, chunk);
    });
    let to = app.clone();
    let on_end: live_engine::encoder::OnEnd = Box::new(move |asked, said| {
        if asked {
            return;
        }
        let said = said.unwrap_or_else(|| "it stopped".to_owned());
        if family.hardware() && encode::encoder_failed(&said) {
            to.state::<crate::AppState>()
                .capture
                .engine_hw_failed(family);
        }
        eprintln!("lumora: the engine's {kind:?} encoder stopped: {said}");
        let _ = to.emit(
            "live-engine-feed-lost",
            serde_json::json!({
                "kind": kind,
                "session": session,
                "message": format!("The unified engine's {} encoder stopped ({said}).", family.label()),
            }),
        );
    });
    let spec = FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical: r.vertical,
            // As the Standard recorder: the stream and its vertical version carry the captions (when asked), the recording never.
            captions: matches!(r.kind, Kind::Stream | Kind::Vertical),
        },
        width: r.width.clamp(16, 7680) & !1,
        height: r.height.clamp(16, 4320) & !1,
        fps,
        zero_copy: zero_copy(&ve, fps * 2),
    };
    let make = engine_feed(ffmpeg.clone(), video, Some(audio), on_chunk, Some(on_end));
    let started = {
        let runner = Arc::clone(&runner);
        tauri::async_runtime::spawn_blocking(move || runner.start_feed(session, spec, make))
            .await
            .map_err(|e| e.to_string())?
    };
    if let Err(e) = started {
        state.capture.stop(session);
        return Err(e);
    }
    state.capture.engine_source(
        kind,
        session,
        &format!("the unified engine ({})", family.label()),
    );
    // Each camera to its own file, from the engine's own frames of it.
    let mut isos = Vec::new();
    if kind == Kind::Record && r.iso {
        let show = crate::lock(&state).show().clone();
        let iso_kbps = r.iso_kbps.unwrap_or(settings.video_kbps.min(8000)).max(500);
        for cam in &show.sources {
            if !matches!(cam.kind, lumora_engine::SourceKind::Camera { .. })
                || r.iso_skip.iter().any(|s| s == cam.id.as_str())
            {
                continue;
            }
            let Ok((id, path)) =
                state
                    .isos
                    .start(&state.capture.folder(), &r.name, &cam.name, "mkv")
            else {
                continue;
            };
            let video = encode::video_args(&VideoEncode {
                family,
                codec: Codec::H264,
                rate: Rate::Cbr { kbps: iso_kbps },
                preset: settings.preset,
                fps: 30,
                size: None,
            });
            let to = app.clone();
            let on_chunk = Box::new(move |chunk: Vec<u8>| {
                let _ = to.state::<crate::AppState>().isos.chunk(id, &chunk);
            });
            let spec = FeedSpec {
                source: FeedSource::Input(cam.id.clone()),
                width: 0,
                height: 0,
                fps: 30,
                zero_copy: None,
            };
            let make = engine_feed(ffmpeg.clone(), video, None, on_chunk, None);
            if runner.start_feed(ISO_FEEDS + id, spec, make).is_ok() {
                isos.push(IsoFile {
                    id,
                    source_id: cam.id.to_string(),
                    name: cam.name.clone(),
                    path: path.to_string_lossy().into_owned(),
                });
            } else {
                state.isos.stop(id);
            }
        }
    }
    lock(&live.inner)
        .captures
        .insert(session, isos.iter().map(|i| i.id).collect());
    let running = state
        .capture
        .status()
        .running_session(session)
        .unwrap_or(running);
    Ok(EngineCapture { running, isos })
}

/// Stop a recording or stream the engine encodes: its encoder (and its
/// cameras' ISO files) write the last of it, then the session ends.
#[tauri::command]
pub async fn live_engine_capture_stop(
    session: u64,
    live: State<'_, Live>,
    state: State<'_, crate::AppState>,
) -> Result<(), String> {
    let isos = lock(&live.inner)
        .captures
        .remove(&session)
        .unwrap_or_default();
    if let Some(runner) = live.runner() {
        let r = Arc::clone(&runner);
        let ids = isos.clone();
        tauri::async_runtime::spawn_blocking(move || {
            // All at once: each waits for its own FFmpeg.
            let mut waits = vec![{
                let r = Arc::clone(&r);
                std::thread::spawn(move || r.stop_feed(session))
            }];
            for id in ids {
                let r = Arc::clone(&r);
                waits.push(std::thread::spawn(move || r.stop_feed(ISO_FEEDS + id)));
            }
            for w in waits {
                let _ = w.join();
            }
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    for id in isos {
        state.isos.stop(id);
    }
    state.capture.stop(session);
    Ok(())
}

/// Record `seconds` of the Live Screen through the engine's encoder feed
/// into the normal recording folder (picture only: a quick check of the
/// encoder; real recordings carry the sound, see `live_engine_capture_start`).
#[tauri::command]
pub async fn live_engine_test_record(
    seconds: Option<u32>,
    live: State<'_, Live>,
    state: State<'_, crate::AppState>,
    app: AppHandle,
) -> Result<String, String> {
    let runner = live
        .runner()
        .ok_or("Turn on the unified engine first (Settings → Engine).")?;
    let ffmpeg = live
        .ffmpeg
        .clone()
        .ok_or("FFmpeg is needed for the engine's recording.")?;
    let settings = state.capture.settings();
    let family = state.capture.engine_family();
    let c = Config::default();
    let ve = VideoEncode {
        family,
        codec: Codec::H264,
        rate: Rate::Cbr { kbps: 12_000 },
        preset: settings.preset,
        fps: c.fps,
        size: None,
    };
    let encode_args = encode::video_args(&ve);
    let mime = "video/x-matroska;codecs=avc1";
    let running = state
        .capture
        .start_with(Kind::Record, mime, "Engine test", false)?;
    let session = running.session;
    let on_chunk = Box::new(move |chunk: Vec<u8>| {
        let _ = app.state::<crate::AppState>().capture.chunk(session, chunk);
    });
    let spec = FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical: false,
            captions: false,
        },
        width: c.width,
        height: c.height,
        fps: c.fps,
        zero_copy: zero_copy(&ve, c.fps * 2),
    };
    let make = engine_feed(ffmpeg, encode_args, None, on_chunk, None);
    let secs = seconds.unwrap_or(10).clamp(1, 120);
    let r = Arc::clone(&runner);
    let stats = tauri::async_runtime::spawn_blocking(move || {
        r.start_feed(session, spec, make)?;
        std::thread::sleep(std::time::Duration::from_secs(u64::from(secs)));
        // How the picture reached the encoder (zero-copy or read back, and why).
        let route = r
            .stats()
            .feeds
            .into_iter()
            .find(|f| f.id == session)
            .and_then(|f| f.route);
        Ok::<_, String>((r.stop_feed(session), route))
    })
    .await
    .map_err(|e| e.to_string())?;
    state.capture.stop(session);
    let (s, route) = stats?;
    let s = s.unwrap_or_default();
    Ok(format!(
        "Recorded {secs} s with {}, {} ({} frames, {} late){}: {}",
        family.label(),
        route.map_or_else(|| "read back".to_owned(), |r| r.path),
        s.frames_in,
        s.frames_dropped,
        s.error
            .map(|e| format!(", FFmpeg said: {e}"))
            .unwrap_or_default(),
        running.path.unwrap_or_default()
    ))
}
