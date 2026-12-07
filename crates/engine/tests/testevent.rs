//! The built-in test event's checks (app/src/testevent/runner.ts), played
//! through the engine: on a working engine every check passes, so a failed
//! check in the owner's report always means something really went wrong.

use lumora_engine::lyrics::Lyrics;
use lumora_engine::pesukim::{Pasuk, Pesukim};
use lumora_engine::slideshow::{Slide, Slideshow};
use lumora_engine::*;

fn apply(e: &mut Engine, a: Action, now: Millis) {
    e.apply(a, now).expect("action should be accepted");
}

fn id(s: &str) -> SourceId {
    SourceId::new(s)
}

fn add(e: &mut Engine, sid: &str, kind: SourceKind) {
    apply(
        e,
        Action::AddSource {
            source: NewSource {
                id: Some(id(sid)),
                name: sid.into(),
                kind,
                volume: None,
                muted: None,
                looping: None,
                fit: None,
                audio: None,
                key: None,
                screens: None,
            },
        },
        0,
    );
}

fn kind<'a>(e: &'a Engine, sid: &str) -> &'a SourceKind {
    &e.show()
        .sources
        .iter()
        .find(|s| s.id == id(sid))
        .unwrap()
        .kind
}

fn cut(e: &mut Engine, screen: ScreenId, sid: &str, now: Millis) {
    apply(
        e,
        Action::CutTo {
            screen,
            source_id: id(sid),
        },
        now,
    );
}

#[test]
fn slideshow_next_and_previous() {
    let mut e = Engine::new();
    let slides = (0..4)
        .map(|i| Slide::Image {
            path: format!("slide-{i}.png"),
            notes: None,
        })
        .collect();
    add(
        &mut e,
        "s",
        SourceKind::Slideshow(Box::new(Slideshow {
            slides,
            auto_ms: None,
            ..Slideshow::default()
        })),
    );
    apply(
        &mut e,
        Action::SlideGo {
            id: id("s"),
            index: 0,
        },
        1,
    );
    for k in 1..=3 {
        apply(&mut e, Action::SlideNext { id: id("s") }, 10 + k);
        let SourceKind::Slideshow(s) = kind(&e, "s") else {
            panic!()
        };
        assert_eq!(s.current, k as usize);
    }
    apply(&mut e, Action::SlidePrevious { id: id("s") }, 20);
    let SourceKind::Slideshow(s) = kind(&e, "s") else {
        panic!()
    };
    assert_eq!(s.current, 2);
}

#[test]
fn credits_roll_and_stop() {
    let mut e = Engine::new();
    add(&mut e, "c", SourceKind::Credits(Box::default()));
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("c"),
        },
        1_000,
    );
    apply(&mut e, Action::CreditsRestart { id: id("c") }, 1_000);
    apply(
        &mut e,
        Action::CreditsPlay {
            id: id("c"),
            value: true,
        },
        1_000,
    );
    let SourceKind::Credits(c) = kind(&e, "c") else {
        panic!()
    };
    assert!(c.playing);
    apply(
        &mut e,
        Action::CreditsPlay {
            id: id("c"),
            value: false,
        },
        6_000,
    );
    let SourceKind::Credits(c) = kind(&e, "c") else {
        panic!()
    };
    assert!(!c.playing);
    assert!(c.pos_ms >= 2_000, "moved while rolling: {}", c.pos_ms);
}

#[test]
fn lyrics_next_and_previous_verse() {
    let mut e = Engine::new();
    add(
        &mut e,
        "l",
        SourceKind::Lyrics(Box::new(Lyrics {
            text: "This is the first verse\nof the Lumora test song\n\nThis is the second verse\nthe show goes on\n\nAnd this is the chorus\nsing it once more".into(),
            ..Lyrics::default()
        })),
    );
    apply(
        &mut e,
        Action::LyricsGo {
            id: id("l"),
            index: 0,
        },
        1,
    );
    for k in 1..3 {
        apply(&mut e, Action::LyricsNext { id: id("l") }, 10 + k);
        let SourceKind::Lyrics(l) = kind(&e, "l") else {
            panic!()
        };
        assert_eq!(l.current, k as usize);
    }
    apply(&mut e, Action::LyricsPrevious { id: id("l") }, 20);
    let SourceKind::Lyrics(l) = kind(&e, "l") else {
        panic!()
    };
    assert_eq!(l.current, 1);
}

