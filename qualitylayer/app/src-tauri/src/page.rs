//! What the page says through its title. The page may not call native commands; a title change is
//! the one thing it can say (as the self-test says its report). Its plain title is the window's
//! title, and the "(2)" it starts with is the dock badge: the questions open across tasks. A title
//! that starts with `ql-notify:` carries the notifications of one look at the live status (a
//! question, a need, a permission prompt, a stopped agent), shown natively. They never bring the
//! window forward: only the first question after /ql does, and the CLI asks for that itself.

use serde_json::Value;

/// A notification to show, and the place a click on it leads to.
#[derive(Clone, Debug, PartialEq)]
pub struct Notice {
    pub key: String,
    /// Record the moment and show nothing (the page showed it itself).
    pub silent: bool,
    /// The person's sound setting as the page knows it; it never decides whether a notice shows.
    pub sound: Option<bool>,
    pub title: String,
    pub body: String,
    pub route: String,
}

/// One thing the page said.
#[derive(Clone, Debug, PartialEq)]
pub enum Said {
    /// The page's own title, and the count to badge the dock with (none when it names none).
    Title { title: String, badge: Option<i64> },
    /// The notifications of one look, in order.
    Notify(Vec<Notice>),
}

const NOTIFY: &str = "ql-notify:";

/// One notice of the list; one that cannot be read, or leads outside the page, is left out.
fn notice(value: &Value) -> Option<Notice> {
    let text = |key: &str| value[key].as_str().map(str::to_string);
    let route = text("route").unwrap_or_default();
    // A click leads only to a place of the page itself.
    if !route.is_empty() && !route.starts_with("#/") {
        return None;
    }
    Some(Notice {
        key: text("key").unwrap_or_default(),
        silent: value["silent"] == true,
        sound: value["sound"].as_bool(),
        title: text("title")?,
        body: text("body").unwrap_or_default(),
        route,
    })
}

/// Read a title the page set. A message that cannot be read says nothing, and is no title either.
pub fn read(title: &str) -> Option<Said> {
    if let Some(json) = title.strip_prefix(NOTIFY) {
        let value: Value = serde_json::from_str(json).ok()?;
        let notices: Vec<Notice> = match &value {
            Value::Array(list) => list.iter().filter_map(notice).collect(),
            one => notice(one).into_iter().collect(),
        };
        return (!notices.is_empty()).then_some(Said::Notify(notices));
    }
    if title.starts_with("ql-") {
        return None;
    }
    Some(Said::Title {
        title: title.to_string(),
        badge: badge_of(title),
    })
}

/// The count a title starts with: "(2) Question 7 · …" badges 2.
fn badge_of(title: &str) -> Option<i64> {
    let rest = title.strip_prefix('(')?;
    let (count, _) = rest.split_once(')')?;
    count.parse::<i64>().ok().filter(|n| *n > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_toast_passes_its_moment_to_the_shared_native_record_without_delivery() {
        let Some(Said::Notify(notices)) = read(
            r##"ql-notify:[{"key":"p~a|question|2","title":"Question 2 for you","body":"Choose output","route":"#/task/p~a","silent":true}]"##,
        ) else {
            panic!("the moment must reach the shell");
        };
        assert_eq!(notices[0].key, "p~a|question|2");
        assert!(notices[0].silent);
    }

    #[test]
    fn the_sound_setting_is_its_own_field_and_never_hides_the_notice() {
        let Some(Said::Notify(notices)) = read(
            r##"ql-notify:[{"key":"p~a|question|2","title":"Question 2 for you","route":"#/task/p~a","silent":false,"sound":false}]"##,
        ) else {
            panic!("the notice must reach the shell");
        };
        assert!(!notices[0].silent);
        assert_eq!(notices[0].sound, Some(false));
    }

    #[test]
    fn the_plain_title_is_the_window_s_and_its_count_the_badge() {
        assert_eq!(
            read("(2) Question 7 · Builder converged"),
            Some(Said::Title {
                title: "(2) Question 7 · Builder converged".into(),
                badge: Some(2)
            })
        );
        assert_eq!(
            read("QualityLayer"),
            Some(Said::Title {
                title: "QualityLayer".into(),
                badge: None
            })
        );
    }

    #[test]
    fn the_notices_of_one_look_are_read_with_their_place() {
        let said = read(
            r##"ql-notify:[{"title":"Question 7 for you","body":"Keep sessions?\nBuilder","route":"#/task/a~b"},{"title":"The build needs you","body":"A key","route":"#/task/c~d"}]"##,
        );
        assert_eq!(
            said,
            Some(Said::Notify(vec![
                Notice {
                    key: String::new(),
                    silent: false,
                    sound: None,
                    title: "Question 7 for you".into(),
                    body: "Keep sessions?\nBuilder".into(),
                    route: "#/task/a~b".into(),
                },
                Notice {
                    key: String::new(),
                    silent: false,
                    sound: None,
                    title: "The build needs you".into(),
                    body: "A key".into(),
                    route: "#/task/c~d".into(),
                },
            ]))
        );
    }

    #[test]
    fn a_notice_that_cannot_be_read_or_leads_outside_the_page_says_nothing() {
        assert_eq!(read("ql-notify:{not json"), None);
        assert_eq!(
            read(r#"ql-notify:[{"title":"x","route":"https://example.com"}]"#),
            None
        );
        // The self-test's own report is not a title of the window.
        assert_eq!(read(r#"ql-selftest:{"ready":true}"#), None);
    }
}
