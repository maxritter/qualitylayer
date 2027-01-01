// The Plan-to-build handover state pages (4 November 2026). Each part runs only on the page that sets its flag.

// One state page: the App Model in frozen presets, each cropped by its frame, so a section holds the open menu it
// shows. Each App moves its header actions into its own header (App.jsx GateTrack uses its root). The same components the lasting model draws, never a redraw. Theme follows the viewer.
if (window.QL_STATE_FRAMES) (function () {
  const { QLApp } = module.exports;
  const page = window.QL_STATE_FRAMES;
  function Frame({ preset }) {
    window.QL_PAGE_PRESET = preset;
    return <QLApp />;
  }
  function States() {
    const [theme, setTheme] = React.useState(() => document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    React.useEffect(() => {
      const viewer = (event) => { if (event.detail?.theme) setTheme(event.detail.theme); };
      window.addEventListener("ql:artifact-mode", viewer);
      if (document.documentElement.dataset.theme) setTheme(document.documentElement.dataset.theme);
      return () => window.removeEventListener("ql:artifact-mode", viewer);
    }, []);
    return <div className="sf" data-theme={theme}>
      <header className="sf-head">
        <h1>{page.title}</h1>
        <p>{page.lead}</p>
        {page.notes?.length ? <ul>{page.notes.map((note) => <li key={note}>{note}</li>)}</ul> : null}
      </header>
      <div className="sf-grid">{page.frames.map(([id, title, why, kind, more]) => <figure className="sf-card" id={id} key={id} data-screen-label={title}>
        <figcaption><b>{title}</b><span>{why}</span></figcaption>
        <div className={"sf-frame " + kind}><div className="sf-app"><Frame preset={Object.assign({ theme }, page.preset, more || {})} key={theme} /></div></div>
      </figure>)}</div>
    </div>;
  }
  ReactDOM.createRoot(document.getElementById("root")).render(<States />);
})();

// One Agent-tab state after the Plan's approval for a planner in the person's terminal, drawn at the tab's narrow and
// usual widths. Each frame is the whole App Model in that frozen state, cropped to its right side: the real components,
// never a redraw. Theme follows the viewer.
if (window.QL_OUTSIDE_STATE) (function () {
  const { QLApp } = module.exports;
  const page = window.QL_OUTSIDE_STATE;
  const preset = (railWidth) => ({
    navOpen: false, railOpen: true, railWidth, onb: null, railTab: "agent", run: null, agentMode: "external", externalAgent: "claude",
    taskWhere: "terminal", moment: "outline-work", buildWaiting: page.approved === "here",
    route: { view: "task", step: "outline", file: null, tab: "workflow", artifactId: null },
    where: { plan: "outside", build: "outside", planAgent: "claude", buildAgent: "claude" },
    buildOutside: { agent: "claude", phase: "planning", state: "working", planner: "finished", where: "Terminal", approved: page.approved },
  });
  function Frame({ preset }) {
    window.QL_PAGE_PRESET = preset;
    return <QLApp />;
  }
  function State() {
    const [theme, setTheme] = React.useState(() => document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    React.useEffect(() => {
      const viewer = (event) => { if (event.detail?.theme) setTheme(event.detail.theme); };
      window.addEventListener("ql:artifact-mode", viewer);
      if (document.documentElement.dataset.theme) setTheme(document.documentElement.dataset.theme);
      return () => window.removeEventListener("ql:artifact-mode", viewer);
    }, []);
    return <div className="atm" data-theme={theme}>
      <header className="atm-head"><h1>{page.title}</h1><p>{page.lead}</p></header>
      <section className="atm-ways" id={page.id} data-screen-label={page.label}>
        <div className="atm-grid">{[380, 440].map((width) => <figure className="atm-card" key={width}>
          <figcaption><b>Agent tab · {width} px <span className="atm-scaled">· shown at 78 %</span></b></figcaption>
          <div className="atm-frame" style={{ width }}><div className="atm-app"><Frame preset={Object.assign({ theme }, preset(width))} key={theme} /></div></div>
        </figure>)}</div>
      </section>
    </div>;
  }
  ReactDOM.createRoot(document.getElementById("root")).render(<State />);
})();

// The live task row at three sidebar widths, with the App Model's own marks (QL.Mark, QL.Icon, QL.AgentMark) and row
// classes. The third line is a row of its own in the card's grid: the toggle sits in normal flow, never on top of
// the status line. Narrower containers drop the least important marks first: the step strip, then the task bars.
if (window.QL_SIDEBAR_ROW) (function () {
  const { Mark, Icon, AgentMark, Origin, Btn } = window.QL;
  const QL = window.QL;
  function Row({ open }) {
    return <div className={"sr-card ses-work" + (open ? " open" : "")}>
      <button type="button" className="trow nav-task detail sr-row" aria-label="Seamless Plan-to-build handover. Plan · writing the Plan. Last changed 25 min ago.">
        <Mark state="work" />
        <span className="tt">Seamless Plan-to-build handover</span>
        <span className="age sr-age1">25 min</span>
        <span className="ts"><span className="nav-status">writing the Plan</span><span className="sr-age2" aria-hidden="true"> · 25 min</span></span>
      </button>
      <div className="sr-line3">
        <span className="tm-step sr-steps"><QL.StepMark step="plan" tone="work" title="Plan, agent working" /></span>
        <button type="button" className="ses-sum sr-sum" aria-expanded={!!open} aria-label="Show tasks · 2 of 3 tasks done, 1 helper" title="Show tasks">
          <Icon name="list-todo" size={12} />
          <span className="tm-strip ses-strip sr-bars" aria-hidden="true"><i data-s="past" /><i data-s="past" /><i data-s="now" data-tone="work" /></span>
          <span className="ses-n">2/3</span>
          <span className="ses-bots"><Icon name="bot" size={12} />1</span>
          <Icon name="chevron-down" size={12} />
        </button>
        <AgentMark agent="claude" size={12} title="Claude Code" className="sr-agent" />
      </div>
    </div>;
  }
  function Side({ width, note }) {
    return <figure className="sr-fig">
      <figcaption><b>{width} px</b><span>{note}</span></figcaption>
      <div className="sr-side nav" style={{ width }}>
        <div className="sr-list">
          <Row />
        </div>
      </div>
    </figure>;
  }
  function Page({ stopped }) {
    const [theme, setTheme] = React.useState(() => document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    React.useEffect(() => {
      const viewer = (e) => { if (e.detail?.theme) setTheme(e.detail.theme); };
      window.addEventListener("ql:artifact-mode", viewer);
      if (document.documentElement.dataset.theme) setTheme(document.documentElement.dataset.theme);
      return () => window.removeEventListener("ql:artifact-mode", viewer);
    }, []);
    if (stopped) return <PlannerStoppedRow theme={theme} />;
    return <div className="ql sr" data-theme={theme}>
      <header className="sr-intro">
        <h1>Sidebar task row at its narrowest width</h1>
        <p>Reported: with the sidebar collapsed narrow, the status line is drawn over the progress line (step strip, task bars and 2/3, helper count, chevron, agent mark) and the title truncates. Here the progress marks are the row's own third line, in flow; the toggle is never positioned on top of the row.</p>
        <p>Simulated: nothing opens or is sent.</p>
      </header>
      <section className="sr-sec" id="sidebar-row-narrow" data-screen-label="Sidebar task row · narrowest and normal widths">
        <div className="sr-grid">
          <Side width={200} note="The minimum. The step strip and the task bars drop; the age joins the status line so the title has the whole first line." />
          <Side width={232} note="The default. The step strip drops first; the task bars stay." />
          <Side width={300} note="Wide. Every mark shows." />
        </div>
      </section>
    </div>;
  }
  /* ?state=agent-asks (10 November 2026): in Implement or Verify the agent ended its turn in its own
     chat with nothing else running (no helper, no background command), not QualityLayer's question card. Sidebar,
     Home and the task header's agent chip all say it is the person's move, with the amber look the permission prompt uses. The
     App cannot see whether the agent asked, so the words say where to look: "Open <agent>" (Max, 10 November 2026).
     No quoted words anywhere (Max chose this over a variant that quoted one line of the agent's last message). */
  const AGENT = "Codex";
  const TITLE = "No double charges";
  const toast = (what) => { const el = document.getElementById("aa-said"); if (el) el.textContent = what + " · simulated"; };
  function AskRow({ before }) {
    const state = before ? "work" : "needs";
    return <div className={"sr-card ses-" + state}>
      <button type="button" className={"trow nav-task detail sr-row ses-row ses-" + state} onClick={() => toast("Opens the task's Terminal tab")} aria-label={TITLE + ". Implement · " + (before ? "checking the change" : "open " + AGENT) + ". Last changed 4 min ago."}>
        <Mark state={before ? "work" : "you"} />
        <span className="tt">{TITLE}</span>
        <span className="age sr-age1">4 min</span>
        <span className="ts"><span className="nav-status">{before ? "checking the change" : "Open " + AGENT}</span><span className="sr-age2" aria-hidden="true"> · 4 min</span></span>
      </button>
      <div className="sr-line3">
        <span className="tm-step sr-steps"><QL.StepMark step="implement" tone={before ? "work" : "you"} title={"Implement, " + (before ? "agent working" : "needs you")} /></span>
        <AgentMark agent="codex" size={12} title={AGENT} className="sr-agent" />
      </div>
    </div>;
  }
  function AgentAsks() {
    const { Queue, Row } = QL.HomeParts;
    const tile = QL.projectFacts({ labels: {}, colors: {} }, { id: "web", folder: "payments-web", path: "", color: "teal" });
    const row = { key: "payments", id: "payments", title: TITLE, project: "web", tile, agent: AGENT, step: "implement", tone: "you", label: "Open " + AGENT, sub: "4 min", work: "Building", go: () => toast("Opens the task's Terminal tab") };
    return <>
      <section className="sr-sec" id="agent-asks-sidebar" data-screen-label="Sidebar row · agent asks in its chat">
        <h2>Sidebar</h2>
        <div className="sr-grid">
          <figure className="sr-fig"><figcaption><b>Today</b></figcaption><div className="sr-side nav" style={{ width: 232 }}><div className="sr-list"><AskRow before /></div></div></figure>
          <figure className="sr-fig"><figcaption><b>Now</b></figcaption><div className="sr-side nav" style={{ width: 232 }}><div className="sr-list"><AskRow /></div></div></figure>
        </div>
      </section>
      <section className="sr-sec" id="agent-asks-home" data-screen-label="Home · Needs you · agent asks in its chat">
        <h2>Home</h2>
        <div className="aa-home qh">
          <section className="qh-sec" data-job="you" aria-labelledby="aa-needs">
            <header className="qh-h"><h2 id="aa-needs"><Mark state="you" />Needs you<span className="qh-n">1</span></h2></header>
            <Queue groups={[{ id: "needs", rows: [row], render: (r) => <Row key={r.key} r={r} /> }]} />
          </section>
        </div>
      </section>
      <section className="sr-sec" id="agent-asks-header" data-screen-label="Task header · agent asks in its chat">
        <h2>Task header</h2>
        <p className="sr-intro">The three-step header has no band. The agent chip's status reads "open {AGENT}" (its label and popover); in the task header its mark stays the quiet dot, as every waiting chip there does, because the sidebar row and Home carry the amber.</p>
        <div className="aa-head">
          <div className="aa-tb">
            <Origin f={tile} /><span aria-hidden="true">/</span><span className="title">{TITLE}</span>
            <span className="sp" />
            <button type="button" className="chip" aria-label={"Agent status · " + AGENT + " · open " + AGENT} onClick={() => toast("Opens agent activity: open " + AGENT)}><Mark state="quiet" sm /><AgentMark agent="codex" size={14} /><b>{AGENT}</b><Icon name="chevron-down" size={12} className="chip-chev" /></button>
          </div>
        </div>
      </section>
      <p className="sr-intro" id="aa-said" role="status" />
    </>;
  }
  function AgentAsksPage() {
    const [theme, setTheme] = React.useState(() => document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
    React.useEffect(() => {
      const viewer = (e) => { if (e.detail?.theme) setTheme(e.detail.theme); };
      window.addEventListener("ql:artifact-mode", viewer);
      if (document.documentElement.dataset.theme) setTheme(document.documentElement.dataset.theme);
      return () => window.removeEventListener("ql:artifact-mode", viewer);
    }, []);
    return <div className="ql sr" data-theme={theme}>
      <header className="sr-intro">
        <h1>The agent asks in its own chat</h1>
        <p>Implement or Verify: its turn ended in its chat with no helper and no background command running, not a question card. Whether it asked is not known, so no quoted words, only Open {AGENT}.</p>
        <p>Clears the moment its next turn starts. A turn that ended because the build finished or stopped is not this state. Simulated: nothing opens or is sent.</p>
      </header>
      <AgentAsks />
    </div>;
  }
  function PlannerStoppedRow({ theme }) {
    return <div className="ql sr" data-theme={theme}>
      <section className="sr-sec" id="planner-stopped" data-screen-label="Sidebar task row · Planner stopped">
        <h1>Planner stopped</h1>
        <p>The task row shows the stop as soon as the App records it. The Plan ring stays still until work resumes.</p>
        <div className="sr-side nav" style={{ width: 232 }}>
          <div className="sr-card">
            <div className="trow nav-task detail sr-row">
              <Mark state="stop" />
              <span className="tt">Rename the map view</span>
              <span className="age">5 min</span>
              <span className="ts stop">OpenCode stopped · Continue</span>
              <span className="nav-meta">
                <QL.StepMark step="plan" tone="stop" title="Plan, stopped" named />
                <AgentMark agent="opencode" size={12} />
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>;
  }
  const state = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("state");
  ReactDOM.createRoot(document.getElementById("root")).render(state === "agent-asks" ? <AgentAsksPage /> : <Page stopped={state === "planner-stopped"} />);
})();
