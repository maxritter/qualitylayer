use crate::app_window;
use qualitylayer_launcher::say;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder, Wry};

/// How long `--self-test` waits for the page before it fails.
const SELF_TEST_SECONDS: u64 = 30;

/// The window's title carries the self-test's report out of the page: the page may not call native
/// commands, and a title change is all it can say. Runs in the server's page only. Once the page
/// has rendered, every later change of its place is reported too (`--wait-for-link` waits for one).
const SELF_TEST_SCRIPT: &str = r#"
(() => {
  if (location.protocol !== "http:") return;
  if (new URL(location.href).searchParams.has("tour")) {
    const until = Date.now() + 25000;
    const skip = () => {
      if (!new URL(location.href).searchParams.has("tour")) return;
      const button = document.querySelector('[data-testid="tour"] button.skip');
      if (button && !button.disabled && button.getClientRects().length && getComputedStyle(button).visibility !== "hidden") {
        button.click();
        return;
      }
      if (Date.now() < until) setTimeout(skip, 100);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", skip, { once: true });
    else skip();
    return;
  }
  const deadline = Date.now() + 25000;
  let shownAt = null;
  let settledPage = null;
  const tasksOnPage = () =>
    [...document.querySelectorAll('[data-testid="task-item"], [data-testid="rail-task"]')].map((item) => (item.dataset.title ?? item.textContent).trim());
  // A machine's page framed by this one (`ui/machines`): choose it, read through the relay what it
  // says waits there (it only says so once it is signed in and rendered), and come back to this
  // computer as Open QualityLayer does. A page without machines reports as it always did.
  let machine = null;
  let machineStep = 0;
  let machineSince = null;
  let machineChosenAt = null;
  // How far a machine's page that stayed silent came, from the marks the page keeps on its frame
  // (`ui/machines/MachineFrames.tsx`): `loaded` its load events, `asked` the times this page asked it
  // what waits, `heard` the messages its window sent, `refused` those of them that were no message of
  // a machine's page and where the last came from. `waitedMs` is how long it was looked at.
  //   loaded 0: its page or something the page needs never finished loading.
  //   loaded, heard 0: the page loaded and its shell never ran: a refused or cut-off answer, a script
  //     that failed, or a page that stands before its shell (no key).
  //   heard with refused: it spoke and this page did not accept the words (the origin is named).
  //   heard, nothing refused and no count: it spoke, but never of what waits.
  const frameMarks = (frame) => {
    const data = frame ? frame.dataset : {};
    return { loaded: Number(data.loaded || 0), asked: Number(data.asked || 0), heard: Number(data.heard || 0), refused: data.refused || null, waitedMs: machineChosenAt === null ? null : Date.now() - machineChosenAt };
  };
  const machinesRead = () =>
    (typeof performance.getEntriesByType === "function" ? performance.getEntriesByType("resource") : [])
      .some((entry) => entry.responseEnd > 0 && new URL(entry.name, location.href).pathname === "/api/machines");
  const machineOver = () => {
    if (machineStep === 3) return true;
    const frame = document.querySelector('iframe[data-machine]');
    const layer = document.querySelector('[data-testid="machine-frames"]');
    if (machineStep === 0) {
      if (machineSince === null) machineSince = Date.now();
      if (!frame) {
        // Machines that have no page yet: wait while one is still connecting; one that ended
        // otherwise is reported with its state and reason, so a failed connection is not silent.
        const waiting = document.querySelector('[data-testid=machines-waiting]');
        const states = waiting ? (waiting.dataset.states || '') : '';
        if (states.split('|').some((one) => one.split(':')[1] === 'connecting')) return false;
        if (states !== '') {
          machine = { id: states.split(':')[0], needsYou: null, shown: false, back: false, states: states };
          machineStep = 3;
          return true;
        }
        // The list was read and names no machine; an older page never reads one.
        if (machinesRead() || Date.now() - machineSince > 1500) machineStep = 3;
        return machineStep === 3;
      }
      machine = { id: frame.dataset.machine, needsYou: null, shown: false, back: false };
      // Single quotes: a double quote before `#` would end this Rust raw string.
      location.hash = '#/machine/' + machine.id + '/';
      machineStep = 1;
      machineChosenAt = Date.now();
      return false;
    }
    if (machineStep === 1) {
      const count = frame ? frame.dataset.needsYou : undefined;
      if (layer && layer.dataset.chosen === machine.id && count !== undefined) {
        machine.shown = true;
        machine.needsYou = Number(count);
        location.hash = '#/';
        machineStep = 2;
      }
      return false;
    }
    if (!layer || layer.dataset.chosen === undefined) {
      machine.back = true;
      machineStep = 3;
    }
    return machineStep === 3;
  };
  const tick = () => {
    // Rendered: the review UI, or the page a moved Pilot Shell install opens at, drawn outside it.
    const shell = document.querySelector('[data-testid="shell"]');
    const tasks = tasksOnPage();
    // A page that asks for a fresh link instead of the review UI: say so at once.
    const blocked = document.querySelector('[data-testid="blocked"]');
    if (blocked) {
      document.title = "ql-selftest:" + JSON.stringify({ ready: false, blocked: blocked.textContent.trim(), tasks, hash: location.hash });
      return;
    }
    // The first-start page, once it has read what it found: its text is the report. A window title
    // is cut at 1000 characters, which would leave a report that is no longer JSON, so the report
    // keeps the heading and the start of each step, and stays below that.
    const setup = document.querySelector('[data-testid="setup"][data-ready="true"]');
    if (setup) {
      const words = (text) => text.replace(/\s+/g, " ").trim();
      const agents = setup.querySelector('[data-testid="agents-step"]');
      const checks = [...(agents?.querySelectorAll('[data-agent]') ?? [])];
      const error = agents?.querySelector('[role="alert"]');
      // The machine rows (MachineAgents) say where each agent stands in their own words; the older
      // rows carry it in their accessible name and version.
      const machineRows = checks.filter((check) => check.classList.contains('q-machine-agent'));
      const rowState = (row) => words(row.querySelector('.q-machine-agent-state')?.textContent ?? '');
      const settled = machineRows.length > 0
        ? !agents.querySelector('.q-machine-spin') &&
          machineRows.every((row) => !/^(Not checked|Checking)/.test(rowState(row)))
        : agents?.querySelector('[aria-busy="false"]') &&
          (error || (checks.length > 0 && checks.every((check) =>
            /: (Available|Not installed|Out of date|Needs attention)[,.]/.test(check.getAttribute('aria-label') ?? ''))));
      if (!settled && Date.now() <= deadline) {
        setTimeout(tick, 100);
        return;
      }
      const steps = [...setup.querySelectorAll(".q-onb-st")].map((step) => {
        if (step === agents && settled && !error) {
          return checks.map((check) => {
            if (machineRows.includes(check))
              return words((check.querySelector('b')?.textContent ?? '') + ' ' + rowState(check));
            const name = (check.getAttribute('aria-label') ?? '').split(':')[0];
            return words(name + ' ' + (check.getAttribute('data-version') ?? ''));
          }).join(' | ').slice(0, 160);
        }
        return words(step.innerText).slice(0, 160);
      });
      const text = [words(setup.innerText.split("\n")[0]), ...steps].join(" | ").slice(0, 800);
      document.title = "ql-selftest:" + JSON.stringify({ ready: Boolean(settled), tasks, hash: location.hash, setup: text });
      return;
    }
    if (shell && shownAt === null) shownAt = Date.now();
    // Rendered: the shell stands, and the task list has arrived or has stayed empty for a moment.
    let done = shell && (tasks.length > 0 || Date.now() - shownAt > 3000);
    const home = ['', '#', '#/', '#/home'].includes(location.hash);
    if (done && home) {
      const completed = (typeof performance.getEntriesByType === "function" ? performance.getEntriesByType("resource") : [])
        .filter((entry) => entry.responseEnd > 0)
        .map((entry) => {
          const resource = new URL(entry.name, location.href);
          return resource.origin === location.origin ? resource.pathname : "";
        });
      done = ["/api/config", "/api/agent-runs"].every((path) => completed.includes(path));
    }
    if (new URL(location.href).searchParams.has("tour") || document.querySelector('[data-testid="tour"]')) return;
    // A look at a machine that has begun goes on to its end, whatever the page shows meanwhile: the
    // address is the machine's then, not Home, and this computer's list may be out of sight.
    if (machineStep > 0 && machineStep < 3 && Date.now() <= deadline) {
      machineOver();
      setTimeout(tick, 100);
      return;
    }
    if (!done) settledPage = null;
    if (done && home && settledPage !== location.href) {
      settledPage = location.href;
      setTimeout(tick, 100);
      return;
    }
    // Machines are looked at from Home only: a task's own page reports at once, as it always did.
    if (done && home && !machineOver() && Date.now() <= deadline) {
      setTimeout(tick, 100);
      return;
    }
    if (done || Date.now() > deadline) {
      // A machine whose page never said what waits: how far the look at it came.
      // Only once the time is up: on the way (the hash is the machine's, not Home) the report is
      // written too, and the look goes on after it.
      let said = machine;
      if (machine && !machine.back && !machine.states && Date.now() > deadline) {
        const layer = document.querySelector('[data-testid=machine-frames]');
        const frame = document.querySelector('iframe[data-machine]');
        said = { ...machine, stopped: { step: machineStep, chosen: layer ? (layer.dataset.chosen || null) : 'no layer', frame: frame ? frame.getAttribute('src') : null, ...frameMarks(frame), waiting: (document.querySelector('[data-testid=machines-waiting]') || { dataset: {} }).dataset.states || null } };
      }
      document.title = "ql-selftest:" + JSON.stringify({ ready: Boolean(done), tasks, hash: location.hash, ...(said ? { machine: said } : {}) });
      if (done) {
        window.addEventListener("hashchange", () => {
          document.title = "ql-selftest:" + JSON.stringify({ ready: true, tasks: tasksOnPage(), hash: location.hash });
        });
      }
      return;
    }
    setTimeout(tick, 100);
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", tick, { once: true });
  } else {
    tick();
  }
})();
"#;

/// Run in the page once it is back on a restarted server (`--click-step`): click a step of the task
/// other than the one that is open, wait until that step is the current one, the page's place has
/// moved and its content has stopped changing, and say through the title which step it was, the
/// place it moved from and to, and what the content says. The tabs may draw after the report of the
/// return, so they are looked for until the deadline. A page with no other step by then says
/// `clicked: false`: a click on the tab already open would pass whether or not a click works.
const CLICK_STEP_SCRIPT: &str = r#"
(() => {
  const deadline = Date.now() + 10000;
  const start = location.hash;
  const content = () => (document.querySelector("main")?.innerText ?? "").trim();
  const say = (clicked, step) => {
    document.title = "ql-selftest:" + JSON.stringify({
      ready: true, clicked, step, from: start, hash: location.hash, text: content().slice(0, 600),
    });
  };
  const tabs = () =>
    [...document.querySelectorAll('[data-testid="task-steps"] nav [data-step]')].filter(
      // The tabs of a page that still loads are inert: a person cannot click them either.
      (tab) => tab.getAttribute("aria-current") !== "step" && tab.closest("[inert]") === null,
    );
  let target = null;
  let last = null;
  let steady = 0;
  const tick = () => {
    if (target === null) {
      target = tabs()[0] ?? null;
      target?.click();
    } else if (target.getAttribute("aria-current") === "step" && location.hash !== start && content() !== "") {
      // The content has to stay the same for three looks: a page still loading is not the step shown.
      steady = content() === last ? steady + 1 : 0;
      last = content();
      if (steady >= 3) return say(true, target.textContent.trim());
    }
    if (Date.now() > deadline) return say(false, target ? target.textContent.trim() : "");
    setTimeout(tick, 100);
  };
  tick();
})();
"#;

pub(crate) struct SelfTestOptions {
    pub(crate) wait_for_link: bool,
    pub(crate) watch_server: bool,
    pub(crate) click_step: bool,
}

struct SelfTestState {
    first: AtomicBool,
    last_ready_route: Mutex<Option<String>>,
    rendered: Arc<AtomicBool>,
    to_click: AtomicBool,
    opts: SelfTestOptions,
}

fn self_test_report_changed(
    report: Option<&serde_json::Value>,
    last_ready_route: &mut Option<String>,
) -> bool {
    let Some(route) = report
        .filter(|value| value["ready"] == true)
        .and_then(|value| value["hash"].as_str())
    else {
        return true;
    };
    let route = match route {
        "" | "#" | "#/" | "#/home" => "#/",
        other => other,
    };
    if last_ready_route.as_deref() == Some(route) {
        return false;
    }
    *last_ready_route = Some(route.to_owned());
    true
}

fn handle_click_step(
    window: &tauri::WebviewWindow,
    parsed: Option<&serde_json::Value>,
    to_click: &AtomicBool,
) {
    // The click's own report ends the run; a report of the page's own
    // (it moved to the step the click opened) is not the end.
    if let Some(clicked) = parsed.and_then(|r| r["clicked"].as_bool()) {
        app_window::exit_with_reason(
            window.app_handle(),
            if clicked { 0 } else { 1 },
            app_window::EXIT_FAILURE,
        );
    } else if to_click.swap(false, Ordering::SeqCst) {
        let _ = window.eval(CLICK_STEP_SCRIPT);
    }
}

fn handle_self_test_title(window: &tauri::WebviewWindow, title: &str, state: &SelfTestState) {
    let Some(report) = title.strip_prefix("ql-selftest:") else {
        return;
    };
    let parsed = serde_json::from_str::<serde_json::Value>(report);
    // A restart deliberately reports the same place before its click probe.
    if state.opts.wait_for_link
        && !state.opts.watch_server
        && !self_test_report_changed(
            parsed.as_ref().ok(),
            &mut state.last_ready_route.lock().unwrap(),
        )
    {
        return;
    }
    say!("{report}");
    let ready = parsed.as_ref().is_ok_and(|r| r["ready"] == true);
    if ready {
        state.rendered.store(true, Ordering::SeqCst);
    }
    // Waiting for a link: the first report says the page rendered, the next
    // one says where a link took the window.
    if state.opts.wait_for_link && ready && state.first.swap(false, Ordering::SeqCst) {
        return;
    }
    if state.opts.click_step && ready {
        handle_click_step(window, parsed.as_ref().ok(), &state.to_click);
    } else {
        app_window::exit_with_reason(
            window.app_handle(),
            if ready { 0 } else { 1 },
            app_window::EXIT_FAILURE,
        );
    }
}

pub(crate) fn attach_self_test<'a>(
    app: &tauri::App,
    window: WebviewWindowBuilder<'a, Wry, tauri::App>,
    opts: SelfTestOptions,
) -> WebviewWindowBuilder<'a, Wry, tauri::App> {
    // Set by the first report that says the page rendered: the deadline below is for that.
    let rendered = Arc::new(AtomicBool::new(false));
    let state = SelfTestState {
        first: AtomicBool::new(true),
        last_ready_route: Mutex::new(None),
        rendered: rendered.clone(),
        // `--click-step`: the click is made once, by the report that follows the window's return.
        to_click: AtomicBool::new(opts.click_step),
        opts,
    };
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(SELF_TEST_SECONDS));
        // A run that waits for a link or a restart is long once the page is up.
        if !rendered.load(Ordering::SeqCst) {
            app_window::fail(&handle, "the page did not render in time");
        }
    });
    // The WebView keeps its storage in the account's own Library whatever HOME says:
    // a self-test keeps none, so no run sees what another left.
    window
        .incognito(true)
        .initialization_script(SELF_TEST_SCRIPT)
        .on_document_title_changed(move |window, title| {
            handle_self_test_title(&window, &title, &state);
        })
}

