//! The compositor on a real GPU (or a software one such as llvmpipe /
//! WARP): scenes drawn offscreen and read back. Skipped, with a note, on a
//! computer with no graphics adapter at all.

use std::sync::{Arc, Mutex};

use live_engine::encoder::{EncoderFeed, FeedArgs};
use live_engine::engine::{Config, LiveEngine, SourceFactory};
use live_engine::feeds::{FeedSource, FeedSpec, MakeFeed};
use live_engine::frame::{FramePool, PixelFormat, VideoFrame};
use live_engine::gpu::{Compositor, Dest, Paint, Pass};
use live_engine::mix::Shape;
use live_engine::overlay::{encode, parse, Op};
use live_engine::scene::{Content, Layer, Picture, Placement, ScreenScene};
use live_engine::source::{SourceHealth, SourceState, VideoSource};
use lumora_engine::{
    ActiveTransition, Fit, ScreenId, Show, Source, SourceAudio, SourceId, SourceKind,
    TransitionKind,
};

fn gpu() -> Option<Compositor> {
    // On Windows (CI's software adapter included) only when asked, as the Studio engine's tests.
    if cfg!(windows) && std::env::var_os("LUMORA_GPU_TESTS").is_none() {
        eprintln!("GPU tests on Windows need LUMORA_GPU_TESTS=1; skipped");
        return None;
    }
    match Compositor::headless() {
        Ok(g) => {
            eprintln!("GPU: {:?}", g.describe());
            Some(g)
        }
        Err(e) => {
            eprintln!("no GPU here ({e}); skipped");
            None
        }
    }
}

const W: u32 = 64;
const H: u32 = 36;

fn solid(rgba: [u8; 4], w: u32, h: u32, seq: u64) -> VideoFrame {
    let pool = FramePool::new(1);
    VideoFrame::build(&pool, w, h, PixelFormat::Rgba8, seq, |px| {
        for p in px.as_chunks_mut::<4>().0 {
            p.copy_from_slice(&rgba);
        }
    })
}

fn layer(id: &str, opacity: f32) -> Layer {
    Layer {
        source: SourceId::new(id),
        pictures: vec![Picture {
            content: Content::Video(SourceId::new(id)),
            placement: Placement {
                fit: Fit::Cover,
                ..Placement::default()
            },
        }],
        opacity,
        shift: [0.0, 0.0],
        scale: 1.0,
        blur: 0.0,
        shape: Shape::Whole,
        luma: None,
        top: false,
        add: false,
    }
}

fn draw(g: &mut Compositor, sc: &ScreenScene) -> Vec<u8> {
    g.ensure_target(0, W, H);
    g.render(&[Pass {
        dest: Dest::Target(0),
        viewport: None,
        paint: Paint::Scene {
            scene: sc,
            planes: None,
        },
    }]);
    g.read(Dest::Target(0)).expect("read back").2
}

fn px(img: &[u8], x: u32, y: u32) -> [u8; 4] {
    let i = ((y * W + x) * 4) as usize;
    [img[i], img[i + 1], img[i + 2], img[i + 3]]
}

fn near(a: [u8; 4], b: [u8; 4]) -> bool {
    a.iter().zip(b).all(|(x, y)| x.abs_diff(y) <= 3)
}

fn setup(g: &mut Compositor) {
    g.upload(&SourceId::new("red"), &solid([255, 0, 0, 255], W, H, 1));
    g.upload(&SourceId::new("blue"), &solid([0, 0, 255, 255], W, H, 1));
}

#[test]
fn a_split_screen_fades_as_one_picture() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    // A split: black background, blue in the left half; fading in at 50 % over red.
    let split = Layer {
        source: SourceId::new("split"),
        pictures: vec![
            Picture {
                content: Content::Color([0.0, 0.0, 0.0, 1.0]),
                placement: Placement::default(),
            },
            Picture {
                content: Content::Video(SourceId::new("blue")),
                placement: Placement {
                    frame: [0.0, 0.0, 0.5, 1.0],
                    fit: Fit::Cover,
                    ..Placement::default()
                },
            },
        ],
        ..layer("split", 0.5)
    };
    assert!(live_engine::gpu::needs_group(&split));
    let sc = ScreenScene {
        layers: vec![layer("red", 1.0), split],
        ..ScreenScene::default()
    };
    let img = draw(&mut g, &sc);
    // The box mixes with the red evenly (its background doesn't show through it)…
    assert!(
        near(px(&img, 10, 18), [128, 0, 128, 255]),
        "{:?}",
        px(&img, 10, 18)
    );
    // …and the background fades over the red too.
    assert!(
        near(px(&img, 50, 18), [128, 0, 0, 255]),
        "{:?}",
        px(&img, 50, 18)
    );
    // A single camera (with its bars) is not grouped: nothing to see through.
    assert!(!live_engine::gpu::needs_group(&layer("blue", 0.5)));
}

#[test]
fn a_fade_crossfades_so_see_through_pictures_fade_too() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    // Halfway through a fade from red to a graphic: see-through, with a blue box on the left.
    let m = live_engine::mix::mix_at(lumora_engine::TransitionKind::Fade, 0.5);
    let graphic = Layer {
        pictures: vec![Picture {
            content: Content::Color([0.0, 0.0, 1.0, 1.0]),
            placement: Placement {
                frame: [0.0, 0.0, 0.5, 1.0],
                ..Placement::default()
            },
        }],
        add: m.add,
        ..layer("graphic", m.in_opacity)
    };
    assert!(live_engine::gpu::needs_group(&graphic));
    let sc = ScreenScene {
        layers: vec![layer("red", m.out_opacity), graphic],
        ..ScreenScene::default()
    };
    let img = draw(&mut g, &sc);
    // Where the graphic is see-through, the red is already half gone…
    assert!(
        near(px(&img, 50, 18), [128, 0, 0, 255]),
        "{:?}",
        px(&img, 50, 18)
    );
    // …and where it covers, both pictures mix evenly (no dark dip).
    assert!(
        near(px(&img, 10, 18), [128, 0, 128, 255]),
        "{:?}",
        px(&img, 10, 18)
    );
}

#[test]
fn green_screen_and_light_and_color_on_the_gpu() {
    use live_engine::look::Look;
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    // A camera in front of a green screen: all green, but a white square in the middle.
    let pool = FramePool::new(1);
    let keyed = VideoFrame::build(&pool, W, H, PixelFormat::Rgba8, 1, |px| {
        for (i, p) in px.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let (x, y) = (i as u32 % W, i as u32 / W);
            *p = if (24..40).contains(&x) && (10..26).contains(&y) {
                [255, 255, 255, 255]
            } else {
                [0, 177, 64, 255]
            };
        }
    });
    g.upload(&SourceId::new("green"), &keyed);
    let key = lumora_engine::ChromaKey {
        enabled: true,
        ..Default::default()
    };
    let mut cam = layer("green", 1.0);
    cam.pictures[0].placement.look = Look::of(&key, &Default::default());
    assert!(cam.pictures[0].placement.look.is_some());
    let sc = ScreenScene {
        layers: vec![layer("red", 1.0), cam],
        ..ScreenScene::default()
    };
    let img = draw(&mut g, &sc);
    // The green is gone (the red input behind shows), the person stays.
    assert!(
        near(px(&img, 5, 5), [255, 0, 0, 255]),
        "{:?}",
        px(&img, 5, 5)
    );
    assert!(
        near(px(&img, 32, 18), [255, 255, 255, 255]),
        "{:?}",
        px(&img, 32, 18)
    );
    // Brightness +100: a quarter more light in every channel (the processor's sum).
    let mut blue = layer("blue", 1.0);
    let a = lumora_engine::adjust::Adjust {
        brightness: 100.0,
        ..Default::default()
    };
    blue.pictures[0].placement.look = Look::of(&Default::default(), &a);
    let img = draw(
        &mut g,
        &ScreenScene {
            layers: vec![blue],
            ..ScreenScene::default()
        },
    );
    assert!(
        near(px(&img, 10, 10), [64, 64, 255, 255]),
        "{:?}",
        px(&img, 10, 10)
    );
}

