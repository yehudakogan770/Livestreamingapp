//! The 12 Pesukim: a child says one word at a time and the crowd repeats it.
//! A Pesukim input holds the twelve pesukim (with each child's name), how
//! they look, and where the operator is — which pasuk, which word.

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::model::{Millis, ScreenId, SourceId};

/// Always twelve.
pub const PESUKIM: usize = 12;
/// Longest pasuk text and child's name.
pub const MAX_PASUK_LEN: usize = 1000;
pub const MAX_CHILD_LEN: usize = 60;
/// How many more children can say a pasuk together with the first.
pub const MAX_MORE_CHILDREN: usize = 7;
/// How many words "Add next word" can put beside the one being said.
pub const MAX_ADDED: usize = 3;
/// The smallest and biggest bar, in %.
pub const MIN_BAR_SIZE: u32 = 25;
pub const MAX_BAR_SIZE: u32 = 100;

/// One pasuk and the child who says it.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Pasuk {
    pub child: String,
    /// The child's school, shown under their name (empty for none).
    pub school: String,
    /// More children who say this pasuk together with the first.
    pub more: Vec<Kid>,
    /// The words, separated by spaces. A hyphen (-) joins two words shown together.
    pub text: String,
    /// How each word sounds, word for word (the same spaces and hyphens).
    pub translit: String,
    /// What each word means, word for word; "_" for a word with none.
    pub english: String,
    /// What the whole pasuk means (shown with the whole pasuk).
    pub translation: String,
    /// A video played just before this pasuk (between it and the one before),
    /// full screen; then the bar comes back with this child's name.
    pub video_before: Option<SourceId>,
}

/// Another child who says a pasuk, and their school.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Kid {
    pub name: String,
    pub school: String,
}

impl Pasuk {
    /// Some child's name is filled in.
    pub fn has_child(&self) -> bool {
        !self.child.trim().is_empty() || self.more.iter().any(|k| !k.name.trim().is_empty())
    }

    /// The words as shown, one step each.
    pub fn words(&self) -> Vec<String> {
        words_of(&self.text)
    }
}

/// Split a pasuk into the words shown one at a time. A plain hyphen joins
/// words that go on screen together (the Hebrew maqaf ־ and "G-d" are kept as they are).
pub fn words_of(text: &str) -> Vec<String> {
    text.split_whitespace()
        .map(|w| {
            w.replace("G-d", "G\0d")
                .replace('-', " ")
                .replace("G\0d", "G-d")
        })
        .collect()
}

/// What the screen shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum PesukimMode {
    /// A bar along the bottom, over the picture: the words in Hebrew, how
    /// they sound and what they mean, the word being said lit.
    #[default]
    Bar,
    /// Just the word being said, big.
    Word,
    /// The word big, with the whole pasuk in a bar at the bottom.
    Strip,
    /// The whole pasuk at once.
    Pasuk,
}

/// What the bar shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum BarWords {
    /// Only the word being said.
    #[default]
    One,
    /// A line of the pasuk, the word being said lit.
    Line,
}

/// How the next word appears.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum WordChange {
    #[default]
    Fade,
    Pop,
    Cut,
    /// Rises into place.
    Rise,
    /// Comes into focus.
    Blur,
    /// Shrinks in from big.
    Zoom,
    /// Letter by letter.
    Typewriter,
}

/// How the pesukim look.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct PesukimLook {
    pub mode: PesukimMode,
    /// Words already said stay on screen (the pasuk builds up).
    pub keep_said: bool,
    /// The child's name comes up before their pasuk.
    pub show_name: bool,
    /// How the words sound, under the Hebrew.
    pub show_translit: bool,
    /// What the words mean, under that.
    pub show_english: bool,
    /// The bar's design (one of the built-in ones), when no picture is chosen.
    pub design: String,
    /// A picture of your own for the bar (a file on this computer), or empty.
    pub bar_image: String,
    /// One word at a time, or a line with the word lit.
    pub bar_words: BarWords,
    /// The outline around the words with no bar background (the second color).
    pub outline_color: String,
    /// Just the words, where the bar would be (the bar's design is kept for later).
    pub plain: bool,
    /// How the bar comes on.
    pub bar_in: crate::text::TextEntrance,
    /// The pasuk's number in a circle at the end of the bar.
    pub show_number: bool,
    /// Background color.
    pub background: String,
    /// An input shown behind the words (a camera, usually).
    pub behind: Option<SourceId>,
    pub text_color: String,
    /// Size of a single word, in % of the screen height.
    pub size: u32,
    /// The bar's size, in % (100: the bar as first made, the full width).
    pub bar_size: u32,
    pub font: String,
    pub word_change: WordChange,
    /// Move to the next word by itself every this many ms while on air (None: off).
    #[ts(type = "number | null")]
    pub auto_ms: Option<u32>,
}

