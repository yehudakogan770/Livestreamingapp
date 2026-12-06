//! Event files: New / Open / Save as, the recent list, and which event is
//! open. The engine's show is the working copy; `store` keeps it (and the
//! event file, once there is one) safely on disk.

use std::fs;
use std::path::{Path, PathBuf};

use lumora_engine::persist::{load_json, save_json};
use lumora_engine::Show;
use serde::{Deserialize, Serialize};

use crate::store::write_file_atomic;

const FILE: &str = "events.json";
const MAX_RECENT: usize = 8;
/// Extension of event files.
pub const EXTENSION: &str = "lumora";

/// The open event's file and the recent list, remembered between starts.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EventFiles {
    /// File of the open event (`None`: not saved to a file yet).
    pub current: Option<String>,
    /// Most recent first.
    pub recent: Vec<String>,
}

impl EventFiles {
    pub fn load(dir: &Path) -> EventFiles {
        fs::read_to_string(dir.join(FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, dir: &Path) {
        if let Ok(text) = serde_json::to_string_pretty(self) {
            let _ = write_file_atomic(&dir.join(FILE), &text);
        }
    }

    /// Make `path` the open event and the top of the recent list.
    pub fn opened(&mut self, path: &str) {
        self.current = Some(path.to_owned());
        self.recent.retain(|p| p != path);
        self.recent.insert(0, path.to_owned());
        self.recent.truncate(MAX_RECENT);
    }
}

/// Add `.lumora` when the name has no extension.
pub fn with_extension(path: &str) -> PathBuf {
    let p = PathBuf::from(path);
    if p.extension().is_none() {
        p.with_extension(EXTENSION)
    } else {
        p
    }
}

/// A fresh show that keeps this computer's own settings (displays, speakers).
pub fn fresh(current: &Show) -> Show {
    Show {
        settings: current.settings.clone(),
        ..Show::default()
    }
}

/// Read an event file. This computer's own settings are kept.
pub fn read(path: &Path, current: &Show) -> Result<Show, String> {
    let text = fs::read_to_string(path).map_err(|e| format!("could not read the file: {e}"))?;
    let mut show = load_json(&text).map_err(|e| e.to_string())?;
    show.settings = current.settings.clone();
    Ok(show)
}

/// Write the show to an event file now.
pub fn write(path: &Path, show: &Show) -> Result<(), String> {
    write_file_atomic(path, &save_json(show)).map_err(|e| format!("could not save the file: {e}"))
}

/// What "Collect event into a folder" did.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Collected {
    /// The event file in the folder (it uses the copies).
    pub event: String,
    /// Files copied into the folder's `media` folder.
    pub copied: usize,
    /// Files the event uses that were not found (left as they were).
    pub missing: Vec<String>,
}

/// Does this text look like a file on this computer (not a web link)?
fn looks_like_file(s: &str) -> bool {
    let p = Path::new(s);
    p.is_absolute() && !s.contains("://") && s.len() < 1024
}

/// A name in `media` no other file has taken: "logo.png", then "logo (2).png"…
fn free_name(taken: &mut std::collections::HashSet<String>, from: &Path) -> String {
    let stem = from
        .file_stem()
        .map_or_else(|| "file".into(), |s| s.to_string_lossy().into_owned());
    let ext = from
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let mut name = format!("{stem}{ext}");
    let mut n = 2;
    while !taken.insert(name.to_lowercase()) {
        name = format!("{stem} ({n}){ext}");
        n += 1;
    }
    name
}

/// Copy every file the event uses (videos, pictures, sounds, fonts, logos…)
/// into `<folder>/media`, and save `<folder>/<name>.lumora` using the copies,
/// so the whole event moves to another computer as one folder. This
/// computer's own settings (displays, speakers, recording folder) stay out.
///
/// # Errors
/// The folder could not be made, a file could not be copied, or the event
/// could not be saved.
pub fn collect(show: &Show, folder: &Path, name: &str) -> Result<Collected, String> {
    let media = folder.join("media");
    fs::create_dir_all(&media).map_err(|e| format!("could not make the folder: {e}"))?;
    let mut value: serde_json::Value =
        serde_json::from_str(&save_json(show)).map_err(|e| e.to_string())?;
    let mut copies: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut taken = std::collections::HashSet::new();
    let mut missing = Vec::new();
    let mut failed = None;
    let mut visit = |s: &mut String| {
        if !looks_like_file(s) {
            return;
        }
        if let Some(copy) = copies.get(s.as_str()) {
            s.clone_from(copy);
            return;
        }
        let from = PathBuf::from(&*s);
        if !from.is_file() {
            // A folder (a slideshow's) or a file that is gone: left as it is.
            if !from.exists() && !missing.contains(s) {
                missing.push(s.clone());
            }
            return;
        }
        let to = media.join(free_name(&mut taken, &from));
        if let Err(e) = fs::copy(&from, &to) {
            failed.get_or_insert_with(|| format!("could not copy {}: {e}", from.display()));
            return;
        }
        let copy = to.to_string_lossy().into_owned();
        copies.insert(s.clone(), copy.clone());
        *s = copy;
    };
    if let Some(top) = value.as_object_mut() {
        for (key, v) in top.iter_mut() {
            if key != "settings" {
                each_string(v, &mut visit);
            }
        }
    }
    if let Some(e) = failed {
        return Err(e);
    }
    let mut copied = load_json(&value.to_string()).map_err(|e| e.to_string())?;
    copied.settings = show.settings.clone();
    let file_name = name.trim();
    let file_name = if file_name.is_empty() {
        "Event"
    } else {
        file_name
    };
    let clean: String = file_name
        .chars()
        .map(|c| {
            if r#"<>:"/\|?*"#.contains(c) || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let event = folder.join(format!("{clean}.{EXTENSION}"));
    write(&event, &copied)?;
    Ok(Collected {
        event: event.to_string_lossy().into_owned(),
        copied: copies.len(),
        missing,
    })
}

/// Every text anywhere in a JSON value.
fn each_string(v: &mut serde_json::Value, f: &mut impl FnMut(&mut String)) {
    match v {
        serde_json::Value::String(s) => f(s),
        serde_json::Value::Array(a) => a.iter_mut().for_each(|x| each_string(x, f)),
        serde_json::Value::Object(o) => o.values_mut().for_each(|x| each_string(x, f)),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumora_engine::{Action, Engine, EventPatch};

    #[test]
    fn recent_list_keeps_newest_first_without_repeats() {
        let mut f = EventFiles::default();
        for p in ["a", "b", "a", "c"] {
            f.opened(p);
        }
        assert_eq!(f.recent, ["c", "a", "b"]);
        assert_eq!(f.current.as_deref(), Some("c"));
        for i in 0..20 {
            f.opened(&i.to_string());
        }
        assert_eq!(f.recent.len(), MAX_RECENT);
    }

    #[test]
    fn saving_then_opening_an_event_keeps_this_computers_settings() {
        let dir = std::env::temp_dir().join(format!("lumora-events-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let path = with_extension(dir.join("rally").to_str().unwrap());
        assert_eq!(path.extension().unwrap(), EXTENSION);

        let mut e = Engine::new();
        e.apply(
            Action::UpdateEvent {
                patch: EventPatch {
                    name: Some("Rally".into()),
                    ..EventPatch::default()
                },
            },
            0,
        )
        .unwrap();
        write(&path, e.show()).unwrap();

        let mut here = Show::default();
        here.settings.displays.live = Some("Projector".into());
        let opened = read(&path, &here).unwrap();
        assert_eq!(opened.event.name, "Rally");
        assert_eq!(opened.settings.displays.live.as_deref(), Some("Projector"));
        assert_eq!(fresh(&opened).event.name, "");
        assert_eq!(fresh(&opened).settings, opened.settings);
        let _ = fs::remove_dir_all(&dir);
    }
    #[test]
    fn collecting_copies_each_file_once_and_the_event_uses_the_copies() {
        let dir = std::env::temp_dir().join(format!("lumora-collect-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let src = dir.join("from");
        fs::create_dir_all(src.join("a")).unwrap();
        fs::create_dir_all(src.join("b")).unwrap();
        let logo = src.join("a").join("logo.png");
        let other = src.join("b").join("logo.png");
        fs::write(&logo, b"one").unwrap();
        fs::write(&other, b"two").unwrap();
        let gone = src.join("gone.mp4");

        let mut e = Engine::new();
        for (name, path) in [
            ("Logo", &logo),
            ("Logo again", &logo),
            ("Other logo", &other),
        ] {
            let source = serde_json::from_value(serde_json::json!({
                "name": name, "kind": { "type": "image", "path": path.to_string_lossy() }
            }))
            .unwrap();
            e.apply(Action::AddSource { source }, 0).unwrap();
        }
        let source = serde_json::from_value(serde_json::json!({
            "name": "Clip",
            "kind": { "type": "video", "path": gone.to_string_lossy(), "durationS": 0.0,
                      "playback": { "playing": false, "posS": 0.0, "at": 0 } }
        }))
        .unwrap();
        e.apply(Action::AddSource { source }, 0).unwrap();
        let mut show = e.show().clone();
        show.settings.displays.live = Some("Projector".into());

        let out = dir.join("Gala");
        let done = collect(&show, &out, "Gala: night").unwrap();
        assert_eq!(done.copied, 2);
        assert_eq!(done.missing, [gone.to_string_lossy().into_owned()]);
        assert!(done.event.ends_with("Gala- night.lumora"));
        assert_eq!(
            fs::read(out.join("media").join("logo.png")).unwrap(),
            b"one"
        );
        assert_eq!(
            fs::read(out.join("media").join("logo (2).png")).unwrap(),
            b"two"
        );

        let opened = read(Path::new(&done.event), &Show::default()).unwrap();
        let paths: Vec<String> = opened
            .sources
            .iter()
            .filter_map(|s| match &s.kind {
                lumora_engine::SourceKind::Image { path } => Some(path.clone()),
                _ => None,
            })
            .collect();
        let media = out.join("media");
        assert_eq!(paths.len(), 3);
        assert!(paths.iter().all(|p| Path::new(p).starts_with(&media)));
        assert_eq!(paths[0], paths[1]);
        // This computer's own settings are never put in the folder.
        assert_eq!(opened.settings, Show::default().settings);
        let _ = fs::remove_dir_all(&dir);
    }
}