/// A camera's NV12 frame of one color (Y, U, V as the camera would send them).
fn nv12(w: u32, h: u32, yuv: [u8; 3]) -> VideoFrame {
    let pool = FramePool::new(1);
    VideoFrame::build(&pool, w, h, PixelFormat::Nv12, 1, |px| {
        let ylen = (w * h) as usize;
        px[..ylen].fill(yuv[0]);
        for uv in px[ylen..].as_chunks_mut::<2>().0 {
            *uv = [yuv[1], yuv[2]];
        }
    })
}

#[test]
fn cameras_in_nv12_are_made_rgb_on_the_gpu() {
    let Some(mut g) = gpu() else { return };
    // Red as a small camera sends it (BT.601) …
    g.upload(&SourceId::new("sd"), &nv12(W, H, [81, 90, 240]));
    let img = draw(
        &mut g,
        &ScreenScene {
            layers: vec![layer("sd", 1.0)],
            ..ScreenScene::default()
        },
    );
    assert!(
        near(px(&img, 10, 10), [255, 0, 0, 255]),
        "{:?}",
        px(&img, 10, 10)
    );
    // … and as an HD camera sends it (BT.709).
    g.upload(&SourceId::new("hd"), &nv12(1280, 720, [63, 102, 240]));
    let img = draw(
        &mut g,
        &ScreenScene {
            layers: vec![layer("hd", 1.0)],
            ..ScreenScene::default()
        },
    );
    let p = px(&img, 10, 10);
    assert!(p[0] >= 250 && p[1] <= 5 && p[2] <= 5, "{p:?}");
    // 12 bits a pixel crossed to the GPU, not 32.
    assert_eq!(
        g.take_upload_bytes(),
        (W * H * 3 / 2 + 1280 * 720 * 3 / 2) as u64
    );
}

#[test]
fn video_files_come_as_nv12_and_are_drawn_in_their_colors() {
    let Some(mut g) = gpu() else { return };
    if std::process::Command::new("ffmpeg")
        .arg("-version")
        .output()
        .is_err()
    {
        eprintln!("no FFmpeg here; skipped");
        return;
    }
    let dir = std::env::temp_dir().join(format!("lumora-file-nv12-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    let file = dir.join("red.mp4");
    // An HD video as a phone or camera makes it: BT.709, limited range.
    let made = std::process::Command::new("ffmpeg")
        .args(["-y", "-loglevel", "error", "-f", "lavfi", "-i"])
        .arg("color=c=red:size=1280x720:rate=30:duration=1")
        .args(["-vf", "scale=out_color_matrix=bt709:out_range=tv"])
        .args([
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-colorspace",
            "bt709",
        ])
        .arg(&file)
        .status();
    if !made.is_ok_and(|s| s.success()) {
        eprintln!("FFmpeg could not make the test video; skipped");
        return;
    }
    let src = live_engine::source::FfmpegFile::start(std::path::Path::new("ffmpeg"), &file, false);
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while src.latest().is_none() && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let f = src.latest().expect("a frame");
    drop(src);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(
        (f.format, f.width, f.height),
        (PixelFormat::Nv12, 1280, 720)
    );
    g.take_upload_bytes();
    g.upload(&SourceId::new("file"), &f);
    let img = draw(
        &mut g,
        &ScreenScene {
            layers: vec![layer("file", 1.0)],
            ..ScreenScene::default()
        },
    );
    let p = px(&img, 10, 10);
    assert!(p[0] >= 235 && p[1] <= 20 && p[2] <= 20, "{p:?}");
    assert_eq!(g.take_upload_bytes(), 1280 * 720 * 3 / 2);
}

#[test]
fn a_fade_mixes_the_two_inputs() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    let sc = ScreenScene {
        layers: vec![layer("red", 1.0), layer("blue", 0.5)],
        ..ScreenScene::default()
    };
    let img = draw(&mut g, &sc);
    assert!(
        near(px(&img, 10, 10), [128, 0, 128, 255]),
        "{:?}",
        px(&img, 10, 10)
    );
}

#[test]
fn a_wipe_shows_the_new_input_on_the_left() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    let mut b = layer("blue", 1.0);
    b.shape = Shape::Rect {
        t: 0.0,
        r: 0.5,
        b: 0.0,
        l: 0.0,
    };
    let sc = ScreenScene {
        layers: vec![layer("red", 1.0), b],
        ..ScreenScene::default()
    };
    let img = draw(&mut g, &sc);
    assert!(near(px(&img, 5, 18), [0, 0, 255, 255]));
    assert!(near(px(&img, 58, 18), [255, 0, 0, 255]));
}

#[test]
fn pipelined_read_back_is_one_frame_late() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    let red = ScreenScene {
        layers: vec![layer("red", 1.0)],
        ..ScreenScene::default()
    };
    let blue = ScreenScene {
        layers: vec![layer("blue", 1.0)],
        ..ScreenScene::default()
    };
    g.ensure_target(0, W, H);
    let paint = |g: &mut Compositor, sc: &ScreenScene| {
        g.render(&[Pass {
            dest: Dest::Target(0),
            viewport: None,
            paint: Paint::Scene {
                scene: sc,
                planes: None,
            },
        }]);
    };
    paint(&mut g, &red);
    assert!(
        g.read_pipelined(Dest::Target(0)).is_none(),
        "nothing yet on the first call"
    );
    paint(&mut g, &blue);
    let (_, _, img) = g.read_pipelined(Dest::Target(0)).expect("the red frame");
    assert!(near(px(&img, 5, 5), [255, 0, 0, 255]));
    paint(&mut g, &red);
    let (_, _, img) = g.read_pipelined(Dest::Target(0)).expect("the blue frame");
    assert!(near(px(&img, 5, 5), [0, 0, 255, 255]));
}

#[test]
fn blank_and_panic_cover_everything() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    let sc = ScreenScene {
        layers: vec![layer("red", 1.0)],
        blank: 1.0,
        ..ScreenScene::default()
    };
    assert!(near(px(&draw(&mut g, &sc), 30, 20), [0, 0, 0, 255]));
    let sc = ScreenScene {
        layers: vec![layer("red", 1.0)],
        white: 1.0,
        ..ScreenScene::default()
    };
    assert!(near(px(&draw(&mut g, &sc), 30, 20), [255, 255, 255, 255]));
}

#[test]
fn a_square_picture_is_pillarboxed_when_contained() {
    let Some(mut g) = gpu() else { return };
    g.upload(&SourceId::new("sq"), &solid([0, 255, 0, 255], 16, 16, 1));
    let mut l = layer("sq", 1.0);
    l.pictures[0].placement.fit = Fit::Contain;
    let sc = ScreenScene {
        layers: vec![l],
        ..ScreenScene::default()
    };
    let img = draw(&mut g, &sc);
    assert!(near(px(&img, 2, 18), [0, 0, 0, 255]), "bars at the sides");
    assert!(
        near(px(&img, 32, 18), [0, 255, 0, 255]),
        "picture in the middle"
    );
}

#[test]
fn a_slide_moves_the_layer() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    let mut b = layer("blue", 1.0);
    b.shift = [50.0, 0.0];
    let sc = ScreenScene {
        layers: vec![layer("red", 1.0), b],
        ..ScreenScene::default()
    };
    let img = draw(&mut g, &sc);
    assert!(near(px(&img, 10, 18), [255, 0, 0, 255]));
    assert!(near(px(&img, 50, 18), [0, 0, 255, 255]));
}

#[test]
fn the_overlay_layer_goes_over_the_inputs() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    // Half-transparent white on the bottom half.
    let ov: Vec<u8> = (0..W * H)
        .flat_map(|i| {
            if i / W >= H / 2 {
                [255, 255, 255, 128]
            } else {
                [0, 0, 0, 0]
            }
        })
        .collect();
    g.set_overlay(0, Some((W, H, &ov)));
    let sc = ScreenScene {
        layers: vec![layer("blue", 1.0)],
        ..ScreenScene::default()
    };
    g.ensure_target(0, W, H);
    g.render(&[Pass {
        dest: Dest::Target(0),
        viewport: None,
        paint: Paint::Scene {
            scene: &sc,
            planes: Some(0),
        },
    }]);
    let img = g.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&img, 10, 5), [0, 0, 255, 255]));
    assert!(
        near(px(&img, 10, 30), [128, 128, 255, 255]),
        "{:?}",
        px(&img, 10, 30)
    );
}