impl Default for PesukimLook {
    fn default() -> Self {
        PesukimLook {
            mode: PesukimMode::Bar,
            keep_said: false,
            show_name: true,
            show_translit: true,
            show_english: true,
            design: "gold".to_owned(),
            bar_image: String::new(),
            bar_words: BarWords::One,
            outline_color: "#000000".to_owned(),
            plain: false,
            bar_in: crate::text::TextEntrance::Rise,
            show_number: false,
            background: "#15213a".to_owned(),
            behind: None,
            text_color: "#ffe39e".to_owned(),
            size: 22,
            bar_size: 50,
            font: "Frank Ruhl Libre".to_owned(),
            word_change: WordChange::Fade,
            auto_ms: None,
        }
    }
}

/// Where the operator is.
#[allow(clippy::struct_excessive_bools)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct PesukimPlace {
    /// 0 – 11.
    pub pasuk: usize,
    pub word: usize,
    /// Showing the whole pasuk (until the next word).
    pub whole: bool,
    /// Words hidden; the background stays.
    pub blank: bool,
    /// The child's name, before the first word of their pasuk.
    pub intro: bool,
    /// Words added after the word being said ("Add next word"), shown with
    /// it; 0: just the one. The next word skips them (they were said).
    pub added: usize,
    /// When the word last changed (for the word animation and auto-advance).
    #[ts(type = "number")]
    pub changed_at: Millis,
    /// The video before the first pasuk has played (or the pesukim have
    /// started without it): the first Next no longer plays it.
    pub started: bool,
}

/// A video playing between two pesukim.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Between {
    pub video: SourceId,
    /// The screen it plays on (where the bar was).
    pub screen: ScreenId,
    /// What was on air before it (put back after).
    pub back_to: Option<SourceId>,
    /// When it ends by itself (0: when the operator moves on).
    #[ts(type = "number")]
    pub until: Millis,
}

/// Everything a Pesukim input holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export)]
pub struct Pesukim {
    /// Always [`PESUKIM`] entries.
    pub pesukim: Vec<Pasuk>,
    pub look: PesukimLook,
    pub place: PesukimPlace,
    /// A video playing between two pesukim now (the bar steps aside).
    pub between: Option<Between>,
    /// The bar is off the screen while a video plays under it (between
    /// pesukim, or one put on air by hand); it comes back with the camera.
    pub aside: bool,
    /// When `aside` last changed (for the fade).
    #[ts(type = "number")]
    pub aside_at: Millis,
}

impl Default for Pesukim {
    fn default() -> Self {
        Pesukim {
            pesukim: vec![Pasuk::default(); PESUKIM],
            look: PesukimLook::default(),
            place: PesukimPlace::default(),
            between: None,
            aside: false,
            aside_at: 0,
        }
    }
}

impl Pesukim {
    /// This pasuk starts with the child's name.
    pub(crate) fn intro_for(&self, pasuk: usize) -> bool {
        self.look.show_name && self.pesukim.get(pasuk).is_some_and(Pasuk::has_child)
    }

    fn word_count(&self, pasuk: usize) -> usize {
        self.pesukim.get(pasuk).map_or(0, |p| p.words().len())
    }

    /// Next word; after the last word, the first word of the next pasuk.
    /// Returns false at the very end.
    pub fn next(&mut self, now: Millis) -> bool {
        if self.place.intro {
            self.place.intro = false;
            self.place.whole = false;
            self.place.blank = false;
            self.place.changed_at = now;
            return true;
        }
        let intro = self.intro_for(self.place.pasuk + 1);
        let p = &mut self.place;
        let len = self.pesukim.get(p.pasuk).map_or(0, |x| x.words().len());
        // Words said together are done: the next word is the one after them.
        let cleared = p.added > 0;
        if cleared {
            p.word = (p.word + p.added).min(len.saturating_sub(1));
            p.added = 0;
        }
        let moved = if p.word + 1 < len {
            p.word += 1;
            true
        } else if p.pasuk + 1 < PESUKIM {
            p.pasuk += 1;
            p.word = 0;
            p.intro = intro;
            true
        } else {
            false
        };
        if moved || cleared || p.whole || p.blank {
            p.whole = false;
            p.blank = false;
            p.changed_at = now;
        }
        moved || cleared
    }

