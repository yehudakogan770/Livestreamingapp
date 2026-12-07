//! The phone and tablet remote: a small web server on the building's network.
//!
//! A phone opens the address (or scans the QR code), types the PIN, and gets
//! the main controls: Next / TAKE, presets, the countdown, stage messages and
//! PANIC. It changes the show through the same engine as the control window,
//! so every rule (and every safety net) is the same.
//!
//! - Off until switched on; the PIN is asked for on every request.
//! - Only show-running actions are accepted: a phone can never delete inputs,
//!   change the event or this computer's settings.
//! - Phones get each new version of the show the moment it changes
//!   (Server-Sent Events), plus the computer's clock so their countdown
//!   matches the screens to the second.
//! - Control surfaces (the Stream Deck plugin) can also start and stop the
//!   recording, the stream, rehearsal and instant replay. Those run in the
//!   control window, so the request is passed on to it; the control window
//!   then tells everyone connected what is running (`event: app`).

use std::collections::hash_map::RandomState;
use std::collections::{HashMap, HashSet, VecDeque};
use std::hash::{BuildHasher, Hasher};
use std::io::{Read, Write};
use std::net::{IpAddr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use lumora_engine::{Action, ActionError};
use serde::{Deserialize, Serialize};
use tiny_http::{Header, Method, Request, Response, Server};

use crate::speaker::{self, Access};
use crate::store::write_file_atomic;

const FILE: &str = "remote.json";
/// The port tried first; the next few are tried if it is taken.
pub const DEFAULT_PORT: u16 = 8765;
const PORTS_TO_TRY: u16 = 10;
/// Largest action a phone may send.
const MAX_BODY: u64 = 256 * 1024;
/// How often phones are told the time (and dead connections noticed).
const PING: Duration = Duration::from_secs(10);
/// Updates waiting for one phone; a phone this far behind has stopped
/// reading (asleep, out of range) and is let go, so memory never piles up.
const PHONE_QUEUE: usize = 32;

const PAGE: &str = include_str!("../remote/index.html");
const SCRIPT: &str = include_str!("../remote/remote.js");
const STYLE: &str = include_str!("../remote/remote.css");
/// Lets a phone add the remote to its home screen as an app.
const MANIFEST: &str = include_str!("../remote/manifest.webmanifest");
const ICON: &str = include_str!("../remote/icon.svg");
/// Scene names for the stage visuals (the same file the screens use).
const VOTE_PAGE: &str = include_str!("../remote/vote.html");
const BACKSTAGE_PAGE: &str = include_str!("../remote/backstage.html");
/// The speaker's slides page (see `speaker.rs`).
const SLIDES_PAGE: &str = include_str!("../remote/slides.html");
const SLIDES_SCRIPT: &str = include_str!("../remote/slides.js");
const SLIDES_CORE: &str = include_str!("../remote/slides-core.js");
const SLIDES_STYLE: &str = include_str!("../remote/slides.css");
/// Largest slide picture sent to a device.
const MAX_SLIDE_PICTURE: u64 = 40 * 1024 * 1024;
const BANKS: &str = include_str!("../../app/src/visuals/banks.json");

/// What the remote needs from the app.
pub trait Backend: Send + Sync + 'static {
    /// The show as JSON: `{"revision":…,"show":…}`.
    fn snapshot(&self) -> Option<String>;
    fn apply(&self, action: Action) -> Result<(), ActionError>;
    /// The number of phones connected changed.
    fn phones_changed(&self);
    /// Pass a recording / stream / replay request on to the control window.
    fn app_command(&self, command: AppCommand) -> Result<(), String> {
        let _ = command;
        Err("not available".to_owned())
    }
    /// A small JPEG of input `id` as the unified engine draws it (None when
    /// the Standard engine runs: the control window then hands pictures in).
    fn engine_picture(&self, id: &str) -> Option<Vec<u8>> {
        let _ = id;
        None
    }
}

/// How long after a control surface last asked for an input's picture the
/// control window keeps drawing it.
const PICTURE_WANTED: Duration = Duration::from_secs(5);
/// A picture older than this is not shown (the input stopped, or the control window).
const PICTURE_FRESH: Duration = Duration::from_secs(5);
/// Largest picture taken from the control window.
pub const MAX_PICTURE: usize = 256 * 1024;

/// Small pictures of the inputs for control surfaces (the Stream Deck's
/// input keys). The unified engine draws them itself; with the Standard
/// engine the control window draws the ones asked for lately and hands them
/// in (`Remote::put_picture`).
#[derive(Default)]
struct Pictures {
    /// Each input's newest picture (JPEG) and when it came.
    latest: HashMap<String, (Arc<Vec<u8>>, std::time::Instant)>,
    /// When each input's picture was last asked for.
    asked: HashMap<String, std::time::Instant>,
}

impl Pictures {
    fn wanted(&mut self, now: std::time::Instant) -> Vec<String> {
        self.asked
            .retain(|_, t| now.duration_since(*t) < PICTURE_WANTED);
        self.latest
            .retain(|_, (_, t)| now.duration_since(*t) < PICTURE_FRESH * 4);
        let mut ids: Vec<String> = self.asked.keys().cloned().collect();
        ids.sort();
        ids
    }

    fn fresh(&self, id: &str, now: std::time::Instant) -> Option<Arc<Vec<u8>>> {
        self.latest
            .get(id)
            .filter(|(_, t)| now.duration_since(*t) < PICTURE_FRESH)
            .map(|(p, _)| Arc::clone(p))
    }
}

/// What a control surface may ask of the control window: recording,
/// streaming, rehearsal and instant replay. Kept apart from the engine's
/// actions because these run in the control window, not in the show.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "command", rename_all = "camelCase", deny_unknown_fields)]
pub enum AppCommand {
    /// Start (`on`) or stop the recording.
    Record { on: bool },
    /// Go live (`on`) or end the stream.
    Stream { on: bool },
    /// Choose rehearsal (only before going live).
    Rehearsal { on: bool },
    /// Keep the last minute ready to replay (or stop keeping it).
    ReplayBuffer { on: bool },
    /// Replay the last few seconds into Next.
    Replay {
        seconds: u32,
        #[serde(default)]
        slow: bool,
    },
    /// Mark this moment in the recording (for editing later).
    Mark,
    /// A tap (or with `scroll`, a swipe) on a web page input's picture,
    /// passed to the page: `x`, `y` are where on it, 0 – 1.
    Page {
        id: String,
        x: f64,
        y: f64,
        #[serde(default)]
        scroll: f64,
    },
    /// Back, forward or reload a web page input.
    PageNav { id: String, how: String },
}

impl AppCommand {
    /// The longest replay: the buffer keeps one minute.
    pub const MAX_REPLAY_S: u32 = 60;

    fn valid(&self) -> bool {
        match self {
            AppCommand::Replay { seconds, .. } => (1..=Self::MAX_REPLAY_S).contains(seconds),
            AppCommand::Page { x, y, scroll, .. } => {
                (0.0..=1.0).contains(x) && (0.0..=1.0).contains(y) && scroll.is_finite()
            }
            AppCommand::PageNav { how, .. } => {
                matches!(how.as_str(), "back" | "forward" | "reload")
            }
            _ => true,
        }
    }
}

/// Remembered between starts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RemoteConfig {
    pub enabled: bool,
    pub pin: String,
    /// The audience page is also on the internet.
    pub internet: bool,
    /// The speaker's PIN (slides only), 6 digits.
    pub speaker_pin: String,
    /// Speaker control paused by the operator.
    pub speaker_locked: bool,
    /// The speaker may black out the slides.
    pub speaker_black: bool,
}

impl Default for RemoteConfig {
    fn default() -> Self {
        RemoteConfig {
            enabled: false,
            pin: new_pin(),
            internet: false,
            speaker_pin: speaker::new_speaker_pin(),
            speaker_locked: false,
            speaker_black: false,
        }
    }
}

impl RemoteConfig {
    fn rules(&self) -> speaker::Rules {
        speaker::Rules {
            locked: self.speaker_locked,
            black: self.speaker_black,
        }
    }
}

/// An address phones can open, with its QR code.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteAddress {
    pub url: String,
    /// The QR code as an SVG picture.
    pub qr: String,
    /// The audience voting page, and its QR code.
    pub vote_url: String,
    pub vote_qr: String,
    /// The speaker's slides page (short link), and a QR code that also
    /// carries the speaker PIN (scanning it connects straight away).
    pub slides_url: String,
    pub slides_qr: String,
    /// The same remote at the web's usual port, so only the numbers need
    /// typing on a phone (`192.168.1.20`); None when that port is taken.
    pub easy: Option<String>,
}

/// A device on the slides page.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlidesDevice {
    pub id: u64,
    /// "iPhone", "iPad", "Windows computer"…
    pub device: String,
    /// Connected with the speaker PIN (slides only), not the remote's.
    pub speaker: bool,
}

/// The speaker's clicker, for the control window.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeakerStatus {
    pub pin: String,
    pub locked: bool,
    pub black: bool,
    /// Devices on the slides page now.
    pub devices: Vec<SlidesDevice>,
}

/// What the control window shows about the remote.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    pub enabled: bool,
    /// Listening right now.
    pub running: bool,
    pub pin: String,
    pub port: Option<u16>,
    pub addresses: Vec<RemoteAddress>,
    pub phones: usize,
    /// Why it could not start.
    pub error: Option<String>,
    /// The audience page on the internet.
    pub internet: InternetStatus,
    /// The speaker's clicker (slides only).
    pub speaker: SpeakerStatus,
    /// The backstage chat with each guest who has one.
    pub backstage: Vec<BackstageChat>,
}

/// One line of a backstage chat.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatLine {
    /// Written by the crew (in Lumora), not the guest.
    pub crew: bool,
    pub text: String,
    /// When, in ms since 1970.
    pub at: u64,
}

/// The backstage chat with one guest.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackstageChat {
    /// The guest's private room (the same as in the guest input).
    pub room: String,
    pub lines: Vec<ChatLine>,
}

/// The most lines kept in each backstage chat (the oldest go first).
const MAX_CHAT_LINES: usize = 300;
/// The longest line, in characters.
const MAX_CHAT_TEXT: usize = 500;
/// A guest's lines at least this far apart (ms).
const CHAT_GAP_MS: u64 = 600;

/// The audience page's internet address (for phones on any network).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InternetStatus {
    /// Switched on (it may still be connecting).
    pub on: bool,
    pub phase: crate::tunnel::Phase,
    /// The audience page's address and its QR code, once connected.
    pub vote_url: Option<String>,
    pub vote_qr: Option<String>,
    /// The internet address itself (guests' backstage pages are under it).
    pub url: Option<String>,
    pub error: Option<String>,
}

/// Can a phone do this? Only running the show: nothing that adds, removes
/// or rearranges, and nothing about this computer's settings.
pub fn allowed(action: &Action) -> bool {
    // Of the visuals settings, a phone may only black them out.
    if let Action::UpdateVisuals { patch } = action {
        return *patch
            == lumora_engine::visuals::VisualsPatch {
                blackout: patch.blackout,
                ..Default::default()
            };
    }
    matches!(
        action,
        Action::SetPreview { .. }
            | Action::Take { .. }
            | Action::CutTo { .. }
            | Action::SetBlank { .. }
            | Action::FadeToBlack { .. }
            | Action::PlayNow { .. }
            | Action::Panic { .. }
            | Action::MonitorFlash
            | Action::Play { .. }
            | Action::Pause { .. }
            | Action::Seek { .. }
            | Action::SetMasterMuted { .. }
            | Action::SetBackFollowsLive { .. }
            | Action::SetBackupOn { .. }
            | Action::PickPreset { .. }
            | Action::NextPreset
            | Action::PreviousPreset
            | Action::RunSteps { .. }
            | Action::StopSteps
            | Action::RunMacro { .. }
            | Action::UpdateMonitor { .. }
            | Action::SetCountdownLength { .. }
            | Action::StartCountdown { .. }
            | Action::PauseCountdown { .. }
            | Action::ResetCountdown { .. }
            | Action::AddCountdownTime { .. }
            | Action::SetCountdownRemaining { .. }
            | Action::CountdownTo { .. }
            | Action::SetOverlayOn { .. }
            | Action::NextCue
            | Action::PauseShow { .. }
            | Action::SlideNext { .. }
            | Action::SlidePrevious { .. }
            | Action::SlideGo { .. }
            | Action::SlideBlack { .. }
            | Action::PlaylistGo { .. }
            | Action::SetSpeed { .. }
            | Action::QnaShow { .. }
            | Action::QnaOpen { .. }
            | Action::PollOpen { .. }
            | Action::ReactionsOpen { .. }
            | Action::RaffleDraw { .. }
            | Action::WallPin { .. }
            | Action::ScriptureStep { .. }
            | Action::DataStep { .. }
            | Action::SetTitlerValues { .. }
            | Action::TitlerDataStep { .. }
            | Action::PrompterRun { .. }
            | Action::PrompterJump { .. }
            | Action::PrompterSpeed { .. }
            | Action::DataRow { .. }
            | Action::TriviaAsk { .. }
            | Action::TriviaReveal { .. }
            | Action::TriviaBoard { .. }
            | Action::ScriptureGo { .. }
            | Action::ScriptureBlank { .. }
            | Action::ShowComment { comment: None, .. }
            | Action::LyricsGo { .. }
            | Action::LyricsNext { .. }
            | Action::LyricsPrevious { .. }
            | Action::LyricsBlank { .. }
            | Action::Score { .. }
            | Action::ScoreReset { .. }
            | Action::ScoreClock { .. }
            | Action::ScoreClockSet { .. }
            | Action::CreditsPlay { .. }
            | Action::CreditsRestart { .. }
            | Action::CreditsSpeed { .. }
            | Action::OverlaysOff
            | Action::PesukimNext { .. }
            | Action::PesukimSkipVideo { .. }
            | Action::PesukimBack { .. }
            | Action::PesukimAddWord { .. }
            | Action::PesukimGo { .. }
            | Action::PesukimWhole { .. }
            | Action::PesukimBlank { .. }
            | Action::VisualsScene { .. }
            | Action::VisualsStep { .. }
            | Action::VisualsTempo { .. }
            | Action::VisualsSync
            | Action::VisualsFlash
            | Action::VisualsLook { store: false, .. }
    )
}

