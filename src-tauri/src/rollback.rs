//! Going back to the version before (the owner's rule: an update can always be
//! undone, in case a broken one ships). It finds the newest public release
//! older than this one and installs it through the same signed updater, so a
//! version going back is checked exactly like a version going forward.

use std::sync::Mutex;

use serde::Deserialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES: &str =
    "https://api.github.com/repos/yehudakogan770/Livestreamingapp/releases?per_page=60";

/// The update feed of one release (each release carries its own).
fn feed_of(version: &str) -> String {
    format!(
        "https://github.com/yehudakogan770/Livestreamingapp/releases/download/v{version}/latest.json"
    )
}

/// A version as numbers ("v0.1.253" → [0, 1, 253]); `None` if it isn't one.
fn numbers(v: &str) -> Option<Vec<u64>> {
    let v = v.trim().trim_start_matches('v');
    let parts: Option<Vec<u64>> = v.split('.').map(|p| p.parse().ok()).collect();
    parts.filter(|p| !p.is_empty())
}

/// The newest release older than `current`, from the releases' tags.
#[must_use]
pub fn previous_of(current: &str, tags: &[String]) -> Option<String> {
    let now = numbers(current)?;
    tags.iter()
        .filter_map(|t| numbers(t).map(|n| (n, t.trim().trim_start_matches('v').to_owned())))
        .filter(|(n, _)| *n < now)
        .max_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, v)| v)
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// The version found to go back to, kept until it is installed.
#[derive(Default)]
pub struct Rollback(Mutex<Option<Update>>);

async fn release_tags() -> Result<Vec<String>, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent(concat!("Lumora/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("could not reach the internet ({e})"))?;
    let res = client
        .get(RELEASES)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| {
            format!("could not reach the list of versions ({e}) — is the internet working?")
        })?;
    if !res.status().is_success() {
        return Err(format!(
            "the list of versions didn't answer ({})",
            res.status().as_u16()
        ));
    }
    let list: Vec<Release> = res
        .json()
        .await
        .map_err(|e| format!("the list of versions couldn't be read ({e})"))?;
    Ok(list
        .into_iter()
        .filter(|r| !r.draft && !r.prerelease)
        .map(|r| r.tag_name)
        .collect())
}

/// Look for the version before this one; its number, or `None` if there is none.
#[tauri::command]
pub async fn update_previous_find(
    app: AppHandle,
    state: State<'_, Rollback>,
) -> Result<Option<String>, String> {
    let current = app.package_info().version.to_string();
    let Some(prev) = previous_of(&current, &release_tags().await?) else {
        return Ok(None);
    };
    let url = feed_of(&prev)
        .parse()
        .map_err(|e| format!("bad address ({e})"))?;
    let update = app
        .updater_builder()
        .endpoints(vec![url])
        .map_err(|e| e.to_string())?
        // Going back: any version but this one is accepted.
        .version_comparator(|current, release| release.version != current)
        .build()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| format!("version {prev} couldn't be checked ({e})"))?;
    let found = update.as_ref().map(|u| u.version.clone());
    *state
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = update;
    Ok(found)
}

/// Install the version found by `update_previous_find`, then open Lumora again.
#[tauri::command]
pub async fn update_previous_install(app: AppHandle) -> Result<(), String> {
    let update = app
        .state::<Rollback>()
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .take()
        .ok_or("Look for the version before first.")?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| format!("going back didn't work ({e})"))?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags(t: &[&str]) -> Vec<String> {
        t.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn the_version_before_is_the_newest_older_release() {
        let t = tags(&["v0.1.260", "v0.1.253", "v0.1.252", "v0.1.99", "nightly"]);
        assert_eq!(previous_of("0.1.260", &t).as_deref(), Some("0.1.253"));
        // Run numbers skip (failed builds publish nothing): the newest older one, not n-1.
        assert_eq!(previous_of("0.1.253", &t).as_deref(), Some("0.1.252"));
        assert_eq!(previous_of("0.1.100", &t).as_deref(), Some("0.1.99"));
        // Numbers, not text: 0.1.99 is older than 0.1.252.
        assert_eq!(previous_of("0.1.252", &t).as_deref(), Some("0.1.99"));
        assert_eq!(previous_of("0.1.99", &t), None);
        // A copy newer than every release (a test build) goes back to the newest.
        assert_eq!(previous_of("0.1.300", &t).as_deref(), Some("0.1.260"));
        assert_eq!(feed_of("0.1.253"), "https://github.com/yehudakogan770/Livestreamingapp/releases/download/v0.1.253/latest.json");
    }
}
