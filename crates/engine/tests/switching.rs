//! Fade to black, favorite transitions and quick play.

use lumora_engine::*;

fn show_with(ids: &[&str]) -> Engine {
    let mut e = Engine::new();
    for id in ids {
        e.apply(
            Action::AddSource {
                source: NewSource {
                    id: Some(SourceId::new(*id)),
                    name: (*id).into(),
                    kind: SourceKind::Pattern,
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
        )
        .unwrap();
    }
    e
}

#[test]
fn fade_to_black_takes_the_chosen_length_and_comes_back() {
    let mut e = show_with(&[]);
    assert_eq!(e.show().settings.fade_to_black_ms, 2000);
    e.apply(Action::SetFadeToBlackLength { ms: 99_999 }, 0)
        .unwrap();
    assert_eq!(e.show().settings.fade_to_black_ms, 10_000);
    e.apply(Action::SetFadeToBlackLength { ms: 3000 }, 0)
        .unwrap();
    e.apply(
        Action::FadeToBlack {
            screen: ScreenId::Live,
        },
        500,
    )
    .unwrap();
    let sc = &e.show().screens.live;
    assert!(sc.blank);
    assert_eq!(sc.blank_fade_ms, 3000);
    assert_eq!(sc.blank_changed_at, 500);
    e.apply(
        Action::FadeToBlack {
            screen: ScreenId::Live,
        },
        900,
    )
    .unwrap();
    assert!(!e.show().screens.live.blank);
    // The quick Blank uses the usual fade.
    e.apply(
        Action::SetBlank {
            screens: vec![ScreenId::Live],
            value: true,
            fade_ms: None,
        },
        1000,
    )
    .unwrap();
    assert_eq!(e.show().screens.live.blank_fade_ms, 0);
    assert!(e
        .apply(
            Action::FadeToBlack {
                screen: ScreenId::Monitor
            },
            0
        )
        .is_err());
}

#[test]
fn favourite_transitions_are_four_and_can_be_changed() {
    let mut e = show_with(&[]);
    assert_eq!(e.show().settings.favourite_transitions.len(), 4);
    let t = Transition {
        kind: TransitionKind::Wipe,
        duration_ms: 2500,
    };
    e.apply(
        Action::SetFavouriteTransition {
            index: 0,
            transition: t,
        },
        0,
    )
    .unwrap();
    assert_eq!(e.show().settings.favourite_transitions[0], t);
    assert!(e
        .apply(
            Action::SetFavouriteTransition {
                index: 4,
                transition: t
            },
            0
        )
        .is_err());
}

#[test]
fn play_now_sends_an_input_to_air_and_keeps_next() {
    let mut e = show_with(&["a", "b", "c"]);
    e.apply(
        Action::SetPreview {
            screen: ScreenId::Live,
            source_id: Some(SourceId::new("b")),
        },
        0,
    )
    .unwrap();
    e.apply(
        Action::PlayNow {
            screen: ScreenId::Live,
            source_id: SourceId::new("c"),
            transition: Transition {
                kind: TransitionKind::Dip,
                duration_ms: 1000,
            },
        },
        100,
    )
    .unwrap();
    let sc = &e.show().screens.live;
    assert_eq!(sc.program, Some(SourceId::new("c")));
    assert_eq!(sc.preview, Some(SourceId::new("b")), "Next stays lined up");
    assert_eq!(
        sc.transition.as_ref().map(|t| t.kind),
        Some(TransitionKind::Dip)
    );
}

mod back_to_the_camera {
    use lumora_engine::*;

    fn apply(e: &mut Engine, a: Action, now: Millis) {
        e.apply(a, now).expect("action should be accepted");
    }

    fn add(e: &mut Engine, sid: &str, kind: SourceKind) {
        apply(
            e,
            Action::AddSource {
                source: NewSource {
                    id: Some(SourceId::new(sid)),
                    name: sid.into(),
                    kind,
                    volume: None,
                    muted: None,
                    looping: Some(false),
                    fit: None,
                    audio: None,
                    key: None,
                    screens: None,
                },
            },
            0,
        );
    }

    fn video(e: &mut Engine, sid: &str) {
        add(
            e,
            sid,
            SourceKind::Video {
                path: format!("/{sid}.mp4"),
                duration_s: 10.0,
                playback: Playback::default(),
            },
        );
    }

    fn camera(e: &mut Engine, sid: &str) {
        add(
            e,
            sid,
            SourceKind::Camera {
                device_id: sid.into(),
                label: sid.into(),
            },
        );
    }

    fn on_air(e: &Engine) -> Option<String> {
        e.show()
            .screens
            .live
            .program
            .as_ref()
            .map(|x| x.as_str().to_owned())
    }

    /// Cameras 1 and 2 and a video; camera 2 on air, then the video, playing.
    fn setup() -> Engine {
        let mut e = Engine::new();
        camera(&mut e, "cam1");
        camera(&mut e, "cam2");
        video(&mut e, "clip");
        apply(
            &mut e,
            Action::CutTo {
                screen: ScreenId::Live,
                source_id: SourceId::new("cam2"),
            },
            0,
        );
        apply(
            &mut e,
            Action::CutTo {
                screen: ScreenId::Live,
                source_id: SourceId::new("clip"),
            },
            1_000,
        );
        apply(
            &mut e,
            Action::Play {
                id: SourceId::new("clip"),
            },
            1_000,
        );
        e
    }

    #[test]
    fn a_video_that_ends_goes_back_to_the_main_camera() {
        let mut e = setup();
        assert_eq!(e.tick(6_000), Outcome::Unchanged);
        assert_eq!(on_air(&e).as_deref(), Some("clip"));
        assert_eq!(e.tick(11_100), Outcome::Changed);
        assert_eq!(on_air(&e).as_deref(), Some("cam1"));
    }

    #[test]
    fn not_when_something_is_set_up_to_follow_it() {
        // A looping video never ends.
        let mut e = setup();
        apply(
            &mut e,
            Action::UpdateSource {
                id: SourceId::new("clip"),
                patch: SourcePatch {
                    looping: Some(true),
                    ..SourcePatch::default()
                },
            },
            1_000,
        );
        e.tick(30_000);
        assert_eq!(on_air(&e).as_deref(), Some("clip"));
        // A paused video stays.
        let mut e = setup();
        apply(
            &mut e,
            Action::Pause {
                id: SourceId::new("clip"),
            },
            2_000,
        );
        e.tick(30_000);
        assert_eq!(on_air(&e).as_deref(), Some("clip"));
    }

    #[test]
    fn with_no_camera_it_stays() {
        let mut e = Engine::new();
        video(&mut e, "clip");
        apply(
            &mut e,
            Action::CutTo {
                screen: ScreenId::Live,
                source_id: SourceId::new("clip"),
            },
            0,
        );
        apply(
            &mut e,
            Action::Play {
                id: SourceId::new("clip"),
            },
            0,
        );
        assert_eq!(e.tick(20_000), Outcome::Unchanged);
        assert_eq!(on_air(&e).as_deref(), Some("clip"));
    }
}