    /// Back a word; before the first word, the last word of the pasuk before.
    pub fn back(&mut self, now: Millis) {
        if self.place.added > 0 {
            // Back to the word on its own.
            self.place.added -= 1;
            self.place.changed_at = now;
            return;
        }
        if self.place.intro {
            self.place.intro = false;
            if self.place.pasuk == 0 {
                self.place.changed_at = now;
                return;
            }
            self.place.pasuk -= 1;
            self.place.word = self.word_count(self.place.pasuk).saturating_sub(1);
        } else if self.place.word == 0 && self.intro_for(self.place.pasuk) {
            self.place.intro = true;
        } else if self.place.word > 0 {
            self.place.word -= 1;
        } else if self.place.pasuk > 0 {
            self.place.pasuk -= 1;
            self.place.word = self.word_count(self.place.pasuk).saturating_sub(1);
        } else if !self.place.whole && !self.place.blank {
            return;
        }
        self.place.whole = false;
        self.place.blank = false;
        self.place.changed_at = now;
    }

    /// Jump to a word (0-based; clamped to what exists).
    pub fn go(&mut self, pasuk: usize, word: usize, now: Millis) {
        let pasuk = pasuk.min(PESUKIM - 1);
        let last = self.word_count(pasuk).saturating_sub(1);
        let word = word.min(last);
        self.place = PesukimPlace {
            pasuk,
            word,
            whole: false,
            blank: false,
            // A new pasuk starts with the child's name (not a jump within one).
            intro: word == 0 && pasuk != self.place.pasuk && self.intro_for(pasuk),
            added: 0,
            changed_at: now,
            // Back at the very start: the first pasuk's video plays again.
            started: pasuk > 0 || word > 0,
        };
    }

    /// "Add next word": the next word of the pasuk joins the one on screen
    /// (up to [`MAX_ADDED`] more). False when there is no word left to add.
    pub fn add_word(&mut self, now: Millis) -> bool {
        let len = self.word_count(self.place.pasuk);
        let p = &mut self.place;
        if p.intro || p.whole || p.blank || p.added >= MAX_ADDED || p.word + p.added + 1 >= len {
            return false;
        }
        p.added += 1;
        p.changed_at = now;
        true
    }

    /// Time to move on by itself (auto-advance, while on air).
    pub fn due(&self, now: Millis) -> bool {
        match self.look.auto_ms {
            Some(ms) if !self.place.whole && !self.place.blank && self.between.is_none() => {
                now >= self.place.changed_at.saturating_add(u64::from(ms))
                    && !(self.place.pasuk + 1 >= PESUKIM
                        && self.place.word + 1 >= self.word_count(self.place.pasuk))
            }
            _ => false,
        }
    }

    /// Keep everything in range after editing.
    pub(crate) fn repair(&mut self) {
        self.pesukim.resize_with(PESUKIM, Pasuk::default);
        for p in &mut self.pesukim {
            p.child = crate::engine::short_text(&p.child, MAX_CHILD_LEN);
            p.school = crate::engine::short_text(&p.school, MAX_CHILD_LEN);
            for k in &mut p.more {
                k.name = crate::engine::short_text(&k.name, MAX_CHILD_LEN);
                k.school = crate::engine::short_text(&k.school, MAX_CHILD_LEN);
            }
            p.more
                .retain(|k| !k.name.is_empty() || !k.school.is_empty());
            p.more.truncate(MAX_MORE_CHILDREN);
            p.text = p.text.trim().chars().take(MAX_PASUK_LEN).collect();
            p.translit = p.translit.trim().chars().take(MAX_PASUK_LEN).collect();
            p.english = p.english.trim().chars().take(MAX_PASUK_LEN).collect();
            p.translation = p.translation.trim().chars().take(MAX_PASUK_LEN).collect();
        }
        let l = &mut self.look;
        // Always a bar over the picture.
        l.mode = PesukimMode::Bar;
        l.behind = None;
        l.size = l.size.clamp(4, 60);
        l.bar_size = l.bar_size.clamp(MIN_BAR_SIZE, MAX_BAR_SIZE);
        l.auto_ms = l.auto_ms.map(|ms| ms.clamp(500, 60_000));
        l.design = crate::engine::short_text(&l.design, 20);
        if l.design.is_empty() {
            l.design = PesukimLook::default().design;
        }
        if l.font.trim().is_empty() {
            l.font = PesukimLook::default().font;
        }
        self.place.pasuk = self.place.pasuk.min(PESUKIM - 1);
        self.place.added = self.place.added.min(MAX_ADDED);
        let last = self.word_count(self.place.pasuk).saturating_sub(1);
        self.place.word = self.place.word.min(last);
    }
}
