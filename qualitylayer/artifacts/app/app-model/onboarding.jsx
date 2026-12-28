// The App's first start, played in the model: the optional note for Pilot Shell users, Setup, Home
// before the first task, the tour over the real shell, and the celebration when it ends.
// Mirrors src/ui/Setup.tsx and FirstRun.tsx; the tour mirrors src/ui/tour/. State: s.onb ("setup" |
// "first" | "tour" | "browser" | …), s.onbStop (the tour's stop), s.onbPaused (a stop to continue from),
// s.onbCelebrate (play the end-of-tour burst on Home), s.motion ("system" | "full" | "reduced", Settings ›
// Appearance › Animations). Motion resolves to "full" or "gentle" on the root as data-motion.
// The illustrative tour keeps the shell’s current QL.settingsModelVersion in Account and About.
(function () {
  const QL = (window.QL = window.QL || {});
  const { useState, useEffect, useLayoutEffect, useRef } = React;
  const { Icon, Logo, Btn } = QL;

  /* ── Motion: Follow system (default), Full or Reduced. Reduced motion is a gentle variant, never none:
     short fades and scale instead of travel, a small sparkle instead of confetti. ── */
  const REDUCE_QUERY = "(prefers-reduced-motion: reduce)";
  const systemReduces = () => !!(window.matchMedia && window.matchMedia(REDUCE_QUERY).matches);
  const motionOf = (s) => (s.motion === "full" ? "full" : s.motion === "reduced" ? "gentle" : systemReduces() ? "gentle" : "full");
  /** Durations the CSS uses too (onboarding.css › motion tokens), in ms. */
  const MOTION = { full: { leave: 140, out: 200 }, gentle: { leave: 100, out: 160 } };

  /** How a task runs: its three steps (FirstRun.tsx, core/flow.ts captions), with the header's step icons.
      Plan and Verify end in the person's two approvals. */
  const FLOW = [
    { id: "plan", label: "Plan", icon: QL.STEP3_ICON.plan, who: "You answer and approve", you: true, steps: "The agent reads the code and asks; you approve what will be built, once, before any code." },
    { id: "implement", label: "Implement", icon: QL.STEP3_ICON.implement, who: "Agents build", agents: true, steps: "Agents split it into steps and build it test first." },
    { id: "verify", label: "Verify", icon: QL.STEP3_ICON.verify, who: "Agents check, you approve", you: true, steps: "Agents check the change; you read the result page with its proof, look at the code beside it, then approve." },
  ];
  /** The tour follows one task from request to review, one control and one sentence per stop; Team adds Share.
      It ends on Home's Needs you and Running: after the tour the person mostly waits for agents, and that is
      where they learn something needs them. Then Done returns to Home and celebrates from Start your first task. */
  const STOPS = [
    { id: "new", label: "New task", icon: QL.ICON["task.new"], place: "new-task", sel: "#new-task-dialog", text: "The + starts a Task to plan a feature or bug fix, or a Chat for free-form work with no steps." },
    { id: "questions", label: "Questions", icon: QL.ICON["step.discuss"], place: "discuss", sel: "#your-turn", text: "Answer your agent's first few questions right here." },
    { id: "plan", label: "Plan", icon: QL.STEP3_ICON.plan, you: true, place: "plan", sel: ".sp-head", also: ".wnn-top-actions", text: "Read one page: what will be built and how it will be proven. Comment on any part, then approve it at the top." },
    { id: "build", label: "Start the build", icon: QL.STEP3_ICON.implement, place: "build", sel: ".agent-dialog.launch-card[aria-label='Start the build']", text: "Choose the agent and where it builds, then start." },
    { id: "conversation", label: "Conversation", icon: QL.ICON["view.conversation"], place: "conversation", sel: ".agent-rail", text: "Follow the agent while it builds, and write to it here." },
    { id: "terminal", label: "Terminal", icon: QL.ICON["view.terminal"], place: "terminal", sel: ".agent-rail", text: "Switch to the terminal to see the same session on the agent's own screen." },
    { id: "files", label: "Files", icon: QL.ICON["tab.files"], place: "files", sel: ".agent-rail", text: "The Plan, artifacts, reviews and changed files of this task are all here." },
    { id: "feedback", label: "Ask agent", icon: QL.ICON.agent, place: "feedback", sel: ".agent-rail", text: "Select text in the Plan, a spot in an artifact or lines of code, and say what should change. It goes straight to this conversation." },
    { id: "report", label: "Report", icon: QL.ICON["data.reports"], place: "report", sel: "#reporting-flow > header", text: "Preview your bug or idea as a public GitHub issue before you send it." },
    { id: "verify", label: "Verify", icon: QL.STEP3_ICON.verify, place: "verify", sel: ".sp-part:has(#sp-checked)", text: "One short list shows the checks and reviews. The agent fixes what fails." },
    { id: "review", label: "Approve the change", icon: QL.ICON["step.review"], you: true, place: "review", sel: "#review-code", text: "Check the result, approve it, and merge when you are ready." },
    { id: "status", label: "Needs you", icon: QL.ICON["place.home"], place: "sidebar", sel: ".qh", text: "Anything that needs you shows up here first, so you can step away while agents work." },
  ];
  const stopsFor = () => STOPS;
  let tourSession = null;
  function beginTour(app, at = 0) {
    if (app.s.onbCondition === "draft-blocked") {
      app.set({ onbStartError: true });
      return;
    }
    tourSession = { state: Object.assign({}, app.s), stop: 0 };
    app.set({ onb: "tour", onbStop: at, onbStartError: false, onbReturnError: false, flow: false, pop: null, dialog: null, run: null });
  }
  /** Back to where the tour started. Escape keeps the stop so Home offers Continue; Done celebrates. */
  function returnFromTour(app, retry, how = {}) {
    if (app.s.onbCondition === "storage-blocked" && !retry) {
      app.set({ onb: "tour-return", onbReturnError: true });
      return;
    }
    const saved = tourSession && tourSession.state;
    tourSession = null;
    app.set(Object.assign({}, saved || {}, { onb: saved && saved.onb !== "tour" ? saved.onb : null, onbReturnError: false, onbLaunchReturn: false, onbPaused: how.paused ?? null, onbCelebrate: how.celebrate ? Date.now() : null, onbEntered: true }));
  }
  async function copyExample(app, key, text) {
    try {
      if (app.s.onbCondition === "clipboard-error" || !navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(text);
      app.set({ copied: key, onbCopyError: null });
    } catch (_) {
      app.set({ copied: null, onbCopyError: "Could not copy. Select the command to copy it, or try again." });
    }
  }
  // Start your first task opens New task empty: the example request is its placeholder, never real text.
  // The agent is the one Setup showed as signed in, so Setup and New task never disagree about it.
  function openSharedTask(app) {
    app.set({ onb: null, onbLaunchReturn: true, newTaskDraft: Object.assign({}, app.s.newTaskDraft, { agent: app.s.newTaskDraft?.agent || app.s.onbAgent || QL.preferredAgentOf(app), text: app.s.newTaskDraft?.text || app.s.onbRequest || "" }) });
    app.newTaskIn(app.s.newProject || QL.data.projects[0].id);
  }

  /* ── Setup (redesign, 19 December 2026). One card, three rows led by a mark (done, needs you, optional)
     instead of step numbers; no Command line row: the command line is installed by Open. An agent counts
     as ready only when its sign-in is known to be good; the footer always offers a move, and says why when
     something waits. Installing is one calm element: the footer's hairline fills as a bar under three
     milestones; tool names, versions and paths never reach the page. Mirrors src/ui/Setup.tsx once built. ── */
  /** Asked once, on a first start only (approved 21 December 2026): drawn as the start cards' two choices. Running
      without prompts is the default and comes selected (Max, 22 December 2026). */
  const PROMPT_CHOICES = [
    { value: "bypass", title: "Run without prompts", icon: "perm.bypass", line: "Agents edit files and run commands without asking. Claude Code and Codex do so outside QualityLayer too." },
    { value: "own", title: "Keep their prompts", icon: "perm.ask", line: "Each agent asks as its own settings say." },
  ];
  /** Also Settings › Agents, where the choice stays (22 December 2026). */
  function PromptsChoice({ value, onChange }) {
    return <div className="launch-where onb-prompts" role="radiogroup" aria-label="Permission prompts">{PROMPT_CHOICES.map((c) => { const on = c.value === value; return <button key={c.value} type="button" role="radio" aria-checked={on} className={"launch-where-option" + (on ? " on" : "")} onClick={() => onChange(c.value)}><span className="launch-where-dot" aria-hidden="true" /><span className="launch-where-text"><b><Icon name={QL.ICON[c.icon]} size={14} className="launch-where-ic" />{c.title}</b><small>{c.line}</small></span></button>; })}</div>;
  }
  function PromptsStep({ value, onChange }) {
    return (
      <div className="onb-st" data-testid="prompts-step">
        <StepMark state="ok" label="Done" />
        <span className="t">Permission prompts</span>
        <span className="r">Change any time in Settings › Agents</span>
        <div className="d">
          <PromptsChoice value={value} onChange={onChange} />
        </div>
      </div>
    );
  }
  const SETUP_AGENTS = [
    { id: "claude", name: "Claude Code", plan: "Claude Max" },
    { id: "codex", name: "Codex", plan: "ChatGPT Pro" },
  ];
  const MORE_AGENTS = ["Pi", "Oh My Pi", "OpenCode", "Cursor", "Grok", "Antigravity", "GitHub Copilot"];
  /** The installer's internal steps (src/core/install/install.ts, 13 on a first start) shown as three
      milestones in the order they run; `upTo` is the step count that finishes each one. */
  const MILESTONES = [
    { id: "checks", label: "Security checks", icon: "shield", upTo: 6 },
    { id: "cli", label: "Command line", icon: "square-terminal", upTo: 12 },
    { id: "agents", label: "Connecting agents", icon: "bot", upTo: 13 },
  ];
  const TOTAL_STEPS = 13;
  /** Frozen moments of a Setup run for previews and ?install=working|failed|done; "rest" lets it play again. */
  const INSTALL_MOMENTS = {
    rest: { onbInstalling: false, onbInstallFailed: false, onbInstallDone: false, onbInstallRetried: false, onbProgress: 0, onbProgressFrozen: false },
    working: { onbInstalling: true, onbInstallFailed: false, onbInstallDone: false, onbProgress: 7, onbProgressFrozen: true },
    failed: { onbInstalling: false, onbInstallFailed: true, onbInstallDone: false, onbProgress: 4, onbProgressFrozen: true },
    done: { onbInstalling: false, onbInstallFailed: false, onbInstallDone: true, onbProgress: TOTAL_STEPS, onbProgressFrozen: true },
  };
  const installMoment = (s) => (s.onbInstallFailed ? "failed" : s.onbInstallDone ? "done" : s.onbInstalling ? "working" : "rest");
  const FOUND = [["platform", "~/code/platform", 42, "2 days"], ["web", "~/code/web", 18, "4 days"], ["infra", "~/code/infra", 9, "6 days"], ["dotfiles", "~/dotfiles", 2, "3 weeks"]];
  function startAgents(condition) {
    if (condition === "no-agent") return { claude: "missing", codex: "missing" };
    if (condition === "not-signed" || condition === "machine" || condition === "machine-bad-path") return { claude: "signedout", codex: "signedout" };
    if (condition === "signing") return { claude: "signing", codex: "signedout" };
    return { claude: "ready", codex: "signedout" };
  }
  /** A row's leading mark: done (filled check), needs you (amber ring), optional (dashed ring) or failed. */
  function StepMark({ state, label }) {
    return <span className={"n " + state}>{state === "ok" ? <Icon name="check" size={13} /> : state === "bad" ? <Icon name="x" size={12} /> : null}<span className="sr">{label}</span></span>;
  }
  function milestoneState(i, n, failed) {
    const at = MILESTONES.findIndex((m) => n < m.upTo);
    const cur = at === -1 ? MILESTONES.length : at;
    if (i < cur) return "done";
    if (i === cur) return failed ? "fail" : "work";
    return "next";
  }
  /** While Setup runs, the footer is the progress (approved 19 December 2026): its hairline fills as a bar,
      the three milestones sit where the reason line was, and the primary keeps its place and says what it
      does. The card keeps its size; the person's choices stay visible, dimmed and locked. */
  function ProgressFooter({ n, failed, done }) {
    const cur = MILESTONES.find((m, i) => milestoneState(i, n, failed) !== "done");
    return (
      <>
        <span className="onb-bar" aria-hidden="true"><i style={{ transform: "scaleX(" + Math.min(1, n / TOTAL_STEPS) + ")" }} /></span>
        <ol className="onb-ms" aria-label="Setting up QualityLayer">
          {MILESTONES.map((m, i) => {
            const st = done ? "done" : milestoneState(i, n, failed);
            return <li key={m.id} className={st}><span className="onb-ms-ic" aria-hidden="true">{st === "done" ? <Icon name="check" size={13} /> : st === "work" ? <Icon name="loader-circle" size={13} className="onb-spin" /> : st === "fail" ? <Icon name="circle-x" size={13} /> : <Icon name={m.icon} size={13} />}</span>{m.label}<span className="sr">{st === "done" ? ", done" : st === "work" ? ", in progress" : st === "fail" ? ", could not finish" : ", next"}</span></li>;
          })}
        </ol>
        <span className="sr" role="status">{done ? "QualityLayer is ready" : failed ? "Setup could not finish" : (cur ? cur.label : "") + ", " + Math.round((n / TOTAL_STEPS) * 100) + " percent"}</span>
      </>
    );
  }
  /** Setup's first row, version 15's: the trial starts by itself; a key goes in the same place; a paid licence is one quiet line. */
  function LicenceStep({ app, checking }) {
    const L = QL.licenceOf(app), k = QL.useLicenceKey(app);
    const ended = L.id === "trial-ended", offline = L.id === "offline", waits = ended || offline;
    if (L.key && !waits) return <div className="onb-done" data-testid="setup-done"><span><Icon name="check" size={13} /><b>{L.plan}</b> {L.email}</span></div>;
    const field = <div className="onb-path onb-key"><Icon name="key-round" size={14} />{k.input}<Btn sm disabled={!k.ready} onClick={k.activate}>Activate</Btn></div>;
    return (
      <div className="onb-st" data-testid="licence-step">
        <StepMark state={waits || checking ? "you" : "ok"} label={waits || checking ? "Needs you" : "Done"} />
        <span className="t">Licence</span>
        <span className="r">{checking ? "Not checked yet" : offline ? "Not checked yet" : L.plan}{checking || waits ? null : <span className="onb-act"> · <button type="button" className="lnk" onClick={() => (k.open ? k.close() : k.setOpen(true))}>I have a licence key</button></span>}</span>
        {ended ? <div className="d">Your tasks and plans are kept. Choose a plan, or <button type="button" className="lnk" onClick={() => (k.open ? k.close() : k.setOpen(true))}>enter a licence key</button>.</div> : null}
        {offline || k.open ? <div className="d">{field}{offline && !k.problem ? <span className="lic-problem" role="alert">Your licence could not be checked. Check your connection, then <button type="button" className="lnk" onClick={() => app.toast("Trying again · simulated")}>try again</button>.</span> : <QL.KeyProblem problem={k.problem} />}</div> : null}
      </div>
    );
  }
  function Setup({ app }) {
    const { s } = app;
    const condition = s.onbCondition || "ready";
    const machine = condition === "machine" || condition === "machine-bad-path";
    const agents = Object.assign(startAgents(condition), s.onbAgents || {});
    const setAgent = (id, value) => app.set({ onbAgents: Object.assign({}, s.onbAgents, { [id]: value }) });
    const checking = condition === "checking";
    // A page from `qualitylayer serve`'s link cannot check agents, so none counts as ready there.
    const ready = condition === "limited-link" ? undefined : SETUP_AGENTS.find((r) => agents[r.id] === "ready");
    const blocked = condition === "home-outside" && !s.onbHomeFixed;
    // Projects come from the agents' history, so with no agent installed none are found either.
    const noHistory = condition === "no-project" || condition === "no-agent";
    const projects = s.onbProjects || (noHistory || machine ? [] : ["platform", "web", "infra"]);
    const found = noHistory ? (s.onbAddedFolder ? [["api", "~/code/api", 0, ""]] : []) : FOUND;
    const signInLater = Object.values(agents).some((v) => v === "signedout" || v === "signing");
    // A page opened from the link `qualitylayer serve` prints may not check agents or read their history;
    // one line names the command that opens a page which can.
    const limited = condition === "limited-link";
    const n = s.onbProgress || 0;
    const working = s.onbInstalling || s.onbInstallFailed || s.onbInstallDone;
    const path = s.machineProject ?? (condition === "machine-bad-path" ? "~/code/nowhere" : "");
    const badPath = machine && path && !/^~\/code\/(api|web|infra)\/?$/.test(path.trim());
    const startable = machine && ready && path && !badPath;
    // Simulated install: the step count ticks on its own while Setting up; a preset page freezes it.
    useEffect(() => {
      if (!s.onbInstalling || s.onbProgressFrozen) return;
      if ((condition === "install-error" || condition === "install-damaged") && !s.onbInstallRetried && n >= 4) { app.set({ onbInstalling: false, onbInstallFailed: true }); return; }
      if (n >= TOTAL_STEPS) { const t = setTimeout(() => app.set({ onbInstalling: false, onbInstallDone: true }), 200); return () => clearTimeout(t); }
      const t = setTimeout(() => app.set({ onbProgress: n + 1 }), n < 6 ? 420 : 260);
      return () => clearTimeout(t);
    }, [s.onbInstalling, n]);
    useEffect(() => {
      if (!s.onbInstallDone || s.onbProgressFrozen) return;
      // Home follows what Setup showed: Start your first task with a signed-in agent, else Sign in or Set up an agent.
      const home = ready ? (["draft-blocked", "storage-blocked", "clipboard-error"].includes(condition) ? condition : "ready") : Object.values(agents).every((v) => v === "missing") ? "no-agent" : "not-signed";
      const t = setTimeout(() => app.set({ onb: "first", onbCondition: home, onbInstallDone: false, onbProgress: 0, onbAgent: ready ? ready.id : null }), 700);
      return () => clearTimeout(t);
    }, [s.onbInstallDone]);
    const open = () => {
      if (condition === "project-error") app.toast("Couldn’t add infra. Add it from the sidebar.");
      app.set({ onbInstalling: true, onbInstallFailed: false, onbProgress: 0 });
    };
    const retry = () => app.set({ onbInstallRetried: true, onbInstallFailed: false, onbInstalling: true, onbProgress: 4 });
    const recheck = () => {
      if (Object.values(agents).includes("signing")) app.set({ onbAgents: Object.assign({}, s.onbAgents, Object.fromEntries(Object.entries(agents).map(([k, v]) => [k, v === "signing" ? "ready" : v]))) });
      else app.toast("Agents checked");
    };
    // A network failure asks to check the connection; a damaged download (checksum) only to try again.
    const damaged = condition === "install-damaged";
    const failRaw = damaged ? "OpenGrep 1.31.0 download SHA256 differs from the pinned release" : "OpenGrep 1.31.0: download timed out after 30 s (https://github.com/opengrep/opengrep/releases)";
    const busy = s.onbInstalling || s.onbInstallDone;
    return (
      <div className="onb" role="dialog" aria-labelledby="onb-setup-h">
        <div className={"onb-card" + (busy ? " is-busy" : "")} id="setup" data-screen-label="Setup">
          {/* The local computer always says Set up QualityLayer; a machine's name heads it only when the page is framed for another computer. */}
          <h2 id="onb-setup-h">{machine ? <><Icon name="server" size={20} className="onb-h-ic" />mac-mini<span className="onb-h-sub">Another computer</span></> : <><Logo />Set up QualityLayer</>}</h2>
          {machine ? null : <label className="onb-name"><span>What should we call you? <small>Optional</small></span><input value={s.onbName || ""} maxLength={80} autoComplete="name" placeholder="Your name" disabled={busy} onChange={(e)=>app.set({onbName:e.target.value})}/></label>}
          {/* Only someone with a Pilot Shell install sees this note. */}
          {s.onbPilot && !machine ? <p className="onb-small onb-pilot" data-testid="pilot-shell-note"><Icon name="info" size={13} />Import Pilot Shell’s project memory in Settings › Memory.</p> : null}
          {limited ? <p className="onb-limited" data-testid="setup-limited"><Icon name="info" size={13} /><span>To check agents and add projects, open QualityLayer from your terminal:</span><span className="onb-limited-cmd"><code>qualitylayer app</code><Btn sm quiet icon="copy" onClick={() => copyExample(app, "open", "qualitylayer app")}>{s.copied === "open" ? "Copied" : "Copy"}</Btn></span></p> : null}
          <div className="onb-steps" inert={busy ? "" : undefined}>
            {limited || machine ? null : <LicenceStep app={app} checking={checking} />}
            <div className="onb-st" data-testid="agents-step">
              <StepMark state={ready ? "ok" : "you"} label={ready ? "Done" : "Needs you"} />
              <span className="t">Agents</span>
              <span className="r">{ready && !checking ? <span data-testid="agents-ready">{ready.name} ready</span> : null}{limited ? null : <span className="onb-act">{ready && !checking ? " · " : null}<button type="button" className="lnk" disabled={checking} onClick={recheck}>{checking ? "Checking…" : "Check again"}</button></span>}</span>
              <div className="d onb-ag-list">
                {SETUP_AGENTS.map((r) => {
                  const st = checking ? "checking" : limited ? "unchecked" : agents[r.id];
                  return (
                    <div className="onb-ag" key={r.id} data-agent={r.id}>
                      <QL.AgentMark agent={r.id} size={16} /><b>{r.name}</b>
                      <span className={"onb-ag-st" + (st === "ready" ? " ok" : "")}>
                        {st === "ready" ? <><Icon name="circle-check" size={13} />{r.plan}</> : st === "signedout" ? "Not signed in" : st === "missing" ? "Not installed" : st === "installing" ? <><Icon name="loader-circle" size={13} className="onb-spin" />Installing…</> : st === "signing" ? <><Icon name="loader-circle" size={13} className="onb-spin" />Waiting for sign-in</> : st === "unchecked" ? "Not checked" : "Checking…"}
                      </span>
                      <span className="onb-ag-act">
                        {st === "signedout" ? <Btn sm icon="log-in" onClick={() => setAgent(r.id, "signing")}>Sign in</Btn> : st === "missing" ? <Btn sm icon="download" onClick={() => setAgent(r.id, "installing")}>Install</Btn> : st === "signing" || st === "installing" ? <Btn sm quiet icon="square-terminal" onClick={() => app.toast("The agent's own terminal opens beside this card · simulated")}>Terminal</Btn> : null}
                      </span>
                    </div>
                  );
                })}
                <details className="onb-more"><summary><Icon name="chevron-right" size={12} />{MORE_AGENTS.length} more agents</summary><p>{MORE_AGENTS.join(" · ")}</p></details>
              </div>
            </div>
            {limited || condition === "upgraded" ? null : <PromptsStep value={s.onbPrompts || "bypass"} onChange={(onbPrompts) => app.set({ onbPrompts })} />}
            {limited ? null : machine ? (
              <div className="onb-st" data-testid="projects-step">
                <StepMark state={path && !badPath ? "ok" : "you"} label={path && !badPath ? "Done" : "Needs you"} />
                <span className="t">Project</span><span className="r" />
                <div className="d">
                  <div className="onb-path"><Icon name="folder-git-2" size={14} /><input aria-label="Project folder on mac-mini" aria-invalid={badPath || undefined} aria-describedby={badPath ? "onb-path-err" : undefined} placeholder="~/code/your-repository" value={path} spellCheck={false} onChange={(e) => app.set({ machineProject: e.target.value })} /><Btn sm quiet onClick={() => app.set({ machineProject: "~/code/api" })}>Choose…</Btn></div>
                  {badPath ? <p className="onb-err" id="onb-path-err" role="alert"><Icon name="circle-alert" size={13} />No folder at this path on mac-mini.</p> : null}
                  <div className="onb-chips">{["~/code/api", "~/code/web", "~/code/infra"].map((p) => <button type="button" key={p} className={"onb-chip" + (path === p ? " on" : "")} aria-pressed={path === p} onClick={() => app.set({ machineProject: p })}><Icon name="folder-git-2" size={12} /><span className="mono">{p}</span></button>)}</div>
                </div>
              </div>
            ) : (
              <div className="onb-st" data-testid="projects-step">
                <StepMark state={projects.length ? "ok" : "opt"} label={projects.length ? "Done" : "Optional"} />
                <span className="t">Your projects</span>
                <span className="r">{found.length ? projects.length + " of " + found.length + " chosen" : "Optional"}</span>
                <div className="d">
                  {found.length ? <>
                    <div className="onb-proj-list">{found.map(([id,p,count,ago])=>{const on=projects.includes(id);return <label key={id} className={"onb-proj"+(on?" on":"")}><input type="checkbox" checked={on} onChange={()=>app.set({onbProjects:on?projects.filter((x)=>x!==id):projects.concat(id)})}/><QL.Tile f={{label:id,letters:id.slice(0,2).toUpperCase(),color:{platform:"teal",web:"green",infra:"plum",dotfiles:"gray",api:"blue"}[id]}} xs/><b>{id}</b><span className="mono dim">{p}</span><span className="dim onb-proj-n">{count ? count + " conversations · " + ago + " ago" : "Added just now"}</span></label>;})}</div>
                    <button type="button" className="lnk onb-add" onClick={()=>app.toast("Native folder picker opens · simulated")}>Add another folder…</button>
                  </> : <div className="onb-empty"><span>None found in your agents’ history yet.</span><Btn sm icon="folder-plus" onClick={() => app.set({ onbAddedFolder: true, onbProjects: ["api"] })}>Add a folder…</Btn></div>}
                </div>
              </div>
            )}
          </div>
          {blocked ? <div className="onb-problem" role="alert"><Icon name="circle-alert" size={16} /><div><b>QualityLayer can’t be installed in this folder</b><p>It has to be inside your home folder, and <code>QUALITYLAYER_HOME</code> points to <code>/private/tmp/ql-home</code>. Unset it or point it inside <code>~</code>, then check again.</p></div></div> : null}
          {s.onbInstallFailed ? <div className="onb-problem" role="alert"><Icon name="circle-alert" size={16} /><div><b>{damaged ? "Setup couldn’t finish: a download was damaged" : "Setup couldn’t finish: a download timed out"}</b><p>{damaged ? "Your projects and settings are kept. Nothing from it was installed. Try again to download it fresh." : "Your projects and settings are kept. Check your connection, then try again."}</p><details className="onb-details"><summary><Icon name="chevron-right" size={12} />Details</summary><div className="onb-cmd"><code title={failRaw}>{failRaw}</code><Btn sm quiet icon="copy" onClick={() => app.toast("Copied")}>Copy</Btn></div></details></div></div> : null}
          <div className={"onb-ft onb-ft-sticky" + (working ? " onb-ft-prog" : "") + (s.onbInstallFailed ? " failed" : "")}>
            {/* Before it starts: what it downloads, measured on Apple silicon; the App says its own platform's. */}
            {working ? <ProgressFooter n={n} failed={s.onbInstallFailed} done={s.onbInstallDone} />
              : blocked ? null : <span className="onb-ft-lines">{machine ? <span className="onb-ft-note">{!ready ? (Object.values(agents).every((v) => v === "missing") ? "Install an agent to start a task." : "Sign in to an agent to start a task.") : !path || badPath ? "Choose a project to start a task." : ""}</span>
              : !ready && !limited ? <span className="onb-ft-note">{signInLater ? "You can sign in to an agent later." : "You can install an agent later."}</span> : null}{condition === "upgraded" ? null : <span className="onb-ft-note onb-download" data-testid="setup-download"><Icon name="download" size={13} />Security checks: 133 MB download, 483 MB on disk</span>}</span>}
            <span className="sp" />
            {s.onbInstallFailed ? <Btn pri icon="rotate-cw" onClick={retry}>Try again</Btn>
              : busy ? <button type="button" className="btn pri" disabled aria-busy="true"><Icon name="loader-circle" size={14} className="onb-spin" />{s.onbInstallDone ? "Opening…" : "Setting up…"}</button>
              : blocked ? <Btn pri icon="rotate-cw" onClick={() => app.set({ onbHomeFixed: true })}>Check again</Btn>
              : machine ? <><Btn pri={!startable} onClick={open}>Open QualityLayer</Btn><Btn pri={!!startable} disabled={!startable} onClick={() => app.toast("New task opens on mac-mini in " + path + " with " + ready.name)}>Start a task</Btn></>
              : QL.licenceOf(app).id === "trial-ended" ? <><Btn onClick={open}>Open QualityLayer</Btn><QL.LicenceAct app={app} act={{ words: "Choose a plan", to: "plans" }} pri /></>
              : <Btn pri onClick={open}>Open QualityLayer</Btn>}
          </div>
        </div>
      </div>
    );
  }


  /** Requests a first task can start from; a click puts one in the command. */
  const IDEAS = [
    "the export API needs a rate limit per key",
    "the invoice PDF cuts off long customer names",
    "add a CSV export to the reports page",
  ];

  /** How a task runs: four parts drawn as the task page's marks would, played once in sequence on first landing.
      Each part names its real steps on hover and to assistive technology. */
  function FlowRow({ play }) {
    return (
      <ol className="flow" data-play={play ? "1" : undefined} aria-label="How a planned change runs">
        <i className="flow-line" aria-hidden="true"><i className="flow-fill" /></i>
        {FLOW.map((n, i) => (
          <li key={n.id} className={"flow-n" + (n.you ? " you" : "") + (n.agents ? " agents" : "")} style={{ "--i": i }} title={n.steps}>
            <span className="flow-ic" aria-hidden="true"><Icon name={n.icon} size={18} />{n.you ? <span className="flow-you"><Icon name="user-round" size={10} /></span> : null}</span>
            <b>{n.label}</b>
            <small>{n.who}</small>
            <span className="sr">: {n.steps}</span>
          </li>
        ))}
      </ol>
    );
  }

  /** Before the first task the sidebar is the App's full one (src/ui/Sidebar.tsx): search, its places, Projects
      with its "No projects yet" card (one default Add a project button), and the foot with the account, Usage and the Bug / idea control
      (the welcome page's Start your first task is the one filled button). */
  function Sidebar({ app }) {
    const { s } = app;
    const leave = (view) => { app.set({ onb: null }); app.go({ view }); };
    return (
      <aside className="nav onb-nav-full" aria-label="Tasks" style={{ width: 232 }}>
        <div className="nav-in">
          <div className="nav-top">
            <QL.IconBtn icon="panel-left" label="Hide the task list" side="right" onClick={() => {}} />
            <span className="row" style={{ padding: "0 2px", gap: 6, minWidth: 0, flex: 1 }}><Logo /><span className="wm">QualityLayer</span></span>
            <button type="button" className="btn sm" aria-label="New task" data-tip="New task" data-tip-side="left" style={{ height: 28, padding: "0 6px", gap: 3, flex: "none" }} onClick={() => openSharedTask(app)}><Icon name="plus" size={13} />New</button>
          </div>
          <button type="button" className="nav-search" onClick={() => app.set({ search: true })} aria-label="Search tasks, projects, files and actions · ⌘K">
            <Icon name="search" size={14} /><span>Search</span><kbd>⌘K</kbd>
          </button>
          <button type="button" className="nav-place on" aria-current="page"><Icon name="house" size={16} /><span className="t">Home</span></button>
          {!window.QL_LOCAL_FIRST ? <button type="button" className="nav-place" onClick={() => leave("team")}><Icon name="users" size={16} /><span className="t">Team</span></button> : null}
          {/* Board as in src/ui/sidebar-status-groups.tsx; Product joins it with MakeKit installed. */}
          <button type="button" className="nav-place" title="Board · Prioritize ideas and track delivery" onClick={() => leave("board")}><Icon name="columns-3" size={16} /><span className="t">Board</span></button>
          <button type="button" className="nav-place" onClick={() => leave("artifacts")}><Icon name="shapes" size={16} /><span className="t">Artifacts</span></button>
          <div className="lh">
            <h2 className="pj-label">Projects</h2>
            <QL.IconBtn icon="sliders-horizontal" label="View options" side="left" sm onClick={() => {}} />
            <QL.IconBtn icon="folder-plus" label="Add a project" side="left" sm onClick={() => {}} />
          </div>
          <div className="nav-scroll">
            <div className="onb-noproj">
              <Icon name="folder-plus" className="onb-noproj-ic" />
              <b>No projects yet</b>
              <p title="A project is a repository on this computer. Add one, or start a task with your agent inside a repository and it shows up here.">A repository on this computer.</p>
              {/* The welcome page's Start your first task is the one filled button; this is the default outline button. */}
              <Btn sm onClick={() => {}}>Add a project</Btn>
            </div>
          </div>
          <div className="nav-foot">
            <QL.LicenceLine app={app} />
            {/* The two-row foot of the sidebar (UI review, SHELL-01): the avatar carries the name as its tooltip and the gauges sit beside it. */}
            <div className="foot-id">
              <div style={{ position: "relative" }}><button type="button" className="me team-upgrade-account" title={QL.data.me.name + " · " + QL.licenceOf(app).plan} aria-label="Account"><span className="av">{QL.data.me.initials}</span></button></div>
              {QL.UsageFoot ? <QL.UsageFoot app={app} /> : null}
            </div>
            <div className="foot-row">
              <QL.IconBtn icon="settings" label="Settings" side="right" onClick={() => leave("settings")} />
              <QL.IconBtn icon="book-open" label="Docs" side="top" onClick={() => {}} />
              <QL.IconBtn icon={s.theme === "dark" ? "sun" : "moon"} label={s.theme === "dark" ? "Light theme" : "Dark theme"} side="top" onClick={() => app.set({ theme: s.theme === "dark" ? "light" : "dark" })} />
              <span className="sp" />
              <button type="button" className="proposal-report-inline" title="Report a bug or suggest an improvement" onClick={() => app.set({ dialog: "feedback" })}>
                <Icon name="message-square-plus" size={16} /><span>Bug / idea</span>
              </button>
            </div>
          </div>
        </div>
      </aside>
    );
  }

  /** The quiet hint under the flow: the App is optional. The two place rows ("Answer questions in", "Approve in")
      live in Settings › Workflow; first-run Home keeps one quiet link to them, so the first screen has one action
      (decided 19 December 2026). */
  function StayInAgent({ app }) {
    return (
      <section className="sia" id="stay-in-agent" data-screen-label="Stay in your agent" aria-labelledby="sia-h">
        <h2 id="sia-h" className="sia-h"><Icon name="square-terminal" size={15} className="sia-ic" />Or stay in your agent</h2>
        <p className="sia-l">Say “Using QualityLayer, plan …” in Claude Code, Codex or another agent.</p>
        <p className="sia-links">
          <button type="button" className="lnk sia-go" data-testid="first-places" onClick={() => { app.set({ onb: null }); app.go({ view: "settings", tab: "workflow" }); }}><Icon name="sliders-horizontal" size={12} />Where you answer and approve · Settings</button>
          <button type="button" className="lnk sia-go" onClick={() => app.toast("Opens the docs guide: Work only in your agent")}>Work only in your agent<Icon name="external-link" size={12} /></button>
        </p>
      </section>
    );
  }

  /** Home before the first task: one sentence, one action, the three steps of a task, and the tour, which
      starts only from Show me around (never on its own over the person's first Home). Until an agent is signed
      in, the one action is "Sign in to <agent>" (or "Set up an agent" when none is installed), which opens
      Setup; "Start your first task" takes its place once one is. */
  function First({ app }) {
    const { s } = app;
    const [enter] = useState(!s.onbEntered);
    useEffect(() => { if (!s.onbEntered) app.set({ onbEntered: true }); }, []);
    const total = stopsFor(app).length;
    const paused = Number.isInteger(s.onbPaused) && s.onbPaused > 0 && s.onbPaused < total;
    const noAgent = s.onbCondition === "no-agent";
    // While the agents' check (sign-ins included) runs, the main action waits in its place.
    const checking = s.onbCondition === "checking";
    const signInFailed = s.onbCondition === "sign-in-failed";
    const checkFailed = s.onbCondition === "check-failed";
    const signedOut = s.onbCondition === "not-signed" || signInFailed;
    const name = (s.onbName || "").trim().split(/\s+/)[0];
    return (
      <div className="onb first">
        <Sidebar app={app} />
        <main className="onb-main fr" aria-labelledby="onb-first-h">
          <div className="fr-in" key={s.onbReplay || 0} data-enter={enter ? "1" : undefined}>
            <Logo className="fr-mark" />
            <h1 id="onb-first-h">{name ? "Welcome, " + name : "Welcome to QualityLayer"}</h1>
            <p className="fr-lead">Chat with your agent, or plan a change before it builds.</p>
            <div className="fr-acts">
              {checking ? <button type="button" className="btn pri lg fr-start" data-testid="first-checking" disabled aria-busy="true"><Icon name="loader-circle" size={14} className="onb-spin" />Checking your agents…</button>
                : signedOut ? <Btn pri lg icon="log-in" className="fr-start" data-testid="first-sign-in" onClick={() => app.set({ onb: "setup", onbCondition: "not-signed" })}>Sign in to Claude Code</Btn>
                : noAgent ? <Btn pri lg icon="download" className="fr-start" data-testid="first-set-up" onClick={() => app.set({ onb: "setup", onbCondition: "no-agent" })}>Set up an agent</Btn>
                : <Btn pri lg className="fr-start" onClick={() => openSharedTask(app)}>Start your first task</Btn>}
              <Btn lg quiet className="fr-tour" onClick={() => beginTour(app, paused ? s.onbPaused : 0)}>{paused ? "Continue the tour · " + (s.onbPaused + 1) + " of " + total : "Show me around"}</Btn>
            </div>
            {/* Each problem in its own words, with its move: the sign-in terminal that couldn't open, or a check that couldn't finish. */}
            {signInFailed ? <p className="fr-note" role="alert">The sign-in terminal couldn’t open here.<button type="button" className="lnk" onClick={() => app.set({ onb: "setup", onbCondition: "not-signed" })}>Sign in from Setup</button></p> : null}
            {checkFailed ? <p className="fr-note" role="alert">Your agents couldn’t be checked.<button type="button" className="lnk" onClick={() => app.set({ onbCondition: "ready" })}>Check again</button></p> : null}
            {s.onbCopyError ? <p className="fr-note" role="alert">{s.onbCopyError}</p> : null}
            {s.onbStartError ? <p className="fr-note" role="alert">Could not keep your request for the tour. Start a task to keep it, or try again.</p> : null}
            <FlowRow play={enter} />
            <StayInAgent app={app} />
          </div>
        </main>
      </div>
    );
  }

  /* ── Celebration: confetti from the Start button (Full), or a small sparkle around it (gentle). It plays once,
     draws on its own canvas or spans above the App, and removes itself; nothing loops. ── */
  function celebrate(root, button, mode) {
    // From the Start button on first-run Home, else the sidebar's New task, else the middle of the window.
    const r0 = root.getBoundingClientRect();
    const b = button ? button.getBoundingClientRect() : { left: r0.left + r0.width / 2 - 60, top: r0.top + r0.height * 0.45, width: 120, height: 36 };
    const x = b.left - r0.left + b.width / 2, y = b.top - r0.top + b.height / 2;
    const css = getComputedStyle(root);
    const colors = ["--accent", "--amber", "--check", "--accent", "--amber", "--bstrong"].map((v) => css.getPropertyValue(v).trim()).filter(Boolean);
    const layer = document.createElement("div");
    layer.className = "onb-fx";
    layer.setAttribute("aria-hidden", "true");
    root.appendChild(layer);
    // The button answers first: one ring that opens and fades.
    if (button) button.animate([{ boxShadow: "0 0 0 0 " + (css.getPropertyValue("--accent-line").trim() || colors[0]) }, { boxShadow: "0 0 0 10px transparent" }], { duration: mode === "gentle" ? 420 : 520, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
    if (mode === "gentle") {
      const n = 12, rx = b.width / 2 + 18, ry = b.height / 2 + 16;
      const done = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2, s = document.createElement("i");
        s.className = "onb-spark";
        s.style.left = x + Math.cos(a) * rx + "px";
        s.style.top = y + Math.sin(a) * ry + "px";
        s.style.background = colors[i % 3];
        s.style.setProperty("--k", (i % 2 ? 0.7 : 1).toString());
        layer.appendChild(s);
        const dx = Math.cos(a) * 6, dy = Math.sin(a) * 6;
        done.push(s.animate([
          { transform: "translate(-50%, -50%) scale(0)", opacity: 0 },
          { transform: "translate(-50%, -50%) scale(1)", opacity: 1, offset: 0.4 },
          { transform: "translate(calc(-50% + " + dx + "px), calc(-50% + " + dy + "px)) scale(0.3)", opacity: 0 },
        ], { duration: 700, delay: i * 28, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" }).finished);
      }
      Promise.all(done).finally(() => layer.remove());
      return;
    }
    const canvas = document.createElement("canvas"), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = r0.width, H = r0.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
    layer.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    const count = Math.round(Math.min(150, Math.max(90, W / 10)));
    const bits = Array.from({ length: count }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * (Math.PI * 0.62), speed = 0.55 + Math.random() * 0.6;
      return { x: x + (Math.random() - 0.5) * b.width * 0.6, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.018, flip: Math.random() * Math.PI, vf: 0.008 + Math.random() * 0.01, w: 5 + Math.random() * 4, h: 8 + Math.random() * 6, round: i % 4 === 0, color: colors[i % colors.length] };
    });
    const LIFE = 1900, FADE = 1350, G = 0.0016;
    let start = 0, last = 0;
    const frame = (t) => {
      if (!start) start = last = t;
      const dt = Math.min(32, t - last), age = t - start;
      last = t;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      const alpha = age < FADE ? 1 : Math.max(0, 1 - (age - FADE) / (LIFE - FADE));
      for (const p of bits) {
        p.vy += G * dt;
        const drag = Math.pow(0.9985, dt);
        p.vx *= drag; p.vy *= drag;
        p.x += p.vx * dt; p.y += p.vy * dt;
        p.r += p.vr * dt; p.flip += p.vf * dt;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.scale(1, Math.cos(p.flip));
        ctx.fillStyle = p.color;
        if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2); ctx.fill(); }
        else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (age < LIFE && !document.hidden) requestAnimationFrame(frame);
      else layer.remove();
    };
    requestAnimationFrame(frame);
  }

  /** The tour over the real shell: a ring around one part and a card that names it in one sentence. Between stops
      the card's words fade out, the scrim dips while the page underneath changes, then the ring and card glide to
      the new part together and the new words fade in. Gentle motion keeps the fades and drops the glide. */
  function Tour({ app }) {
    const { s } = app;
    const stops = stopsFor(app);
    const [box, setBox] = useState(null), tip = useRef(null), next = useRef(null), lastDialog = useRef(s.agentDialog), lastStop = useRef(-1);
    const [phase, setPhase] = useState("rest"), timer = useRef(0), scrolledFor = useRef(-1);
    const i = Math.min(s.onbStop || 0, stops.length - 1), stop = stops[i];
    const shown = box?.stop || stop, shownIndex = box?.index ?? i, pending = box?.index !== i;
    const mode = motionOf(s), M = MOTION[mode];
    useEffect(() => () => clearTimeout(timer.current), []);
    /** Fade the words, then change the page; Done fades the whole tour, then celebrates on Home. */
    const goTo = (to) => {
      if (phase !== "rest" || pending || to === i || to < 0) return;
      clearTimeout(timer.current);
      if (to >= stops.length) {
        setPhase("out");
        timer.current = setTimeout(() => returnFromTour(app, false, { celebrate: true }), M.out);
        return;
      }
      setPhase("leave");
      timer.current = setTimeout(() => { setPhase("rest"); app.set({ onbStop: to }); }, M.leave);
    };
    const skip = (paused) => {
      if (phase === "out") return;
      setPhase("out");
      timer.current = setTimeout(() => returnFromTour(app, false, { paused: paused ? i : null }), M.out);
    };
    useEffect(() => {
      app.set({ pop: null, dialog: null, agentDialog: null, reading: false, full: false });
      if (stop.enter) return stop.enter(app);
      if (["home", "team", "artifacts"].includes(stop.place)) { app.go({ view: stop.place }); if (stop.place === "home") app.set({ run: null }); }
      else if (stop.place === "sidebar" || stop.place === "settings") { app.go({ view: "home" }); app.set({ navOpen: true, run: null }); }
      else if (stop.place === "new-task") { app.go({ view: "home" }); app.set({ pop: "new", newProject: null }); }
      else if (stop.place === "artifact-sharing") {
        const artifact = s.lib.find(row => row.name === "app-model");
        if (artifact) QL.openLibrary(app, artifact);
      }
      else if (stop.place === "discuss") { app.setMoment("discuss-q", true); app.go({ view: "task", step: "discuss" }); app.set({ navOpen: false }); }
      else if (stop.place === "verify") { app.setMoment("verify-work", true); app.go({ view: "task", step: "verify" }); app.set({ navOpen: false }); }
      else if (stop.place === "review") { app.setMoment("review", true); app.go({ view: "task", step: "review" }); app.set({ navOpen: false, railOpen: false }); }
      else if (["plan", "build"].includes(stop.place)) {
        app.setMoment("plan-approve", true); app.go({ view: "task", step: "plan" });
        // The Plan stop rings the Plan's heading and its approval together, so the sidebar stays closed beside it.
        app.set({ run: null, navOpen: false, railOpen: stop.place !== "plan" && window.innerWidth >= 900 });
        if (stop.place === "build") app.set({ agentDialog: "build" });
      } else if (["conversation", "terminal", "files", "feedback", "report"].includes(stop.place)) {
        // The build as it runs: one running example session stays put while the stops move between its tabs, and
        // each stop draws the real state behind the scrim (the conversation, the terminal view, Files, Feedback).
        app.setMoment("now", true); app.go({ view: "task", step: "implement" });
        if (!s.run || s.run.id !== "onboarding-example") app.startRun({ id: "onboarding-example", agent: "claude", title: QL.data.task.title, state: "running", perm: "own", folded: false });
        app.set({ railOpen: stop.place !== "report" || window.innerWidth >= 900, navOpen: stop.place === "report" && window.innerWidth >= 900, railTab: { files: "files", }[stop.place] || "agent", agentView: stop.place === "terminal" ? "terminal" : "conversation", dialog: stop.place === "report" ? "feedback" : null });
      }
    }, [i]);
    // The sidebars and Agent view each stop needs, held while the stop is shown (the App's own route change resets
    // the sidebars when the view changes, so this runs after it).
    useEffect(() => {
      const want = ({
        discuss: { navOpen: false }, verify: { navOpen: false }, build: { navOpen: false }, share: { navOpen: false },
        plan: { navOpen: false, railOpen: false }, review: { navOpen: false, railOpen: false },
        conversation: { navOpen: false, railOpen: true, railTab: "agent", agentView: "conversation" },
        terminal: { navOpen: false, railOpen: true, railTab: "agent", agentView: "terminal" },
        files: { navOpen: false, railOpen: true, railTab: "files" },
        feedback: { navOpen: false, railOpen: true, railTab: "agent", agentView: "conversation" },
        report: { navOpen: window.innerWidth >= 900, railOpen: window.innerWidth >= 900, railTab: "agent" },
        sidebar: { navOpen: true },
      })[stop.place];
      if (!want) return;
      const patch = {};
      for (const key in want) if (s[key] !== want[key]) patch[key] = want[key];
      if (Object.keys(patch).length) app.set(patch);
    }, [i, s.route.view, s.route.step, s.navOpen, s.railOpen, s.railTab, s.agentView]);
    useEffect(() => {
      const previousDialog = lastDialog.current;
      lastDialog.current = s.agentDialog;
      if (lastStop.current !== i) { lastStop.current = i; return; }
      if (stop.place === "plan" && s.agentDialog === "build") app.set({ onbStop: i + 1 });
      if (stop.place === "build" && previousDialog === "build" && s.run && !s.agentDialog) app.set({ onbStop: i + 1 });
    }, [s.agentDialog, s.run, i]);
    useLayoutEffect(() => {
      let gone = false, frame = 0;
      const measure = () => {
        const root = app.rootRef.current;
        if (!root || !stop) return;
        const step = ({ discuss: "discuss", plan: "plan", build: "plan", share: "plan", conversation: "implement", terminal: "implement", files: "implement", feedback: "implement", report: "implement", verify: "verify", review: "review" })[stop.place];
        if (step && (s.route.view !== "task" || s.route.step !== step)) return;
        if (stop.place === "sidebar" && s.route.view !== "home") return;
        const r0 = root.getBoundingClientRect();
        // The ring frames the whole unit. A unit outside its scrolling page is brought into view once per stop
        // (its top under the header when it is taller than the page), and the ring takes its visible part.
        const main = root.querySelector(stop.sel);
        if (!main) return;
        const scroller = (() => { for (let n = main.parentElement; n && n !== root; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight) return n; } return null; })();
        if (scroller && scrolledFor.current !== i) {
          scrolledFor.current = i;
          const sr = scroller.getBoundingClientRect(), er = main.getBoundingClientRect();
          const delta = er.top < sr.top || er.height > sr.height - 24 ? er.top - sr.top - 12 : er.bottom > sr.bottom ? er.bottom - sr.bottom + 12 : 0;
          if (Math.abs(delta) > 1) { scroller.scrollTop += delta; return; }
        }
        const view = scroller ? scroller.getBoundingClientRect() : r0;
        const clip = (b) => ({ left: Math.max(b.left, view.left), top: Math.max(b.top, view.top), right: Math.min(b.right, view.right), bottom: Math.min(b.bottom, view.bottom), width: b.width, height: b.height });
        const shown = [clip(main.getBoundingClientRect())].concat(stop.also ? [root.querySelector(stop.also)].filter(Boolean).map((e) => e.getBoundingClientRect()) : [])
          .filter((b) => b.width > 0 && b.height > 0 && b.bottom > r0.top && b.top < r0.bottom && b.bottom > b.top);
        const r = shown.length ? { left: Math.min(...shown.map((b) => b.left)), top: Math.min(...shown.map((b) => b.top)), right: Math.max(...shown.map((b) => b.right)), bottom: Math.max(...shown.map((b) => b.bottom)) } : null;
        if (!r) return;
        const rect = r;
        const l = Math.max(r0.left + 6, rect.left), t = Math.max(r0.top + 6, rect.top);
        const rr = Math.min(r0.right - 6, rect.right), b = Math.min(r0.bottom - 6, rect.bottom);
        setBox((old) => {
          const next = { index: i, stop, x: l - r0.left - 4, y: t - r0.top - 4, w: Math.max(1, rr - l + 8), h: Math.max(1, b - t + 8), W: r0.width, H: r0.height, ready: true, cardH: old?.index === i && tip.current ? tip.current.getBoundingClientRect().height : 0 };
          return old && ["index", "x", "y", "w", "h", "W", "H", "cardH"].every((key) => old[key] === next[key]) ? old : next;
        });
      };
      const schedule = () => { if (!gone && !frame) frame = requestAnimationFrame(() => { frame = 0; measure(); }); };
      const changes = new MutationObserver((records) => { if (records.some((record) => !record.target.closest?.(".onb-tour"))) schedule(); });
      changes.observe(app.rootRef.current, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-current", "data-state"] });
      const resize = new ResizeObserver(schedule);
      resize.observe(app.rootRef.current);
      window.addEventListener("resize", schedule);
      window.addEventListener("scroll", schedule, true);
      document.addEventListener("animationend", schedule, true);
      measure();
      return () => { gone = true; cancelAnimationFrame(frame); changes.disconnect(); resize.disconnect(); window.removeEventListener("resize", schedule); window.removeEventListener("scroll", schedule, true); document.removeEventListener("animationend", schedule, true); };
    }, [i, app.width, s.route.step, s.route.view, s.agentDialog]);
    useLayoutEffect(() => {
      if (box?.index !== i || box.cardH || !tip.current) return;
      const root = app.rootRef.current, target = root.querySelector(box.stop.sel);
      const r0 = root.getBoundingClientRect(), r = target?.getBoundingClientRect();
      setBox({ ...box, ...(box.stop.place === "build" && r ? { x: Math.max(6, r.left - r0.left) - 4, y: Math.max(6, r.top - r0.top) - 4, w: r.width + 8, h: r.height + 8 } : {}), cardH: tip.current.getBoundingClientRect().height });
    }, [box, i]);
    useEffect(() => {
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); skip(true); return; }
        if (e.target.closest("input, textarea, select, [contenteditable=true], .tw")) return;
        if (e.key === "ArrowRight") { e.preventDefault(); e.stopPropagation(); goTo(i + 1); }
        else if (e.key === "ArrowLeft" && i > 0) { e.preventDefault(); e.stopPropagation(); goTo(i - 1); }
      };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    });
    // The card's Next holds the focus, also after a dialog behind it focuses its own field or close button.
    useEffect(() => {
      if (pending) return;
      next.current && next.current.focus({ preventScroll: true });
      const again = setTimeout(() => next.current && next.current.focus({ preventScroll: true }), 80);
      return () => clearTimeout(again);
    }, [i, pending]);
    if (!stop || !box) return null;
    // The card goes below the ring, else above it, else beside it, else over its top right corner. Beside a dialog
    // (Start the build) it sits to its left, and the dialog makes room. A stop may ask for its right first,
    // under its right end ("end", clear of text that starts at the left) or inside its empty lower right
    // corner ("inside", the Board), as src/ui/tour/geometry.ts places it.
    const cardW = Math.min(328, box.W - 24), cardH = box.cardH, gap = 14;
    const clampX = (x) => Math.max(12, Math.min(x, box.W - cardW - 12));
    const clampY = (y) => Math.max(12, Math.min(y, box.H - cardH - 12));
    const endX = clampX(box.x + box.w - cardW);
    let left, top;
    if (shown.place === "build" && box.x - gap - cardW >= 12) { left = box.x - gap - cardW; top = clampY(box.y + 24); }
    else if (shown.card === "inside") { left = clampX(endX - 12); top = clampY(box.y + box.h - cardH - 12); }
    else if (shown.card === "end" && box.y + box.h + gap + cardH < box.H) { left = endX; top = box.y + box.h + gap; }
    else if (shown.card === "right" && box.x + box.w + gap + cardW < box.W) { left = box.x + box.w + gap; top = clampY(box.y + 24); }
    else if (box.y + box.h + gap + cardH < box.H) { left = clampX(box.x); top = box.y + box.h + gap; }
    else if (box.y - gap - cardH > 0) { left = clampX(box.x); top = box.y - gap - cardH; }
    else if (box.x + box.w + gap + cardW < box.W) { left = box.x + box.w + gap; top = clampY(box.y + 24); }
    else if (box.x - gap - cardW > 0) { left = box.x - gap - cardW; top = clampY(box.y + 24); }
    // Nowhere free: take the roomiest side and overlap only the unit's edge there, never its top (where its
    // heading and actions are).
    else if (box.H - (box.y + box.h) >= box.W - (box.x + box.w) && box.H - (box.y + box.h) >= box.x) { left = clampX(box.x); top = clampY(box.y + box.h + gap); }
    else if (box.W - (box.x + box.w) >= box.x) { left = Math.max(12, box.W - cardW - 12); top = clampY(box.y + 24); }
    else { left = 12; top = clampY(box.y + 24); }
    const node = shown, last = shownIndex + 1 >= stops.length;
    const busy = pending || phase !== "rest";
    return (
      <div className="onb-tour" id={QL.OnboardingTourLength ? "tour-preview" : undefined} data-screen-label={QL.OnboardingTourLength ? "Show me around: Short or Full" : undefined} data-place={shown.place} data-to={stop.place} data-phase={phase === "out" ? "out" : busy ? "swap" : "rest"} aria-busy={busy} data-testid="new-user-tour" data-target-ready={!busy && box.ready ? "true" : "false"}>
        <div className="onb-ring" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}><i className="onb-ring-edge" key={shownIndex} /></div>
        <div ref={tip} className="onb-tip" role="dialog" aria-labelledby="onb-tip-h" aria-describedby="onb-tip-tx" style={{ left, top, width: cardW, visibility: !box.cardH ? "hidden" : undefined }}>
          <div className="onb-tip-body" key={shownIndex} aria-live="polite">
            <p className="onb-tip-hd">
              <span className={"onb-tip-ic" + (node.you ? " you" : "") + (node.agents ? " agents" : "")} aria-hidden="true"><Icon name={node.icon} size={16} /></span>
              <b id="onb-tip-h">{node.label}</b>
              {node.you ? <span className="onb-tip-you"><Icon name="user-round" size={12} />You approve</span> : null}
            </p>
            <p className="onb-tip-tx" id="onb-tip-tx">{shown.text}</p>
          </div>
          {QL.OnboardingTourLength ? <QL.OnboardingTourLength app={app} busy={busy} /> : null}
          <span className="onb-dots" role="group" aria-label={"Stop " + (shownIndex + 1) + " of " + stops.length}>
            {stops.map((st, j) => <button key={st.id} type="button" className={j === shownIndex ? "on" : j < shownIndex ? "seen" : ""} aria-label={"Go to " + st.label} aria-current={j === shownIndex ? "step" : undefined} onClick={() => j !== shownIndex && goTo(j)} />)}
          </span>
          <div className="acts">
            <Btn sm quiet className="onb-skip" onClick={() => skip(false)}>Skip tour</Btn>
            <span className="sp" />
            {shownIndex > 0 ? <Btn sm disabled={busy} onClick={() => goTo(i - 1)}>Back</Btn> : null}
            <button ref={next} type="button" className="btn pri sm" disabled={busy} onClick={() => goTo(i + 1)}>{last ? "Done" : "Next"}</button>
          </div>
        </div>
      </div>
    );
  }

  function Recovery({ app, kind }) {
    const { s } = app;
    const interrupted = kind === "tour-return";
    const [checking, setChecking] = useState(false), [failed, setFailed] = useState(false);
    const retry = () => { setChecking(true); setTimeout(() => { setChecking(false); setFailed(true); }, 500); };
    return <div className="onb" role="dialog" aria-labelledby="onb-recovery-h"><div className="onb-card">
      <h2 id="onb-recovery-h">{interrupted ? "Your view and draft are kept" : "Opening the QualityLayer App"}</h2>
      <p className="onb-p">{interrupted ? "Continue the local tour where you paused, or return to exactly where you started." : "An opening was requested. If the App did not open, you can keep working in this browser."}</p>
      {checking ? <p role="status">Checking…</p> : null}
      {failed ? <p role="alert">The check could not finish. Your input is kept; you can try again.</p> : null}
      {s.onbReturnError && interrupted ? <p role="alert">Could not return yet. Nothing was discarded. Retry when this browser can save the choice.</p> : null}
      <div className="onb-ft">
        {interrupted ? <><Btn onClick={() => app.set({ onb: "tour" })}>Continue tour</Btn><Btn pri onClick={() => returnFromTour(app, !!s.onbReturnError)}>{s.onbReturnError ? "Retry return" : "Return to my view"}</Btn></> : <><Btn onClick={retry}>Try opening again</Btn><Btn pri onClick={() => app.set({ onb: "first" })}>Open it here instead</Btn></>}
      </div>
    </div></div>;
  }

  /** Mirrors BrowserWelcome in src/ui/Handover.tsx: the first page in a browser when the agent's machine (a dev container, WSL, a server) has no App. */
  function BrowserWelcome({ app }) {
    const { s } = app;
    const keep = s.onbKeep !== false;
    const [failed, setFailed] = useState(false);
    return (
      <div className="onb" role="dialog" aria-labelledby="onb-browser-h">
        <div className="onb-card">
          <h2 id="onb-browser-h"><Logo />QualityLayer in this browser</h2>
          <p className="onb-p">QualityLayer runs in this browser for this computer.</p>
          <div className="onb-line">
            <span><b>Remember this browser</b><br /><small>Links open here for the next 30 days.</small></span>
            <span className="sp" />
            <QL.Switch on={keep} onChange={(v) => app.set({ onbKeep: v })} label="Remember this browser" />
          </div>
          {failed ? <p role="alert">Could not remember this browser. Try again, or turn Remember this browser off.</p> : null}
          <div className="onb-ft"><span className="sp" /><Btn pri onClick={() => { if (keep && s.onbCondition === "storage-blocked") setFailed(true); else app.set({ onb: "first" }); }}>Open QualityLayer</Btn></div>
        </div>
      </div>
    );
  }

  function Onboarding({ app }) {
    const step = app.s.onb;
    const previous = useRef(app.s), [host, setHost] = useState(null);
    if (step === "tour" && !tourSession) tourSession = { state: Object.assign({}, previous.current, { onb: previous.current.onb === "tour" ? null : previous.current.onb }) };
    if (!tourSession && step !== "tour-return") previous.current = app.s;
    useLayoutEffect(() => {
      setHost(document.querySelector(".pstrip"));
      const query = new URLSearchParams(window.QL_PREVIEW_QUERY ?? window.location.search), asked = query.get("new-user");
      const motion = ["full", "reduced"].includes(query.get("motion")) ? query.get("motion") : app.s.motion;
      app.set({ cm: "solo", onbPilot: query.get("from") === "pilot", motion });
      if (["first", "setup", "browser", "handover"].includes(asked)) app.set({ onb: asked, onbCondition: query.get("condition") || "ready", route: Object.assign({}, app.s.route, { view: "home" }) });
      // ?install=working|failed|done draws Setup frozen at that moment of its run.
      if (asked === "setup" && INSTALL_MOMENTS[query.get("install")]) app.set(INSTALL_MOMENTS[query.get("install")]);
      // The moment the tour ends: Home is already there, and the burst plays from its Start button.
      if (asked === "done") app.set({ onb: "first", onbEntered: true, onbCondition: query.get("condition") || "ready", route: Object.assign({}, app.s.route, { view: "home" }), onbCelebrate: Date.now() });
      if (asked === "tour") {
        beginTour(app, Math.max(0, STOPS.findIndex((stop) => stop.id === query.get("stop"))));
        // As in the App, the tour starts from Home before the first task, so Done returns there.
        if (tourSession) tourSession.state = Object.assign({}, tourSession.state, { onb: "first", onbEntered: true, onbCondition: query.get("condition") || "ready", route: Object.assign({}, tourSession.state.route, { view: "home" }) });
      }
      // Preview the browser-local revision contract without writing the viewer's real preferences.
      if (query.get("upgrade") === "legacy") {
        beginTour(app);
        if (tourSession) tourSession.state = Object.assign({}, tourSession.state, { onb: "first", onbEntered: true });
      } else if (query.get("upgrade") === "current") app.set({ onb: "first", onbEntered: true });
    }, []);
    // The end of the tour: once Home is back, one burst from its Start button (or the sidebar's New task).
    useEffect(() => {
      if (!app.s.onbCelebrate) return;
      const timer = setTimeout(() => {
        const root = app.rootRef.current;
        if (root) celebrate(root, root.querySelector(".fr-start") || root.querySelector(".nav [aria-label='New task']"), motionOf(app.s));
        app.set({ onbCelebrate: null });
      }, MOTION[motionOf(app.s)].out + 60);
      return () => clearTimeout(timer);
    }, [app.s.onbCelebrate]);
    // Follow system: the resolved motion follows the computer's setting live.
    const [, setSystem] = useState(0);
    useEffect(() => {
      const query = window.matchMedia && window.matchMedia(REDUCE_QUERY);
      if (!query) return;
      const changed = () => setSystem((n) => n + 1);
      query.addEventListener("change", changed);
      return () => query.removeEventListener("change", changed);
    }, []);
    const mode = motionOf(app.s);
    useLayoutEffect(() => { app.rootRef.current && app.rootRef.current.setAttribute("data-motion", mode); });
    useEffect(() => {
      if (app.s.onbLaunchReturn && app.s.pop !== "new") app.set({ onb: app.s.run ? null : "first", onbLaunchReturn: false });
    }, [app.s.onbLaunchReturn, app.s.pop, app.s.run]);
    const preview = (value) => {
      if (value === "tour") beginTour(app);
      else if (value === "done") { tourSession = null; app.set({ onb: "first", onbEntered: true, onbPaused: null, onbCelebrate: Date.now(), pop: null, dialog: null, run: null, route: Object.assign({}, app.s.route, { view: "home" }) }); }
      else if (value === "first") app.set({ onb: "first", onbEntered: false, onbReplay: (app.s.onbReplay || 0) + 1, onbCopyError: null });
      else if (value === "tour-return") { if (!tourSession) tourSession = { state: Object.assign({}, app.s) }; app.set({ onb: value }); }
      else app.set({ onb: value === "app" ? null : value, onbCopyError: null, onbInstallFailed: false });
    };
    const shownStep = step === "first" && app.s.onbCelebrate ? "done" : step;
    const replay = () => {
      if (step === "tour") { setTimeout(() => app.set({ onbStop: 0 })); return; }
      if (step === "first") app.set({ onbEntered: false, onbReplay: (app.s.onbReplay || 0) + 1 });
    };
    const celebrateAgain = () => { tourSession = null; app.set({ onb: "first", onbEntered: true, onbCelebrate: Date.now(), pop: null, dialog: null, run: null, route: Object.assign({}, app.s.route, { view: "home" }) }); };
    const stops = stopsFor(app);
    const controls = host && step && ReactDOM.createPortal(<div className="onb-review-bar">
      <span className="onb-demo-boundary">Example only: no agents start, nothing is sent.</span>
      <label>New-user preview <select aria-label="New-user preview" value={shownStep || "app"} onChange={(event) => preview(event.target.value)}>{[["app", "The App"], ["first", "Home before the first task"], ["setup", "Setup"], ["browser", "Browser welcome"], ["tour", "Tour"], ["done", "Tour done"], ["tour-return", "Interrupted tour"], ["handover", "Browser handover"]].map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>
      {step === "tour" ? <label>Stop <select aria-label="Tour stop" value={Math.min(app.s.onbStop || 0, stops.length - 1)} onChange={(event) => app.set({ onbStop: Number(event.target.value) })}>{stops.map((st, j) => <option key={st.id} value={j}>{j + 1 + " · " + st.label}</option>)}</select></label> : null}
      <label>Motion <select aria-label="Motion" value={app.s.motion || "system"} onChange={(event) => app.set({ motion: event.target.value })}><option value="system">Follow system ({systemReduces() ? "reduced" : "full"})</option><option value="full">Full</option><option value="reduced">Reduced</option></select></label>
      {step === "first" || step === "tour" ? <button type="button" onClick={replay}>Replay</button> : null}
      <button type="button" onClick={celebrateAgain}>Play the ending</button>
      <label>Condition <select aria-label="Preview condition" value={app.s.onbCondition || "ready"} onChange={(event) => app.set({ onbCondition: event.target.value, onbAgents: null, onbProjects: null, onbAddedFolder: false, onbHomeFixed: false, machineProject: undefined, onbStartError: false, onbCopyError: null, onbInstalling: false, onbInstallDone: false, onbProgress: 0, onbProgressFrozen: false, onbInstallFailed: false, onbInstallRetried: false })}>{[["ready", "Ready"], ["not-signed", "No agent signed in"], ["signing", "Signing in"], ["no-agent", "No agent installed"], ["checking", "Checking"], ["no-project", "No projects found"], ["install-error", "Setup fails (download)"], ["install-damaged", "Setup fails (damaged download)"], ["sign-in-failed", "Sign-in can't open"], ["check-failed", "Agents check fails"], ["home-outside", "Can't install here"], ["machine", "Another computer"], ["machine-bad-path", "Another computer · bad path"], ["limited-link", "Opened from qualitylayer serve"], ["project-error", "Project not added"], ["draft-blocked", "Draft storage blocked"], ["storage-blocked", "Return blocked"]].map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>
      {step === "setup" ? <label>Setting up <select aria-label="Setting up" value={installMoment(app.s)} onChange={(event) => app.set(INSTALL_MOMENTS[event.target.value])}>{[["rest", "At rest"], ["working", "Setting up"], ["failed", "Couldn’t finish"], ["done", "Opening"]].map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label> : null}
    </div>, host);
    const screen = step === "browser" ? <BrowserWelcome app={app} /> : step === "setup" ? <Setup app={app} /> : step === "first" ? <First app={app} /> : step === "tour" ? <Tour app={app} /> : ["tour-return", "handover"].includes(step) ? <Recovery key={step} app={app} kind={step} /> : null;
    return <>{screen}{controls}</>;
  }

  Object.assign(QL, { Onboarding, PromptsChoice, ONB_STOPS: STOPS, FlowRow, motionOf });
})();