struct Solid([u8; 4]);
impl VideoSource for Solid {
    fn latest(&self) -> Option<VideoFrame> {
        Some(solid(self.0, W, H, 0))
    }
    fn health(&self) -> SourceHealth {
        SourceHealth {
            state: SourceState::Live,
            frames: 1,
            width: W,
            height: H,
            fps: 0.0,
        }
    }
    fn describe(&self) -> String {
        "solid".into()
    }
}

struct Colors;
impl SourceFactory for Colors {
    fn key(&self, src: &Source) -> String {
        src.id.to_string()
    }
    fn open(&mut self, src: &Source) -> Box<dyn VideoSource> {
        Box::new(Solid(if src.id.as_str() == "a" {
            [255, 0, 0, 255]
        } else {
            [0, 0, 255, 255]
        }))
    }
}

fn cam(id: &str) -> Source {
    Source {
        id: SourceId::new(id),
        name: id.into(),
        kind: SourceKind::Camera {
            device_id: id.into(),
            label: id.into(),
        },
        volume: 1.0,
        muted: false,
        looping: false,
        fit: Fit::Cover,
        audio: SourceAudio::default(),
        key: Default::default(),
        adjust: Default::default(),
        speed: None,
        ptz: None,
        playlist: None,
        video_delay_ms: None,
        camera: None,
        background: Default::default(),
        auto_frame: Default::default(),
        screens: Vec::new(),
    }
}

#[test]
fn a_lost_graphics_device_is_replaced_and_the_show_goes_on() {
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a"), text_input("t")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show);
    e.frame(1000);
    // A driver reset (Windows' TDR), as far as the engine can tell.
    e.gpu.device.destroy();
    let _ = e
        .gpu
        .device
        .poll(live_engine::wgpu::PollType::wait_indefinitely());
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while !e.gpu.is_lost() && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(e.gpu.is_lost(), "the loss is noticed");
    e.frame(1016);
    assert!(!e.gpu.is_lost(), "a new device");
    assert_eq!(e.stats.recoveries, 1);
    assert!(
        e.graphics_lost,
        "the renderers are asked for everything again"
    );
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(
        near(px(&live, 30, 20), [255, 0, 0, 255]),
        "{:?}",
        px(&live, 30, 20)
    );
}

#[test]
fn the_engine_draws_the_show_and_its_previews() {
    let Some(g) = gpu() else { return };
    let config = Config {
        width: W,
        height: H,
        fps: 60,
        preview_w: 16,
        preview_h: 9,
        preview_every: 1,
        adapter: None,
    };
    let mut e = LiveEngine::new(config, g, Box::new(Colors));
    let mut show = Show {
        sources: vec![cam("a"), cam("b")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    show.screens.live.preview = Some(SourceId::new("b"));
    e.set_show(show.clone());
    e.frame(1000);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&live, 30, 20), [255, 0, 0, 255]));
    // Previews: on air, next and each input.
    let p = &e.previews()["next/live"];
    assert_eq!((p.width, p.height), (16, 9));
    assert!(near(
        [p.rgba[0], p.rgba[1], p.rgba[2], p.rgba[3]],
        [0, 0, 255, 255]
    ));
    assert!(e.previews().contains_key("source/a"));
    // A fade half way.
    let sc = &mut show.screens.live;
    sc.previous = sc.program.take();
    sc.program = sc.preview.take();
    sc.transition = Some(ActiveTransition {
        kind: TransitionKind::Fade,
        duration_ms: 1000,
        started_at: 1000,
    });
    e.set_show(show);
    e.frame(1500);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(
        near(px(&live, 30, 20), [128, 0, 128, 255]),
        "{:?}",
        px(&live, 30, 20)
    );
    // The health of each input, for the backup lineup.
    assert_eq!(e.health().len(), 2);
    assert!(e.stats.adapter.is_some());
}

// ---------------------------------------------------------------------------
// Graphics from the web overlay renderer

fn text_input(id: &str) -> Source {
    Source {
        kind: SourceKind::Text(Default::default()),
        ..cam(id)
    }
}

/// A plane of one color, as the web renderer sends it whole.
fn plane_msg(screen: ScreenId, name: &str, w: u32, h: u32, rgba: [u8; 4]) -> Vec<u8> {
    let px: Vec<u8> = (0..w * h).flat_map(|_| rgba).collect();
    encode(&[(
        Op::Patch,
        screen,
        name,
        w,
        h,
        0,
        vec![([0, 0, w, h], &px[..])],
    )])
}

fn engine() -> Option<LiveEngine> {
    let g = gpu()?;
    let config = Config {
        width: W,
        height: H,
        fps: 60,
        preview_w: 16,
        preview_h: 9,
        preview_every: 1000,
        adapter: None,
    };
    Some(LiveEngine::new(config, g, Box::new(Colors)))
}

fn apply(e: &mut LiveEngine, bytes: Vec<u8>) {
    let m = parse(bytes).expect("a good message");
    e.apply_graphics(&m);
}

#[test]
fn a_graphics_input_fades_in_its_place_among_the_pictures() {
    let Some(mut e) = engine() else { return };
    // Camera a (red) on air; a title (green, from the web) taking over with a fade.
    let mut show = Show {
        sources: vec![cam("a"), text_input("t")],
        ..Show::default()
    };
    show.screens.live.previous = Some(SourceId::new("a"));
    show.screens.live.program = Some(SourceId::new("t"));
    show.screens.live.transition = Some(ActiveTransition {
        kind: TransitionKind::Fade,
        duration_ms: 1000,
        started_at: 1000,
    });
    e.set_show(show);
    apply(
        &mut e,
        plane_msg(ScreenId::Live, "g:t", W, H, [0, 255, 0, 255]),
    );
    e.frame(1500);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    // Half red, half green: the title is mixed in like a camera, not pasted on top.
    assert!(
        near(px(&live, 30, 20), [128, 128, 0, 255]),
        "{:?}",
        px(&live, 30, 20)
    );
    e.frame(2100);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&live, 30, 20), [0, 255, 0, 255]));
    assert_eq!(e.gpu.plane_count(), 1);
    // The test event's check: what is on air is really drawn.
    let p = e.probe(ScreenId::Live);
    assert_eq!(p.in_sync, Some(true));
    assert_eq!((p.width, p.height, p.window), (W, H, false));
    apply(
        &mut e,
        encode(&[(Op::Clear, ScreenId::Live, "g:t", W, H, 0, vec![])]),
    );
    assert_eq!(e.probe(ScreenId::Live).in_sync, Some(false));
    assert_eq!(e.probe(ScreenId::Back).in_sync, None);
}

#[test]
fn only_the_changed_rectangle_is_sent_and_cleared_planes_go() {
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a"), text_input("t")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("t"));
    e.set_show(show);
    // A see-through title: transparent everywhere but where it is drawn.
    apply(&mut e, plane_msg(ScreenId::Live, "g:t", W, H, [0, 0, 0, 0]));
    let white: Vec<u8> = (0..8 * 4).flat_map(|_| [255u8, 255, 255, 255]).collect();
    apply(
        &mut e,
        encode(&[(
            Op::Patch,
            ScreenId::Live,
            "g:t",
            W,
            H,
            0,
            vec![([4, 4, 8, 4], &white[..])],
        )]),
    );
    e.frame(1000);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&live, 6, 6), [255, 255, 255, 255]));
    // The screen's black everywhere else.
    assert!(near(px(&live, 30, 20), [0, 0, 0, 255]));
    apply(
        &mut e,
        encode(&[(Op::Clear, ScreenId::Live, "g:t", W, H, 0, vec![])]),
    );
    assert_eq!(e.gpu.plane_count(), 0);
    e.frame(1001);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&live, 6, 6), [0, 0, 0, 255]));
}

