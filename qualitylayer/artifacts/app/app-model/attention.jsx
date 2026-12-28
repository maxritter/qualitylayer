// Home, Team and Artifacts as one queue: each row says which task, where it is in the three steps, what is being done
// right now with the last thing that is safely kept, and whose move it is. What needs you rises to the top.
(function () {
  const QL = window.QL;
  const { useState, useEffect, useRef } = React;
  const { Icon, Mark, Btn, IconBtn, Origin, Tile, fmt, STEPS, STEP_LABEL } = QL;
  const D = QL.data;
  const T = D.task;
  const POINTS = T.doneMeans.filter((p) => p.state !== "withdrawn").length;
  const MIN = 60000;

  /* ── progress: the step strip ── */

  const TONE_WORD = { you: "needs you", work: "agent working", quiet: "quiet", stop: "stopped", wait: "waiting", done: "done" };

  /** Where the task is: its step's mark, tinted by whose move it is (the header's icons and states), and the step's name. */
  function StepStrip({ step, tone, shipped }) {
    if (step === "artifact") return <span className="qu-step"><span className="qu-step-h"><b>Artifact</b></span></span>;
    // A Chat has no steps; its column names it.
    if (step === "chat") return <span className="qu-step"><span className="qu-step-h"><b>Chat</b></span></span>;
    // A review has one step: the review's icon and its name, no ring (the App's HomeQueue StepStrip).
    if (step === "review-task") return <span className="qu-step"><span className="qu-step-h"><Icon name={QL.ICON["task.review"]} size={14} /><b>Review</b></span></span>;
    const id = shipped ? "verify" : QL.STEP3[step] || "plan";
    const label = shipped ? "Shipped" : QL.STEP3_LABEL[id];
    return (
      <span className="qu-step">
        <span className="qu-step-h" role="img" aria-label={label + ", " + TONE_WORD[shipped ? "done" : tone]}><QL.StepMark step={id} tone={shipped ? "done" : tone} /><b aria-hidden="true">{label}</b></span>
      </span>
    );
  }

  /** Whose move it is, in words, with the facts that make a wait readable. */
  function Next({ tone, label, sub, hold, tip, late }) {
    const holdWords = { holds: "Holds the approval", opinion: "Opinion only · doesn't hold the task" }[hold];
    return (
      <span className="qu-next">
        <span className="qu-chips">
          <span className="qu-chip" data-tone={tone} title={tip}><Mark state={tone} sm />{label}</span>
          {hold ? <span className="qu-hold" data-hold={hold} role="img" aria-label={holdWords} title={holdWords}><Icon name={hold === "holds" ? "user-round" : "message-square"} size={13} /></span> : null}
        </span>
        {sub || late ? <span className="qu-sub">{sub ? sub.split(" · ").map((p, i) => <React.Fragment key={i}>{i ? " · " : ""}<span className={p.length <= 26 ? "qu-nw" : undefined}>{p}</span></React.Fragment>) : null}{late ? <span className="qu-late"> · late</span> : null}</span> : null}
      </span>
    );
  }

  /* Home's rows say less (Max, 31 October 2026): the note is the age alone, an ask that holds the approval or only gives an opinion
     wears a small mark after its chip, and a Running chip is the state only, its meaning in a tooltip. */
  const ageOf = (text) => String(text).replace(/ ago$/, "");
  function homeRow(r, running) {
    const out = Object.assign({}, r);
    if (r.ask) { out.sub = ageOf(r.ask.when); out.hold = r.ask.need.startsWith("needed") ? "holds" : "opinion"; }
    else if (r.reply) out.sub = ageOf(r.sub);
    else if (!running) {
      const waiting = /^Waiting (.+?)( ·|$)/.exec(r.sub || "");
      if (waiting) out.sub = waiting[1];
      out.work = (r.work || "").replace(/^[A-Za-z]+ complete\b/, "Complete");
    }
    if (running) {
      const word = /working$/.test(r.label) ? "Working" : /quiet$/.test(r.label) ? "Quiet" : r.label;
      out.label = word;
      if (word === "Quiet") { out.tip = "The agent's process is alive but has not reported for a while, often during a long test run."; out.sub = (r.sub || "").split(" · ")[0]; }
      else if (/pull request/i.test(word)) { out.tip = "You're told if a review or a check needs you"; out.sub = null; }
      else if (word === "Working") out.sub = (r.sub || "").split(" in ")[0];
    }
    return out;
  }

  /** One row of a queue. The title is the row's button; its hit area covers the row, and the controls inside stay reachable. */
  function Row({ r, open, onOpen, children }) {
    return (
      <li className="qu-row" data-tone={r.tone} data-open={open ? "1" : undefined}>
        <div className="qu-grid">
          <div className="qu-task">
            <button type="button" className="qu-title" onClick={onOpen || r.go} aria-expanded={children !== undefined ? !!open : undefined} title={r.title}>{r.title}</button>
            <span className="qu-meta">
              {r.project ? <Origin f={r.tile} /> : null}
              {r.owner ? <span className="qu-owner">{r.initials ? <span className="av qu-av" aria-hidden="true">{r.initials}</span> : null}{r.owner}</span> : null}
              {r.agent ? <span className="qu-agent"><QL.AgentMark agent={r.agent} size={12} />{r.agent}</span> : null}
            </span>
            {r.quote ? <q className="qu-quote" title={r.quote}>{r.quote}</q> : null}
            {r.extra || null}
          </div>
          <div className="qu-where">
            <StepStrip step={r.step} tone={r.tone} shipped={r.shipped} />
            {r.work ? <span className="qu-work">{r.work}</span> : null}
            {/* As the App: one line says where the task is; the last kept checkpoint is not repeated here. */}
          </div>
          <Next tone={r.tone} label={r.label} sub={r.sub} hold={r.hold} tip={r.tip} late={r.late} />
          <Icon name={children !== undefined ? "chevron-down" : "chevron-right"} size={14} className="qu-chev" />
        </div>
        {open && children ? <div className="qu-detail">{children}</div> : null}
      </li>
    );
  }

  function Queue({ head, groups, empty }) {
    const shown = groups.filter((g) => g.rows.length || g.empty);
    return (
      <div className="qu">
        {head ? <div className="qu-cols" aria-hidden="true"><span>{head[0]}</span><span>{head[1]}</span><span>{head[2]}</span></div> : null}
        {shown.length === 0 ? empty : shown.map((g) => (
          <section key={g.id} className="qu-group" aria-label={g.name}>
            {g.name ? <h2 className="qu-gh" title={g.title} data-tone={g.rows.length ? g.tone : undefined}><span>{g.name}</span><span className="qu-n">{g.rows.length}</span>{g.note ? <span className="qu-gnote">{g.note}</span> : null}</h2> : null}
            {g.rows.length ? <ul className="qu-rows">{g.rows.map((r) => g.render ? g.render(r) : <Row key={r.key} r={r} />)}</ul> : g.empty}
            {g.foot || null}
          </section>
        ))}
      </div>
    );
  }

  /* ── the rows' facts ── */

  // Minutes before the page opened when the task's current step began (the agent panel's "so far").
  const STAGE_SINCE = { discuss: 9, research: 12, plan: 43, outline: 3, implement: 190, verify: 48, review: 25 };
  const SINCE_MOMENT = { "impl-start": 2, "pr-open": 3, "pr-threads": 28 };

  /** What the task's agent is doing at this moment, and the last thing that is safely kept. */
  function mineFacts(app) {
    const { s, v } = app;
    const mm = QL.baseMoment(s.moment);
    const nQ = v.openQ, nR = v.openR;
    const facts = {
      new: ["Reading your request", "Task created at " + fmt.at(1)],
      "discuss-q": ["Writing the helpers' questions while you answer", nQ + " of 4 questions open"],
      "discuss-dm": ["Writing what done means", "Your 4 answers recorded"],
      "research-work": ["3 helpers reading the code", "Your 4 answers recorded"],
      "research-q": ["Checking what the change puts at risk", nR ? "7 findings checked" : "Your choices recorded"],
      "plan-work": ["Writing the Plan's decisions", "Findings recorded at " + fmt.at(46)],
      "plan-findings": ["Folding in Codex's " + T.plan.findings.length + " findings", "First full draft saved"],
      "plan-decide": ["Waits for your call inside the Plan", "Plan drafted · 1 call left"],
      "plan-approve": ["Plan complete · feedback answered as it comes", "Codex's findings folded in"],
      "outline-work": s.buildWaiting ? ["Codex writes the task cards, then builds", "Plan approved at " + fmt.clock(T.plan.approvedAt)] : ["Nothing builds until you start it", "Plan approved at " + fmt.clock(T.plan.approvedAt)],
      "impl-start": ["Nothing builds until you start it", "Plan approved at " + fmt.clock(T.plan.approvedAt)],
      main: ["Building slice 6 of " + T.slices.length + " · T16 limits · 3 under way", "Slice 4 committed at " + fmt.at(4)],
      "impl-need": ["Building independent slices · external check queued for Verify", "Slice 4 committed at " + fmt.at(4)],
      "impl-checks": ["Running all checks · npm test", "Slices 1 to 4 committed"],
      "impl-quiet": ["Running the tests · no report for 7 min", "Slice 4 committed at " + fmt.at(11)],
      "impl-stopped": s.resumed ? ["Building slice 6 of " + T.slices.length + " again", "Slices 1 to 4 committed"] : ["Stopped in slice 6 · its work is kept", "Slices 1 to 4 committed"],
      "impl-fix": ["Fixing the proration test in slice 4 · slice 6 goes on after", "Slices 1 to 4 committed"],
      "verify-work": [s.light ? "Checking point 2 of 3" : "Checking point 6 of " + POINTS, s.light ? "1 of 3 points checked" : "4 of " + POINTS + " points checked"],
      "verify-recheck": ["Rechecking point 6 of " + POINTS + " after the fix round", "10 of " + POINTS + " points proven"],
      "verify-red": ["Checking point 6 of " + POINTS + " · one project check was already red", "4 of " + POINTS + " points checked"],
      "review-open": ["1 point still fails after the recheck", (POINTS - 2) + " of " + POINTS + " points passed"],
      review: [s.approved ? "Approved" : "Built and verified", (POINTS - 1) + " of " + POINTS + " points passed"],
      "pr-open": ["Checks running", "Pull request #412 opened at " + fmt.at(3)],
      "pr-threads": ["2 threads and 1 failing check on #412", "Pull request #412 opened"],
      "pr-merged": ["Merged into main", "Pull request #412 merged at " + fmt.at(2)],
    };
    return facts[s.moment] || facts[mm] || facts.main;
  }

  /** The bar over a build that stopped: why, and the one click that opens the agent's panel to write to it. */
  QL.StoppedBar = function StoppedBar({ app }) {
    const stop = QL.STOPPED_BUILD;
    if (!stop || app.s.route.view !== "task" || app.s.resumed) return null;
    return (
      <div className={"stopbar" + (stop.asked ? " asked" : "")} role="status">
        <i className="stopbar-dot" aria-hidden="true" /><Icon name="rotate-ccw" size={14} />
        <b>Stopped</b><span className="stopbar-why">{stop.sentence}</span>
        <button type="button" className={"btn" + (stop.asked ? "" : " pri")} onClick={() => app.set({ railOpen: true, railTab: "agent" })}>Send a message</button>
      </div>
    );
  };

  /** Usage-based billing as a row: the one task the model opens. */
  function mineRow(app, now) {
    const { s, v } = app;
    // On a Chat page the open task is a Chat; Home lists it by what its agent's hooks report.
    if (QL.CHAT_TASK && QL.liveOf) {
      const live = QL.liveOf({ id: "billing" }, app);
      if (!live || live.state === "stopped") return null;
      const name = QL.agentNameOf(QL.sesFresh?.()?.agent || "claude");
      const tone = live.state === "needs" ? "you" : live.state === "ready" ? "done" : live.state === "quiet" ? "quiet" : "work";
      const done = live.todo.filter(([st]) => st === "done").length;
      return { key: "billing", id: "billing", title: T.title, project: T.project, tile: v.taskProject, agent: name, step: "chat", tone, label: tone === "you" ? "Answer " + name : tone === "quiet" ? name + " quiet" : name + " working", sub: tone === "you" ? "Waiting 4 min" : live.line, work: live.line, checkpoint: live.todo.length ? done + " of " + live.todo.length + " tasks done" : undefined, go: v.activeRow.go };
    }
    const stopped = QL.liveOf?.({ id: "billing" }, app);
    if (stopped?.build) return { key: "billing", id: "billing", title: T.title, project: T.project, tile: v.taskProject, agent: v.agent.name, needs: true, step: "implement", tone: stopped.asked ? "wait" : "stop", label: "Open the agent", work: stopped.line, sub: fmt.min(now - (D.T0 - 7 * MIN)), go: v.activeRow.go };
    const a = v.agent, y = v.yourTurn, mm = QL.baseMoment(s.moment);
    const shipped = v.stage === "shipped";
    const step = shipped ? "review" : v.stage;
    const [work, checkpoint] = mineFacts(app);
    const sinceMin = SINCE_MOMENT[s.moment] != null ? SINCE_MOMENT[s.moment] : STAGE_SINCE[v.stage];
    const inStep = sinceMin != null ? fmt.min(now - (D.T0 - sinceMin * MIN)) + " in " + QL.STEP3_LABEL[QL.STEP3[step]] : "";
    let tone, label, sub;
    if (y) {
      tone = y.mark === "stop" ? "stop" : "you";
      label = { "discuss-q": "Answer " + fmt.plural(v.openQ, "question"), "research-q": "Answer " + fmt.plural(v.openR, "choice"), "outline-work": "Start the build", "impl-start": "Start the build", "impl-stopped": "Continue", "impl-need": "Add the Stripe key", "pr-threads": "Answer 2 threads", review: "Review the change", "review-open": "Settle the open point" }[mm] || (v.gateStep === "decisions" ? "Make the last call" : "Review the Plan");
      // A task whose agent runs outside the App: the move is the same, made where that agent runs.
      if (s.taskWhere === "terminal") { label = label + " in your own agent"; sub = a.name + " asks there · the App follows along"; }
      else sub = mm === "impl-need" ? "The other slices keep building" : mm === "discuss-q" || mm === "research-q" ? "The agent works alongside" :mm === "impl-stopped" ? "Stopped " + fmt.ago(now - (D.T0 - 7 * MIN)) + " ago · work kept" : "Waiting " + (y.since || fmt.ago(now - (D.T0 - 3 * MIN))) + " · " + inStep;
    } else if (shipped) { tone = "done"; label = "Merged"; sub = "Plan to merged in 9 h 05 min"; }
    /* Approved reads as done (Max, 10 November 2026): the task leaves Needs you and Running at the click, whether or not an agent is
       there to apply the approval, and stands under Recently finished (ShippedLately below draws its row). */
    else if (s.moment === "pr-open") { tone = "done"; label = "Pull request #412"; sub = "You're told if a review or a check needs you"; }
    else if (s.approved) { tone = "done"; label = s.reviewShipChoice === "pr" ? "Opening pull request" : "Approved"; sub = null; }
    else if (a.state === "quiet") { tone = "quiet"; label = a.name + " quiet"; sub = "No report for 7 min · its process is alive"; }
    else if (a.state === "working" || s.buildWaiting) { tone = "work"; label = a.name + " working"; sub = inStep + " · last report " + a.lastStep; }
    else { tone = "wait"; label = "Nothing running"; sub = inStep; }
    return { key: "billing", id: "billing", title: s.light ? T.light.title : T.title, project: T.project, tile: v.taskProject, agent: a.name, step, shipped, tone, label, sub, work, checkpoint, go: v.activeRow.go, quiet: a.state === "quiet" ? "The suite took 9 min last time on this computer." : null };
  }

  // The other projects' open tasks: illustrative, drawn the way the billing task is. sinceMin: when the step began; report: the last report.
  const OTHER = {
    // A saved review waits for you until its agent works on it again (model-lists.ts reviewReady).
    "usage-review": { step: "review-task", tone: "you", label: "Review ready", work: "Saved", sinceMin: 1, sub: () => "1 min" },
    "api-keys": { step: "review", tone: "done", label: "Pull request #88", work: "3 of 5 checks passed", checkpoint: "You approved the change", sinceMin: 26, sub: () => "You're told if a review or a check needs you" },
    webhooks: { step: "verify", tone: "quiet", label: "Codex quiet", work: "Checking point 7 of 12 · the retry backoff", checkpoint: "6 of 12 points passed · service check queued for final review", sinceMin: 41, sub: () => "No report since " + fmt.at(12) + " · its process is alive" },
    queue: { step: "implement", tone: "work", label: "Claude Code working", work: "Building slice 4 of 9 · jobs drain from the old queue", checkpoint: "Slice 3 committed at " + fmt.at(9), sinceMin: 40, sub: (now) => fmt.min(now - (D.T0 - 40 * MIN)) + " in Implement · last report 20 s ago" },
  };
  // A Chat in the sample sidebar has no step, so Home lists only the workflow tasks here.
  const OTHER_IDS = new Set(Object.keys(OTHER));
  QL.HOME_TASK_IDS = OTHER_IDS;
  function otherRow(app, t, now) {
    const o = OTHER[t.id];
    // An agent that stopped mid-turn is a Needs you row, as the sidebar shows it.
    const live = QL.liveOf ? QL.liveOf(t, app) : null;
    if (live?.build) return { key: t.id, id: t.id, title: t.title, project: t.project, tile: app.v.projectTile(t.project), agent: t.agent, needs: true, step: o.step, tone: live.asked ? "wait" : "stop", label: "Open the agent", work: live.line, sub: fmt.min(now - (D.T0 - 7 * MIN)), go: () => app.openTask(t.id) };
    if (live?.state === "stop") return { key: t.id, id: t.id, title: t.title, project: t.project, tile: app.v.projectTile(t.project), agent: t.agent, step: o.step, tone: "stop", label: "Continue", work: o.work, checkpoint: o.checkpoint, sub: "Stopped early · work kept", go: () => app.openTask(t.id) };
    return { key: t.id, id: t.id, title: t.title, project: t.project, tile: app.v.projectTile(t.project), agent: t.agent, step: o.step, tone: o.tone, label: o.label, work: o.work, checkpoint: o.checkpoint, sub: o.sub(now), go: () => app.openTask(t.id) };
  }

  /** A teammate's question as a row in your queue. */
  function askRow(app, a) {
    const artifact = a.kind === "artifact";
    const needed = a.need.startsWith("needed");
    const first = a.from.split(" ")[0];
    const project = a.id === "a1" ? "platform" : "infra";
    return { key: a.id, id: a.id, ask: a, title: a.task, project, tile: app.v.projectTile(project), owner: a.from + " asks you", initials: a.initials, quote: a.q, step: artifact ? "artifact" : a.step.toLowerCase(), tone: "you", label: "Answer " + first, work: artifact ? "About a spot in " + first + "'s artifact" : "About a passage in " + first + "'s Plan", checkpoint: artifact ? undefined : needed ? "Second opinion folded in" : "Plan approved", sub: (needed ? "Holds the approval" : "Opinion only · doesn't hold the task") + " · asked " + a.when };
  }

  /* ── notifications: off, asking, on, blocked (the model asks nothing of your system) ── */

  function NotifyControl({ app, compact }) {
    const st = app.s.notif || "off";
    const set = (notif) => app.set((p) => ({ notif, config: Object.assign({}, p.config, { notify: notif === "on" }) }));
    const test = () => app.set({ notice: { title: "Test notification", text: "This is how a question, an approval or a stopped agent reaches you. Drawn inside the model; your system shows nothing.", sub: "QualityLayer · prototype", action: "OK", go: () => {} } });
    if (st === "on") return (
      <div className={"nf nf-on" + (compact ? " compact" : "")} data-state="on">
        <Icon name="bell" size={16} />
        <div className="nf-b"><b>Notifications are on</b><p>Questions, approvals and stopped agents bring you back. Progress stays quiet.</p>
          <div className="nf-acts"><button type="button" className="lnk" onClick={test}>Send a test</button><button type="button" className="lnk muted-lnk" onClick={() => set("off")}>Turn off</button></div></div>
      </div>
    );
    if (st === "asking") return (
      <div className={"nf nf-ask" + (compact ? " compact" : "")} data-state="asking" role="group" aria-label="Simulated system permission prompt">
        <div className="nf-sys">
          <span className="nf-sys-k">Simulated system prompt</span>
          <b>“QualityLayer” would like to send you notifications</b>
          <p>Alerts can include sounds and icon badges.</p>
          <div className="nf-acts"><Btn sm onClick={() => set("denied")}>Don't allow</Btn><Btn sm pri autoFocus onClick={() => { set("on"); app.toast("Notifications on · in the model only; no system permission was asked"); }}>Allow</Btn></div>
        </div>
        <p className="nf-note">The model asks nothing of your system. Choose either answer to see what follows.</p>
      </div>
    );
    if (st === "denied") return (
      <div className={"nf nf-denied" + (compact ? " compact" : "")} data-state="denied">
        <Icon name="bell-off" size={16} />
        <div className="nf-b"><b>Notifications are blocked</b><p>Your system settings block QualityLayer. Allow it in System Settings › Notifications › QualityLayer, then check again.</p>
          <div className="nf-acts"><Btn sm onClick={() => set("asking")}>Check again</Btn><button type="button" className="lnk muted-lnk" onClick={() => set("off")}>Keep them off</button></div></div>
      </div>
    );
    return (
      <div className={"nf nf-off" + (compact ? " compact" : "")} data-state="off">
        <Icon name="bell-off" size={16} />
        <div className="nf-b"><b>Notifications are off</b><p>Turn them on and a question, an approval or a stopped agent brings you back to the exact task. Progress stays quiet.</p>
          <div className="nf-acts"><Btn sm pri icon="bell" onClick={() => set("asking")}>Turn on notifications</Btn></div></div>
      </div>
    );
  }

  /* Quiet Home (approved by Max, 5 November 2026): when Needs you and Running are both empty, one All clear line
     replaces the two empty boxes; an unfinished New task request offers Continue; Recently finished lists the three newest
     shipped tasks under the lists and folds from its header, remembered on this computer. Each part is left out when it
     has nothing to say; a Home filter (Needs you, Running, Shipped) keeps today's single list. */

  const SHIPPED_PREF = "qualitylayer-home-shipped"; // as the App: `open` (default) or `folded`
  const readFolded = () => { try { return localStorage.getItem(SHIPPED_PREF) === "folded"; } catch (e) { return false; } };

  function AllClear() {
    return <p className="hq-clear" id="home-all-clear" data-screen-label="All clear"><Icon name="circle-check" size={16} /><span><b>All clear.</b> Nothing waits on you and no agent is working.</span></p>;
  }

  function UnfinishedRequest({ app, draft }) {
    const tile = draft.project ? app.v.projectTile(draft.project) : null;
    const discard = () => {
      app.set({ newTaskDraft: null });
      app.toast("Unfinished request discarded", () => app.set({ newTaskDraft: draft }));
    };
    return (
      <section className="hq-draft" id="home-unfinished" data-screen-label="Unfinished request" aria-label="Unfinished request">
        <Icon name="pencil-line" size={15} className="hq-ic" />
        <div className="hq-draft-t">
          <span className="hq-kicker">Unfinished request{tile ? " · " + tile.label : ""}</span>
          <span className="hq-quote" title={draft.text}>{draft.text}</span>
        </div>
        <span className="hq-acts">
          <Btn sm quiet onClick={discard}>Discard</Btn>
          <Btn sm icon="arrow-right" onClick={() => app.set({ pop: "new" })}>Continue</Btn>
        </span>
      </section>
    );
  }

  const shippedDay = (at) => {
    const day = (ms) => new Date(ms).setHours(0, 0, 0, 0);
    const diff = Math.round((day(D.T0) - day(at)) / 86400000);
    return diff <= 0 ? "today" : diff === 1 ? "yesterday" : diff < 7 ? diff + " days ago" : new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  };

  function ShippedLately({ app }) {
    const [folded, setFolded] = useState(readFolded);
    /* Approved reads as done (Max, 10 November 2026): from the click on, an approved task stands here and no longer under Needs you
       or Running, its pull request open or not, since nothing runs. Its chip names the pull request ("Opening pull request" until
       GitHub gave it a number, then "Pull request #412") and the line says what the pull request does. Without one, the line says what the
       approved change still lacks (not committed, pushed or merged yet) or where it went (QL.landingWords, the App's
       shell/lines.ts). A thread, a failing check or a question brings it back to Needs you. */
    const s = app.s, mm = s.moment;
    const approvedMine = s.approved && mm !== "pr-threads" && mm !== "pr-merged" && !app.v.tourHome
      ? [{ id: "billing", title: s.light ? T.light.title : T.title, project: T.project, shippedAt: D.T0,
          chip: mm === "pr-open" ? "Pull request #412" : s.reviewShipChoice === "pr" ? "Opening pull request" : null,
          how: mm === "pr-open" ? "Checks running" : s.reviewShipChoice === "pr" ? null : QL.landingWords(s) }]
      : [];
    const approvedOthers = app.v.tourHome ? [] : D.projectTasks.filter((t) => OTHER[t.id] && OTHER[t.id].tone === "done").map((t) => ({ id: t.id, title: t.title, project: t.project, shippedAt: D.T0 - 26 * MIN, chip: OTHER[t.id].label, how: OTHER[t.id].work }));
    const shipped = approvedMine.concat(approvedOthers, D.otherTasks.filter((t) => t.stage === "shipped" && !t.archived).sort((a, b) => b.shippedAt - a.shippedAt)).slice(0, 3);
    if (!shipped.length) return null;
    const toggle = () => { const next = !folded; setFolded(next); try { localStorage.setItem(SHIPPED_PREF, next ? "folded" : "open"); } catch (e) {} };
    return (
      <section className="qh-sec hq-shipped" id="home-shipped-lately" data-screen-label="Recently finished" data-folded={folded ? "1" : undefined} aria-labelledby="hq-shipped-h">
        <header className="qh-h">
          <h2 id="hq-shipped-h">
            <button type="button" className="hq-fold" aria-expanded={!folded} aria-controls="hq-shipped-list" onClick={toggle}>
              <Icon name="chevron-right" size={14} className="hq-chev" /><Mark state="done" />Recently finished
            </button>
          </h2>
          <button type="button" className="lnk hq-all" onClick={() => app.toast("Opens Finished and archived")}>All finished</button>
        </header>
        {folded ? null : (
          <ul className="hq-list" id="hq-shipped-list">
            {shipped.map((t) => (
              <li key={t.id}>
                <button type="button" className="hq-row" onClick={() => app.toast("Opens " + t.title)}>
                  <Icon name="git-merge" size={14} className="hq-ic" />
                  <span className="hq-t">{t.title}</span>
                  {t.chip ? <span className="qu-chip" data-tone="done"><Icon name="git-pull-request" size={12} />{t.chip}</span> : null}
                  <span className="hq-meta">{[app.v.projectTile(t.project).label, t.chip !== undefined ? t.how : t.pr ? "merged" : "shipped", shippedDay(t.shippedAt)].filter(Boolean).join(" · ")}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  /* Home brings personal and teammate attention together; Running remains your own agents. */

  /** Open tasks nobody works on and that ask nothing (approved 21 December 2026): quiet one-line rows after Running, left
      out when there are none. An open question or approval keeps a task under Needs you. */
  function NoAgent({ app }) {
    const tasks = app.v.tourHome ? [] : D.projectTasks.filter((t) => t.group === "idle");
    if (!tasks.length) return null;
    return (
      <section className="qh-sec" data-job="idle" aria-labelledby="qh-idle">
        <header className="qh-h"><h2 id="qh-idle"><Mark state="wait" />No agent<span className="qh-n">{tasks.length}</span></h2></header>
        <ul className="hq-list">{tasks.map((t) => <li key={t.id}><button type="button" className="hq-row" onClick={() => app.openTask(t.id)}><QL.StepMark step={t.end.toLowerCase()} tone="wait" /><span className="hq-t">{t.title}</span><span className="hq-meta">{app.v.projectTile(t.project).label} · {t.end} · {t.age}</span><Icon name="chevron-right" size={14} className="hq-ic" /></button></li>)}</ul>
      </section>
    );
  }

  function Home({ app }) {
    const { s } = app;
    const homeScope = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("homeScope");
    const identityPreview = window.QL_HOME_IDENTITY_PREVIEW || homeScope === "legacy" || homeScope === "archived";
    const [archivePreview, setArchivePreview] = useState(homeScope === "archived");
    const [identityTask, setIdentityTask] = useState(null);
    const teamFailure = null;
    const now = QL.useNow(1000);
    const mine = s.archived ? null : mineRow(app, now);
    const answered = s.teamAnswered || {};
    const sharedNeeds = D.team.asks.filter((ask) => !answered[ask.id]).map((ask) => askRow(app, ask));
    const replies = D.team.feed.filter((entry) => entry.text.startsWith("answered your question")).map((entry) => {
      const question = D.team.mine.find((ask) => ask.task === entry.task);
      return { key: "reply-" + entry.task, id: "reply-" + entry.task, reply: entry, title: entry.task, owner: entry.name + " answered you", initials: entry.who, quote: question?.q, project: "platform", tile: app.v.projectTile("platform"), step: "plan", tone: "you", label: "Read the reply", work: entry.text.replace(/^answered your question: /, "Answered your question · "), sub: entry.when + " ago" };
    });
    const others = app.v.tourHome ? [] : D.projectTasks.filter((t) => OTHER_IDS.has(t.id)).map((t) => otherRow(app, t, now));
    const needs = (app.v.tourHome ? app.v.tourHome.needs.filter(row => !row.ask && !row.reply) : []).concat(mine && (mine.needs || mine.tone === "you" || mine.tone === "stop") ? [mine] : [], others.filter((r) => r.needs || r.tone === "stop" || r.tone === "you"));
    const legacyRequest = "Illustrative retained launch request: review the current memory behavior, preserve saved project lessons, show evidence, and carry the agreed changes through verification. ".repeat(12);
    const legacyTask = "2026-10-16-memory-system-full-potential";
    const retainedRuns = [
      { id: "illustrative-planning", task: legacyTask, phase: "planning", title: legacyRequest, request: legacyRequest },
      { id: "illustrative-build", task: legacyTask, phase: "implement", title: legacyTask, request: legacyRequest },
      { id: "illustrative-new-titled", phase: "planning", purposeTitle: "Compare invoice totals", request: legacyRequest },
      { id: "illustrative-new-untitled", phase: "planning", request: legacyRequest },
    ];
    const archivedTasks = new Set(archivePreview ? [legacyTask] : []);
    const selected = [...new Map(retainedRuns.filter((run) => !archivedTasks.has(run.task)).map((run) => [run.task || run.id, run])).values()];
    const identityRows = selected.map((run) => {
      const title = run.task ? "Memory system full potential" : run.purposeTitle || "Planning a new task";
      return { key: run.task || run.id, title, project: "platform", tile: app.v.projectTile("platform"), agent: "Codex", step: run.phase === "implement" ? "implement" : "discuss", tone: "wait", label: "Session open in the App", work: run.task ? "Implement · last recorded task step" : "Task not created yet", sub: "No current task activity reported", go: () => setIdentityTask({ title, run }) };
    });
    const runningAll = identityPreview ? identityRows : (mine && !mine.needs && !["you", "stop", "done"].includes(mine.tone) ? [mine] : []).concat(app.v.tourHome ? app.v.tourHome.running : others.filter((r) => !r.needs && r.tone !== "stop" && r.tone !== "done" && r.tone !== "you"));
    const running = identityPreview ? runningAll : runningAll.map((r) => homeRow(r, true));
    const needsHome = needs.map((r) => homeRow(r, false));
    if (identityTask) return <div className="stage-in wide qh"><Btn onClick={() => setIdentityTask(null)} icon="arrow-left">Back to Home</Btn><p className="dim">Illustrative task preview. No real task or session is changed.</p><h1>{identityTask.title}</h1><details open><summary>Original request</summary><p style={{whiteSpace:"pre-wrap",lineHeight:1.6}}>{identityTask.run.request}</p></details><details><summary>Agent history · {retainedRuns.filter((run) => identityTask.run.task ? run.task === identityTask.run.task : run.id === identityTask.run.id).length} retained sessions</summary><ul>{retainedRuns.filter((run) => identityTask.run.task ? run.task === identityTask.run.task : run.id === identityTask.run.id).map((run) => <li key={run.id}>{run.phase} · <code>{run.id}</code></li>)}</ul></details></div>;
    // Two jobs, two sections: what is yours to do now, then what your agents are doing without you.
    const lessons = QL.data.task.files.memory.lessons.length + (s.config?.memoryImported || 0);
    const draft = s.newTaskDraft && s.newTaskDraft.text && s.newTaskDraft.text.trim() && s.pop !== "new" ? s.newTaskDraft : null;
    const quietHome = !identityPreview && !app.v.tourHome;
    const allClear = quietHome && !needs.length && !running.length && !teamFailure;
    return (
      <>
      {/* The shared page header (kit/PageHead.tsx). The lists under it name what needs you, so no pill repeats them. */}
      <header className="pg-head">
        <div className="pg-row">
          <h1 className="pg-title">Home</h1>
          <div className="pg-end">
            <Btn sm quiet icon="brain" aria-label={lessons + " saved " + (lessons === 1 ? "lesson" : "lessons")} title={lessons + " saved " + (lessons === 1 ? "lesson" : "lessons")} onClick={() => app.go({ view: "settings", tab: "memory" })}>{lessons} {lessons === 1 ? "lesson" : "lessons"}</Btn>
            <Btn pri icon="plus" onClick={() => app.set({ pop: "new", newProject: null })}>New task</Btn>
          </div>
        </div>
      </header>
      <div className="stage-in wide qh">
        {identityPreview ? <p className="model-reference">{archivePreview ? "Illustrative archived-task regression: all four sessions are retained. The archived task's two sessions stay off Home; the two new-task sessions remain available." : "Illustrative Home regression: four retained sessions, including a long launch request and two sessions for one task. Home shows three compact identities; full requests and session history open with the task."} <button className="lnk" onClick={() => setArchivePreview(!archivePreview)}>{archivePreview ? "Show active task case" : "Show archived task case"}</button></p> : null}
        {allClear ? <div className="hq-top"><AllClear />{draft ? <UnfinishedRequest app={app} draft={draft} /> : null}</div> : null}
        {allClear ? null : <>
        <section className="qh-sec" data-job="you" data-empty={needs.length ? undefined : "1"} aria-labelledby="qh-needs">
          <header className="qh-h">
            <h2 id="qh-needs"><Mark state={needs.length ? "you" : "done"} />Needs you<span className="qh-n">{needs.length}</span></h2>
          </header>
          {teamFailure === "paused" ? <p className="qh-quiet" role="status">Teammates' questions show again later. Your own tasks are listed as usual.</p> : teamFailure ? <div className="qh-error" role="status" data-home-team-state={teamFailure}>
            <span>{teamFailure === "incomplete" ? "Some team updates haven't loaded yet." : "Teammates' questions couldn't be loaded: QualityLayer's team service didn't answer. Your own tasks are still listed."}</span>
            <Btn sm onClick={() => app.set({ homeTeamFailure: null })}>Try again</Btn>
          </div> : null}
          {needs.length ? <Queue groups={[{ id: "needs", rows: needsHome, render: (row) => row.ask || row.reply ? <Row key={row.key} r={row} onOpen={() => { app.set({ teamView: "attention", teamOpen: row.id }); app.go({ view: "team" }); }} /> : <Row key={row.key} r={row} /> }]} /> : null}
        </section>
        <section className="qh-sec" data-job="agents" aria-labelledby="qh-running">
          <header className="qh-h">
            <h2 id="qh-running"><Mark state="work" />Running<span className="qh-n">{running.length}</span></h2>
          </header>
          {running.length ? <Queue groups={[{ id: "running", rows: running }]} /> : null}
        </section>
        {draft && quietHome ? <div className="hq-after"><UnfinishedRequest app={app} draft={draft} /></div> : null}
        </>}
        <NoAgent app={app} />
        {quietHome ? <ShippedLately app={app} /> : null}
      </div>
      </>
    );
  }

  /* ── Team: My attention, Everyone, My questions ── */

  // Teammates' shared tasks, illustrative. A teammate's task opens read-only: only its owner approves, stops or resumes it.
  const THEIRS = [
    { id: "t-provision", title: "Provision users from the identity provider", owner: "Anna Keller", initials: "AK", agent: "Codex", project: "platform", step: "plan", ask: "a1", work: "Plan complete · 6 decisions, 1 diagram", checkpoint: "Second opinion folded in", sinceMin: 52 },
    { id: "t-routing", title: "Queue routing interface", owner: "Ben Ortiz", initials: "BO", agent: "Claude Code", project: "infra", step: "verify", tone: "work", label: "Claude Code working", work: "Checking point 8 of 11", checkpoint: "7 of 11 points passed", sinceMin: 64, report: "30 s ago" },
    { id: "t-audit", title: "Audit log export", owner: "Ben Ortiz", initials: "BO", agent: "Codex", project: "web", step: "implement", tone: "stop", label: "Stopped · Ben's move", work: "Stopped in slice 3 of 6 · its work is kept", checkpoint: "Slices 1 and 2 committed", sinceMin: 95, stopped: 20 },
  ];
  const DRAFTED = { a1: "Fifteen minutes is fine for most removals, but not for someone who just left the company. Suggest: keep the 15-minute sync, and let an admin end a user's sessions at once from the account page. Worth one line in the Plan saying so." };

  function theirRow(app, t, now, answered) {
    const first = t.owner.split(" ")[0];
    const open = t.ask && !answered[t.ask];
    const r = { key: t.id, id: t.id, t, title: t.title, project: t.project, tile: app.v.projectTile(t.project), owner: t.owner, initials: t.initials, agent: t.agent, step: t.step, work: t.work, checkpoint: t.checkpoint };
    if (t.ask) return Object.assign(r, open ? { tone: "you", label: "Your answer", sub: first + "'s approval waits on it" } : { tone: "wait", label: first + "'s move", sub: "Your answer is in the Plan's feedback · approving is " + first + "'s" });
    if (t.tone === "stop") return Object.assign(r, { tone: "stop", label: t.label, sub: "Stopped " + fmt.ago(now - (D.T0 - t.stopped * MIN)) + " ago · only " + first + " can resume it" });
    return Object.assign(r, { tone: t.tone, label: t.label, sub: fmt.min(now - (D.T0 - t.sinceMin * MIN)) + " in " + QL.STEP3_LABEL[QL.STEP3[t.step]] + " · last report " + t.report });
  }

  function AskDetail({ app, a, answer = false }) {
    const first = a.from.split(" ")[0];
    const [mode, setMode] = useState(answer ? "reply" : null);
    const answerContext = useRef(null);
    useEffect(() => {
      if (!answer || !mode) return;
      const reveal = () => answerContext.current?.querySelector('[aria-label="Answer the question"]')?.scrollIntoView({ block: "center" });
      reveal();
      window.addEventListener("resize", reveal);
      return () => window.removeEventListener("resize", reveal);
    }, [answer, !!mode]);
    const [drafting, setDrafting] = useState(a.draft ? "ready" : null);
    const [draftAgent, setDraftAgent] = useState("claude");
    const [draftWhere, setDraftWhere] = useState("terminal");
    const draftNames = { claude: "Claude Code", codex: "Codex", pi: "Pi", "oh-my-pi": "Oh My Pi", opencode: "OpenCode", cursor: "Cursor", grok: "Grok", antigravity: "Antigravity", copilot: "GitHub Copilot", other: "my agent" };
    const draftCommand = "Using QualityLayer, answer the team ask " + a.id;
    const [handing, setHanding] = useState(false);
    const timer = useRef(null);
    useEffect(() => () => clearTimeout(timer.current), []);
    const draft = a.draft || DRAFTED[a.id];
    const send = (what, text) => {
      app.set((p) => ({ teamAnswered: Object.assign({}, p.teamAnswered, { [a.id]: { what, text, at: Date.now() } }), teamOpen: a.id }));
      app.toast("Sent to " + first + " · it lands in " + a.task + " › " + a.step + " as feedback. Prototype: nothing left this page.", () => app.set((p) => { const n = Object.assign({}, p.teamAnswered); delete n[a.id]; return { teamAnswered: n, toast: null }; }));
    };
    const startDraft = () => { setDrafting("working"); clearTimeout(timer.current); timer.current = setTimeout(() => setDrafting("ready"), 2600); };
    const others = D.team.members.filter((m) => !m.you && m.name !== a.from);
    return (
      <div className="qa" ref={answerContext} data-answer-context={answer ? "passage" : undefined}>
        <p className="qa-from"><span className="av">{a.initials}</span><span><b>{a.from}</b> asks you about {a.about} in <b>{a.task}</b> › {a.step}</span><span className={"qa-need" + (a.need.startsWith("needed") ? " hold" : "")}>{a.need}</span></p>
        <h3 className="qa-q">{a.q}</h3>
        {a.diagram ? (
          <figure className="dgm qa-ctx">
            <figcaption className="dgm-h"><span>The diagram in {first}'s Plan</span></figcaption>
            <div className="dgm-row">{a.diagram.map((n, i) => <React.Fragment key={i}>{i > 0 ? <span className="dl lbl">{n[1] ? <span>{n[1]}</span> : null}</span> : null}<div className={"dn" + (n[2] ? " on" : "")}>{n[0]}</div></React.Fragment>)}</div>
          </figure>
        ) : null}
        {a.passage ? <blockquote className="qa-passage"><span>The passage in {first}'s Plan</span>{a.passage}</blockquote> : null}
        {drafting === "choice" ? <div data-testid="team-agent-choice" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <b>Draft with my agent <span className="dim" style={{ fontWeight: 400 }}>· it drafts; you send</span></b>
          <QL.Seg label="Team draft run location" value={draftWhere} options={[{ value: "app", label: "In the App", disabled: draftAgent === "other" }, { value: "terminal", label: "In my own agent" }]} onChange={setDraftWhere} />
          <p className="dim">Runs with your agent's own settings. You review and send the draft.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
            <label className="qa-words"><span>Agent</span><QL.Select marks label="Team draft agent" width="100%" value={draftAgent} options={[...["claude", "codex", "pi", "opencode", "cursor", "grok", "antigravity", "copilot"].map((k) => ({ value: k, label: draftNames[k] })), { value: "other", label: "Another agent" }]} onChange={(value) => { setDraftAgent(value); if (value === "other") setDraftWhere("terminal"); }} /></label>
            <label className="qa-words"><span>Works in</span><QL.Select label="Team draft workspace" width="100%" value="shared-documents" options={[{ value: "shared-documents", label: "Only " + first + "'s shared documents" }]} onChange={() => {}} /></label>
          </div>
          {draftWhere === "terminal" ? <><p className="dim">Paste this into {draftNames[draftAgent]}. It reads the question and shared documents, asks what it needs, and sends only after your yes.</p><code data-testid="team-draft-command" style={{ display: "block", overflowWrap: "anywhere" }}>{draftCommand}</code></> : null}
          <div className="qa-acts"><Btn sm onClick={() => setDrafting(null)}>Cancel</Btn><Btn sm pri onClick={draftWhere === "terminal" ? () => app.copy("team-draft", draftCommand) : startDraft}>{draftWhere === "terminal" ? "Copy command" : "Draft with " + draftNames[draftAgent]}</Btn></div>
        </div> : null}
        {drafting === "working" ? <p className="qa-working"><Mark state="work" /><span>Your {draftNames[draftAgent]} drafts an answer from {first}'s Plan at this {a.diagram ? "diagram" : "passage"}, with its own settings. Nothing is sent until you send it.</span></p> : null}
        {drafting === "ready" && !mode ? <div className="qa-draft"><span className="qa-k"><Icon name={QL.ICON.agent} size={13} />Draft by your {draftNames[draftAgent]} · not sent</span><p>{draft}</p></div> : null}
        {mode ? <QL.FeedbackComposer key={mode} answer recipients={[{ value: a.from, label: a.from, kind: "asker" }]} initialText={mode === "edit" ? draft : ""} attachments={false} reachLine={() => "Your answer returns to " + first + " and their agent in this task's Feedback."} send={(_, text) => send(mode === "edit" ? "Edited draft" : "Answered", text)} onCancel={() => setMode(null)} /> : null}
        <div className="qa-acts">
          {mode ? null
            : drafting === "ready" ? <><Btn sm pri icon="send" onClick={() => send("Sent the draft", draft)}>Send the draft</Btn><Btn sm onClick={() => setMode("edit")}>Edit it</Btn></>
            : <><Btn sm pri onClick={() => send("Looks right")}>Looks right</Btn><Btn sm onClick={() => setMode("change")}>Suggest a change</Btn>{drafting ? null : <Btn sm icon={QL.ICON.agent} onClick={() => setDrafting("choice")}>Draft with my agent</Btn>}</>}
          {!mode ? <button type="button" className="lnk muted-lnk" aria-expanded={handing} onClick={() => setHanding(!handing)}>Hand to someone else</button> : null}
        </div>
        {handing && !mode ? <div className="qa-hand" role="group" aria-label="Hand the question to">{others.map((m) => <button key={m.name} type="button" onClick={() => send("Handed to " + m.name.split(" ")[0])}><span className="av">{m.initials}</span>{m.name}</button>)}</div> : null}
        <p className="qa-dest"><Icon name="corner-down-left" size={13} /><span>Your answer goes back into <b>{a.task}</b> › {a.step} as feedback. {first}'s agent reads it{a.need.startsWith("needed") ? " before " + first + " can approve" : ""}.</span></p>
      </div>
    );
  }

  function Answered({ app, a, done }) {
    const first = a.from.split(" ")[0];
    return (
      <div className="qa qa-done">
        <p className="qa-from"><Icon name="check-check" size={14} /><span><b>{done.what}</b>{done.text ? <> · “{done.text.length > 90 ? done.text.slice(0, 90) + "…" : done.text}”</> : null}</span></p>
        <p className="qa-dest"><Icon name="corner-down-left" size={13} /><span>In <b>{a.task}</b> › {a.step} › Feedback. {first} sees it now; {first}'s agent reads it on its next turn.</span><button type="button" className="lnk" onClick={() => app.set((p) => { const n = Object.assign({}, p.teamAnswered); delete n[a.id]; return { teamAnswered: n }; })}>Undo</button></p>
      </div>
    );
  }

  function TheirDetail({ app, r }) {
    const first = r.owner.split(" ")[0];
    const [following, setFollowing] = useState(false);
    const [changes, setChanges] = useState(false);
    const [words, setWords] = useState("");
    const [response, setResponse] = useState(null);
    const [feedback, setFeedback] = useState(false);
    const canReview = r.step === "plan" || r.step === "review";
    return (
      <div className="qa qa-theirs">
        <p className="qa-from"><span className="av">{r.initials}</span><span>Shared by <b>{r.owner}</b> · {STEP_LABEL[r.step]}</span><span className="qa-lock"><Icon name="lock" size={12} />Read-only</span></p>
        <div className="qa-acts">
          <Btn sm icon="file-text" onClick={() => app.toast("Opens " + first + "'s " + STEP_LABEL[r.step] + ". Illustrative preview only.")}>Read the {STEP_LABEL[r.step]}</Btn>
          <Btn sm icon="message-square-plus" onClick={() => setFeedback(!feedback)}>Give feedback</Btn>
          <Btn sm aria-pressed={following} onClick={() => setFollowing(!following)}>{following ? "Following" : "Follow"}</Btn>
          {canReview ? <><Btn sm disabled={!!response} onClick={() => setResponse("You marked the " + STEP_LABEL[r.step] + " as looking right.")}>Looks right</Btn><Btn sm onClick={() => setChanges(!changes)}>Suggest changes</Btn></> : null}
        </div>
        {feedback ? <QL.FeedbackComposer recipients={[{ value: "agent", label: first + "'s agent", kind: "agent" }, { value: r.owner, label: first, kind: "person" }, { value: "audience", label: "Everyone on the task", kind: "audience" }]} reachLine={(recipient, need) => recipient.kind === "agent" ? first + "'s agent reads it on its next turn." : recipient.label + " finds it in Needs you." + (need === "before" ? " Approval waits for an answer." : " The answer returns here.")} send={(_, text) => { setResponse("Feedback sent: " + text); setFeedback(false); }} onCancel={() => setFeedback(false)} /> : null}
        {changes ? <div className="qa-words">
          <label>What should change?<textarea className="field" rows={3} autoFocus value={words} onChange={(event) => setWords(event.target.value)} /></label>
          <p className="qa-dest">Your suggestion goes to {first} and their agent. {first} decides when to approve the task.</p>
          <div className="qa-acts"><Btn sm pri disabled={!words.trim()} onClick={() => { setResponse("Changes suggested: " + words.trim()); setChanges(false); setWords(""); }}>Send changes</Btn><Btn sm onClick={() => setChanges(false)}>Cancel</Btn></div>
        </div> : null}
        {response ? <p role="status" className="qa-dest">{response} Illustrative response; nothing was sent.</p> : null}
        <p className="qa-dest"><Icon name="lock" size={13} /><span>Your feedback and suggestions reach {first} and their agent. Only {first} approves, stops or resumes the task.{following ? " You follow its updates." : ""}</span></p>
      </div>
    );
  }

  /* The Team space, drawn as TeamSpace.tsx draws it: the team's name with its group pills and member count, three tabs, and one panel.
     My attention is the questions teammates asked you, each with the passage or diagram it is about in view; Everyone is what the team
     shares (tasks, artifacts, members, activity); My questions is what you asked others. Sample people and text. `?scale=large` is a
     company-sized team: the task list pages (12, then 25 more) behind a filter, and the members behind theirs. */
  const TEAM_GROUPS = [{ id: "backend", name: "Backend" }, { id: "billing", name: "Billing" }];
  const TEAM_ROWS = [
    { id: "r-provision", title: "Provision users from the identity provider", owner: "Anna Keller", initials: "AK", group: "backend", at: 2, yours: true, line: "Plan · waits on you", task: "t-provision" },
    { id: "r-routing", title: "Queue routing interface", owner: "Ben Ortiz", initials: "BO", group: "backend", at: 5, line: "Verify · checking 8 of 11", task: "t-routing" },
    { id: "r-audit", title: "Audit log export", owner: "Ben Ortiz", initials: "BO", group: "billing", at: 4, line: "Implement · stopped in slice 3 of 6", task: "t-audit" },
    { id: "r-billing", title: "Usage-based billing", owner: "Sam Rivera", initials: "SR", you: true, group: "billing", at: 4, line: "Implement 5/7" },
  ];
  const LARGE_ROWS = (() => {
    const names = D.team.large, nouns = ["export", "retry policy", "audit trail", "rate limits", "invoice preview", "webhook queue", "sign-in", "ledger sync", "search index", "usage meter"];
    const lines = ["Plan", "Plan · 2 of 5 answered", "Plan · waits on you", "Implement 4/9", "Verify · checking 5 of 11", "Verify · waits on you"];
    return Array.from({ length: 40 }, (_, i) => { const who = names[(i * 3) % names.length]; return { id: "r-large-" + i, title: "Improve the " + nouns[i % nouns.length] + (i >= nouns.length ? " " + (Math.floor(i / nouns.length) + 1) : ""), owner: who.name, initials: who.initials, group: i % 2 ? "billing" : "backend", at: i % 7, line: lines[i % lines.length] }; });
  })();
  const TEAM_PAGE = 12, TEAM_MORE = 25;
  const NEED_WORD = (a) => (a.need.startsWith("needed") ? "Before approval" : "Opinion only");
  const OPEN_WORDS = (a) => "Open the " + a.step + " at this " + (a.diagram ? "diagram" : "passage");
  const TeamAvatar = ({ initials, small }) => <span className={"av" + (small ? " xs" : "")} aria-hidden="true">{initials}</span>;

  /** One question to you: who asked what about what, the scope in view, and how to deal with it (QuestionItem in TeamSpace.tsx). */
  function TeamQuestion({ app, a, receipt, mark }) {
    const first = a.from.split(" ")[0];
    const [mode, setMode] = useState(null);
    const [drafting, setDrafting] = useState(a.draft ? "ready" : null);
    const [draftAgent, setDraftAgent] = useState("claude");
    const [draftWhere, setDraftWhere] = useState("terminal");
    const [handing, setHanding] = useState(false);
    const draftNames = { claude: "Claude Code", codex: "Codex", pi: "Pi", "oh-my-pi": "Oh My Pi", opencode: "OpenCode", cursor: "Cursor", grok: "Grok", antigravity: "Antigravity", copilot: "GitHub Copilot", other: "my agent" };
    const draftCommand = "Using QualityLayer, answer the team ask " + a.id;
    const timer = useRef(null);
    useEffect(() => () => clearTimeout(timer.current), []);
    const draft = a.draft || DRAFTED[a.id];
    const send = (what, text) => {
      app.set((p) => ({ teamAnswered: Object.assign({}, p.teamAnswered, { [a.id]: { what, text, at: Date.now() } }), teamOpen: a.id }));
      app.toast("Sent to " + first + " · it lands in " + a.task + " › " + a.step + " as feedback. Prototype: nothing left this page.", () => app.set((p) => { const n = Object.assign({}, p.teamAnswered); delete n[a.id]; return { teamAnswered: n, toast: null }; }));
    };
    const startDraft = () => { setDrafting("working"); clearTimeout(timer.current); timer.current = setTimeout(() => setDrafting("ready"), 2600); };
    const others = D.team.members.filter((m) => !m.you && m.name !== a.from);
    return (
      <li className="q-item q-ask" data-testid="for-you-card" data-ask={a.id}>
        <TeamAvatar initials={a.initials} />
        <div>
          <div className="kind">{a.from} asked you about {a.about} · {a.task} · {a.step} · <span className="whole">{NEED_WORD(a)}</span> · <span className="whole" data-testid="ask-age">{a.when}</span></div>
          <div className="what">“{a.q}”</div>
        </div>
        <div className="acts">
          {receipt ? <span className="q-sent" role="status"><Icon name="check-check" size={13} /> {receipt}</span> : null}
          {!receipt && !mode && drafting === "ready" ? <><Btn sm onClick={() => send("Sent the draft", draft)}>Send the draft</Btn><Btn sm onClick={() => setMode("edit")}>Edit it</Btn></> : null}
          {!receipt && !mode && drafting !== "ready" ? <><Btn sm icon={QL.ICON["looks.right"]} onClick={() => send("Looks right")}>Looks right</Btn><Btn sm icon={QL.ICON["suggest.changes"]} onClick={() => setMode("change")}>Suggest a change</Btn></> : null}
        </div>
        <div className="full" style={{ gridColumn: "2 / -1", display: "grid", gap: 10 }}>
          {a.diagram ? (
            <div className="scope scope-diagram" data-testid="ask-scope"><figure className="dgm qa-ctx" style={{ margin: 0 }}>
              <figcaption className="dgm-h"><span>The diagram in {first}'s {a.step}</span></figcaption>
              <div className="dgm-row">{a.diagram.map((n, i) => <React.Fragment key={i}>{i > 0 ? <span className="dl lbl">{n[1] ? <span>{n[1]}</span> : null}</span> : null}<div className={"dn" + (n[2] ? " on" : "")}>{n[0]}</div></React.Fragment>)}</div>
            </figure></div>
          ) : a.passage ? <div className="scope" data-testid="ask-scope"><p className="quote"><span className="lead">The passage:</span> “{a.passage}”</p></div> : null}
          {!receipt && drafting === "ready" && !mode ? <div className="draft"><span className="title"><i />Draft by your {draftNames[draftAgent]} · not sent</span><p>{draft}</p></div> : null}
          {!receipt && drafting === "working" && !mode ? <p className="agentwork" data-testid="ask-working">{draftNames[draftAgent]} drafts an answer…</p> : null}
          {mode ? <QL.FeedbackComposer key={mode} answer recipients={[{ value: a.from, label: a.from, kind: "asker" }]} initialText={mode === "edit" ? draft : ""} attachments={false} reachLine={() => "Goes to " + first + " and into " + a.task + "."} send={(_, text) => send(mode === "edit" ? "Edited draft" : mode === "change" ? "Suggested a change" : "Answered", text)} onCancel={() => setMode(null)} /> : null}
          {drafting === "choice" ? <div data-testid="team-agent-choice" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <b>Draft with my agent <span className="dim" style={{ fontWeight: 400 }}>· it drafts; you send</span></b>
            <QL.Seg label="Team draft run location" value={draftWhere} options={[{ value: "app", label: "In the App", disabled: draftAgent === "other" }, { value: "terminal", label: "In my own agent" }]} onChange={setDraftWhere} />
            <p className="dim">Runs with your agent's own settings. You review and send the draft.</p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 12 }}>
              <label className="qa-words"><span>Agent</span><QL.Select marks label="Team draft agent" width="100%" value={draftAgent} options={[...["claude", "codex", "pi", "opencode", "cursor", "grok", "antigravity", "copilot"].map((k) => ({ value: k, label: draftNames[k] })), { value: "other", label: "Another agent" }]} onChange={(value) => { setDraftAgent(value); if (value === "other") setDraftWhere("terminal"); }} /></label>
              <label className="qa-words"><span>Works in</span><QL.Select label="Team draft workspace" width="100%" value="shared-documents" options={[{ value: "shared-documents", label: "Only " + first + "'s shared documents" }]} onChange={() => {}} /></label>
            </div>
            {draftWhere === "terminal" ? <><p className="dim">Paste this into {draftNames[draftAgent]}. It reads the question and shared documents, asks what it needs, and sends only after your yes.</p><code data-testid="team-draft-command" style={{ display: "block", overflowWrap: "anywhere" }}>{draftCommand}</code></> : null}
            <div className="qa-acts"><Btn sm onClick={() => setDrafting(null)}>Cancel</Btn><Btn sm pri onClick={draftWhere === "terminal" ? () => app.copy("team-draft", draftCommand) : startDraft}>{draftWhere === "terminal" ? "Copy command" : "Draft with " + draftNames[draftAgent]}</Btn></div>
          </div> : null}
          {handing && !mode ? <div className="compose"><p className="note">Pass it to someone better placed. {first} sees who has it now.</p><div className="people" role="group" aria-label="Hand the question to">{others.map((m) => <button key={m.name} type="button" className="person" onClick={() => send("Handed to " + m.name.split(" ")[0])}><TeamAvatar initials={m.initials} small />{m.name.split(" ")[0]}</button>)}</div><div className="row"><Btn sm quiet onClick={() => setHanding(false)}>Cancel</Btn></div></div> : null}
          {!receipt && !mode ? <div className="links">
            <Btn sm quiet icon="message-square" onClick={() => setMode("reply")}>Reply in your words</Btn>
            {drafting === null ? <Btn sm quiet icon={QL.ICON.agent} onClick={() => setDrafting("choice")}>Draft with my agent</Btn> : null}
            <Btn sm quiet icon="user-round" aria-expanded={handing} onClick={() => setHanding(!handing)}>Hand to someone else</Btn>
            <button type="button" className="lnk right" onClick={() => app.toast("Opens " + first + "'s " + a.step + ". Illustrative preview only.")}>{OPEN_WORDS(a)}</button>
          </div> : null}
        </div>
      </li>
    );
  }

  function Team({ app }) {
    const { s } = app;
    const now = QL.useNow(1000);
    const view = s.teamView || "attention";
    const setView = (teamView) => app.set({ teamView, teamOpen: null });
    const large = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("scale") === "large";
    const [pill, setPill] = useState("all");
    const [find, setFind] = useState("");
    const [shown, setShown] = useState(TEAM_PAGE);
    const [memberFind, setMemberFind] = useState("");
    const [memberShown, setMemberShown] = useState(TEAM_PAGE);
    const answered = s.teamAnswered || {};
    const people = large ? D.team.large : D.team.members;
    const asks = D.team.asks;
    const open = asks.filter((a) => !answered[a.id]);
    const receiptOf = (a) => { const d = answered[a.id]; return d ? (d.what.startsWith("Handed") ? d.what.toLowerCase() : d.what === "Looks right" ? "looks right" : d.what === "Sent the draft" ? "draft sent" : d.what.startsWith("Suggested") ? "change suggested" : "answered") : null; };
    const everyone = TEAM_ROWS.concat(large ? LARGE_ROWS : []);
    const rows = pill === "all" ? everyone : everyone.filter((r) => r.group === pill);
    const needle = find.trim().toLowerCase();
    const matched = rows.filter((r) => !needle || (r.title + " " + r.owner).toLowerCase().includes(needle));
    const listed = matched.slice(0, shown), more = matched.length - listed.length;
    const mineAsks = (s.myAsks || []).map((m) => ({ id: m.id, to: m.to, task: m.task, q: m.q, need: m.need, state: m.state })).concat(D.team.mine);
    const replies = D.team.feed.filter((f) => f.text.startsWith("answered your question"));
    const askedCount = mineAsks.length + replies.length;
    const memberMatch = people.filter((p) => !memberFind.trim() || p.name.toLowerCase().includes(memberFind.trim().toLowerCase()));
    const memberList = memberMatch.slice(0, memberShown), memberMore = memberMatch.length - memberList.length;
    const feed = D.team.feed;
    const tabs = [["attention", "My attention", open.length, true], ["everyone", "Everyone", rows.length + 1], ["questions", "My questions", askedCount]];
    const tabKeys = (e) => { if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return; e.preventDefault(); const i = tabs.findIndex((t) => t[0] === view); const n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length]; setView(n[0]); setTimeout(() => { const el = document.getElementById("team-tab-" + n[0]); el && el.focus(); }, 0); };
    const track = (r) => <span className="q-track" aria-hidden="true">{STEPS.map((id, i) => <i key={id} className={i < r.at ? "d" : i === r.at ? (r.yours ? "y" : "n") : ""} />)}</span>;
    return (
      <div className="q-team-space" data-testid="team-space" style={{ minHeight: 0, flex: 1, width: "100%", overflow: "auto" }}>
        <div className="q-page">
          <div className="row">
            <h1>{D.team.name}</h1>
            <fieldset className="bv-seg" style={{ margin: 0, minWidth: 0, border: 0, padding: 0 }}><legend className="cv-sr">Groups</legend>{[{ value: "all", label: "All" }].concat(TEAM_GROUPS.map((g) => ({ value: g.id, label: g.name }))).map((o) => <button key={o.value} type="button" className={pill === o.value ? "on" : ""} aria-pressed={pill === o.value} onClick={() => { setPill(o.value); setShown(TEAM_PAGE); }}>{o.label}</button>)}</fieldset>
          </div>
          <p>{people.length} members</p>
          {s.homeTeamFailure === "incomplete" ? <div className="qh-error" role="status" data-team-updates-state="incomplete"><span>Some team updates haven't loaded yet.</span><Btn sm onClick={() => app.set({ homeTeamFailure: null })}>Try again</Btn></div> : null}
        </div>
        <div className="team-tabs" role="tablist" aria-label="Team views" onKeyDown={tabKeys} data-testid="team-tabs">
          {tabs.map(([id, label, n, you]) => <button key={id} id={"team-tab-" + id} type="button" role="tab" aria-selected={view === id} aria-controls="team-panel" tabIndex={view === id ? 0 : -1} onClick={() => setView(id)}>{label}<span className={you && n ? "team-tab-n you" : "team-tab-n"}>{n}</span></button>)}
        </div>
        <div className="q-body" style={{ paddingTop: 16, display: "flex", flexDirection: "column" }} id="team-panel" role="tabpanel" aria-labelledby={"team-tab-" + view}>
          {view === "attention" && asks.length === 0 ? <p className="q-team-empty" data-testid="attention-calm">Nothing waits on you. A teammate's question shows here, with the passage or diagram it is about; your answer goes back into their task.</p> : null}
          {view === "attention" && asks.length ? (
            <section className={open.length ? "q-calls" : "q-calls q-calm"} data-testid="questions-for-you" aria-label="Questions for you">
              <div className="q-calls-h"><Mark state={open.length ? "you" : "done"} /><span className="title">Questions for you</span><span className="side">{open.length ? open.length + " open" : "none open"}</span></div>
              <ul className="q-items">{asks.map((a) => <TeamQuestion key={a.id} app={app} a={a} receipt={receiptOf(a)} />)}</ul>
            </section>
          ) : null}
          {view === "questions" ? (
            <section className="q-sec" aria-label="Your questions to others">
              <div className="q-h">Your questions to others <span className="count">{askedCount}</span></div>
              <div className="q-list">
                {mineAsks.map((m) => (
                  <div className="q-out" key={m.id} data-testid="asked-by-you">
                    <TeamAvatar initials={m.to[0].toUpperCase()} small />
                    <span className="t">{m.to} · {m.task}</span>
                    <span className="stand" data-testid="stand"><span className="first">{m.state}</span></span>
                    <span className="acts"><span className="q-out-question">“{m.q}” · {m.need === "opinion only" ? "Opinion only" : "Before approval"}</span><Btn sm onClick={() => app.toast("Nudge recorded for " + m.to + ". Prototype: nothing was sent.")}>Remind</Btn><Btn sm quiet icon="user-round" onClick={() => app.toast("Hand to…: choose someone in the model only.")}>Hand to…</Btn><Btn sm quiet onClick={() => app.toast("Withdrawn in the model only.")}>Withdraw</Btn></span>
                  </div>
                ))}
                {replies.map((f) => (
                  <div className="q-out" key={f.text}>
                    <TeamAvatar initials={f.who} small />
                    <span className="t">{f.name} · {f.task}</span>
                    <span className="stand">{f.text.replace("answered your question: ", "")}</span>
                    <span className="acts"><Btn sm quiet onClick={() => app.toast("Opens " + f.task + " › Feedback. Illustrative preview only.")}>Open</Btn></span>
                    <span className="said"><span className="who">{f.name}</span> · “{f.text.replace("answered your question: ", "")}”</span>
                  </div>
                ))}
                {askedCount === 0 ? <p className="q-team-empty">None open. Ask from any passage, diagram or artifact in a task: Feedback › Ask the team.</p> : null}
              </div>
            </section>
          ) : null}
          {view === "everyone" ? (
            <>
              <section className="q-sec" aria-label="Shared with the team">
                <div className="q-h" title="Read-only for others">Shared with the team <span className="count">{rows.length} tasks</span></div>
                {rows.length > TEAM_PAGE ? <input className="field q-people-find" type="search" aria-label="Filter shared tasks" placeholder="Filter by task or person" value={find} onChange={(e) => { setFind(e.target.value); setShown(TEAM_PAGE); }} data-testid="team-task-filter" /> : null}
                <div className="q-list">
                  <ul style={{ margin: 0, display: "grid", listStyle: "none", padding: 0 }}>
                    {listed.map((r) => (
                      <li className="q-run who" key={r.id} data-testid="working-now">
                        <TeamAvatar initials={r.initials} small />
                        <button type="button" className="t" onClick={() => app.toast("Opens " + r.owner.split(" ")[0] + "'s task read-only. Illustrative preview only.")}>{r.title} · {r.you ? "you" : r.owner}</button>
                        {track(r)}
                        <span className="live">{r.line}</span>
                      </li>
                    ))}
                  </ul>
                  {needle && matched.length === 0 ? <p className="q-team-empty">No shared task matches.</p> : null}
                  {more > 0 ? <button type="button" className="lnk" style={{ alignSelf: "flex-start", padding: "10px 16px" }} data-testid="team-tasks-more" onClick={() => setShown((was) => was + TEAM_MORE)}>Show {Math.min(more, TEAM_MORE)} more{more > TEAM_MORE ? " · " + more + " left" : ""}</button> : null}
                </div>
              </section>
              <section className="q-sec" aria-label="Members">
                <div className="q-h">Members <span className="count">{people.length}</span></div>
                {people.length > TEAM_PAGE ? <input className="field q-people-find" type="search" aria-label="Find a member" placeholder="Find a member" value={memberFind} onChange={(e) => { setMemberFind(e.target.value); setMemberShown(TEAM_PAGE); }} /> : null}
                <div className="q-list">
                  {memberList.map((p) => <div className="q-member" key={p.name}><TeamAvatar initials={p.initials} /><span>{p.name}{p.you ? " · you" : ""}</span></div>)}
                  {memberMore > 0 ? <button type="button" className="lnk" style={{ alignSelf: "flex-start", padding: "10px 16px" }} onClick={() => setMemberShown((was) => was + TEAM_MORE)}>Show {Math.min(memberMore, TEAM_MORE)} more{memberMore > TEAM_MORE ? " · " + memberMore + " left" : ""}</button> : null}
                </div>
              </section>
              {feed.length ? (
                <details className="st-fold">
                  <summary><b>Team activity</b><span className="line">today · {feed.length} updates</span><Icon name="chevron-right" size={14} className="chev" /></summary>
                  <div className="inside"><ul style={{ margin: 0, display: "grid", listStyle: "none", padding: 0 }} data-testid="team-feed">{feed.map((f) => <li className="q-ship" key={f.text + f.task} data-testid="feed-entry"><TeamAvatar initials={f.who} small /><span className="t" style={{ cursor: "default" }}>{f.name} · {f.task}</span><span className="how">{f.text}</span><span /><span className="cost">{f.when} ago</span></li>)}</ul></div>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    );
  }

  /* ── Artifacts: the Library ──
     The reusable artifacts of every project, one compact row each, grouped by project and folded when there are many.
     A task's working drafts stay in that task's Files; a row only says which task is changing it, and links there.
     Archive, Copy to, Also show and Delete act on the model's records only (see library-capabilities.md). */

  const PAGE = 8, MORE = 25;
  const agoWords = (ms) => {
    const m = Math.max(0, Math.round(ms / MIN));
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    const h = Math.round(m / 60);
    if (h < 24) return h + " h ago";
    const d = Math.round(h / 24);
    if (d < 14) return d + " d ago";
    if (d < 60) return Math.round(d / 7) + " w ago";
    return Math.round(d / 30) + " mo ago";
  };
  const slugOf = (t) => t.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const SORTS = [["changed", "Recently changed"], ["name", "Name A–Z"], ["pages", "Most pages"], ["busy", "Being changed first"]];
  const libraryUpdatedAt = (rec) => Math.max(rec.updatedAt || 0, rec.sourceUpdatedAt || 0, rec.registrationUpdatedAt || 0, rec.committedAt || 0);
  const sorter = (k) => (k === "name" ? (a, b) => a.title.localeCompare(b.title)
    : k === "pages" ? (a, b) => b.pages.length - a.pages.length || libraryUpdatedAt(b) - libraryUpdatedAt(a)
    : k === "busy" ? (a, b) => b.changing.length - a.changing.length || libraryUpdatedAt(b) - libraryUpdatedAt(a)
    : (a, b) => libraryUpdatedAt(b) - libraryUpdatedAt(a));
  /** Pages two or more open tasks change at once: they will meet at Review. */
  const conflictOf = (rec) => { const seen = {}; rec.changing.forEach((c) => c.pages.forEach((p) => { seen[p] = (seen[p] || 0) + 1; })); return Object.keys(seen).filter((p) => seen[p] > 1); };
  const folderIn = (where, name) => (where === "mac" ? "docs/artifacts/" + name + ".html" : ".qualitylayer/artifacts/" + name + "/");
  const label = (app, id) => app.v.projectTile(id).label;
  const taskTitle = (id) => (id === "billing" ? T.title : (D.projectTasks.find((t) => t.id === id) || {}).title || id);
  /** Highlights what the search matched. */
  const hl = (text, q) => {
    if (!q || !text) return text;
    const i = text.toLowerCase().indexOf(q.toLowerCase());
    return i < 0 ? text : <>{text.slice(0, i)}<mark className="lb-hit">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
  };
  const matches = (app, rec, q) => !q || [rec.title, rec.name, rec.purpose, rec.pages.join(" "), label(app, rec.project)].join(" ").toLowerCase().includes(q.toLowerCase());
  /** Why a row matches when its name and description don't say so: a page, its folder name (a rename keeps it) or its project. */
  const whyMatch = (app, rec, q) => {
    const l = (q || "").toLowerCase();
    if (!l || rec.title.toLowerCase().includes(l) || rec.purpose.toLowerCase().includes(l)) return null;
    const pg = rec.pages.find((p) => p.toLowerCase().includes(l));
    if (pg) return <>Page “{hl(pg, q)}”</>;
    if (rec.name.includes(l)) return <>Folder <code>{hl(rec.name, q)}</code>, which a rename keeps</>;
    const pl = label(app, rec.project);
    return pl.toLowerCase().includes(l) ? <>In {hl(pl, q)}</> : null;
  };

  /* ── One path between a task and the Library ──
     Open a Library artifact from anywhere and its Back returns to exactly where you were: the Artifacts list (folds, search,
     paging, scroll, the row focused), a task step with Files open, a draft in the artifact viewer, or the artifact you came from.
     A task's draft opened from a Library artifact comes back to that artifact the same way. */
  const draftTitle = (id) => ((T.plan.artifacts.find((d) => d.id === id) || {}).title || id);
  function openLibrary(app, rec, extra) {
    const { s } = app;
    const r = s.route;
    const from = r.view === "artifacts" ? { label: "Back to Artifacts", route: { view: "artifacts" }, rowContext: document.activeElement.closest("[data-library-location]")?.dataset.libraryLocation }
      : r.view === "artifact" ? { label: "Back to the draft " + draftTitle(r.artifactId), route: r, readFrom: s.readFrom, reading: false, railOpen: s.railOpen, railTab: s.railTab, full: s.full }
      : r.view === "task" ? { label: "Back to " + (s.reading && r.file ? r.file : STEP_LABEL[r.step] || "the task"), route: r, readFrom: s.readFrom, reading: s.reading, railOpen: s.railOpen, railTab: s.railTab, full: s.full }
      : r.view === "lasting" ? (r.artifactName === rec.id ? s.libFrom : { label: "Back to " + ((lib.get(s, r.artifactName) || {}).title || "the artifact"), route: r, prev: s.libFrom })
      : { label: "Back to " + (r.view === "home" ? "Home" : r.view === "team" ? "Team" : r.view === "settings" ? "Settings" : "Artifacts"), route: { view: r.view } };
    app.set({ libFrom: from, artifactCommenting: false, sheet: false, pop: null });
    app.go(Object.assign({ view: "lasting", artifactName: rec.id, page: null, dtab: null }, extra || {}));
  }
  function libBack(app) {
    const { s } = app;
    const f = s.libFrom;
    if (!f) { app.set({ libReturnTo: s.route.artifactName }); app.go({ view: "artifacts" }); return; }
    app.set({ route: f.route, libFrom: f.prev || null, libReturnTo: f.route.view === "artifacts" ? s.route.artifactName : s.libReturnTo, libReturnContext: f.rowContext || null, readFrom: f.readFrom !== undefined ? f.readFrom : s.readFrom, reading: !!f.reading, railOpen: f.railOpen !== undefined ? f.railOpen : s.railOpen, railTab: f.railTab || s.railTab, full: !!f.full, pop: null });
  }
  /** A task's draft in the artifact viewer, opened from the Library (an artifact or a row): its Back returns there, and the task's
      Files open beside it so the draft is seen in its task. */
  function openDraft(app, id, opts) {
    const { s } = app;
    app.set({ route: Object.assign({}, s.route, { view: "artifact", artifactId: id }), readFrom: { label: (opts && opts.label) || "Back", route: s.route, libFrom: s.libFrom }, libReturnTo: (opts && opts.returnTo) || s.libReturnTo, reading: false, pop: null, full: false, railOpen: app.width > 640 ? true : s.railOpen, railTab: "files" });
  }
  /** A library write as the model makes it: a short busy state (a second click does nothing), and the failure the prototype
      strip can arm, which keeps everything typed and says what to do. */
  function useWrite() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(null);
    const lock = useRef(false);
    const run = (what, fn) => {
      if (lock.current) return;
      lock.current = true; setBusy(true); setError(null);
      setTimeout(() => {
        const a = window.__qlApp;
        lock.current = false; setBusy(false);
        // Closed while it was writing (Escape, a click outside): nothing is written.
        if (!a || !a.s.dialog || !a.s.dialog.startsWith("lib-")) return;
        if (a.s.libFail) { a.set({ libFail: false }); setError(what + " could not be written (simulated: the folder was read-only). Nothing changed; what you typed is kept. Try again."); return; }
        fn();
      }, 450);
    };
    return [busy, error, run];
  }

  const favoritesOf = (s) => s.libFavorites || QL.libraryFixture("small").filter((r) => r.name === "app-model").map((r) => r.id);

  function LibFavoriteButton({ app, rec }) {
    const selected = favoritesOf(app.s).includes(rec.id);
    return <button type="button" className="lb-star" data-favorite={rec.id} aria-pressed={selected} aria-label={(selected ? "Remove " : "Add ") + rec.title + (selected ? " from favorites" : " to favorites")} title={selected ? "Remove from favorites" : "Add to favorites"} onClick={() => lib.favorite(app, rec, !selected)}>
      <svg className="ic" width="15" height="15" viewBox="0 0 24 24" fill={selected ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.78 5.63 6.22.9-4.5 4.39 1.06 6.2L12 17.2l-5.56 2.92 1.06-6.2L3 9.53l6.22-.9L12 3Z" /></svg>
    </button>;
  }

  function LibFavoriteError({ app }) {
    const error = app.s.libFavoriteError;
    if (!error) return null;
    const rec = lib.get(app.s, error.id);
    return <div className="lb-favorite-error" role="alert"><span>{error.message || "Could not update favorites. Your favorites have not changed."}</span>{rec ? <Btn sm onClick={() => lib.favorite(app, rec, error.selected)}>Retry</Btn> : null}<Btn sm quiet onClick={() => app.set({ libFavoriteError: null })}>Dismiss</Btn></div>;
  }

  /** Library and favorite changes are simulated in this model. */
  const lib = {
    get: (s, id) => (s.lib || []).find((x) => x.id === id) || null,
    patch: (app, id, patch) => app.set((p) => ({ lib: p.lib.map((x) => (x.id === id ? Object.assign({}, x, patch) : x)) })),
    favorite: (app, rec, selected) => {
      if (selected && !favoritesOf(app.s).includes(rec.id) && favoritesOf(app.s).length >= 500) { app.set({ libFavoriteError: { id: rec.id, selected, message: "You have 500 favorites. Remove one before adding another." } }); return; }
      if (app.s.libFail) { app.set({ libFail: false, libFavoriteError: { id: rec.id, selected } }); return; }
      const focusWasRemoved = !selected && document.activeElement.closest(".lb-favorites");
      app.set((s) => ({ libFavorites: selected ? [...new Set(favoritesOf(s).concat(rec.id))] : favoritesOf(s).filter((id) => id !== rec.id), libFavoriteError: null }));
      app.toast((selected ? "Added “" : "Removed “") + rec.title + (selected ? "” to your favorites." : "” from your favorites."));
      if (focusWasRemoved) requestAnimationFrame(() => document.getElementById("library-favorites-heading")?.focus({ preventScroll: true }));
    },
    /** Problems with a folder name in a project: none, or the sentence to show. */
    nameProblem: (app, project, name, where) => {
      if (!name) return "Give it a name with at least one letter or digit.";
      if (name.length > 100) return "That name is too long; keep it under 100 characters.";
      const clash = (app.s.lib || []).find((x) => x.project === project && x.name === name);
      if (!clash) return null;
      return label(app, project) + " already has " + folderIn(where, name) + (clash.archived ? " (archived). Restore that one, or choose another name." : ": choose another name.");
    },
    open: (app, rec, extra) => openLibrary(app, rec, extra),
    ask: (app, kind, target) => { QL._libReturn = document.activeElement; app.set({ dialog: "lib-" + kind, libTarget: target }); },
    archive: (app, rec) => {
      lib.patch(app, rec.id, { archived: Date.now() });
      app.toast("Archived “" + rec.title + "”. Hidden from the Library" + (rec.changing.length ? "; " + taskTitle(rec.changing[0].task) + " still drafts on it." : "; Archived lists it."), () => { lib.patch(app, rec.id, { archived: null }); app.set({ toast: null }); });
    },
    restore: (app, rec) => {
      const was = rec.archived;
      lib.patch(app, rec.id, { archived: null });
      app.toast("Restored “" + rec.title + "” to the " + label(app, rec.project) + " Library.", () => { lib.patch(app, rec.id, { archived: was }); app.set({ toast: null }); });
    },
    stopShowing: (app, rec, project) => {
      lib.patch(app, rec.id, { alsoIn: rec.alsoIn.filter((x) => x !== project) });
      app.toast("“" + rec.title + "” no longer shows in " + label(app, project) + ". It stays in " + label(app, rec.project) + ".", () => { lib.patch(app, rec.id, { alsoIn: rec.alsoIn }); app.set({ toast: null }); });
    },
  };

  /** Rename, Duplicate, Copy or show elsewhere, Archive or Restore, Delete: the same menu on a row and in the artifact itself. */
  function LibMenu({ app, rec, here, inViewer, viewerTools = [] }) {
    const [open, setOpen] = useState(false);
    const btn = useRef(null), menu = useRef(null);
    // Drawn as a fixed layer inside the window, above or below its button, so a card or row never cuts it.
    const place = QL.usePopupPlace(menu, (el) => btn.current || el.parentElement, open);
    useEffect(() => {
      if (!open) return undefined;
      const m = menu.current;
      if (m && place) { const first = m.querySelector("[role=menuitem]"); if (first && !m.contains(document.activeElement)) first.focus({ preventScroll: true }); }
      const onDown = (e) => { if (menu.current && !menu.current.contains(e.target) && btn.current && !btn.current.contains(e.target)) setOpen(false); };
      document.addEventListener("mousedown", onDown);
      return () => document.removeEventListener("mousedown", onDown);
    }, [open, !!place]);
    const close = (refocus) => { setOpen(false); if (refocus && btn.current) btn.current.focus(); };
    const keys = (e) => {
      const items = Array.from(menu.current.querySelectorAll("[role=menuitem]"));
      const i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
      else if (e.key === "Home") { e.preventDefault(); items[0].focus(); }
      else if (e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); }
      else if (e.key === "Tab") close(false);
    };
    const run = (fn) => () => { QL._libReturn = btn.current; setOpen(false); fn(); };
    const item = (key, icon, text, fn, danger) => <button key={key} type="button" role="menuitem" tabIndex={-1} className={"mi" + (danger ? " danger" : "")} onClick={run(fn)}><Icon name={icon} size={14} /><span>{text}</span><span className="n" /></button>;
    const listedHere = here && here !== rec.project;
    return (
      <span className="lb-mw">
        <button ref={btn} type="button" className={inViewer ? "btn sm lb-vmore" : "lb-more"} aria-haspopup="menu" aria-expanded={open} aria-label={(inViewer ? "More: this artifact" : "Actions for " + rec.title)} onClick={() => setOpen(!open)}>
          <Icon name="ellipsis" size={14} />
        </button>
        {open ? (
          <div ref={menu} role="menu" aria-label={"Actions for " + rec.title} className="pop menu lb-menu" style={place || { visibility: "hidden" }} onKeyDown={keys}>
            {inViewer ? null : item("o", "eye", "Open", () => lib.open(app, rec))}
            {inViewer ? viewerTools.map((tool) => <React.Fragment key={tool.key}>{item(tool.key, tool.icon, tool.text, tool.run)}{tool.key === "information" ? <div className="menu-sep" /> : null}</React.Fragment>) : null}
            {item("r", "pencil", "Rename…", () => lib.ask(app, "rename", { id: rec.id }))}
            {item("d", "copy", "Duplicate…", () => lib.ask(app, "copy", { id: rec.id, to: rec.project }))}
            {item("c", "folder-plus", "Copy or show in another project…", () => lib.ask(app, "copy", { id: rec.id, to: null }))}
            {listedHere ? item("u", "eye-off", "Stop showing in " + label(app, here), () => lib.stopShowing(app, rec, here)) : null}
            <div className="menu-sep" />
            {rec.archived ? item("a", "rotate-ccw", "Restore to the Library", () => lib.restore(app, rec)) : item("a", "archive", "Archive", () => lib.archive(app, rec))}
            {item("x", "trash-2", "Delete…", () => lib.ask(app, "delete", { id: rec.id }), true)}
          </div>
        ) : null}
      </span>
    );
  }

  /** Who is changing an artifact now: one task's chip opens its draft; two tasks on one page say so. */
  function Changing({ app, rec }) {
    if (!rec.changing.length) return null;
    const clash = conflictOf(rec);
    const c = rec.changing[0];
    const many = clash.length > 0 || rec.changing.length > 1;
    const info = QL.taskInfo(app, c.task);
    // One chip for the one fact: the branch mark and the task's name (or the count); amber only when it waits on the person.
    const waits = clash.length > 0 || rec.changing.some((x) => QL.taskInfo(app, x.task).state === "you");
    const words = clash.length ? rec.changing.length + " tasks change " + clash[0] : many ? rec.changing.length + " tasks changing it" : info.title;
    const go = () => (many ? lib.open(app, rec, { dtab: "activity" }) : c.task === "billing" && c.drafts && c.drafts.length ? openDraft(app, c.drafts[0], { label: "Back to Artifacts", returnTo: rec.id }) : app.openTask(c.task));
    const title = many ? (clash.length ? rec.changing.map((x) => taskTitle(x.task)).join(" and ") + " both change " + clash.join(", ") + ". They meet at Review." : words) : info.title + " · " + info.step + (c.pages.length ? " · changes " + c.pages.join(", ") : "") + " · opens its draft";
    return <button type="button" className="lb-chg" data-tone={waits ? "you" : undefined} title={title} onClick={go}><Icon name="git-branch" size={12} /><span>{words}</span></button>;
  }

  function LibRow({ app, rec, here, q, favorite }) {
    const { s } = app;
    const location = favorite ? "favorites" : here;
    const open = s.libPreview === rec.id + "@" + location;
    const listed = !favorite && here !== rec.project;
    const id = "lbp-" + rec.id.replace(/[^a-z0-9]/g, "-") + "-" + location;
    return (
      <li className="lb-row" data-library-location={location} data-open={open ? "1" : undefined}>
        <div className="lb-grid">
          <button type="button" className="lb-prev" aria-expanded={open} aria-controls={id} aria-label={(open ? "Hide the preview of " : "Preview ") + rec.title} onClick={() => app.set({ libPreview: open ? null : rec.id + "@" + location })}><Icon name="chevron-right" size={14} /></button>
          <span className="lb-main">
            <button type="button" className="lb-title" data-lib={rec.id} onClick={() => lib.open(app, rec)}>{hl(rec.title, q)}</button>
            {q && !matches(app, rec, q) ? <span className="lb-purpose lb-kept">Renamed · no longer matches “{q}”; it stays listed until you change the search</span>
              : whyMatch(app, rec, q) ? <span className="lb-purpose lb-why">Matches: {whyMatch(app, rec, q)}</span>
              : <span className="lb-purpose" title={rec.purpose || undefined}>{favorite ? <><span className="lb-favorite-project">{label(app, rec.project)}</span> · </> : null}{hl(rec.purpose, q)}</span>}
          </span>
          <span className="lb-pages">{fmt.plural(rec.pages.length, "page")}</span>
          <span className="lb-when">{rec.archived ? "archived " + agoWords(Date.now() - rec.archived) : agoWords(Date.now() - libraryUpdatedAt(rec))}</span>
          <span className="lb-ctx">
            {rec.archived ? <Btn sm onClick={() => lib.restore(app, rec)}>Restore</Btn>
              : rec.changing.length ? <Changing app={app} rec={rec} />
              : listed ? <span className="lb-from"><Tile f={app.v.projectTile(rec.project)} xs />from {label(app, rec.project)}</span>
              : rec.where === "mac" ? <span className="lb-dim"><Icon name="monitor" size={12} />only on this computer</span>
              : rec.alsoIn.length ? <span className="lb-dim">also in {rec.alsoIn.map((p) => <span key={p} className="lb-also"><Tile f={app.v.projectTile(p)} xs />{label(app, p)}</span>)}</span> : null}
          </span>
          <LibFavoriteButton app={app} rec={rec} />
          <LibMenu app={app} rec={rec} here={here} />
        </div>
        {open ? (
          <div className="lb-preview" id={id}>
            <span className="lb-pv-th"><QL.Thumb kind={rec.thumb} /></span>
            <div className="lb-pv-b">
              <div className="lb-pv-pages"><Icon name="file" size={14} className="lb-pv-mark" title="Pages" />{rec.pages.map((p) => <button key={p} type="button" className="lb-pg" onClick={() => lib.open(app, rec, { page: p })}>{p}</button>)}</div>
              <div className="lb-pv-path" title="Lives in"><Icon name="folder" size={14} /><code>{rec.folder}</code></div>
              <div className="lb-pv-acts"><Btn sm pri onClick={() => lib.open(app, rec)}>Open artifact</Btn>{listed ? <span className="lb-dim">Opens the {label(app, rec.project)} artifact; it is only listed here.</span> : null}</div>
            </div>
          </div>
        ) : null}
      </li>
    );
  }

  /** Gallery: one card per artifact, a picture of its first page, its name and when it last changed. */
  function LibCard({ app, rec, here, q, favorite }) {
    const when = "Edited " + agoWords(Date.now() - libraryUpdatedAt(rec));
    // The group header names the project; a card names it only where the header does not: in Favorites, and for a copy another project lists.
    const where = favorite ? label(app, rec.project) : here !== rec.project ? "from " + label(app, rec.project) : null;
    return (
      <li className="lb-card" data-library-location={here}>
        <button type="button" className="lb-card-pic" tabIndex={-1} aria-hidden="true" onClick={() => lib.open(app, rec)}>{rec.thumb ? <QL.Thumb kind={rec.thumb} /> : <span className="ds-th ph"><Icon name={QL.ICON.library} size={22} /></span>}</button>
        <div className="lb-card-b">
          <button type="button" className="lb-card-title lb-title" data-lib={rec.id} title={rec.title} onClick={() => lib.open(app, rec)}>{hl(rec.title, q)}</button>
          <span className="lb-card-meta">{where ? <><span className="lb-card-where" title={where}>{where}</span><span aria-hidden="true">·</span></> : null}<span className="lb-card-when">{when}</span></span>
          {rec.where === "mac" ? <span className="lb-card-meta"><Icon name="monitor" size={12} /><span className="lb-card-when">only on this computer</span></span> : null}
        </div>
        <span className="lb-card-acts"><LibFavoriteButton app={app} rec={rec} /><LibMenu app={app} rec={rec} here={here} /></span>
      </li>
    );
  }

  /** The rows or cards of one group, in the layout the person chose. */
  const LibList = ({ app, rows, here, q, gallery }) => (gallery
    ? <ul className="lb-cards" aria-label="Artifacts as cards">{rows.map((r) => <LibCard key={r.id + "@" + here} app={app} rec={r} here={here} q={q} />)}</ul>
    : <ul className="lb-rows">{rows.map((r) => <LibRow key={r.id + "@" + here} app={app} rec={r} here={here} q={q} />)}</ul>);


  /** A group's count: a mark and a number; its sentence is the tooltip and the accessible name. */
  function LibCount({ n, tip, icon = "shapes", tone }) {
    return <span className={"lb-pc" + (tone === "you" ? " lb-pb you" : "")} role="img" aria-label={tip} title={tip}><Icon name={icon} size={12} />{n}</span>;
  }

  /** The list's one View menu, as LibraryViewMenu.tsx: sort, rows or cards, and the way into the archive. */
  function LibraryViewMenu({ app, view, sort, gallery }) {
    const open = app.s.pop === "lib-view";
    const pick = (patch) => app.set(Object.assign({ pop: null }, patch));
    const item = (icon, label, patch, on) => <button type="button" role={on === undefined ? "menuitem" : "menuitemradio"} aria-checked={on} className="mi" key={label} onClick={() => pick(patch)}>{icon ? <Icon name={icon} size={14} /> : null}<span>{label}</span>{on ? <Icon name="check" size={14} /> : null}</button>;
    return (
      <span style={{ position: "relative" }}>
        <Btn icon="sliders-horizontal" aria-haspopup="menu" aria-expanded={open} data-pop-anchor onClick={() => app.set({ pop: open ? null : "lib-view" })}>View<Icon name="chevron-down" size={14} /></Btn>
        {open ? <div className="pop menu" role="menu" aria-label="View" style={{ position: "absolute", right: 0, top: "calc(100% + 4px)", width: 270 }}>
          <p className="pj-menu-sh">Sort artifacts by</p>
          {SORTS.map(([key, label]) => item(null, label, { libSort: key }, sort === key))}
          <div className="menu-sep" />
          <p className="pj-menu-sh">Show as</p>
          {item("list", "List", { libLayout: "list" }, !gallery)}
          {item("layout-grid", "Gallery", { libLayout: "gallery" }, gallery)}
          <div className="menu-sep" />
          {view === "archived" ? item("shapes", "Show the active ones", { libView: "active" }) : item("archive", "Show archived", { libView: "archived" })}
        </div> : null}
      </span>
    );
  }

  function Artifacts({ app }) {
    const { s, v } = app;
    const narrow = app.width <= 640;
    const gallery = s.libLayout === "gallery";
    const view = s.libView === "archived" ? "archived" : "active";
    const q = (s.libQuery || "").trim();
    const proj = s.libProject || "";
    const sort = s.libSort || "changed";
    const records = s.lib || [];
    const bodyRef = useRef(null);
    // Coming back from an artifact: the list keeps its folds, paging, search and scroll, and focus returns to the row.
    React.useLayoutEffect(() => { if (bodyRef.current && QL._libScroll) bodyRef.current.scrollTop = QL._libScroll; }, []);
    useEffect(() => {
      const back = s.libReturnTo;
      if (back) { const location = s.libReturnContext; const row = document.querySelector('[data-library-location="' + location + '"] .lb-title[data-lib="' + back + '"]'); const el = row || document.querySelector('.lb-title[data-lib="' + back + '"]'); if (el) el.focus({ preventScroll: true }); app.set({ libReturnTo: null, libReturnContext: null }); }
    }, []);
    const visible = QL.looksOrder(s.looks, v.projects).filter((p) => !s.looks.hidden[p.id] && (!proj || p.id === proj));
    const inView = (r) => (view === "archived" ? !!r.archived : !r.archived);
    const groups = visible.map((p) => {
      // An artifact shows under its owner and under every project that lists it; the listing opens the owner's artifact.
      // Archived lists each artifact once, under its owner.
      const all = records.filter((r) => inView(r) && (r.project === p.id || (view === "active" && r.alsoIn.includes(p.id))));
      const hits = all.filter((r) => matches(app, r, q) || r.id === s.libKeep).sort(sorter(sort));
      const last = all.reduce((m, r) => Math.max(m, libraryUpdatedAt(r)), 0);
      return { p, f: v.projectTile(p.id), all, hits, busy: all.filter((r) => r.changing.length).length, clash: all.filter((r) => conflictOf(r).length).length, last };
    });
    const total = groups.reduce((n, g) => n + g.all.filter((r) => r.project === g.p.id).length, 0);
    const activeCount = records.filter((r) => !r.archived && !s.looks.hidden[r.project]).length;
    // Many artifacts: everything folds but the first project. A few: nothing folds. The person's own folds win.
    const nonEmpty = groups.filter((g) => g.all.length);
    const folds = s.libFolded || Object.fromEntries(nonEmpty.map((g, i) => [g.p.id, activeCount > 24 && i > 0]));
    const searchFolds = s.libFoldQ || {};
    const isFolded = (g) => (q ? !!searchFolds[g.p.id] : !!folds[g.p.id]);
    const toggle = (g) => (q ? app.set({ libFoldQ: Object.assign({}, searchFolds, { [g.p.id]: !searchFolds[g.p.id] }) }) : app.set({ libFolded: Object.assign({}, folds, { [g.p.id]: !folds[g.p.id] }) }));
    const shownKey = (g) => (q ? "q:" : "") + view + ":" + g.p.id;
    const shown = (g) => (s.libShown || {})[shownKey(g)] || PAGE;
    const more = (g, n) => app.set({ libShown: Object.assign({}, s.libShown, { [shownKey(g)]: n }) });
    const setQuery = (libQuery) => app.set({ libQuery, libKeep: null, libFoldQ: {}, libShown: Object.fromEntries(Object.entries(s.libShown || {}).filter(([k]) => !k.startsWith("q:"))) });
    const showGroups = q ? groups.filter((g) => g.hits.length) : view === "archived" ? groups.filter((g) => g.all.length) : groups;
    const deleted = view === "archived" ? (s.libDeleted || []).filter((r) => visible.some((p) => p.id === r.project) && matches(app, r, q)) : [];
    const visibleRecords = new Set(groups.flatMap((g) => g.hits.map((r) => r.id)));
    const favorites = favoritesOf(s).map((id) => records.find((r) => r.id === id)).filter((r) => r && visibleRecords.has(r.id));
    const favoriteShown = s.libFavoriteShown || PAGE;
    const resultIds = new Set(showGroups.flatMap((g) => g.hits.map((r) => r.id)));
    deleted.forEach((r) => resultIds.add(r.id));
    const blank = !s.loading && view === "active" && activeCount === 0;
    const bare = q || blank || view === "archived" ? [] : showGroups.filter((g) => !g.all.length);
    return (
      <main className="ds-page lb" id="artifacts-page" data-screen-label={gallery ? "Artifacts gallery" : "Artifacts"} data-testid="artifacts-page" aria-label="Artifacts">
        {/* The shared page header (kit/PageHead.tsx) in one row: title, scope, the open archive, search, the View menu (LibraryViewMenu.tsx) and the two ways to add. */}
        <header className="pg-head">
          <div className="pg-row">
            {!s.navOpen || narrow ? <IconBtn icon="panel-left" label={narrow ? "Menu" : "Show the task list"} side="right" onClick={() => (narrow ? app.set({ sheet: true }) : app.set({ navOpen: true }))} /> : null}
            <h1 className="pg-title">Artifacts</h1>
            {s.loading || blank ? null : <span className="pg-count" role="status" aria-label={fmt.plural(resultIds.size, "artifact") + (q ? " matching your search" : "")}>{resultIds.size}</span>}
            {blank ? null : <span className="pg-scope"><QL.Select label="Project" value={proj} options={QL.projectChoices(app).map((o) => ({ ...o, icon: o.value ? "folder" : "layout-grid" }))} onChange={(v2) => app.set({ libProject: v2 })} /></span>}
            {view === "archived" ? <Btn sm icon="archive" aria-label="Archived, back to the active ones" onClick={() => app.set({ libView: "active" })}>Archived<Icon name="x" size={13} /></Btn> : null}
            {blank ? null : <div className="pg-end">
              <label className="qte-find pg-find"><Icon name="search" size={14} /><input type="search" aria-label="Find an artifact" placeholder="Names, pages, projects…" value={s.libQuery || ""} autoComplete="off" spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && s.libQuery) { e.preventDefault(); e.stopPropagation(); setQuery(""); } }} /></label>
              <LibraryViewMenu app={app} view={view} sort={sort} gallery={gallery} />
              <Btn icon={QL.ICON["shared.open"]} onClick={() => app.toast("Open shared: open-shared.html")}>Open shared</Btn>
              <Btn icon="plus" pri onClick={() => lib.ask(app, "new", { project: proj })}>New artifact</Btn>
            </div>}
          </div>
        </header>
        <div className="ds-body lb-body" ref={bodyRef} onScroll={(e) => { QL._libScroll = e.currentTarget.scrollTop; }}>
          {s.loading ? <QL.LoadingState app={app} kind="library" what="Opening Artifacts" why="QualityLayer didn't answer within 30 seconds. Nothing was changed." back={["Home", () => app.go({ view: "home" })]} /> : <>
          <LibFavoriteError app={app} />
          {view === "active" && favorites.length > 0 ? <section className="lb-favorites" aria-label="Favorites">
            <div className="lb-favorites-head"><h2 id="library-favorites-heading" tabIndex={-1}>Favorites</h2><span>Only you</span></div>
            <>{gallery ? <ul className="lb-cards" aria-label="Favorites as cards">{favorites.slice(0, favoriteShown).map((rec) => <LibCard key={rec.id} app={app} rec={rec} here={rec.project} q={q} favorite />)}</ul> : <ul className="lb-rows">{favorites.slice(0, favoriteShown).map((rec) => <LibRow key={rec.id} app={app} rec={rec} here={rec.project} q={q} favorite />)}</ul>}{favorites.length > favoriteShown ? <div className="lb-more-row"><Btn sm onClick={() => app.set({ libFavoriteShown: favoriteShown + MORE })}>Show {Math.min(MORE, favorites.length - favoriteShown)} more favorites</Btn></div> : null}</>
          </section> : null}
          {blank ? (
            <div className="pg-empty">
              <span className="pg-empty-mark"><Icon name={QL.ICON.library} size={22} /></span>
              <h2>No artifacts yet</h2>
              <p>Designs, diagrams and pages your agents draw. Start one here, or save one from a task’s Files.</p>
              <div className="pg-empty-actions"><Btn icon="plus" pri onClick={() => lib.ask(app, "new", { project: proj })}>New artifact</Btn><Btn icon={QL.ICON["shared.open"]} onClick={() => app.toast("Open shared: open-shared.html")}>Open shared</Btn></div>
            </div>
          ) : deleted.length && !showGroups.length ? null : view === "archived" && total === 0 && !q ? (
            <div className="pg-none"><Icon name="archive" size={16} /><h2>Nothing archived</h2></div>
          ) : showGroups.length === 0 ? (
            <div className="pg-none"><Icon name="search-x" size={16} /><h2>No artifact matches “{q}”</h2><Btn sm icon="x" onClick={() => setQuery("")}>Clear search</Btn></div>
          ) : (bare.length > 3 ? showGroups.filter((g) => g.all.length) : showGroups).map((g) => {
            const folded = isFolded(g);
            const rows = q ? g.hits : g.all.slice().sort(sorter(sort));
            const n = shown(g);
            const own = g.all.filter((r) => r.project === g.p.id).length;
            return (
              <section key={g.p.id} className="lb-prj" data-project={g.p.id} aria-label={g.f.label}>
                <h2 className="lb-ph">
                  {g.all.length ? (
                    <button type="button" className="lb-pt" aria-expanded={!folded} onClick={() => toggle(g)}>
                      <Icon name="chevron-right" size={14} className="lb-chev" /><Tile f={g.f} /><span className="lb-pn">{g.f.label}</span>
                      {q ? <LibCount n={g.hits.length + " of " + g.all.length} tip={g.hits.length + " of " + fmt.plural(g.all.length, "artifact") + " match"} /> : <LibCount n={own} tip={fmt.plural(own, "artifact") + (g.all.length > own ? " · " + (g.all.length - own) + " listed" : "")} />}
                      {!q && view === "active" && g.busy ? <LibCount n={g.busy} icon="git-branch" tip={g.busy + " being changed"} /> : null}
                      {!q && view === "active" && g.clash ? <LibCount n={g.clash + (g.clash === 1 ? " conflict" : " conflicts")} icon="git-branch" tone="you" tip={fmt.plural(g.clash, "page conflict")} /> : null}
                    </button>
                  ) : <span className="lb-pt off"><span className="lb-chev-sp" /><Tile f={g.f} /><span className="lb-pn">{g.f.label}</span><span className="lb-pc">no artifacts yet</span></span>}
                  {g.last && view === "active" ? <span className="lb-plast">changed {agoWords(Date.now() - g.last)}</span> : null}
                  {view === "active" ? <IconBtn icon="plus" sm side="left" label={"New artifact in " + g.f.label} onClick={() => lib.ask(app, "new", { project: g.p.id })} /> : null}
                </h2>
                {!folded && rows.length ? (
                  <>
                    <LibList app={app} rows={rows.slice(0, n)} here={g.p.id} q={q} gallery={gallery} />
                    {rows.length > n ? <div className="lb-more-row"><Btn sm onClick={() => more(g, n + MORE)}>Show {Math.min(MORE, rows.length - n)} more</Btn><span className="lb-dim">{rows.length - n} more in {g.f.label} · showing {n} of {rows.length}</span></div> : null}
                  </>
                ) : null}
              </section>
            );
          })}
          {deleted.length ? <details className="lb-bare" open={!!q || undefined}>
            <summary>Recently deleted <span className="lb-dim">{deleted.length}</span></summary>
            <p className="lb-dim">A deleted artifact keeps its folder, pages, feedback and history. Restore brings it back to its project or task as it was.</p>
            {deleted.map((r) => <div key={r.id} className="lb-ph"><span className="lb-pn">{r.title}</span><Btn sm onClick={() => app.set((p) => ({ lib: p.lib.concat(r), libDeleted: p.libDeleted.filter((d) => d.id !== r.id) }))}>Restore</Btn></div>)}
          </details> : null}
          {bare.length > 3 ? <details className="lb-bare"><summary>Projects without artifacts <span className="lb-dim">{bare.length}</span></summary>{bare.map((g) => <section key={g.p.id} className="lb-prj" aria-label={g.f.label}><h2 className="lb-ph"><span className="lb-pt off"><span className="lb-chev-sp" /><Tile f={g.f} /><span className="lb-pn">{g.f.label}</span><span className="lb-pc">no artifacts yet</span></span><IconBtn icon="plus" sm side="left" label={"New artifact in " + g.f.label} onClick={() => lib.ask(app, "new", { project: g.p.id })} /></h2></section>)}</details> : null}
          </>}
        </div>
      </main>
    );
  }

  /* ── Library dialogs: Save to library (from a task's Files), New artifact, Rename, Duplicate / Copy or show elsewhere, Delete ── */

  function LibDialog({ app, title, icon, children, wide, closable, hint }) {
    const ref = useRef(null);
    useEffect(() => {
      const back = QL._libReturn;
      const first = ref.current && (ref.current.querySelector("[data-autofocus]") || ref.current.querySelector("input, select, textarea, button"));
      if (first) first.focus({ preventScroll: true });
      return () => setTimeout(() => { const target = back && back.isConnected ? back : document.querySelector(".pg-find input") || document.querySelector(".ql .main"); if (target && target.focus) target.focus({ preventScroll: true }); }, 0);
    }, []);
    const trap = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); app.set({ dialog: null, libTarget: null }); return; }
      if (e.key !== "Tab") return;
      const f = Array.from(ref.current.querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [href]"));
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    return (
      <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) app.set({ dialog: null, libTarget: null }); }}>
        <div ref={ref} className={"dialog kd lb-dlg" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-labelledby="lbd-h" onKeyDown={trap}>
          <h3 id="lbd-h" className="kd-title">{icon ? <Icon name={icon} size={16} /> : null}{title}{hint ? <QL.InfoHint side="left" text={hint} /> : null}{closable ? <><span className="sp"/><IconBtn icon="x" sm label="Close" onClick={() => app.set({ dialog: null, libTarget: null })} /></> : null}</h3>
          {children}
        </div>
      </div>
    );
  }


  /** A form field's picker: its icon, the value, the chevron (the App's FieldSelect). */
  const FieldPick = ({ icon, children, label }) => <button type="button" className="kd-pick" aria-label={label} aria-haspopup="listbox"><Icon name={icon} size={14} /><span>{children}</span><Icon name="chevron-down" size={14} /></button>;

  const WhereField = ({ where, setWhere, slug }) => (
    <div className="kd-field kd-where">
      <div className="ds-seg" role="group" aria-label="Where it lives">
        <button type="button" aria-pressed={where === "repository"} onClick={() => setWhere("repository")}><Icon name={QL.ICON["scope.git"]} size={13} />In the repository</button>
        <button type="button" aria-pressed={where === "mac"} onClick={() => setWhere("mac")}><Icon name={QL.ICON.computer} size={13} />Only on this computer</button>
      </div>
      <p className="kd-consequence">{where === "repository" ? "Goes into your pull requests; anyone who can read the repository can read it." : "Kept on this computer, outside Git."}<QL.InfoHint side="left" text={"Saved in " + folderIn(where, slug || "name")} /></p>
    </div>
  );

  /** Files › a draft › Save to library. A new artifact is a copy: the task keeps its draft. A draft on an artifact already in the
      Library updates that artifact only at Review, when its change is approved; saving never promotes an unfinished draft. */
  function SaveForm({ app }) {
    const { s, v } = app;
    const draft = T.plan.artifacts.find((d) => d.id === (s.libTarget || {}).draft);
    const base = draft ? QL.draftOf(draft.id, s) : null;
    const [mode, setMode] = useState(base && !base.gone ? "review" : "new");
    const [title, setTitle] = useState(draft ? draft.title : "");
    const [purpose, setPurpose] = useState(draft ? draft.what.split(",")[0] : "");
    const [where, setWhere] = useState("repository");
    const [also, setAlso] = useState([]);
    const [asking, setAsking] = useState(false);
    const [linking, setLinking] = useState(false);
    const [tried, setTried] = useState(false);
    const [pick, setPick] = useState(draft ? draft.sections.slice() : []);
    const [busy, error, run] = useWrite();
    if (!draft) return null;
    const slug = slugOf(title);
    const nameProb = lib.nameProblem(app, T.project, slug, where);
    const pageProb = pick.length ? null : "Pick at least one page to save.";
    const problem = nameProb || pageProb;
    const others = v.projects.filter((p) => p.id !== T.project && !s.looks.hidden[p.id]);
    const close = () => { if (!busy) app.set({ dialog: null, libTarget: null }); };
    const save = () => {
      setTried(true);
      if (busy) return;
      if (mode === "review") { close(); app.toast("“" + draft.title + "” stays a draft in this task. Approving the change at Review updates " + base.title + (base.pages.length ? " › " + base.pages.join(", ") : "") + "; until then the Library is unchanged."); return; }
      if (problem || !title.trim()) return;
      run("“" + title.trim() + "”", () => {
        const rec = { id: T.project + ":" + slug, project: T.project, name: slug, title: title.trim(), purpose: purpose.trim(), pages: pick.slice(), thumb: "flow", where, folder: folderIn(where, slug), alsoIn: where === "repository" ? also : [], comments: [], archived: null, updatedAt: Date.now(), by: T.title, savedFrom: { task: "billing", draft: draft.id },
          history: [{ title: T.title, task: true, when: "just now", subject: "Saved from the draft " + draft.id + (pick.length < draft.sections.length ? " (" + fmt.plural(pick.length, "page") + " of " + draft.sections.length + ")" : ""), sha: "4e1f7a2" }],
          changing: where === "repository" && !base ? [{ task: "billing", pages: [], drafts: [draft.id] }] : [] };
        const hadBase = !!base;
        app.set((p) => ({ lib: p.lib.concat([rec]), draftBase: hadBase || where !== "repository" ? p.draftBase : Object.assign({}, p.draftBase, { [draft.id]: rec.id }), dialog: null, libTarget: null }));
        app.toast("Saved “" + rec.title + "” to the " + label(app, T.project) + " Library" + (also.length ? " and listed it in " + also.map((x) => label(app, x)).join(", ") : "") + ". This task keeps its draft.",
          () => app.set((p) => { const b = Object.assign({}, p.draftBase); if (b[draft.id] === rec.id) delete b[draft.id]; return { lib: p.lib.filter((x) => x.id !== rec.id), draftBase: b, toast: null }; }),
          { label: "Open", go: () => { const a = window.__qlApp; const r = lib.get(a.s, rec.id); a.set({ toast: null }); if (r) openLibrary(a, r); } });
      });
    };
    return (
      <LibDialog app={app} title="Save to library" icon={QL.ICON["library.save"]} wide>
        <p className="lb-lead">From <b>{T.title}</b> › <code>{draft.id}</code>. The task keeps its draft either way.</p>
        <form className="kd-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {base && !base.gone ? (
            <fieldset className="kd-field">
              <legend>This draft changes {base.title}{base.pages.length ? " › " + base.pages.join(", ") : ""}</legend>
              <label className="kd-opt" data-on={mode === "review"}><input type="radio" name="lb-mode" checked={mode === "review"} onChange={() => setMode("review")} /><span><b>Update {base.title} at Review</b><span className="kd-od">Nothing changes in the Library now. When you approve this task's change at Review, these pages replace the ones in {base.title}{base.archived ? " (archived)" : ""}.</span></span></label>
              <label className="kd-opt" data-on={mode === "new"}><input type="radio" name="lb-mode" checked={mode === "new"} onChange={() => setMode("new")} /><span><b>Save as a new artifact</b><span className="kd-od">A separate artifact next to {base.title}, copied from the draft as it is now.</span></span></label>
            </fieldset>
          ) : null}
          {mode === "new" ? (
            <>
              <label className="kd-field">Name<input className="kd-input" value={title} maxLength={120} autoComplete="off" aria-invalid={tried && !!nameProb} aria-describedby="lb-name-p" onChange={(e) => setTitle(e.target.value)} />
                <span id="lb-name-p" className={nameProb && (tried || slug) ? "kd-bad" : "kd-od"} role={nameProb && tried ? "alert" : undefined}>{nameProb && (tried || slug) ? nameProb : "Folder: " + folderIn(where, slug || "name")}</span></label>
              <label className="kd-field">What it shows<input className="kd-input" value={purpose} maxLength={600} autoComplete="off" onChange={(e) => setPurpose(e.target.value)} /></label>
              {draft.sections.length > 1 ? (
                <fieldset className="kd-field lb-pick">
                  <legend>Pages to save <span className="kd-opt-note">· {pick.length} of {draft.sections.length}</span></legend>
                  <div className="lb-pick-l">{draft.sections.map((p) => <label key={p} className="kd-check"><input type="checkbox" checked={pick.includes(p)} onChange={(e) => setPick(e.target.checked ? draft.sections.filter((x) => pick.includes(x) || x === p) : pick.filter((x) => x !== p))} />{p}</label>)}</div>
                  {pageProb && tried ? <span className="kd-bad" role="alert">{pageProb}</span> : <span className="kd-od">The new artifact gets these pages as they are now. The draft keeps all {draft.sections.length}.</span>}
                </fieldset>
              ) : null}
              <div className="kd-field">Project
                <FieldPick icon={QL.ICON.library} label="Project"><Tile f={v.taskProject} xs />{v.taskProject.label}</FieldPick>
                {others.length ? <div className="kd-chips"><Btn sm aria-expanded={asking} disabled={where === "mac"} onClick={() => setAsking(!asking)}>Also show in another project</Btn></div> : null}
                {where === "mac" ? <span className="kd-od">An artifact only on this computer shows in its own project only.</span> : null}
                {asking && where === "repository" ? <fieldset className="kd-also" aria-label="Also show in these projects">{others.map((p) => <label key={p.id} className="kd-check"><input type="checkbox" checked={also.includes(p.id)} onChange={(e) => setAlso(e.target.checked ? also.concat([p.id]) : also.filter((x) => x !== p.id))} />{v.projectTile(p.id).label}</label>)}</fieldset> : null}
              </div>
              <WhereField where={where} setWhere={setWhere} slug={slug} />
              {where === "repository" && linking ? <label className="kd-field">Claude Design link<input className="kd-input" type="url" placeholder="https://claude.ai/design/…" autoComplete="off" autoFocus /></label>
                : <div className="kd-chips"><Btn sm quiet icon="plus" disabled={where === "mac"} onClick={() => setLinking(true)}>Claude Design link</Btn></div>}
            </>
          ) : null}
          {error ? <p className="kd-bad" role="alert">{error}</p> : null}
          <div className="kd-actions"><Btn quiet disabled={busy} onClick={close}>Cancel</Btn><Btn pri type="submit" aria-busy={busy} disabled={busy || (mode === "new" && tried && !!problem)}>{busy ? "Saving…" : mode === "review" ? "Keep it for Review" : error ? "Try again" : "Save to library"}</Btn></div>
        </form>
      </LibDialog>
    );
  }

  function NewForm({ app }) {
    const { s, v } = app;
    const projects = QL.looksOrder(s.looks, v.projects).filter((p) => !s.looks.hidden[p.id]);
    const [project, setProject] = useState((s.libTarget || {}).project || (projects.length === 1 ? projects[0].id : ""));
    const [title, setTitle] = useState(s.libCreateTitle || "");
    const [request, setRequest] = useState(s.libCreateRequest || "");
    const [choice, setChoice] = useState(() => QL.launchDefaults(app, { runWhere: s.libCreateWhere || "app" }));
    const [projectOpen, setProjectOpen] = useState(false);
    const [projectSearch, setProjectSearch] = useState("");
    const [created, setCreated] = useState(null);
    const [prompt, setPrompt] = useState("");
    const [tried, setTried] = useState(false);
    const [busy, error, run] = useWrite();
    const slug = slugOf(title);
    const problem = created ? null : lib.nameProblem(app, project, slug, "repository");
    const selected = projects.find((p) => p.id === project);
    const rootOf = (p) => s.libCreateLongPath && p.id === "platform" ? "~/clients/northstar-platform/customer-experience/applications/checkout-and-subscription-platform" : (p.paths || [p.path || p.folder])[0];
    const external = choice.runWhere === "terminal";
    const patchChoice = (next) => setChoice((old) => Object.assign({}, old, next));
    const close = () => { if (!busy) app.set({ dialog: null, libTarget: null }); };
    const create = (blank = false) => {
      setTried(true);
      if (problem || !project || (!blank && !request.trim()) || busy) return;
      run("“" + title.trim() + "”", () => {
        const rec = created || { id: project + ":" + slug, project, name: slug, title: title.trim(), purpose: request.trim() || "Not written yet.", pages: ["Page 1"], thumb: "flow", where: "repository", folder: folderIn("repository", slug), alsoIn: [], changing: [], comments: [], archived: null, updatedAt: Date.now(), by: null, history: [{ title: "Created", task: false, when: "just now", subject: "The first page", sha: "0c4d2b1" }], starter: true };
        const a = window.__qlApp;
        if (!created) { a.set((p) => ({ lib: p.lib.concat([rec]), libView: "active" })); setCreated(rec); }
        if (external && !blank) {
          const text = "Update the QualityLayer artifact “" + rec.title + "”.\nArtifact: " + rec.id + "\nProject: " + rootOf(selected) + "\nSource: " + rec.folder + "\n\n" + request.trim();
          setPrompt(text); a.copy("artifact-create-prompt", text); return;
        }
        a.set((p) => ({ dialog: null, libTarget: null, ...(blank ? {} : { artifactAgents: Object.assign({}, p.artifactAgents, { [rec.id]: Object.assign({}, choice, { checkout: rootOf(selected), where: "app", status: "running", request: request.trim(), draft: "", messages: [], settings: false }) }), railOpen: true, railTab: "agent" }) }));
        openLibrary(a, rec, blank ? undefined : { dtab: "agent" });
      });
    };
    return (
      <LibDialog app={app} title="New artifact" wide closable>
        <form id="artifact-create-dialog" data-screen-label="New artifact" className="kd-form lb-create" onSubmit={(e) => { e.preventDefault(); create(); }} onKeyDown={(event) => { if (event.key === "Enter" && event.target.tagName === "INPUT" && !projectOpen) { event.preventDefault(); create(); } }}>
          <label className="kd-field">Name<input className="kd-input" value={title} disabled={!!created} maxLength={100} autoComplete="off" data-autofocus aria-invalid={tried && !!problem} onChange={(e) => setTitle(e.target.value)} />{slug ? <span className="kd-od">Kept as <code>.qualitylayer/artifacts/{slug}/</code></span> : null}{tried && problem ? <span className="kd-bad" role="alert">{problem}</span> : null}</label>
          <label className="kd-field">Describe it<textarea className="kd-input lb-create-request" value={request} maxLength={12000} placeholder="Describe the page, diagram or interactive tool…" onChange={(e) => { setRequest(e.target.value); setPrompt(""); }} /></label>
          <div className="launch-project lb-create-project">
            <span className="launch-k" id="lb-create-project-label">Project</span>
            <div className="launch-project-row">
              <div className="launch-project-select">
                <button type="button" className="launch-project-trigger" role="combobox" aria-labelledby="lb-create-project-label" aria-expanded={projectOpen} aria-controls="lb-create-project-options" disabled={!!created} onClick={() => setProjectOpen(!projectOpen)}><span><b>{selected ? v.projectTile(selected.id).label : "Choose a project folder"}</b>{selected ? <small title={rootOf(selected)}>{rootOf(selected)}</small> : null}</span><Icon name="chevron-down" size={14}/></button>
                <QL.Popover open={projectOpen} onClose={() => setProjectOpen(false)} align="left" className="launch-project-menu"><input className="field" autoFocus placeholder="Search projects…" aria-label="Search projects" value={projectSearch} onChange={(e) => setProjectSearch(e.target.value)}/><div id="lb-create-project-options" role="listbox" aria-label="Projects">{projects.filter((p) => (v.projectTile(p.id).label + " " + rootOf(p)).toLowerCase().includes(projectSearch.toLowerCase())).map((p) => <button type="button" key={p.id} role="option" aria-selected={project === p.id} onClick={() => { setProject(p.id); patchChoice({checkout:rootOf(p)}); setProjectOpen(false); }}><span>{v.projectTile(p.id).label}</span><small title={rootOf(p)}>{rootOf(p)}</small></button>)}</div></QL.Popover>
              </div>
              <button type="button" className="btn launch-folder-btn" disabled={!!created} title="Pick any folder on this computer" onClick={() => app.toast("Native folder picker opens · illustrative")}><Icon name="folder-open" size={15}/>Choose folder…</button>
            </div>
          </div>
          <div className="launch-where" role="radiogroup" aria-label="Where the artifact agent runs">{[["app", "In the App", "The agent runs beside your artifact."], ["terminal", "In my own agent", "Copy the prompt into any coding agent."]].map(([value, name, line]) => <button type="button" key={value} className={"launch-where-option" + (choice.runWhere === value ? " on" : "")} role="radio" aria-checked={choice.runWhere === value} aria-describedby={"lb-where-" + value} tabIndex={choice.runWhere === value ? 0 : -1} title={line} data-quiet="true" onClick={() => patchChoice({runWhere:value})} onKeyDown={(event) => { if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) { event.preventDefault(); patchChoice({runWhere:external ? "app" : "terminal"}); event.currentTarget.parentElement.querySelector('[aria-checked="false"]').focus(); } }}><span className="launch-where-dot" aria-hidden="true"/><span className="launch-where-text"><b><Icon name={QL.ICON["run." + value]} size={14} className="launch-where-ic" />{name}{value === "app" ? <span className="launch-recommended">Default</span> : null}</b><small id={"lb-where-" + value} className="sr-only">{line}</small></span></button>)}</div>
          {/* The shared agent row (agent · model · effort) under its Agent heading, as New task and Start the build. */}
          {!external ? <QL.AgentRow app={app} value={choice} onChange={patchChoice} scope="New artifact" roleLabel="Model"/> : null}
          {prompt ? <QL.TerminalPrompt prompt={prompt} folder={selected?.path} line="Paste into any agent in this project."/> : null}
          {prompt ? <p className="kd-od" role="status">Artifact created. Copying again uses the same artifact.</p> : null}
          {error ? <p className="kd-bad" role="alert">{error}</p> : null}
          <div className="kd-actions lb-create-actions"><Btn quiet disabled={busy || !project || !slug || !!problem || !!created} onClick={() => create(true)}>Create blank</Btn><span className="ds-sp"/><Btn quiet disabled={busy} onClick={close}>{created ? "Done" : "Cancel"}</Btn><Btn pri type="button" onClick={() => create()} aria-busy={busy} disabled={busy || !project || !slug || !!problem || !request.trim()}>{busy ? "Creating…" : external ? (s.copied === "artifact-create-prompt" ? "Copied" : "Create and copy") : "Create and start"}</Btn></div>
        </form>
      </LibDialog>
    );
  }

  /** Rename changes the display name and what it shows. The folder stays, so the artifact's identity, history, links and the
      tasks that draft on it do not move. */
  function RenameForm({ app }) {
    const rec = lib.get(app.s, (app.s.libTarget || {}).id);
    const [title, setTitle] = useState(rec ? rec.title : "");
    const [purpose, setPurpose] = useState(rec ? rec.purpose : "");
    const [busy, error, run] = useWrite();
    if (!rec) return null;
    const same = (app.s.lib || []).find((x) => x.project === rec.project && x.id !== rec.id && x.title.trim().toLowerCase() === title.trim().toLowerCase());
    const problem = !title.trim() ? "An artifact needs a name." : same ? label(app, rec.project) + " already has an artifact called “" + same.title + "”." : null;
    const changed = title.trim() !== rec.title || purpose.trim() !== rec.purpose;
    const close = () => { if (!busy) app.set({ dialog: null, libTarget: null }); };
    const save = () => {
      if (problem || !changed || busy) return;
      run("The new name", () => {
        const a = window.__qlApp;
        const was = { title: rec.title, purpose: rec.purpose, history: rec.history };
        const next = Object.assign({}, rec, { title: title.trim(), purpose: purpose.trim() });
        // Renamed while a search is on: the artifact stays in the list, marked, even if its new name no longer matches.
        const q = (a.s.libQuery || "").trim();
        const keep = q && !matches(a, next, q) ? { libKeep: rec.id } : {};
        a.set((p) => Object.assign({ lib: p.lib.map((x) => (x.id === rec.id ? Object.assign({}, x, { title: next.title, purpose: next.purpose, history: [{ title: "Renamed", task: false, when: "just now", subject: "“" + rec.title + "” is now “" + next.title + "”", sha: "a91e3c0" }].concat(rec.history) }) : x)), dialog: null, libTarget: null }, keep));
        a.toast("Renamed to “" + next.title + "”. Its folder and links stay the same." + (keep.libKeep ? " It no longer matches your search; it stays listed until you change the search." : ""), () => { lib.patch(window.__qlApp, rec.id, was); window.__qlApp.set({ toast: null }); });
      });
    };
    return (
      <LibDialog app={app} title={"Rename “" + rec.title + "”"} icon="pencil">
        <form className="kd-form" onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(event) => { if (event.key === "Enter" && event.target.tagName === "INPUT" && !event.nativeEvent.isComposing) { event.preventDefault(); save(); } }}>
          <label className="kd-field">Name<input className="kd-input" value={title} maxLength={120} autoComplete="off" aria-invalid={!!problem} aria-describedby="lb-ren-p" onChange={(e) => setTitle(e.target.value)} />
            {problem ? <span id="lb-ren-p" className="kd-bad" role="alert">{problem}</span> : <span id="lb-ren-p" className="kd-od">Links and history are preserved.</span>}</label>
          <label className="kd-field">What it shows<input className="kd-input" value={purpose} maxLength={600} autoComplete="off" onChange={(e) => setPurpose(e.target.value)} /></label>
          {error ? <p className="kd-bad" role="alert">{error}</p> : null}
          <div className="kd-actions"><Btn quiet disabled={busy} onClick={close}>Cancel</Btn><Btn pri type="button" onClick={save} aria-busy={busy} disabled={busy || !!problem || !changed}>{busy ? "Renaming…" : error ? "Try again" : "Rename"}</Btn></div>
        </form>
      </LibDialog>
    );
  }

  /** Duplicate in the same project, copy to another, or also show it there. Moving is not offered: an artifact's history and the
      tasks that draft on it belong to its project. */
  function CopyForm({ app }) {
    const { s, v } = app;
    const t = s.libTarget || {};
    const rec = lib.get(s, t.id);
    const projects = QL.looksOrder(s.looks, v.projects).filter((p) => !s.looks.hidden[p.id]);
    const firstOther = (projects.find((p) => rec && p.id !== rec.project) || {}).id;
    const [to, setTo] = useState(t.to || firstOther || (rec && rec.project));
    const [kind, setKind] = useState("copy");
    const [title, setTitle] = useState(rec ? (t.to === rec.project ? rec.title + " copy" : rec.title) : "");
    const [tried, setTried] = useState(false);
    const [busy, error, run] = useWrite();
    if (!rec) return null;
    const same = to === rec.project;
    const canList = !same && rec.where === "repository";
    const listed = rec.alsoIn.includes(to);
    const mode = same || !canList ? "copy" : kind;
    const slug = slugOf(title);
    const problem = mode === "copy" ? lib.nameProblem(app, to, slug, rec.where) : listed ? "“" + rec.title + "” already shows in " + label(app, to) + "." : null;
    const close = () => { if (!busy) app.set({ dialog: null, libTarget: null }); };
    const pick = (id) => { setTo(id); setTried(false); if (id === rec.project && title === rec.title) setTitle(rec.title + " copy"); if (id !== rec.project && title === rec.title + " copy") setTitle(rec.title); };
    const go = () => {
      setTried(true);
      if (problem || busy) return;
      if (mode === "also") {
        run("The listing", () => {
          const a = window.__qlApp;
          lib.patch(a, rec.id, { alsoIn: rec.alsoIn.concat([to]) });
          a.set({ dialog: null, libTarget: null });
          a.toast("“" + rec.title + "” now also shows in " + label(a, to) + ". It opens the " + label(a, rec.project) + " artifact; nothing was copied.", () => { lib.patch(window.__qlApp, rec.id, { alsoIn: rec.alsoIn }); window.__qlApp.set({ toast: null }); });
        });
        return;
      }
      run("“" + title.trim() + "”", () => {
        const a = window.__qlApp;
        const copy = { id: to + ":" + slug, project: to, name: slug, title: title.trim(), purpose: rec.purpose, pages: rec.pages.slice(), thumb: rec.thumb, where: rec.where, folder: folderIn(rec.where, slug), alsoIn: [], changing: [], comments: [], archived: null, updatedAt: Date.now(), by: null, copiedFrom: rec.id,
          history: [{ title: "Copied", task: false, when: "just now", subject: "From " + label(a, rec.project) + " › " + rec.title + (rec.source ? ", pages copied out of " + rec.source : ""), sha: "5f0c7d8" }] };
        a.set((p) => ({ lib: p.lib.concat([copy]), dialog: null, libTarget: null }));
        a.toast((same ? "Duplicated as “" : "Copied to " + label(a, to) + " as “") + copy.title + "”. The original is unchanged.",
          () => window.__qlApp.set((p) => ({ lib: p.lib.filter((x) => x.id !== copy.id), toast: null })),
          { label: "Open", go: () => { const b = window.__qlApp; const r = lib.get(b.s, copy.id); b.set({ toast: null }); if (r) openLibrary(b, r); } });
      });
    };
    return (
      <LibDialog app={app} title={same && t.to === rec.project ? "Duplicate “" + rec.title + "”" : "Copy or show “" + rec.title + "” elsewhere"} icon="copy" wide hint={same && t.to === rec.project ? null : "Moving isn't offered: " + rec.title + "'s history and the tasks that draft on it belong to " + label(app, rec.project) + ". To move it, copy it, then archive the original."}>
        <form className="kd-form" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <div className="kd-field">Project<QL.Select label="Project" value={to} options={projects.map((p) => ({ value: p.id, label: v.projectTile(p.id).label, icon: "shapes", note: p.id === rec.project ? "where it lives" : undefined }))} onChange={pick} /></div>
          {same ? null : (
            <div className="kd-field">
              How
              <QL.Seg label="How" value={mode} onChange={setKind} options={[{ value: "copy", label: "Copy", icon: "copy" }, { value: "also", label: "Also show", icon: "link", disabled: !canList }]} />
              <span className="kd-od" data-testid="library-copy-line">{mode === "copy" ? "In " + label(app, to) + ": a separate artifact with its own history from today." : "In " + label(app, to) + ": one artifact listed in both. Opening it there opens the " + label(app, rec.project) + " artifact."}{!canList ? " Only an artifact in the repository can be listed in another project." : ""}</span>
            </div>
          )}
          {mode === "copy" ? (
            <label className="kd-field">Name of the copy<input className="kd-input" title={label(app, to) + " › " + folderIn(rec.where, slug || "name")} value={title} maxLength={120} autoComplete="off" aria-invalid={tried && !!problem} aria-describedby="lb-copy-p" onChange={(e) => setTitle(e.target.value)} />
              {problem && (tried || same) ? <span id="lb-copy-p" className="kd-bad" role={problem && tried ? "alert" : undefined}>{problem}</span> : <span id="lb-copy-p" hidden>{label(app, to) + " › " + folderIn(rec.where, slug || "name")}</span>}</label>
          ) : problem ? <p className="kd-bad" role="alert">{problem}</p> : null}
          {mode === "copy" && rec.source ? <p className="lb-note"><Icon name="info" size={13} /><span>Its pages are copied out of <code>{rec.source}</code>. The copy is yours to change; it no longer follows that source.</span></p> : null}
          {error ? <p className="kd-bad" role="alert">{error}</p> : null}
          <div className="kd-actions"><Btn quiet disabled={busy} onClick={close}>Cancel</Btn><Btn pri type="submit" aria-busy={busy} disabled={busy || (tried && !!problem)}>{busy ? "Working…" : error ? "Try again" : mode === "also" ? "Show it there" : same ? "Duplicate" : "Copy"}</Btn></div>
        </form>
      </LibDialog>
    );
  }

  /** Delete names the artifact and what goes. Tasks drafting on it keep their drafts; an artifact whose pages come from source
      only loses its Library entry. Archive is offered first when a task still uses it. */
  function DeleteForm({ app }) {
    const { s } = app;
    const rec = lib.get(s, (s.libTarget || {}).id);
    const [sure, setSure] = useState(false);
    const [busy, error, run] = useWrite();
    if (!rec) return null;
    const inUse = rec.changing;
    const owner = label(app, rec.project);
    const close = () => { if (!busy) app.set({ dialog: null, libTarget: null }); };
    const remove = () => {
      if ((inUse.length && !sure) || busy) return;
      run("The deletion", () => {
        const a = window.__qlApp;
        const at = a.s.lib.findIndex((x) => x.id === rec.id);
        // An artifact open in the viewer stays on screen as "deleted", with Restore and the way back, rather than jumping away.
        a.set((p) => ({ lib: p.lib.filter((x) => x.id !== rec.id), libDeleted: [rec].concat(p.libDeleted || []), dialog: null, libTarget: null, libPreview: null }));
        a.toast("Deleted “" + rec.title + "” from " + owner + ".", () => window.__qlApp.set((p) => { const next = p.lib.slice(); next.splice(Math.min(at, next.length), 0, rec); return { lib: next, libDeleted: (p.libDeleted || []).filter((x) => x.id !== rec.id), toast: null }; }));
      });
    };
    return (
      <LibDialog app={app} title={"Delete “" + rec.title + "”?"} icon="trash-2">
        <ul className="lb-what">
          <li>It leaves the Library and every project that lists it. Its folder, pages, comments and history stay in place. Restore it from Archived › Recently deleted.</li>
          {rec.alsoIn.length ? <li>It also stops showing in {rec.alsoIn.map((p) => label(app, p)).join(", ")}.</li> : null}
          <li>Archive hides it instead and can be undone at any time.</li>
        </ul>
        {inUse.length ? (
          <div className="lb-inuse" role="note">
            <p><b>{inUse.map((c) => taskTitle(c.task)).join(" and ")}</b> {inUse.length > 1 ? "draft" : "drafts"} on it{inUse[0].pages.length ? " (" + inUse.map((c) => c.pages.join(", ")).join("; ") + ")" : ""}. Each draft stays in its task with its own copy. It becomes a new artifact with no base, and nothing folds into the Library at Review.</p>
            <label className="kd-check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />Delete it anyway</label>
          </div>
        ) : null}
        {error ? <p className="kd-bad" role="alert">{error}</p> : null}
        <div className="kd-actions">
          <Btn quiet disabled={busy} onClick={close}>Cancel</Btn>
          {rec.archived ? null : <Btn disabled={busy} onClick={() => { close(); lib.archive(app, rec); }}>Archive instead</Btn>}
          <Btn danger className="delete-confirm" aria-busy={busy} disabled={busy || (inUse.length > 0 && !sure)} onClick={remove}>{busy ? "Deleting…" : error ? "Try deleting again" : "Delete"}</Btn>
        </div>
      </LibDialog>
    );
  }

  function LibDialogs({ app }) {
    const d = app.s.dialog;
    const key = JSON.stringify(app.s.libTarget || {});
    if (d === "lib-save") return <SaveForm key={key} app={app} />;
    if (d === "lib-new") return <NewForm key={key} app={app} />;
    if (d === "lib-rename") return <RenameForm key={key} app={app} />;
    if (d === "lib-copy") return <CopyForm key={key} app={app} />;
    if (d === "lib-delete") return <DeleteForm key={key} app={app} />;
    return null;
  }

  Object.assign(QL, { HomeParts: { Queue, Row, mineRow, otherRow }, Home, Team, Artifacts, NotifyControl, StepStrip, LibMenu, LibDialogs, LibFavoriteButton, LibFavoriteError, libActions: lib, agoWords, conflictOf, openLibrary, libBack, openDraft });
})();