#[test]
fn visuals_next_look_changes_the_scene() {
    let mut e = Engine::new();
    add(&mut e, "v", SourceKind::Visuals);
    let before = e.show().visuals.scene;
    apply(&mut e, Action::VisualsStep { step: 1 }, 1);
    assert_ne!(e.show().visuals.scene, before);
}

#[test]
fn pesukim_next_add_back_and_whole() {
    let mut e = Engine::new();
    let mut p = Pesukim::default();
    p.pesukim[0] = Pasuk {
        child: "Mendel".into(),
        text: "תּוֹרָה צִוָּה לָנוּ מֹשֶׁה מוֹרָשָׁה קְהִלַּת יַעֲקֹב".into(),
        ..Pasuk::default()
    };
    p.pesukim[1] = Pasuk {
        child: "Chaya".into(),
        text: "שְׁמַע יִשְׂרָאֵל".into(),
        ..Pasuk::default()
    };
    add(&mut e, "p", SourceKind::Pesukim(Box::new(p)));
    // From another pasuk, Go to the first word starts with the child's name.
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 1,
            word: 0,
        },
        1,
    );
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 0,
            word: 0,
        },
        2,
    );
    let place = |e: &Engine| {
        let SourceKind::Pesukim(p) = kind(e, "p") else {
            panic!()
        };
        p.place
    };
    if place(&e).intro {
        apply(&mut e, Action::PesukimNext { id: id("p") }, 3);
    }
    for k in 1..=3 {
        apply(&mut e, Action::PesukimNext { id: id("p") }, 10 + k);
        assert_eq!(place(&e).word, k as usize);
    }
    apply(&mut e, Action::PesukimAddWord { id: id("p") }, 20);
    assert!(place(&e).added > 0);
    apply(&mut e, Action::PesukimBack { id: id("p") }, 21);
    apply(
        &mut e,
        Action::PesukimWhole {
            id: id("p"),
            value: true,
        },
        22,
    );
    assert!(place(&e).whole);
}

#[test]
fn back_screen_on_its_own_and_following_live() {
    let mut e = Engine::new();
    for s in ["a", "b", "c", "d"] {
        add(&mut e, s, SourceKind::Pattern);
    }
    cut(&mut e, ScreenId::Live, "a", 1);
    apply(&mut e, Action::SetBackFollowsLive { value: false }, 2);
    cut(&mut e, ScreenId::Back, "b", 3);
    assert_eq!(e.show().screens.back.program, Some(id("b")));
    assert_eq!(e.show().screens.live.program, Some(id("a")));
    cut(&mut e, ScreenId::Live, "c", 4);
    assert_eq!(e.show().screens.back.program, Some(id("b")));
    apply(&mut e, Action::SetBackFollowsLive { value: true }, 5);
    cut(&mut e, ScreenId::Live, "d", 6);
    assert_eq!(e.show().screens.back.program, e.show().screens.live.program);
}

