// Show me around (src/ui/tour/stops.ts): Short or Full, Needs you first, then the Board, one planned
// task, Chat, Artifacts, Factories, Settings and Usage. Existing scenes and tour controls remain the model's runtime;
// the Board stop shows the current Board (board.html), which the model's shell does not draw itself.
(function () {
  const QL = window.QL;
  const query = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
  let chosen = query.get("length") === "full" ? "full" : "short";
  const current = QL.ONB_STOPS.map(stop => stop.id === "team-page" ? { ...stop, id: "team" } : stop);
  const home = {
    ...current.find(stop => stop.id === "status"),
    id: "status", label: "Needs you", icon: QL.ICON["place.home"], place: "home", sel: '.qh-sec[data-job="you"]',
    text: "Anything that needs you shows up here first, so you can step away while agents work.",
    enter(app) { app.setMoment("review", true); app.go({ view: "home" }); app.set({ navOpen: true, railOpen: false, run: null }); },
  };
  const board = {
    id: "board", label: "Board", icon: "columns-3", place: "board", sel: "#onb-board", card: "inside",
    text: "Rank ideas, press Start on one, and follow it until it ships.",
    enter(app) { app.go({ view: "home" }); app.set({ onbBoardScene: true, navOpen: false, railOpen: false, run: null }); return () => app.set({ onbBoardScene: false }); },
  };
  const settingsScene = (tab) => (app) => { app.set({ navOpen: true, railOpen: false, run: null }); app.go({ view: "settings", tab }); };
  const settings = {
    id: "settings", label: "Settings", icon: "settings", place: "settings-page", sel: ".ag-group", card: "right",
    text: "Turn agents on, check their sign-in and pick models; Machines and Memory live here too. Workflow settings are under Factories.",
    enter: settingsScene("agents"),
  };
  const factories = {
    // The sidebar's entry, the card under it. The App opens Factories behind it; here that is a page of its
    // own (factory-studio.html), so Artifacts stays.
    id: "factories", label: "Factories", icon: "factory", place: "factories", sel: '.nav-place[href="factory-studio.html"]',
    text: "The workflows your tasks run on. Open one to see its stages, set its checks and where you approve, or make your own.",
    enter(app) { app.set({ navOpen: true, railOpen: false, run: null }); app.go({ view: "artifacts" }); },
  };
  const usage = {
    id: "usage", label: "Usage", icon: "gauge", place: "usage", sel: "[data-testid=plan-limits]", card: "right",
    text: "See how much of each agent's plan is used and when its limits reset.",
    enter: settingsScene("usage"),
  };
  const Home = QL.Home;
  QL.Home = ({ app }) => app.s.onbBoardScene
    ? <iframe id="onb-board" title="Board" src="board.html" style={{ border: 0, width: "100%", height: "100%", display: "block" }} />
    : <Home app={app} />;
  // The App's tour has no Ask agent stop (marks reach the agent from every page) and ends at Usage.
  const workflow = current.filter(stop => !["status", "settings", "feedback"].includes(stop.id)).map(stop => stop.id === "review" ? {
    // The task's two rows; the card sits under Approve result, clear of the page's heading.
    ...stop, sel: ".tb", also: ".workspace-track", card: "end",
    text: "See a month of payments replayed, the failures caused on purpose and the real screens. Open Code for the change, then approve. A pull request comes after.",
  } : stop.id === "verify" ? {
    // The App rings the list of checks; its page is the Workflow model's, and one line stands in for it here.
    ...stop, sel: ".sp-page",
    text: "Checks, security scans and independent reviewers go through the change. Open a row to see what it found.",
  } : stop.id === "plan" ? {
    // The task's two rows, from its name to Approve Plan, with Edit under it.
    ...stop, sel: ".tb", also: ".workspace-track", card: "end", text: "See what happens when the bank stays silent, today and after the fix, and break it yourself. Choose Edit to rewrite the page or tell the agent what to change, then approve.",
  } : stop.id === "build" ? {
    ...stop, text: "Choose the lead, its helpers and workspace, then start the build.",
  } : stop.id === "questions" ? {
    // No agent runs in the example yet: the sidebar stays closed beside the questions.
    ...stop, card: "inside", enter(app) { app.setMoment("discuss-q", true); app.go({ view: "task", step: "discuss" }); app.set({ navOpen: false, railOpen: false }); },
  } : stop.id === "new" ? {
    ...stop, text: "The + starts a Task to plan a feature or fix, run by Standard or a factory you pick, or a free-form Chat.",
  } : stop.id === "session" ? {
    // The App rings the steps and their List or Graph switch; one line stands in for that page here too.
    ...stop, sel: ".sp-page", label: "Follow the build", icon: "list-tree", card: "right",
    text: "Follow every step down to its tasks, as a List or a Graph, with your agent's conversation and Terminal beside it.",
  } : stop.id === "files" ? {
    ...stop, label: "Agent and files",
    text: "Talk to your agent, switch to Terminal, or open the Plan, artifacts, reviews and changed files of this task.",
  } : stop.id === "artifacts" ? {
    ...stop, card: "inside", text: "Designs and documents by project, sorted with View. Open shared keeps what somebody sent you or starts a task from it.",
  } : stop.id === "report" ? {
    // The whole sheet, with the card beside it rather than over its fields.
    ...stop, sel: "#reporting-flow", card: "right",
  } : stop.id === "artifact-viewer" ? {
    ...stop, card: "end", text: "Choose Edit to rewrite an artifact or tell the agent what to change, and Share to send it as a link or a file.",
  } : stop);
  const [newTask, ...rest] = workflow;
  const full = [home, newTask, board, ...rest, factories, settings, usage].filter(Boolean);
  const shortIds = ["status", "new", "board", "questions", "plan", "build", "session", "verify", "review", "chat", "artifacts", "factories"];
  const selected = (mode, team) => (mode === "short" ? shortIds.map(id => full.find(stop => stop.id === id)).filter(Boolean) : full).filter(stop => !stop.team || team);
  const previous = QL.Onboarding;
  function ExampleBoundary({ app }) {
    const note = React.useRef(null);
    React.useEffect(() => {
      if (!note.current || !app.rootRef.current) return;
      const palette = getComputedStyle(app.rootRef.current);
      note.current.style.background = palette.getPropertyValue("--bg");
      note.current.style.color = palette.getPropertyValue("--text");
      note.current.style.borderColor = palette.getPropertyValue("--border");
    }, [app.s.theme]);
    return ReactDOM.createPortal(<p ref={note} className="onb-example-note" id="tour-example-boundary">Interactive example. No agents start; no real reports or messages are sent.</p>, document.body);
  }
  QL.OnboardingTourLength = function ({ app, busy }) {
    const mode = app.s.onbTourLength || chosen;
    const stops = selected(mode, app.s.onbTier === "team");
    const switchTo = next => {
      if (busy || next === mode) return;
      const id = stops[app.s.onbStop || 0]?.id || "status";
      const target = selected(next, app.s.onbTier === "team");
      let at = target.findIndex(stop => stop.id === id);
      if (at < 0) {
        for (let i = full.findIndex(stop => stop.id === id); i >= 0; i--) {
          at = target.findIndex(stop => stop.id === full[i].id);
          if (at >= 0) break;
        }
      }
      chosen = next;
      app.set({ onbTourLength: next, onbStop: Math.max(0, at) });
    };
    return <div className="onb-length"><QL.Seg label="Tour length" value={mode} options={[{value:"short",label:"Short",icon:"zap",hint:"The main moments"},{value:"full",label:"Full",icon:"list",hint:"Every stop"}]} onChange={switchTo}/><span>{(app.s.onbStop || 0) + 1} of {stops.length}</span></div>;
  };
  QL.Onboarding = function ({ app }) {
    const mode = app.s.onbTourLength || chosen;
    const stops = selected(mode, app.s.onbTier === "team");
    QL.ONB_STOPS.splice(0, QL.ONB_STOPS.length, ...stops);
    return <>{React.createElement(previous, { app })}<ExampleBoundary app={app}/></>;
  };
})();
