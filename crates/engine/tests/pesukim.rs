//! Behavior tests for the 12 Pesukim input.

use lumora_engine::persist::{load_json, save_json};
use lumora_engine::pesukim::words_of;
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

fn pasuk(child: &str, text: &str) -> Pasuk {
    Pasuk {
        child: child.into(),
        text: text.into(),
        ..Pasuk::default()
    }
}

/// A Pesukim input with three pesukim filled in, and a camera.
fn setup() -> Engine {
    let mut e = Engine::new();
    add(&mut e, "cam", SourceKind::Pattern);
    add(&mut e, "p", SourceKind::Pesukim(Box::default()));
    let mut list = vec![Pasuk::default(); 12];
    list[0] = pasuk("Mendel", "תּוֹרָה צִוָּה לָנוּ");
    list[1] = pasuk("Chaya", "שְׁמַע יִשְׂרָאֵל ה׳-אֱלֹקֵינוּ");
    list[11] = pasuk("Levi", "אחד שנים");
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: Some(list),
            look: None,
        },
        0,
    );
    e
}

fn place(e: &Engine) -> (usize, usize) {
    let p = e.show().pesukim(&id("p")).unwrap();
    (p.place.pasuk, p.place.word)
}

#[test]
fn a_hyphen_joins_words_shown_together() {
    assert_eq!(
        words_of("שְׁמַע יִשְׂרָאֵל ה׳-אֱלֹקֵינוּ"),
        ["שְׁמַע", "יִשְׂרָאֵל", "ה׳ אֱלֹקֵינוּ"]
    );
    // The Hebrew maqaf stays part of the word.
    assert_eq!(words_of("כָּל־הָעָם"), ["כָּל־הָעָם"]);
    assert_eq!(words_of("G-d is-our-G-d"), ["G-d", "is our G-d"]);
}

#[test]
fn next_goes_word_by_word_then_on_to_the_next_pasuk() {
    let mut e = setup();
    let next = Action::PesukimNext { id: id("p") };
    apply(&mut e, next.clone(), 1);
    apply(&mut e, next.clone(), 2);
    assert_eq!(place(&e), (0, 2));
    apply(&mut e, next.clone(), 3);
    assert_eq!(place(&e), (1, 0), "after the last word: the next pasuk");
    apply(&mut e, Action::PesukimBack { id: id("p") }, 4);
    assert_eq!(
        place(&e),
        (0, 2),
        "back from the first word: the last word before"
    );
}

#[test]
fn the_childs_name_comes_before_their_pasuk_only() {
    let mut e = setup();
    let next = Action::PesukimNext { id: id("p") };
    for t in 1..=3 {
        apply(&mut e, next.clone(), t);
    }
    let p = e.show().pesukim(&id("p")).unwrap();
    assert_eq!((p.place.pasuk, p.place.word, p.place.intro), (1, 0, true));
    apply(&mut e, next.clone(), 4);
    let p = e.show().pesukim(&id("p")).unwrap();
    assert_eq!((p.place.pasuk, p.place.word, p.place.intro), (1, 0, false));
    apply(&mut e, Action::PesukimBack { id: id("p") }, 5);
    assert!(
        e.show().pesukim(&id("p")).unwrap().place.intro,
        "back to the name"
    );
    // Jumping to the first word of the same pasuk: straight to it.
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 1,
            word: 0,
        },
        6,
    );
    assert!(!e.show().pesukim(&id("p")).unwrap().place.intro);
    // Another pasuk: the name first.
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 0,
            word: 0,
        },
        6,
    );
    assert!(e.show().pesukim(&id("p")).unwrap().place.intro);
    // A pasuk with no child's name goes straight to the words.
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 5,
            word: 0,
        },
        6,
    );
    assert!(!e.show().pesukim(&id("p")).unwrap().place.intro);
}

#[test]
fn go_jumps_anywhere_and_the_end_stays_put() {
    let mut e = setup();
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 11,
            word: 99,
        },
        1,
    );
    assert_eq!(place(&e), (11, 1), "clamped to the last word");
    assert_eq!(
        e.apply(Action::PesukimNext { id: id("p") }, 2).unwrap(),
        Outcome::Unchanged
    );
}

