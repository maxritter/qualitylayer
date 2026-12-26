//! The files the update and the page talk through, in the QualityLayer home: `update.json`, which this
//! side writes and the page reads, and the request files the server writes for what the page asks.

use crate::update::rename_with_retry;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

/// What the page reads: the state of the update.
pub const STATE_FILE: &str = "update.json";
/// The page asks for the install, a check now, or to cancel the wait (Windows).
pub const INSTALL_REQUEST: &str = "update-request.json";
pub const CHECK_REQUEST: &str = "update-check.json";
pub const CANCEL_REQUEST: &str = "update-cancel.json";

/// A request older than this was left by a page that is gone: it is dropped, never acted on.
pub const REQUEST_FRESH_MS: u64 = 5 * 60 * 1000;

/// Where the update stands, as the page names it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Idle,
    Downloading,
    Ready,
    /// Windows only: waiting for agent commands to finish.
    Waiting,
    Installing,
    Failed,
}

impl Phase {
    pub fn as_str(self) -> &'static str {
        match self {
            Phase::Idle => "idle",
            Phase::Downloading => "downloading",
            Phase::Ready => "ready",
            Phase::Waiting => "waiting",
            Phase::Installing => "installing",
            Phase::Failed => "failed",
        }
    }

    fn parse(word: &str) -> Phase {
        match word {
            "downloading" => Phase::Downloading,
            "ready" => Phase::Ready,
            "waiting" => Phase::Waiting,
            "installing" => Phase::Installing,
            "failed" => Phase::Failed,
            _ => Phase::Idle,
        }
    }
}

/// The contents of `update.json`.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub current: String,
    pub available: Option<String>,
    /// The release's CHANGELOG section, as the updater's manifest carries it.
    pub notes: Option<String>,
    pub downloaded: bool,
    /// When the last check went through (ms), none before the first.
    pub checked_at: Option<u64>,
    pub phase: Phase,
    /// The running agent commands the install waits for.
    pub waiting_for: Option<usize>,
    /// Why it failed: `signature`, `network`, `download`, `install`.
    pub error: Option<String>,
    /// The version this App was just updated to: the page's toast reads it once.
    pub updated: Option<String>,
    /// A newer version that came out after this licence's updates ended: named, never downloaded.
    pub withheld: Option<Withheld>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Withheld {
    pub version: String,
    /// When the updates ended (ms).
    pub until: u64,
}

impl State {
    pub fn idle(current: &str) -> State {
        State {
            current: current.to_string(),
            available: None,
            notes: None,
            downloaded: false,
            checked_at: None,
            phase: Phase::Idle,
            waiting_for: None,
            error: None,
            updated: None,
            withheld: None,
        }
    }

    pub fn to_json(&self) -> Value {
        let mut json = json!({
            "current": self.current,
            "available": self.available,
            "notes": self.notes,
            "downloaded": self.downloaded,
            "checkedAt": self.checked_at,
            "state": self.phase.as_str(),
        });
        if let Some(count) = self.waiting_for {
            json["waitingFor"] = json!(count);
        }
        if let Some(code) = &self.error {
            json["error"] = json!(code);
        }
        if let Some(version) = &self.updated {
            json["updated"] = json!(version);
        }
        if let Some(held) = &self.withheld {
            json["withheld"] = json!({ "version": held.version, "until": held.until });
        }
        json
    }

    pub fn from_json(json: &Value) -> Option<State> {
        let text = |key: &str| json[key].as_str().map(str::to_string);
        Some(State {
            current: text("current")?,
            available: text("available"),
            notes: text("notes"),
            downloaded: json["downloaded"] == true,
            checked_at: json["checkedAt"].as_u64(),
            phase: Phase::parse(json["state"].as_str().unwrap_or("")),
            waiting_for: json["waitingFor"]
                .as_u64()
                .and_then(|count| usize::try_from(count).ok()),
            error: text("error"),
            updated: text("updated"),
            withheld: json["withheld"]["version"]
                .as_str()
                .zip(json["withheld"]["until"].as_u64())
                .map(|(version, until)| Withheld {
                    version: version.to_string(),
                    until,
                }),
        })
    }

    /// The state a start begins with. An update that was found but not installed is lost with the
    /// process (what was downloaded lives in memory), so its check is due again at once; one that
    /// was installed keeps its last successful check. One that was held back is looked at again too:
    /// another year may have been bought meanwhile. `updated` names the version a start just
    /// updated to.
    pub fn at_start(before: Option<&State>, version: &str, updated: Option<&str>) -> State {
        let mut state = State::idle(version);
        let pending = before.is_some_and(|b| b.available.as_deref().is_some_and(|a| a != version));
        let held = before.is_some_and(|b| b.withheld.is_some());
        if !pending && !held {
            state.checked_at = before.and_then(|b| b.checked_at);
        }
        state.updated = updated.map(str::to_string);
        state
    }
}

impl State {
    /// The state when the page asks for something and this App has no updater (a build run from its
    /// folder, with no command line beside it): the request is answered, as a failure with this code.
    pub fn updates_off(before: Option<&State>, version: &str) -> State {
        let mut state = before.cloned().unwrap_or_else(|| State::idle(version));
        state.phase = Phase::Failed;
        state.waiting_for = None;
        state.error = Some("unavailable".to_string());
        state
    }
}

pub fn read_state(home: &Path) -> Option<State> {
    let text = fs::read_to_string(home.join(STATE_FILE)).ok()?;
    State::from_json(&serde_json::from_str(&text).ok()?)
}

/// Write the state whole: to a file of its own first, so the server never reads half of it.
pub fn write_state(home: &Path, state: &State) -> std::io::Result<()> {
    let temp = home.join(format!("{STATE_FILE}.{}.tmp", std::process::id()));
    fs::write(&temp, format!("{}\n", state.to_json()))?;
    rename_with_retry(&temp, &home.join(STATE_FILE))
}

/// The version that is downloaded and verified, ready to install, if there is one.
pub fn ready_version(home: &Path) -> Option<String> {
    let state = read_state(home)?;
    (state.phase == Phase::Ready && state.downloaded)
        .then_some(state.available)
        .flatten()
}

/// What the page asked for since the last look.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Requests {
    pub install: bool,
    pub check: bool,
    pub cancel: bool,
}

/// Take one request file: it is removed whatever it says. A fresh one counts; its time is the
/// `at` it holds, else the file's own.
fn take(home: &Path, name: &str, now: u64) -> bool {
    let path = home.join(name);
    let Ok(meta) = fs::metadata(&path) else {
        return false;
    };
    let written = fs::read_to_string(&path)
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|json| json["at"].as_u64())
        .or_else(|| {
            meta.modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|since| since.as_millis() as u64)
        })
        .unwrap_or(0);
    let _ = fs::remove_file(&path);
    now.saturating_sub(written) <= REQUEST_FRESH_MS
}

pub fn take_requests(home: &Path, now: u64) -> Requests {
    Requests {
        install: take(home, INSTALL_REQUEST, now),
        check: take(home, CHECK_REQUEST, now),
        cancel: take(home, CANCEL_REQUEST, now),
    }
}