#[test]
fn channels_dip_and_panic_keep_the_web_order() {
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a"), cam("b"), text_input("name")],
        ..Show::default()
    };
    show.screens.live.previous = Some(SourceId::new("a"));
    show.screens.live.program = Some(SourceId::new("b"));
    // A dip to black half way: the inputs are black, the lower third stays.
    show.screens.live.transition = Some(ActiveTransition {
        kind: TransitionKind::Dip,
        duration_ms: 1000,
        started_at: 1000,
    });
    show.overlays = lumora_engine::overlays::channels();
    let o = &mut show.overlays[0];
    o.source_id = Some(SourceId::new("name"));
    o.frame = lumora_engine::overlays::Frame {
        x: 0.0,
        y: 50.0,
        w: 100.0,
        h: 50.0,
    };
    o.anim_ms = 0;
    o.set_on(true, 0);
    e.set_show(show.clone());
    apply(
        &mut e,
        plane_msg(ScreenId::Live, "g:name", W, H / 2, [255, 255, 0, 255]),
    );
    e.frame(1500);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(
        near(px(&live, 30, 5), [0, 0, 0, 255]),
        "dipped: {:?}",
        px(&live, 30, 5)
    );
    assert!(
        near(px(&live, 30, 30), [255, 255, 0, 255]),
        "the channel stays over the dip: {:?}",
        px(&live, 30, 30)
    );
    // PANIC: black over everything at once, then the logo from the web over that.
    show.screens.live.transition = None;
    show.panic = true;
    show.panic_changed_at = 0;
    e.set_show(show);
    e.frame(5000);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(
        near(px(&live, 30, 30), [0, 0, 0, 255]),
        "{:?}",
        px(&live, 30, 30)
    );
    apply(
        &mut e,
        plane_msg(ScreenId::Live, "panic", W, H, [0, 0, 0, 0]),
    );
    let logo: Vec<u8> = (0..4).flat_map(|_| [255u8, 255, 255, 255]).collect();
    apply(
        &mut e,
        encode(&[(
            Op::Patch,
            ScreenId::Live,
            "panic",
            W,
            H,
            0,
            vec![([30, 16, 2, 2], &logo[..])],
        )]),
    );
    e.frame(5001);
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&live, 31, 17), [255, 255, 255, 255]));
    assert!(near(px(&live, 5, 5), [0, 0, 0, 255]));
}

// ---------------------------------------------------------------------------
// Feeds: the recording, the vertical version and a camera's ISO at once

/// A feed whose "encoder" hands back the raw frames it was given.
fn raw_feed(out: Arc<Mutex<Vec<u8>>>) -> MakeFeed {
    Box::new(move |shape| {
        EncoderFeed::start(
            std::path::Path::new("ffmpeg"),
            FeedArgs {
                width: shape.width,
                height: shape.height,
                fps: shape.fps,
                pix_fmt: shape.pix_fmt,
                encode: vec![
                    "-c:v".into(),
                    "rawvideo".into(),
                    "-pix_fmt".into(),
                    "rgba".into(),
                ],
                container: vec!["-f".into(), "rawvideo".into(), "-".into()],
                audio: None,
            },
            Box::new(move |c| out.lock().unwrap().extend(c)),
            None,
        )
    })
}

#[test]
fn feeds_scale_make_the_vertical_version_and_send_cameras_as_they_come() {
    if std::process::Command::new("ffmpeg")
        .arg("-version")
        .output()
        .is_err()
    {
        eprintln!("no FFmpeg here; skipped");
        return;
    }
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a"), cam("b")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show);
    let (small, vertical, iso) = (
        Arc::new(Mutex::new(Vec::new())),
        Arc::new(Mutex::new(Vec::new())),
        Arc::new(Mutex::new(Vec::new())),
    );
    let screen = |vertical: bool, w: u32, h: u32| FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical,
            captions: vertical,
        },
        width: w,
        height: h,
        fps: 30,
        zero_copy: None,
    };
    let a = e.start_feed(1, screen(false, 32, 18), raw_feed(Arc::clone(&small)));
    let b = e.start_feed(2, screen(true, 18, 32), raw_feed(Arc::clone(&vertical)));
    let c = e.start_feed(
        3,
        FeedSpec {
            source: FeedSource::Input(SourceId::new("b")),
            width: 0,
            height: 0,
            fps: 30,
            zero_copy: None,
        },
        raw_feed(Arc::clone(&iso)),
    );
    for r in [a, b, c] {
        r.recv().unwrap().expect("starts");
    }
    // Frames in real time until every encoder runs (the camera's starts
    // with its first frame), then half a second more.
    let now = live_engine::engine::now_ms;
    let t0 = now();
    let mut until = None;
    while until.is_none_or(|u| now() < u) && now() < t0 + 10_000 {
        e.frame(now());
        if until.is_none() && [1, 2, 3].iter().all(|id| e.feed_running(*id)) {
            until = Some(now() + 500);
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let stats: Vec<_> = [1, 2, 3]
        .into_iter()
        .map(|id| e.stop_feed(id).expect("running").finish())
        .collect();
    eprintln!("{stats:?}");
    // The recording: red (camera a), scaled to 32 × 18.
    let small = small.lock().unwrap();
    assert!(small.len() >= 32 * 18 * 4 * 8, "{}", small.len());
    assert_eq!(small.len() % (32 * 18 * 4), 0);
    let last = &small[small.len() - 32 * 18 * 4..];
    assert!(near([last[0], last[1], last[2], last[3]], [255, 0, 0, 255]));
    // The vertical version: the picture across the middle, darkened red above and below.
    let v = vertical.lock().unwrap();
    assert_eq!(v.len() % (18 * 32 * 4), 0);
    let last = &v[v.len() - 18 * 32 * 4..];
    let at = |x: usize, y: usize| {
        let i = (y * 18 + x) * 4;
        [last[i], last[i + 1], last[i + 2], last[i + 3]]
    };
    assert!(near(at(9, 16), [255, 0, 0, 255]), "{:?}", at(9, 16));
    assert!(near(at(9, 1), [140, 0, 0, 255]), "{:?}", at(9, 1));
    // The ISO: camera b's own frames (blue), at its own size.
    let iso = iso.lock().unwrap();
    assert!(
        iso.len() >= W as usize * H as usize * 4 * 5,
        "{}",
        iso.len()
    );
    assert!(near([iso[0], iso[1], iso[2], iso[3]], [0, 0, 255, 255]));
}

#[test]
fn the_vertical_version_has_a_soft_shadow_under_the_picture() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    draw(
        &mut g,
        &ScreenScene {
            layers: vec![layer("red", 1.0)],
            ..ScreenScene::default()
        },
    );
    g.ensure_target(1, 48, 27);
    g.ensure_target(2, 360, 640);
    g.render(&[
        Pass {
            dest: Dest::Target(1),
            viewport: None,
            paint: Paint::Target(0),
        },
        Pass {
            dest: Dest::Target(2),
            viewport: None,
            paint: Paint::Vertical { src: 0, small: 1 },
        },
    ]);
    let (w, _, img) = g.read(Dest::Target(2)).unwrap();
    let at = |x: u32, y: u32| img[((y * w + x) * 4) as usize];
    // The picture (red) across the middle, 202 px high from y = 219.
    assert!(at(180, 320) > 250);
    // Far above it: the darkened copy; just above its edge: darker still (the shadow).
    let (far, near_edge) = (at(180, 100), at(180, 214));
    assert!((130..150).contains(&far), "{far}");
    assert!(near_edge + 10 < far, "shadow {near_edge} vs {far}");
    // It fades out: well away from the picture, no shadow.
    assert!(at(180, 190).abs_diff(far) <= 3, "{} vs {far}", at(180, 190));
}

// ---------------------------------------------------------------------------
// Graphics cards and HDR windows

#[test]
fn an_output_on_another_card_gets_the_picture_copied_across() {
    use live_engine::adapters::{key_in, Bridge};
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    let red = ScreenScene {
        layers: vec![layer("red", 1.0)],
        ..ScreenScene::default()
    };
    draw(&mut g, &red);
    // The "other card" is a second device on the same one here (one GPU in CI).
    let key = key_in(&g.instance, &g.adapter).expect("the engine's card has a key");
    let mut b = Bridge::open(&g.instance, &key).expect("a device for the window");
    assert!(
        !b.carry(&mut g, 0),
        "nothing yet: the copy is one frame late"
    );
    draw(&mut g, &red);
    assert!(b.carry(&mut g, 0));
    let (w, h, img) = b.gpu.read(Dest::Target(b.target())).expect("read back");
    assert_eq!((w, h), (W, H));
    assert!(
        near(px(&img, 10, 10), [255, 0, 0, 255]),
        "{:?}",
        px(&img, 10, 10)
    );
}