#[test]
fn whole_pasuk_and_blank_end_with_the_next_word() {
    let mut e = setup();
    apply(
        &mut e,
        Action::PesukimWhole {
            id: id("p"),
            value: true,
        },
        1,
    );
    assert!(e.show().pesukim(&id("p")).unwrap().place.whole);
    apply(&mut e, Action::PesukimNext { id: id("p") }, 2);
    let p = e.show().pesukim(&id("p")).unwrap();
    assert!(!p.place.whole);
    assert_eq!((p.place.pasuk, p.place.word), (0, 1));
    apply(
        &mut e,
        Action::PesukimBlank {
            id: id("p"),
            value: true,
        },
        3,
    );
    assert!(e.show().pesukim(&id("p")).unwrap().place.blank);
}

#[test]
fn auto_advance_moves_on_only_while_on_air() {
    let mut e = setup();
    let look = PesukimLook {
        auto_ms: Some(3000),
        ..PesukimLook::default()
    };
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: None,
            look: Some(look),
        },
        0,
    );
    assert_eq!(e.tick(10_000), Outcome::Unchanged, "not on air: stays");
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("p"),
        },
        10_000,
    );
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 0,
            word: 0,
        },
        10_000,
    );
    assert_eq!(e.tick(12_000), Outcome::Unchanged);
    assert_eq!(e.tick(13_000), Outcome::Changed);
    assert_eq!(place(&e), (0, 1));
}

#[test]
fn only_a_picture_can_go_behind_the_words_and_removing_it_clears_it() {
    let mut e = setup();
    let behind = |b: &str| PesukimLook {
        behind: Some(id(b)),
        ..PesukimLook::default()
    };
    assert!(e
        .apply(
            Action::UpdatePesukim {
                id: id("p"),
                pesukim: None,
                look: Some(behind("p"))
            },
            1
        )
        .is_err());
    assert!(e
        .apply(
            Action::UpdatePesukim {
                id: id("p"),
                pesukim: None,
                look: Some(behind("nope"))
            },
            1
        )
        .is_err());
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: None,
            look: Some(behind("cam")),
        },
        1,
    );
    apply(&mut e, Action::RemoveSource { id: id("cam") }, 2);
    assert_eq!(e.show().pesukim(&id("p")).unwrap().look.behind, None);
}

#[test]
fn always_twelve_pesukim_and_saved_with_the_show() {
    let mut e = setup();
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: Some(vec![pasuk("A", "one two")]),
            look: None,
        },
        1,
    );
    assert_eq!(e.show().pesukim(&id("p")).unwrap().pesukim.len(), 12);
    apply(&mut e, Action::PesukimNext { id: id("p") }, 2);
    let back = load_json(&save_json(e.show())).unwrap();
    assert_eq!(back.pesukim(&id("p")), e.show().pesukim(&id("p")));
}

#[test]
fn a_broken_save_is_repaired() {
    let e = setup();
    let mut v: serde_json::Value = serde_json::from_str(&save_json(e.show())).unwrap();
    let kind = &mut v["sources"][1]["kind"];
    kind["look"]["textColor"] = "red".into();
    kind["look"]["behind"] = "gone".into();
    kind["place"]["pasuk"] = 40.into();
    kind["look"]["barSize"] = 900.into();
    kind["pesukim"] = serde_json::json!([{ "child": "X", "text": "a b" }]);
    let show = load_json(&v.to_string()).unwrap();
    let p = show.pesukim(&id("p")).unwrap();
    assert_eq!(p.pesukim.len(), 12);
    assert_eq!(p.look.text_color, PesukimLook::default().text_color);
    assert_eq!(p.look.behind, None);
    assert_eq!(p.place.pasuk, 11);
    assert_eq!(p.look.bar_size, 100, "the biggest bar");
}

#[test]
fn add_next_word_shows_words_said_together_then_next_moves_past_them() {
    let mut e = setup();
    let add_word = Action::PesukimAddWord { id: id("p") };
    let added = |e: &Engine| e.show().pesukim(&id("p")).unwrap().place.added;
    apply(&mut e, add_word.clone(), 1);
    apply(&mut e, add_word.clone(), 2);
    assert_eq!((place(&e), added(&e)), ((0, 0), 2), "all three words");
    apply(&mut e, add_word.clone(), 3);
    assert_eq!(added(&e), 2, "no word left in the pasuk to add");
    apply(&mut e, Action::PesukimBack { id: id("p") }, 4);
    assert_eq!((place(&e), added(&e)), ((0, 0), 1), "back takes one off");
    apply(&mut e, Action::PesukimNext { id: id("p") }, 5);
    assert_eq!(
        (place(&e), added(&e)),
        ((0, 2), 0),
        "next: the word after the ones said together"
    );
    apply(&mut e, add_word, 7);
    assert_eq!(
        (place(&e), added(&e)),
        ((0, 2), 0),
        "the last word has none after it"
    );
}

