//! Native notifications: whether the system lets the App show them, asking for that, and showing
//! one. On macOS this is UNUserNotificationCenter, the one place that holds both the person's
//! choice and the delivery (the notification plugin's older macOS path has no permission at all).
//! Windows and Linux have no permission to ask for: the plugin shows the notification there, and the
//! state is always authorized, so the tray never offers an item.

/// What the system says about this App's notifications.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
// Only macOS has a state to read; elsewhere the answer is always `Authorized`.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Authorization {
    /// Never asked: the system has not been asked, and will ask when we do.
    NotDetermined,
    Denied,
    Authorized,
}

/// The tray line about notifications, when there is one.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrayItem {
    /// Ask the system now.
    TurnOn,
    /// The system will not ask again: its own settings are the only switch.
    Settings,
}

impl TrayItem {
    pub fn label(self) -> &'static str {
        match self {
            TrayItem::TurnOn => "Turn on notifications",
            TrayItem::Settings => "Notification settings…",
        }
    }
}

/// The tray's notification item for a state: none once notifications are allowed.
pub fn tray_item(state: Authorization) -> Option<TrayItem> {
    match state {
        Authorization::NotDetermined => Some(TrayItem::TurnOn),
        Authorization::Denied => Some(TrayItem::Settings),
        Authorization::Authorized => None,
    }
}

/// The system's answer to something the App asked, which a person may take a long time to give.
#[cfg(target_os = "macos")]
const SYSTEM_SECONDS: u64 = 5;

/// Whether this process runs from inside an `.app` bundle: UNUserNotificationCenter needs one, and
/// stops the process (an uncaught exception) without it.
#[cfg(any(target_os = "macos", test))]
fn in_bundle(exe: &std::path::Path) -> bool {
    let parts: Vec<_> = exe.components().collect();
    parts.windows(2).any(|pair| {
        pair[1].as_os_str() == "MacOS"
            && pair[0].as_os_str() == "Contents"
            && parts
                .iter()
                .any(|part| part.as_os_str().to_string_lossy().ends_with(".app"))
    })
}

#[cfg(target_os = "macos")]
mod system {
    use super::{in_bundle, Authorization, SYSTEM_SECONDS};
    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_foundation::{NSError, NSString};
    use objc2_user_notifications::{
        UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent,
        UNNotificationRequest, UNNotificationSettings, UNNotificationSound,
        UNUserNotificationCenter,
    };
    use std::ptr::NonNull;
    use std::sync::mpsc;
    use std::time::Duration;

    pub fn usable() -> bool {
        std::env::current_exe().is_ok_and(|exe| in_bundle(&exe))
    }

    fn words(error: *mut NSError) -> String {
        // SAFETY: the system hands the block either null or a live NSError for the call's duration.
        match unsafe { error.as_ref() } {
            Some(error) => error.localizedDescription().to_string(),
            None => "no reason given".to_string(),
        }
    }

    pub fn authorization() -> Authorization {
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
            // SAFETY: the pointer is a live settings object for the block's duration.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let _ = tx.send(status);
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .getNotificationSettingsWithCompletionHandler(&block);
        match rx.recv_timeout(Duration::from_secs(SYSTEM_SECONDS)) {
            Ok(UNAuthorizationStatus::NotDetermined) => Authorization::NotDetermined,
            Ok(UNAuthorizationStatus::Denied) => Authorization::Denied,
            // Authorized, provisional, ephemeral, or no answer in time: nothing to ask the person.
            _ => Authorization::Authorized,
        }
    }

    /// Ask the system. It shows its own prompt once, and answers at once ever after. Returns what
    /// the system says afterwards; an error is the system's own words.
    pub fn request() -> Result<Authorization, String> {
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |_granted: Bool, error: *mut NSError| {
            let _ = tx.send(if error.is_null() {
                Ok(())
            } else {
                Err(words(error))
            });
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
                &block,
            );
        // The prompt waits for a person: no limit on this answer.
        match rx.recv() {
            Ok(Ok(())) => Ok(authorization()),
            Ok(Err(reason)) => Err(reason),
            Err(_) => Err("the system did not answer".to_string()),
        }
    }

    fn stable_request_id(key: &str) -> String {
        let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325u64, |acc, b| {
            (acc ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
        });
        format!("ql-{hash:016x}")
    }

