//! Cameras and microphones for Lumora's own windows. Lumora answers the
//! WebView's "use your camera and microphone?" question itself, so it is
//! never asked, and at every start it takes back a "Block" chosen by mistake
//! before (the WebView keeps that answer and would otherwise never ask again).
//! Web page inputs (other people's sites) are still asked as usual.

use tauri::webview::{PermissionKind, PermissionResponse};

/// Windows of web page inputs (see `browser::label`): not Lumora's own pages.
fn is_web_page(label: &str) -> bool {
    label.starts_with("page-")
}

/// The answer to a window's request for a device.
pub fn answer(label: &str, kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Camera | PermissionKind::Microphone if !is_web_page(label) => {
            PermissionResponse::Allow
        }
        _ => PermissionResponse::Default,
    }
}

/// Takes back a "Block" saved for the camera or microphone on Lumora's own
/// pages (every window shares one WebView profile, so the control window's
/// is enough). Quietly does nothing on a WebView too old to do it.
#[cfg(windows)]
pub fn clear_blocks(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|wv| win::clear(&wv.controller()));
}

#[cfg(not(windows))]
pub fn clear_blocks(_window: &tauri::WebviewWindow) {}

/// Lumora's own pages, as the WebView names them (both schemes, to be sure).
#[cfg(windows)]
const ORIGINS: [&str; 2] = ["http://tauri.localhost", "https://tauri.localhost"];

#[cfg(windows)]
#[allow(unsafe_code, reason = "WebView2 is a COM API: its calls are unsafe")]
mod win {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Controller, ICoreWebView2Profile4, ICoreWebView2_13,
        COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::SetPermissionStateCompletedHandler;
    use windows_core::{Interface, HSTRING, PCWSTR};

    pub fn clear(controller: &ICoreWebView2Controller) {
        // SAFETY: COM calls on live WebView2 objects the window owns; the
        // origin strings outlive the calls that read them.
        unsafe {
            let Ok(core) = controller.CoreWebView2() else {
                return;
            };
            let Ok(profile) = core
                .cast::<ICoreWebView2_13>()
                .and_then(|c| c.Profile())
                .and_then(|p| p.cast::<ICoreWebView2Profile4>())
            else {
                return;
            };
            for origin in super::ORIGINS {
                let origin = HSTRING::from(origin);
                for kind in [
                    COREWEBVIEW2_PERMISSION_KIND_CAMERA,
                    COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
                ] {
                    let done = SetPermissionStateCompletedHandler::create(Box::new(|_| Ok(())));
                    let _ = profile.SetPermissionState(
                        kind,
                        PCWSTR(origin.as_ptr()),
                        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
                        &done,
                    );
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lumora_windows_get_the_camera_and_microphone_without_asking() {
        for label in ["control", "output-live", "seat"] {
            assert_eq!(
                answer(label, PermissionKind::Camera),
                PermissionResponse::Allow
            );
            assert_eq!(
                answer(label, PermissionKind::Microphone),
                PermissionResponse::Allow
            );
            // Nothing else is given away.
            assert_eq!(
                answer(label, PermissionKind::Geolocation),
                PermissionResponse::Default
            );
        }
        // Other people's web pages are still asked as usual.
        assert_eq!(
            answer("page-abc", PermissionKind::Camera),
            PermissionResponse::Default
        );
    }
}
