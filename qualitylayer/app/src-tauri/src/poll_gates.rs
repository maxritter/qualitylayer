//! Gate, stop, and shipped notice extraction for the tray poller.

use super::{items_waiting, name, route, text, Notice, Switch, Waiting};
use serde_json::Value;
use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

const NOTICE_HOLD_MS: u64 = 2_000;

fn scalar_str(value: &Value) -> String {
    match value {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn wait_confirmed_ms(opened: Option<u64>) -> bool {
    let Some(at) = opened.filter(|&v| v > 0) else {
        return true;
    };
    let now = now_epoch_ms();
    now == 0 || now < at || now.saturating_sub(at) >= NOTICE_HOLD_MS
}

#[derive(Clone, Copy, PartialEq)]
enum Waits {
    Plan,
    Review,
}

pub struct Gate {
    pub key: String,
    pub notice: Notice,
    pub line: Waiting,
    pub locked: bool,
}

pub struct Stop {
    pub key: String,
    pub notice: Notice,
    pub line: Waiting,
}

fn is_stop_gate(gate: &Value) -> bool {
    matches!(text(gate, "kind"), "stop" | "fix-rounds")
}

fn is_amend_hold(gate: &Value) -> bool {
    text(gate, "kind") == "amend"
}

fn pending_gate(task: &Value) -> Option<&Value> {
    let gate = &task["gate"];
    (!gate.is_null() && text(gate, "decision") == "pending" && gate["settled"] != true)
        .then_some(gate)
}

fn describe_gate(
    task: &Value,
    gate: &Value,
    id: &str,
    target: &str,
) -> (String, String, String, String) {
    let waits = if target == "01-plan.md" {
        Waits::Plan
    } else {
        Waits::Review
    };
    let items = task["openItems"].as_u64();
    match waits {
        Waits::Plan => (
            format!("{}: Plan ready", name(task)),
            items_waiting(items, "before the build starts")
                .unwrap_or_else(|| "Read the Plan and approve it.".to_string()),
            route(&format!("task/{id}/{target}")),
            format!("{}: the Plan waits for you", name(task)),
        ),
        Waits::Review => (
            format!("{} needs your review", name(task)),
            if text(gate, "target") == "final" {
                items_waiting(items, "before it ships")
                    .unwrap_or_else(|| "The change is ready for your review.".to_string())
            } else {
                items_waiting(items, "before it ships")
                    .unwrap_or_else(|| "It waits for your review.".to_string())
            },
            route(&format!("task/{id}")),
            format!("{}: the review waits for you", name(task)),
        ),
    }
}

/// The Plans and reviews that wait on any task, oldest first as the server lists them.
pub fn open_gates(tasks: &Value) -> Vec<Gate> {
    let mut found = Vec::new();
    for task in tasks["tasks"].as_array().into_iter().flatten() {
        let Some(gate) = pending_gate(task) else {
            continue;
        };
        if is_stop_gate(gate) || is_amend_hold(gate) || task["archived"] == true {
            continue;
        }
        if !wait_confirmed_ms(gate["opened"].as_u64()) {
            continue;
        }
        let id = text(task, "id");
        let target = text(gate, "target");
        let which = gate["id"].as_str().unwrap_or(target);
        let (title, body, place, line) = describe_gate(task, gate, id, target);
        let key = format!("{id}|{which}|{}", scalar_str(&gate["opened"]));
        found.push(Gate {
            locked: gate["locked"].as_str().is_some_and(|why| !why.is_empty()),
            key: key.clone(),
            notice: Notice {
                key,
                title,
                body,
                route: place.clone(),
                switch: Switch::NeedsYou,
            },
            line: Waiting {
                text: line,
                route: place,
            },
        });
    }
    found
}

/// The tasks that stopped and wait for a decision.
pub fn stops(tasks: &Value) -> Vec<Stop> {
    let mut found = Vec::new();
    for task in tasks["tasks"].as_array().into_iter().flatten() {
        if task["archived"] == true {
            continue;
        }
        let id = text(task, "id");
        let gate = pending_gate(task).filter(|gate| is_stop_gate(gate));
        let (key, body) = match (task["action"].as_str(), gate) {
            (_, Some(gate)) => (
                format!(
                    "{id}|hold|{}",
                    gate["id"]
                        .as_str()
                        .map_or_else(|| scalar_str(&gate["opened"]), str::to_string)
                ),
                "The checks wait for your decision.",
            ),
            (Some("build"), _) => (
                format!("{id}|build|{}", task["checkpoint"]),
                "A checkpoint failed twice. Choose how to go on.",
            ),
            (Some("capped"), _) => (
                format!("{id}|capped"),
                "Checking ran twice without settling. Choose how to go on.",
            ),
            _ => continue,
        };
        let place = route(&format!("task/{id}"));
        found.push(Stop {
            key: key.clone(),
            notice: Notice {
                key,
                title: format!("{} stopped", name(task)),
                body: body.to_string(),
                route: place.clone(),
                switch: Switch::NeedsYou,
            },
            line: Waiting {
                text: format!("{}: stopped, waits for you", name(task)),
                route: place,
            },
        });
    }
    found
}

/// Every task that shipped, as a key, and the ones to tell about (an archived task is put away).
pub fn shipped(tasks: &Value) -> (HashSet<String>, Vec<(String, Notice)>) {
    let mut all = HashSet::new();
    let mut events = Vec::new();
    for task in tasks["tasks"].as_array().into_iter().flatten() {
        if text(task, "stage") != "shipped" {
            continue;
        }
        let id = text(task, "id").to_string();
        all.insert(id.clone());
        if task["archived"] == true {
            continue;
        }
        let body = match task["pullRequest"]["number"].as_u64() {
            Some(number) => format!("Pull request #{number}."),
            None => "The change is done.".to_string(),
        };
        events.push((
            id.clone(),
            Notice {
                key: format!("{id}|shipped"),
                title: format!("{} shipped", name(task)),
                body,
                route: route(&format!("task/{id}")),
                switch: Switch::Finished,
            },
        ));
    }
    (all, events)
}