/// One texel of a window texture of `format` drawn by `draw_output`.
fn output_texel(
    g: &mut Compositor,
    format: wgpu::TextureFormat,
    color: live_engine::gpu::OutColor,
) -> Vec<u8> {
    let tex = g.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("window"),
        size: wgpu::Extent3d {
            width: 64,
            height: 36,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    });
    let view = tex.create_view(&wgpu::TextureViewDescriptor::default());
    assert!(g.draw_output(0, &view, format, (64, 36), color));
    let bpp = format.block_copy_size(None).unwrap();
    let row = (64 * bpp).next_multiple_of(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT);
    let buf = g.device.create_buffer(&wgpu::BufferDescriptor {
        label: None,
        size: u64::from(row * 36),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut enc = g.device.create_command_encoder(&Default::default());
    enc.copy_texture_to_buffer(
        tex.as_image_copy(),
        wgpu::TexelCopyBufferInfo {
            buffer: &buf,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(row),
                rows_per_image: Some(36),
            },
        },
        tex.size(),
    );
    g.queue.submit([enc.finish()]);
    buf.slice(..).map_async(wgpu::MapMode::Read, |_| {});
    let _ = g.device.poll(wgpu::PollType::wait_indefinitely());
    let at = (10 * row + 10 * bpp) as usize;
    let v = buf.slice(..).get_mapped_range().unwrap()[at..at + bpp as usize].to_vec();
    v
}

fn f16(b: [u8; 2]) -> f32 {
    let h = u16::from_le_bytes(b);
    let (s, e, m) = (h >> 15, (h >> 10) & 0x1f, h & 0x3ff);
    let v = if e == 0 {
        f32::from(m) / 1024.0 * 2f32.powi(-14)
    } else {
        (1.0 + f32::from(m) / 1024.0) * 2f32.powi(i32::from(e) - 15)
    };
    if s == 1 {
        -v
    } else {
        v
    }
}

/// An HDR input made SDR on the GPU agrees with `hdr.rs` (the processor's maths).
#[test]
fn hdr_inputs_are_tone_mapped_into_the_sdr_picture() {
    use live_engine::hdr::{byte, p010_rgb, rgb10, signal_to_sdr, Hdr};
    let Some(mut g) = gpu() else { return };
    let pool = FramePool::new(1);
    // Left half: a 10-bit RGB word; right half: another (files: x2bgr10le).
    for (hdr, left, right) in [
        // PQ: ~203-nit white, and a bright warm highlight.
        (
            Hdr::Pq,
            592 | (592 << 10) | (592 << 20),
            900 | (700 << 10) | (300 << 20),
        ),
        // HLG: 75 % white, and a dim blue.
        (
            Hdr::Hlg,
            767 | (767 << 10) | (767 << 20),
            100 | (150 << 10) | (500 << 20),
        ),
    ] {
        let f = VideoFrame::build(&pool, W, H, PixelFormat::Rgb10(hdr), 1, |px| {
            for (i, p) in px.as_chunks_mut::<4>().0.iter_mut().enumerate() {
                let x = i as u32 % W;
                p.copy_from_slice(&(if x < W / 2 { left } else { right } as u32).to_le_bytes());
            }
        });
        g.upload(&SourceId::new("hdr"), &f);
        let img = draw(
            &mut g,
            &ScreenScene {
                layers: vec![layer("hdr", 1.0)],
                ..ScreenScene::default()
            },
        );
        for (x, word) in [(10, left), (W - 10, right)] {
            let [r, gg, b] = signal_to_sdr(rgb10(word as u32), hdr).map(byte);
            let got = px(&img, x, 10);
            assert!(
                near(got, [r, gg, b, 255]),
                "{hdr:?} at {x}: GPU {got:?}, maths {:?}",
                [r, gg, b]
            );
        }
    }
    // A camera's P010 (PQ): limited-range white-ish gray with neutral chroma.
    let (yv, uv) = (700u16 << 6, 512u16 << 6);
    let f = VideoFrame::build(&pool, W, H, PixelFormat::P010(Hdr::Pq), 2, |px| {
        let ylen = (W * H * 2) as usize;
        for (i, b) in px.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            let v = if i * 2 < ylen { yv } else { uv };
            b.copy_from_slice(&v.to_le_bytes());
        }
    });
    g.upload(&SourceId::new("cam"), &f);
    let img = draw(
        &mut g,
        &ScreenScene {
            layers: vec![layer("cam", 1.0)],
            ..ScreenScene::default()
        },
    );
    let [r, gg, b] = signal_to_sdr(p010_rgb(yv, uv, uv), Hdr::Pq).map(byte);
    assert!(
        near(px(&img, 20, 20), [r, gg, b, 255]),
        "P010: {:?} vs {:?}",
        px(&img, 20, 20),
        [r, gg, b]
    );
}

#[test]
fn hdr_windows_show_sdr_white_at_its_level() {
    use live_engine::gpu::OutColor;
    let Some(mut g) = gpu() else { return };
    // White and 50 % gray (sRGB) side by side.
    g.upload(
        &SourceId::new("white"),
        &solid([255, 255, 255, 255], W, H, 1),
    );
    draw(
        &mut g,
        &ScreenScene {
            layers: vec![layer("white", 1.0)],
            ..ScreenScene::default()
        },
    );
    // scRGB: 1.0 is 80 nits, so 203-nit white is 2.54.
    let t = output_texel(
        &mut g,
        wgpu::TextureFormat::Rgba16Float,
        OutColor::ScRgb { white: 203 },
    );
    let r = f16([t[0], t[1]]);
    assert!((r - 203.0 / 80.0).abs() < 0.02, "scRGB white {r}");
    // HDR10: 203 nits is 58 % of the PQ signal.
    let t = output_texel(
        &mut g,
        wgpu::TextureFormat::Rgb10a2Unorm,
        OutColor::Pq { white: 203 },
    );
    let v = u32::from_le_bytes([t[0], t[1], t[2], t[3]]);
    let r = (v & 0x3ff) as f32 / 1023.0;
    assert!((r - 0.5807).abs() < 0.01, "PQ white {r}");
    // SDR stays as it is.
    let t = output_texel(&mut g, wgpu::TextureFormat::Rgba8Unorm, OutColor::Sdr);
    assert!(t[0] >= 254, "{t:?}");
    // 50 % gray in scRGB: linear 0.214 of white.
    g.upload(
        &SourceId::new("gray"),
        &solid([128, 128, 128, 255], W, H, 1),
    );
    draw(
        &mut g,
        &ScreenScene {
            layers: vec![layer("gray", 1.0)],
            ..ScreenScene::default()
        },
    );
    let t = output_texel(
        &mut g,
        wgpu::TextureFormat::Rgba16Float,
        OutColor::ScRgb { white: 80 },
    );
    let r = f16([t[0], t[1]]);
    assert!((r - 0.2158).abs() < 0.01, "scRGB gray {r}");
}

// ---------------------------------------------------------------------------
// Zero-copy: the picture handed over on the GPU (the stand-in encoder here)

/// A feed that copies an encoded picture into Matroska (or encodes NV12
/// with x264 when the picture is read back), into `out`.
fn mkv_feed(out: Arc<Mutex<Vec<u8>>>, shapes: Arc<Mutex<Vec<&'static str>>>) -> MakeFeed {
    Box::new(move |shape| {
        shapes.lock().unwrap().push(shape.pix_fmt);
        EncoderFeed::start(
            std::path::Path::new("ffmpeg"),
            FeedArgs {
                width: shape.width,
                height: shape.height,
                fps: shape.fps,
                pix_fmt: shape.pix_fmt,
                encode: vec!["-c:v".into(), "libx264".into()],
                container: vec!["-f".into(), "matroska".into(), "-".into()],
                audio: None,
            },
            Box::new(move |c| out.lock().unwrap().extend(c)),
            None,
        )
    })
}

/// Decode a Matroska file's frames, each as one averaged RGB pixel.
fn decode_mkv(bytes: &[u8], tag: &str) -> Vec<[u8; 3]> {
    let path = std::env::temp_dir().join(format!("lumora-{tag}-{}.mkv", std::process::id()));
    std::fs::write(&path, bytes).unwrap();
    let out = std::process::Command::new("ffmpeg")
        .args(["-v", "error", "-i"])
        .arg(&path)
        .args([
            "-vf",
            "scale=1:1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgb24",
            "-",
        ])
        .output()
        .unwrap();
    let _ = std::fs::remove_file(&path);
    out.stdout.as_chunks::<3>().0.to_vec()
}