#[test]
fn overlay_in_next_comes_on_with_the_take_and_all_off() {
    let mut e = Engine::new();
    add(&mut e, "a", SourceKind::Pattern);
    add(&mut e, "b", SourceKind::Pattern);
    add(&mut e, "name", SourceKind::Pattern);
    cut(&mut e, ScreenId::Live, "a", 1);
    apply(
        &mut e,
        Action::SetOverlaySource {
            channel: 0,
            source_id: Some(id("name")),
        },
        2,
    );
    apply(
        &mut e,
        Action::SetOverlayInNext {
            channel: 0,
            value: true,
        },
        3,
    );
    apply(
        &mut e,
        Action::SetPreview {
            screen: ScreenId::Live,
            source_id: Some(id("b")),
        },
        4,
    );
    apply(
        &mut e,
        Action::Take {
            screen: ScreenId::Live,
            transition: None,
            duration_ms: None,
        },
        5,
    );
    assert!(e.show().overlays[0].on);
    apply(&mut e, Action::OverlaysOff, 6);
    assert!(e.show().overlays.iter().all(|o| !o.on));
}

#[test]
fn master_volume_and_stream_mute() {
    let mut e = Engine::new();
    apply(&mut e, Action::SetMasterVolume { value: 0.5 }, 1);
    assert!((e.show().master_volume - 0.5).abs() < 0.01);
    let mute = |m: bool| Action::UpdateBus {
        bus: BusId::A,
        patch: BusPatch {
            muted: Some(m),
            ..BusPatch::default()
        },
    };
    apply(&mut e, mute(true), 2);
    assert!(e.show().audio.a.muted);
    apply(&mut e, mute(false), 3);
    assert!(!e.show().audio.a.muted);
}

#[test]
fn countdown_counts_pauses_adds_and_resets() {
    let mut e = Engine::new();
    add(
        &mut e,
        "t",
        SourceKind::Countdown {
            background: "#000000".into(),
            logo: None,
            timer: stage::Countdown::default(),
        },
    );
    let timer = |e: &Engine| match kind(e, "t") {
        SourceKind::Countdown { timer, .. } => timer.clone(),
        _ => panic!(),
    };
    let t = id("t");
    apply(&mut e, Action::PauseCountdown { id: t.clone() }, 0);
    apply(
        &mut e,
        Action::SetCountdownRemaining {
            id: t.clone(),
            ms: 30_000,
        },
        0,
    );
    apply(&mut e, Action::StartCountdown { id: t.clone() }, 1_000);
    assert_eq!(timer(&e).remaining(4_000), 27_000);
    apply(&mut e, Action::PauseCountdown { id: t.clone() }, 4_000);
    assert_eq!(timer(&e).remaining(5_500), 27_000, "held while paused");
    apply(
        &mut e,
        Action::AddCountdownTime {
            id: t.clone(),
            ms: 60_000,
        },
        5_500,
    );
    assert_eq!(timer(&e).remaining(5_500), 87_000);
    apply(
        &mut e,
        Action::AddCountdownTime {
            id: t.clone(),
            ms: -60_000,
        },
        5_500,
    );
    assert_eq!(timer(&e).remaining(5_500), 27_000);
    apply(&mut e, Action::ResetCountdown { id: t }, 5_500);
    let c = timer(&e);
    assert_eq!(c.remaining(9_000), c.length_ms, "back to the full time");
}

#[test]
fn credits_roll_only_while_on_air() {
    let mut e = Engine::new();
    add(&mut e, "c", SourceKind::Credits(Box::default()));
    add(&mut e, "p", SourceKind::Pattern);
    let credits = |e: &Engine| match kind(e, "c") {
        SourceKind::Credits(c) => (**c).clone(),
        _ => panic!(),
    };
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("p"),
        },
        0,
    );
    apply(
        &mut e,
        Action::SetPreview {
            screen: ScreenId::Live,
            source_id: Some(id("c")),
        },
        1_000,
    );
    assert!(!credits(&e).playing, "waiting in Next, not rolling");
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("c"),
        },
        5_000,
    );
    let c = credits(&e);
    assert!(c.playing, "rolls on air");
    assert_eq!(c.position(5_000), 0, "from the top");
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("p"),
        },
        9_000,
    );
    assert!(!credits(&e).playing, "stops off air");
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("c"),
        },
        20_000,
    );
    assert_eq!(
        credits(&e).position(20_000),
        0,
        "back on air: from the top again"
    );
}