/// The bar over the Live Screen, with the camera on air, and a 10 s video
/// before the second pasuk.
fn with_video_between() -> Engine {
    let mut e = setup();
    add(
        &mut e,
        "clip",
        SourceKind::Video {
            path: "/clip.mp4".into(),
            duration_s: 10.0,
            playback: Playback::default(),
        },
    );
    let mut list = e.show().pesukim(&id("p")).unwrap().pesukim.clone();
    list[1].video_before = Some(id("clip"));
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: Some(list),
            look: None,
        },
        0,
    );
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("cam"),
        },
        0,
    );
    apply(
        &mut e,
        Action::PlayNow {
            screen: ScreenId::Live,
            source_id: id("p"),
            transition: Transition::default(),
        },
        0,
    );
    // To the last word of the first pasuk.
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 0,
            word: 2,
        },
        0,
    );
    e
}

fn on_air(e: &Engine) -> Option<SourceId> {
    e.show().screens.live.program.clone()
}

fn playing(e: &Engine, sid: &str) -> bool {
    matches!(&e.show().source(&id(sid)).unwrap().kind, SourceKind::Video { playback, .. } if playback.playing)
}

#[test]
fn a_video_plays_between_pesukim_then_the_camera_and_bar_come_back() {
    let mut e = with_video_between();
    // First the child's name, with no video yet.
    apply(&mut e, Action::PesukimNext { id: id("p") }, 500);
    assert_eq!(on_air(&e), Some(id("cam")));
    let p = e.show().pesukim(&id("p")).unwrap();
    assert_eq!(p.place.pasuk, 1);
    assert!(p.place.intro, "the child's name comes before the video");
    assert!(p.between.is_none());
    // Then the video, from the start, full screen; the bar steps aside.
    apply(&mut e, Action::PesukimNext { id: id("p") }, 1_000);
    assert_eq!(on_air(&e), Some(id("clip")));
    assert!(playing(&e, "clip"));
    let p = e.show().pesukim(&id("p")).unwrap();
    assert!(!p.place.intro, "the words come after the video");
    let b = p.between.clone().expect("a video between pesukim");
    assert_eq!(b.back_to, Some(id("cam")));
    // Words don't move on by themselves during it.
    assert_eq!(e.tick(5_000), Outcome::Unchanged);
    // At its end: the camera again, the bar at the pasuk's first word, the video stopped.
    assert_eq!(e.tick(11_600), Outcome::Changed);
    assert_eq!(on_air(&e), Some(id("cam")));
    assert!(e.show().pesukim(&id("p")).unwrap().between.is_none());
    assert!(!playing(&e, "clip"));
    assert_eq!(place(&e), (1, 0));
    assert!(!e.show().pesukim(&id("p")).unwrap().place.intro);
    // The next word goes on as usual.
    apply(&mut e, Action::PesukimNext { id: id("p") }, 12_000);
    assert_eq!(place(&e), (1, 1));
}

#[test]
fn the_clicker_does_nothing_during_the_video_and_skip_ends_it() {
    let mut e = with_video_between();
    apply(&mut e, Action::PesukimNext { id: id("p") }, 500);
    apply(&mut e, Action::PesukimNext { id: id("p") }, 1_000);
    // A press of the clicker: the words stay off the screen, the video plays on.
    apply(&mut e, Action::PesukimNext { id: id("p") }, 3_000);
    assert_eq!(on_air(&e), Some(id("clip")));
    let p = e.show().pesukim(&id("p")).unwrap();
    assert!(p.between.is_some() && p.aside);
    assert_eq!((p.place.pasuk, p.place.word, p.place.intro), (1, 0, false));
    // Skip video: the camera and the bar, at the pasuk's first word.
    apply(&mut e, Action::PesukimSkipVideo { id: id("p") }, 4_000);
    assert_eq!(on_air(&e), Some(id("cam")));
    let p = e.show().pesukim(&id("p")).unwrap();
    assert!(p.between.is_none() && !p.aside);
    assert!(!p.place.intro);
}