fn zero_copy_settings() -> live_engine::zerocopy::Settings {
    use live_engine::zerocopy::{Rate, Settings, Speed, Vendor};
    Settings {
        vendor: Vendor::Nvidia,
        hevc: false,
        rate: Rate::Cbr { kbps: 2000 },
        speed: Speed::Balanced,
        gop: 60,
    }
}

fn has_x264() -> bool {
    std::process::Command::new("ffmpeg")
        .args([
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=size=64x36",
            "-frames:v",
            "1",
        ])
        .args(["-c:v", "libx264", "-f", "null", "-"])
        .output()
        .is_ok_and(|o| o.status.success())
}

#[test]
fn zero_copy_hands_the_picture_over_on_the_gpu_and_the_file_has_every_frame() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    if !has_x264() {
        eprintln!("no FFmpeg with x264 here; skipped");
        return;
    }
    let Some(mut e) = engine() else { return };
    let copies = Arc::new(AtomicUsize::new(0));
    e.set_zero_copy(Some(live_engine::zerocopy::standin::opener(
        "ffmpeg".into(),
        Arc::clone(&copies),
    )));
    let mut show = Show {
        sources: vec![cam("a"), cam("b")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show.clone());
    let out = Arc::new(Mutex::new(Vec::new()));
    let shapes = Arc::new(Mutex::new(Vec::new()));
    let spec = FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical: false,
            captions: false,
        },
        width: W,
        height: H,
        fps: 30,
        zero_copy: Some(zero_copy_settings()),
    };
    e.start_feed(1, spec, mkv_feed(Arc::clone(&out), Arc::clone(&shapes)))
        .recv()
        .unwrap()
        .expect("starts");
    let now = live_engine::engine::now_ms;
    let t0 = now();
    let mut switched = false;
    while now() < t0 + 1500 {
        // Camera b (blue) takes over halfway.
        if !switched && now() >= t0 + 750 {
            show.screens.live.program = Some(SourceId::new("b"));
            e.set_show(show.clone());
            switched = true;
        }
        e.frame(now());
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    let info = e.feed_info();
    let route = info[0].route.clone().expect("a screen has a route");
    assert!(route.zero_copy, "{route:?}");
    assert!(route.path.contains("stand-in"), "{route:?}");
    let stats = e.stop_feed(1).expect("running").finish();
    eprintln!("{stats:?} {route:?}");
    assert_eq!(
        *shapes.lock().unwrap(),
        vec!["h264"],
        "FFmpeg was given the encoded picture"
    );
    assert!(copies.load(Ordering::SeqCst) >= 20, "copied on the GPU");
    let frames = decode_mkv(&out.lock().unwrap(), "zc");
    // 1.5 s at 30 fps, counted on the wall clock (frames owed included).
    assert!(
        (38..=50).contains(&frames.len()),
        "{} frames ({stats:?})",
        frames.len()
    );
    assert_eq!(stats.frames_in as usize, frames.len(), "{stats:?}");
    let first = frames[2];
    let last = frames[frames.len() - 1];
    assert!(first[0] > 200 && first[2] < 60, "red first: {first:?}");
    assert!(last[2] > 200 && last[0] < 60, "blue last: {last:?}");
}

#[test]
fn zero_copy_that_cannot_open_reads_back_and_says_why() {
    if !has_x264() {
        eprintln!("no FFmpeg with x264 here; skipped");
        return;
    }
    let Some(mut e) = engine() else { return };
    e.set_zero_copy(Some(Box::new(|_, _, _, _| {
        Err("no NVIDIA NVENC on this graphics card".to_owned())
    })));
    let mut show = Show {
        sources: vec![cam("a")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show);
    let out = Arc::new(Mutex::new(Vec::new()));
    let shapes = Arc::new(Mutex::new(Vec::new()));
    let spec = FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical: false,
            captions: false,
        },
        width: W,
        height: H,
        fps: 30,
        zero_copy: Some(zero_copy_settings()),
    };
    e.start_feed(1, spec, mkv_feed(Arc::clone(&out), Arc::clone(&shapes)))
        .recv()
        .unwrap()
        .expect("starts");
    let now = live_engine::engine::now_ms;
    let t0 = now();
    while now() < t0 + 700 {
        e.frame(now());
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    let route = e.feed_info()[0].route.clone().expect("a route");
    let stats = e.stop_feed(1).expect("running").finish();
    assert!(!route.zero_copy);
    assert_eq!(
        route.path,
        "read back as NV12 to FFmpeg (no NVIDIA NVENC on this graphics card)"
    );
    assert_eq!(*shapes.lock().unwrap(), vec!["nv12"]);
    let frames = decode_mkv(&out.lock().unwrap(), "rb");
    assert!(frames.len() >= 10, "{} ({stats:?})", frames.len());
    assert!(
        frames[frames.len() - 1][0] > 200,
        "red: {:?}",
        frames.last()
    );
}

// ---------------------------------------------------------------------------
// The multiview, from the same frames

#[test]
fn a_camera_as_a_slide_comes_up_with_the_slides_fade() {
    use lumora_engine::slideshow::{Slide, Slideshow};
    let Some(mut e) = engine() else { return };
    let slides = Slideshow {
        slides: vec![Slide::Input {
            source_id: SourceId::new("a"),
            notes: None,
        }],
        changed_at: 10_000,
        fade: true,
        ..Slideshow::default()
    };
    let mut show = Show {
        sources: vec![
            cam("a"),
            Source {
                kind: SourceKind::Slideshow(Box::new(slides)),
                ..cam("sl")
            },
        ],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("sl"));
    e.set_show(show);
    let red_at = |e: &mut LiveEngine, now: u64| {
        e.frame(now);
        px(&e.gpu.read(Dest::Target(0)).unwrap().2, 32, 18)[0]
    };
    // Over the slides' black background: nothing yet, partly (ease-out: ahead of linear), then all.
    assert!(red_at(&mut e, 10_000) < 10);
    let mid = red_at(&mut e, 10_100);
    assert!((70..200).contains(&mid), "{mid}");
    assert!(red_at(&mut e, 10_500) > 250);
}

#[test]
fn the_multiview_shows_a_graphics_input_that_is_not_on_air() {
    use live_engine::engine::{MULTIVIEW, MULTIVIEW_INPUT_PREFIX};
    use live_engine::multiview::{layout, TileContent, SIZE};
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a"), text_input("t")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show.clone());
    let l = layout(&show, SIZE.0, SIZE.1);
    let tile = l
        .tiles
        .iter()
        .find(|t| matches!(&t.content, TileContent::Input(id) if id.as_str() == "t"))
        .expect("a tile for the title");
    let (x, y) = (
        tile.picture[0] + tile.picture[2] / 2,
        tile.picture[1] + tile.picture[3] / 2,
    );
    let at = |e: &mut LiveEngine| {
        e.draw_multiview();
        let (w, _, img) = e.gpu.read(Dest::Target(MULTIVIEW)).unwrap();
        let i = ((y * w + x) * 4) as usize;
        [img[i], img[i + 1], img[i + 2], img[i + 3]]
    };
    e.frame(1000);
    assert!(near(at(&mut e), [0, 0, 0, 255]), "nothing to show yet");
    // The Live Screen's renderer draws the title for the multiview (it isn't on air).
    let name = format!("{MULTIVIEW_INPUT_PREFIX}g:t");
    apply(
        &mut e,
        plane_msg(ScreenId::Live, &name, 32, 18, [0, 255, 0, 255]),
    );
    e.frame(1016);
    assert!(near(at(&mut e), [0, 255, 0, 255]), "{:?}", at(&mut e));
}