fn has_isolated_home() -> bool {
    let home = std::env::var_os("QUALITYLAYER_HOME")
        .map(std::path::PathBuf::from)
        .and_then(|p| p.canonicalize().ok());
    let roots = [std::env::temp_dir(), std::path::PathBuf::from("/tmp")];
    home.as_ref().is_some_and(|home| {
        roots
            .iter()
            .filter_map(|p| p.canonicalize().ok())
            .any(|root| home != &root && home.starts_with(root))
    })
}

fn run_close_lifecycle_test(app: &tauri::App) -> tauri::Result<()> {
    let window = WebviewWindowBuilder::new(
        app,
        "main",
        WebviewUrl::External(Url::parse("about:blank").unwrap()),
    )
    .title("QualityLayer lifecycle fixture")
    .build()?;
    window.close()?;
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        let check = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let hidden = check
                .get_webview_window("main")
                .is_some_and(|window| window.is_visible().is_ok_and(|visible| !visible));
            say!("{}", serde_json::json!({"closeHidden":hidden}));
            app_window::exit_with_reason(
                &check,
                if hidden { 0 } else { 1 },
                app_window::EXIT_FAILURE,
            );
        });
    });
    Ok(())
}

pub(crate) fn run_lifecycle_test(app: &tauri::App, action: &str) -> tauri::Result<()> {
    if !has_isolated_home() {
        app_window::fail(
            app.handle(),
            "native lifecycle test needs an explicit temporary QUALITYLAYER_HOME",
        );
        return Ok(());
    }
    if action == "close" {
        return run_close_lifecycle_test(app);
    }
    let reason = match action {
        "user" => app_window::EXIT_USER,
        "update" => app_window::EXIT_UPDATE,
        "failure" => app_window::EXIT_FAILURE,
        "unset" => 0,
        _ => app_window::EXIT_FAILURE,
    };
    app_window::exit_with_reason(app.handle(), 0, reason);
    Ok(())
}