#[test]
fn a_pasuk_with_no_name_plays_its_video_straight_away() {
    let mut e = with_video_between();
    let mut list = e.show().pesukim(&id("p")).unwrap().pesukim.clone();
    list[1].child.clear();
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: Some(list),
            look: None,
        },
        0,
    );
    apply(&mut e, Action::PesukimNext { id: id("p") }, 1_000);
    assert_eq!(on_air(&e), Some(id("clip")));
    assert_eq!(place(&e), (1, 0));
}

#[test]
fn the_bar_steps_aside_while_any_video_is_on_air_under_it() {
    let mut e = with_video_between();
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("clip"),
        },
        1_000,
    );
    assert!(e.show().pesukim(&id("p")).unwrap().aside);
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("cam"),
        },
        2_000,
    );
    let p = e.show().pesukim(&id("p")).unwrap();
    assert!(!p.aside);
    assert_eq!(p.aside_at, 2_000);
}

#[test]
fn a_jump_or_back_never_plays_the_video_and_ends_one_playing() {
    let mut e = with_video_between();
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 1,
            word: 0,
        },
        1_000,
    );
    assert_eq!(on_air(&e), Some(id("cam")));
    let mut e = with_video_between();
    apply(&mut e, Action::PesukimNext { id: id("p") }, 1_000);
    apply(&mut e, Action::PesukimBack { id: id("p") }, 2_000);
    assert_eq!(on_air(&e), Some(id("cam")));
    assert_eq!(place(&e), (0, 2));
}

#[test]
fn switching_by_hand_during_the_video_is_kept() {
    let mut e = with_video_between();
    add(&mut e, "cam2", SourceKind::Pattern);
    apply(&mut e, Action::PesukimNext { id: id("p") }, 1_000);
    apply(
        &mut e,
        Action::CutTo {
            screen: ScreenId::Live,
            source_id: id("cam2"),
        },
        2_000,
    );
    e.tick(20_000);
    assert_eq!(on_air(&e), Some(id("cam2")), "the operator's choice stays");
    assert!(e.show().pesukim(&id("p")).unwrap().between.is_none());
}

#[test]
fn only_a_video_can_go_between_and_a_removed_one_is_forgotten() {
    let mut e = with_video_between();
    let mut list = e.show().pesukim(&id("p")).unwrap().pesukim.clone();
    list[2].video_before = Some(id("cam"));
    assert!(e
        .apply(
            Action::UpdatePesukim {
                id: id("p"),
                pesukim: Some(list),
                look: None,
            },
            0,
        )
        .is_err());
    apply(&mut e, Action::RemoveSource { id: id("clip") }, 0);
    assert!(e.show().pesukim(&id("p")).unwrap().pesukim[1]
        .video_before
        .is_none());
    // Saved and opened again: still none, nothing playing between.
    let back = load_json(&save_json(e.show())).unwrap();
    assert!(back.pesukim(&id("p")).unwrap().between.is_none());
}

#[test]
fn the_bar_never_hides_by_itself_in_a_channel_that_had_a_hide_after_time() {
    let mut e = setup();
    // A channel that held a name title (hide after 3 s), now holding the bar.
    apply(
        &mut e,
        Action::UpdateOverlay {
            channel: 0,
            patch: OverlayPatch {
                auto_hide_ms: Some(3000),
                ..OverlayPatch::default()
            },
        },
        0,
    );
    apply(
        &mut e,
        Action::SetOverlaySource {
            channel: 0,
            source_id: Some(id("p")),
        },
        0,
    );
    apply(
        &mut e,
        Action::SetOverlayOn {
            channel: 0,
            value: true,
        },
        1_000,
    );
    e.tick(60_000);
    assert!(e.show().overlays[0].on, "the bar stays on");
}