#[test]
fn the_multiview_shows_the_screens_and_inputs_with_tally_and_words() {
    use live_engine::engine::{MULTIVIEW, MULTIVIEW_PLANE};
    use live_engine::multiview::{layout, Tally, TileContent, SIZE};
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a"), cam("b")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    show.screens.live.preview = Some(SourceId::new("b"));
    e.set_show(show.clone());
    // The words from the overlay renderer: one white pixel in the header.
    let dot = [255u8, 255, 255, 255];
    apply(
        &mut e,
        encode(&[(
            Op::Patch,
            ScreenId::Live,
            MULTIVIEW_PLANE,
            SIZE.0,
            SIZE.1,
            0,
            vec![([10, 10, 1, 1], &dot[..])],
        )]),
    );
    e.frame(1000);
    e.draw_multiview();
    let (w, _, img) = e.gpu.read(Dest::Target(MULTIVIEW)).unwrap();
    assert_eq!(w, SIZE.0);
    let at = |x: u32, y: u32| {
        let i = ((y * SIZE.0 + x) * 4) as usize;
        [img[i], img[i + 1], img[i + 2], img[i + 3]]
    };
    let mid = |r: [u32; 4]| (r[0] + r[2] / 2, r[1] + r[3] / 2);
    let l = layout(&show, SIZE.0, SIZE.1);
    for t in &l.tiles {
        let (x, y) = mid(t.picture);
        let want = match &t.content {
            TileContent::Program(_) => [255, 0, 0, 255],
            TileContent::Next(_) => [0, 0, 255, 255],
            TileContent::Input(id) if id.as_str() == "a" => [255, 0, 0, 255],
            TileContent::Input(_) => [0, 0, 255, 255],
        };
        assert!(near(at(x, y), want), "{t:?}: {:?}", at(x, y));
        // Its border: red on air, green next, gray otherwise.
        let edge = at(t.rect[0], t.rect[1] + t.rect[3] / 2);
        let border = match t.tally {
            Tally::Pgm => [255, 75, 62, 255],
            Tally::Pvw => [52, 210, 107, 255],
            Tally::None => [39, 39, 39, 255],
        };
        assert!(near(edge, border), "{t:?}: {edge:?}");
    }
    // The frame around the tiles, and the words over everything.
    assert!(near(at(1, 1), [11, 11, 11, 255]));
    assert!(near(at(10, 10), [255, 255, 255, 255]));
    // The timecodes with frames: their small planes, stretched into the
    // header's clock and each screen tile's place.
    for (name, rgba) in [
        (live_engine::multiview::CLOCK_PLANE, [255u8, 255, 0, 255]),
        (live_engine::multiview::TIMECODE_PLANE, [0, 255, 255, 255]),
    ] {
        apply(&mut e, plane_msg(ScreenId::Live, name, 4, 2, rgba));
    }
    e.frame(1016);
    e.draw_multiview();
    let (_, _, img) = e.gpu.read(Dest::Target(MULTIVIEW)).unwrap();
    let at = |x: u32, y: u32| {
        let i = ((y * SIZE.0 + x) * 4) as usize;
        [img[i], img[i + 1], img[i + 2], img[i + 3]]
    };
    let (x, y) = mid(l.clock);
    assert!(near(at(x, y), [255, 255, 0, 255]), "{:?}", at(x, y));
    let tc = l.tiles[1].timecode.expect("the screens' tiles have one");
    let (x, y) = mid(tc);
    assert!(near(at(x, y), [0, 255, 255, 255]), "{:?}", at(x, y));
    assert!(l.tiles[2].timecode.is_none());
}

#[test]
fn the_next_preview_shows_its_graphics_and_the_monitor_its_words() {
    use live_engine::overlay::MONITOR;
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a"), text_input("t")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    show.screens.live.preview = Some(SourceId::new("t"));
    e.set_show(show);
    // Nothing sent for Next yet: black (the title is the renderer's).
    e.frame(1000);
    let next = e.gpu.read(Dest::Target(3)).unwrap();
    assert_eq!((next.0, next.1), (W / 2, H / 2), "Next is drawn half size");
    assert!(near(
        [next.2[0], next.2[1], next.2[2], next.2[3]],
        [0, 0, 0, 255]
    ));
    // The renderer's `n:` plane for it (green), at half size.
    apply(
        &mut e,
        plane_msg(ScreenId::Live, "n:g:t", W / 2, H / 2, [0, 255, 0, 255]),
    );
    // And the Monitor's words (white).
    apply(
        &mut e,
        plane_msg(ScreenId::Monitor, MONITOR, W, H, [255, 255, 255, 255]),
    );
    e.frame(1016);
    let next = e.gpu.read(Dest::Target(3)).unwrap().2;
    assert!(near([next[0], next[1], next[2], next[3]], [0, 255, 0, 255]));
    // On air is untouched by the Next plane.
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&live, 30, 20), [255, 0, 0, 255]));
    let mon = e.gpu.read(Dest::Target(2)).unwrap().2;
    assert!(near(px(&mon, 30, 20), [255, 255, 255, 255]));
    assert_eq!(e.probe(ScreenId::Monitor).in_sync, Some(true));
}

// ---------------------------------------------------------------------------
// Background removal, blur behind people and auto-framing (the vision worker's masks)

/// A mask with a person in the left half.
fn left_person() -> Vec<u8> {
    (0..8 * 4)
        .map(|i| if i % 8 < 4 { 255 } else { 0 })
        .collect()
}

fn backdrop(mode: f32) -> live_engine::scene::Backdrop {
    live_engine::scene::Backdrop {
        mode,
        blur: 0.6,
        edge: 0.0,
    }
}

#[test]
fn the_person_mask_takes_the_background_away_or_puts_a_picture_behind() {
    let Some(mut g) = gpu() else { return };
    setup(&mut g);
    let red = SourceId::new("red");
    let mut l = layer("red", 1.0);
    l.pictures[0].placement.backdrop = Some(backdrop(2.0));
    let sc = ScreenScene {
        layers: vec![l.clone()],
        ..ScreenScene::default()
    };
    // No mask yet: the picture as it is (the processor waits for one too).
    let img = draw(&mut g, &sc);
    assert!(near(px(&img, 50, 18), [255, 0, 0, 255]));
    // The background taken away: black (the screen) shows where nobody is.
    g.set_vision_mask(&red, Some((8, 4, &left_person())));
    assert_eq!(g.vision_of(&red), (true, None, false));
    let img = draw(&mut g, &sc);
    assert!(
        near(px(&img, 8, 18), [255, 0, 0, 255]),
        "{:?}",
        px(&img, 8, 18)
    );
    assert!(
        near(px(&img, 56, 18), [0, 0, 0, 255]),
        "{:?}",
        px(&img, 56, 18)
    );
    // A picture behind them (green), once it is there.
    l.pictures[0].placement.backdrop = Some(backdrop(3.0));
    let sc = ScreenScene {
        layers: vec![l],
        ..ScreenScene::default()
    };
    let green: Vec<u8> = (0..4).flat_map(|_| [0, 255, 0, 255]).collect();
    g.set_vision_picture(&red, false, Some((2, 2, &green)));
    let img = draw(&mut g, &sc);
    assert!(
        near(px(&img, 8, 18), [255, 0, 0, 255]),
        "{:?}",
        px(&img, 8, 18)
    );
    assert!(
        near(px(&img, 56, 18), [0, 255, 0, 255]),
        "{:?}",
        px(&img, 56, 18)
    );
    // The models paused (no mask): the picture shows as it is again.
    g.set_vision_mask(&red, None);
    g.set_vision_picture(&red, false, None);
    assert_eq!(g.vision_of(&red), (false, None, false));
    let img = draw(&mut g, &sc);
    assert!(near(px(&img, 56, 18), [255, 0, 0, 255]));
}

#[test]
fn blur_behind_people_softens_only_the_background() {
    let Some(mut g) = gpu() else { return };
    // Stripes, one pixel wide: blurred they turn gray.
    let pool = FramePool::new(1);
    let stripes = VideoFrame::build(&pool, W, H, PixelFormat::Rgba8, 1, |px| {
        for (i, p) in px.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            *p = if i % 2 == 0 { [255; 4] } else { [0, 0, 0, 255] };
        }
    });
    let id = SourceId::new("stripes");
    g.upload(&id, &stripes);
    let mut l = layer("stripes", 1.0);
    l.pictures[0].placement.backdrop = Some(backdrop(1.0));
    let sc = ScreenScene {
        layers: vec![l],
        ..ScreenScene::default()
    };
    g.set_vision_mask(&id, Some((8, 4, &left_person())));
    let img = draw(&mut g, &sc);
    // The person (left) stays sharp: stripes side by side.
    let (a, b) = (px(&img, 8, 18)[0], px(&img, 9, 18)[0]);
    assert!(a.abs_diff(b) > 200, "{a} {b}");
    // The background (right) is soft.
    let (a, b) = (px(&img, 56, 18)[0], px(&img, 57, 18)[0]);
    assert!(a.abs_diff(b) < 100 && a > 30 && b > 30, "{a} {b}");
}