#[cfg(any(test, all(windows, feature = "test-updater")))]
fn native_debug_arguments(
    port: Option<&str>,
    home: Option<&std::path::Path>,
    profile: Option<&std::path::Path>,
    temporary: &std::path::Path,
) -> Result<Option<String>, &'static str> {
    let Some(port) = port else { return Ok(None) };
    if port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err("native debugger port must be numeric");
    }
    let port = port
        .parse::<u16>()
        .ok()
        .filter(|port| *port != 0)
        .ok_or("native debugger port is out of range")?;
    let temporary = temporary
        .canonicalize()
        .map_err(|_| "temporary root is unavailable")?;
    let home = home
        .and_then(|home| home.canonicalize().ok())
        .filter(|home| home != &temporary && home.starts_with(&temporary))
        .ok_or("native debugger needs a private temporary home")?;
    let profile = profile
        .and_then(|profile| profile.canonicalize().ok())
        .filter(|profile| profile == &home.join("native-webview2"))
        .ok_or("native debugger needs its exact private WebView2 profile")?;
    if !profile.is_dir() {
        return Err("native debugger profile is not a directory");
    }
    // Match Wry's default switches because additional_browser_args replaces them.
    Ok(Some(format!("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --remote-debugging-port={port} --remote-debugging-address=127.0.0.1")))
}

