// Chat, the third kind of task: a conversation with the agent and no steps or approvals. The conversation is the
// task's page, without a task sidebar. Convert to task turns the Chat into a Feature or Bugfix task
// at the Plan, carrying its request, saved plan and artifacts. All output is illustrative and nothing is sent.

// Live agent sessions: the sidebar's live rows and task strip, the Chat's full-window terminal, New chat with the resume
// list, and the system notification. A row whose agent is live reads its state, task list and helpers from the agent's
// hooks; the Chat's terminal fills the window inside one framed pane. Illustrative: nothing runs, the data below stands
// in for hook events. A page opts in with QL_CHAT_PREVIEW (a Chat) or QL_SES_LIVE (a page whose sidebar shows live rows).
(function () {
  if (!window.QL_CHAT_PREVIEW && !window.QL_SES_LIVE) return;
  const QL = window.QL;
  const { Icon, Mark } = QL;
  const query = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
  const chatState = (app) => app.s.cvState || query.get("state") || window.QL_CONVERSATION_PREVIEW?.state || "working";

  // What each agent's hooks report, per task. `todo`: done · now · next, in the agent's own order.
  // New chat (below): `first` is the Chat this page opened on, `shown` the opened Chat drawn now (null: the first).
  // `opened` holds the Chats New chat opened, newest first.
  let first = null, shown = null;
  const opened = [];
  const shownFresh = () => shown;

  // The page's own Chat, in a given state (also drawn as the second row once a New chat is open).
  function billingLive(state) {
      const todo = [
        ["done", "Read the export query and its tests"],
        ["done", "Write a failing test for archived accounts"],
        [state === "ready" ? "done" : "now", "Include accounts archived during the period"],
        ["next", "Add the Archived on column"],
        ["next", "Run the report tests"],
      ];
      if (state === "permission" || state === "approval") return { state: "needs", mark: "you", line: "Needs you · run bun test?", todo, helpers: [] };
      if (state === "question") return { state: "needs", mark: "you", line: "Needs you · 2 questions", todo, helpers: [] };
      if (state === "ready") return { state: "ready", mark: "done", line: "Your turn · 2 min", todo, helpers: [] };
      if (state === "stopped") return { state: "stopped", mark: "open", line: "Stopped · Continue", todo, helpers: [] };
      return { state: "work", mark: "work", line: "Editing usage-export.ts", todo, helpers: [{ n: 1, kind: "Explore", model: "Sonnet 5.6" }] };
  }
  // A Chat opened from New chat: nothing reported yet but its state; a resumed one starts at your turn.
  function freshLive(state) {
    if (state === "ready") return { state: "ready", mark: "done", line: "Your turn · now", todo: [], helpers: [] };
    if (state === "stopped") return { state: "stopped", mark: "open", line: "Stopped · Continue", todo: [], helpers: [] };
    return { state: "work", mark: "work", line: "Thinking", todo: [], helpers: [] };
  }
  // A build whose agent stopped while its session still runs (terminal-attention.html?stopped=…). Lists say only
  // Stopped; red is for an error or an unfinished step, neutral for a stop the person's own message brought.
  const ASKED = ["asked", "answered"];
  const stoppedBuild = (asked) => ({ state: "stop", build: true, asked, mark: asked ? "open" : "halt", line: "Stopped", todo: [], helpers: [] });
  QL.STOPPED_BUILD = window.QL_STOPPED ? { asked: ASKED.includes(window.QL_STOPPED), sentence: ({
    early: "Codex stopped before this step was finished", error: "Codex stopped on an error: usage service unreachable",
    asked: "Codex stopped as you asked", answered: "Codex answered and stopped" }[window.QL_STOPPED] || "Codex stopped before this step was finished") + ". Send it a message to go on." } : null;
  const LIVE = {
    // The open task is a Chat only on a Chat page; elsewhere it keeps its workflow row.
    billing: (app) => {
      if (!QL.CHAT_TASK) return QL.STOPPED_BUILD && !app.s.resumed ? stoppedBuild(QL.STOPPED_BUILD.asked) : null;
      if (shownFresh()) return freshLive(chatState(app));
      return billingLive(chatState(app));
    },
    // On the attention page's Chat the queue's agent process ended mid-turn: Stopped early, red, nothing live under it.
    queue: () => window.QL_SES_NOTIFY ? { state: "stop", mark: "stop", line: "Stopped early · Continue", todo: [], helpers: [] } : ({
      state: "work", mark: "work", line: "Running bun test · 40 s",
      todo: [
        ["done", "Slice 1 · queue client and config"],
        ["done", "Slice 2 · dual-write new jobs"],
        ["done", "Slice 3 · drain the old queue"],
        ["now", "Slice 4 · jobs drain from the old queue"],
        ["next", "Slice 5 · retry and dead letters"],
        ["next", "Slice 6 · switch the readers"],
        ["next", "Slice 7 · remove the old client"],
        ["next", "Slice 8 · dashboards"],
        ["next", "Slice 9 · runbook"],
      ],
      helpers: [{ n: 2, kind: "general-purpose", model: "Sonnet 5.6" }],
    }),
    // Beside the open task, the other tone of the same stop.
    webhooks: () => QL.STOPPED_BUILD ? stoppedBuild(!QL.STOPPED_BUILD.asked) : ({
      state: "quiet", mark: "quiet", line: "Quiet 12 min",
      todo: [["done", "Sign each delivery"], ["now", "Retry with backoff"], ["next", "Replay from the dashboard"]],
      helpers: [],
    }),
    // Copilot's hooks carry no task list, so its row shows state only; nothing is guessed.
    "receipts-chat": () => ({ state: "ready", mark: "done", line: "Your turn · 4 min", todo: [], helpers: [] }),
    // A saved review: its agent's turn ended after the save; the review waits under Needs you.
    "usage-review": () => ({ state: "ready", mark: "done", line: "Your turn · now", todo: [], helpers: [] }),
  };

  QL.liveOf = (t, app) => {
    // The sidebar's other Chats (New chat, below) keep the state they had when you left them.
    if (first && t.id === first.id) return billingLive(first.cvState || presetState());
    const other = opened.find((c) => c.id === t.id);
    if (other) return freshLive(other.cvState);
    return LIVE[t.id] ? LIVE[t.id](app) : null;
  };

  const SHOWN = 5;
  const TONE = { work: "work", needs: "you", quiet: "quiet", ready: "done", stop: "stop" };

  /** The open list: done, current and next items; past five it keeps the current item in view and folds the rest. */
  function TodoList({ live, id }) {
    const [all, setAll] = React.useState(false);
    const now = Math.max(0, live.todo.findIndex(([s]) => s === "now"));
    const start = all || live.todo.length <= SHOWN ? 0 : Math.max(0, Math.min(now - 1, live.todo.length - SHOWN));
    const shown = all ? live.todo : live.todo.slice(start, start + SHOWN);
    const hidden = live.todo.length - shown.length;
    const markOf = (s) => s === "done" ? <Icon name="check" size={12} /> : s === "now" ? <Mark state={live.state === "work" ? "work" : "wait"} sm /> : <Icon name="circle" size={12} />;
    return (
      <div id={id} className="ses-open">
        <ol className="ses-todo">
          {shown.map(([s, text]) => (
            <li key={text} data-s={s}>{markOf(s)}<span title={text}>{text}</span><span className="sr">{s === "done" ? " (done)" : s === "now" ? " (in progress)" : ""}</span></li>
          ))}
        </ol>
        {hidden > 0 ? <button type="button" className="ses-more" onClick={() => setAll(true)}>{hidden} more</button> : null}
        {live.helpers.map((h) => (
          <p key={h.kind} className="ses-help" title={h.model}><Icon name="bot" size={12} /><span>{h.n} {h.n === 1 ? "helper" : "helpers"} · {h.kind}</span></p>
        ))}
      </div>
    );
  }

  // Under a live row: closed by default to one line, the agent's tasks as a strip of bars (one per task, drawn like
  // the steps' strip) with its count and helpers. A click opens the full list; another click closes it.
  function LiveCard({ live, t, app }) {
    // Closed by default; ?tasks=open previews the opened state.
    const [open, setOpen] = React.useState(query.get("tasks") === "open");
    // The toggle sits on the row's third line, centred on it, so a live row stays three lines high.
    const card = React.useRef(null);
    React.useLayoutEffect(() => {
      const el = card.current, row = el?.previousElementSibling, meta = row?.querySelector(".nav-meta");
      if (!el || !meta) return;
      const r = row.getBoundingClientRect(), m = meta.getBoundingClientRect();
      el.style.marginTop = (-(r.bottom - m.top) + (m.height - 20) / 2) + "px";
    });
    if (!live.todo.length && !live.helpers.length) return null;
    const done = live.todo.filter(([s]) => s === "done").length;
    const helpers = live.helpers.reduce((n, h) => n + h.n, 0);
    const words = (live.todo.length ? done + " of " + live.todo.length + " tasks done" : "") + (helpers ? (live.todo.length ? ", " : "") + helpers + (helpers === 1 ? " helper" : " helpers") : "");
    const listId = "live-list-" + t.id;
    return (
      <div ref={card} id={"live-" + t.id} className={"ses-card ses-" + live.state + (t.on ? " on" : "") + (open ? " open" : "") + ((app?.navWidth ?? 272) < 260 ? " narrow" : "")} data-screen-label={"Live session · " + t.title}>
        <button type="button" className="ses-sum" aria-expanded={open} aria-controls={listId} aria-label={(open ? "Hide" : "Show") + " tasks · " + words} title={open ? "Hide tasks" : "Show tasks"} onClick={() => setOpen(!open)}>
          {live.todo.length ? <Icon name="list-todo" size={12} /> : null}
          {live.todo.length ? <span className="tm-strip ses-strip" aria-hidden="true">{live.todo.map(([s], i) => <i key={i} data-s={s === "done" ? "past" : s} data-tone={s === "now" ? TONE[live.state] : undefined} />)}</span> : null}
          {live.todo.length ? <span className="ses-n">{done}/{live.todo.length}</span> : null}
          {helpers ? <span className="ses-bots"><Icon name="bot" size={12} />{helpers}</span> : null}
          <Icon name="chevron-down" size={12} />
        </button>
        {open ? <TodoList live={live} id={listId} /> : null}
      </div>
    );
  }
  QL.LiveCard = LiveCard;

  // The Chat's terminal at the window's full size, in today's terminal look (xterm.js, the App's colours).
  function SessionTerminal() {
    // The Chat's own state: Stop, Interrupt and Continue from the agent's menu change what the terminal shows.
    const state = window.__qlApp?.s?.cvState || presetState();
    const needs = state === "permission" || state === "approval";
    const stopped = state === "stopped", idle = state === "ready";
    // A terminal follows its newest output: start at the bottom, as the real view does.
    const scroller = React.useRef(null);
    const chat = shownFresh();
    React.useLayoutEffect(() => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; }, [needs, chat]);
    if (chat) return <FreshTerminal chat={chat} scroller={scroller} />;
    return (
      <div id="terminal-pane" className="claude-example ses-full" aria-label="Illustrative Claude Code session" data-screen-label="Terminal pane">
        <div className="claude-example-transcript" ref={scroller} tabIndex={0} aria-label="Terminal output">
          <header><pre>{"▐▛███▜▌\n▝▜█████▛▘\n  ▘▘ ▝▝"}</pre><div><b>Claude Code <span>v2.1.354</span></b><br/><span>Opus 5.6 · 1M context</span><br/><span>~/code/platform</span></div></header>
          <p className="cc-prompt">❯ Why does the usage export skip archived accounts?</p>
          <p><b>● Read</b> services/reports/usage-export.ts<br/><span className="cc-muted">  ⎿ Read 118 lines</span></p>
          <p><b>●</b> The export selects accounts with archived_at IS NULL. An account archived on the 20th<br/>  still used the product for 19 days, so the CSV undercounts the month.</p>
          <p className="cc-prompt">❯ Fix it, and keep a plan of what you change.</p>
          <p><b>● Bash</b>(qualitylayer chat plan save)<br/><span className="cc-muted">  ⎿ Saved chat-plan.md</span></p>
          <p><b>● Update Todos</b><br/>  <span className="cc-green">☒</span> Read the export query and its tests<br/>  <span className="cc-green">☒</span> Write a failing test for archived accounts<br/>  ☐ Include accounts archived during the period<br/>  ☐ Add the Archived on column<br/>  ☐ Run the report tests</p>
          <p><b>● Task</b>(Explore the export callers)<br/><span className="cc-muted">  ⎿ Done (6 tool uses · 18.2k tokens · 21s)</span></p>
          {needs ? <div className="ses-perm">
            <p><b>Bash command</b></p>
            <p>  bun test services/reports<br/><span className="cc-muted">  Run the report tests</span></p>
            <p>Do you want to proceed?</p>
            <p><span className="cc-blue">❯ 1. Yes</span><br/>  2. Yes, and don’t ask again for bun test commands in ~/code/platform<br/>  3. No, and tell Claude what to do differently <span className="cc-muted">(esc)</span></p>
          </div> : <p><b>● Update</b>(services/reports/usage-export.ts)<br/><span className="cc-muted">  ⎿ {stopped || idle ? "Interrupted · What should Claude do instead?" : "Writing…"}</span></p>}
          {stopped ? <p className="cc-muted">Claude Code ended. The Chat stays; Continue session in the agent’s menu continues it.</p> : null}
        </div>
        <div className="cc-ql"><b>QL ○ Chat</b><span>{needs ? "Waits for your answer" : stopped ? "Session ended" : "No steps · ask for a plan, slices or checks"}</span><small>d: Details</small></div>
        <div className="cc-input">❯ <span>Message Claude Code</span></div>
        <div className="cc-status"><span className="cc-cyan">platform</span> · <span className="cc-yellow">Opus 5.6 ⚡high</span><br/><span className="cc-blue">◔ 18% · 180K ctx</span> · <span className="cc-green">$0.84</span> · <span className="cc-purple">main</span></div>
        <div className="cc-help">? for shortcuts</div>
      </div>
    );
  }
  QL.SessionTerminal = SessionTerminal;

  /* ── New chat: the New task card with Chat fixed (agent.jsx TaskLaunchCard chat). Start chat opens the Chat in the
     view Settings › Agents › Default view names; its title is the message's first line until the agent names it.
     Under the card, sessions an agent already has in that project, started outside QualityLayer, resume as Chats. ── */
  const RESUMABLE = {
    platform: { all: 18, list: [
      { id: "r-nightly", agent: "claude", title: "Speed up the nightly reports job", name: "Nightly reports job", when: "2 h", n: 14, reply: "The job reads every account twice. One query with the period's usage joined in brings it from 11 minutes to 3." },
      { id: "r-cache", agent: "codex", title: "Cache the plan lookup in the gateway", name: "Plan lookup cache", when: "Yesterday", n: 31, reply: "The gateway now keeps each plan for 60 seconds and drops it when Finance changes the plan." },
      { id: "r-proration", agent: "claude", title: "Explain the proration rules for mid-cycle plan changes", name: "Proration on plan changes", when: "3 d", n: 8, reply: "An upgrade charges the rest of the cycle at the new price; a downgrade waits for the next cycle." },
      { id: "r-pdf", agent: "copilot", title: "Fix the flaky invoice PDF test", name: "Flaky invoice PDF test", when: "5 d", n: 6, reply: "The test compared timestamps in local time. It pins the clock now and passes 200 runs in a row." },
    ] },
    web: { all: 5, list: [
      { id: "r-settings", agent: "codex", title: "Tidy the settings page layout", name: "Settings page layout", when: "1 d", n: 9, reply: "The settings sections share one grid now, and the save bar stays at the bottom." },
    ] },
  };
  const firstLine = (text) => { const line = text.trim().split("\n")[0]; return line.length > 52 ? line.slice(0, 51).trimEnd() + "…" : line; };
  // The agent's short title for a new Chat, written after its first reply starts (illustrative).
  const titleOf = (text) => {
    if (/archived accounts/i.test(text)) return "Archived accounts in the usage export";
    const words = firstLine(text).replace(/[?.!…]+$/, "")
      .replace(/^(please|can you|could you|let's|lets)\s+/i, "")
      .replace(/^(how|why|what|where|when|which|who)\s+(do|does|did|is|are|can|should|would|will)\s+((i|we|you)\s+)?/i, "")
      .split(/\s+/).slice(0, 9);
    while (words.length > 1 && /^(the|a|an|of|into|to|in|for|and|on|with)$/i.test(words[words.length - 1])) words.pop();
    const title = words.join(" ");
    return title ? title.charAt(0).toUpperCase() + title.slice(1) : "New chat";
  };
  const presetState = () => query.get("state") || window.QL_CONVERSATION_PREVIEW?.state || "working";
  const clock = () => new Date().toTimeString().slice(0, 5);
  const T = QL.data.task;

  // Draw one Chat in the page; the Chat it leaves keeps its state and stays a row in the sidebar.
  function show(app, chat) {
    const leaving = shown || first;
    if (leaving) {leaving.cvState = app.s.cvState;leaving.agentView=app.s.agentView;}
    shown = chat;
    const c = chat || first;
    T.title = c.title; T.project = c.project; T.branch = c.branch; T.slug = c.taskId || c.id;
    QL.CHAT_TASK = true;
    app.set({ run:c.run || {id:c.id,nativeSession:c.resumed?.id || c.id,generation:1,agent:c.agent,model:c.model,phase:"chat",state:c.cvState === "stopped" ? "stopped" : "running"}, pop: null, cvState: c.cvState, agentView:c.agentView || "conversation", archived: false, chatArchived: false, chatArchiveAsk: false, chatInterruptRequested: false });
    app.openTask("billing");
  }
  QL.sesFresh = shownFresh;
  QL.sesOpenChat = (app, value) => {
    if (!first) first = { id: "ses-first", title: T.title, project: T.project, branch: T.branch, agent: app.s.run?.agent || "claude", cvState: app.s.cvState, run:app.s.run, taskId:T.slug, agentView:app.s.agentView };
    const resume = value.resume || null;
    const again = resume && opened.find((c) => c.resumed === resume);
    if (again) { show(app, again); return; }
    // A folder chosen outside the project list keeps its own path.
    const project = QL.data.projects.find((p) => p.id === value.project) || { id: value.project || T.project, path: value.checkout || value.project };
    const agent = resume ? resume.agent : value.agent;
    const facts = QL.ConversationAgents?.[agent];
    const text = resume ? resume.title : (value.text || "").trim();
    // The card's branch choice travels: the current branch, a new branch, or a new worktree with its branch.
    const branch = resume || !value.works || value.works === "checkout" ? "main" : value.branch || "main";
    const chat = { id: "ses-new-" + (opened.length + 1), project: project.id, path: value.works === "worktree" && value.path ? value.path : project.path, branch, agent, model: !value.model || /settings/i.test(value.model) ? facts?.model || "" : value.model, effort: value.effort || "High", agentView:value.agentView || "conversation", text, resumed: resume, title: resume ? resume.name : firstLine(text), cvState: resume ? "ready" : "working", at: clock() };
    opened.unshift(chat);
    show(app, chat);
    // The first line holds the place until the agent has written a short title.
    if (!resume) setTimeout(() => { chat.title = titleOf(text); if (shown === chat) T.title = chat.title; app.set({ sesTitled: Date.now() }); }, 1600);
  };
  // The sidebar's other Chats: the page's own, and every opened Chat not drawn now.
  QL.sesExtraRows = (getApp) => [first].concat(opened).filter((c) => c && c !== (shown || first)).map((c) => {
    const live = QL.liveOf({ id: c.id });
    return { id: c.id, title: c.title, sub: live ? live.line : "Stopped", mark: live ? live.mark : "open", on: false, go: () => show(getApp(), c === first ? null : c), project: c.project, agent: c.agent, group: "running", attention: live?.mark === "you" ? 0 : live?.mark === "done" ? 3 : 2, end: "Chat" };
  });
  // A new Chat's conversation: its first message and the agent starting on it; a resumed one, its last exchange.
  QL.sesFreshTurns = (agentName, state) => {
    const c = shown;
    if (!c) return null;
    if (c.resumed) return [{ id: c.id, you: c.text, at: "Earlier", took: "1 min 12 s", items: [
      { kind: "note", text: "Resumed · " + c.resumed.n + " earlier messages in " + agentName + "’s own record" },
      { kind: "say", paras: [c.resumed.reply] },
    ].concat(state === "stopped" ? [{ kind: "note", text: "You stopped " + agentName + "." }] : []) }];
    const items = [{ kind: "think", secs: 2, text: "Find the code this is about before answering." }];
    if (state === "stopped") items.push({ kind: "note", text: "You stopped " + agentName + "." });
    else if (state === "ready") items.push({ kind: "note", text: "You interrupted " + agentName + ". It waits for your next message." });
    else items.push({ kind: "tool", icon: "search", verb: "Searching", target: c.path, result: "working…", running: true });
    return [{ id: c.id, you: c.text, at: c.at, took: null, items }];
  };
  // A Chat in another project has none of this checkout's changes.
  QL.sesOtherProject = () => !!shown && !!first && shown.project !== first.project;

  // The new Chat's terminal: the agent's own start screen, the first message, and the agent at work.
  function FreshTerminal({ chat, scroller }) {
    const name = QL.agentNameOf(chat.agent), claude = chat.agent === "claude";
    const r = chat.resumed;
    const state = window.__qlApp?.s?.cvState || chat.cvState;
    const after = state === "stopped" ? <p className="cc-muted">  ⎿ {name} ended. The Chat stays; Continue session in the agent’s menu continues it.</p>
      : state === "ready" && !r ? <p className="cc-muted">  ⎿ Interrupted · What should {name} do instead?</p>
      : r ? <p><b>●</b> {r.reply}</p> : <p><span className="cc-yellow">✻</span> Thinking… <span className="cc-muted">(esc to interrupt)</span></p>;
    return (
      <div id="terminal-pane" className="claude-example ses-full" aria-label={"Illustrative " + name + " session"} data-screen-label="Terminal pane">
        <div className="claude-example-transcript" ref={scroller} tabIndex={0} aria-label="Terminal output">
          {claude
            ? <header><pre>{"▐▛███▜▌\n▝▜█████▛▘\n  ▘▘ ▝▝"}</pre><div><b>Claude Code <span>v2.1.354</span></b><br/><span>{chat.model} · 1M context</span><br/><span>{chat.path}</span></div></header>
            : <header className="ses-term-head"><div><b>{name}</b><br/><span>{[chat.model, chat.effort && chat.effort.toLowerCase()].filter(Boolean).join(" · ")}</span><br/><span>{chat.path}</span></div></header>}
          {r ? <p className="cc-muted">  ⎿ Resumed · {r.n} earlier messages</p> : null}
          <p className="cc-prompt">{claude ? "❯" : "›"} {chat.text}</p>
          {r && state === "stopped" ? <p><b>●</b> {r.reply}</p> : null}
          {after}
        </div>
        <div className="cc-ql"><b>QL ○ Chat</b><span>{state === "stopped" ? "Session ended" : "No steps · ask for a plan, slices or checks"}</span><small>d: Details</small></div>
        <div className="cc-input">{claude ? "❯" : "›"} <span>Message {name}</span></div>
        {claude ? <div className="cc-status"><span className="cc-cyan">{chat.project}</span> · <span className="cc-yellow">{chat.model} ⚡{chat.effort.toLowerCase()}</span><br/><span className="cc-blue">◔ 2% · 18K ctx</span> · <span className="cc-green">$0.03</span> · <span className="cc-purple">{chat.branch}</span></div> : null}
        <div className="cc-help">? for shortcuts</div>
      </div>
    );
  }

  function SesResumeList({ app, project }) {
    if (!project) return null;
    const label = app.v.projectTile(project.id).label;
    const known = RESUMABLE[project.id];
    return (
      <section className="ses-resume" aria-labelledby="ses-resume-h">
        <h3 id="ses-resume-h"><Icon name="history" size={14} />Or resume a session in {label}</h3>
        {known ? <ul>
          {known.list.map((r) => (
            <li key={r.id}><button type="button" title={r.title} onClick={() => QL.sesOpenChat(app, { project: project.id, resume: r })}>
              <QL.AgentMark agent={r.agent} size={14} />
              <span className="t">{r.title}</span>
              <span className="m">{r.n} messages · {r.when}</span>
            </button></li>
          ))}
        </ul> : <p className="ses-resume-none">No earlier agent sessions in {project.path}.</p>}
        {known && known.all > known.list.length ? <button type="button" className="lnk ses-resume-all" onClick={() => app.toast("All " + known.all + " sessions in " + project.path + " · simulated")}>All {known.all} sessions</button> : null}
      </section>
    );
  }
  QL.SesResumeList = SesResumeList;

  // The system notification for a permission prompt: one per prompt, only while this Chat is not in front.
  function OsNotification() {
    const [open, setOpen] = React.useState(true);
    const [dark, setDark] = React.useState(false);
    React.useEffect(() => {
      const read = () => setDark((document.querySelector(".ql")?.dataset.theme || document.documentElement.dataset.theme) === "dark");
      read();
      const watch = new MutationObserver(read);
      watch.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: ["data-theme"] });
      return () => watch.disconnect();
    }, []);
    if (!open) return null;
    return (
      <div id="system-notification" className="ses-os" data-dark={dark} role="status" aria-label="System notification" data-screen-label="System notification">
        <span className="app"><QL.Logo /></span>
        <b>Claude Code needs you</b>
        <small>now</small>
        <p>platform · Usage export skips archived accounts</p>
        <p className="q">Run bun test services/reports?</p>
        <button type="button" onClick={() => setOpen(false)}>Open the Chat</button>
      </div>
    );
  }
  if (window.QL_SES_NOTIFY) {
    const host = document.createElement("div");
    document.body.append(host);
    ReactDOM.createRoot(host).render(<OsNotification />);
  }
})();