    pub fn show(key: &str, title: &str, body: &str, sound: bool) -> Result<(), String> {
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(title));
        content.setBody(&NSString::from_str(body));
        if sound {
            content.setSound(Some(&UNNotificationSound::defaultSound()));
        }
        let id = stable_request_id(key);
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&id),
            &content,
            None,
        );
        let (tx, rx) = mpsc::channel();
        let block = RcBlock::new(move |error: *mut NSError| {
            let _ = tx.send(if error.is_null() {
                Ok(())
            } else {
                Err(words(error))
            });
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, Some(&block));
        rx.recv_timeout(Duration::from_secs(SYSTEM_SECONDS))
            .unwrap_or_else(|_| Err("the system did not answer".to_string()))
    }
}

/// What the system says now. Where there is nothing to ask, or no bundle to ask for, notifications
/// are as allowed as the platform makes them.
pub fn authorization() -> Authorization {
    #[cfg(target_os = "macos")]
    if system::usable() {
        return system::authorization();
    }
    Authorization::Authorized
}

/// Ask the system for permission (macOS: its own prompt, once). The state afterwards.
pub fn request() -> Authorization {
    #[cfg(target_os = "macos")]
    if system::usable() {
        return match system::request() {
            Ok(state) => state,
            Err(reason) => {
                qualitylayer_launcher::say_err!(
                    "QualityLayer: the system would not take the notification request: {reason}"
                );
                system::authorization()
            }
        };
    }
    Authorization::Authorized
}

/// Open the system's own notification settings, where a refusal can be undone.
pub fn open_settings() {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open")
        .arg("x-apple.systempreferences:com.apple.Notifications-Settings.extension")
        .spawn();
}

/// The identifier the installer registered for the App (`dev.qualitylayer.app`), kept before
/// `main` replaces the running App's own with one for its QualityLayer home: Windows knows the
/// App's notifications, and their place in the notification list, by this one.
static BUNDLE_ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();

/// Keep the installer's identifier; the first one kept stands.
pub fn remember_bundle_id(identifier: &str) {
    let _ = BUNDLE_ID.set(identifier.to_string());
}

/// What Windows is told the notifications come from.
#[cfg(not(target_os = "macos"))]
fn app_user_model_id(app: &tauri::AppHandle) -> String {
    BUNDLE_ID
        .get()
        .cloned()
        .unwrap_or_else(|| app.config().identifier.clone())
}

/// Settings › Notifications' sound switch, as the page or the poll last read it; on, as the config
/// starts. It only decides whether a notification plays a sound, never whether it is shown.
static SOUND: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

/// Take the person's sound switch.
pub fn set_sound(on: bool) {
    SOUND.store(on, std::sync::atomic::Ordering::Relaxed);
}

fn sound() -> bool {
    SOUND.load(std::sync::atomic::Ordering::Relaxed)
}

/// Whether a response is a click on the notification itself, which is what takes the person to the
/// place it names: not one of its buttons, and not its being closed.
#[cfg(any(not(target_os = "macos"), test))]
fn is_click(response: &notify_rust::NotificationResponse) -> bool {
    use notify_rust::NotificationResponse;
    match response {
        NotificationResponse::Default => true,
        // Freedesktop servers report the body click as the action named "default".
        NotificationResponse::Action(key) => key == "default",
        _ => false,
    }
}

fn say_not_shown(reason: impl std::fmt::Display) {
    qualitylayer_launcher::say_err!("QualityLayer: cannot show a notification: {reason}");
}

/// Show one notification. On macOS through the same system that holds the permission, so a refusal
/// is respected; there a click arrives as the App being opened again, and `main.rs` takes the person
/// to the place the notification named. On Windows and Linux the notification is shown here and its
/// click calls `on_click`; a build with no bundle on macOS shows it through the plugin. It plays the
/// system's sound when Settings › Notifications says so.
#[cfg_attr(target_os = "macos", allow(unused_variables))]
pub fn deliver(
    app: &tauri::AppHandle,
    key: &str,
    title: &str,
    body: &str,
    on_click: impl FnOnce() + Send + 'static,
) {
    let sound = sound();
    #[cfg(target_os = "macos")]
    if system::usable() {
        if let Err(reason) = system::show(key, title, body, sound) {
            say_not_shown(reason);
        }
    } else {
        show_through_plugin(app, title, body, sound);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let (title, body) = (title.to_string(), body.to_string());
        let identifier = app_user_model_id(app);
        // Waiting for the click blocks until the notification is closed: a thread of its own.
        std::thread::spawn(move || {
            show_and_wait(&toast(&title, &body, &identifier, sound), on_click);
        });
    }
}