#[cfg(all(windows, feature = "test-updater"))]
pub(crate) fn apply_native_debug_args<'a>(
    mut window: WebviewWindowBuilder<'a, Wry, tauri::App>,
) -> tauri::Result<WebviewWindowBuilder<'a, Wry, tauri::App>> {
    let port = std::env::var("QUALITYLAYER_NATIVE_DEBUG_PORT").ok();
    let home = std::env::var_os("QUALITYLAYER_HOME").map(std::path::PathBuf::from);
    let profile = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").map(std::path::PathBuf::from);
    if let Some(arguments) = native_debug_arguments(
        port.as_deref(),
        home.as_deref(),
        profile.as_deref(),
        &std::env::temp_dir(),
    )
    .map_err(std::io::Error::other)?
    {
        window = window
            .additional_browser_args(&arguments)
            .data_directory(profile.unwrap());
    }
    Ok(window)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn self_test_link_reports_canonicalize_only_home_aliases() {
        use serde_json::json;
        let mut route = None;
        assert!(self_test_report_changed(
            Some(&json!({"ready":true,"hash":""})),
            &mut route
        ));
        for alias in ["#/", "#", "#/home"] {
            assert!(!self_test_report_changed(
                Some(&json!({"ready":true,"hash":alias})),
                &mut route
            ));
        }
        assert!(self_test_report_changed(
            Some(&json!({"ready":true,"hash":"#/task/example"})),
            &mut route
        ));
    }

    #[test]
    fn self_test_link_reports_require_a_changed_ready_route_but_keep_failures() {
        use serde_json::json;
        let mut route = None;
        assert!(self_test_report_changed(
            Some(&json!({"ready":true,"hash":"#/"})),
            &mut route
        ));
        assert!(!self_test_report_changed(
            Some(&json!({"ready":true,"hash":"#/","tasks":["example"]})),
            &mut route
        ));
        assert!(self_test_report_changed(
            Some(&json!({"ready":false,"hash":"#/","blocked":"No key"})),
            &mut route
        ));
        assert!(self_test_report_changed(None, &mut route));
        assert!(self_test_report_changed(
            Some(&json!({"ready":true,"hash":"#/task/example"})),
            &mut route
        ));
    }

    #[test]
    fn native_debugger_requires_bounded_port_and_exact_temporary_profile() {
        let temporary = std::env::temp_dir();
        let home = temporary.join(format!("ql-native-debugger-{}", std::process::id()));
        let profile = home.join("native-webview2");
        std::fs::create_dir_all(&profile).unwrap();
        let arguments =
            |port| native_debug_arguments(Some(port), Some(&home), Some(&profile), &temporary);
        assert_eq!(
            native_debug_arguments(None, None, None, &temporary),
            Ok(None)
        );
        assert!(arguments("57047")
            .unwrap()
            .unwrap()
            .ends_with("--remote-debugging-port=57047 --remote-debugging-address=127.0.0.1"));
        for invalid in [
            "",
            "0",
            "65536",
            "-1",
            "9222 --remote-debugging-address=0.0.0.0",
            "localhost:9222",
        ] {
            assert!(arguments(invalid).is_err(), "{invalid}");
        }
        assert!(
            native_debug_arguments(Some("9222"), Some(&temporary), Some(&profile), &temporary)
                .is_err()
        );
        assert!(
            native_debug_arguments(Some("9222"), Some(&home), Some(&home), &temporary).is_err()
        );
        assert!(native_debug_arguments(Some("9222"), None, Some(&profile), &temporary).is_err());
        #[cfg(unix)]
        {
            let alias = home.join("wrong-profile");
            std::os::unix::fs::symlink(&profile, &alias).unwrap();
            // Canonical aliases to the exact isolated profile are harmless.
            assert!(
                native_debug_arguments(Some("9222"), Some(&home), Some(&alias), &temporary).is_ok()
            );
        }
        std::fs::remove_dir_all(&home).unwrap();
    }
}
