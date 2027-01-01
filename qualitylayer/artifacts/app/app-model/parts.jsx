// Shared parts of the QualityLayer App model: icons, marks, buttons, popovers, resizers.
// Loaded before screens.jsx and App.jsx; everything hangs on window.QL.
(function () {
  const QL = (window.QL = window.QL || {});
  const { useState, useEffect, useRef, useLayoutEffect } = React;

  function Icon({ name, size, className, style, title }) {
    const def = QL.icons[name];
    const cls = "ic" + (size ? " s" + size : "") + (className ? " " + className : "");
    if (!def) return <svg className={cls} viewBox="0 0 24 24" style={style}><circle cx="12" cy="12" r="8" /></svg>;
    return (
      <svg className={cls} viewBox="0 0 24 24" style={style} aria-hidden={title ? undefined : "true"} role={title ? "img" : undefined}>
        {title ? <title>{title}</title> : null}
        {def.map(([tag, attrs], i) => React.createElement(tag, Object.assign({ key: i }, attrs)))}
      </svg>
    );
  }

  /* Tooltips stay inside the window: on hover, a trigger near the right or left edge gets its tooltip anchored inward,
     and one near the bottom gets it above. An author's own data-tip-side is kept unless it would leave the window. */
  if (!window.__qlTipSides) {
    window.__qlTipSides = true;
    // On hover and on keyboard focus alike: a focused control shows its tooltip too.
    const placeTip = (e) => {
      const t = e.target && e.target.closest ? e.target.closest("[data-tip]") : null;
      if (!t) return;
      if (t.dataset.tipAuthor === undefined) t.dataset.tipAuthor = t.getAttribute("data-tip-side") || "";
      const r = t.getBoundingClientRect(), w = Math.min(280, (t.getAttribute("data-tip") || "").length * 7 + 20);
      const nearRight = r.left + r.width / 2 + w / 2 > window.innerWidth - 8, nearLeft = r.left + r.width / 2 - w / 2 < 8;
      const strip = document.querySelector(".pstrip"), floor = strip && strip.offsetHeight ? strip.getBoundingClientRect().top : window.innerHeight;
      const nearBottom = r.bottom + 40 > floor;
      // The author's side is kept while it fits: "left" ends at the trigger's right edge, "right" starts at its left edge.
      const own = t.dataset.tipAuthor;
      const ownFits = own === "left" ? r.right - w >= 8 : own === "right" ? r.left + w <= window.innerWidth - 8 : !nearRight && !nearLeft;
      const fitsRight = r.left + w <= window.innerWidth - 8;
      const side = nearBottom ? (nearRight ? "top-left" : nearLeft ? "top-right" : "top")
        : own && ownFits ? own
        : (nearLeft || own === "left") && fitsRight ? "right"
        : nearRight || own === "right" ? "left"
        : own;
      if (side) t.setAttribute("data-tip-side", side); else t.removeAttribute("data-tip-side");
    };
    document.addEventListener("mouseover", placeTip, true);
    document.addEventListener("focusin", placeTip, true);
  }

  /* One icon per meaning, across the whole model (DESIGN.md › Icons). Look meanings up here instead of naming icons ad hoc;
     agents and files keep their brand and kind marks (marks.jsx). Every name is a Lucide icon in icons.jsx. */
  const ICON = {
    // A glyph shared by two keys means the same thing under both. Shared on purpose: key-round (billing.key, automation.secret: a key), network (step.plan,
    // role.planning: the Plan), code-xml (step.build, step.implement, role.full: Implement), messages-square (notify.feedback, tab.feedback, feedback: Feedback),
    // external-link (editor, link.external: opens outside the App), sun-moon (theme.system, theme.follow: follows something else),
    // brain (memory, memory.remember: memory), git-branch and file-cog as noted beside them. folder (tab.files, scope.project: a folder on disk).
    // sparkles (perm.auto, review.auto: the automatic choice).
    // effort: more bars, more effort, full bars for Max (Claude Code only); the agent's own settings is file-cog (shared with perm.own and model.own: all three are "the agent's own settings")
    "effort.low": "signal-zero", "effort.medium": "signal-low", "effort.high": "signal-medium", "effort.xhigh": "signal-high", "effort.max": "signal", "effort.agent": "file-cog",
    // permission modes, as the Conversation footer draws them
    "perm.own": "file-cog", "perm.ask": "hand", "perm.edits": "pencil-line", "perm.auto": "sparkles", "perm.bypass": "shield-alert",
    // themes: sun-moon means "follows something else" (the system, or the App)
    "theme.system": "sun-moon", "theme.follow": "sun-moon", "theme.light": "sun", "theme.dark": "moon",
    // this computer, and the desktop preview size (shared glyph: both are the desktop machine); a phone preview
    "computer": "monitor", "device.desktop": "monitor", "device.phone": "smartphone",
    // update channel; a release in What's new
    "channel": "radio-tower", "channel.stable": "package-check", "channel.beta": "flask-conical", "release": "tag",
    // an on/off choice in a segmented control (on shares circle-check with status.ok: both say "yes, active")
    "choice.off": "circle-off", "choice.on": "circle-check",
    // reviews
    "review.independent": "scale", "review.second": "user-check", "review.design": "scan-eye", "review.plan": "users", "review.one": "user", "review.panel": "users", "review.auto": "sparkles",
    // A review task (Max, 6 Dec 2026): scan-eye is shared with review.design (a review of something that exists). Its page reads the change
    // (file-diff, shared with changed files), runs the checks (flask-conical) and the fresh reviewer (review.independent); a point was run or
    // read, a finding reproduced or only worth a look (circle-dashed, shared with unsure: not established).
    "task.review": "scan-eye", "review.read": "file-diff", "review.checks": "flask-conical", "proof.test": "flask-conical", "proof.screenshot": "camera", "proof.you": "user-round", "point.ran": "circle-play", "point.read": "file-search",
    "finding.bug": "bug", "finding.note": "circle-dashed",
    // security scans, and where dependency advisories come from
    "scan.security": "shield-check", "scan.advisories": "database", "advisories.online": "cloud", "advisories.local": "hard-drive" /* shared with about.disk: a copy on this disk */,
    // where the agent runs (outside QualityLayer: your own agent, app or IDE); back to the agent from a plain terminal,
    // closing that terminal; the agent's two views
    // Settings › Workflow › Your agent: where questions are answered, where approvals are given, the offer to plan with QualityLayer
    "answer.where": "message-circle-question-mark", "approve.where": "badge-check", "offer.plan": "message-square-plus",
    // the QualityLayer panel in Herdr Desktop, beside the agent's terminal
    "herdr.panel": "panel-right",
    "run.app": "app-window" /* shared with type.app: the App itself */, "run.terminal": "square-terminal" /* shared with view.terminal: every terminal */, "run.outside": "arrow-up-right", "agent.back": "arrow-left", "terminal.close": "x", "view.conversation": "bot-message-square", "view.terminal": "square-terminal",
    // where a task's work goes: the branch checked out now, a new branch, a new worktree beside the checkout
    // (git-branch is shared by branch.current, scope.git and memory.share: all three mean Git)
    "branch.current": "git-branch", "branch.new": "git-branch-plus", "branch.worktree": "folder-git-2",
    // the agent itself, drafting or answering for you
    "agent": "bot",
    // kind of task; a new task; a task's role for a person
    "kind.feature": "lightbulb", "kind.bugfix": "bug", "kind.chat": "message-square", "task.new": "plus", "task.role": "user-cog",
    // integration status: neutral when fine, amber when it needs a person, dashed when absent
    "status.ok": "circle-check", "status.warn": "triangle-alert", "status.missing": "circle-dashed",
    // notifications
    "notify.task": "bell", "notify.sound": "volume-2", "notify.feedback": "messages-square",
    // automations: task events sent out. A URL is a link; a command shares run.terminal (every terminal); its signing secret shares
    // billing.key (a key); choosing its events shares filter; a test send, and the deliveries made (shared with history)
    "automation": "webhook", "automation.url": "link", "automation.secret": "key-round", "automation.test": "send", "automation.log": "history",
    // plan limits: a window running ahead of an even pace, reading again, an API key (which has no plan limits)
    "limits.ahead": "trending-up", "limits.retry": "rotate-cw",
    // usage (usage.jsx): how an agent is billed, and what a usage figure counts; a fast (priority) tier
    "billing.plan": "gauge", "billing.key": "key-round", "billing.gateway": "network",
    "usage.cost": "coins", "usage.tokens": "binary", "usage.sessions": "cpu", "usage.fast": "zap", "usage.files": "file-diff",
    // session rules
    "rule.idle": "timer", "rule.typing": "keyboard", "rule.quit": "log-out", "rule.awake": "coffee",
    // the right sidebar's tabs; feedback is messages-square everywhere
    "tab.files": "folder", "tab.details": "info", "tab.feedback": "messages-square", "feedback": "messages-square",
    // what leaves this computer
    "data.slack": "hash", "data.email": "mail","data.updates": "refresh-cw", "data.reports": "flag", "data.usage": "eye-off",
    "data.agents": "bot", "data.git": "git-pull-request", "data.advisories": "shield-check", "data.tools": "download", "data.webhooks": "webhook", "data.share": "share", "shared.open": "import", "share.anyone": "globe", "share.password": "lock", "data.machines": "monitor",
    // Settings rows
    "about.disk": "hard-drive", "docs": "book-open", "instructions": "scroll-text", "pr.watch": "git-pull-request", "editor": "external-link", "link.external": "external-link", "groups": "boxes",
    // memory (lessons) and where a lesson lives
    "memory": "brain", "scope.project": "folder", "scope.git": "git-branch", "scope.computer": "monitor", "scope.you": "user-round",
    // memory's rows: the memory switch is memory itself; lessons given as a session starts; shared in Git; an import
    "memory.remember": "brain", "memory.sessions": "play", "memory.share": "git-branch", "memory.import": "download",
    // a lesson's own switches (pinned first in every session; offered to future tasks) and every project at once
    "memory.pin": "pin", "memory.use": "book-check", "scope.all": "layers",
    // appearance; filtering a list (sliders-horizontal adjusts a view and marks Settings › General)
    "appearance": "palette", "filter": "list-filter", "adjust": "sliders-horizontal",
    // viewer tools; the Library is the Artifacts place (shapes)
    "zoom.in": "zoom-in", "zoom.out": "zoom-out", "zoom.fit": "scan", "fullscreen": "maximize-2", "library": "shapes", "library.save": "pin" /* the Library saves by pinning (was bookmark); shared with memory.pin: both keep something at hand */, "history": "history", "readonly": "lock", "compare": "columns-2",
    // a conversation folded by compaction
    "compacted": "fold-vertical",
    // the task's three steps, as the header's track draws them (Max, 11 November 2026): network (Plan), code-xml (Implement),
    // shield-check (Verify); questions keep their mark, and approving the change is badge-check. step.build is Implement's.
    "step.research": "search", "step.outline": "list-tree", "step.discuss": "message-circle-question-mark", "step.plan": "network", "step.build": "code-xml", "step.implement": "code-xml", "step.verify": "shield-check", "step.review": "badge-check",
    // Home as a place, as the sidebar draws it (the tour's last stop points at its Needs you and Running)
    "place.home": "house",
    // Settings › Appearance › Animations: follow this computer's setting, always full, always the gentle variant
    "motion.system": "monitor-cog", "motion.full": "wand-sparkles", "motion.reduced": "feather",
    // Settings › Agents: how sessions are shown by default; another agent's program and arguments (the terminal is run.terminal);
    // the roles a model is chosen for; where a model on a list comes from (built in, reported by the agent, added by you, the agent's own)
    "view.default": "panel-top", "agent.program": "terminal", "agent.arguments": "braces",
    "role.planning": "network", "role.full": "code-xml", "role.small": "file-pen", "role.helpers": "workflow", "role.subagents": "split",
    "model.builtin": "package", "model.reported": "satellite-dish", "model.added": "user-round" /* shared with scope.you: yours */, "model.own": "file-cog",
    // Settings › Usage: a build that waits for its window to reset
    "limits.resume": "hourglass",
    // Settings › Appearance: the App's text size and typeface, its animations, the sidebar's task rows, and the agent terminal's rows
    "text.size": "a-large-small", "text.font": "type", "motion": "film", "rows": "rows-3", "rows.detail": "align-justify", "rows.two": "equal", "rows.one": "rectangle-horizontal",
    // Sidebar View options: group the task list by project or by status
    "view.byProject": "folder", "view.byStatus": "circle-dot",
    "term.size": "a-arrow-up", "term.weight": "bold", "term.letter": "move-horizontal", "term.line": "move-vertical", "term.colours": "swatch-book", "term.cursor": "text-cursor", "term.webgl": "box", "term.scrollback": "arrow-up-to-line",
    // Settings › About: the open factory catalogue and who built it; the App tour; reporting a problem
    "about.author": "user-round", "about.factories": "factory",
    // Settings › Licence: the plan, the versions a year of updates brings, the key and the other computers
    "licence.plan": "award", "licence.updates": "package", "licence.key": "key-round", "data.licence": "key-round",
    "licence.computers": "laptop",
    "tour": "route", "support": "life-buoy",
    // choices that differ in kind: where a file opens, who can type, what quitting does
    "open.editor": "file-code", "open.finder": "folder-open", "type.app": "app-window", "type.browsers": "globe", "quit.keep": "circle-play", "quit.stop": "circle-stop",
    // Added with the UI review (Max, 31 Oct 2026; DESIGN.md › Shapes). Shared glyphs are marked: the same shape under two keys means two
    // things that are read apart by their words or place.
    // A diagram, with its kind in words; a risk (shared with status.warn: out of date; watch this); a guard or trust boundary
    "diagram": "chart-network", "risk": "triangle-alert" /* shared with status.warn */, "guard": "shield",
    // The agent's own list; saved is the check
    "tasks": "list-todo", "saved": "check",
    // A held or locked action (shared with readonly: read-only); stopping agents (shared with quit.stop); saving for the team
    "held": "lock" /* shared with readonly */, "stop": "circle-stop" /* shared with quit.stop */, "team.save": "cloud-upload",
    // Who may do what in a shared artifact: can edit, looks right, suggest changes, and the owner
    "can.edit": "pencil", "looks.right": "thumbs-up", "suggest.changes": "message-square-diff", "owner": "crown",
    // Periods in a list's filter: the last 7 days, 30 days, this month
    "period.week": "calendar-days", "period.30days": "calendar-range", "period.month": "calendar",
    // A Board card: its label (shared with a release: often a version), its priority, the card it waits for, starting it, pausing new starts
    "card.label": "tag", "card.priority": "flag", "card.waits": "lock-keyhole", "card.start": "play", "starts.pause": "pause",
    // Artifacts: following an artifact, folding it into a base, the frame's height, a commit, finding in a page
    // A prompt the person pastes into their agent (the handed-back card's Ready prompt)
    "prompt": "clipboard",
    "follow": "bell-plus", "fold.base": "git-merge", "frame.height": "move-vertical", "space.above": "move-vertical", "secret.show": "eye", "secret.hide": "eye-off", "page.source": "code-xml", "commit": "git-commit-horizontal", "find": "search",
    // The step pages' facts (EARLY): what a question or plan card counts and says, with the marks the review added
    "fact.tasks": "list-todo", "fact.trust": "shield", "fact.review": "scan-search",
    "time": "clock", "adds": "circle-plus", "evidence": "clipboard-check" /* not flask-conical: that is the beta channel */, "why": "info",
    "take.recommended": "thumbs-up", "take.all": "chevrons-right", "age": "history",
    // Diagram kinds (the kind in words beside it): a flow is spline (route is the tour), a sequence, a state, an architecture is blocks (boxes is groups)
    "diagram.flow": "spline", "diagram.sequence": "arrow-right-left", "diagram.state": "waypoints", "diagram.architecture": "blocks",
    "unsure.mark": "circle-dashed", "helper": "bot", "being.written": "loader-circle", "enlarge": "maximize-2" /* the same as fullscreen */,
    // An artifact's page is a file, an artboard (one artifact drawn on the compare canvas) is a frame; layers stays "every project at once"
    "page": "file", "artboard": "frame",
    // Review and Plan lists: ask why a line is there, mark every file viewed or clear it, open or close every decision
    "ask.why": "message-circle-question-mark", "all.viewed": "check-check", "clear.viewed": "rotate-ccw", "decisions.open": "chevrons-up-down", "decisions.close": "chevrons-down-up",
    // The design canvas and design viewer (21 December 2026): put a view in the request, an editable copy beside it, a note, a reference
    // picture
    "canvas.include": "list-plus", "canvas.variation": "copy-plus", "canvas.note": "sticky-note", "canvas.reference": "image-plus",
    // The running product a factory declares, on the stage's page and in the Blueprint
    "environment": "monitor-play",
    "disconnected": "unplug", "plan.use": "file-plus", "agent.follow": "locate-fixed",
    // What a chosen part is; its layer and alignment; a design's component and an edge-case flow (split is shared with role.subagents)
    "element.heading": "heading", "element.text": "type", "element.control": "square-mouse-pointer", "design.component": "component", "flow.edge": "split",
    "layer.front": "bring-to-front", "layer.back": "send-to-back", "align.left": "align-start-vertical", "align.top": "align-start-horizontal", "text.left": "align-left", "text.center": "align-center", "text.right": "align-right",
  };
  const iconFor = (meaning) => ICON[meaning];

  /** One shape per state: you (amber dot), work (blue ring), wait, quiet, stop (red), done, check (violet), fail. */
  function Mark({ state, sm, style }) {
    return <i className={"mk " + (state || "wait") + (sm ? " sm" : "")} style={style} aria-hidden="true" />;
  }

  function Logo({ className }) {
    return (
      <svg className={"logo " + (className || "")} viewBox="0 0 112.56 103" fill="none" aria-hidden="true">
        <path d="M0 11A11 11 0 0 1 11 0H19.5A2.5 2.5 0 0 1 22 2.5V68H67.5A2.5 2.5 0 0 1 70 70.5V87.5A2.5 2.5 0 0 1 67.5 90H13A13 13 0 0 1 0 77Z" fill="currentColor" />
        <path d="M30 2.5A2.5 2.5 0 0 1 32.5 0H87A13 13 0 0 1 100 13V74.059A2 2 0 0 0 100.586 75.473L110.789 85.676A2.5 2.5 0 0 1 110.789 89.211L98.768 101.232A2.5 2.5 0 0 1 95.232 101.232L78 84V22H32.5A2.5 2.5 0 0 1 30 19.5Z" fill="currentColor" />
      </svg>
    );
  }

  function Btn({ pri, quiet, danger, sm, lg, full, icon, kbd, children, tip, tipSide, className, ...rest }) {
    const cls = ["btn", pri && "pri", quiet && "quiet", danger && "danger", sm && "sm", lg && "lg", full && "full", className].filter(Boolean).join(" ");
    return (
      <button type="button" className={cls} data-tip={tip} data-tip-side={tipSide} {...rest}>
        {icon ? <Icon name={icon} size={sm ? 13 : 14} /> : null}
        {children}
        {kbd ? <kbd>{kbd}</kbd> : null}
      </button>
    );
  }

  function IconBtn({ icon, label, on, danger, sm, side, badge, className, ...rest }) {
    return (
      <button type="button" className={["ib", on && "on", danger && "danger", sm && "sm", className].filter(Boolean).join(" ")} aria-label={label} data-tip={label} data-tip-side={side} {...rest}>
        <Icon name={icon} size={sm ? 14 : 16} />
        {badge ? <span className="badge">{badge}</span> : null}
      </button>
    );
  }

  function Switch({ on, onChange, label, disabled }) {
    return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={"sw" + (on ? " on" : "")} onClick={() => onChange(!on)} />;
  }

  /** A choice of a few. An option is a string, or { value, label, icon, hint, disabled } or, for a mark-only choice (an agent), { value, label, mark }: the mark alone is shown and the label is its name and tooltip. */
  function Seg({ value, options, onChange, small, label, disabled }) {
    return (
      <span className="seg" role="radiogroup" aria-label={label} aria-disabled={disabled || undefined}>
        {options.map((o) => {
          const v = typeof o === "string" ? o : o.value;
          const l = typeof o === "string" ? o : o.label;
          return (
            <button key={v} type="button" role="radio" aria-checked={value === v} disabled={disabled || (typeof o === "object" && o.disabled)} aria-label={typeof o === "object" && o.mark ? l : undefined} title={typeof o === "object" ? o.hint ?? (o.mark ? l : undefined) : undefined} className={value === v ? "on" : ""} onClick={() => onChange(v)}>
              {typeof o === "object" && o.mark ? o.mark : null}{typeof o === "object" && o.icon ? <Icon name={o.icon} size={13} className="seg-ic" /> : null}{typeof o === "object" && o.mark ? null : l}
            </button>
          );
        })}
      </span>
    );
  }

  function AgentChoices({ value, options, onChange, label, navigation = false }) {
    const refs = useRef([]);
    const move = (event, at) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      const next = event.key === "Home" ? 0 : event.key === "End" ? options.length - 1 : step === undefined ? null : (at + step + options.length) % options.length;
      if (next === null) return;
      event.preventDefault();
      onChange(options[next].value);
      refs.current[next]?.focus();
    };
    const button = (option, at) => <button key={option.value} ref={(node) => { refs.current[at] = node; }} type="button" role={navigation ? "tab" : "radio"} {...(navigation ? { "aria-selected": value === option.value } : { "aria-checked": value === option.value })} tabIndex={value === option.value ? 0 : -1} data-secondary={option.value === "other" || option.value === "auto" || undefined} onClick={() => onChange(option.value)} onKeyDown={(event) => move(event, at)}>{option.value === "other" && value === "other" ? <Icon name="check" size={13} /> : null}{QL.AgentFacts && QL.AgentFacts.agentKey(option.value) ? <QL.AgentMark agent={option.value} size={14} /> : null}{option.label}</button>;
    return <div className={"agent-choices" + (navigation ? " as-tabs" : "")} role={navigation ? "tablist" : "radiogroup"} aria-label={label}><div className="agent-primary">{options.map(button)}</div></div>;
  }

  /** A select that opens a menu popover; `rec` names the default, marked with a quiet Default badge. */
  /* "Add a model…": a model id the agent itself takes, written the way that agent writes one (provider/model for Pi and OpenCode).
     No spaces or shell characters; it is passed as one argument. Once used it joins the agent's list in every picker. */
  function AddModelField({ agent, onUse, onCancel }) {
    const [id, setId] = useState("");
    const facts = QL.AgentFacts, take = facts.TAKES[facts.agentKey(agent)];
    const problem = facts.addProblem(agent, id);
    return (
      <form className="sel-cm" aria-label="Add a model" onSubmit={(e) => { e.preventDefault(); if (id && !problem) onUse(id); }}>
        <label><span>Model id</span><input className="field" autoFocus value={id} placeholder={take.ph} spellCheck={false} autoComplete="off" aria-invalid={!!problem} aria-describedby="sel-cm-note" onChange={(e) => setId(e.target.value.trim())} /></label>
        <p id="sel-cm-note" className={problem ? "sel-cm-err" : "sel-cm-hint"} role={problem ? "alert" : undefined}>{problem || take.hint}</p>
        <div className="sel-cm-act"><Btn sm onClick={onCancel}>Cancel</Btn><Btn sm pri type="submit" disabled={!id || !!problem}>Add model</Btn></div>
      </form>
    );
  }

  /** The mark before a Select row or its trigger: a person's initials (avatar), an agent's own mark (agent: its name, or agentValue for an agent
      value), else the row's meaning icon. */
  function selectLead(o, agentValue) {
    return o.avatar ? <span className="av xs" aria-hidden="true">{o.avatar}</span> : o.agent ? <QL.AgentMark agent={o.agent} size={14} /> : agentValue ? <QL.AgentMark agent={o.value} size={14} /> : o.icon ? <Icon name={o.icon} size={14} className="sel-ic" /> : null;
  }

  function Select({ value, options, onChange, rec, off, width, label, marks, placeholder }) {
    // A preview page may open one menu (?open-select=<its label>), and with ?add=open the field behind its Add a model row.
    const preview = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
    const previewed = !!label && preview.get("open-select") === label;
    const [open, setOpen] = useState(previewed && preview.get("add") !== "open");
    const [adding, setAdding] = useState(previewed && preview.get("add") === "open" ? (options.find((o) => o.add) || {}).add || false : false);
    const ref = useRef(null), popRef = useRef(null);
    const [place, setPlace] = useState(null);
    useEffect(() => {
      if (!open) return;
      const close = (e) => { if (ref.current && !ref.current.contains(e.target) && !(popRef.current && popRef.current.contains(e.target))) setOpen(false); };
      const esc = (e) => { if (e.key !== "Escape") return; const modal = document.querySelector('[aria-modal="true"]'); if (modal && ref.current && !modal.contains(ref.current)) return; e.stopPropagation(); setOpen(false); ref.current?.querySelector("button.sel")?.focus(); };
      document.addEventListener("mousedown", close);
      document.addEventListener("keydown", esc, true);
      return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc, true); };
    }, [open]);
    // The list is drawn at the App's root, so no clipping parent cuts it, and opens upward when the room below is short.
    useLayoutEffect(() => {
      if (!open) { setPlace(null); return; }
      const measure = () => {
        const root = ref.current && ref.current.closest(".ql");
        if (!root) return;
        const b = ref.current.getBoundingClientRect(), r = root.getBoundingClientRect();
        const want = popRef.current ? popRef.current.scrollHeight : options.length * 34 + 12;
        // The room is the App's own box, above the prototype strip, not the whole window.
        const strip = document.querySelector(".pstrip");
        const floor = Math.min(window.innerHeight - 12, r.bottom - 8, strip && strip.offsetHeight ? strip.getBoundingClientRect().top - 6 : Infinity);
        const below = floor - b.bottom, above = b.top - Math.max(12, r.top + 8);
        // The side that holds the whole list wins; when neither does, the roomier side, cut at a whole row.
        const up = below < want && (above >= want || above > below);
        let room = (up ? above : below) - 4;
        const pop = popRef.current, rows = pop ? pop.querySelectorAll('[role="option"]') : [];
        if (pop && rows.length > 1 && want > room) {
          // A scrolled list shows content through its bottom padding, so the box ends right after the last whole row.
          const cs = getComputedStyle(pop), top = parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
          const step = rows[1].offsetTop - rows[0].offsetTop, gap = step - rows[0].offsetHeight;
          room = top + Math.max(3, Math.floor((room - top + gap) / step)) * step - gap;
        }
        // Fixed offsets count from the box that holds fixed layers: the root (or an ancestor) when it transforms, else the window.
        let cb = root;
        while (cb && cb !== document.body && !FIXED_CB(getComputedStyle(cb))) cb = cb.parentElement;
        const o = cb && cb !== document.body ? cb.getBoundingClientRect() : { top: 0, right: window.innerWidth, bottom: window.innerHeight };
        // A trigger in the left half lines the list up with its left edge; one on the right with its right edge.
        const leftSide = b.left + b.width / 2 < (r.left + r.right) / 2;
        setPlace({ root, left: leftSide ? Math.max(8, b.left - (o.left || 0)) : undefined, right: leftSide ? undefined : Math.max(8, o.right - b.right), minWidth: b.width, top: up ? undefined : b.bottom + 4 - o.top, bottom: up ? o.bottom - b.top + 4 : undefined, maxHeight: Math.max(120, room) });
      };
      measure();
      const raf = requestAnimationFrame(measure);
      window.addEventListener("resize", measure);
      window.addEventListener("scroll", measure, true);
      return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", measure); window.removeEventListener("scroll", measure, true); };
    }, [open]);
    // Focus goes into the open list (the chosen row, else the first one that can be chosen); arrows move, Esc or a choice returns it.
    useEffect(() => {
      if (!open || !place || !popRef.current) return;
      const rows = [...popRef.current.querySelectorAll('[role="option"]:not(:disabled)')];
      const row = rows.find((b) => b.getAttribute("aria-selected") === "true") || rows[0];
      if (!row) return;
      row.focus({ preventScroll: true });
      // Scroll only when the chosen row is out of sight, so the list keeps ending on a whole row.
      const box = popRef.current;
      if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop - parseFloat(getComputedStyle(box).paddingTop);
    }, [open, !!place]);
    const moveIn = (e) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const rows = [...popRef.current.querySelectorAll('[role="option"]:not(:disabled)')];
      const at = rows.indexOf(document.activeElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)));
      rows[next]?.focus();
    };
    // A placeholder names an empty choice (Add override's Choose a factory) instead of showing the first option as chosen.
    const cur = options.find((o) => o.value === value) || (value ? { value, label: value } : placeholder ? { value: "", label: placeholder } : options[0]) || { value: "", label: "Choose a project" };
    // Vendor marks only in a list of agents (an editor called Cursor is not the Cursor agent); the trigger carries one only for an agent picker.
    // An agent value is the agent's own key or name, not a model id that starts with a vendor ("claude-opus-5-5").
    const isAgent = (v) => { const k = QL.AgentFacts && QL.AgentFacts.agentKey(v); return !!k && (v === k || v === QL.AgentFacts.agentName(k)); };
    const agentList = options.filter((o) => isAgent(o.value)).length >= 2;
    const lead = selectLead;
    return (
      <span ref={ref} style={{ position: "relative", display: "inline-flex", width }}>
        <button type="button" className={"sel" + (off ? " off" : "")} aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)} style={{ width: width ? "100%" : undefined }}>
          {lead(cur, (marks || agentList) && isAgent(cur.value))}
          <span className="truncate" style={{ flex: 1, textAlign: "left" }}>{cur.label}</span>
          <Icon name="chevron-down" size={14} />
        </button>
        {open && place ? ReactDOM.createPortal(
          <div ref={popRef} className="pop menu sel-pop" role="listbox" aria-label={label} onKeyDown={moveIn} style={{ position: "fixed", zIndex: 90, top: place.top, bottom: place.bottom, left: place.left, right: place.right, minWidth: place.minWidth, width: "max-content", maxWidth: 360, maxHeight: place.maxHeight, overflowY: "auto" }}>
            {options.map((o, at) => (
              <React.Fragment key={o.value}>
              {/* The Add a model… entry is set apart from the models above it by a line (the App's Select.Separator). */}
              {o.add ? <hr className="sel-sep" /> : null}
              {/* A model menu grouped by family (Max, 11 November 2026) carries a quiet heading over each group; an
                  ungrouped row after a group (Agent’s settings) is set apart by a line. */}
              {o.group && o.group !== (options[at - 1] || {}).group ? <div className="sel-group" role="presentation">{o.group}</div> : null}
              {!o.group && !o.add && at > 0 && options[at - 1].group ? <hr className="sel-sep" /> : null}
              <button type="button" role="option" disabled={!!o.disabled} aria-selected={o.value === value} className={"mi" + (o.value === value ? " hl" : "")} onClick={() => { setOpen(false); if (o.add) { setAdding(o.add); return; } onChange(o.value); ref.current?.querySelector("button.sel")?.focus(); }}>
                {/* One row shape for every list: mark or icon, label, then a quiet Default badge and the check on the right (as MenuItem). */}
                <span className="sel-lead">{lead(o, agentList && isAgent(o.value))}</span>
                <span className={"sel-opt" + (o.hint ? " sel-opt-hinted" : "")}>{o.label}{o.hint ? <small className="sel-hint">{o.hint}</small> : null}</span>
                <span className="n sel-n">{o.note ? <span className="sel-def">{o.note}</span> : null}{rec === o.value ? <span className="sel-def">Default</span> : null}{o.value === value ? <Icon name="check" size={13} /> : null}</span>
              </button>
              </React.Fragment>
            ))}
          </div>, place.root) : null}
        <Popover open={!!adding} onClose={() => setAdding(false)} className="sel-custom" align="left" label="Add a model">
          <AddModelField agent={adding} onCancel={() => { setAdding(false); ref.current?.querySelector("button.sel")?.focus(); }} onUse={(id) => { QL.AgentFacts.addModel(adding, id); setAdding(false); onChange(id); ref.current?.querySelector("button.sel")?.focus(); }} />
        </Popover>
      </span>
    );
  }

  /** An explanation behind an info mark: the sentence a control does not need on screen, kept in its tooltip and, through `id`, as the
      control's accessible description (the App's kit InfoHint; DESIGN.md › Hints). */
  function InfoHint({ text, id, side = "top", label = "More about this" }) {
    return (
      <>
        <button type="button" className="q-info-hint" aria-label={label + ": " + text} data-tip={text} data-tip-side={side}><Icon name="info" size={14} /></button>
        {id === undefined ? null : <span id={id} hidden>{text}</span>}
      </>
    );
  }

  /** A menu row: its meaning's icon, the label, and a check when it is the chosen one of a radio group. */
  function MenuItem({ icon, radio, checked, onClick, children }) {
    return <button type="button" className="mi" role={radio ? "menuitemradio" : "menuitem"} aria-checked={radio ? !!checked : undefined} onClick={onClick}><Icon name={icon} size={14} /><span>{children}</span><span className="n">{checked ? <Icon name="check" size={13} /> : null}</span></button>;
  }

  /** A popover anchored to its parent (position:relative on the anchor wrapper). Closes on Esc and outside click. */
  /* Where a popup may show: the window less an 8px margin, cut by every scrolling or clipping box that also clips
     the popup's containing block (a fixed popup escapes the clipping boxes below that block, not above it). */
  // A container query box (container-type) does not hold fixed boxes in the browser; transforms, filters and containment do.
  const FIXED_CB = (st) => st.transform !== "none" || st.filter !== "none" || /layout|paint|strict|content/.test(st.contain || "") || /transform|filter/.test(st.willChange || "");
  function popupRoom(el) {
    let cb = el.parentElement;
    while (cb && cb !== document.body && !FIXED_CB(getComputedStyle(cb))) cb = cb.parentElement;
    const room = { left: 8, top: 8, right: window.innerWidth - 8, bottom: window.innerHeight - 8 };
    // The prototype strip at the window's foot is not part of the App: popups stay above it.
    const strip = document.querySelector(".pstrip");
    if (strip && strip.offsetHeight) room.bottom = Math.min(room.bottom, strip.getBoundingClientRect().top - 4);
    for (let a = cb && cb !== document.body ? cb : null; a && a !== document.body; a = a.parentElement) {
      const st = getComputedStyle(a);
      if (st.overflowX !== "visible" || st.overflowY !== "visible") { const r = a.getBoundingClientRect(); room.left = Math.max(room.left, r.left); room.top = Math.max(room.top, r.top); room.right = Math.min(room.right, r.right); room.bottom = Math.min(room.bottom, r.bottom); }
    }
    const origin = cb && cb !== document.body ? cb.getBoundingClientRect() : { left: 0, top: 0, bottom: window.innerHeight };
    return { room, origin };
  }
  /** Place an open popup (already drawn in place) as a fixed layer: kept inside the room, flipped above or below its
      anchor when the room on its side is short, with a scrolling body when neither side holds it. */
  function usePopupPlace(ref, anchorOf, open, gap = 6) {
    const [place, setPlace] = useState(null);
    const [tick, setTick] = useState(0);
    useEffect(() => {
      if (!open) return;
      // On resize or an outside scroll, draw in place again and measure afresh; scrolling inside the popup changes nothing.
      const again = (e) => { if (e && e.target instanceof Node && ref.current && ref.current.contains(e.target)) return; setPlace(null); setTick((t) => t + 1); };
      window.addEventListener("resize", again);
      window.addEventListener("scroll", again, true);
      // A dialog's opening animation moves the box a fixed popup is measured against; measure again once it has settled.
      document.addEventListener("animationend", again, true);
      return () => { window.removeEventListener("resize", again); window.removeEventListener("scroll", again, true); document.removeEventListener("animationend", again, true); };
    }, [open]);
    useLayoutEffect(() => {
      if (!open) { if (place) setPlace(null); return; }
      if (place) return;
      {
        const el = ref.current; if (!el) return;
        const r = el.getBoundingClientRect(), a = (anchorOf(el) || el.parentElement).getBoundingClientRect();
        const { room, origin } = popupRoom(el);
        const h = el.scrollHeight, w = r.width;
        const below = r.top >= a.bottom - 1 || (r.top > a.top + a.height / 2 && r.top < a.bottom), above = r.bottom <= a.top + 1;
        let top = r.top, maxHeight, bottomEdge = null;
        if (below && r.top + h > room.bottom) { const up = a.top - room.top - gap, down = room.bottom - a.bottom - gap; if (up > down) { top = Math.max(room.top, a.top - gap - h); bottomEdge = a.top - gap; maxHeight = Math.min(h, up); } else maxHeight = down; }
        else if (above && r.top < room.top) { const up = a.top - room.top - gap, down = room.bottom - a.bottom - gap; if (down > up) { top = a.bottom + gap; maxHeight = Math.min(h, down); } else { top = room.top; bottomEdge = a.top - gap; maxHeight = up; } }
        else if (above) bottomEdge = Math.min(r.bottom, a.top - 1);
        else if (!below && !above && a.height <= 60 && r.right > a.left && r.left < a.right) {
          // Drawn over a small control (its containing box is somewhere else): hang it on the roomier side of that control.
          const up = a.top - room.top - gap, down = room.bottom - a.bottom - gap;
          if (down >= Math.min(h, up)) { top = a.bottom + gap; maxHeight = Math.min(h, down); } else { bottomEdge = a.top - gap; maxHeight = Math.min(h, up); }
        }
        else if (!below && !above) { top = Math.max(room.top, Math.min(r.top, room.bottom - h)); maxHeight = room.bottom - top; }
        if (maxHeight !== undefined && top + Math.min(h, maxHeight) > room.bottom) maxHeight = room.bottom - top;
        // A content-box popup counts its padding and border on top of max-height; take them out so the box itself fits the room.
        const cs = getComputedStyle(el);
        const boxExtra = cs.boxSizing === "border-box" ? 0 : parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
        const left = Math.max(room.left, Math.min(r.left, room.right - w));
        // A popup drawn above its anchor hangs from the anchor's top edge, so its real height never makes it cover the anchor.
        // One drawn below never starts inside the anchor.
        if (bottomEdge === null && below && top < a.bottom + gap) top = a.bottom + gap;
        setPlace({ position: "fixed", left: left - origin.left, ...(bottomEdge !== null ? { top: "auto", bottom: origin.bottom - bottomEdge } : { top: top - origin.top, bottom: "auto" }), right: "auto", zIndex: 90, ...(maxHeight !== undefined ? { maxHeight: Math.max(120, maxHeight) >= h ? Math.max(120, maxHeight) : Math.max(120, maxHeight) - boxExtra, overflowY: "auto" } : {}) });
      }
    }, [open, tick, place]);
    return place;
  }

  function Popover({ open, onClose, children, style, className, align, label }) {
    const ref = useRef(null), opener = useRef(null);
    // The control that opened it, taken once per opening (a new onClose on a re-render must not replace it).
    if (open && !opener.current) opener.current = document.activeElement;
    if (!open && opener.current) {
      const back = opener.current; opener.current = null;
      requestAnimationFrame(() => { if (back.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus({ preventScroll: true }); });
    }
    useEffect(() => {
      if (!open) return;
      const before = opener.current;
      // Esc belongs to an open modal dialog that does not hold this popup (New task over the footer's sheet).
      const onKey = (e) => { if (e.key !== "Escape") return; const modal = document.querySelector('[aria-modal="true"]'); if (modal && ref.current && !modal.contains(ref.current)) return; e.stopPropagation(); onClose(); };
      const onDown = (e) => { if (ref.current && !ref.current.contains(e.target) && !e.target.closest("[data-pop-anchor]")) onClose(); };
      document.addEventListener("keydown", onKey, true);
      document.addEventListener("mousedown", onDown);
      return () => {
        document.removeEventListener("keydown", onKey, true); document.removeEventListener("mousedown", onDown);
        // Focus goes back to the control that opened the popup when it was inside the popup or nowhere: at once, and once more after paint.
        if (before && before.isConnected && (document.activeElement === document.body || !document.activeElement)) before.focus({ preventScroll: true });
        requestAnimationFrame(() => { if (before && before.isConnected && (document.activeElement === document.body || !document.activeElement)) before.focus({ preventScroll: true }); });
      };
    }, [open, onClose]);
    const own = !!(style && style.position === "fixed");
    const place = usePopupPlace(ref, (el) => el.parentElement, open && !own);
    // Once it shows, focus moves into the popup (its first item or control) unless something inside already holds it.
    const shown = open && (own || !!place);
    useEffect(() => {
      const el = ref.current;
      if (!shown || !el || el.contains(document.activeElement)) return;
      // The chosen row first, then the first item or field; a Close button is the last resort.
      const pick = (sel) => [...el.querySelectorAll(sel)].find((n) => !/^Close/.test(n.getAttribute("aria-label") || ""));
      const first = pick('[aria-checked="true"]:not(:disabled), [aria-selected="true"]:not(:disabled)') || pick('[role^="menuitem"]:not(:disabled), [role="option"]:not(:disabled), [role="radio"]:not(:disabled), input:not([disabled]), textarea') || pick('button:not(:disabled), a[href], [tabindex="0"]') || el.querySelector("button:not(:disabled)");
      first?.focus({ preventScroll: true });
    }, [shown]);
    if (!open) return null;
    const base = align === "left" ? { left: 0 } : { right: 0 };
    return (
      <div ref={ref} className={"pop " + (className || "")} style={Object.assign({ top: "calc(100% + 6px)" }, base, style, own ? null : place || { visibility: "hidden" }, place && style && style.maxHeight && place.maxHeight ? { maxHeight: Math.min(place.maxHeight, typeof style.maxHeight === "number" ? style.maxHeight : place.maxHeight) } : null)} role="dialog" aria-label={label}>
        {children}
      </div>
    );
  }

  /** Drag handle for a pane edge. side: which edge of the pane it sits on. */
  function Resizer({ side, width, min, max, onResize, onDragging, label, onReset, onCollapse, onExpand, collapsed = false, expandedWidth = width }) {
    const [drag, setDrag] = useState(false);
    const stop = useRef(null);
    const latest = useRef(null);
    latest.current = { onResize, onCollapse, onExpand, collapsed };
    useEffect(() => () => stop.current?.(), []);
    const onDown = (e) => {
      if (stop.current || e.button !== 0) return;
      e.preventDefault();
      const target = e.currentTarget, id = e.pointerId;
      const x = e.clientX, initial = width, saved = expandedWidth;
      const cursor = document.body.style.cursor, selection = document.body.style.userSelect;
      target.focus({ preventScroll: true });
      target.setPointerCapture(id);
      setDrag(true);
      onDragging?.(true);
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";
      const move = (ev) => {
        if (ev.pointerId !== id) return;
        const dx = ev.clientX - x;
        const raw = initial + (side === "right" ? dx : -dx);
        const now = latest.current;
        if (now.collapsed) {
          if (now.onExpand && raw >= 120) { now.onResize(Math.min(max, Math.max(min, raw))); now.onExpand(); }
        } else if (now.onCollapse && raw <= 80) {
          now.onResize(saved);
          if (!now.onExpand) finish();
          now.onCollapse();
        } else now.onResize(Math.max(min, Math.min(max, raw)));
      };
      const finish = () => {
        if (!stop.current) return;
        stop.current = null;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        window.removeEventListener("blur", finish);
        window.removeEventListener("keydown", key, true);
        target.removeEventListener("lostpointercapture", finish);
        if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
        document.body.style.cursor = cursor;
        document.body.style.userSelect = selection;
        setDrag(false);
        onDragging?.(false);
      };
      const up = (ev) => { if (ev.pointerId === id) finish(); };
      const key = (ev) => { if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); latest.current.onResize(saved); if (initial === 52) latest.current.onCollapse?.(); else latest.current.onExpand?.(); finish(); } };
      stop.current = finish;
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      window.addEventListener("blur", finish);
      window.addEventListener("keydown", key, true);
      target.addEventListener("lostpointercapture", finish);
    };
    return (
      <div className={"rz " + side + (drag ? " drag" : "")} role="separator" aria-orientation="vertical"
        aria-label={label} aria-valuenow={Math.round(width)} aria-valuemin={collapsed ? width : min}
        aria-valuetext={collapsed ? "Collapsed; drag outward or press Enter to expand" : undefined}
        aria-valuemax={Math.round(max)} tabIndex={0}
        title={collapsed ? "Drag outward or press Enter to expand" : onCollapse ? label + " · keep dragging towards the outer edge to collapse; double-click resets" : label + " · drag to resize, double-click to reset"}
        onPointerDown={onDown} onDoubleClick={() => { onReset(); if (collapsed) onExpand?.(); }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (onCollapse || onExpand)) {
            e.preventDefault(); e.stopPropagation(); stop.current?.();
            if (collapsed) { onResize(expandedWidth); onExpand?.(); } else onCollapse?.();
            return;
          }
          const native = side === "left" && min === 320;
          if (native && (e.key === "Home" || e.key === "End")) { e.preventDefault(); onResize(e.key === "Home" ? min : max); return; }
          const grow = side === "right" ? "ArrowRight" : "ArrowLeft";
          if (collapsed && e.key === grow && onExpand) { e.preventDefault(); onResize(expandedWidth); onExpand(); return; }
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          onResize(Math.max(min, Math.min(max, width + (e.key === grow ? 1 : -1) * (native ? e.shiftKey ? 50 : 10 : e.shiftKey ? 48 : 16))));
        }} />
    );
  }

  /** The agent chip: five states, one shape each. */
  function AgentChip({ agent, state, words, time, onClick, open }) {
    const mark = { working: "work", waits: "wait", quiet: "quiet", stopped: "stop", done: "done" }[state] || "wait";
    return (
      <button type="button" className={"chip " + state + (open ? " open" : "")} onClick={onClick} data-pop-anchor aria-haspopup="dialog" aria-expanded={open} title="Who works on what">
        <Mark state={mark} />
        <b>{agent}</b>
        <span className="w truncate">{words}</span>
        
      </button>
    );
  }

  /** Numbers as the App prints them. */
  const fmt = {
    usd: (n) => (n == null ? "—" : "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
    min: (ms) => {
      const m = Math.round(ms / 60000);
      if (m < 1) return "< 1 min";
      if (m < 60) return m + " min";
      const h = Math.floor(m / 60);
      return h + " h " + String(m % 60).padStart(2, "0") + " min";
    },
    ago: (ms) => {
      const s = Math.round(ms / 1000);
      if (s < 60) return s + " s";
      const m = Math.round(s / 60);
      if (m < 60) return m + " min";
      const h = Math.floor(m / 60);
      return h + " h " + (m % 60) + " min";
    },
    tok: (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + " B" : n >= 1e6 ? Math.round(n / 1e6) + " M" : n >= 1e3 ? Math.round(n / 1e3) + " k" : String(n)) + " tokens",
    clock: (t) => {
      const d = new Date(t);
      return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    },
    plural: (n, one, many) => n + " " + (n === 1 ? one : many || one + "s"),
    /** The clock as it read `minAgo` minutes before the page opened. */
    at: (minAgo) => fmt.clock(QL.data.T0 - minAgo * 60000),
  };

  /** A clock that ticks every `ms`, for elapsed times. */
  function useNow(ms) {
    const [now, setNow] = useState(Date.now());
    useEffect(() => {
      const t = setInterval(() => setNow(Date.now()), ms || 1000);
      return () => clearInterval(t);
    }, [ms]);
    return now;
  }

  /** Width of an element, followed live (container queries do the CSS; this feeds the JS). */
  function useWidth(ref) {
    const [w, setW] = useState(1280);
    useLayoutEffect(() => {
      if (!ref.current) return;
      const ro = new ResizeObserver((entries) => setW(entries[0].contentRect.width));
      ro.observe(ref.current);
      setW(ref.current.getBoundingClientRect().width);
      return () => ro.disconnect();
    }, [ref]);
    return w;
  }

  function Pips({ n, on }) {
    return (
      <span className="pips" aria-hidden="true">
        {Array.from({ length: Math.min(n, 8) }, (_, i) => <i key={i} className={"pip" + (i < on ? " on" : "")} />)}
      </span>
    );
  }

  function Fold({ title, n, right, open, onToggle, children, id }) {
    return (
      <section className="fold" id={id}>
        <button type="button" className={"fold-h" + (open ? " open" : "")} aria-expanded={open} onClick={onToggle}>
          <Icon name="chevron-right" size={14} />
          <span>{title}</span>
          {n != null ? <span className="n">{n}</span> : null}
          {right ? <span className="r">{right}</span> : null}
        </button>
        {open ? <div className="fold-b">{children}</div> : null}
      </section>
    );
  }

  /** The violet line: what agents checked, open on demand. */
  function CheckLine({ label, items, open, onToggle, children }) {
    return (
      <div>
        <div className={"cl" + (open ? " open" : "")} role="button" tabIndex={0} onClick={onToggle} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onToggle()} aria-expanded={open}>
          <b>{label}</b>
          {items.map((t, i) => <span key={i} className={/fail|failed/.test(t) ? "bad" : ""}>{t}</span>)}
          <Icon name="chevron-down" size={14} />
        </div>
        {open ? <div className="cl-b">{children}</div> : null}
      </div>
    );
  }

  function Cmd({ text, onCopy, copied }) {
    return (
      <div className="cmd">
        <Icon name="square-terminal" size={14} style={{ color: "var(--dim)", flex: "none" }} />
        <span title={text}>{text}</span>
        <Btn sm pri={!copied} icon={copied ? "check" : "copy"} onClick={onCopy}>{copied ? "Copied" : "Copy"}</Btn>
      </div>
    );
  }

  /* ── projects: the tile, the letters and the facts a header, a row or a menu needs (src/ui/sidebar/project-model.ts) ── */
  const COLOR_NAME = { gray: "Gray", slate: "Slate", teal: "Teal", green: "Green", olive: "Olive", brown: "Brown", rose: "Rose", plum: "Plum" };
  /** Two letters: the first letters of the first two words of the name (split on - _ space .), else its first two characters. */
  function letters(name) {
    const t = String(name).trim();
    const words = t.split(/[-_ .]+/).filter(Boolean);
    const out = words.length >= 2 ? words[0][0] + words[1][0] : Array.from(t).slice(0, 2).join("");
    return out ? out.toUpperCase() : "?";
  }
  /** A project as the list shows it: the look's name and color over the project's own. */
  function projectFacts(looks, p) {
    const label = (looks.labels[p.id] || "").trim() || p.folder;
    return { id: p.id, label, letters: letters(label), color: looks.colors[p.id] || p.color || "gray", folder: p.path };
  }
  /** The project's tile: two letters on a tinted ground, never a color that already means work, your turn, checks or failure. */
  function Tile({ f, xs, label, className }) {
    const aria = label ? { role: "img", "aria-label": f.label, title: f.label } : { "aria-hidden": "true" };
    return <span className={"pj-tile" + (xs ? " xs" : "") + (className ? " " + className : "")} data-color={f.color} style={{ "--pj-bg": "var(--proj-" + f.color + "-bg)", "--pj-ink": "var(--proj-" + f.color + "-ink)" }} {...aria}>{f.letters}</span>;
  }
  /** Where a task comes from: the project's tile and name, before the title (Home's rows and the task header). */
  function Origin({ f }) {
    return <span className="pj-origin"><Tile f={f} xs /><span className="pj-origin-name">{f.label}</span></span>;
  }

  function FeedbackComposer({ recipients, initial, quote, reachLine, send, attachments = true, answer = false, allowRequired = true, initialText = "", initialFiles = [], storageKey, onCancel, onRecipientChange, collapsible = false, recovery }) {
    const saved = storageKey ? window.__qlApp?.s.feedbackComposerDrafts?.[storageKey] : null;
    const defaultTo = initial || recipients.find((recipient) => recipient.kind === "agent")?.value || recipients[0].value;
    const [to, setTo] = useState(saved?.to || defaultTo);
    const [drafts, setDrafts] = useState(saved?.drafts || { [defaultTo]: { text: initialText, files: initialFiles, need: "opinion" } });
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState(recovery?.initialError || "");
    const field = useRef(null);
    useEffect(() => { if (recovery?.autoFocus) field.current?.focus(); }, [recovery?.autoFocus]);
    const [failedOnce, setFailedOnce] = useState(false);
    const [finding, setFinding] = useState(false);
    const [find, setFind] = useState("");
    const selected = recipients.find((person) => person.value === to) || recipients[0];
    useEffect(()=>{onRecipientChange?.(selected);},[to]);
    const draft = drafts[selected.value] || { text: "", files: [], need: "opinion" };
    // Beside a thread list the empty composer is one line; the recipient, Attach, Send and the reach line come with the focus.
    const [focused, setFocused] = useState(false);
    const collapsed = collapsible && !focused && !draft.text && !draft.files.length && !quote && !problem;
    const remember = (nextTo, nextDrafts) => { if (storageKey) window.__qlApp?.set((before) => ({ feedbackComposerDrafts: Object.assign({}, before.feedbackComposerDrafts, { [storageKey]: { to: nextTo, drafts: nextDrafts } }) })); };
    const update = (patch) => { if (patch.text !== undefined) recovery?.onEdit?.(); const next = Object.assign({}, drafts, { [selected.value]: Object.assign({}, draft, patch) }); setDrafts(next); remember(selected.value, next); };
    const addFiles = (files) => {
      const picked = Array.from(files || []);
      if (picked.some((file) => file.size > 10e6) || draft.files.length + picked.length > 6) { setProblem("Attach up to 6 files, 10 MB each. Your current files are kept."); return; }
      update({ files: draft.files.concat(picked) });
    };
    const submit = async () => {
      if (busy || !draft.text.trim()) return;
      setBusy(true);
      setProblem("");
      try {
        if ((window.__qlApp?.s.teamSendFailure || new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("teamSend") === "failed") && !failedOnce) {
          setFailedOnce(true);
          window.__qlApp?.set({ teamSendFailure: false });
          throw new Error("Your message was not sent. Your words and files are kept.");
        }
        await send(selected, draft.text.trim(), allowRequired ? draft.need : "opinion", draft.files);
        update({ text: "", files: [] });
      } catch (error) { setProblem(error.message || "Your message was not sent. Try again."); }
      finally { setBusy(false); }
    };
    // To is a chip at the start of the action row (kit ModelPick, look "pill"): the agent's mark, a person's initials or the users mark,
    // then the name. More than 8 recipients: the chip opens a Find recipient list instead of a menu.
    const toOff = answer || busy || (recovery && recipients.length === 1);
    const toOption = (person) => ({ value: person.value, label: person.label, ...(person.kind === "agent" ? { agent: window.__qlApp?.v?.agent?.name || "The agent" } : ["person", "asker"].includes(person.kind) ? { avatar: letters(person.value) } : { icon: "users" }) });
    const toChip = recipients.length > 8
      ? <span className="feedback-to-find" style={{ position: "relative", display: "inline-flex", minWidth: 0 }}>
          <button type="button" className={"sel" + (toOff ? " off" : "")} aria-label="To" aria-haspopup="dialog" aria-expanded={finding} disabled={toOff} onClick={() => setFinding(!finding)}>
            {selectLead(toOption(selected))}<span className="truncate" style={{ flex: 1, textAlign: "left" }}>{selected.label}</span><Icon name="chevron-down" size={14} />
          </button>
          <Popover open={finding} onClose={() => setFinding(false)} className="feedback-find" align="left" label="Find recipient">
            <input className="field" aria-label="Find recipient" placeholder="Find recipient by name or e-mail" value={find} onChange={(event) => setFind(event.target.value)} />
            <div className="feedback-find-list">{recipients.filter((person) => person.label.toLowerCase().includes(find.toLowerCase())).slice(0, 40).map((person) => <button type="button" className="mi" key={person.value} aria-pressed={person.value === selected.value} onClick={() => { setTo(person.value); remember(person.value, drafts); setProblem(""); setFinding(false); }}><span className="sel-lead">{selectLead(toOption(person))}</span><span className="sel-opt">{person.label}</span></button>)}</div>
          </Popover>
        </span>
      : <Select label="To" marks off={toOff} value={selected.value} options={recipients.map(toOption)} onChange={(next) => { setTo(next); remember(next, drafts); setProblem(""); }} />;
    return <div className={"compose feedback-compose" + (collapsed ? " collapsed" : "")} data-collapsed={collapsed ? "true" : undefined} onFocus={() => setFocused(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }} aria-label={answer ? "Answer the question" : "Write feedback"} onDragOver={(event) => { if (attachments) event.preventDefault(); }} onDrop={(event) => { if (attachments) { event.preventDefault(); addFiles(event.dataTransfer.files); } }}>
      {recovery && quote ? <p className="cm-reply"><span className="truncate">{recovery.contextLabel}</span><Btn sm disabled={busy} onClick={recovery.onDropQuote}>Drop quote</Btn></p> : null}
      {recovery && !quote && recovery.hint ? <p className="cm-hint" role="status">{recovery.hint}</p> : null}
      {quote ? <blockquote className={recovery ? "cm-q" : "qt"}>{quote}</blockquote> : null}
      <textarea ref={field} aria-label={recovery ? "Feedback on document" : answer ? "Your answer" : "Your feedback"} rows={collapsed ? 1 : 3} placeholder={answer ? "Your answer…" : "What should change here?"} value={draft.text} disabled={busy} onChange={(event) => update({ text: event.target.value })} onPaste={(event) => { if (attachments && event.clipboardData.files.length) { event.preventDefault(); addFiles(event.clipboardData.files); } }} onKeyDown={(event) => { if (event.key === "Escape" && !busy) onCancel?.(); if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submit(); } }} />
      {draft.files.length && recovery?.renderFiles ? recovery.renderFiles(draft.files, (index) => { if (!busy) update({ files: draft.files.filter((_, at) => at !== index) }); }, busy) : draft.files.length ? <ul className="feedback-files">{draft.files.map((file, at) => <li key={file.name + at}>{file.name}<button className="lnk" type="button" aria-label={"Remove " + file.name} disabled={busy} onClick={() => update({ files: draft.files.filter((_, index) => index !== at) })}>Remove</button></li>)}</ul> : null}
      {!answer && ["person", "audience"].includes(selected.kind) ? <Seg label="When it is needed" value={allowRequired ? draft.need : "opinion"} options={(allowRequired ? [{ value: "before", label: "Before approval" }] : []).concat([{ value: "opinion", label: "Opinion only" }])} onChange={(need) => update({ need })} /> : null}
      {problem ? <p className={recovery ? "cm-alert" : "feedback-error"} role="alert">{problem}</p> : null}
      <div className="row">
        {toChip}
        {attachments ? <label className="btn sm quiet cm-attach icon" title="Attach files"><Icon name="paperclip" size={14} /><input type="file" multiple aria-label="Attach files" disabled={busy} onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} /></label> : null}
        <span className="sp" />{onCancel ? <Btn sm disabled={busy} onClick={onCancel}>Cancel</Btn> : null}<Btn sm pri disabled={busy || !draft.text.trim()} onClick={submit}>{busy ? "Sending…" : problem ? "Try again" : "Send"}</Btn>
      </div>
      <p className="cm-dest" aria-live="polite"><Icon name={selected.kind === "agent" ? "bot" : "users"} size={14} /><span>{selected.kind === "person" && window.__qlApp && QL.audienceOf(window.__qlApp) === "only" ? selected.label + " cannot see this task yet; asking them shares it with them." : reachLine(selected, draft.need)}</span></p>
    </div>;
  }

  Object.assign(QL, { AddModelField, usePopupPlace, ICON, iconFor, MenuItem, Icon, Mark, Logo, Btn, IconBtn, Switch, Seg, AgentChoices, Select, selectLead, InfoHint, Popover, Resizer, AgentChip, fmt, useNow, useWidth, Pips, Fold, CheckLine, Cmd, Tile, Origin, projectFacts, projectLetters: letters, COLOR_NAME, FeedbackComposer });
})();