/// A new random 4-digit PIN.
pub fn new_pin() -> String {
    let n = RandomState::new().build_hasher().finish();
    format!("{:04}", n % 10_000)
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

struct Phone {
    id: u64,
    tx: SyncSender<String>,
    /// On the slides page: sent the slides view, not the whole show.
    slides: bool,
    access: Access,
    device: &'static str,
    ip: IpAddr,
}

impl Phone {
    /// The phone remote's own page (gets the whole show and what is running).
    fn full_remote(&self) -> bool {
        !self.slides && self.access == Access::Full
    }
}

/// For one word cloud round: how many words each phone sent, and when the last came.
type WordsSent = HashMap<String, (u8, u64)>;

struct Shared {
    backend: Box<dyn Backend>,
    pin: Mutex<String>,
    /// The speaker's PIN (slides only) and what the speaker may do.
    speaker_pin: Mutex<String>,
    rules: Mutex<speaker::Rules>,
    /// Speaker devices the operator disconnected (until a new speaker PIN).
    kicked: Mutex<HashSet<IpAddr>>,
    /// Recent slide changes from each speaker device (see `speaker::click_allowed`).
    clicks: Mutex<HashMap<IpAddr, VecDeque<u64>>>,
    phones: Mutex<Vec<Phone>>,
    next_phone: Mutex<u64>,
    /// Each phone's vote in each poll round, so a phone votes once (and may change it).
    votes: Mutex<HashMap<(String, u32), HashMap<String, usize>>>,
    /// When each phone last asked a question.
    asked: Mutex<HashMap<String, u64>>,
    /// The questions each phone voted up (so a phone votes once for each).
    question_votes: Mutex<HashMap<String, HashSet<u32>>>,
    /// Words each phone sent to each word cloud round, and when the last came.
    words: Mutex<HashMap<(String, u32), WordsSent>>,
    /// The rating rounds each phone already sent a comment to.
    commented: Mutex<HashSet<(String, u32, String)>>,
    /// Inputs' small pictures for control surfaces (see `picture`).
    pictures: Mutex<Pictures>,
    /// Reactions tapped since the last batch went to the show, by input (see `react`).
    taps: Mutex<HashMap<String, Vec<u32>>>,
    /// Where photos sent to a messages wall are kept.
    photos: Option<PathBuf>,
    /// Wrong PINs, to stop anyone on the network guessing it.
    guesses: Mutex<HashMap<IpAddr, (u32, std::time::Instant)>>,
    /// Wrong PINs are answered one at a time (see `check_pin`).
    slow: Mutex<()>,
    /// When the last photos came (all phones together), so they can't fill the disk.
    photo_times: Mutex<std::collections::VecDeque<u64>>,
    /// What the control window says is running (recording, stream…), as JSON.
    app_state: Mutex<String>,
    /// The control API's token, also taken in place of the PIN (empty: none).
    api_token: Mutex<String>,
    /// The backstage chat with each guest (by the guest's private room).
    backstage: Mutex<HashMap<String, Vec<ChatLine>>>,
}

impl Shared {
    fn app_state(&self) -> serde_json::Value {
        serde_json::from_str(&lock(&self.app_state)).unwrap_or_else(|_| serde_json::json!({}))
    }
}

impl crate::control::Target for Shared {
    fn show(&self) -> Option<serde_json::Value> {
        self.backend
            .snapshot()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .map(|mut v| v["show"].take())
    }
    fn app_state(&self) -> serde_json::Value {
        Shared::app_state(self)
    }
    fn apply(&self, action: Action) -> Result<(), String> {
        self.backend
            .apply(action)
            .map_err(|e| serde_json::to_string(&e).unwrap_or_default())
    }
    fn app_command(&self, command: AppCommand) -> Result<(), String> {
        self.backend.app_command(command)
    }
}

impl Shared {
    fn phone_count(&self) -> usize {
        lock(&self.phones).len()
    }

    /// Send to every phone, forgetting the ones that have gone.
    fn send_all(&self, message: &str) {
        self.send_each(|_| Some(message.to_owned()));
    }

    /// Send each phone its own message (or nothing), forgetting the ones that have gone.
    fn send_each(&self, mut message: impl FnMut(&Phone) -> Option<String>) {
        let before;
        let after;
        {
            let mut phones = lock(&self.phones);
            before = phones.len();
            phones.retain(|p| match message(p) {
                Some(m) => p.tx.try_send(m).is_ok(),
                None => true,
            });
            after = phones.len();
        }
        if before != after {
            self.backend.phones_changed();
        }
    }

    /// Give the slides pages the show as it is now (after the operator
    /// changed what the speaker may do).
    fn push_slides(&self) {
        if !lock(&self.phones).iter().any(|p| p.slides) {
            return;
        }
        let rules = *lock(&self.rules);
        let Some(event) = self
            .backend
            .snapshot()
            .and_then(|s| slides_event(&s, rules))
        else {
            return;
        };
        self.send_each(|p| p.slides.then(|| event.clone()));
    }

    /// The devices on the slides page.
    fn slides_devices(&self) -> Vec<SlidesDevice> {
        lock(&self.phones)
            .iter()
            .filter(|p| p.slides)
            .map(|p| SlidesDevice {
                id: p.id,
                device: p.device.to_owned(),
                speaker: p.access == Access::Speaker,
            })
            .collect()
    }

    fn disconnect_all(&self) {
        self.disconnect_where(|_| true);
    }

    fn disconnect_where(&self, which: impl Fn(&Phone) -> bool) {
        let had = {
            let mut phones = lock(&self.phones);
            let before = phones.len();
            phones.retain(|p| !which(p));
            before != phones.len()
        };
        if had {
            self.backend.phones_changed();
        }
    }
}

struct Running {
    server: Arc<Server>,
    port: u16,
    /// The same remote on port 80 (the web's usual port), when it was free.
    easy: Option<Arc<Server>>,
}

/// The web's usual port: an address on it is typed without a port number.
const EASY_PORT: u16 = 80;

/// The remote. Create one with [`Remote::new`]; it starts by itself if it
/// was on last time.
pub struct Remote {
    dir: Option<PathBuf>,
    config: Mutex<RemoteConfig>,
    shared: Arc<Shared>,
    running: Mutex<Option<Running>>,
    error: Mutex<Option<String>>,
    first_port: u16,
    /// The audience-only server the internet link leads to.
    public: Mutex<Option<Running>>,
    tunnel: Arc<crate::tunnel::Tunnel>,
}

impl Remote {
    /// `dir`: where the settings are kept (`None`: not saved, for tests).
    pub fn new(dir: Option<&Path>, first_port: u16, backend: impl Backend) -> Remote {
        let config = dir
            .and_then(|d| std::fs::read_to_string(d.join(FILE)).ok())
            .and_then(|t| serde_json::from_str::<RemoteConfig>(&t).ok())
            .filter(|c| valid_pin(&c.pin))
            .map(|mut c| {
                if !speaker::valid_speaker_pin(&c.speaker_pin) {
                    c.speaker_pin = speaker::new_speaker_pin();
                }
                c
            })
            .unwrap_or_default();
        let remote = Remote {
            dir: dir.map(Path::to_path_buf),
            shared: Arc::new(Shared {
                backend: Box::new(backend),
                pin: Mutex::new(config.pin.clone()),
                speaker_pin: Mutex::new(config.speaker_pin.clone()),
                rules: Mutex::new(config.rules()),
                kicked: Mutex::new(HashSet::new()),
                clicks: Mutex::new(HashMap::new()),
                phones: Mutex::new(Vec::new()),
                next_phone: Mutex::new(0),
                votes: Mutex::new(HashMap::new()),
                asked: Mutex::new(HashMap::new()),
                question_votes: Mutex::new(HashMap::new()),
                words: Mutex::new(HashMap::new()),
                commented: Mutex::new(HashSet::new()),
                pictures: Mutex::new(Pictures::default()),
                taps: Mutex::new(HashMap::new()),
                photos: dir.map(|d| d.join("wall-photos")),
                guesses: Mutex::new(HashMap::new()),
                slow: Mutex::new(()),
                photo_times: Mutex::new(std::collections::VecDeque::new()),
                app_state: Mutex::new("{}".to_owned()),
                api_token: Mutex::new(String::new()),
                backstage: Mutex::new(HashMap::new()),
            }),
            config: Mutex::new(config),
            running: Mutex::new(None),
            error: Mutex::new(None),
            first_port,
            public: Mutex::new(None),
            tunnel: Arc::default(),
        };
        remote.save();
        gather_reactions(&remote.shared);
        if lock(&remote.config).enabled {
            remote.start();
        }
        if lock(&remote.config).internet {
            remote.set_internet(true);
        }
        remote
    }

    pub fn status(&self) -> RemoteStatus {
        let config = lock(&self.config).clone();
        let (port, easy) = lock(&self.running)
            .as_ref()
            .map_or((None, false), |r| (Some(r.port), r.easy.is_some()));
        RemoteStatus {
            enabled: config.enabled,
            running: port.is_some(),
            pin: config.pin,
            port,
            addresses: port
                .map(|p| addresses(p, &config.speaker_pin, easy))
                .unwrap_or_default(),
            phones: self.shared.phone_count(),
            error: lock(&self.error).clone(),
            internet: self.internet(config.internet),
            speaker: SpeakerStatus {
                pin: config.speaker_pin,
                locked: config.speaker_locked,
                black: config.speaker_black,
                devices: self.shared.slides_devices(),
            },
            backstage: self.shared.backstage_chats(),
        }
    }

    /// The crew writes to a guest backstage (the guest's page shows it).
    pub fn backstage_send(&self, room: &str, text: &str) -> Result<RemoteStatus, String> {
        let text = chat_text(text).ok_or("Type a message first.")?;
        if !valid_room(room) {
            return Err("That guest isn't in this event.".to_owned());
        }
        self.shared.add_chat(room, true, text, now_ms());
        Ok(self.status())
    }

    fn internet(&self, on: bool) -> InternetStatus {
        let t = self.tunnel.state();
        let vote_url = t.url.as_ref().map(|u| format!("{u}/vote"));
        InternetStatus {
            url: t.url,
            on,
            phase: t.phase,
            vote_qr: vote_url.as_deref().map(qr_svg),
            vote_url,
            error: t.error,
        }
    }

    /// Put the audience page on the internet (or take it off).
    pub fn set_internet(&self, on: bool) -> RemoteStatus {
        lock(&self.config).internet = on;
        self.save();
        if on {
            let mut public = lock(&self.public);
            if public.is_none() {
                // Only this computer can reach it; the tunnel takes it to the internet.
                match Server::http(("127.0.0.1", 0)) {
                    Ok(server) => {
                        let server = Arc::new(server);
                        let port = server.server_addr().to_ip().map_or(0, |a| a.port());
                        serve_as(Arc::clone(&server), Arc::clone(&self.shared), true);
                        *public = Some(Running {
                            server,
                            port,
                            easy: None,
                        });
                    }
                    Err(e) => {
                        *lock(&self.error) =
                            Some(format!("The internet link could not start: {e}"));
                        return self.status();
                    }
                }
            }
            let port = public.as_ref().map_or(0, |r| r.port);
            drop(public);
            let shared = Arc::clone(&self.shared);
            self.tunnel.start(
                self.dir.clone(),
                port,
                Arc::new(move || shared.backend.phones_changed()),
            );
        } else {
            self.tunnel.stop();
            if let Some(Running { server, .. }) = lock(&self.public).take() {
                server.unblock();
            }
        }
        self.status()
    }

    /// Switch the remote on or off.
    pub fn set_enabled(&self, on: bool) -> RemoteStatus {
        lock(&self.config).enabled = on;
        self.save();
        if on {
            self.start();
        } else {
            self.stop();
            *lock(&self.error) = None;
        }
        self.status()
    }

    /// Choose a new PIN; connected phones have to type it again.
    pub fn change_pin(&self) -> RemoteStatus {
        let old = lock(&self.config).pin.clone();
        let pin = std::iter::repeat_with(new_pin)
            .find(|p| *p != old)
            .unwrap_or_default();
        lock(&self.config).pin.clone_from(&pin);
        *lock(&self.shared.pin) = pin;
        self.save();
        // The speaker's devices have their own PIN and stay connected.
        self.shared.disconnect_where(|p| p.access == Access::Full);
        self.status()
    }

    /// Pause speaker control (or let the speaker change slides again), and
    /// whether the speaker may black out the slides. The speaker's devices
    /// see the change at once.
    pub fn set_speaker(&self, locked: Option<bool>, black: Option<bool>) -> RemoteStatus {
        let rules = {
            let mut c = lock(&self.config);
            if let Some(l) = locked {
                c.speaker_locked = l;
            }
            if let Some(b) = black {
                c.speaker_black = b;
            }
            c.rules()
        };
        *lock(&self.shared.rules) = rules;
        self.save();
        self.shared.push_slides();
        self.status()
    }

    /// A new speaker PIN: the speaker's devices are disconnected (and any
    /// device the operator disconnected may connect again with the new PIN).
    pub fn change_speaker_pin(&self) -> RemoteStatus {
        let old = lock(&self.config).speaker_pin.clone();
        let pin = std::iter::repeat_with(speaker::new_speaker_pin)
            .find(|p| *p != old)
            .unwrap_or_default();
        lock(&self.config).speaker_pin.clone_from(&pin);
        *lock(&self.shared.speaker_pin) = pin;
        lock(&self.shared.kicked).clear();
        self.save();
        self.shared
            .disconnect_where(|p| p.access == Access::Speaker);
        self.status()
    }

    /// Disconnect one device from the slides page. A speaker's device can't
    /// connect again until the speaker PIN is changed.
    pub fn disconnect_device(&self, id: u64) -> RemoteStatus {
        let ip = lock(&self.shared.phones)
            .iter()
            .find(|p| p.id == id && p.access == Access::Speaker)
            .map(|p| p.ip);
        if let Some(ip) = ip {
            lock(&self.shared.kicked).insert(ip);
            self.shared
                .disconnect_where(|p| p.ip == ip && p.access == Access::Speaker);
        }
        self.status()
    }

    /// Give every phone the new version of the show (the slides pages get
    /// just the slides).
    pub fn broadcast(&self, snapshot: &str) {
        if lock(&self.running).is_none() {
            return;
        }
        let show = show_event(snapshot);
        let rules = *lock(&self.shared.rules);
        let mut slides: Option<Option<String>> = None;
        self.shared.send_each(|p| {
            if p.slides {
                slides
                    .get_or_insert_with(|| slides_event(snapshot, rules))
                    .clone()
            } else {
                Some(show.clone())
            }
        });
    }

    /// The control API's token, accepted in place of the PIN (empty: none).
    pub fn set_api_token(&self, token: &str) {
        token.clone_into(&mut lock(&self.shared.api_token));
    }

    /// What the control window says is running (recording, stream,
    /// rehearsal, replay). Everyone connected is told when it changes.
    /// The inputs whose pictures control surfaces asked for lately and the
    /// unified engine doesn't draw (the control window draws these).
    pub fn pictures_wanted(&self) -> Vec<String> {
        lock(&self.shared.pictures).wanted(std::time::Instant::now())
    }

    /// An input's small picture (JPEG) from the control window. False if it
    /// isn't a JPEG, is too big, or nobody asked for it.
    pub fn put_picture(&self, id: &str, jpeg: Vec<u8>) -> bool {
        if jpeg.len() > MAX_PICTURE || !jpeg.starts_with(&[0xFF, 0xD8, 0xFF]) {
            return false;
        }
        let mut p = lock(&self.shared.pictures);
        if !p.asked.contains_key(id) {
            return false;
        }
        p.latest
            .insert(id.to_owned(), (Arc::new(jpeg), std::time::Instant::now()));
        true
    }

    pub fn set_app_state(&self, state: &serde_json::Value) {
        if !state.is_object() {
            return;
        }
        let text = state.to_string();
        {
            let mut current = lock(&self.shared.app_state);
            if *current == text {
                return;
            }
            current.clone_from(&text);
        }
        if lock(&self.running).is_some() {
            let event = app_event(&text);
            self.shared
                .send_each(|p| p.full_remote().then(|| event.clone()));
        }
    }

    fn save(&self) {
        let Some(dir) = &self.dir else { return };
        if let Ok(text) = serde_json::to_string_pretty(&*lock(&self.config)) {
            let _ = write_file_atomic(&dir.join(FILE), &text);
        }
    }

    fn start(&self) {
        let mut running = lock(&self.running);
        if running.is_some() {
            return;
        }
        let mut last_error = String::new();
        // Phones keep the address they were given, so wait a moment for the
        // usual port: Windows can take a little while to free it after the
        // remote was switched off. Only then try the next ones.
        let first = self.first_port;
        let tries = (0..15)
            .map(|_| first)
            .chain(first.saturating_add(1)..first.saturating_add(PORTS_TO_TRY));
        for (i, port) in tries.enumerate() {
            if i > 0 && port == first {
                std::thread::sleep(Duration::from_millis(100));
            }
            match Server::http(("0.0.0.0", port)) {
                Ok(server) => {
                    let server = Arc::new(server);
                    let port = server.server_addr().to_ip().map_or(port, |a| a.port());
                    serve(Arc::clone(&server), Arc::clone(&self.shared));
                    // Also at the web's usual port when it is free (only for
                    // the real remote, not a second one on another port).
                    let easy = (self.first_port == DEFAULT_PORT)
                        .then(|| Server::http(("0.0.0.0", EASY_PORT)).ok())
                        .flatten()
                        .map(Arc::new);
                    if let Some(e) = &easy {
                        serve(Arc::clone(e), Arc::clone(&self.shared));
                    }
                    *running = Some(Running { server, port, easy });
                    *lock(&self.error) = None;
                    eprintln!("lumora: remote listening on port {port}");
                    return;
                }
                Err(e) => last_error = e.to_string(),
            }
        }
        *lock(&self.error) = Some(format!(
            "The remote could not start (no free network port from {}): {last_error}",
            self.first_port
        ));
    }

    fn stop(&self) {
        let Some(Running { server, port, easy }) = lock(&self.running).take() else {
            return;
        };
        self.shared.disconnect_all();
        server.unblock();
        drop(server);
        if let Some(e) = easy {
            e.unblock();
            drop(e);
            let _ = TcpStream::connect_timeout(
                &SocketAddr::from(([127, 0, 0, 1], EASY_PORT)),
                Duration::from_millis(300),
            );
        }
        // Wake the server's listener so it notices it should close (on Windows
        // it cannot wake itself when listening on every address).
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from(([127, 0, 0, 1], port)),
            Duration::from_millis(300),
        );
    }
}