#[test]
fn the_first_pasuk_has_its_name_then_its_video_then_its_words() {
    let mut e = with_video_between();
    let mut list = e.show().pesukim(&id("p")).unwrap().pesukim.clone();
    list[1].video_before = None;
    list[0].video_before = Some(id("clip"));
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: Some(list),
            look: None,
        },
        0,
    );
    // Back to the very start (as before the pesukim begin).
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 0,
            word: 0,
        },
        0,
    );
    // The first Next: Mendel's name (no video yet).
    apply(&mut e, Action::PesukimNext { id: id("p") }, 500);
    let p = e.show().pesukim(&id("p")).unwrap();
    assert!(p.place.intro && p.between.is_none());
    assert_eq!(on_air(&e), Some(id("cam")));
    apply(&mut e, Action::PesukimNext { id: id("p") }, 1_000);
    // Then the video; the first word waits for it.
    assert_eq!(on_air(&e), Some(id("clip")));
    assert!(playing(&e, "clip"));
    let p = e.show().pesukim(&id("p")).unwrap();
    assert!(p.between.is_some());
    assert_eq!((p.place.pasuk, p.place.word, p.place.intro), (0, 0, false));
    // At its end the camera and the bar come back; Next goes on as usual.
    e.tick(11_600);
    assert_eq!(on_air(&e), Some(id("cam")));
    apply(&mut e, Action::PesukimNext { id: id("p") }, 12_000);
    assert!(e.show().pesukim(&id("p")).unwrap().between.is_none());
    assert_eq!(on_air(&e), Some(id("cam")));
    // Never again by itself, but a jump back to the start plays it again.
    apply(
        &mut e,
        Action::PesukimGo {
            id: id("p"),
            pasuk: 0,
            word: 0,
        },
        13_000,
    );
    apply(&mut e, Action::PesukimNext { id: id("p") }, 14_000);
    apply(&mut e, Action::PesukimNext { id: id("p") }, 14_500);
    assert_eq!(on_air(&e), Some(id("clip")));
}

#[test]
fn several_children_and_their_schools_are_kept_and_cleaned_up() {
    let mut e = setup();
    let mut list = e.show().pesukim(&id("p")).unwrap().pesukim.clone();
    list[2] = Pasuk {
        // No first name: the others still bring up the names before the pasuk.
        school: "  Oak   Hill ".into(),
        more: vec![
            Kid {
                name: " Chana ".into(),
                school: "Bais Yaakov".into(),
            },
            Kid::default(),
        ],
        ..pasuk("", "אחד שנים")
    };
    list[3].more = vec![
        Kid {
            name: "x".into(),
            school: String::new(),
        };
        20
    ];
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: Some(list),
            look: None,
        },
        0,
    );
    let p = e.show().pesukim(&id("p")).unwrap().clone();
    assert_eq!(p.pesukim[2].school, "Oak Hill");
    // The empty row is dropped.
    assert_eq!(
        p.pesukim[2].more,
        [Kid {
            name: "Chana".into(),
            school: "Bais Yaakov".into()
        }]
    );
    assert!(p.pesukim[2].has_child());
    assert_eq!(p.pesukim[3].more.len(), pesukim::MAX_MORE_CHILDREN);
    // Saved and opened again: all there; an old file with no schools still opens.
    let back: Show = load_json(&save_json(e.show())).unwrap();
    assert_eq!(back.pesukim(&id("p")).unwrap().pesukim[2], p.pesukim[2]);
    let old: Pasuk = serde_json::from_str(r#"{"child":"Mendel","text":"a"}"#).unwrap();
    assert_eq!((old.school.as_str(), old.more.len()), ("", 0));
}

#[test]
fn a_video_whose_length_comes_late_still_goes_straight_on_to_the_pasuk() {
    let mut e = with_video_between();
    // Its length isn't known yet when it starts.
    add(
        &mut e,
        "new",
        SourceKind::Video {
            path: "/new.mp4".into(),
            duration_s: 0.0,
            playback: Playback::default(),
        },
    );
    let mut list = e.show().pesukim(&id("p")).unwrap().pesukim.clone();
    list[1].child.clear();
    list[1].video_before = Some(id("new"));
    apply(
        &mut e,
        Action::UpdatePesukim {
            id: id("p"),
            pesukim: Some(list),
            look: None,
        },
        0,
    );
    apply(&mut e, Action::PesukimNext { id: id("p") }, 1_000);
    assert_eq!(on_air(&e), Some(id("new")));
    // The player finds out it is 4 seconds long.
    apply(
        &mut e,
        Action::SetDuration {
            id: id("new"),
            duration_s: 4.0,
        },
        1_200,
    );
    assert_eq!(e.tick(4_000), Outcome::Unchanged);
    // At its end: straight back to the camera and the pasuk, not left on the last frame.
    assert_eq!(e.tick(5_000), Outcome::Changed);
    assert_eq!(on_air(&e), Some(id("cam")));
    assert!(e.show().pesukim(&id("p")).unwrap().between.is_none());
    assert_eq!(place(&e), (1, 0));
}