(function () {
  if (!window.QL_CHAT_PREVIEW && !window.QL_CHAT_TOUR_REUSE) return;
  const QL = window.QL;
  const { Icon, Btn, IconBtn, Popover } = QL;
  const { useState, useEffect } = React;
  const query = new URLSearchParams(location.search);
  for (const [key,value] of new URLSearchParams(window.QL_PREVIEW_QUERY || "")) if (!query.has(key)) query.set(key,value);
  const handoff = query.get("handoff");
  const recovery = handoff === "pending" || handoff === "uncertain";
  const chatState = app => { const state=app.s.cvState || query.get("state") || window.QL_CONVERSATION_PREVIEW?.state || "working";return state==="archived"?"stopped":state==="archived-live"||state==="interrupting"?"working":state==="permission"?"approval":state; };
  const chatAgent = app => QL.sesFresh?.()?.agent || window.QL_CONVERSATION_PREVIEW?.agent || app.s.run?.agent || "claude";
  const chatActive = app => !["stopped", "failed"].includes(chatState(app));
  const chatArchived = app => app.s.chatArchived ?? (app.s.archived || query.get("state") === "archived" || query.get("state") === "archived-live");

  if (!window.QL_CHAT_TOUR_REUSE) {
    QL.CHAT_TASK = !recovery;
    Object.assign(QL.data.task, {
    title: "Usage export skips archived accounts",
    slug: "2026-10-23-usage-export-skips-archived-accounts",
    kind: recovery ? "Feature" : "Chat",
    request: "Why does the usage export skip archived accounts?",
    });
    if (recovery) window.QL_PAGE_PRESET = Object.assign({}, window.QL_PAGE_PRESET, { moment: "discuss-q", railOpen: true, railTab: "agent", route: { view: "task", step: "discuss", tab: "workflow", file: null } });
  }

  const CARRIED = [
    { icon: "message-square", what: "The request", detail: "“Why does the usage export skip archived accounts?”" },
    { icon: "file-text", what: "The saved plan", file: "chat-plan.md" },
    { icon: "shapes", what: "1 artifact", detail: "usage-export-columns" },
    { icon: "git-commit-horizontal", what: "The changes so far", detail: "5 files on the current branch" },
  ];
  if (!recovery && !window.QL_CHAT_TOUR_REUSE) {
    const files=[
      ["services/reports/usage-export.ts","changed",68,16,""],
      ["services/reports/usage-export.test.ts","changed",31,0,""],
      ["src/export/account-filter.ts","changed",12,6,""],
      ["src/export/types.ts","changed",5,4,""],
      ["docs/export.md","changed",4,4,""],
    ];
    const text={
      [files[0][0]]:"import { activeDuring } from '../../src/export/account-filter'\n\nexport function usageExport(accounts, period) {\n  const included = accounts.filter(account => activeDuring(account, period))\n  return included.map(account => ({\n    id: account.id,\n    archivedOn: account.archivedAt ?? null,\n    requests: account.requestsIn(period),\n  }))\n}\n",
      [files[1][0]]:"import { expect, test } from 'bun:test'\nimport { usageExport } from './usage-export'\n\ntest('includes accounts archived during the period', () => {\n  const account = { id: 'sandbox', archivedAt: 20, requestsIn: () => 3180 }\n  expect(usageExport([account], { start: 1, end: 31 })).toHaveLength(1)\n})\n",
      [files[2][0]]:"export function activeDuring(account, period) {\n  return account.archivedAt == null || account.archivedAt >= period.start\n}\n",
      [files[3][0]]:"export type ExportRow = {\n  id: string\n  archivedOn: string | null\n  requests: number\n}\n",
      [files[4][0]]:"# Account exports\n\nExports include accounts archived during the reporting period.\nThe Archived on column keeps their status visible.\n",
    };
    const diffs=Object.fromEntries(files.map(([path])=>[path,[["hunk","@@ illustrative Chat hunk @@",null,null],...text[path].trimEnd().split("\n").map((line,n)=>["add",line,null,n+1])]]));
    window.QL_CHAT_REVIEW_FIXTURE={main:files[0][0],changed:files[1][0],test:files[1][0],doc:files[4][0],rows:files,text,diffs,readOnly:true,
      groups:[{title:"Decided on the way, outside any slice",files}],
      parts:[{id:"working",label:"Latest edit",meta:files[0].slice(1),full:text[files[0][0]].trimEnd().split("\n"),diff:diffs[files[0][0]]}],
      notes:Object.fromEntries(files.map(([path])=>[path,"Changed in this Chat"])),
      rendered:<article className="rf-markdown"><h1>Account exports</h1><p>Exports include accounts archived during the reporting period.</p><p>The Archived on column keeps their status visible.</p></article>};
  }

  /* ── The Chat's parts of the shared task header (shell.jsx TopBar): its view switch, its agent and Convert to task ── */

  // Conversation or Terminal, right after the title: a Chat has no steps or right sidebar to hold the switch.
  QL.ChatViewSwitch = function ChatViewSwitch({ app }) {
    if (query.get("outside")) return null;
    return <span className="ses-switch"><QL.ViewSwitch value={QL.chatViewOf(app)} onChange={(agentView) => app.set({ agentView })} /></span>;
  };

  // The agent, quiet like the workflow header's agent: its state mark, mark and name. Its menu is the session's only
  // menu: what it is doing, Interrupt (Esc) and Stop, then how it runs, then where else it can run.
  const STATE = { working: ["work", "Working"], question: ["you", "Asks you"], approval: ["you", "Needs your permission"], permission: ["you", "Needs your permission"], ready: ["done", "Your turn"], stopped: ["stop", "Stopped"] };
  QL.ChatAgentChip = function ChatAgentChip({ app }) {
    const agent = chatAgent(app), name = QL.agentNameOf(agent), state = chatState(app);
    const [mark, stateWord] = STATE[state] || STATE.working;
    const word = app.s.chatInterruptRequested ? "Interrupting…" : stateWord;
    const live = chatActive(app) && !query.get("outside"), busy = ["working", "question"].includes(state);
    const open = app.s.pop === "chat-session";
    const close = () => app.set({ pop: null });
    const item = (icon, label, action, extra, cls) => <button type="button" role="menuitem" className={"mi" + (cls ? " " + cls : "")} onClick={() => { close(); action(); }}><Icon name={icon} size={14} /><span>{label}</span>{extra || <span className="n" />}</button>;
    return <span className="ses-agent">
      <button type="button" className="chip" aria-label={name + " · " + word + " · session menu"} title={name + " · " + word} aria-haspopup="menu" aria-expanded={open} data-pop-anchor onClick={() => app.togglePop("chat-session")}><QL.Mark state={mark} sm /><QL.AgentMark agent={agent} size={14} /><b>{name}</b><Icon name="chevron-down" size={12} className="chip-chev" /></button>
      <Popover open={open} onClose={close} label={name + " session"}>
        <div className="menu ses-session-menu" role="menu">
          <div className="ses-session-facts"><QL.AgentMark agent={agent} size={16} /><span><b>{name} · {word}</b><small>{(QL.sesFresh?.()?.model || "Opus 5.6") + " · " + (QL.sesFresh?.()?.effort || "High") + " effort · " + QL.sessionPermissionOf(app,agent).label}</small></span></div>
          {/* The agent stops its turn and waits for you: illustrative, it answers after a moment. */}
          {busy && !app.s.chatInterruptRequested ? item("pause", "Interrupt", () => { app.set({ chatInterruptRequested: true }); setTimeout(() => app.set({ cvState: "ready", chatInterruptRequested: false }), 700); }, <kbd className="n">Esc</kbd>) : null}
          {live ? item("circle-stop", "Stop session", () => app.set({ cvState: "stopped",run:{...app.s.run,state:"stopped"}, chatInterruptRequested: false }), <span className="n">Ends {name}; the Chat stays</span>) : item("rotate-ccw", "Continue session", () => app.set({ cvState: "working",run:{...app.s.run,state:"running"} }))}
          <div className="menu-sep" />
          {item("sliders-horizontal", "Model & effort…", () => app.toast("Model & effort · simulated"))}
          {item(QL.ICON.appearance, "Terminal appearance…", () => app.toast("Appearance · simulated"))}
          {item("info", "Session information", () => app.toast("Session information · simulated"))}
          <div className="menu-sep" />
          {item(QL.ICON["run.terminal"], "Open a plain terminal", () => app.toast("Opens a plain terminal in ~/code/platform · simulated"))}
          {item(QL.ICON["run.outside"], "Move to my own agent…", () => app.toast("Move to my own agent · simulated"))}
          {item("copy", "Copy resume command", () => app.toast("Copied the resume command · simulated"))}
        </div>
      </Popover>
    </span>;
  };

  // The Chat's one forward action, in the slot where a workflow shows its approval.
  QL.ChatStartWorkflow = function ChatStartWorkflow({ app }) {
    const [open, setOpen] = useState(query.get("start") === "workflow");
    const archived = chatArchived(app);
    return <>
      <Btn sm icon="list-checks" disabled={archived} title={archived ? "Restore the Chat to convert it" : "Turn this Chat into a Feature or Bugfix task"} onClick={() => setOpen(true)}><span className="ses-lbl">Convert to task</span></Btn>
      {open ? <StartWorkflow app={app} onClose={() => setOpen(false)} /> : null}
    </>;
  };

  // Archive keeps the Chat's existing check: a running agent is stopped first, after asking.
  QL.chatArchive = function chatArchive(app) {
    if (chatArchived(app)) { app.set({ archived: false, chatArchived: false }); return; }
    if (chatActive(app)) { app.set({ chatArchiveAsk: true }); return; }
    app.set({ archived: true, chatArchived: true });
  };
  function ChatArchiveAsk({ app }) {
    const [failed, setFailed] = useState(false);
    if (!app.s.chatArchiveAsk) return null;
    const close = () => { app.set({ chatArchiveAsk: false }); setFailed(false); };
    const finish = () => { if (query.get("stop") === "fail") { setFailed(true); return; } app.set({ cvState: "stopped", archived: true, chatArchived: true, chatInterruptRequested: false, chatArchiveAsk: false }); };
    return <QL.LaunchCard app={app} title="Stop and archive?" onClose={close} actions={<><Btn onClick={close}>Keep chatting</Btn><Btn pri onClick={finish}>Stop and archive</Btn></>}><p>The agent is still running.</p>{failed ? <p className="chat-control-error" role="alert">The session has not stopped. This task is not archived.</p> : null}</QL.LaunchCard>;
  }

  /* Convert to task: one choice, Feature or Bugfix, and what the Plan starts from. The conversation stays as history. */
  function StartWorkflow({ app, onClose }) {
    const [kind, setKind] = useState("feature");
    const [mode,setMode]=useState(query.get("startmode")==="saved"?"saved":"plan");
    const saved=mode==="saved";
    const blocked = query.get("helpers") === "running";
    const start = () => {
      if (blocked) return;
      const run = app.s.run;
      QL.CHAT_TASK = false;
      QL.data.task.kind = kind === "bugfix" ? "Bugfix" : "Feature";
      app.setMoment(saved ? "plan-approve" : "discuss-q",false);
      app.set({run:run ? {...run,phase:"planning"} : run,chatPromoted:{runId:run?.id,nativeSession:run?.nativeSession,kind,saved},route:{...app.s.route,view:"task",step:saved ? "plan" : "discuss",file:null},railOpen:true,railTab:"agent",agentView:"conversation"});
      app.toast("The same native session continues at the Plan · model only"); onClose();
    };
    return <QL.LaunchCard app={app} title="Convert to task" onClose={onClose} actions={<><Btn sm onClick={onClose}>Cancel</Btn><Btn sm pri disabled={blocked} onClick={start}>{saved?"Start at the Plan":"Start the Plan"}</Btn></>}>
      {blocked ? <p role="status">An agent is still working here: let it finish or stop it first</p> : null}
      <p className="dim">The same agent session continues at the Plan. This conversation stays as history.</p>
      <div className="launch-kind">
        <QL.Seg label="Convert to task: kind" value={kind} options={[{ value: "feature", label: "Feature", icon: QL.ICON["kind.feature"] }, { value: "bugfix", label: "Bugfix", icon: QL.ICON["kind.bugfix"] }]} onChange={setKind} />
        <QL.Seg label="Convert to task: how it starts" value={mode} options={[{value:"plan",label:<>Plan with QualityLayer<small className="seg-note">Default</small></>,icon:"map"},{value:"saved",label:"Saved plan",icon:"file-text"}]} onChange={setMode}/>
        <p>{saved?"The saved plan is kept word for word as original-plan.md. This session maps it onto what QualityLayer checks and asks only what it leaves open.":kind === "bugfix" ? "Confirm what goes wrong and what should happen, then plan the fix." : "Agree what done means, then plan the change."} The Plan needs your approval before any more code.</p>
      </div>
      <section className="chat-carry" aria-label="What the Plan starts from">
        <h3>The Plan starts from</h3>
        {/* A Chat opened from New chat carries its own first message and nothing saved yet. */}
        <p className="chat-carry-request"><Icon name="message-square" size={14} /><span title={QL.sesFresh?.()?.text || CARRIED[0].detail}>{QL.sesFresh?.()?.text || CARRIED[0].detail.replace(/[“”]/g, "")}</span></p>
        <ul className="chat-carry-chips" aria-label="Travels with the request">{(QL.sesFresh?.() ? [] : CARRIED.slice(1)).map((item) => <li key={item.what} title={item.what === "The saved plan" ? "The saved plan" : item.what === "1 artifact" ? "Artifacts already saved with this task" : item.detail}><Icon name={item.icon} size={13} />{item.file || (item.what === "1 artifact" ? "Artifacts" : "Changes")}</li>)}</ul>
      </section>
    </QL.LaunchCard>;
  }

  function ChatStage({ app }) {
    const [continuing, setContinuing] = useState(false);
    const outside = query.get("outside");
    const outsideAgent = outside === "codex" ? "Codex" : "Claude Code";
    const state=chatState(app),archived=chatArchived(app),active=chatActive(app)&&!outside;
    const outsideQuestion=state==="question";
    const outsidePermission=state==="approval";
    const outsideQuiet=state==="ready";
    const outsideStatus=outsideQuestion?`${outsideAgent} waits for you outside the App`:outsidePermission?"Permission needed":outsideQuiet?"No active turn":"Working";
    useEffect(()=>{if(app.s.chatInterruptRequested&&query.get("native-end")==="current")app.set({cvState:"ready"});},[app.s.chatInterruptRequested]);
    useEffect(()=>{if(["ready","stopped"].includes(state))app.set({chatInterruptRequested:false});},[state]);
    // The Chat's controls live in the shared task header (shell.jsx TopBar): the view switch, the agent's menu and Convert to task.
    return <div className="chat-stage ses-one" id="chat-page" data-screen-label="Chat">
      {archived?<div className="chat-lifecycle" role="status"><Icon name="archive" size={14}/><span>{active?"Archived · session still running":"Archived"}</span><Btn sm quiet onClick={()=>app.set({archived:false,chatArchived:false})}>Restore task</Btn></div>:null}
      <div className={"chat-body" + (outside ? " chat-outside" : "")+(archived?" chat-archived-history":"")} data-question={query.get("state") === "question" && outside !== "codex" ? "true" : undefined}>
        {outside ? <section className="agent-empty agent-outside" aria-label="Status outside the App" style={{alignItems:"stretch",overflow:"visible"}}>
          {/* OutsideLead.tsx and OutsideConversation.tsx draw these same status and continuation states. */}
          <header className="agent-outside-head"><QL.AgentMark agent={outside === "codex" ? "codex" : "claude"} size={18}/><h2>Chatting in {outsideAgent} outside the App</h2></header>
          <p>{outside === "codex" ? outsideAgent + " asks and waits outside the App. Its progress shows here." : "Claude Code’s questions can be answered here. Its history and progress show below."}</p>
          <section className={"agent-outside-card "+(outsideQuestion||outsidePermission?"waiting":outsideQuiet?"quiet":"working")} aria-label="Status outside the App"><div className="agent-outside-now"><QL.Mark state={outsideQuestion||outsidePermission?"you":outsideQuiet?"quiet":"work"}/><span><b>{outsideStatus}</b>{outsidePermission?<small>Allow or refuse it in {outsideAgent}’s own window.</small>:outsideQuestion?<small>Answer it there, or continue it here.</small>:outsideQuiet?null:<small>Running bun test · 20 s ago</small>}</span></div><dl className="agent-outside-facts"><dt>Step</dt><dd>Chat</dd><dt>Runs in</dt><dd>Your own agent · {outsideAgent}</dd><dt>Folder</dt><dd><code>~/code/platform</code></dd></dl></section>
          {continuing ? <div className="agent-outside-wait" role="status"><QL.Mark state="work" sm/><span>Waiting for {outsideAgent} to stop. Stop it where it runs (Ctrl+C in a terminal); then it continues here.</span><button type="button" className="lnk" onClick={() => setContinuing(false)}>Cancel</button></div> : <Btn icon={QL.ICON["run.app"]} onClick={() => setContinuing(true)}>{outsideQuestion ? "Answer here instead" : "Continue it here"}</Btn>}
          {outside === "codex" && outsideQuestion ? <p style={{margin:0,color:"var(--muted)",fontSize:13,lineHeight:1.55}}>Answer in Codex</p> : null}
        </section> : null}
        <QL.ChatConversation app={app} />
      </div>
      <ChatArchiveAsk app={app} />
      {app.s.workspace && QL.ReviewFilesWorkspace ? <QL.ReviewFilesWorkspace app={app}/> : null}
    </div>;
  }

  QL.ChatStage = ChatStage;
  if (!window.QL_CHAT_TOUR_REUSE) {
    if (recovery) QL.StepPages.discuss = function ({ app }) {
      const { Page, Gist } = QL.StepPageParts;
      return <Page step="discuss"><Gist app={app} title={QL.data.task.title} meta="Feature · Plan not written yet" /><section className="sp-prose" aria-label="The Plan is not written yet"><h2>The Plan is not written yet</h2><p>The original request is kept below. Problem, Done means and any questions appear here when they are written.</p></section><details className="sp-fold"><summary aria-label="Read full original request"><Icon name="chevron-right" size={13} /><b>Original request</b></summary><div className="sp-fb"><p>{QL.data.task.request}</p></div></details></Page>;
    };
    const ExistingAgentPanel = QL.AgentPanel;
    if (recovery) QL.AgentPanel = function ({ app }) {
      return <><ExistingAgentPanel app={app} /><div className="chat-workflow-handoff" role="alert"><span>{handoff === "uncertain" ? "The Plan request has not been confirmed. Inspect Terminal before sending anything again." : "The Plan is ready, but its request was not sent. Take control of this same agent window, then retry."}</span><Btn sm onClick={() => handoff === "uncertain" ? app.set({ agentView: "terminal" }) : app.toast("Sends the Plan request once to this same native session · simulated")}>{handoff === "uncertain" ? "Inspect Terminal" : "Retry Plan request"}</Btn></div></>;
    };
    const ExistingStage = QL.Stage;
    QL.Stage = function ({ app }) {
      return QL.CHAT_TASK && !recovery && app.s.route.view === "task" && !app.s.loading ? <ChatStage app={app} /> : <ExistingStage app={app} />;
    };
  }
})();