#[test]
fn the_engine_sends_small_frames_only_of_inputs_that_use_the_models_and_frames_the_shot() {
    let Some(mut e) = engine() else { return };
    let mut a = cam("a");
    a.auto_frame.enabled = true;
    a.auto_frame.speed = 1.0;
    let mut show = Show {
        sources: vec![a, cam("b")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show.clone());
    e.frame(1000);
    let sent: Vec<&str> = e.vision_out.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(
        sent,
        ["a"],
        "b uses no effect: nothing of it goes to the models"
    );
    let f = &e.vision_out[0];
    assert_eq!((f.w, f.h), (W, H), "small frames are at most 320 wide");
    assert_eq!(&f.rgba[..4], &[255, 0, 0, 255]);
    e.vision_out.clear();
    // The same frame is not sent twice.
    e.frame(1016);
    e.frame(1033);
    assert!(e.vision_out.is_empty());
    // The worker aims at the left half (zoom 2): the shot moves there over a few frames.
    let r = live_engine::vision::VisionResult {
        id: SourceId::new("a"),
        mask: None,
        shot: Some(live_engine::vision::Shot {
            cx: 0.25,
            cy: 0.5,
            zoom: 2.0,
        }),
        back: None,
        front: None,
    };
    e.apply_vision(std::slice::from_ref(&r));
    for i in 0..120 {
        e.frame(1050 + i * 16);
    }
    // An input that turns its effects off forgets its mask and shot.
    show.sources[0].auto_frame.enabled = false;
    show.sources[0].background.mode = lumora_engine::vision::BackgroundMode::Remove;
    e.set_show(show.clone());
    e.apply_vision(&[live_engine::vision::VisionResult {
        mask: Some((2, 2, vec![255; 4])),
        ..r.clone()
    }]);
    assert!(e.gpu.vision_of(&SourceId::new("a")).0);
    show.sources[0].background.mode = lumora_engine::vision::BackgroundMode::Keep;
    e.set_show(show);
    assert!(!e.gpu.vision_of(&SourceId::new("a")).0);
}

#[test]
fn captions_are_written_into_the_stream_but_not_the_recording_or_the_screen() {
    if std::process::Command::new("ffmpeg")
        .arg("-version")
        .output()
        .is_err()
    {
        eprintln!("no FFmpeg here; skipped");
        return;
    }
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show);
    // The overlay renderer's caption plane: a white box over the bottom half.
    let cap: Vec<u8> = (0..W * H)
        .flat_map(|i| {
            if i / W >= H / 2 {
                [255, 255, 255, 255]
            } else {
                [0, 0, 0, 0]
            }
        })
        .collect();
    apply(
        &mut e,
        encode(&[(
            Op::Patch,
            ScreenId::Live,
            live_engine::overlay::CAPTIONS,
            W,
            H,
            0,
            vec![([0, 0, W, H], &cap[..])],
        )]),
    );
    let (rec, stream) = (
        Arc::new(Mutex::new(Vec::new())),
        Arc::new(Mutex::new(Vec::new())),
    );
    let spec = |captions: bool| FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical: false,
            captions,
        },
        width: W,
        height: H,
        fps: 30,
        zero_copy: None,
    };
    let a = e.start_feed(1, spec(false), raw_feed(Arc::clone(&rec)));
    let b = e.start_feed(2, spec(true), raw_feed(Arc::clone(&stream)));
    for r in [a, b] {
        r.recv().unwrap().expect("starts");
    }
    let now = live_engine::engine::now_ms;
    let t0 = now();
    let mut until = None;
    while until.is_none_or(|u| now() < u) && now() < t0 + 10_000 {
        e.frame(now());
        if until.is_none() && [1, 2].iter().all(|id| e.feed_running(*id)) {
            until = Some(now() + 500);
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    for id in [1, 2] {
        e.stop_feed(id).expect("running").finish();
    }
    let frame = (W * H * 4) as usize;
    let at = |v: &[u8], x: u32, y: u32| {
        let last = &v[v.len() - frame..];
        let i = ((y * W + x) * 4) as usize;
        [last[i], last[i + 1], last[i + 2], last[i + 3]]
    };
    let rec = rec.lock().unwrap();
    let stream = stream.lock().unwrap();
    assert!(rec.len() >= frame * 4 && stream.len() >= frame * 4);
    // The recording stays clean; the stream has the captions at the bottom.
    assert!(
        near(at(&rec, 30, 30), [255, 0, 0, 255]),
        "{:?}",
        at(&rec, 30, 30)
    );
    assert!(
        near(at(&stream, 30, 5), [255, 0, 0, 255]),
        "{:?}",
        at(&stream, 30, 5)
    );
    let s = at(&stream, 30, 30);
    assert!(s[1] > 200 && s[2] > 200, "{s:?}");
    // The screen itself never shows them.
    let live = e.gpu.read(Dest::Target(0)).unwrap().2;
    assert!(near(px(&live, 30, 30), [255, 0, 0, 255]));
}

// ---------------------------------------------------------------------------
// Instant replay from the engine's own frames

#[test]
fn instant_replay_keeps_pieces_of_the_live_screen_and_plays_them_as_an_input() {
    use live_engine::replay::{container_args, keyframe_args, Ring};
    if std::process::Command::new("ffmpeg")
        .arg("-version")
        .output()
        .is_err()
    {
        eprintln!("no FFmpeg here; skipped");
        return;
    }
    let Some(mut e) = engine() else { return };
    let mut show = Show {
        sources: vec![cam("a")],
        ..Show::default()
    };
    show.screens.live.program = Some(SourceId::new("a"));
    e.set_show(show);
    let base = std::env::temp_dir().join(format!("lumora-replay-{}", std::process::id()));
    let mut ring = Ring::new(&base.join("ring"), 1).unwrap();
    let dir = ring.dir.clone();
    let make: MakeFeed = Box::new(move |shape| {
        let mut encode: Vec<String> = [
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-pix_fmt",
            "yuv420p",
        ]
        .map(str::to_owned)
        .to_vec();
        encode.extend(keyframe_args(1));
        EncoderFeed::start(
            std::path::Path::new("ffmpeg"),
            FeedArgs {
                width: shape.width,
                height: shape.height,
                fps: shape.fps,
                pix_fmt: shape.pix_fmt,
                encode,
                container: container_args(&dir, 1),
                audio: None,
            },
            Box::new(|_| {}),
            None,
        )
    });
    let spec = FeedSpec {
        source: FeedSource::Screen {
            screen: ScreenId::Live,
            vertical: false,
            captions: false,
        },
        width: W,
        height: H,
        fps: 30,
        zero_copy: None,
    };
    e.start_feed(9, spec, make).recv().unwrap().expect("starts");
    ring.t0_ms = live_engine::engine::now_ms();
    let now = live_engine::engine::now_ms;
    let until = now() + 3500;
    while now() < until {
        e.frame(now());
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    // Pieces finished while it runs (the last is finished when the feed stops).
    let during = ring.pieces();
    assert!(during.len() >= 2, "{during:?}");
    let took = ring.take(2000, now(), std::time::Duration::from_secs(3));
    assert!(!took.is_empty());
    e.stop_feed(9).expect("running").finish();
    // A piece plays back as one of the engine's inputs, in slow motion: the red Live Screen.
    let clip = live_engine::source::FfmpegFile::play(
        std::path::Path::new("ffmpeg"),
        &took[0].path,
        false,
        live_engine::source::Clip {
            speed: 0.5,
            looping: false,
            ..live_engine::source::Clip::LOOP
        },
    );
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while clip.latest().is_none() && std::time::Instant::now() < deadline {
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
    let f = clip.latest().expect("a picture from the replay");
    // Videos come as NV12 (made RGB on the GPU): red is a low Y, a high V.
    assert_eq!(f.format, live_engine::frame::PixelFormat::Nv12);
    let p = f.data.as_slice();
    let uv = (f.width * f.height) as usize;
    assert!(
        p[0] < 110 && p[uv + 1] > 200,
        "Y {} U {} V {}",
        p[0],
        p[uv],
        p[uv + 1]
    );
    let _ = std::fs::remove_dir_all(&base);
}