/// A build with no bundle on macOS has no permission of its own to ask the system with.
#[cfg(target_os = "macos")]
fn show_through_plugin(app: &tauri::AppHandle, title: &str, body: &str, sound: bool) {
    use tauri_plugin_notification::NotificationExt;
    let mut builder = app.notification().builder().title(title).body(body);
    if sound {
        builder = builder.sound("NSUserNotificationDefaultSoundName");
    }
    if let Err(error) = builder.show() {
        say_not_shown(error);
    }
}

/// The notification as Windows or a Freedesktop server takes it.
#[cfg(not(target_os = "macos"))]
#[cfg_attr(not(windows), allow(unused_variables))]
fn toast(title: &str, body: &str, identifier: &str, sound: bool) -> notify_rust::Notification {
    let mut notification = notify_rust::Notification::new();
    notification
        .appname("QualityLayer")
        .summary(title)
        .body(body)
        .auto_icon();
    // Freedesktop servers deliver a click on the body as this action.
    #[cfg(all(unix, not(target_os = "macos")))]
    notification.action("default", "Open");
    // Windows plays a toast's sound only when it names one; a Freedesktop server may play
    // its own unless told not to.
    #[cfg(windows)]
    if sound {
        notification.sound_name("Default");
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    if sound {
        notification.sound_name("message-new-instant");
    } else {
        notification.hint(notify_rust::Hint::SuppressSound(true));
    }
    // An installed App is known to Windows by its identifier; a build run from its folder
    // is not, and a toast with a name Windows does not know is not shown.
    #[cfg(windows)]
    if !running_from_build_folder() {
        notification.app_id(identifier);
    }
    notification
}

/// Show it, then wait until it is closed or clicked.
#[cfg(not(target_os = "macos"))]
fn show_and_wait(
    notification: &notify_rust::Notification,
    on_click: impl FnOnce() + Send + 'static,
) {
    match notification.show() {
        Ok(handle) => {
            let _ =
                handle.wait_for_response(move |response: &notify_rust::NotificationResponse| {
                    if is_click(response) {
                        on_click();
                    }
                });
        }
        Err(error) => say_not_shown(error),
    }
}

/// Whether the program runs from a cargo build folder rather than an install.
#[cfg(windows)]
fn running_from_build_folder() -> bool {
    std::env::current_exe().ok().is_some_and(|exe| {
        exe.parent().is_some_and(|dir| {
            dir.ends_with(std::path::Path::new("target").join("debug"))
                || dir.ends_with(std::path::Path::new("target").join("release"))
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tray_asks_while_undecided_points_to_settings_when_denied_and_is_silent_when_allowed() {
        assert_eq!(
            tray_item(Authorization::NotDetermined),
            Some(TrayItem::TurnOn)
        );
        assert_eq!(tray_item(Authorization::Denied), Some(TrayItem::Settings));
        assert_eq!(tray_item(Authorization::Authorized), None);
    }

    #[test]
    fn only_a_program_inside_an_app_bundle_may_ask_the_system() {
        use std::path::Path;
        assert!(in_bundle(Path::new(
            "/Applications/QualityLayer.app/Contents/MacOS/QualityLayer"
        )));
        assert!(!in_bundle(Path::new("/repo/target/debug/QualityLayer")));
        // A folder that only looks like one.
        assert!(!in_bundle(Path::new("/x/Contents/MacOS/QualityLayer")));
    }

    #[test]
    fn a_click_on_the_notification_takes_the_person_there_and_a_button_or_a_close_does_not() {
        use notify_rust::{CloseReason, NotificationResponse};
        // Windows reports the body click as Default, Freedesktop servers as the action "default".
        assert!(is_click(&NotificationResponse::Default));
        assert!(is_click(&NotificationResponse::Action("default".into())));
        assert!(!is_click(&NotificationResponse::Action("snooze".into())));
        assert!(!is_click(&NotificationResponse::Closed(
            CloseReason::Dismissed
        )));
        assert!(!is_click(&NotificationResponse::Closed(
            CloseReason::Expired
        )));
    }

    #[test]
    fn the_installers_identifier_is_kept_and_the_first_one_kept_stands() {
        remember_bundle_id("dev.qualitylayer.app");
        remember_bundle_id("dev.qualitylayer.app.h0123456789abcdef");
        assert_eq!(
            BUNDLE_ID.get().map(String::as_str),
            Some("dev.qualitylayer.app")
        );
    }

    #[test]
    fn the_items_are_worded_for_the_person() {
        assert_eq!(TrayItem::TurnOn.label(), "Turn on notifications");
        assert_eq!(TrayItem::Settings.label(), "Notification settings…");
    }
}