impl Drop for Remote {
    fn drop(&mut self) {
        self.tunnel.stop();
        if let Some(Running { server, .. }) = lock(&self.public).take() {
            server.unblock();
        }
        self.stop();
    }
}

fn valid_pin(pin: &str) -> bool {
    pin.len() == 4 && pin.bytes().all(|b| b.is_ascii_digit())
}

/// How likely phones are on this network (lower first): the Wi-Fi or cable
/// with a home or venue address first; networks only this computer has
/// (virtual machines, WSL, Docker, VPNs, Bluetooth) last, since a QR code
/// with one of those addresses opens nothing on a phone.
fn address_rank(name: &str, ip: IpAddr, point_to_point: bool) -> u8 {
    let n = name.to_ascii_lowercase();
    const VIRTUAL: [&str; 14] = [
        "vethernet",
        "hyper-v",
        "virtualbox",
        "vmware",
        "wsl",
        "docker",
        "loopback",
        "bluetooth",
        "tap",
        "tun",
        "vpn",
        "tailscale",
        "zerotier",
        "hamachi",
    ];
    if point_to_point || VIRTUAL.iter().any(|v| n.contains(v)) {
        return 9;
    }
    let real = ["wi-fi", "wifi", "wlan", "wireless", "ethernet", "eth", "en"]
        .iter()
        .any(|r| n.starts_with(r));
    let IpAddr::V4(v4) = ip else { return 8 };
    let o = v4.octets();
    let kind = match o {
        [192, 168, ..] => 0,
        [10, ..] => 1,
        [172, b, ..] if (16..32).contains(&b) => 2,
        _ => 4,
    };
    kind + if real { 0 } else { 1 }
}

/// Addresses on this computer's networks that phones can reach.
fn addresses(port: u16, speaker_pin: &str, easy: bool) -> Vec<RemoteAddress> {
    let mut found: Vec<(u8, IpAddr)> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !matches!(i.oper_status, if_addrs::IfOperStatus::Down))
        .filter(|i| match i.ip() {
            IpAddr::V4(v4) => !v4.is_loopback() && !v4.is_link_local() && !v4.is_unspecified(),
            IpAddr::V6(_) => false,
        })
        .map(|i| (address_rank(&i.name, i.ip(), i.is_p2p), i.ip()))
        .collect();
    // The Wi-Fi or cable the phones are on first (the QR code shows it),
    // the computer's virtual networks (Hyper-V, WSL, VPNs) last.
    found.sort();
    let mut ips: Vec<IpAddr> = found.into_iter().map(|(_, ip)| ip).collect();
    let mut seen = std::collections::HashSet::new();
    ips.retain(|ip| seen.insert(*ip));
    ips.into_iter()
        .map(|ip| {
            let url = format!("http://{ip}:{port}");
            let vote_url = format!("{url}/vote");
            let slides_url = format!("{url}/slides");
            RemoteAddress {
                qr: qr_svg(&url),
                vote_qr: qr_svg(&vote_url),
                vote_url,
                // The PIN goes after "#": it never leaves the phone in a request.
                slides_qr: qr_svg(&format!("{slides_url}#pin={speaker_pin}")),
                slides_url,
                url,
                easy: easy.then(|| ip.to_string()),
            }
        })
        .collect()
}

pub fn qr_svg(text: &str) -> String {
    qrcode::QrCode::new(text.as_bytes())
        .map(|code| {
            code.render::<qrcode::render::svg::Color>()
                .min_dimensions(220, 220)
                .quiet_zone(true)
                .build()
        })
        .unwrap_or_default()
}

/// Milliseconds since 1970, the clock the engine uses.
fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

fn show_event(snapshot: &str) -> String {
    format!(
        "event: show\ndata: {{\"now\":{},\"snapshot\":{snapshot}}}\n\n",
        now_ms()
    )
}

fn app_event(state: &str) -> String {
    format!("event: app\ndata: {state}\n\n")
}

/// The show in a snapshot (`{"revision":…,"show":…}`).
fn show_of(snapshot: &str) -> Option<lumora_engine::Show> {
    #[derive(Deserialize)]
    struct Snapshot {
        show: lumora_engine::Show,
    }
    serde_json::from_str::<Snapshot>(snapshot)
        .ok()
        .map(|s| s.show)
}

/// What a slides page is sent: just the slides (see `speaker::slides_view`).
fn slides_event(snapshot: &str, rules: speaker::Rules) -> Option<String> {
    let view = speaker::slides_view(&show_of(snapshot)?, rules);
    Some(format!(
        "event: slides\ndata: {{\"now\":{},\"view\":{view}}}\n\n",
        now_ms()
    ))
}

// ---------------------------------------------------------------------------
// The web server

fn serve(server: Arc<Server>, shared: Arc<Shared>) {
    serve_as(server, shared, false);
}

/// `public`: the internet link's server, which answers only the audience page.
fn serve_as(server: Arc<Server>, shared: Arc<Shared>, public: bool) {
    let pinger = Arc::downgrade(&server);
    let pinger_shared = Arc::clone(&shared);
    std::thread::Builder::new()
        .name("lumora-remote-ping".into())
        .spawn(move || {
            // Stops once the server is gone.
            while pinger.upgrade().is_some() {
                std::thread::sleep(PING);
                pinger_shared.send_all(&format!("event: ping\ndata: {{\"now\":{}}}\n\n", now_ms()));
            }
        })
        .ok();
    std::thread::Builder::new()
        .name("lumora-remote".into())
        .spawn(move || {
            for request in server.incoming_requests() {
                let shared = Arc::clone(&shared);
                // Each request on its own thread: a phone's live updates never end.
                let _ = std::thread::Builder::new()
                    .name("lumora-remote-request".into())
                    .spawn(move || {
                        let path = request.url().split('?').next().unwrap_or_default();
                        if public && path == "/" {
                            respond(request, 200, "text/html; charset=utf-8", VOTE_PAGE);
                        } else if public && !audience_path(path) {
                            respond(request, 404, "text/plain; charset=utf-8", "Not found");
                        } else {
                            handle(&shared, request);
                        }
                    });
            }
        })
        .ok();
}

fn header(name: &str, value: &str) -> Header {
    Header::from_bytes(name.as_bytes(), value.as_bytes()).expect("valid header")
}

fn respond(request: Request, status: u16, content_type: &str, body: &str) {
    let response = Response::from_string(body)
        .with_status_code(status)
        .with_header(header("Content-Type", content_type))
        .with_header(header("Cache-Control", "no-store"));
    let _ = request.respond(response);
}

fn json(request: Request, status: u16, body: &str) {
    respond(request, status, "application/json; charset=utf-8", body);
}

/// What the audience may open (all the internet link answers).
fn audience_path(path: &str) -> bool {
    matches!(
        path,
        "/vote"
            | "/api/bid"
            | "/api/answer"
            | "/api/seat"
            | "/api/polls"
            | "/api/audience"
            | "/api/vote"
            | "/api/word"
            | "/api/ask"
            | "/api/ask/vote"
            | "/api/react"
            | "/api/raffle"
            | "/api/pledge"
            | "/api/message"
            | "/backstage"
            | "/api/backstage"
    )
}

fn handle(shared: &Shared, mut request: Request) {
    let url = request.url().to_owned();
    let (path, query) = url.split_once('?').unwrap_or((&url, ""));
    let method = request.method().clone();
    match (method, path) {
        (Method::Get, "/" | "/index.html") => {
            respond(request, 200, "text/html; charset=utf-8", PAGE)
        }
        (Method::Get, "/remote.js") => {
            respond(request, 200, "text/javascript; charset=utf-8", SCRIPT)
        }
        (Method::Get, "/remote.css") => respond(request, 200, "text/css; charset=utf-8", STYLE),
        (Method::Get, "/manifest.webmanifest") => {
            respond(request, 200, "application/manifest+json", MANIFEST)
        }
        (Method::Get, "/icon.svg") => respond(request, 200, "image/svg+xml", ICON),
        (Method::Get, "/banks.json") => respond(request, 200, "application/json", BANKS),
        // The speaker's slides page (its PIN is asked for by the page).
        (Method::Get, "/slides" | "/slides/") => {
            respond(request, 200, "text/html; charset=utf-8", SLIDES_PAGE)
        }
        (Method::Get, "/slides.js") => respond(
            request,
            200,
            "text/javascript; charset=utf-8",
            SLIDES_SCRIPT,
        ),
        (Method::Get, "/slides-core.js") => {
            respond(request, 200, "text/javascript; charset=utf-8", SLIDES_CORE)
        }
        (Method::Get, "/slides.css") => {
            respond(request, 200, "text/css; charset=utf-8", SLIDES_STYLE)
        }
        (method, "/api/check" | "/api/events" | "/api/action" | "/api/slide-picture") => {
            let access = match check_pin(shared, &request, query) {
                Ok(a) => a,
                Err(status) => return json(request, status, pin_refused(status)),
            };
            match (method, path) {
                (Method::Post, "/api/check") => json(
                    request,
                    200,
                    &serde_json::json!({ "access": access }).to_string(),
                ),
                (Method::Get, "/api/events") => {
                    // The speaker's PIN only ever gets the slides.
                    let slides = access == Access::Speaker
                        || crate::control::parse_query(query)
                            .iter()
                            .any(|(k, v)| k == "view" && v == "slides");
                    stream(shared, request, access, slides);
                }
                (Method::Post, "/api/action") => match action(shared, &mut request, access) {
                    Ok(()) => json(request, 200, "{}"),
                    Err((status, body)) => json(request, status, &body),
                },
                (Method::Get, "/api/slide-picture") => slide_picture(shared, request, query),
                _ => json(request, 405, r#"{"code":"wrongMethod"}"#),
            }
        }
        // The audience: no PIN, and they can only see open polls and vote.
        (Method::Get, "/vote") => respond(request, 200, "text/html; charset=utf-8", VOTE_PAGE),
        (Method::Get, "/api/polls") => {
            let polls = shared
                .backend
                .snapshot()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .map(|v| open_polls(&v["show"]))
                .unwrap_or_default();
            json(request, 200, &serde_json::Value::Array(polls).to_string());
        }
        (Method::Get, "/api/audience") => {
            // Everything the audience page shows: open polls, and whether questions are taken.
            let show = shared
                .backend
                .snapshot()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .map(|mut v| v["show"].take())
                .unwrap_or_default();
            let open = |kind: &str, fields: &[&str]| -> Vec<serde_json::Value> {
                show["sources"]
                    .as_array()
                    .map(|all| {
                        all.iter()
                            .filter(|s| s["kind"]["type"] == kind && s["kind"]["open"] == true)
                            .map(|s| {
                                let mut o = serde_json::json!({ "id": s["id"] });
                                for f in fields {
                                    o[*f] = s["kind"][*f].clone();
                                }
                                o
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            };
            let q = crate::control::parse_query(query);
            let voter = q
                .iter()
                .find(|(k, _)| k == "voter")
                .map(|(_, v)| v.as_str())
                .unwrap_or_default();
            let body = serde_json::json!({
                "polls": open_polls(&show),
                "questions": show["qna"]["open"].as_bool().unwrap_or(false),
                "qna": public_questions(&show, lock(&shared.question_votes).get(voter)),
                "raffles": open("raffle", &["title", "prize"]),
                "fundraisers": open("fundraiser", &["title", "currency"]),
                "walls": open("wall", &["title", "prompt", "photos"]),
                "auctions": open_auctions(&show),
                "trivia": open_trivia(&show, &q),
                "seating": open("seating", &["title"]),
                "reactions": open("reactions", &[]),
                "now": now_ms(),
                "event": show["event"]["name"],
            });
            json(request, 200, &body.to_string());
        }
        (Method::Post, "/api/raffle") => match join_raffle(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingNames"}"#),
        },
        (Method::Post, "/api/pledge") => match pledge(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingPledges"}"#),
        },
        // A guest's backstage page: their camera and a chat with the crew.
        (Method::Get, "/backstage") => {
            respond(request, 200, "text/html; charset=utf-8", BACKSTAGE_PAGE)
        }
        (Method::Get, "/api/backstage") => match backstage_view(shared, query) {
            Ok(body) => json(request, 200, &body),
            Err(status) => json(request, status, r#"{"code":"noSuchGuest"}"#),
        },
        (Method::Post, "/api/backstage") => match backstage_post(shared, &mut request, query) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notSent"}"#),
        },
        (Method::Post, "/api/message") => match post_message(shared, &mut request, query) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingMessages"}"#),
        },
        (Method::Get, "/api/seat") => {
            // Only the names that match what was typed: the whole list is never sent.
            let q = crate::control::parse_query(query);
            let get = |k: &str| {
                q.iter()
                    .find(|(key, _)| key == k)
                    .map(|(_, v)| v.as_str())
                    .unwrap_or_default()
            };
            let (id, name) = (get("id"), get("name"));
            let found = shared
                .backend
                .snapshot()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .and_then(|v| {
                    v["show"]["sources"]
                        .as_array()?
                        .iter()
                        .find(|s| s["id"] == id && s["kind"]["type"] == "seating")
                        .cloned()
                })
                .and_then(|s| {
                    serde_json::from_value::<lumora_engine::seating::Seating>(s["kind"].clone())
                        .ok()
                })
                .filter(|s| s.open)
                .map(|s| serde_json::to_string(&s.find(name, 8)).unwrap_or_default());
            match found {
                Some(list) => json(request, 200, &list),
                None => json(request, 404, r#"{"code":"notOpen"}"#),
            }
        }
        (Method::Post, "/api/answer") => match answer(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingAnswers"}"#),
        },
        (Method::Post, "/api/bid") => match bid(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err((status, why)) => json(
                request,
                status,
                &serde_json::json!({ "code": "notTakingBids", "reason": why }).to_string(),
            ),
        },
        (Method::Post, "/api/ask") => match ask(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingQuestions"}"#),
        },
        (Method::Post, "/api/vote") => match vote(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingVotes"}"#),
        },
        (Method::Post, "/api/word") => match word(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingWords"}"#),
        },
        (Method::Post, "/api/react") => match react(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingReactions"}"#),
        },
        (Method::Post, "/api/ask/vote") => match question_vote(shared, &mut request) {
            Ok(()) => json(request, 200, "{}"),
            Err(status) => json(request, status, r#"{"code":"notTakingVotes"}"#),
        },
        // A small picture of an input, for the Stream Deck's input keys.
        (Method::Get, "/api/picture") => {
            if let Err(status) = check_full(shared, &request, query) {
                return json(request, status, pin_refused(status));
            }
            picture(shared, request, query);
        }
        (method, p) if p == "/api/tally" || p.starts_with("/api/do/") => {
            if let Err(status) = check_full(shared, &request, query) {
                return json(request, status, pin_refused(status));
            }
            if !matches!(method, Method::Get | Method::Post) {
                return json(request, 405, r#"{"code":"wrongMethod"}"#);
            }
            let Some(show) = shared
                .backend
                .snapshot()
                .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
                .map(|mut v| v["show"].take())
            else {
                return json(request, 503, r#"{"code":"starting"}"#);
            };
            if p == "/api/tally" {
                let app = shared.app_state();
                return json(
                    request,
                    200,
                    &crate::control::tally(&show, &app).to_string(),
                );
            }
            let q = crate::control::parse_query(query);
            match crate::control::run(shared, &p["/api/do/".len()..], &q) {
                Ok(()) => json(request, 200, r#"{"ok":true}"#),
                Err(e) => json(
                    request,
                    400,
                    &serde_json::json!({"ok": false, "error": e}).to_string(),
                ),
            }
        }
        (method, "/api/show" | "/api/app") => {
            if let Err(status) = check_full(shared, &request, query) {
                return json(request, status, pin_refused(status));
            }
            match (method, path) {
                (Method::Get, "/api/show") => match shared.backend.snapshot() {
                    Some(s) => json(
                        request,
                        200,
                        &format!("{{\"now\":{},\"snapshot\":{s}}}", now_ms()),
                    ),
                    None => json(request, 503, r#"{"code":"starting"}"#),
                },
                (Method::Get, "/api/app") => {
                    let state = lock(&shared.app_state).clone();
                    json(request, 200, &state);
                }
                // Passed on: the control window's answer comes as `event: app`.
                (Method::Post, "/api/app") => match app_command(shared, &mut request) {
                    Ok(()) => json(request, 202, "{}"),
                    Err((status, body)) => json(request, status, &body),
                },
                _ => json(request, 405, r#"{"code":"wrongMethod"}"#),
            }
        }
        _ => respond(request, 404, "text/plain; charset=utf-8", "Not found"),
    }
}

#[derive(Deserialize)]
struct Join {
    id: String,
    name: String,
    voter: String,
}

/// Enter a raffle: once per phone per raffle.
fn join_raffle(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let j: Join = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if j.voter.is_empty() || j.voter.len() > 64 || j.name.trim().is_empty() {
        return Err(400);
    }
    let key = format!("raffle:{}:{}", j.id, j.voter);
    if lock(&shared.asked).contains_key(&key) {
        // Already in: that is fine.
        return Ok(());
    }
    shared
        .backend
        .apply(Action::RaffleJoin {
            id: lumora_engine::model::SourceId::new(j.id),
            name: j.name,
        })
        .map_err(|_| 409u16)?;
    lock(&shared.asked).insert(key, now_ms());
    Ok(())
}

#[derive(Deserialize)]
struct PledgeIn {
    id: String,
    name: String,
    amount: u64,
    message: String,
    voter: String,
}

/// A pledge from a phone: one every 10 seconds from each phone.
fn pledge(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let p: PledgeIn = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if p.voter.is_empty() || p.voter.len() > 64 || p.amount == 0 {
        return Err(400);
    }
    let key = format!("pledge:{}", p.voter);
    let now = now_ms();
    if lock(&shared.asked)
        .get(&key)
        .is_some_and(|&t| now.saturating_sub(t) < 10_000)
    {
        return Err(429);
    }
    shared
        .backend
        .apply(Action::Pledge {
            id: lumora_engine::model::SourceId::new(p.id),
            name: p.name,
            amount: p.amount,
            message: p.message,
        })
        .map_err(|_| 409u16)?;
    lock(&shared.asked).insert(key, now);
    Ok(())
}

/// Biggest photo from a phone (the page makes them smaller first).
const MAX_PHOTO: usize = 6_000_000;
/// Photos kept a minute, from all phones together (so the disk can't be filled).
const PHOTOS_PER_MINUTE: usize = 30;

/// Room for one more photo now (and it is counted)?
fn photo_allowed(times: &mut std::collections::VecDeque<u64>, now: u64) -> bool {
    while times
        .front()
        .is_some_and(|&t| now.saturating_sub(t) >= 60_000)
    {
        times.pop_front();
    }
    if times.len() >= PHOTOS_PER_MINUTE {
        return false;
    }
    times.push_back(now);
    true
}

// ---------------------------------------------------------------------------
// Backstage: a chat between the crew and each guest waiting to go on

impl Shared {
    fn backstage_chats(&self) -> Vec<BackstageChat> {
        let mut all: Vec<BackstageChat> = lock(&self.backstage)
            .iter()
            .map(|(room, lines)| BackstageChat {
                room: room.clone(),
                lines: lines.clone(),
            })
            .collect();
        all.sort_by(|a, b| a.room.cmp(&b.room));
        all
    }

    fn add_chat(&self, room: &str, crew: bool, text: String, at: u64) {
        {
            let mut chats = lock(&self.backstage);
            let lines = chats.entry(room.to_owned()).or_default();
            lines.push(ChatLine { crew, text, at });
            if lines.len() > MAX_CHAT_LINES {
                let extra = lines.len() - MAX_CHAT_LINES;
                lines.drain(..extra);
            }
        }
        // The control window hears of it with the remote's status.
        self.backend.phones_changed();
    }
}

/// A room name as guest inputs have them: 6 – 40 letters and digits.
fn valid_room(room: &str) -> bool {
    (6..=40).contains(&room.len()) && room.chars().all(|c| c.is_ascii_alphanumeric())
}

/// The message as it is kept: one line's worth of plain text, trimmed and
/// cut to the longest allowed. None when nothing is left.
fn chat_text(text: &str) -> Option<String> {
    let clean: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_CHAT_TEXT)
        .collect();
    let clean = clean.trim();
    (!clean.is_empty()).then(|| clean.to_owned())
}

/// The guest input with this room, and where it is: "live" (on the Live
/// Screen), "next" (lined up on it) or "waiting".
fn backstage_guest(shared: &Shared, room: &str) -> Option<(String, &'static str)> {
    if !valid_room(room) {
        return None;
    }
    let v = serde_json::from_str::<serde_json::Value>(&shared.backend.snapshot()?).ok()?;
    let show = &v["show"];
    let guest = show["sources"]
        .as_array()?
        .iter()
        .find(|s| s["kind"]["type"] == "guest" && s["kind"]["room"] == room)?;
    let live = &show["screens"]["live"];
    let at = if live["program"] == guest["id"] {
        "live"
    } else if live["preview"] == guest["id"] {
        "next"
    } else {
        "waiting"
    };
    Some((guest["name"].as_str().unwrap_or_default().to_owned(), at))
}

fn room_of(query: &str) -> String {
    crate::control::parse_query(query)
        .into_iter()
        .find(|(k, _)| k == "room")
        .map(|(_, v)| v)
        .unwrap_or_default()
}

/// What the guest's page shows: their name, where they are, and the chat.
fn backstage_view(shared: &Shared, query: &str) -> Result<String, u16> {
    let room = room_of(query);
    let (name, at) = backstage_guest(shared, &room).ok_or(404u16)?;
    let lines = lock(&shared.backstage)
        .get(&room)
        .cloned()
        .unwrap_or_default();
    Ok(serde_json::json!({
        "name": name,
        "at": at,
        "event": serde_json::from_str::<serde_json::Value>(&shared.backend.snapshot().unwrap_or_default())
            .map(|v| v["show"]["event"]["name"].clone())
            .unwrap_or_default(),
        "lines": lines,
        "now": now_ms(),
    })
    .to_string())
}

/// The guest writes to the crew. Body: `{"text":"…"}`.
fn backstage_post(shared: &Shared, request: &mut Request, query: &str) -> Result<(), u16> {
    let room = room_of(query);
    backstage_guest(shared, &room).ok_or(404u16)?;
    let mut body = Vec::new();
    request
        .as_reader()
        .take(4 * 1024 + 1)
        .read_to_end(&mut body)
        .map_err(|_| 400u16)?;
    if body.len() > 4 * 1024 {
        return Err(413);
    }
    let text = serde_json::from_slice::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| v["text"].as_str().and_then(chat_text))
        .ok_or(400u16)?;
    let now = now_ms();
    let too_soon = lock(&shared.backstage).get(&room).is_some_and(|lines| {
        lines
            .iter()
            .rev()
            .find(|l| !l.crew)
            .is_some_and(|l| now.saturating_sub(l.at) < CHAT_GAP_MS)
    });
    if too_soon {
        return Err(429);
    }
    shared.add_chat(&room, false, text, now);
    Ok(())
}

/// A message for a wall: the words in the address, a JPEG photo (if any) as
/// the body. One every 20 seconds from each phone.
fn post_message(shared: &Shared, request: &mut Request, query: &str) -> Result<(), u16> {
    let q = crate::control::parse_query(query);
    let get = |k: &str| {
        q.iter()
            .find(|(key, _)| key == k)
            .map(|(_, v)| v.clone())
            .unwrap_or_default()
    };
    let (id, voter, name, text) = (get("id"), get("voter"), get("name"), get("text"));
    if voter.is_empty() || voter.len() > 64 || id.is_empty() {
        return Err(400);
    }
    let key = format!("wall:{voter}");
    let now = now_ms();
    if lock(&shared.asked)
        .get(&key)
        .is_some_and(|&t| now.saturating_sub(t) < 20_000)
    {
        return Err(429);
    }
    let mut body = Vec::new();
    request
        .as_reader()
        .take(MAX_PHOTO as u64 + 1)
        .read_to_end(&mut body)
        .map_err(|_| 400u16)?;
    if body.len() > MAX_PHOTO {
        return Err(413);
    }
    let photo = if body.is_empty() {
        None
    } else {
        // Only JPEG pictures are kept.
        if !body.starts_with(&[0xFF, 0xD8, 0xFF]) {
            return Err(415);
        }
        // The phone's name is its own choice, so also a limit for everyone.
        if !photo_allowed(&mut lock(&shared.photo_times), now) {
            return Err(429);
        }
        let dir = shared.photos.as_ref().ok_or(503u16)?;
        std::fs::create_dir_all(dir).map_err(|_| 507u16)?;
        let file = dir.join(format!("{now}-{:04}.jpg", new_pin()));
        std::fs::write(&file, &body).map_err(|_| 507u16)?;
        Some(file.to_string_lossy().into_owned())
    };
    if text.trim().is_empty() && photo.is_none() {
        return Err(400);
    }
    let saved = photo.clone();
    let result = shared.backend.apply(Action::WallPost {
        id: lumora_engine::model::SourceId::new(id),
        name,
        text,
        photo,
    });
    if result.is_err() {
        if let Some(f) = saved {
            let _ = std::fs::remove_file(f);
        }
        return Err(409);
    }
    lock(&shared.asked).insert(key, now);
    Ok(())
}

/// Auctions taking bids, with only what a bidder needs: the item being sold,
/// its highest bid and the least the next may be.
fn open_auctions(show: &serde_json::Value) -> Vec<serde_json::Value> {
    let Some(all) = show["sources"].as_array() else {
        return Vec::new();
    };
    all.iter()
        .filter(|s| s["kind"]["type"] == "auction" && s["kind"]["open"] == true)
        .filter_map(|s| {
            let k: lumora_engine::auction::Auction =
                serde_json::from_value(s["kind"].clone()).ok()?;
            let it = k.items.get(k.current)?;
            let top = it.top();
            Some(serde_json::json!({
                "id": s["id"],
                "title": k.title,
                "currency": k.currency,
                "item": {
                    "id": it.id,
                    "name": it.name,
                    "detail": it.detail,
                    "top": top.map(|b| b.amount),
                    "topName": top.map(|b| b.name.clone()),
                    "min": it.minimum(),
                    "step": it.step,
                    "sold": it.sold,
                    "endsAt": k.ends_at,
                },
            }))
        })
        .collect()
}

#[derive(Deserialize)]
struct BidIn {
    id: String,
    item: u32,
    name: String,
    amount: u64,
    voter: String,
}

/// A bid from a phone: one every 3 seconds from each phone.
fn bid(shared: &Shared, request: &mut Request) -> Result<(), (u16, String)> {
    let bad = |why: &str| (400u16, why.to_owned());
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| bad("unreadable"))?;
    let b: BidIn = serde_json::from_str(&body).map_err(|_| bad("unreadable"))?;
    if b.voter.is_empty() || b.voter.len() > 64 || b.name.trim().is_empty() {
        return Err(bad("please type your name"));
    }
    let key = format!("bid:{}", b.voter);
    let now = now_ms();
    if lock(&shared.asked)
        .get(&key)
        .is_some_and(|&t| now.saturating_sub(t) < 3000)
    {
        return Err((429, "please wait a moment".to_owned()));
    }
    shared
        .backend
        .apply(Action::AuctionBid {
            id: lumora_engine::model::SourceId::new(b.id),
            item: b.item,
            name: b.name,
            amount: b.amount,
        })
        .map_err(|e| match e {
            ActionError::InvalidValue { reason, .. } => (409, reason),
            _ => (409, "bidding is closed".to_owned()),
        })?;
    lock(&shared.asked).insert(key, now);
    Ok(())
}

/// Trivia games: the question and answers, the right one once it is shown,
/// and (for the phone asking, `voter`) its score, place and answer.
fn open_trivia(show: &serde_json::Value, q: &[(String, String)]) -> Vec<serde_json::Value> {
    use lumora_engine::trivia::{Trivia, TriviaPhase};
    let voter = q
        .iter()
        .find(|(k, _)| k == "voter")
        .map(|(_, v)| v.as_str())
        .unwrap_or_default();
    let now = now_ms();
    let Some(all) = show["sources"].as_array() else {
        return Vec::new();
    };
    all.iter()
        .filter(|s| s["kind"]["type"] == "trivia")
        .filter_map(|s| {
            let t: Trivia = serde_json::from_value(s["kind"].clone()).ok()?;
            let q = t.questions.get(t.current);
            let shown = matches!(t.phase, TriviaPhase::Reveal | TriviaPhase::Leaderboard);
            let mut ranked: Vec<&lumora_engine::trivia::Player> = t.players.iter().collect();
            ranked.sort_by_key(|p| std::cmp::Reverse(p.score));
            let place = ranked.iter().position(|p| p.key == voter);
            let mine = t.answers.iter().find(|a| a.key == voter);
            let asking = t.phase != TriviaPhase::Join;
            Some(serde_json::json!({
                "id": s["id"],
                "title": t.title,
                "phase": t.phase,
                "question": t.current,
                "text": q.filter(|_| asking).map(|q| q.text.clone()),
                "options": q.filter(|_| asking).map(|q| q.options.clone()),
                "taking": t.taking(now),
                "endsAt": q.map(|q| t.asked_at + u64::from(q.seconds) * 1000),
                "correct": if shown { q.map(|q| q.correct) } else { None },
                "players": t.players.len(),
                "score": place.map(|i| ranked[i].score),
                "place": place.map(|i| i + 1),
                "answered": mine.map(|a| a.option),
                "points": if shown { mine.map(|a| t.points(a)) } else { None },
            }))
        })
        .collect()
}

#[derive(Deserialize)]
struct AnswerIn {
    id: String,
    question: usize,
    option: usize,
    name: String,
    voter: String,
}

/// An answer from a phone (the first one for each question counts).
fn answer(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let a: AnswerIn = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if a.voter.is_empty() || a.voter.len() > 64 {
        return Err(400);
    }
    shared
        .backend
        .apply(Action::TriviaAnswer {
            id: lumora_engine::model::SourceId::new(a.id),
            key: a.voter,
            name: a.name,
            question: a.question,
            option: a.option,
        })
        .map_err(|_| 409u16)
}

#[derive(Deserialize)]
struct Ask {
    author: String,
    text: String,
    voter: String,
}

fn ask(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let a: Ask = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if a.voter.is_empty() || a.voter.len() > 64 || a.text.trim().is_empty() {
        return Err(400);
    }
    // One question every 15 seconds from each phone.
    let now = now_ms();
    if lock(&shared.asked)
        .get(&a.voter)
        .is_some_and(|&t| now.saturating_sub(t) < 15_000)
    {
        return Err(429);
    }
    shared
        .backend
        .apply(Action::QnaAsk {
            author: a.author,
            text: a.text,
        })
        .map_err(|_| 409u16)?;
    let mut last = lock(&shared.asked);
    if last.len() > 50_000 {
        last.clear();
    }
    last.insert(a.voter, now);
    Ok(())
}

/// The polls taking votes: only what a voter needs to see.
fn open_polls(show: &serde_json::Value) -> Vec<serde_json::Value> {
    show["sources"]
        .as_array()
        .map(|all| {
            all.iter()
                .filter(|s| s["kind"]["type"] == "poll" && s["kind"]["open"] == true)
                .map(|s| {
                    serde_json::json!({
                        "id": s["id"],
                        "round": s["kind"]["round"],
                        "question": s["kind"]["question"],
                        "options": s["kind"]["options"],
                        "kind": s["kind"]["kind"].as_str().unwrap_or("choice"),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Most questions the audience page lists.
const PUBLIC_QUESTIONS: usize = 60;

/// The questions the audience may see (approved; most votes first), and
/// which of them this phone voted up.
fn public_questions(show: &serde_json::Value, mine: Option<&HashSet<u32>>) -> serde_json::Value {
    let qna: lumora_engine::qna::Qna =
        serde_json::from_value(show["qna"].clone()).unwrap_or_default();
    let list: Vec<serde_json::Value> = qna
        .public()
        .into_iter()
        .take(PUBLIC_QUESTIONS)
        .map(|q| {
            serde_json::json!({
                "id": q.id,
                "author": q.author,
                "text": q.text,
                "votes": q.votes,
                "answered": q.shown,
                "mine": mine.is_some_and(|m| m.contains(&q.id)),
            })
        })
        .collect();
    serde_json::json!({
        "open": qna.open,
        "moderate": qna.moderate,
        "list": list,
    })
}

#[derive(Deserialize)]
struct QuestionVote {
    question: u32,
    up: bool,
    voter: String,
}

/// A phone votes a question up (once), or takes its vote back.
fn question_vote(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let v: QuestionVote = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if v.voter.is_empty() || v.voter.len() > 64 {
        return Err(400);
    }
    let mut all = lock(&shared.question_votes);
    if !all.contains_key(&v.voter) && all.len() >= 100_000 {
        return Err(429);
    }
    let mine = all.entry(v.voter).or_default();
    if mine.contains(&v.question) == v.up {
        // Already so: nothing to change.
        return Ok(());
    }
    shared
        .backend
        .apply(Action::QnaVote {
            question: v.question,
            up: v.up,
        })
        .map_err(|_| 409u16)?;
    if v.up {
        mine.insert(v.question);
    } else {
        mine.remove(&v.question);
    }
    Ok(())
}

/// How often the reactions tapped are handed to the show.
const REACT_EVERY: Duration = Duration::from_millis(250);
/// A phone's taps closer together than this count once, ms.
const REACT_GAP_MS: u64 = 120;

/// Hand the reactions tapped to the show a few times a second, gathered:
/// a crowd tapping at once changes the show four times a second, not once a tap.
fn gather_reactions(shared: &Arc<Shared>) {
    let weak = Arc::downgrade(shared);
    let _ = std::thread::Builder::new()
        .name("lumora-reactions".into())
        .spawn(move || loop {
            std::thread::sleep(REACT_EVERY);
            let Some(shared) = weak.upgrade() else { break };
            let taps = std::mem::take(&mut *lock(&shared.taps));
            for (id, taps) in taps {
                let _ = shared.backend.apply(Action::React {
                    id: lumora_engine::model::SourceId::new(id),
                    taps,
                });
            }
        });
}

#[derive(Deserialize)]
struct ReactIn {
    id: String,
    /// 0 Love, 1 Haha, 2 Wow, 3 Yes.
    kind: usize,
    voter: String,
}

/// A reaction from a phone, gathered for the next batch.
fn react(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(1024)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let r: ReactIn = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if r.voter.is_empty() || r.voter.len() > 64 || r.kind >= lumora_engine::reactions::KINDS {
        return Err(400);
    }
    // Only reactions that are taking taps.
    let open = shared
        .backend
        .snapshot()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .is_some_and(|v| {
            v["show"]["sources"].as_array().is_some_and(|all| {
                all.iter().any(|s| {
                    s["id"] == r.id.as_str()
                        && s["kind"]["type"] == "reactions"
                        && s["kind"]["open"] == true
                })
            })
        });
    if !open {
        return Err(409);
    }
    let key = format!("react:{}", r.voter);
    let now = now_ms();
    {
        let mut asked = lock(&shared.asked);
        if asked
            .get(&key)
            .is_some_and(|&t| now.saturating_sub(t) < REACT_GAP_MS)
        {
            return Err(429);
        }
        if asked.len() > 50_000 {
            asked.clear();
        }
        asked.insert(key, now);
    }
    let mut taps = lock(&shared.taps);
    if taps.len() > 50 && !taps.contains_key(&r.id) {
        return Err(429);
    }
    let t = taps
        .entry(r.id)
        .or_insert_with(|| vec![0; lumora_engine::reactions::KINDS]);
    t[r.kind] = t[r.kind].saturating_add(1);
    Ok(())
}

/// Words each phone may send to one word cloud round.
pub const WORDS_PER_PHONE: u8 = 3;

#[derive(Deserialize)]
struct WordIn {
    id: String,
    round: u32,
    text: String,
    voter: String,
}

/// A word for a word cloud: up to three from each phone each round, one a second.
fn word(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let w: WordIn = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if w.voter.is_empty() || w.voter.len() > 64 {
        return Err(400);
    }
    if lumora_engine::poll::clean_word(&w.text).is_none() {
        return Err(400);
    }
    let now = now_ms();
    let mut words = lock(&shared.words);
    let round = words.entry((w.id.clone(), w.round)).or_default();
    let (sent, last) = round.get(&w.voter).copied().unwrap_or((0, 0));
    if sent >= WORDS_PER_PHONE || now.saturating_sub(last) < 1000 {
        return Err(429);
    }
    if sent == 0 && round.len() >= 100_000 {
        return Err(429);
    }
    shared
        .backend
        .apply(Action::PollWord {
            id: lumora_engine::model::SourceId::new(w.id),
            round: w.round,
            text: w.text,
        })
        .map_err(|_| 409u16)?;
    round.insert(w.voter, (sent + 1, now));
    Ok(())
}

/// An input's small picture (JPEG): from the unified engine, else the
/// newest one the control window drew; 204 while there is none yet.
fn picture(shared: &Shared, request: Request, query: &str) {
    let q = crate::control::parse_query(query);
    let Some(id) = q
        .iter()
        .find(|(k, _)| k == "id")
        .map(|(_, v)| v.clone())
        .filter(|v| !v.is_empty() && v.len() <= 200)
    else {
        return json(request, 400, r#"{"code":"noInput"}"#);
    };
    let jpeg = shared
        .backend
        .engine_picture(&id)
        .map(Arc::new)
        .or_else(|| {
            let now = std::time::Instant::now();
            let mut p = lock(&shared.pictures);
            if p.asked.len() < 500 || p.asked.contains_key(&id) {
                p.asked.insert(id.clone(), now);
            }
            p.fresh(&id, now)
        });
    match jpeg {
        Some(bytes) => {
            let response = Response::from_data(bytes.to_vec())
                .with_header(header("Content-Type", "image/jpeg"))
                .with_header(header("Cache-Control", "no-store"));
            let _ = request.respond(response);
        }
        None => respond(request, 204, "text/plain; charset=utf-8", ""),
    }
}

#[derive(Deserialize)]
struct Vote {
    id: String,
    round: u32,
    option: usize,
    voter: String,
    /// A rating's comment (optional; one per phone each round).
    #[serde(default)]
    comment: String,
}

fn vote(shared: &Shared, request: &mut Request) -> Result<(), u16> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| 400u16)?;
    let v: Vote = serde_json::from_str(&body).map_err(|_| 400u16)?;
    if v.voter.is_empty() || v.voter.len() > 64 {
        return Err(400);
    }
    {
        let mut votes = lock(&shared.votes);
        let round = votes.entry((v.id.clone(), v.round)).or_default();
        let previous = round.get(&v.voter).copied();
        if previous != Some(v.option) {
            // Keep the memory small: a very big crowd still fits.
            if previous.is_none() && round.len() >= 100_000 {
                return Err(429);
            }
            let action = Action::PollVote {
                id: lumora_engine::model::SourceId::new(v.id.clone()),
                round: v.round,
                option: v.option,
                previous,
            };
            shared.backend.apply(action).map_err(|_| 409u16)?;
            round.insert(v.voter.clone(), v.option);
        }
    }
    // A rating may come with a comment: the first from each phone counts.
    if !v.comment.trim().is_empty() {
        let key = (v.id.clone(), v.round, v.voter);
        let mut done = lock(&shared.commented);
        if done.contains(&key) {
            return Err(429);
        }
        if done.len() >= 200_000 {
            done.clear();
        }
        shared
            .backend
            .apply(Action::PollComment {
                id: lumora_engine::model::SourceId::new(v.id),
                round: v.round,
                stars: u8::try_from(v.option + 1).unwrap_or(0),
                text: v.comment,
            })
            .map_err(|_| 409u16)?;
        done.insert(key);
    }
    Ok(())
}

/// Wrong PINs one address may send before it has to wait.
const FREE_GUESSES: u32 = 5;
/// The first wait; it doubles with every wrong PIN after that (up to `MAX_WAIT`).
const FIRST_WAIT: Duration = Duration::from_secs(60);
const MAX_WAIT: Duration = Duration::from_secs(15 * 60);

/// How long an address with this many wrong PINs must wait after the last one.
fn wait_after(wrong: u32) -> Duration {
    if wrong < FREE_GUESSES {
        return Duration::ZERO;
    }
    let doublings = (wrong - FREE_GUESSES).min(10);
    FIRST_WAIT.saturating_mul(1 << doublings).min(MAX_WAIT)
}

/// The PIN, checked so it can't be guessed: a phone (address) that sends
/// `FREE_GUESSES` wrong ones waits a minute, then longer each time; and
/// wrong PINs are answered one at a time, half a second each, so even many
/// phones together try at most two a second. 401: wrong; 429: wait; 410: a
/// speaker's device the operator disconnected.
///
/// The phone remote's PIN gives full access; the speaker's PIN, the slides only.
fn check_pin(shared: &Shared, request: &Request, query: &str) -> Result<Access, u16> {
    let ip = ip_of(request);
    let now = std::time::Instant::now();
    if let Some(&(wrong, last)) = lock(&shared.guesses).get(&ip) {
        if now.duration_since(last) < wait_after(wrong) {
            return Err(429);
        }
    }
    if let Some(access) = authorised(shared, request, query) {
        lock(&shared.guesses).remove(&ip);
        if access == Access::Speaker && lock(&shared.kicked).contains(&ip) {
            return Err(410);
        }
        return Ok(access);
    }
    {
        let mut guesses = lock(&shared.guesses);
        // Forget addresses that stopped long ago (memory stays small).
        guesses.retain(|_, (_, last)| now.duration_since(*last) < MAX_WAIT * 2);
        let e = guesses.entry(ip).or_insert((0, now));
        *e = (e.0.saturating_add(1), now);
    }
    let _one_at_a_time = lock(&shared.slow);
    std::thread::sleep(Duration::from_millis(500));
    Err(401)
}

/// The phone remote's PIN only (the speaker's PIN is refused with 403).
fn check_full(shared: &Shared, request: &Request, query: &str) -> Result<(), u16> {
    match check_pin(shared, request, query)? {
        Access::Full => Ok(()),
        Access::Speaker => Err(403),
    }
}

fn ip_of(request: &Request) -> IpAddr {
    request
        .remote_addr()
        .map_or(IpAddr::from([0, 0, 0, 0]), SocketAddr::ip)
}

/// What a phone is told when its PIN is refused.
fn pin_refused(status: u16) -> &'static str {
    match status {
        429 => r#"{"code":"tooManyTries"}"#,
        410 => r#"{"code":"disconnected"}"#,
        403 => r#"{"code":"onlySlides"}"#,
        _ => r#"{"code":"wrongPin"}"#,
    }
}

fn authorised(shared: &Shared, request: &Request, query: &str) -> Option<Access> {
    // The control API's token works here too (Companion's HTTP buttons).
    let token = lock(&shared.api_token).clone();
    if token.len() >= 16 {
        let given = crate::api::token_from(
            request
                .headers()
                .iter()
                .map(|h| (h.field.as_str().as_str(), h.value.as_str())),
            query,
        );
        if given.is_some_and(|g| same(g.as_bytes(), token.as_bytes())) {
            return Some(Access::Full);
        }
    }
    let pin = lock(&shared.pin).clone();
    let speaker_pin = lock(&shared.speaker_pin).clone();
    let given = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("X-Lumora-Pin"))
        .map(|h| h.value.as_str().to_owned())
        .or_else(|| {
            query
                .split('&')
                .find_map(|kv| kv.strip_prefix("pin="))
                .map(str::to_owned)
        })?;
    // Both compared every time, so the answer takes the same time either way.
    let full = same(given.as_bytes(), pin.as_bytes());
    let slides = same(given.as_bytes(), speaker_pin.as_bytes());
    if full {
        Some(Access::Full)
    } else if slides {
        Some(Access::Speaker)
    } else {
        None
    }
}

/// Equal, taking the same time whichever character differs.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

fn action(shared: &Shared, request: &mut Request, access: Access) -> Result<(), (u16, String)> {
    let mut body = String::new();
    request
        .as_reader()
        .take(MAX_BODY)
        .read_to_string(&mut body)
        .map_err(|_| (400, r#"{"code":"badRequest"}"#.to_owned()))?;
    let action: Action =
        serde_json::from_str(&body).map_err(|_| (400, r#"{"code":"badRequest"}"#.to_owned()))?;
    match access {
        Access::Full => {
            if !allowed(&action) {
                return Err((403, r#"{"code":"notFromRemote"}"#.to_owned()));
            }
        }
        // The speaker: the slides only, while the operator allows it, and not too fast.
        Access::Speaker => {
            let rules = *lock(&shared.rules);
            speaker::speaker_may(&action, rules).map_err(|r| (r.status(), r.body().to_owned()))?;
            if !speaker::click_allowed(&mut lock(&shared.clicks), ip_of(request), now_ms()) {
                return Err((429, r#"{"code":"slowDown"}"#.to_owned()));
            }
        }
    }
    shared
        .backend
        .apply(action)
        .map_err(|e| (400, serde_json::to_string(&e).unwrap_or_default()))
}

fn app_command(shared: &Shared, request: &mut Request) -> Result<(), (u16, String)> {
    let mut body = String::new();
    request
        .as_reader()
        .take(4096)
        .read_to_string(&mut body)
        .map_err(|_| (400, r#"{"code":"badRequest"}"#.to_owned()))?;
    let command = serde_json::from_str::<AppCommand>(&body)
        .ok()
        .filter(AppCommand::valid)
        .ok_or_else(|| (400, r#"{"code":"badRequest"}"#.to_owned()))?;
    shared.backend.app_command(command).map_err(|e| {
        (
            503,
            serde_json::json!({"code": "notAvailable", "error": e}).to_string(),
        )
    })
}

/// A slide's picture, for the slides page. Only pictures that are slides
/// are ever sent (never any other file on this computer).
fn slide_picture(shared: &Shared, request: Request, query: &str) {
    let q = crate::control::parse_query(query);
    let get = |k: &str| {
        q.iter()
            .find(|(key, _)| key == k)
            .map(|(_, v)| v.as_str())
            .unwrap_or_default()
    };
    let index = get("n").parse::<usize>().unwrap_or(usize::MAX);
    let path = shared
        .backend
        .snapshot()
        .and_then(|s| show_of(&s))
        .and_then(|show| speaker::slide_picture(&show, get("id"), index));
    let Some((path, kind)) = path.and_then(|p| speaker::picture_type(&p).map(|k| (p, k))) else {
        return json(request, 404, r#"{"code":"noPicture"}"#);
    };
    let data = std::fs::File::open(&path).and_then(|f| {
        let mut data = Vec::new();
        f.take(MAX_SLIDE_PICTURE).read_to_end(&mut data)?;
        Ok(data)
    });
    match data {
        Ok(data) => {
            // The address carries a tag of the picture's file, so it can be kept a while.
            let response = Response::from_data(data)
                .with_header(header("Content-Type", kind))
                .with_header(header("Cache-Control", "private, max-age=3600"));
            let _ = request.respond(response);
        }
        Err(_) => json(request, 404, r#"{"code":"noPicture"}"#),
    }
}

/// Live updates for one phone, until it goes away. `slides`: the slides
/// page (sent the slides view, not the whole show).
fn stream(shared: &Shared, request: Request, access: Access, slides: bool) {
    let Some(snapshot) = shared.backend.snapshot() else {
        return json(request, 503, r#"{"code":"starting"}"#);
    };
    let first = if slides {
        let Some(event) = slides_event(&snapshot, *lock(&shared.rules)) else {
            return json(request, 503, r#"{"code":"starting"}"#);
        };
        event
    } else {
        show_event(&snapshot)
    };
    let ip = ip_of(&request);
    let device = request
        .headers()
        .iter()
        .find(|h| h.field.equiv("User-Agent"))
        .map_or("web browser", |h| speaker::device_name(h.value.as_str()));
    let (tx, rx) = mpsc::sync_channel::<String>(PHONE_QUEUE);
    let mut out = request.into_writer();
    let head = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-store\r\nConnection: keep-alive\r\n\r\n";
    // What is running, once the control window has said (control surfaces show it).
    let app = Some(lock(&shared.app_state).clone())
        .filter(|s| s != "{}" && !slides && access == Access::Full)
        .map(|s| app_event(&s))
        .unwrap_or_default();
    if out
        .write_all(head.as_bytes())
        .and_then(|()| out.write_all(first.as_bytes()))
        .and_then(|()| out.write_all(app.as_bytes()))
        .and_then(|()| out.flush())
        .is_err()
    {
        return;
    }
    let id = {
        let mut next = lock(&shared.next_phone);
        *next += 1;
        *next
    };
    lock(&shared.phones).push(Phone {
        id,
        tx,
        slides,
        access,
        device,
        ip,
    });
    shared.backend.phones_changed();
    while let Ok(message) = rx.recv() {
        if out
            .write_all(message.as_bytes())
            .and_then(|()| out.flush())
            .is_err()
        {
            break;
        }
    }
    let had = {
        let mut phones = lock(&shared.phones);
        let before = phones.len();
        phones.retain(|p| p.id != id);
        before != phones.len()
    };
    if had {
        shared.backend.phones_changed();
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn the_wifi_address_comes_before_the_computers_virtual_networks() {
        use std::net::Ipv4Addr;
        let ip = |a, b, c, d| IpAddr::V4(Ipv4Addr::new(a, b, c, d));
        let wifi = super::address_rank("Wi-Fi", ip(192, 168, 1, 20), false);
        let hyperv = super::address_rank("vEthernet (Default Switch)", ip(172, 20, 0, 1), false);
        let wsl = super::address_rank("vEthernet (WSL)", ip(192, 168, 50, 1), false);
        let vpn = super::address_rank("Office", ip(10, 8, 0, 2), true);
        let cable = super::address_rank("Ethernet 2", ip(10, 0, 0, 5), false);
        assert!(wifi < hyperv && wifi < wsl && wifi < vpn);
        assert!(cable < hyperv && cable < vpn);
        assert!(wifi < cable);
    }
    use super::*;
    use lumora_engine::{Engine, ScreenId};
    use std::io::{BufRead, BufReader};
    use std::sync::atomic::{AtomicU16, Ordering};

    struct Fake {
        engine: Mutex<Engine>,
    }

    impl Backend for Arc<Fake> {
        fn snapshot(&self) -> Option<String> {
            let e = lock(&self.engine);
            Some(format!(
                "{{\"revision\":{},\"show\":{}}}",
                e.revision(),
                serde_json::to_string(e.show()).unwrap()
            ))
        }
        fn apply(&self, action: Action) -> Result<(), ActionError> {
            lock(&self.engine).apply(action, now_ms()).map(|_| ())
        }
        fn phones_changed(&self) {}
    }

    // Each test gets its own ports.
    static PORT: AtomicU16 = AtomicU16::new(18_765);

    fn remote() -> (Remote, Arc<Fake>) {
        let fake = Arc::new(Fake {
            engine: Mutex::new(Engine::new()),
        });
        let first = PORT.fetch_add(PORTS_TO_TRY, Ordering::SeqCst);
        let r = Remote::new(None, first, Arc::clone(&fake));
        (r, fake)
    }

    fn request(port: u16, method: &str, path: &str, pin: &str, body: &str) -> (u16, String) {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s,
            "{method} {path} HTTP/1.1\r\nHost: x\r\nX-Lumora-Pin: {pin}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut raw = Vec::new();
        s.read_to_end(&mut raw).unwrap();
        let text = String::from_utf8_lossy(&raw).into_owned();
        let status = text[9..12].parse().unwrap();
        let body = text
            .split_once("\r\n\r\n")
            .map(|(_, b)| b.to_owned())
            .unwrap_or_default();
        (status, body)
    }

    #[test]
    fn a_phone_can_tap_scroll_and_reload_a_web_page_input() {
        let tap: AppCommand =
            serde_json::from_str(r#"{"command":"page","id":"web","x":0.5,"y":0.25}"#).unwrap();
        assert_eq!(
            tap,
            AppCommand::Page {
                id: "web".into(),
                x: 0.5,
                y: 0.25,
                scroll: 0.0
            }
        );
        assert!(tap.valid());
        let off: AppCommand =
            serde_json::from_str(r#"{"command":"page","id":"web","x":1.5,"y":0.25}"#).unwrap();
        assert!(!off.valid(), "off the page");
        let nav: AppCommand =
            serde_json::from_str(r#"{"command":"pageNav","id":"web","how":"reload"}"#).unwrap();
        assert!(nav.valid());
        let bad: AppCommand =
            serde_json::from_str(r#"{"command":"pageNav","id":"web","how":"close"}"#).unwrap();
        assert!(!bad.valid());
    }

    #[test]
    fn a_phone_that_stopped_reading_is_let_go() {
        let (r, _) = remote();
        let (tx, rx) = mpsc::sync_channel(PHONE_QUEUE);
        lock(&r.shared.phones).push(Phone {
            id: 1,
            tx,
            slides: false,
            access: Access::Full,
            device: "iPhone",
            ip: IpAddr::from([127, 0, 0, 1]),
        });
        // Hours of changes to a phone whose connection went quiet.
        for _ in 0..PHONE_QUEUE * 10 {
            r.shared.send_all("update");
        }
        assert_eq!(r.shared.phone_count(), 0, "let go, not queued forever");
        assert_eq!(rx.try_iter().count(), PHONE_QUEUE);
    }

    #[test]
    fn a_phone_may_black_out_the_visuals_but_not_change_their_settings() {
        use lumora_engine::visuals::VisualsPatch;
        let black = Action::UpdateVisuals {
            patch: VisualsPatch {
                blackout: Some(true),
                ..VisualsPatch::default()
            },
        };
        assert!(allowed(&black));
        let more = Action::UpdateVisuals {
            patch: VisualsPatch {
                blackout: Some(true),
                strobe: Some(true),
                ..VisualsPatch::default()
            },
        };
        assert!(!allowed(&more));
        assert!(allowed(&Action::VisualsLook {
            slot: 0,
            store: false
        }));
        assert!(!allowed(&Action::VisualsLook {
            slot: 0,
            store: true
        }));
    }

    #[test]
    fn a_guest_and_the_crew_chat_backstage() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        lock(&fake.engine)
            .apply(
                Action::AddSource {
                    source: serde_json::from_value(serde_json::json!({
                        "id": "g", "name": "Dana", "kind": {"type": "guest", "room": "lumoraabc123xyz", "reload": 0}
                    }))
                    .unwrap(),
                },
                1,
            )
            .unwrap();
        // A room no guest has: nothing shown, nothing taken.
        assert_eq!(
            request(port, "GET", "/api/backstage?room=lumoranobody1", "", "").0,
            404
        );
        assert_eq!(
            request(
                port,
                "POST",
                "/api/backstage?room=lumoranobody1",
                "",
                r#"{"text":"hi"}"#
            )
            .0,
            404
        );
        let (status, body) = request(port, "GET", "/api/backstage?room=lumoraabc123xyz", "", "");
        assert_eq!(status, 200);
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(v["name"], "Dana");
        assert_eq!(v["at"], "waiting");
        // The guest writes; empty lines are refused, and so is a second line at once.
        let post = |text: &str| {
            request(
                port,
                "POST",
                "/api/backstage?room=lumoraabc123xyz",
                "",
                &serde_json::json!({ "text": text }).to_string(),
            )
            .0
        };
        assert_eq!(post("   "), 400);
        assert_eq!(post("Ready when you are\n"), 200);
        assert_eq!(post("again"), 429);
        // The crew answers from Lumora.
        assert!(r.backstage_send("lumoraabc123xyz", "   ").is_err());
        let st = r
            .backstage_send("lumoraabc123xyz", "You're on after the song")
            .unwrap();
        let chat = &st.backstage[0];
        assert_eq!(chat.room, "lumoraabc123xyz");
        assert_eq!(
            chat.lines
                .iter()
                .map(|l| (l.crew, l.text.as_str()))
                .collect::<Vec<_>>(),
            [
                (false, "Ready when you are"),
                (true, "You're on after the song")
            ]
        );
        // Lined up, then on air: the guest's page says so.
        lock(&fake.engine)
            .apply(
                Action::SetPreview {
                    screen: ScreenId::Live,
                    source_id: Some(lumora_engine::model::SourceId::new("g")),
                },
                2,
            )
            .unwrap();
        let at = |r: &(u16, String)| {
            serde_json::from_str::<serde_json::Value>(&r.1).unwrap()["at"].clone()
        };
        assert_eq!(
            at(&request(
                port,
                "GET",
                "/api/backstage?room=lumoraabc123xyz",
                "",
                ""
            )),
            "next"
        );
        lock(&fake.engine)
            .apply(
                Action::CutTo {
                    screen: ScreenId::Live,
                    source_id: lumora_engine::model::SourceId::new("g"),
                },
                3,
            )
            .unwrap();
        let seen = request(port, "GET", "/api/backstage?room=lumoraabc123xyz", "", "");
        assert_eq!(at(&seen), "live");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&seen.1).unwrap()["lines"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
    }

    #[test]
    fn a_backstage_line_is_plain_short_text() {
        assert_eq!(chat_text("  hi\tthere \n"), Some("hi there".to_owned()));
        assert_eq!(chat_text("\n\r "), None);
        assert_eq!(
            chat_text(&"a".repeat(900)).unwrap().chars().count(),
            MAX_CHAT_TEXT
        );
        assert!(valid_room("lumoraabc123"));
        assert!(!valid_room("lumora abc"));
        assert!(!valid_room("abc"));
    }

    #[test]
    fn the_internet_link_answers_a_guest_backstage_but_not_the_remote() {
        assert!(audience_path("/backstage"));
        assert!(audience_path("/api/backstage"));
        assert!(!audience_path("/api/action"));
    }

    #[test]
    fn the_audience_votes_once_each_without_the_pin() {
        let (r, fake) = remote();
        let st = r.set_enabled(true);
        let port = st.port.unwrap();
        let poll = lumora_engine::poll::Poll::default();
        {
            let mut e = lock(&fake.engine);
            e.apply(
                Action::AddSource {
                    source: serde_json::from_value(serde_json::json!({
                        "id": "p", "name": "Poll", "kind": {"type": "poll"}
                    }))
                    .unwrap(),
                },
                1,
            )
            .unwrap();
        }
        let body = |option: usize, voter: &str| {
            format!(
                r#"{{"id":"p","round":{},"option":{option},"voter":"{voter}"}}"#,
                poll.round + 1
            )
        };
        // Closed: nothing shown, votes refused.
        assert_eq!(request(port, "GET", "/api/polls", "", "").1, "[]");
        assert_eq!(request(port, "POST", "/api/vote", "", &body(0, "a")).0, 409);
        lock(&fake.engine)
            .apply(
                Action::PollOpen {
                    id: lumora_engine::model::SourceId::new("p"),
                    value: true,
                },
                2,
            )
            .unwrap();
        let (code, list) = request(port, "GET", "/api/polls", "", "");
        assert_eq!(code, 200);
        assert!(list.contains("What should we play next?") && !list.contains("votes"));
        assert_eq!(request(port, "POST", "/api/vote", "", &body(0, "a")).0, 200);
        assert_eq!(
            request(port, "POST", "/api/vote", "", &body(0, "a")).0,
            200,
            "same vote again: counted once"
        );
        assert_eq!(
            request(port, "POST", "/api/vote", "", &body(2, "a")).0,
            200,
            "changed their mind"
        );
        assert_eq!(request(port, "POST", "/api/vote", "", &body(2, "b")).0, 200);
        let votes = match &lock(&fake.engine).show().sources[0].kind {
            lumora_engine::SourceKind::Poll(p) => p.votes.clone(),
            _ => unreachable!(),
        };
        assert_eq!(votes, vec![0, 0, 2]);
        assert_eq!(request(port, "GET", "/vote", "", "").0, 200);

        // Questions: only while open, and not too often from one phone.
        let q = r#"{"author":"Ana","text":"When is the break?","voter":"a"}"#;
        assert_eq!(request(port, "POST", "/api/ask", "", q).0, 409);
        lock(&fake.engine)
            .apply(Action::QnaOpen { value: true }, 3)
            .unwrap();
        assert!(request(port, "GET", "/api/audience", "", "")
            .1
            .contains(r#""questions":true"#));
        assert_eq!(request(port, "POST", "/api/ask", "", q).0, 200);
        assert_eq!(request(port, "POST", "/api/ask", "", q).0, 429, "too soon");
        assert_eq!(
            lock(&fake.engine).show().qna.questions[0].text,
            "When is the break?"
        );
    }

    fn add_poll(fake: &Fake, kind: &str) {
        let mut e = lock(&fake.engine);
        e.apply(
            Action::AddSource {
                source: serde_json::from_value(serde_json::json!({
                    "id": "p", "name": "Poll", "kind": {"type": "poll", "kind": kind}
                }))
                .unwrap(),
            },
            1,
        )
        .unwrap();
        e.apply(
            Action::PollOpen {
                id: lumora_engine::model::SourceId::new("p"),
                value: true,
            },
            2,
        )
        .unwrap();
    }

    fn the_poll(fake: &Fake) -> lumora_engine::poll::Poll {
        match &lock(&fake.engine).show().sources[0].kind {
            lumora_engine::SourceKind::Poll(p) => (**p).clone(),
            _ => unreachable!(),
        }
    }

    #[test]
    fn phones_send_up_to_three_words_to_a_word_cloud() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        add_poll(&fake, "words");
        let round = the_poll(&fake).round;
        let (_, list) = request(port, "GET", "/api/polls", "", "");
        assert!(list.contains(r#""kind":"words""#), "{list}");
        let send = |text: &str, voter: &str| {
            let body = serde_json::json!({"id": "p", "round": round, "text": text, "voter": voter});
            request(port, "POST", "/api/word", "", &body.to_string()).0
        };
        assert_eq!(send("Joy", "a"), 200);
        assert_eq!(send("calm", "a"), 429, "one a second");
        assert_eq!(send("  ", "b"), 400);
        assert_eq!(send("joy", "b"), 200);
        let p = the_poll(&fake);
        assert_eq!((p.words.len(), p.words[0].count), (1, 2));
        // The fourth word from one phone is refused.
        let mut words = lock(&r.shared.words);
        words
            .get_mut(&("p".to_owned(), round))
            .unwrap()
            .insert("a".to_owned(), (WORDS_PER_PHONE, 0));
        drop(words);
        assert_eq!(send("more", "a"), 429);
    }

    #[test]
    fn ratings_take_stars_and_one_comment_from_each_phone() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        add_poll(&fake, "rating");
        let round = the_poll(&fake).round;
        let rate = |option: usize, voter: &str, comment: &str| {
            let body = serde_json::json!({"id": "p", "round": round, "option": option, "voter": voter, "comment": comment});
            request(port, "POST", "/api/vote", "", &body.to_string()).0
        };
        assert_eq!(rate(4, "a", "Great talk"), 200);
        assert_eq!(rate(4, "a", "Again"), 429, "one comment each");
        assert_eq!(rate(2, "b", ""), 200);
        let p = the_poll(&fake);
        assert_eq!(p.votes, vec![0, 0, 1, 0, 1]);
        assert_eq!(p.comments.len(), 1);
        assert_eq!(
            (p.comments[0].stars, p.comments[0].text.as_str()),
            (5, "Great talk")
        );
    }

    #[test]
    fn phones_vote_questions_up_once_and_see_only_approved_ones() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        lock(&fake.engine)
            .apply(Action::QnaOpen { value: true }, 1)
            .unwrap();
        let ask = r#"{"author":"Ana","text":"Will the slides be shared?","voter":"a"}"#;
        assert_eq!(request(port, "POST", "/api/ask", "", ask).0, 200);
        let aud = request(port, "GET", "/api/audience?voter=b", "", "").1;
        assert!(aud.contains("Will the slides be shared?"), "{aud}");
        let up = |voter: &str, up: bool| {
            let body = serde_json::json!({"question": 1, "up": up, "voter": voter});
            request(port, "POST", "/api/ask/vote", "", &body.to_string()).0
        };
        assert_eq!(up("b", true), 200);
        assert_eq!(up("b", true), 200, "twice counts once");
        assert_eq!(up("c", true), 200);
        assert_eq!(lock(&fake.engine).show().qna.questions[0].votes, 2);
        assert_eq!(up("c", false), 200, "taken back");
        assert_eq!(lock(&fake.engine).show().qna.questions[0].votes, 1);
        let mine = request(port, "GET", "/api/audience?voter=b", "", "").1;
        assert!(mine.contains(r#""mine":true"#), "{mine}");

        // Held for approval: nobody sees it, nobody can vote for it.
        lock(&fake.engine)
            .apply(Action::QnaModerate { value: true }, 2)
            .unwrap();
        let held = r#"{"author":"","text":"Something rude","voter":"d"}"#;
        assert_eq!(request(port, "POST", "/api/ask", "", held).0, 200);
        assert!(!request(port, "GET", "/api/audience", "", "")
            .1
            .contains("Something rude"));
        let body = serde_json::json!({"question": 2, "up": true, "voter": "e"});
        assert_eq!(
            request(port, "POST", "/api/ask/vote", "", &body.to_string()).0,
            409
        );
        lock(&fake.engine)
            .apply(
                Action::QnaApprove {
                    question: 2,
                    value: true,
                },
                3,
            )
            .unwrap();
        assert!(request(port, "GET", "/api/audience", "", "")
            .1
            .contains("Something rude"));
    }

    #[test]
    fn reactions_from_phones_reach_the_show_in_batches() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        let tap = |kind: usize, voter: &str| {
            let body = serde_json::json!({"id": "rx", "kind": kind, "voter": voter});
            request(port, "POST", "/api/react", "", &body.to_string()).0
        };
        lock(&fake.engine)
            .apply(
                Action::AddSource {
                    source: serde_json::from_value(serde_json::json!({
                        "id": "rx", "name": "Reactions", "kind": {"type": "reactions"}
                    }))
                    .unwrap(),
                },
                1,
            )
            .unwrap();
        assert_eq!(tap(0, "a"), 409, "closed");
        lock(&fake.engine)
            .apply(
                Action::ReactionsOpen {
                    id: lumora_engine::model::SourceId::new("rx"),
                    value: true,
                },
                2,
            )
            .unwrap();
        assert!(request(port, "GET", "/api/audience", "", "")
            .1
            .contains(r#""reactions":[{"id":"rx"}]"#));
        assert_eq!(tap(0, "a"), 200);
        assert_eq!(tap(0, "a"), 429, "too fast from one phone");
        assert_eq!(tap(3, "b"), 200);
        assert_eq!(tap(9, "c"), 400, "no such reaction");
        let counts = || match &lock(&fake.engine).show().sources[0].kind {
            lumora_engine::SourceKind::Reactions(x) => x.counts.clone(),
            _ => unreachable!(),
        };
        for _ in 0..40 {
            if counts() == vec![1, 0, 0, 1] {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert_eq!(counts(), vec![1, 0, 0, 1]);
    }

    #[test]
    fn control_surfaces_get_input_pictures_from_the_control_window() {
        let (r, _) = remote();
        let port = r.set_enabled(true).port.unwrap();
        let pin = r.status().pin;
        assert_eq!(
            request(port, "GET", "/api/picture?id=cam", "0000x", "").0,
            401
        );
        assert!(r.pictures_wanted().is_empty());
        assert!(
            !r.put_picture("cam", vec![0xFF, 0xD8, 0xFF, 1]),
            "nobody asked"
        );
        assert_eq!(request(port, "GET", "/api/picture?id=cam", &pin, "").0, 204);
        assert_eq!(r.pictures_wanted(), ["cam"]);
        assert!(!r.put_picture("cam", b"not a jpeg".to_vec()));
        assert!(!r.put_picture("cam", vec![0xFF; MAX_PICTURE + 1]));
        assert!(r.put_picture("cam", vec![0xFF, 0xD8, 0xFF, 1]));
        let (status, body) = request(port, "GET", "/api/picture?id=cam", &pin, "");
        assert_eq!(status, 200);
        assert!(!body.is_empty());
        assert_eq!(request(port, "GET", "/api/picture", &pin, "").0, 400);
    }

    #[test]
    fn phones_send_messages_and_photos_to_an_open_wall() {
        let fake = Arc::new(Fake {
            engine: Mutex::new(Engine::new()),
        });
        let dir = std::env::temp_dir().join(format!("lumora-wall-{}", now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = PORT.fetch_add(PORTS_TO_TRY, Ordering::SeqCst);
        let r = Remote::new(Some(&dir), first, Arc::clone(&fake));
        let port = r.set_enabled(true).port.unwrap();
        let wall = |f: &Fake| match &lock(&f.engine).show().sources[0].kind {
            lumora_engine::SourceKind::Wall(w) => (**w).clone(),
            _ => unreachable!(),
        };
        lock(&fake.engine)
            .apply(
                Action::AddSource {
                    source: serde_json::from_value(serde_json::json!({
                        "id": "w", "name": "Wall", "kind": {"type": "wall"}
                    }))
                    .unwrap(),
                },
                1,
            )
            .unwrap();
        let path = "/api/message?id=w&voter=a&name=Ana&text=Mazel%20tov%21";
        assert_eq!(request(port, "POST", path, "", "").0, 409, "closed");
        lock(&fake.engine)
            .apply(
                Action::WallOpen {
                    id: lumora_engine::model::SourceId::new("w"),
                    value: true,
                },
                2,
            )
            .unwrap();
        assert!(request(port, "GET", "/api/audience", "", "")
            .1
            .contains(r#""prompt":"Send a message""#));
        assert_eq!(request(port, "POST", path, "", "").0, 200);
        assert_eq!(request(port, "POST", path, "", "").0, 429, "too soon");
        let w = wall(&fake);
        assert_eq!(
            (w.messages[0].name.as_str(), w.messages[0].text.as_str()),
            ("Ana", "Mazel tov!")
        );
        assert!(!w.messages[0].approved, "waits for the operator");

        let photo_to = "/api/message?id=w&voter=b&name=Ben&text=";
        assert_eq!(request(port, "POST", photo_to, "", "not a picture").0, 415);
        // A (tiny, pretend) JPEG.
        let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3];
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s,
            "POST {photo_to} HTTP/1.1\r\nHost: x\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            jpeg.len()
        )
        .unwrap();
        s.write_all(&jpeg).unwrap();
        let mut reply = String::new();
        s.read_to_string(&mut reply).unwrap();
        assert!(reply.starts_with("HTTP/1.1 200"), "{reply}");
        let saved = wall(&fake).messages[1].photo.clone();
        assert!(saved.ends_with(".jpg"));
        assert_eq!(std::fs::read(&saved).unwrap(), jpeg);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_internet_link_answers_only_the_audience_page() {
        let (r, _) = remote();
        r.set_enabled(true);
        let st = r.set_internet(true);
        assert!(st.internet.on);
        let port = lock(&r.public).as_ref().unwrap().port;
        let (code, page) = request(port, "GET", "/", "", "");
        assert_eq!(code, 200);
        assert!(
            page.contains("Join in"),
            "the audience page, not the operator's"
        );
        assert_eq!(request(port, "GET", "/api/audience", "", "").0, 200);
        let pin = st.pin;
        for path in [
            "/index.html",
            "/remote.js",
            "/api/show",
            "/api/tally",
            "/api/do/cut",
        ] {
            assert_eq!(request(port, "GET", path, &pin, "").0, 404, "{path}");
        }
        assert_eq!(request(port, "POST", "/api/action", &pin, "{}").0, 404);
        assert!(!r.set_internet(false).internet.on);
        assert!(lock(&r.public).is_none());
    }

    #[test]
    fn phones_bid_on_the_item_being_sold() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        let id = lumora_engine::model::SourceId::new("a");
        {
            let mut e = lock(&fake.engine);
            e.apply(
                Action::AddSource {
                    source: serde_json::from_value(serde_json::json!({
                        "id": "a", "name": "Auction", "kind": {"type": "auction"}
                    }))
                    .unwrap(),
                },
                1,
            )
            .unwrap();
            e.apply(
                Action::AuctionSetItem {
                    id: id.clone(),
                    item: lumora_engine::auction::AuctionItem {
                        name: "Kiddush cup".into(),
                        start: 100,
                        step: 25,
                        ..Default::default()
                    },
                },
                2,
            )
            .unwrap();
        }
        let item = match &lock(&fake.engine).show().sources[0].kind {
            lumora_engine::SourceKind::Auction(a) => a.items[0].id,
            _ => unreachable!(),
        };
        let body = |amount: u64, voter: &str| {
            format!(
                r#"{{"id":"a","item":{item},"name":"Ana","amount":{amount},"voter":"{voter}"}}"#
            )
        };
        assert_eq!(
            request(port, "POST", "/api/bid", "", &body(100, "a")).0,
            409,
            "closed"
        );
        lock(&fake.engine)
            .apply(Action::AuctionOpen { id, value: true }, 3)
            .unwrap();
        let aud = request(port, "GET", "/api/audience", "", "").1;
        assert!(
            aud.contains("Kiddush cup") && aud.contains(r#""min":100"#),
            "{aud}"
        );
        assert_eq!(
            request(port, "POST", "/api/bid", "", &body(100, "a")).0,
            200
        );
        assert_eq!(
            request(port, "POST", "/api/bid", "", &body(500, "a")).0,
            429,
            "too soon"
        );
        let (code, why) = request(port, "POST", "/api/bid", "", &body(110, "b"));
        assert_eq!(code, 409);
        assert!(why.contains("at least 125"), "{why}");
        assert!(request(port, "GET", "/api/audience", "", "")
            .1
            .contains(r#""min":125"#));
    }

    #[test]
    fn phones_play_trivia() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        let id = lumora_engine::model::SourceId::new("t");
        {
            let mut e = lock(&fake.engine);
            e.apply(
                Action::AddSource {
                    source: serde_json::from_value(serde_json::json!({
                        "id": "t", "name": "Trivia", "kind": {"type": "trivia", "questions": [
                            {"text": "How many days of Chanukah?", "options": ["7", "8"], "correct": 1, "seconds": 30}
                        ]}
                    }))
                    .unwrap(),
                },
                1,
            )
            .unwrap();
        }
        let a = r#"{"id":"t","question":0,"option":1,"name":"Ana","voter":"a"}"#;
        assert_eq!(
            request(port, "POST", "/api/answer", "", a).0,
            409,
            "not asked yet"
        );
        let before = request(port, "GET", "/api/audience?voter=a", "", "").1;
        assert!(
            !before.contains("Chanukah"),
            "the question stays hidden until asked"
        );
        lock(&fake.engine)
            .apply(
                Action::TriviaAsk {
                    id: id.clone(),
                    index: 0,
                },
                now_ms(),
            )
            .unwrap();
        let asking = request(port, "GET", "/api/audience?voter=a", "", "").1;
        assert!(
            asking.contains("Chanukah") && asking.contains(r#""correct":null"#),
            "{asking}"
        );
        assert_eq!(request(port, "POST", "/api/answer", "", a).0, 200);
        assert_eq!(request(port, "POST", "/api/answer", "", a).0, 409, "once");
        lock(&fake.engine)
            .apply(Action::TriviaReveal { id }, now_ms())
            .unwrap();
        let shown = request(port, "GET", "/api/audience?voter=a", "", "").1;
        assert!(
            shown.contains(r#""correct":1"#) && shown.contains(r#""place":1"#),
            "{shown}"
        );
    }

    #[test]
    fn phones_find_their_table_but_never_see_the_whole_list() {
        let (r, fake) = remote();
        let port = r.set_enabled(true).port.unwrap();
        lock(&fake.engine)
            .apply(
                Action::AddSource {
                    source: serde_json::from_value(serde_json::json!({
                        "id": "s", "name": "Seats", "kind": {"type": "seating", "guests": [
                            {"name": "Cohen, David", "table": "12"}, {"name": "Levi, Sarah", "table": "4"}
                        ]}
                    }))
                    .unwrap(),
                },
                1,
            )
            .unwrap();
        let aud = request(port, "GET", "/api/audience", "", "").1;
        assert!(
            aud.contains(r#""seating":[{"#) && !aud.contains("Cohen"),
            "{aud}"
        );
        let (code, found) = request(port, "GET", "/api/seat?id=s&name=sarah", "", "");
        assert_eq!(code, 200);
        assert!(
            found.contains(r#""table":"4""#) && !found.contains("Cohen"),
            "{found}"
        );
        assert_eq!(
            request(port, "GET", "/api/seat?id=s&name=x", "", "").1,
            "[]",
            "too short"
        );
    }

    #[test]
    fn off_until_switched_on() {
        let (r, _) = remote();
        let st = r.status();
        assert!(!st.enabled && !st.running && st.port.is_none());
        assert!(valid_pin(&st.pin));
    }

    #[test]
    fn a_phone_with_the_pin_can_take_and_one_without_cannot() {
        let (r, fake) = remote();
        let st = r.set_enabled(true);
        let port = st.port.expect("listening");
        let add = r##"{"type":"addSource","source":{"id":"a","name":"A","kind":{"type":"color","color":"#ff0000"}}}"##;
        lock(&fake.engine)
            .apply(serde_json::from_str(add).unwrap(), 0)
            .unwrap();

        let preview = r#"{"type":"setPreview","screen":"live","sourceId":"a"}"#;
        assert_eq!(
            request(port, "POST", "/api/action", "0000x", preview).0,
            401
        );
        assert_eq!(
            request(port, "POST", "/api/action", &st.pin, preview).0,
            200
        );
        let (status, _) = request(
            port,
            "POST",
            "/api/action",
            &st.pin,
            r#"{"type":"take","screen":"live","transition":"cut"}"#,
        );
        assert_eq!(status, 200);
        assert_eq!(
            lock(&fake.engine)
                .show()
                .screens
                .get(ScreenId::Live)
                .program,
            Some(lumora_engine::SourceId::new("a"))
        );
    }

    #[test]
    fn guessing_the_pin_is_stopped() {
        let (r, _) = remote();
        let st = r.set_enabled(true);
        let port = st.port.expect("listening");
        let wrong = if st.pin == "0000" { "1111" } else { "0000" };
        for _ in 0..FREE_GUESSES {
            assert_eq!(request(port, "POST", "/api/check", wrong, "").0, 401);
        }
        // Now even the right PIN must wait (from this address).
        assert_eq!(request(port, "POST", "/api/check", &st.pin, "").0, 429);
        assert_eq!(request(port, "GET", "/api/tally", &st.pin, "").0, 429);
        assert_eq!(wait_after(FREE_GUESSES - 1), Duration::ZERO);
        assert_eq!(wait_after(FREE_GUESSES), FIRST_WAIT);
        assert_eq!(wait_after(FREE_GUESSES + 1), FIRST_WAIT * 2);
        assert_eq!(wait_after(1000), MAX_WAIT);
        assert!(same(b"1234", b"1234") && !same(b"1234", b"1235") && !same(b"123", b"1234"));
    }

    #[test]
    fn photos_are_limited_for_everyone_together() {
        let mut times = std::collections::VecDeque::new();
        for _ in 0..PHOTOS_PER_MINUTE {
            assert!(photo_allowed(&mut times, 1_000));
        }
        assert!(!photo_allowed(&mut times, 30_000));
        assert!(photo_allowed(&mut times, 61_000));
    }

    #[test]
    fn a_phone_cannot_change_the_setup() {
        let (r, _) = remote();
        let st = r.set_enabled(true);
        let port = st.port.unwrap();
        let (status, body) = request(
            port,
            "POST",
            "/api/action",
            &st.pin,
            r#"{"type":"removeSource","id":"a"}"#,
        );
        assert_eq!(status, 403);
        assert!(body.contains("notFromRemote"));
        let (status, body) = request(
            port,
            "POST",
            "/api/action",
            &st.pin,
            r#"{"type":"take","screen":"live"}"#,
        );
        assert_eq!(status, 400, "engine refusals come back: {body}");
        assert!(body.contains("nothingInPreview"));
    }

    #[test]
    fn serves_the_page_and_the_show() {
        let (r, _) = remote();
        let st = r.set_enabled(true);
        let port = st.port.unwrap();
        let (status, page) = request(port, "GET", "/", "", "");
        assert_eq!(status, 200);
        assert!(page.contains("remote.js"));
        assert!(page.contains("manifest.webmanifest"));
        // Added to a phone's home screen, it opens like an app.
        let (status, manifest) = request(port, "GET", "/manifest.webmanifest", "", "");
        assert_eq!(status, 200);
        let m: serde_json::Value = serde_json::from_str(&manifest).unwrap();
        assert_eq!(m["display"], "standalone");
        assert_eq!(
            request(port, "GET", m["icons"][0]["src"].as_str().unwrap(), "", "").0,
            200
        );
        let (status, body) = request(port, "GET", "/api/show", &st.pin, "");
        assert_eq!(status, 200);
        let v: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert!(v["now"].as_u64().unwrap() > 0);
        assert!(v["snapshot"]["show"]["screens"].is_object());
    }

    /// A remote with a slideshow ("talk", 3 slides) and a camera ("cam") in Next.
    fn with_slides() -> (Remote, Arc<Fake>, RemoteStatus) {
        let (r, fake) = remote();
        let st = r.set_enabled(true);
        {
            let mut e = lock(&fake.engine);
            for add in [
                r##"{"type":"addSource","source":{"id":"cam","name":"Camera","kind":{"type":"color","color":"#ff0000"}}}"##,
                r#"{"type":"addSource","source":{"id":"talk","name":"Talk","kind":{"type":"slideshow"}}}"#,
                r#"{"type":"updateSlideshow","id":"talk","slideshow":{"slides":[{"type":"image","path":"/nowhere/1.png","notes":"Hello"},{"type":"image","path":"/nowhere/2.png"},{"type":"image","path":"/nowhere/3.png"}]}}"#,
                r#"{"type":"cutTo","screen":"live","sourceId":"talk"}"#,
                r#"{"type":"setPreview","screen":"live","sourceId":"cam"}"#,
            ] {
                e.apply(serde_json::from_str(add).unwrap(), 0).unwrap();
            }
        }
        (r, fake, st)
    }

    fn current_slide(fake: &Fake) -> usize {
        match &lock(&fake.engine)
            .show()
            .source(&lumora_engine::SourceId::new("talk"))
            .unwrap()
            .kind
        {
            lumora_engine::SourceKind::Slideshow(sh) => sh.current,
            _ => unreachable!(),
        }
    }

    #[test]
    fn the_speaker_pin_changes_slides_and_nothing_else() {
        let (r, fake, st) = with_slides();
        let port = st.port.unwrap();
        let sp = st.speaker.pin.clone();
        assert!(speaker::valid_speaker_pin(&sp));
        let (status, body) = request(port, "POST", "/api/check", &sp, "");
        assert_eq!((status, body.as_str()), (200, r#"{"access":"speaker"}"#));
        let (_, body) = request(port, "POST", "/api/check", &st.pin, "");
        assert_eq!(body, r#"{"access":"full"}"#);

        let next = r#"{"type":"slideNext","id":"talk"}"#;
        assert_eq!(request(port, "POST", "/api/action", &sp, next).0, 200);
        assert_eq!(current_slide(&fake), 1);
        // Never a camera, never TAKE, never PANIC.
        for never in [
            r#"{"type":"take","screen":"live","transition":"cut"}"#,
            r#"{"type":"cutTo","screen":"live","sourceId":"cam"}"#,
            r#"{"type":"panic","value":true}"#,
            r#"{"type":"setBlank","screens":["live"],"value":true}"#,
        ] {
            let (status, body) = request(port, "POST", "/api/action", &sp, never);
            assert_eq!(status, 403, "{never}");
            assert!(body.contains("onlySlides"));
        }
        let live = lock(&fake.engine).show().screens.live.clone();
        assert_eq!(live.program, Some(lumora_engine::SourceId::new("talk")));
        assert!(!lock(&fake.engine).show().panic);
        // Nor the rest of the remote: the whole show, Stream Deck addresses, recording.
        assert_eq!(request(port, "GET", "/api/show", &sp, "").0, 403);
        assert_eq!(request(port, "GET", "/api/tally", &sp, "").0, 403);
        assert_eq!(request(port, "GET", "/api/do/take", &sp, "").0, 403);
        assert_eq!(
            request(
                port,
                "POST",
                "/api/app",
                &sp,
                r#"{"command":"stream","on":true}"#
            )
            .0,
            403
        );
        // Black out only once the operator allows it.
        let black = r#"{"type":"slideBlack","id":"talk","value":true}"#;
        assert_eq!(request(port, "POST", "/api/action", &sp, black).0, 403);
        let st = r.set_speaker(None, Some(true));
        assert!(st.speaker.black);
        assert_eq!(request(port, "POST", "/api/action", &sp, black).0, 200);
        // Paused by the operator: nothing, until unpaused.
        r.set_speaker(Some(true), None);
        let (status, body) = request(port, "POST", "/api/action", &sp, next);
        assert_eq!(
            (status, body.as_str()),
            (423, r#"{"code":"speakerLocked"}"#)
        );
        r.set_speaker(Some(false), None);
        assert_eq!(request(port, "POST", "/api/action", &sp, next).0, 200);
        // The operator's remote PIN still does everything it did.
        assert_eq!(
            request(
                port,
                "POST",
                "/api/action",
                &st.pin,
                r#"{"type":"take","screen":"live"}"#
            )
            .0,
            200
        );
    }

    #[test]
    fn the_speaker_pin_is_guarded_like_the_remote_pin() {
        let (r, _, st) = with_slides();
        let port = st.port.unwrap();
        for _ in 0..FREE_GUESSES {
            assert_eq!(request(port, "POST", "/api/check", "000000", "").0, 401);
        }
        assert_eq!(
            request(port, "POST", "/api/check", &st.speaker.pin, "").0,
            429,
            "the same lockout"
        );
        let new = r.change_speaker_pin();
        assert_ne!(new.speaker.pin, st.speaker.pin);
        assert_eq!(new.pin, st.pin, "the remote's PIN stays");
    }

    #[test]
    fn a_runaway_clicker_is_slowed_down() {
        let (_r, _, st) = with_slides();
        let port = st.port.unwrap();
        let sp = &st.speaker.pin;
        let go = r#"{"type":"slideGo","id":"talk","index":1}"#;
        for _ in 0..speaker::CLICKS_PER_WINDOW {
            assert_eq!(request(port, "POST", "/api/action", sp, go).0, 200);
        }
        let (status, body) = request(port, "POST", "/api/action", sp, go);
        assert_eq!((status, body.as_str()), (429, r#"{"code":"slowDown"}"#));
    }

    #[test]
    fn slide_pictures_are_sent_but_no_other_file() {
        let dir = std::env::temp_dir().join(format!("lumora-slides-{}", new_pin()));
        std::fs::create_dir_all(&dir).unwrap();
        let pic = dir.join("one.png");
        std::fs::write(&pic, b"PNG fake").unwrap();
        let (_r, fake, st) = with_slides();
        let port = st.port.unwrap();
        let slides = serde_json::json!({ "slides": [{ "type": "image", "path": pic }] });
        lock(&fake.engine)
            .apply(
                serde_json::from_value(
                    serde_json::json!({ "type": "updateSlideshow", "id": "talk", "slideshow": slides }),
                )
                .unwrap(),
                0,
            )
            .unwrap();
        let sp = &st.speaker.pin;
        let (status, body) = request(port, "GET", "/api/slide-picture?id=talk&n=0", sp, "");
        assert_eq!((status, body.as_str()), (200, "PNG fake"));
        assert_eq!(
            request(port, "GET", "/api/slide-picture?id=talk&n=0", "", "").0,
            401
        );
        assert_eq!(
            request(port, "GET", "/api/slide-picture?id=talk&n=5", sp, "").0,
            404
        );
        assert_eq!(
            request(port, "GET", "/api/slide-picture?id=cam&n=0", sp, "").0,
            404
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_speaker_sees_the_slides_live_and_the_operator_can_disconnect_them() {
        let (r, fake, st) = with_slides();
        let port = st.port.unwrap();
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s,
            "GET /api/events?pin={} HTTP/1.1\r\nHost: x\r\nUser-Agent: Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)\r\n\r\n",
            st.speaker.pin
        )
        .unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut lines = BufReader::new(s).lines();
        let mut next_event = || loop {
            let l = lines.next().unwrap().unwrap();
            if let Some(d) = l.strip_prefix("data: ") {
                return serde_json::from_str::<serde_json::Value>(d).unwrap();
            }
        };
        let first = next_event();
        assert_eq!(first["view"]["slideshows"][0]["id"], "talk");
        assert_eq!(
            first["view"]["slideshows"][0]["slides"][0]["notes"],
            "Hello"
        );
        assert!(first.get("snapshot").is_none(), "never the whole show");
        for _ in 0..50 {
            if !r.status().speaker.devices.is_empty() {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        let devices = r.status().speaker.devices;
        assert_eq!(devices.len(), 1);
        assert_eq!(devices[0].device, "iPhone");
        assert!(devices[0].speaker);
        // The operator pauses it: the speaker's page hears at once.
        r.set_speaker(Some(true), None);
        assert_eq!(next_event()["view"]["locked"], true);
        // The operator changes the slide: the speaker's page hears it too.
        r.broadcast(&fake.snapshot().unwrap());
        assert!(next_event()["view"]["slideshows"].is_array());
        // Disconnected: gone, and the speaker PIN no longer works from there…
        let st = r.disconnect_device(devices[0].id);
        assert!(st.speaker.devices.is_empty());
        let (status, body) = request(port, "POST", "/api/check", &st.speaker.pin, "");
        assert_eq!((status, body.as_str()), (410, r#"{"code":"disconnected"}"#));
        // …until the operator chooses a new speaker PIN.
        let st = r.change_speaker_pin();
        assert_eq!(
            request(port, "POST", "/api/check", &st.speaker.pin, "").0,
            200
        );
    }

    #[test]
    fn phones_get_changes_live_and_a_new_pin_disconnects_them() {
        let (r, _) = remote();
        let st = r.set_enabled(true);
        let port = st.port.unwrap();
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s,
            "GET /api/events?pin={} HTTP/1.1\r\nHost: x\r\n\r\n",
            st.pin
        )
        .unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut lines = BufReader::new(s).lines();
        let mut next_event = || loop {
            let l = lines.next().unwrap().unwrap();
            if let Some(d) = l.strip_prefix("data: ") {
                return d.to_owned();
            }
        };
        assert!(next_event().contains("\"snapshot\""));
        // Wait for the phone to be counted.
        for _ in 0..50 {
            if r.status().phones == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(r.status().phones, 1);
        r.broadcast(r#"{"revision":7,"show":{}}"#);
        assert!(next_event().contains("\"revision\":7"));
        let changed = r.change_pin();
        assert_eq!(changed.phones, 0);
        assert_ne!(changed.pin, st.pin);
    }

    /// A control window that keeps what it was asked to do.
    #[derive(Default)]
    struct Window {
        commands: Mutex<Vec<AppCommand>>,
    }

    impl Backend for Arc<Window> {
        fn snapshot(&self) -> Option<String> {
            Some(format!(
                "{{\"revision\":0,\"show\":{}}}",
                serde_json::to_string(Engine::new().show()).unwrap()
            ))
        }
        fn apply(&self, _: Action) -> Result<(), ActionError> {
            Ok(())
        }
        fn phones_changed(&self) {}
        fn app_command(&self, command: AppCommand) -> Result<(), String> {
            lock(&self.commands).push(command);
            Ok(())
        }
    }

    #[test]
    fn control_surfaces_record_and_go_live_through_the_control_window() {
        let window = Arc::new(Window::default());
        let first = PORT.fetch_add(PORTS_TO_TRY, Ordering::SeqCst);
        let r = Remote::new(None, first, Arc::clone(&window));
        let st = r.set_enabled(true);
        let port = st.port.unwrap();
        let rec = r#"{"command":"record","on":true}"#;
        assert_eq!(request(port, "POST", "/api/app", "0000x", rec).0, 401);
        assert_eq!(request(port, "POST", "/api/app", &st.pin, rec).0, 202);
        let replay = r#"{"command":"replay","seconds":10,"slow":true}"#;
        assert_eq!(request(port, "POST", "/api/app", &st.pin, replay).0, 202);
        for bad in [
            r#"{"command":"replay","seconds":0}"#,
            r#"{"command":"replay","seconds":600}"#,
            r#"{"command":"deleteEverything"}"#,
            r#"{"command":"stream","on":true,"extra":1}"#,
            "not json",
        ] {
            assert_eq!(
                request(port, "POST", "/api/app", &st.pin, bad).0,
                400,
                "{bad}"
            );
        }
        assert_eq!(
            *lock(&window.commands),
            vec![
                AppCommand::Record { on: true },
                AppCommand::Replay {
                    seconds: 10,
                    slow: true
                }
            ]
        );
        // The engine-free default: a remote without a control window says so.
        let (r2, _) = remote();
        let st2 = r2.set_enabled(true);
        let (code, body) = request(st2.port.unwrap(), "POST", "/api/app", &st2.pin, rec);
        assert_eq!(code, 503);
        assert!(body.contains("notAvailable"));
    }

    #[test]
    fn control_surfaces_are_told_what_is_running() {
        let (r, _) = remote();
        let st = r.set_enabled(true);
        let port = st.port.unwrap();
        assert_eq!(request(port, "GET", "/api/app", &st.pin, "").1, "{}");
        assert_eq!(request(port, "GET", "/api/app", "", "").0, 401);
        r.set_app_state(&serde_json::json!({"recording": true}));
        assert_eq!(
            request(port, "GET", "/api/app", &st.pin, "").1,
            r#"{"recording":true}"#
        );
        // Connecting: the show, then what is running; changes follow.
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(
            s,
            "GET /api/events?pin={} HTTP/1.1\r\nHost: x\r\n\r\n",
            st.pin
        )
        .unwrap();
        s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let mut lines = BufReader::new(s).lines();
        let mut next = || loop {
            let l = lines.next().unwrap().unwrap();
            if let Some(e) = l.strip_prefix("event: ") {
                let data = lines.next().unwrap().unwrap();
                return (e.to_owned(), data);
            }
        };
        assert_eq!(next().0, "show");
        assert_eq!(next(), ("app".into(), r#"data: {"recording":true}"#.into()));
        for _ in 0..50 {
            if r.status().phones == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        // The same state again is not sent; a change is. Anything but an object is ignored.
        r.set_app_state(&serde_json::json!({"recording": true}));
        r.set_app_state(&serde_json::json!(5));
        r.set_app_state(&serde_json::json!({"recording": false, "streaming": true}));
        assert_eq!(
            next(),
            (
                "app".into(),
                r#"data: {"recording":false,"streaming":true}"#.into()
            )
        );
    }

    #[test]
    fn switching_off_frees_the_port() {
        let (r, _) = remote();
        let port = r.set_enabled(true).port.unwrap();
        r.set_enabled(false);
        std::thread::sleep(Duration::from_millis(100));
        let again = r.set_enabled(true);
        assert_eq!(again.port, Some(port));
    }
}
