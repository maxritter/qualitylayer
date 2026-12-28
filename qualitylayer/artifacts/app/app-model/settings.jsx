// Settings in place of the sidebar: Back, a search and the sections with their icons, and the sections
// Agents, Models, Usage, Sessions, Notifications, Git and editor, Component trust, Webhooks, Appearance and Licence.
// Interaction, Memory and About keep their content (pages.jsx). All versions, plans and numbers are illustrative; nothing is checked or stopped.
(function () {
  const QL = (window.QL = window.QL || {});
  const { useState } = React;
  const { Icon, Btn, IconBtn, Switch, Select, Seg, Mark, Popover } = QL;
  // v16 Settings icons (lucide-react 1.x nodes): Interaction's section and Default factory, Webhooks' inbound note.
  QL.icons["mouse-pointer-click"] = [["path", { d: "M14 4.1 12 6" }], ["path", { d: "m5.1 8-2.9-.8" }], ["path", { d: "m6 12-1.9 2" }], ["path", { d: "M7.2 2.2 8 5.1" }], ["path", { d: "M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z" }]];
  QL.icons.factory = [["path", { d: "M12 16h.01" }], ["path", { d: "M16 16h.01" }], ["path", { d: "M3 19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5a.5.5 0 0 0-.769-.422l-4.462 2.844A.5.5 0 0 1 15 10.5v-2a.5.5 0 0 0-.769-.422L9.77 10.922A.5.5 0 0 1 9 10.5V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2z" }], ["path", { d: "M8 16h.01" }]];
  QL.icons["calendar-clock"] = [["path", { d: "M16 14v2.2l1.6 1" }], ["path", { d: "M16 2v3" }], ["path", { d: "M21 7.338V5a2 2 0 00-2-2H5a2 2 0 00-2 2v14a2 2 0 002 2h2.338" }], ["path", { d: "M3 9h5.859" }], ["path", { d: "M8 2v3" }], ["circle", { cx: "16", cy: "16", r: "6" }]];
  /** A row's leading icon, from the one meaning map: 15px, dim. */
  const RowIcon = ({ m }) => <Icon name={QL.ICON[m]} size={15} className="st-ic" />;
  /** The command key as the App draws it (command-keys.ts onMac / chordLabel): ⌘ on the Mac, Ctrl elsewhere. ?platform=windows previews the other. */
  const modKey = () => { const asked = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("platform"); return (asked ? asked === "mac" : /Mac/.test(navigator.platform)) ? "⌘" : "Ctrl"; };
  // Three runs of sections (Max, 5 November 2026; v16 sections.ts): how the work runs (plus machine trust), how the App
  // behaves for you, then your account. A thin rule separates the runs while the search is empty.
  // General (formerly Interaction) leads with the sliders mark (Max, 21 December 2026). Permissions (formerly Component
  // trust) keeps its place for the search's order but is never listed: the search and a Factory's actions open it.
  const SECTIONS = [
    ["general", "General", "sliders-horizontal"],
    ["agents", "Agents", "bot"],
    ["models", "Models", "box"],
    ["sessions", "Sessions", "cpu"],
    ["machines", "Machines", "server"],
    ["memory", "Memory", "brain"],
    ["source", "Git and editor", "git-branch"],
    ["permissions", "Permissions", "shield-check"],
    ["sharing", "Sharing", "share"],
    ["webhooks", "Webhooks", "webhook"],
    ["notifications", "Notifications", "bell"],
    ["appearance", "Appearance", "palette"],
    ["usage", "Usage", "gauge"],
    ["licence", "Licence", "key-round"],
    ["about", "About", "info"],
  ];
  // The version the nav foot and About show; it follows qualitylayer/package.json.
  QL.settingsModelVersion = "16.0.0";
  const UNLISTED = ["permissions"];
  const RUN_ENDS = ["source", "appearance"];
  const DEFAULT_SECTION = "general";
  /** Legacy route aliases (sections.ts SECTION_ALIASES): older links land on their v16 section. */
  const SECTION_ALIASES = { interaction: "general", workflow: "general", defaults: "general", reviews: "general", automations: "webhooks", git: "source", billing: "licence", trust: "permissions", "component-trust": "permissions", "second-opinion": "models" };
  /** Old section names a search still answers to (sections.ts SECTION_LEGACY_LABELS). */
  const SECTION_LEGACY_LABELS = { interaction: "general", workflow: "general", defaults: "general", "component trust": "permissions", trust: "permissions", automations: "webhooks", "second opinion": "models" };
  /** The section a route names, resolving legacy aliases; General when unknown (sections.ts sectionOf). */
  const sectionOf = (tab) => { const id = tab ? SECTION_ALIASES[tab] || tab : undefined; return SECTIONS.some(([x]) => x === id) ? id : DEFAULT_SECTION; };
  // What a search answers to, as the App's sections.ts has it: words besides a section's name, the rows it holds, and the
  // groups a search for the group itself finds. Rows are written as the page shows them.
  const META = {
    general: { words: "interaction workflow defaults default factory standard override overrides pin pinned repository repositories follow instructions answer questions approve approval handover after plan continue session fresh build cadence where terminal ide own agent app claude code codex t3 code orca chat offer independent review design review security scans secrets osv advisories vulnerable packages local copy herdr", rows: ["Default for new tasks", "Repository overrides", "Offer QualityLayer", "Your instructions", "Answer questions in", "Approve in", "Panel in Herdr", "Dependency advisories"], groups: ["New tasks", "Your agent", "Security data"] },
    agents: { words: "claude code codex pi opencode cursor grok antigravity github copilot sign in account version launch edit launch command extra arguments config folder default permission prompts permission mode bypass integration install repair another agent program terminal shell", rows: ["Program", "Arguments", "Shell"] },
    models: { words: "model models roles role ql/planner ql/builder ql/reviewer ql/fast planner builder reviewer fast opus sonnet fable haiku gpt grok gemini auto composer planning plan implement build lead full task small change subagents helpers chat review verify second opinion pairing custom migrated add a model catalog reported default recommended claude code codex pi opencode cursor antigravity github copilot", rows: ["Planner", "Builder", "Reviewer", "Fast"], groups: ["Agent", "Machine role defaults", "Model list"] },
    sessions: { words: "running idle memory stop quit background typing browsers paired", rows: ["Stop agents that sit idle", "Who can type in a session", "When you quit the App"] },
    machines: { words: "machine machines remote server vm workstation ssh host connect offline add remove another computer tunnel forward", rows: [], groups: ["Machines"] },
    memory: { words: "lessons pin share import pilot shell factories .qualitylayer/factories docs/memories yours local only git sharing", rows: ["Remember useful lessons", "Lessons in every session"], groups: ["Local memory", "What travels in Git"] },
    source: { words: "git github gh pull request checks editor vs code cursor zed finder terminal open watch wake needs you", rows: ["Open files and folders in", "Watch pull requests"], groups: ["Tools"] },
    permissions: { words: "component trust trust grant grants granted consent component components factories.local.json sha digest revoke tier 2 sandbox view command review automation inbound checkout epoch", rows: [], groups: ["Granted permissions"] },
    sharing: { words: "share shared sharing link links url address password delete remove end expire expiry shipstatic api key online public page", rows: ["ShipStatic key"], groups: ["Your links"] },
    webhooks: { words: "automation automations webhook webhooks outbound inbound schedule schedules trigger triggers cron api event events url command script hook integration zapier n8n jira linear ticket deliver delivery recent deliveries signing secret test add", rows: ["Set up by command", "Events and payload"], groups: ["Outbound webhooks", "From your agent or a script"] },
    notifications: { words: "notify sound system alert browser", rows: ["Tell me when a task needs me", "Play a sound with it"] },
    appearance: { words: "default view conversation terminal agent sessions theme themes palette gallery import export contrast colours colors mode dark mode light mode appearance system text size zoom bigger larger smaller readable scale font typeface geist atkinson hyperlegible animations motion reduce motion full reduced sidebar task rows detailed two lines one line font size weight spacing terminal colours cursor webgl scrollback", rows: ["Mode", "Animations", "Show agent sessions as", "Text size", "Task rows", "Font size", "Font", "Weight", "Letter spacing", "Line spacing", "Colours", "Blinking cursor", "Use WebGL", "Scrollback"], groups: ["Theme", "Text", "Agent sessions", "Agent terminal"] },
    usage: { words: "plan limits left resets tokens cost estimated week hours days month model agent price sessions cache fast speed billed api key gateway breakdown chart", rows: ["Resume when a limit resets"] },
    licence: { words: "license key billing plan trial buy subscription invoice payment seats renew year updates activate activation computers refund individual business", rows: ["Updates until", "Licence key", "On another computer"], groups: ["Your licence"] },
    about: { words: "version update channel stable beta release notes help report issue wish github docs documentation server port localhost 41888 forward tunnel ssh restart licence license open factories catalogue apache source privacy sent leaves max ritter", rows: ["Check for updates", "Update channel", "Open factories", "Built by Max Ritter", "Server port", "In use now", "Documentation", "Something wrong or a wish?", "Licence check", "Update checks", "Issues you open", "Usage events"], groups: ["Source and author", "What leaves this computer", "Server"] },
  };
  /** What a row is also called (sections.ts ROW_ALIASES): legacy names, browser notifications, updates. */
  const ROW_ALIASES = {
    "Default for new tasks": ["Default factory", "Default on this computer", "Workflow", "Approval cadence", "After Plan approval"],
    "Repository overrides": ["Add override", "Follow default", "Repository default"],
    "Model list": ["Claude Code models", "Antigravity models", "Codex models", "Pi models", "Oh My Pi models", "OpenCode models", "Cursor models", "Grok models", "GitHub Copilot models"],
    "ql/planner": ["Plan"], "ql/builder": ["Implement", "Build lead"], "ql/reviewer": ["Independent review", "Second opinion"], "ql/fast": ["Small change", "Helpers"],
    "Tell me when a task needs me": ["Browser notifications"], "Check for updates": ["Updates"],
    "Your licence": ["Business licence", "Individual licence", "Pilot Shell licence", "Trial", "No licence"], "Updates until": ["Updates ended", "Add a year of updates"],
  };
  /* The search, as sections.ts findSettings ranks it: a section named by the words, then a group, then a row named by them,
     then a partial match, then a match in what the section holds; every word typed has to be in the text, in any order. */
  const stem = (word) => (word.length > 3 ? word.replace(/s$/, "") : word);
  const wordsOf = (text) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);
  const nameScore = (typed, name) => {
    const own = wordsOf(name);
    if (own.length === typed.length && typed.every((w, at) => own[at] === w)) return 0;
    if (typed.every((w) => own.includes(w))) return 1 + (own.length - typed.length) / 100;
    if (typed.every((w) => own.some((have) => have.startsWith(w)))) return 2;
    const lower = name.toLowerCase();
    return typed.every((w) => lower.includes(w)) ? 3 : null;
  };
  const bestOf = (scores) => { const found = scores.filter((x) => x !== null); return found.length === 0 ? null : Math.min(...found); };
  function findSettings(query) {
    const typed = wordsOf(query);
    if (typed.length === 0) return SECTIONS.filter(([id]) => !UNLISTED.includes(id)).map(([id, label, icon]) => ({ id, label, icon, rows: [] }));
    const legacyTarget = SECTION_LEGACY_LABELS[query.trim().toLowerCase()];
    const hits = SECTIONS.flatMap(([id, label, icon], order) => {
      const m = META[id];
      const entries = (m.groups || []).map((name) => ({ name, group: true })).concat(m.rows.map((name) => ({ name, group: false })))
        .map((entry) => Object.assign({}, entry, { score: bestOf([entry.name].concat(ROW_ALIASES[entry.name] || []).map((name) => nameScore(typed, name))) }))
        .filter((entry) => entry.score !== null).sort((x, y) => x.score - y.score);
      const own = legacyTarget === id ? 0 : nameScore(typed, label);
      const text = [label, m.words].concat(m.rows, m.groups || []).join(" ").toLowerCase();
      const holds = typed.every((w) => text.includes(w));
      if (entries.length === 0 && own === null && !holds) return [];
      const exact = entries.filter((entry) => entry.score === 0);
      let rank = 4;
      if (own === 0) rank = 0; else if (exact.some((entry) => entry.group)) rank = 1; else if (exact.length > 0) rank = 2; else if (entries.length > 0 || own !== null) rank = 3;
      const lead = Math.min(own === null ? 9 : own, entries.length ? entries[0].score : 9);
      // A section named by the words is the answer itself; its rows would only repeat it.
      return [{ id, label, icon, rows: own === 0 ? [] : entries.map((entry) => entry.name), rank, lead, order }];
    });
    hits.sort((x, y) => x.rank - y.rank || x.lead - y.lead || x.order - y.order);
    return hits;
  }
  /* A row found by the search opens in two steps: the sidebar names the row and goes to its section; the page scrolls the row into view
     and marks it for a moment (reveal.ts). SettingsPage mounts Reveal for every section, so a section drawn elsewhere is found too. */
  let asked = null;
  const askReveal = (tab, row) => { asked = { tab, row }; };
  function Reveal({ tab }) {
    React.useEffect(() => {
      const row = asked && asked.tab === tab ? asked.row : null;
      asked = null;
      if (!row) return undefined;
      const names = [row].concat(ROW_ALIASES[row] || []);
      const starts = (el) => names.some((name) => ((el && el.textContent) || "").trim().startsWith(name));
      let found = null;
      const look = () => {
        if (found) return true;
        const root = document.querySelector(".sx-body");
        if (!root) return false;
        found = [...root.querySelectorAll(".st-r")].find((x) => starts(x.querySelector(".st-l b"))) || [...root.querySelectorAll(".st-g")].find((x) => starts(x.querySelector(":scope > h2"))) || null;
        if (!found) return false;
        found.scrollIntoView && found.scrollIntoView({ block: "center" });
        found.setAttribute("data-found", "");
        return true;
      };
      const frame = requestAnimationFrame(look);
      const timer = setTimeout(() => { if (found) found.removeAttribute("data-found"); }, 2400);
      return () => { cancelAnimationFrame(frame); clearTimeout(timer); if (found) found.removeAttribute("data-found"); };
    }, [tab]);
    return null;
  }

  /* ── Agents: one table of the eight agents; Edit launch… opens one sheet per agent ── */
  const AGENT_ROWS = [
    { id: "claude", version: "2.1.296", account: "Signed in · Claude Max", bin: "claude", path: "~/.local/bin/claude", home: "~/.claude" },
    { id: "codex", version: "0.162.1", account: "Signed in · ChatGPT Pro", bin: "codex", path: "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", home: "~/.codex" },
    { id: "antigravity", version: "1.4.4", account: "Signed in", bin: "agy", path: "~/.local/bin/agy" },
    { id: "pi", version: "1.2.0", account: "3 providers", bin: "pi", path: "~/.pi/agent/bin/pi", home: "~/.pi/agent" },
    { id: "opencode", version: "2.0.29", account: "2 providers", bin: "opencode", path: "~/.opencode/bin/opencode", home: "~/.config/opencode" },
    { id: "cursor", version: "2026.10.19", account: "Signed in · Cursor Pro", bin: "cursor-agent", path: "~/.local/bin/cursor-agent" },
    { id: "grok", version: "1.0.62", account: "Signed in · grok.com", bin: "grok", path: "~/.grok/bin/grok", home: "~/.grok", broken: "Out of date" },
    { id: "copilot", version: "1.0.105", account: "Signed in", bin: "copilot", path: "~/.local/bin/copilot", home: "~/.copilot" },
  ];
  // A real argument for each agent, shown as the Extra arguments placeholder.
  // Launches pass arguments without a shell, so a path is absolute (no ~).
  const ARG_EXAMPLE = { claude: "--add-dir /Users/me/code/shared", codex: "--add-dir /Users/me/code/shared", pi: "--thinking high", opencode: "--print-logs", cursor: "--model auto", grok: "--max-turns 40", antigravity: "--verbose", copilot: "--add-dir /Users/me/code/shared" };
  /** The modes a run may start in by default: all of the agent's real ones. Bypass or Full access may be the saved default (Max, 5 November 2026; the App since 79087735e). */
  const defaultModesOf = (id) => ((QL.AgentPerms || {})[id] || []).map(([value, label, hint]) => ({ value, label: value === "own" && !["claude", "codex"].includes(id) ? "Its own settings (" + label + ")" : label, hint, icon: QL.ICON["perm." + (value === "on-request" ? "own" : value)] }));

  /* The account cell's other states, shown with the prototype's Account switch (or ?account=): a check running for every
     agent, and Codex not signed in or not answering its status check. */
  const ACCOUNT_STATES = [["listed", "As listed"], ["signedout", "Not signed in"], ["unknown", "Couldn't tell"], ["checking", "Checking sign-in…"]];
  function AccountCell({ row, acct, app }) {
    const name = QL.AgentFacts.agentName(row.id);
    if (row.missing) return <span role="cell" className="ag-acc">—</span>;
    if (acct === "checking") return <span role="cell" className="ag-acc"><Mark state="work" sm />Checking sign-in…</span>;
    if (row.id === "codex" && acct === "signedout") return <span role="cell" className="ag-acc warn">Not signed in · <button type="button" className="lnk" onClick={() => app.toast("Opens Terminal with codex login ready to run")}>Sign in…</button></span>;
    if (row.id === "codex" && acct === "unknown") return <span role="cell" className="ag-acc" title={"Checked with codex login status at 14:02; it did not answer within 5 seconds. Check again to retry."}>Couldn't tell</span>;
    return <span role="cell" className="ag-acc" title={row.account}>{row.account}</span>;
  }

  function AgentRow({ row, app, onEdit, onModels, acct }) {
    const name = QL.AgentFacts.agentName(row.id);
    const [on, setOn] = useState(true);
    const [fixed, setFixed] = useState(false);
    const [menu, setMenu] = useState(false);
    const [up, setUp] = useState(false);
    // A menu near the window's bottom opens upward, so both actions stay in view.
    const toggle = (event) => { const r = event.currentTarget.getBoundingClientRect(); setUp(r.bottom > window.innerHeight - 140); setMenu(!menu); };
    const broken = row.broken && !fixed;
    const repair = () => { setFixed(true); setMenu(false); app.toast("Reinstalled QualityLayer's skill and hooks for " + name); };
    return (
      <div className="ag-tr" role="row">
        <span role="rowheader" className="ag-who"><QL.AgentMark agent={row.id} size={15} /><b>{name}</b></span>
        <span role="cell" className="ag-ver" title={row.missing ? undefined : row.version + " · found at " + row.path}>{row.missing ? "—" : row.version}</span>
        <AccountCell row={row} acct={acct} app={app} />
        <span role="cell" className={"ag-int" + (broken ? " warn" : row.missing ? " missing" : "")} title={row.missing ? name + " was not found on PATH, in your login shell or in the usual install folders" + (row.id === "codex" ? ", the ChatGPT app included" : "") + ". If it lives elsewhere, choose its file in Edit launch… › Command." : undefined}>{row.missing ? <><Icon name={QL.ICON["status.missing"]} size={14} />Not installed</> : broken ? <><Icon name={QL.ICON["status.warn"]} size={14} />{row.broken}<button type="button" className="lnk" onClick={repair}>Repair</button></> : <span className="ag-ok" title="Installed"><Icon name={QL.ICON["status.ok"]} size={14} /><span className="sr-only">Installed</span></span>}</span>
        <span role="cell" className="ag-use">{row.missing ? <Btn sm onClick={() => app.toast("Opens " + name + "'s install instructions; you run the command")}>Install…</Btn> : <Switch on={on} onChange={setOn} label={"Use " + name} />}</span>
        <span role="cell" className="ag-more">
          <IconBtn icon="box" sm label={"Models for " + name} title="Models" onClick={() => onModels(row)} />
          <IconBtn icon="ellipsis" sm label={"More for " + name} data-pop-anchor aria-haspopup="menu" aria-expanded={menu} onClick={toggle} />
          <Popover open={menu} onClose={() => setMenu(false)} label={name} style={up ? { top: "auto", bottom: "calc(100% + 6px)" } : undefined}>
            <div className="menu" role="menu">
              <button type="button" role="menuitem" className="mi" onClick={() => { setMenu(false); onEdit(row); }}><Icon name="square-pen" size={14} /><span>Edit launch…</span><span /></button>
              <button type="button" role="menuitem" className="mi" onClick={() => { setMenu(false); onModels(row); }}><Icon name="box" size={14} /><span>Models</span><span /></button>
              {row.missing ? null : <button type="button" role="menuitem" className="mi" onClick={repair}><Icon name="wrench" size={14} /><span>Repair skill and hooks</span><span /></button>}
            </div>
          </Popover>
        </span>
      </div>
    );
  }

  // In-memory illustration of the existing configuration paths, never the agent's native config.
  const LAUNCH_DEFAULTS = { planning: { defaults: {} }, implement: { defaults: {} } };
  const EFFORT_LEVELS = { claude: ["low", "medium", "high", "xhigh", "max"], codex: ["low", "medium", "high", "xhigh"], pi: ["low", "medium", "high", "xhigh"], opencode: ["low", "medium", "high", "xhigh"], "oh-my-pi": ["low", "medium", "high", "xhigh"], cursor: [], grok: ["low", "medium", "high", "xhigh"], antigravity: [], copilot: ["low", "medium", "high", "xhigh", "max"] };
  const EFFORT_NAMES = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max", "": "Agent’s settings" };
  const EFFORT_OWN = "agent-settings";
  const pickEffort = value => value === "" ? EFFORT_OWN : value;
  const fromEffort = value => value === EFFORT_OWN ? "" : value;

  /** The actual launch sheet's fields; effort drafts save only into the existing two default layers. */
  function LaunchSheet({ row, onClose, app, defaults, initialEffort, initialMode, preview = false }) {
    const name = QL.AgentFacts.agentName(row.id), native = row.id === "claude" ? "claude-code" : row.id;
    const modes = defaultModesOf(row.id), levels = EFFORT_LEVELS[row.id] || [];
    const saved = defaults || { planning: LAUNCH_DEFAULTS.planning.defaults[native]?.effort ?? "high", implement: LAUNCH_DEFAULTS.implement.defaults[native]?.effort ?? "medium" };
    const savedMode = initialMode ?? (modes.length ? modes[0].value : null);
    const [mode, setMode] = useState(savedMode);
    const [launch, setLaunch] = useState({ command: "", args: "", configDir: "" });
    const [effort, setEffort] = useState(initialEffort ?? saved.planning);
    const [picked, setPicked] = useState(initialEffort !== undefined);
    const mixed = saved.planning !== saved.implement;
    const changesEffort = levels.length > 0 && picked && (effort !== saved.planning || effort !== saved.implement);
    const changesLaunch = Object.values(launch).some(value => value.trim() !== "") || mode !== savedMode;
    const close = () => onClose();
    const save = () => {
      if (!changesEffort && !changesLaunch) return;
      if (changesEffort && levels.length) {
        if (effort !== saved.planning) LAUNCH_DEFAULTS.planning.defaults[native] = { effort };
        if (effort !== saved.implement) LAUNCH_DEFAULTS.implement.defaults[native] = { effort };
      }
      close(); app.toast("Saved how " + name + " starts");
    };
    return (
      <div className="scrim ag-scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <section className="dialog ag-sheet" role="dialog" aria-modal={!preview} aria-label={name + " launch settings"} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
          <header className="ag-sheet-h"><QL.AgentMark agent={row.id} size={16} /><h3>{name} launch settings</h3><span className="sp" /><IconBtn icon="x" label="Close" sm onClick={close} /></header>
          <label className="ag-f"><span>Command</span><input className="field mono" placeholder={row.missing ? "/path/to/" + row.bin : row.path} autoFocus={!preview} value={launch.command} onChange={event => setLaunch({ ...launch, command: event.target.value })} /></label>
          <label className="ag-f"><span>Extra arguments</span><input className="field mono" placeholder={ARG_EXAMPLE[row.id]} value={launch.args} onChange={event => setLaunch({ ...launch, args: event.target.value })} /></label>
          {row.home ? <label className="ag-f"><span>Config folder</span><input className="field mono" placeholder={row.home} value={launch.configDir} onChange={event => setLaunch({ ...launch, configDir: event.target.value })} /></label> : null}
          {modes.length > 1 ? <div className="ag-f"><span>Default permission mode</span><Select label={"Default permission mode for " + name} width="100%" value={mode} options={modes} onChange={setMode} /></div>
            : modes.length === 1 ? <div className="ag-f"><span>Default permission mode</span><b className="ag-fixed">{modes[0].hint}</b></div>
            : <div className="ag-f"><span>Default permission mode</span><b className="ag-fixed">{name} has no permission mode</b></div>}
          <div className="ag-f" data-field="default-effort"><span>Default effort</span>{levels.length ? <><Select label={"Default effort for " + name} width="100%" value={pickEffort(effort)} options={levels.map(id => ({ value: id, label: EFFORT_NAMES[id], icon: QL.iconFor("effort." + id), note: id === "high" ? "Default" : id === "xhigh" || id === "max" ? "costs much more" : undefined })).concat([{ value: EFFORT_OWN, label: EFFORT_NAMES[""], icon: QL.iconFor("effort.agent") }])} onChange={next => { setEffort(fromEffort(next)); setPicked(true); }} /><small className="ag-sheet-note">New sessions start at this effort. A task’s own pick wins; running sessions keep theirs.</small>{mixed ? <small className="ag-sheet-note" role="note">Saved defaults differ: Planning {EFFORT_NAMES[saved.planning]} · Implement {EFFORT_NAMES[saved.implement]}. Choose an effort to apply it to both; other edits keep them.</small> : null}</> : <b className="ag-fixed">{row.id === "antigravity" ? "Choose effort for each role in Settings → Models" : "Part of the model " + name + " runs"}</b>}</div>
          <details className="st-more ag-more-fold"><summary><Icon name="chevron-right" size={14} />How it starts</summary><p className="ag-sheet-note">An empty command or folder uses the one shown; arguments are added to every session the App starts. Choosing {row.id === "codex" ? "Full access" : "Bypass"} for a run still asks you to confirm.</p></details>
          {changesEffort ? <p className="ag-sheet-note" role="status">Saving changes new sessions only: {mixed ? "Planning " + EFFORT_NAMES[saved.planning] + " · Implement " + EFFORT_NAMES[saved.implement] : EFFORT_NAMES[saved.planning]} → {EFFORT_NAMES[effort]}.</p> : null}
          <div className="acts"><Btn onClick={close}>Cancel</Btn><Btn pri disabled={!changesEffort && !changesLaunch} onClick={save}>Save</Btn></div>
        </section>
      </div>
    );
  }
  QL.SettingsLaunchSheet = LaunchSheet;

  function RoleModel({agent, ...props}) {
    if (agent !== "antigravity") return <Select {...props}/>;
    const {models, efforts} = QL.antigravityPicks(props.options, props.value);
    const model = <Select {...props} options={models} width="100%"/>;
    if (!efforts.length) return model;
    return <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr) 128px",gap:6,width:360,maxWidth:"100%"}}>
      {model}<Select label={props.label + ": effort"} value={props.value} width="100%" options={efforts} onChange={props.onChange}/>
    </div>;
  }
  const ROLE_HELPERS={'oh-my-pi':'openai/gpt-6.2-sol',claude:'claude-sonnet-5-6',codex:'gpt-6.2-sol',pi:'openai/gpt-6.2-sol',opencode:'openai/gpt-6.2-sol',cursor:'auto',grok:'grok-4.7',antigravity:'gemini-4-neon-medium',copilot:'auto'};
  /* ── Models (v16, Models.tsx): one agent at a time, picked by its mark; its Machine role defaults (ql/planner, ql/builder,
     ql/reviewer, ql/fast) with a model and, where the agent has one, an effort; then its model list. Each pick saves at once
     like every other Settings row, and each launch can still choose another model. Standard decides when reviews and second opinions run. ── */
  // The shipped defaults (config-values.ts DEFAULT_CONFIG): models[agent].judge for the independent review, and
  // secondOpinion.models[agent], the model an agent reviews on when QualityLayer picks it for a second opinion.
  const JUDGE_DEFAULT = { "oh-my-pi": "openai/gpt-6.3-astra", claude: "claude-opus-5-6", codex: "gpt-6.3-astra", pi: "openai/gpt-6.3-astra", opencode: "openai/gpt-6.3-astra", cursor: "claude-opus-5-5-high", grok: "grok-4.7", antigravity: "claude-opus-5-5-high", copilot: "auto" };
  const SECOND_DEFAULT = { claude: "claude-opus-5-6", codex: "gpt-6.3-astra", pi: "openai/gpt-6.3-astra", opencode: "openai/gpt-6.3-astra", cursor: "auto", grok: "grok-4.7", antigravity: "gemini-4-neon-high", copilot: "auto" };
  /* ── Reviews (approved by Max, 11 November 2026): the second opinion is set per agent (secondOpinion.reviewers). For each agent, which OTHER agent on this computer
     reads its risky Plans and changes, and on which of that agent's models. The default is the first agent here, in
     pick order, from another model family; with only one family here, another agent of the same family. ?agents=claude
     previews one agent here (no second opinion possible); ?agents=claude,codex,pi previews three. ── */
  const FAMILY = { claude: "Claude", codex: "GPT", pi: "GPT", opencode: "GPT", cursor: "Claude", grok: "Grok", antigravity: "Gemini", copilot: "Copilot" };
  const PICK_ORDER = ["codex", "claude", "pi", "opencode", "copilot", "cursor", "antigravity", "grok"];
  const ALL_AGENTS = ["claude", "codex", "antigravity", "pi", "opencode", "cursor", "grok", "copilot"];
  const presentAgents = (c) => { const asked = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("agents"); return asked ? asked.split(",").filter((a) => ALL_AGENTS.includes(a)) : (c && c.installedAgents) || ALL_AGENTS; };
  const defaultReviewer = (agent, present) => { const others = PICK_ORDER.filter((a) => a !== agent && present.includes(a)); return others.find((a) => FAMILY[a] !== FAMILY[agent]) || others[0] || null; };
  const shortModel = (agent, value) => (QL.AgentFacts.modelsOf(agent).find((m) => m.value === value) || { label: value }).label;
  const secondOf = (c, agent, present = presentAgents(c)) => {
    const savedAgent = c["second-agent-" + agent], fallback = defaultReviewer(agent, present);
    const by = savedAgent && savedAgent !== agent && present.includes(savedAgent) ? savedAgent : fallback;
    if (!by) return null;
    const model = (savedAgent === by && c["second-model-" + agent]) || SECOND_DEFAULT[by];
    return { agent: by, model, label: shortModel(by, model), changed: by !== fallback || model !== SECOND_DEFAULT[by] };
  };
  const DESIGN_DEFAULT = JUDGE_DEFAULT;
  const designOf = (c, agent) => c["design-" + agent] || DESIGN_DEFAULT[agent];
  const reviewOf = (c, agent) => c["review-" + agent] || JUDGE_DEFAULT[agent];
  QL.ReviewSetup = { FAMILY, PICK_ORDER, presentAgents, defaultReviewer, secondOf, designOf, reviewOf, shortModel, JUDGE_DEFAULT, SECOND_DEFAULT };
  /** The four machine roles (model-roles.ts MACHINE_ROLES): id, the config slot it reads, label, icon, hint, has an effort. */
  const MACHINE_ROLES = [
    ["ql/planner", "planning", "Planner", "network", "Reads the request and drafts Plans.", true],
    ["ql/builder", "full", "Builder", "code-xml", "Leads full task builds and fixes.", true],
    ["ql/reviewer", "review", "Reviewer", "scale", "Runs independent and security reviews.", false],
    ["ql/fast", "small", "Fast", "zap", "Handles small changes and quick checks.", false],
  ];
  // The page's agents, in the order the App lists them (agents/ids.ts AGENT_DISPLAY_ORDER).
  const MODEL_ROWS = ["claude", "antigravity", "codex", "pi", "oh-my-pi", "opencode", "cursor", "grok", "copilot"].map((id) => AGENT_ROWS.find((r) => r.id === id) || { id, account: "Signed in" });
  const PAGE = 10;
  function ModelsPage({ app }) {
    const F = QL.AgentFacts, c = app.s.config;
    const [, again] = React.useReducer((n) => n + 1, 0);
    React.useEffect(() => { F.STORE.watchers.add(again); return () => F.STORE.watchers.delete(again); }, []);
    const routed = app.s.route.modelAgent === "claude-code" ? "claude" : app.s.route.modelAgent;
    const [selected, setSelected] = useState(MODEL_ROWS.some((r) => r.id === routed) ? routed : "claude");
    React.useEffect(() => { if (MODEL_ROWS.some((r) => r.id === routed)) setSelected(routed); }, [routed]);
    // The catalog opens on assigned models. Search includes the whole catalog.
    // Which agent takes each role (role-agent.ts): the chosen one, else the first agent on this computer. One quiet
    // action gives the role to the agent picked above; nothing is rebound when a model is edited.
    // ?agents=codex&removed=claude shows the saved Builder after its executable disappears.
    const removed = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("removed");
    const here = presentAgents(c).filter((agent) => agent !== removed);
    const ownerLine = (role) => {
      const chosen = (c.roleAgents || {})[role] || (role === "ql/builder" && ALL_AGENTS.includes(removed) ? removed : null);
      const owner = chosen || here[0], missing = chosen && !here.includes(chosen);
      return <span className="mdl-role-owner" data-testid="role-owner">
        {owner ? <QL.AgentMark agent={owner} size={13} /> : <Icon name="circle-dashed" size={13} />}
        <span>{owner ? "Runs on " + F.agentName(owner) + (missing ? " · not installed or turned off" : "") : "No agent on this computer"}</span>
        {owner !== selected && here.includes(selected) ? <button type="button" className="lnk" onClick={() => { app.set({ config: Object.assign({}, c, { roleAgents: Object.assign({}, c.roleAgents, { [role]: selected }) }) }); app.toast("Saved · simulated. " + F.agentName(selected) + " runs " + role + " in every factory."); }}>Use {F.agentName(selected)} for this role</button> : null}
      </span>;
    };
    const [page, setPage] = useState(0);
    const [find, setFind] = useState("");
    const [catalogOpen, setCatalogOpen] = useState(false);
    const [showAllModels, setShowAllModels] = useState(false);
    const [adding, setAdding] = useState(false);
    // ?save=failed previews a save that does not go through: the row keeps its model and says so, with Try again.
    const failing = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("save") === "failed";
    const [problem, setProblem] = useState(failing ? { role: "planning", value: "claude-fable-5-2" } : null);
    const name = F.agentName(selected), row = MODEL_ROWS.find((r) => r.id === selected);
    const ownFirst = !["claude", "codex", "pi", "oh-my-pi"].includes(selected);
    const supportsWorkers = selected === "claude" || selected === "codex";
    const hasRoleDefaults = ["claude", "codex", "pi", "oh-my-pi"].includes(selected);
    const leadDefault = selected === "antigravity" ? "gemini-4-neon-high" : hasRoleDefaults ? JUDGE_DEFAULT[selected] : "";
    const recommended = { planning: leadDefault, full: leadDefault, small: hasRoleDefaults || selected === "antigravity" ? ROLE_HELPERS[selected] : "", helpers: ROLE_HELPERS[selected], subagents: selected === "claude" ? "claude-sonnet-5-6" : selected === "codex" ? "gpt-6.2-sol" : "", review: JUDGE_DEFAULT[selected] };
    const saved = Object.assign({}, (c.modelRoles || {})[selected]);
    if (c["review-" + selected]) saved.review = c["review-" + selected];
    const values = Object.assign({}, recommended, saved);
    const differs = (k) => (k !== "subagents" || supportsWorkers) && values[k] !== recommended[k];
    const rolesChanged = MACHINE_ROLES.filter(([, key]) => differs(key));
    const catalogLead = ["codex", "pi", "opencode"].includes(selected) ? JUDGE_DEFAULT[selected] : null;
    const list = F.modelsOf(selected).filter((m) => !m.add).sort((a, b) =>
      Number(b.value === catalogLead) - Number(a.value === catalogLead));
    const own = { value: "", label: "Agent’s settings", icon: QL.ICON["model.own"] };
    // Claude Code's helpers and reviewers are its own subagents, which take only the aliases (Opus, Sonnet, Fable, Haiku):
    // their pickers list the catalog's models only; added and reported ids stay in the Plan and Implement pickers (--model).
    const roleList = selected === "claude" ? list.filter((m) => F.kindOf(selected, m.value) === "catalog") : list;
    const options = (role) => role === "helpers" ? roleList.concat([{ value: "session", label: "This session", hint: "The lead does the helpers' work itself." }]) : role === "review" ? roleList : ownFirst ? [own].concat(list) : list.concat([own]);
    const label = (value) => value === "" ? "Agent’s settings" : value === "session" ? "This session" : (list.find((m) => m.value === value) || { label: value }).label;
    // Each pick saves at once, like every Settings row. A failed save keeps the model in use and says so under the row.
    const pick = (role, value) => {
      if (failing) { setProblem({ role, value }); return; }
      setProblem(null);
      const roles = Object.assign({}, c.modelRoles, { [selected]: Object.assign({}, (c.modelRoles || {})[selected], { [role]: value }) });
      app.set({ config: Object.assign({}, c, role === "review" ? { ["review-" + selected]: value } : { modelRoles: roles }) });
      app.toast("Saved · simulated. New " + name + " tasks use " + label(value) + ".");
    };
    const resetRoles = () => { const roles = Object.assign({}, c.modelRoles); delete roles[selected]; app.set({ config: Object.assign({}, c, { modelRoles: roles, ["review-" + selected]: undefined }) }); app.toast("Role defaults for " + name + " are back to recommended. Simulated."); };
    const designModel = designOf(c, selected);
    const present = presentAgents(c);
    // The agents whose second opinion this agent gives, on which model: the model list says "Second opinion · <agent marks>".
    const checksFor = (value) => present.filter((a) => a !== selected && (secondOf(c, a, present) || {}).agent === selected && secondOf(c, a, present).model === value);
    // Where each model is in use for this agent, so the list answers "what uses this?" without a second way to set it.
    const used = (value) => [["planning", "Plan"], ["full", "Full task"], ["small", "Small change"], ["subagents", "Subagents"], ["helpers", "Helpers"], ["review", "Independent review"], ["design", "Design review"], ["second", "Second opinion"]].filter(([k]) => (k !== "subagents" || supportsWorkers) && (k === "second" ? checksFor(value).length > 0 : k === "design" ? designModel === value : values[k] === value)).map(([, w]) => w);
    const q = find.trim().toLowerCase();
    const assigned = list.filter((model) => used(model.value).length);
    const matches = q ? list.filter((m) => (m.label + " " + m.value).toLowerCase().includes(q)) : showAllModels ? list : assigned;
    const pages = Math.max(1, Math.ceil(matches.length / PAGE)), at = Math.min(page, pages - 1);
    const shown = matches.slice(at * PAGE, at * PAGE + PAGE);
    const KIND = { catalog: [QL.ICON["model.builtin"], "Built in"], reported: [QL.ICON["model.reported"], "Reported by " + name], added: [QL.ICON["model.added"], "Added by you"] };
    const failed = (id) => problem && problem.role === id ? <p className="mdl-problem" role="alert"><Icon name="circle-alert" size={13} />Couldn’t save {label(problem.value)}. {label(values[id])} is still in use. <button type="button" className="lnk" onClick={() => setProblem(null)}>Try again</button></p> : null;
    const Row = ({ id, title, meaning, hint, children }) => <div className="st-r" id={"models-" + id}><div className="st-l"><b><RowIcon m={meaning} />{title}</b><span>{hint}</span>{failed(id)}</div>{children}</div>;
    return (
      <div className="st mdl">
        <section className="st-g mdl-who" id="models-agent" data-screen-label="Models · agent">
          <h2>Agent<span className="st-rec">{row.account}</span></h2>
          <div className="mdl-pick"><Seg label="Agent whose role defaults you set" value={selected} options={MODEL_ROWS.map((r) => ({ value: r.id, label: F.agentName(r.id), mark: <><QL.AgentMark agent={r.id} size={14} />{F.agentName(r.id)}</> }))} onChange={(id) => { setSelected(id); setPage(0); setFind(""); setAdding(false); setCatalogOpen(false); setShowAllModels(false); }} /></div>
        </section>

        {/* v16 (Models.tsx): Machine role defaults. Factory stages ask for a role; each role maps to a model (and an effort where
            the agent has one) on this computer. Review pairings moved into each factory. */}
        <section className="st-g" id="models-roles" data-screen-label="Models · machine role defaults">
          <h2>Machine role defaults<span className="st-rec">{rolesChanged.length ? <>{rolesChanged.length} changed <button type="button" className="lnk" onClick={resetRoles}>Reset to recommended</button></> : "All recommended"}</span></h2>
          {MACHINE_ROLES.map(([role, key, title, icon, hint, effort]) => (
            <div className="st-r" id={"models-" + role.replace("/", "-")} key={role} data-testid={"model-role-" + role.replace("/", "-")}>
              <div className="st-l"><b><Icon name={icon} size={15} className="st-ic" />{title}</b><span>{hint} <code className="mdl-role-id">{role}</code></span>{ownerLine(role)}{failed(key)}</div>
              <div className="mdl-role-picks">
                <RoleModel agent={selected} label={role + " model in " + name} value={values[key]} rec={recommended[key]} options={options(key === "review" ? "review" : key)} onChange={(v) => pick(key, v)} />
                {effort && (EFFORT_LEVELS[selected] || []).length ? <Select label={role + " effort in " + name} value={pickEffort((c.roleEffort || {})[selected + role] ?? (role === "ql/planner" ? "high" : "medium"))} options={EFFORT_LEVELS[selected].map((id) => ({ value: id, label: EFFORT_NAMES[id] })).concat([{ value: EFFORT_OWN, label: EFFORT_NAMES[""] }])} onChange={(v) => { app.set({ config: Object.assign({}, c, { roleEffort: Object.assign({}, c.roleEffort, { [selected + role]: fromEffort(v) }) }) }); app.toast("Saved · simulated. New " + name + " " + role + " sessions start at " + EFFORT_NAMES[fromEffort(v)] + "."); }} /> : null}
              </div>
            </div>
          ))}
          <details className="st-more"><summary><Icon name="chevron-right" size={14} />How factories use roles</summary><p className="st-foot">Stages ask for <code>ql/planner</code>, <code>ql/builder</code>, <code>ql/reviewer</code>, or <code>ql/fast</code>. Everyone maps roles to their own installed agents without changing Git.</p></details>
        </section>

        {/* SecondOpinionRow.tsx: who reads this agent's work, as agent, model and effort; Automatic names today's pick. */}
        <section className="st-g" id="models-second-opinion" data-screen-label="Models · second opinion">
          <h2>Second opinion</h2>
          {(() => {
            const now = secondOf(c, selected, present), named = c["second-agent-" + selected];
            const save = (patch) => { app.set({ config: Object.assign({}, c, patch) }); app.toast("Saved · simulated."); };
            const auto = defaultReviewer(selected, present), by = named && present.includes(named) ? named : null;
            return <div className="st-r" data-testid="second-opinion-row"><div className="st-l"><b><Icon name="user-check" size={15} className="st-ic" />Who reviews {name}’s work</b><span>{by ? "Used when Standard asks for a second opinion." : now ? "Now " + F.agentName(now.agent) + " · " + now.label : "Needs a second agent on this computer."}</span></div>
              <div className="mdl-second-picks">
                <Select label="Second opinion: agent" width={164} value={by || "auto"} options={[{ value: "auto", label: "Automatic", hint: auto ? F.agentName(auto) : undefined }].concat(present.filter((id) => id !== selected).map((id) => ({ value: id, label: F.agentName(id) })))} onChange={(id) => save({ ["second-agent-" + selected]: id === "auto" ? null : id, ["second-model-" + selected]: null, ["second-effort-" + selected]: null })} />
                {by ? <Select label="Second opinion: model" width={164} value={now.model} options={F.modelsOf(by)} onChange={(model) => save({ ["second-model-" + selected]: model })} /> : null}
                {by && (EFFORT_LEVELS[by] || []).length ? <Select label="Second opinion: effort" width={104} value={c["second-effort-" + selected] || "high"} options={EFFORT_LEVELS[by].map((id) => ({ value: id, label: EFFORT_NAMES[id] }))} onChange={(effort) => save({ ["second-effort-" + selected]: effort })} /> : null}
              </div></div>;
          })()}
        </section>

        <section className="st-g" id="models-artifact" data-screen-label="Models · new standalone artifacts">
          <h2>New standalone artifacts</h2>
          <div className="st-r"><div className="st-l"><b><Icon name="shapes" size={15} className="st-ic" />Agent</b><span>Uses this agent’s planning model and effort.</span></div>
            <Select label="Agent for new standalone artifacts" width={240} value={c.artifactAgent || "planner"} options={[{ value: "planner", label: "Follow Planner" }].concat(here.map((id) => ({ value: id, label: F.agentName(id) })))} onChange={(artifactAgent) => { app.set({ config: Object.assign({}, c, { artifactAgent }) }); app.toast("Saved · simulated."); }} /></div>
        </section>

        <div className="st-moved" data-testid="models-pairings-note"><Icon name="user-check" size={15} /><span className="st-moved-text">Standard decides when reviews and second opinions run.</span><span className="st-moved-acts"><a className="btn" href="#/factories/ql/standard" onClick={(e) => { e.preventDefault(); app.toast("Opens Factories › ql/standard"); }}>Open ql/standard</a></span></div>

        <section className="st-g" id="models-list" data-screen-label="Models · model list">
          <h2><button className="catalog-disclosure" type="button" aria-expanded={catalogOpen} aria-controls="catalog-body" onClick={() => setCatalogOpen(!catalogOpen)}><Icon name={catalogOpen ? "chevron-down" : "chevron-right"} size={16}/>{name} models <span className="st-rec">{list.length} {list.length === 1 ? "model" : "models"}</span></button></h2>
          <div id="catalog-body" hidden={!catalogOpen}>
          <label className="sx-find mdl-find"><Icon name="search" size={13} /><input type="search" value={find} onChange={(e) => { setFind(e.target.value); setPage(0); }} placeholder={"Search " + name + " models"} aria-label={"Search " + name + " models"} autoComplete="off" /></label>
          {q && shown.length === 0 ? <p className="st-foot">No model matches “{find.trim()}”.</p> : null}
          <ul className="mdl-list" aria-label={name + " models"}>
            {shown.map((m) => {
              const kind = F.kindOf(selected, m.value), mark = KIND[kind] || KIND.catalog, uses = used(m.value);
              return (
                <li className="mdl-m" key={m.value || "own"}>
                  <span className="am-kind" role="img" aria-label={mark[1]} title={mark[1]}><Icon name={mark[0]} size={14} /></span>
                  <span className="am-name" title={m.value || undefined}>{m.label}</span>
                  <span className="mdl-uses">{uses.length ? uses.join(" · ") : null}</span>
                  {kind === "added" ? <IconBtn icon="trash-2" sm label={"Remove " + m.label} onClick={() => F.removeModel(selected, m.value)} /> : <span className="am-gap" />}
                </li>
              );
            })}
          </ul>
          {!q && list.length > assigned.length ? <button type="button" className="lnk catalog-more" onClick={() => {setShowAllModels(!showAllModels); setPage(0)}}>{showAllModels ? "Show assigned models" : "Show all " + list.length + " models"}</button> : null}
          {pages > 1 ? <div className="mdl-pager"><span>{at * PAGE + 1}–{Math.min(matches.length, at * PAGE + PAGE)} of {matches.length}</span><IconBtn icon="chevron-left" sm label="Previous page" disabled={at === 0} onClick={() => setPage(at - 1)} /><IconBtn icon="chevron-right" sm label="Next page" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} /></div> : null}
          {F.takesAdded(selected) ? <div className="mdl-add">{adding ? <QL.AddModelField agent={selected} onCancel={() => setAdding(false)} onUse={(id) => { F.addModel(selected, id); setAdding(false); setShowAllModels(true); setFind(""); setPage(Math.floor(list.length / PAGE)); }} /> : <Btn sm icon="plus" onClick={() => setAdding(true)}>{F.ADD_MODEL}</Btn>}</div> : null}
          <details className="st-more"><summary><Icon name="chevron-right" size={14} />Where models come from</summary><p className="st-foot mdl-legend"><span><Icon name={KIND.catalog[0]} size={13} />Built in</span><span><Icon name={KIND.reported[0]} size={13} />Reported by {name}</span><span><Icon name={KIND.added[0]} size={13} />Added by you</span></p></details>
        </div>
        </section>
      </div>
    );
  }

  /** The group's verdict, as the App says it: the agents QualityLayer is connected to, then each exception by its own words ("6 connected · 1 out of date"). */
  const verdictOf = (rows) => {
    const ready = rows.filter((r) => !r.missing && !r.broken).length;
    const out = rows.filter((r) => !r.missing && r.broken).length, gone = rows.filter((r) => r.missing).length;
    return [ready + " connected", out ? out + " out of date" : null, gone ? gone + " not installed" : null].filter(Boolean).join(" · ");
  };
  function AccountSwitch({ acct, setAcct }) {
    const [target, setTarget] = useState(null);
    React.useEffect(() => { setTarget(document.querySelector(".pstrip-bar")); }, []);
    return target ? ReactDOM.createPortal(<label className="pstrip-k">Account <select aria-label="Account state" value={acct} onChange={(e) => setAcct(e.target.value)}>{ACCOUNT_STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>, target) : null;
  }
  const OTHER_PROGRAM_PROBLEM = "Enter a command or path without control characters (up to 4,096 characters).";
  const OTHER_ARGS_PROBLEM = "Use up to 128 arguments without NUL characters.";
  const PREVIEW_AGENT = { program: "/opt/homebrew/bin/example-agent", args: '--model "example model"' };
  const EMPTY_AGENT = { program: "", args: "" };
  const anotherAgentDirty = (draft, saved) => draft.program.trim() !== saved.program || draft.args.trim() !== saved.args;
  function anotherAgentProblem(values) {
    if (values.program.length > 4096 || /[\x00-\x1f\x7f]/.test(values.program)) return "program";
    if (values.args.includes("\0") || values.args.split(/\s+/).length > 128) return "args";
    return "";
  }
  function AnotherAgentRow({name, meaning, label, hint, placeholder, draft, update, field, problem}) {
    const id = "another-agent-" + name + "-error";
    const invalid = field === name;
    return <div className="st-r">
      <div className="st-l"><b><RowIcon m={meaning} />{label}</b><span>{hint}</span></div>
      <div className="st-agent-field">
        <input className="field mono" placeholder={placeholder} aria-label={"Another agent " + label.toLowerCase()} aria-invalid={invalid || undefined} aria-describedby={invalid ? id : undefined} value={draft[name]} onChange={event => update(name, event.target.value)} />
        {invalid && <span id={id} className="st-agent-error" role="alert">{problem}</span>}
      </div>
    </div>;
  }
  function AnotherAgentSettings() {
    const sample = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("agentSave");
    const [saved, setSaved] = useState(EMPTY_AGENT);
    const [draft, setDraft] = useState(["draft", "refused"].includes(sample) ? PREVIEW_AGENT : EMPTY_AGENT);
    const [feedback, setFeedback] = useState("");
    const [field, setField] = useState("");
    const [pending, setPending] = useState(false);
    const active = React.useRef(false);
    const failOnce = React.useRef(sample === "refused");
    const dirty = anotherAgentDirty(draft, saved);
    const update = (name, value) => {
      setDraft(previous => ({...previous,[name]:value}));
      if (field === name || field === "server") setField("");
      setFeedback("");
    };
    const commit = () => {
      if (!dirty || active.current) return;
      const submitted = {program:draft.program.trim(), args:draft.args.trim()};
      const problem = anotherAgentProblem(submitted);
      if (problem) { setField(problem); return; }
      active.current = true;
      setPending(true);
      setFeedback("");
      setTimeout(() => {
        active.current = false;
        setPending(false);
        if (failOnce.current) {
          failOnce.current = false;
          setField("server");
          return;
        }
        setField("");
        setSaved(submitted);
        setFeedback("Saved");
      }, 180);
    };
    return <section className="st-g st-another-agent" id="another-agent-save" data-screen-label="Another agent">
      <h2>Another agent</h2>
      <form onSubmit={event => { event.preventDefault(); commit(); }} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) commit();
      }}>
        <AnotherAgentRow name="program" meaning="agent.program" label="Program" hint="Enter the command name or path for the agent’s terminal." placeholder="/opt/homebrew/bin/aider" draft={draft} update={update} field={field} problem={OTHER_PROGRAM_PROBLEM} />
        <AnotherAgentRow name="args" meaning="agent.arguments" label="Arguments" hint="Optional flags and values passed to the program each time it starts." placeholder="--model sonnet" draft={draft} update={update} field={field} problem={OTHER_ARGS_PROBLEM} />
        <footer className="st-agent-save"><span role="status">{pending ? "Saving…" : feedback}</span>{field === "server" && <span className="st-agent-error" role="alert">Could not save. Try again.</span>}<button className="btn sm pri" type="submit" disabled={!dirty || pending}>Save</button></footer>
      </form>
    </section>;
  }

  function AgentsPage({ app }) {
    // ?launch=claude opens that agent's Launch sheet. A row's model button opens Settings › Models on that agent.
    const [editing, setEditing] = useState(() => { const id = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("launch"); return AGENT_ROWS.find((r) => r.id === id) || null; });
    const asked = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("account");
    const [acct, setAcct] = useState(ACCOUNT_STATES.some(([v]) => v === asked) ? asked : "listed");
    const checkAgain = () => { const before = acct; setAcct("checking"); setTimeout(() => setAcct(before === "checking" ? "listed" : before), 1200); };
    const toModels = (row) => app.go({ view: "settings", tab: "models", modelAgent: row.id });
    return (
      <div className="st">
        <section className="st-g ag-group" aria-label="Agents on this computer">
          <h2>On this computer<span className="st-rec">{acct === "checking" ? "checking…" : <><span title="Checked today at 14:02">{verdictOf(AGENT_ROWS)}</span> · <button type="button" className="lnk" onClick={checkAgain}>Check again</button></>}</span></h2>
          <AccountSwitch acct={acct} setAcct={setAcct} />
          <div className="ag-table" role="table" aria-label="Agents on this computer">
            <div className="ag-tr ag-th" role="row"><span role="columnheader">Agent</span><span role="columnheader">Version</span><span role="columnheader">Account</span><span role="columnheader">Integration</span><span role="columnheader">Use</span><span role="columnheader" aria-label="Actions" /></div>
            {AGENT_ROWS.map((row) => <AgentRow key={row.id} row={row} app={app} onEdit={setEditing} onModels={toModels} acct={acct} />)}
          </div>
        </section>
        <section className="st-g" data-screen-label="Permission prompts">
          <h2>Permission prompts</h2>
          <div className="st-prompts"><QL.PromptsChoice value={app.s.onbPrompts || "bypass"} onChange={(onbPrompts) => app.set({ onbPrompts })} /><p>For every agent. A default permission mode saved in Edit launch… wins for that agent.</p></div>
        </section>
        <AnotherAgentSettings />
        <section className="st-g" data-screen-label="Terminal">
          <h2>Terminal</h2>
          <div className="st-r"><div className="st-l"><b><RowIcon m="run.terminal" />Shell</b><span>What a plain Terminal opens in a task or artifact.</span></div><input className="field mono" placeholder="/bin/zsh" aria-label="Terminal shell" /></div>
        </section>
        {editing ? <LaunchSheet row={editing} app={app} onClose={() => setEditing(null)} /> : null}
      </div>
    );
  }

  /* ── Usage: plan limits now, then what the agents used, from usage.jsx (UsagePage) ── */

  /* ── Sessions: the agents running on this computer, their memory, and when idle ones stop ── */
  const SESSIONS = [
    // The same four tasks as Home's Running group and the limits popover's "4 sessions running".
    // A watched pull request does not keep its session open: it stops when idle like any other, and a failing check resumes and wakes it.
    // As the App words a row (sessions-view.ts): the task's step, with the slice while a build works ("Implement 6/11"); the state words (Waits for you, Idle · kept open) are the tooltip.
    { id: "billing", agent: "codex", task: "Usage-based billing", project: "platform", step: "Implement", state: "work", words: "Working · slice 6 of 11", turn: "now", mb: 310 },
    { id: "api-keys", agent: "claude", task: "Rotate API keys without downtime", project: "web", step: "Verify", state: "quiet", words: "Idle", turn: "5 h ago", mb: 486, idle: true },
    { id: "webhooks", agent: "codex", task: "Deliver webhooks reliably", project: "web", step: "Verify", state: "quiet", words: "Idle", turn: "12 min ago", mb: 274, idle: true },
    { id: "queue", agent: "claude", task: "Move jobs to the new queue", project: "infra", step: "Implement", state: "work", words: "Working · slice 4 of 9", turn: "20 s ago", mb: 402 },
  ];
  function SessionsPage({ app }) {
    const [stopped, setStopped] = useState({});
    const [result, setResult] = useState(null);
    const [idle, setIdle] = useState("8h");
    const [ask, setAsk] = useState(false);
    const live = SESSIONS.filter((x) => !stopped[x.task]);
    const total = live.reduce((n, x) => n + x.mb, 0);
    const idleRows = live.filter((x) => x.idle);
    // The task opens with the agent's window in the right sidebar.
    const open = (x) => { app.openTask(x.id); app.set({ railOpen: true, railTab: "agent" }); };
    // Stop idle keeps the stopped rows in the list, dimmed, to be opened; a line under the list says what it did (Sessions.tsx stopWords).
    const stopIdle = () => {
      const next = Object.assign({}, stopped);
      idleRows.forEach((x) => { next[x.task] = true; });
      setStopped(next);
      setResult("Stopped " + idleRows.length + " idle " + (idleRows.length === 1 ? "agent. Its conversation is kept." : "agents. Their conversations are kept."));
    };
    return (
      <div className="st">
        <section className="st-g se-list" aria-label="Running agents">
          <h2>Running now<span className="st-rec"><span>{live.length} running · {(total / 1024).toFixed(1)} GB</span>
            <span className="se-stop-wrap"><Btn sm icon="circle-stop" disabled={!idleRows.length} title={idleRows.length ? undefined : "No idle agent can be stopped now"} onClick={() => idleRows.length > 1 ? setAsk(true) : stopIdle()}>{idleRows.length ? "Stop " + idleRows.length + " idle" : "Stop idle"}</Btn>
              {ask ? <div className="se-ask" role="dialog" aria-label={"Stop " + idleRows.length + " idle agents?"}><b>Stop {idleRows.length} idle agents?</b><p>Their conversations are kept. Continue resumes them.</p><div className="se-ask-acts"><Btn sm onClick={() => setAsk(false)}>Cancel</Btn><Btn sm pri onClick={() => { setAsk(false); stopIdle(); }}>Stop {idleRows.length}</Btn></div></div> : null}</span></span></h2>
          {SESSIONS.map((x) => {
            const gone = !!stopped[x.task];
            return (
              <div className={"se-row" + (gone ? " gone" : "")} key={x.task}>
                <QL.AgentMark agent={x.agent} size={15} />
                <span className="se-what"><b title={x.task}><button type="button" className="se-open" onClick={() => open(x)}>{x.task}</button></b><span><QL.Tile f={app.v.projectTile(x.project)} xs /> {app.v.projectTile(x.project).label} · last turn {x.turn}</span></span>
                <span className={"se-state " + (gone ? "quiet" : x.state)}><Mark state={gone ? "open" : x.state} sm /><span>{gone ? "Stopped" : /^Working · slice (\d+) of (\d+)$/.test(x.words) ? x.words.replace(/^Working · slice (\d+) of (\d+)$/, x.step + " $1/$2") : x.step}</span></span>
                {gone ? <button type="button" className="lnk se-mb" onClick={() => open(x)}>Open</button> : <span className="se-mb">{x.mb} MB</span>}
              </div>
            );
          })}
          {result ? <p className="se-note" role="status">{result}</p> : null}
        </section>
        <section className="st-g">
          <h2>Session rules</h2>
          <div className="st-r"><div className="st-l"><b><RowIcon m="rule.idle" />Stop agents that sit idle</b><span>A stopped agent keeps its conversation; Continue resumes it. Never while a question, approval, turn or helper is open.</span></div><Select label="Stop agents that sit idle" value={idle} options={[{ value: "never", label: "Never" }, { value: "2h", label: "After 2 hours" }, { value: "8h", label: "After 8 hours", note: "Default" }, { value: "24h", label: "After a day" }]} onChange={setIdle} /></div>
          <div className="st-r"><div className="st-l"><b><RowIcon m="rule.typing" />Who can type in a session</b><span>Every paired browser can stop a run. Typing and starting stay with the App unless you allow more.</span></div><Select label="Who can type in a session" value={app.s.config.typeFrom || "keyPaired"} options={[{ value: "keyPaired", label: "The App and its browsers", note: "Default", icon: QL.ICON["type.app"] }, { value: "anyPaired", label: "Also other paired browsers", icon: QL.ICON["type.browsers"] }]} onChange={(v) => app.set({ config: Object.assign({}, app.s.config, { typeFrom: v }) })} /></div>
          <div className="st-r"><div className="st-l"><b><RowIcon m="rule.quit" />When you quit the App</b><span>What happens to agents that are running.</span></div><Select label="When you quit the App" value={app.s.config.onQuit} options={[{ value: "keep", label: "Agents keep running", note: "Default", icon: QL.ICON["quit.keep"] }, { value: "stop", label: "Stop agents", icon: QL.ICON["quit.stop"] }]} onChange={(v) => app.set({ config: Object.assign({}, app.s.config, { onQuit: v }) })} /></div>
        </section>
      </div>
    );
  }

  /* ── About › Server: the port the App and browsers use on this computer, the port in use now, and Restart ──
     The page reads both when it opens (never on a timer). The preferred port is the person's setting; when it is taken at
     start the server uses the next free one and says so here, and the setting stays what the person set. Applying a new
     port saves it and restarts the server: the App follows on its own, a browser tab gets a link to the new port (it may be
     a forwarded one, so the tab does not jump by itself). ?state= picks a state; the prototype's Server state switch does too. */
  QL.icons.plug = [["path", { d: "M12 22v-5" }], ["path", { d: "M15 8V2" }], ["path", { d: "M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z" }], ["path", { d: "M9 8V2" }]];
  QL.ICON["server.port"] = "plug";
  QL.ICON["server.address"] = "server";
  const DEFAULT_PORT = 41888;
  const PORT_WORDS = "Use a whole number from 1024 to 65535.";
  const SERVER_STATES = [["default", "Default"], ["fell", "Port taken, fell back"], ["custom", "Custom port"], ["env", "Set by QUALITYLAYER_PORT"], ["invalid", "Invalid entry"], ["restarting", "Restarting"], ["done", "Restarted (browser)"]];
  /** What the page was given in each state: the setting, the port in use, the environment's port, a typed draft, a restart's phase. */
  const SERVER_FACTS = {
    default: { setting: DEFAULT_PORT, running: DEFAULT_PORT },
    fell: { setting: DEFAULT_PORT, running: 41889 },
    custom: { setting: 43001, running: 43001 },
    env: { setting: DEFAULT_PORT, running: 43001, env: 43001 },
    invalid: { setting: DEFAULT_PORT, running: DEFAULT_PORT, draft: "80" },
    restarting: { setting: DEFAULT_PORT, running: DEFAULT_PORT, draft: "43001", phase: "restarting", to: 43001 },
    done: { setting: 43001, running: 43001, phase: "done", to: 43001, from: DEFAULT_PORT },
  };
  function ServerBody({ seed, app }) {
    const [facts, setFacts] = useState(seed);
    const { setting, running, env, phase, to, from } = facts;
    const [draft, setDraft] = useState(seed.draft !== undefined ? seed.draft : String(seed.setting));
    const typed = draft.trim();
    const parsed = /^\d+$/.test(typed) ? Number(typed) : NaN;
    const valid = parsed >= 1024 && parsed <= 65535;
    const problem = typed !== "" && !valid;
    const busy = phase === "restarting";
    const changed = valid && parsed !== setting;
    const fell = running !== setting && !env;
    const address = "http://127.0.0.1:" + running;
    const restart = (port) => {
      setFacts((cur) => Object.assign({}, cur, { phase: "restarting", to: port, from: cur.running }));
      setTimeout(() => setFacts((cur) => Object.assign({}, cur, { setting: port, running: port, phase: "done", to: port })), 1600);
    };
    const copy = () => app.toast("Copied " + address);
    let hint;
    if (busy) hint = <>Restarting on {to}… The App follows on its own; a browser tab gets a link to the new port. Running agents keep going.</>;
    else if (phase === "done") hint = <>Now on {to}. This tab still points to {from}: open the new one, and forward {to} too if you reach this machine through SSH.</>;
    else if (env) hint = <>QUALITYLAYER_PORT={env} sets the port for this server, so it wins over this setting. Unset it and restart to use the setting.</>;
    else hint = null;
    return (
        <section className="st-g" data-testid="server-port" data-screen-label="Server">
          <h2>Server{busy ? <span className="st-rec"><Mark state="work" sm />Restarting</span> : null}</h2>
          <div className={"st-r sp-row" + (problem ? " bad" : "")} title="Where the App and browsers on this computer reach QualityLayer. A port that is taken falls back to the next free one.">
            <div className="st-l">
              <b><RowIcon m="server.port" />Server port</b>
              {hint ? <span>{hint}</span> : null}
              {problem ? <span className="sp-bad" role="alert"><Icon name={QL.ICON["status.warn"]} size={13} />{PORT_WORDS}</span> : null}
            </div>
            <span className="sp-ctl">
              <input className="field mono sp-in" inputMode="numeric" aria-label="Server port" aria-invalid={problem} value={draft} disabled={busy || !!env || phase === "done"} spellCheck={false} autoComplete="off" onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && changed) restart(parsed); }} />
              {phase === "done" ? <a className="btn pri sm" href={"http://127.0.0.1:" + to + "/#/settings/about"} onClick={(event) => { event.preventDefault(); app.toast("Opens http://127.0.0.1:" + to + " in this tab"); }}>Open on {to}</a>
                : busy || changed ? <Btn pri disabled={busy} icon={busy ? undefined : "rotate-cw"} onClick={() => restart(parsed)}>{busy ? "Restarting…" : "Restart on " + parsed}</Btn> : null}
              {!busy && !env && phase !== "done" && setting !== DEFAULT_PORT && !changed ? <button type="button" className="lnk" onClick={() => setDraft(String(DEFAULT_PORT))}>Use {DEFAULT_PORT}</button> : null}
            </span>
          </div>
          <div className="st-r sp-row" title="This server listens on this computer only. Other machines reach it through a forwarded port.">
            <div className="st-l">
              <b><RowIcon m="server.address" />In use now</b>
              {fell || env ? <span>
                {fell ? <><Icon name={QL.ICON["status.warn"]} size={13} className="sp-warn" />{setting} was taken, so it uses {running}. Your setting stays {setting}.{!busy ? <> <button type="button" className="lnk" onClick={() => restart(setting)}>Try {setting} again</button></> : null}</>
                  : "Set by the environment for this server only."}
              </span> : null}
            </div>
            <span className="sp-ctl"><code className="sp-url" title={address}>{address}</code><Btn icon="copy" aria-label="Copy the address" onClick={copy}>Copy</Btn></span>
          </div>
          <details className="st-more"><summary><Icon name="chevron-right" size={14} />Ports and remote machines</summary><p className="st-foot">Use a whole number from 1024 to 65535. Other machines are added under <button type="button" className="lnk" onClick={() => app.go({ view: "settings", tab: "machines" })}>Machines</button>. Without the App, give each machine its own port and forward it.<a className="lnk" href="https://qualitylayer.dev/docs/install#port" target="_blank" rel="noopener noreferrer" onClick={(event) => event.preventDefault()}>Remote and SSH</a></p></details>
        </section>
    );
  }
  function StateSwitch({ value, onChange }) {
    const [target, setTarget] = useState(null);
    React.useEffect(() => { setTarget(document.querySelector(".pstrip-bar")); }, []);
    return target ? ReactDOM.createPortal(<label className="pstrip-k">Server state <select aria-label="Server state" value={value} onChange={(e) => onChange(e.target.value)}>{SERVER_STATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>, target) : null;
  }
  /** The Server group of Settings › About, below the version group. The state switch is the prototype's, shown on the Server port page only. */
  function ServerGroup({ app }) {
    const asked = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("state");
    const [state, setState] = useState(SERVER_STATES.some(([v]) => v === asked) ? asked : "default");
    const switchable = !!(window.QL_PAGE_PRESET && window.QL_PAGE_PRESET.serverStates);
    return (<>{switchable ? <StateSwitch value={state} onChange={setState} /> : null}<ServerBody key={state} seed={SERVER_FACTS[state]} app={app} /></>);
  }

  /* ── Git and editor: git and the GitHub CLI, and what the App does with pull requests ── */
  // The GitHub mark as the App draws it: Simple Icons 16.35.0 (CC0 1.0).
  const GITHUB = <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" /></svg>;
  function SourcePage({ app }) {
    const [watch, setWatch] = useState(true);
    const [editor, setEditor] = useState(window.QL_PAGE_PRESET?.customEditor ? "custom" : app.s.editor || "vscode");
    const [program, setProgram] = useState(app.s.editorProgram || "");
    const [args, setArgs] = useState(app.s.editorArgs || "");
    const [saved, setSaved] = useState(false);
    const [checking, setChecking] = useState(false);
    const checkAgain = () => { setChecking(true); setTimeout(() => setChecking(false), 1200); };
    return (
      <div className="st">
        <section className="st-g sc-tools">
          <h2>Tools<span className="st-rec">{checking ? "checking…" : <>checked 2 min ago · <button type="button" className="lnk" onClick={checkAgain}>Check again</button></>}</span></h2>
          <div className="sc-tool"><span className="sc-ic git"><Icon name={QL.ICON["scope.git"]} size={15} className="st-ic" /></span><span className="se-what"><b>Git</b><span className="ag-ver">2.54.0</span></span><span className="sc-state"><Icon name={QL.ICON["status.ok"]} size={14} />Available</span></div>
          <div className="sc-tool"><span className="sc-ic">{GITHUB}</span><span className="se-what"><b>GitHub CLI</b><span className="ag-ver">2.102.0</span></span><span className="sc-state"><Icon name={QL.ICON["status.ok"]} size={14} />Signed in as sam-rivera</span></div>
        </section>
        <section className="st-g" id="git-policy" data-screen-label="Git commits">
          <h2>Commits</h2>
          <p className="st-foot"><RowIcon m="commit" />QualityLayer never auto-commits. Verify and Review always inspect <code>git diff &lt;base&gt;...HEAD</code>, your working tree, and untracked files.</p>
        </section>
        <section className="st-g">
          <h2>Files and pull requests</h2>
          <div className="st-r"><div className="st-l"><b><RowIcon m="editor" />Open files and folders in</b><span>Used by Open in the Files tab, the Code side and file chips.</span></div><Select label="Open files and folders in" value={editor} options={[{ value: "vscode", label: "VS Code", icon: QL.ICON["open.editor"] }, { value: "cursor", label: "Cursor", icon: QL.ICON["open.editor"] }, { value: "zed", label: "Zed", icon: QL.ICON["open.editor"] }, { value: "finder", label: "Finder", icon: QL.ICON["open.finder"] }, { value: "terminal", label: "Terminal", icon: QL.ICON["run.terminal"] }, { value: "custom", label: "Custom editor", icon: QL.ICON["open.editor"] }]} onChange={(choice) => { setEditor(choice); setSaved(false); if (choice !== "custom") app.set({ editor: choice }); }} /></div>
          {editor === "custom" && <form className="custom-editor-fields" onSubmit={event => { event.preventDefault(); app.set({ editor, editorProgram: program.trim(), editorArgs: args }); setSaved(true); }}>
            <div className="st-r"><label className="st-l" htmlFor="editor-program"><b><RowIcon m="agent.program" />Program</b><span>Executable name or path</span></label><input id="editor-program" className="field mono" placeholder="/usr/bin/open" value={program} onChange={e => { setProgram(e.target.value); setSaved(false); }} required /></div>
            <div className="st-r editor-args-row"><label className="st-l" htmlFor="editor-args"><b><RowIcon m="agent.arguments" />Arguments</b><span>One per line. QualityLayer adds the file or folder path last.</span></label><div className="editor-args-control"><textarea id="editor-args" className="field mono" rows={3} placeholder={"-a\nTextEdit"} value={args} onChange={e => { setArgs(e.target.value); setSaved(false); }} /><div className="custom-editor-actions"><span role="status">{saved ? "Saved" : ""}</span><button className="btn sm" disabled={!program.trim() || saved}>Save editor</button></div></div></div>
          </form>}
          <div className="st-r"><div className="st-l"><b><RowIcon m="pr.watch" />Watch pull requests</b><span>Checked every 2 minutes. A failing check, requested changes or a conflict goes to Needs you; these and reviewers' new comments wake the agent.</span></div><Switch on={watch} onChange={setWatch} label="Watch pull requests" /></div>
          <details className="st-more"><summary><Icon name="chevron-right" size={14} />Limits on waking the agent</summary><p className="st-foot">Checked while QualityLayer is open and a task's pull request is open. Each event wakes the agent once, never with less than 10 % of the plan left. Checks, change requests and conflicts wake it up to 3 times a day per pull request. People's comments wake it up to 2 more times, once they pause for 5 minutes; bots' comments never do. A stopped session is resumed for it; none is kept running while it waits.</p></details>
        </section>
      </div>
    );
  }

  /* ── Appearance: the theme as three pictures, the sidebar rows, then the agent's terminal with a live sample ── */
  function ThemeCard({ id, label, on, onPick }) {
    return (
      <button type="button" className={"th-card" + (on ? " on" : "")} aria-pressed={on} onClick={() => onPick(id)}>
        <span className={"th-pic " + id} aria-hidden="true"><i className="th-nav" /><i className="th-main"><i /><i /><i /></i>{id === "system" ? <i className="th-half" /> : null}</span>
        <span className="th-label"><Icon name={QL.ICON["theme." + id]} size={13} />{label}</span>
      </button>
    );
  }
  const THEMES = [{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }];
  /** The agent terminal's look: the dock's own controls in its order (agent-window/Appearance.tsx), a hint on every row,
      "All recommended" (or "n changed · Reset to recommended") in the header, and three lines that show it. */
  const TERMINAL_DEFAULTS = { size: 13, font: "", weight: "normal", letter: 0, line: "1.3", colours: "app", blink: true, webgl: true, scroll: "2000" };
  function TerminalLook({ app }) {
    const [v, setV] = useState(TERMINAL_DEFAULTS);
    const [fontDraft, setFontDraft] = useState("");
    const put = (patch) => setV((cur) => Object.assign({}, cur, patch));
    const { size, font, weight, letter, line, colours, blink, webgl, scroll } = v;
    const changed = Object.keys(TERMINAL_DEFAULTS).filter((k) => v[k] !== TERMINAL_DEFAULTS[k]).length;
    const reset = () => { setV(TERMINAL_DEFAULTS); setFontDraft(""); };
    const commitFont = () => { const name = fontDraft.trim().replace(/^["']|["']$/g, ""); setFontDraft(name); put({ font: name }); };
    const Step = ({ value, set, min, max, unit, label, less, more }) => <span className="tl-step" role="group" aria-label={label}><button type="button" aria-label={less} disabled={value <= min} onClick={() => set(value - 1)}>−</button><b>{value}{unit}</b><button type="button" aria-label={more} disabled={value >= max} onClick={() => set(value + 1)}>+</button></span>;
    const dark = colours === "dark" || (colours === "app" && app.s.theme === "dark");
    const family = (font ? '"' + font + '", ' : "") + '"Geist Mono", ui-monospace, monospace';
    const fw = weight === "bold" ? 700 : weight === "500" ? 500 : 400;
    return (
      <section className="st-g" data-screen-label="Agent terminal">
        <h2>Agent terminal<span className="st-rec">{changed === 0 ? "All recommended" : <>{changed} changed · <button type="button" className="lnk" onClick={reset}>Reset to recommended</button></>}</span></h2>
        <div className={"tl-sample" + (dark ? " dark" : "")} aria-label="Sample of the agent terminal" role="img" style={{ fontFamily: family, fontSize: size + "px", fontWeight: fw, letterSpacing: letter * 0.5 + "px", lineHeight: line }}>
          <div><span className="tl-p">❯</span> npm test -- tests/gateway/meter.test.ts</div>
          <div><span className="tl-ok">✓</span> 14 passed <span className="tl-dim">· 2.1 s</span></div>
          <div><span className="tl-p">❯</span> <i className={"tl-cur" + (blink ? " blink" : "")} /></div>
        </div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.size" />Font size</b><span>{modKey()} + and {modKey()} − change it from the terminal; {modKey()} 0 resets.</span></div><Step label="Font size" value={size} set={(n) => put({ size: n })} min={10} max={24} unit=" px" less="Decrease font size" more="Increase font size" /></div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.colours" />Colours</b><span>The App's own light or dark, or always one of them.</span></div><Select label="Colours" value={colours} options={[{ value: "app", label: "Follow the App", icon: QL.ICON["theme.follow"] }, { value: "dark", label: "Dark", icon: QL.ICON["theme.dark"] }, { value: "light", label: "Light", icon: QL.ICON["theme.light"] }]} onChange={(x) => put({ colours: x })} /></div>
        <details className="st-more"><summary><Icon name="chevron-right" size={14} />More terminal settings</summary>
        <div className="st-r"><div className="st-l"><b><RowIcon m="text.font" />Font</b><span>Leave blank for Geist Mono, or name an installed font such as a Nerd Font.</span></div><input className="field tl-font" aria-label="Font" placeholder="Geist Mono" spellCheck={false} autoComplete="off" value={fontDraft} onChange={(e) => setFontDraft(e.target.value)} onBlur={commitFont} onKeyDown={(e) => { if (e.key === "Enter") commitFont(); }} /></div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.weight" />Weight</b><span>Thickness of the characters.</span></div><Select label="Weight" value={weight} options={[{ value: "normal", label: "Normal" }, { value: "500", label: "Medium" }, { value: "bold", label: "Bold" }]} onChange={(x) => put({ weight: x })} /></div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.letter" />Letter spacing</b><span>Extra space between characters. Negative values tighten wide fonts.</span></div><Step label="Letter spacing" value={letter} set={(n) => put({ letter: n })} min={-2} max={4} unit=" px" less="Tighter letter spacing" more="Wider letter spacing" /></div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.line" />Line spacing</b><span>Compact suits agents that draw boxes and rules.</span></div><Select label="Line spacing" value={line} options={[{ value: "1.3", label: "Compact" }, { value: "1.5", label: "Comfortable" }, { value: "1.7", label: "Relaxed" }]} onChange={(x) => put({ line: x })} /></div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.cursor" />Blinking cursor</b><span>Blink at the input position. Turn this off for a steady cursor.</span></div><Switch on={blink} onChange={(x) => put({ blink: x })} label="Blinking cursor" /></div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.webgl" />Use WebGL</b><span>Draws with the graphics card. Turn it off if text shows broken or blank patches.</span></div><Switch on={webgl} onChange={(x) => put({ webgl: x })} label="Use WebGL" /></div>
        <div className="st-r"><div className="st-l"><b><RowIcon m="term.scrollback" />Scrollback</b><span>Lines each terminal keeps here. More uses more memory, about 3 KB a line.</span></div><Select label="Scrollback" value={scroll} options={["1000", "2000", "5000", "10000"].map((n) => ({ value: n, label: Number(n).toLocaleString("en-US") + " lines" }))} onChange={(x) => put({ scroll: x })} /></div>
        <p className="st-foot">Applies to every terminal on this device. WebGL falls back on its own when it fails.</p>
        </details>
      </section>
    );
  }
  /** Text: the whole App larger or smaller as the native window's page zoom, so text, buttons, icons and spacing keep
      their proportions and the App's own narrow layouts take over when it runs out of room; ⌘ + and ⌘ − move along
      the steps anywhere in the App, ⌘ 0 goes back to 100 %. Font offers Geist, System and bundled Atkinson
      Hyperlegible; code, paths and the terminal keep their own fonts. In a browser the size follows the browser's
      own zoom (settings/Appearance.tsx). */
  // Up to 130 %: the App opens 1280 px wide and keeps its sidebar down to 900 px of page.
  const TEXT_SIZES = [90, 100, 115, 130];
  const UI_FONTS = [
    { id: "geist", label: "Geist", family: "Geist,ui-sans-serif,system-ui,sans-serif" },
    { id: "system", label: "System", family: "-apple-system,BlinkMacSystemFont,\"Segoe UI\",system-ui,sans-serif" },
    { id: "atkinson", label: "Atkinson Hyperlegible", family: "\"Atkinson Hyperlegible Next\",Geist,sans-serif" },
  ];
  /** Arrow keys move along a radiogroup of buttons and choose, as native radios do. */
  const arrowTo = (event, at, count, choose) => {
    const next = event.key === "Home" ? 0 : event.key === "End" ? count - 1 : event.key === "ArrowRight" || event.key === "ArrowDown" ? (at + 1) % count : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (at + count - 1) % count : null;
    if (next === null) return;
    event.preventDefault();
    choose(next);
    event.currentTarget.parentElement.children[next].focus();
  };
  function TextGroup({ app }) {
    const size = app.s.textSize || 100;
    const setSize = (textSize) => app.set({ textSize });
    // `?font=atkinson` opens the page with that font chosen, `?in=browser` as a browser tab sees it.
    const query = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
    const asked = query.get("font");
    const inBrowser = query.get("in") === "browser";
    const font = UI_FONTS.find((f) => f.id === (app.s.uiFont || asked)) || UI_FONTS[0];
    const setFont = (uiFont) => app.set({ uiFont });
    React.useEffect(() => {
      document.documentElement.style.setProperty("--ui-font", font.family);
    }, [font.family]);
    return (
      <section className="st-g" id="appearance-text-size" data-screen-label="Text size">
        <h2>Text</h2>
        <div className="st-r ts-r">
          <div className="st-l"><b><RowIcon m="text.size" />Text size</b><span>{inBrowser ? "Sets the App window. This browser tab uses its own zoom." : <>Scales the whole App. {modKey()}&nbsp;+ and {modKey()}&nbsp;− anywhere; {modKey()}&nbsp;0 resets.</>}</span></div>
          <span className="seg ts-seg" role="radiogroup" aria-label="Text size">
            {TEXT_SIZES.map((pct, at) => (
              <button key={pct} type="button" role="radio" aria-checked={size === pct} tabIndex={size === pct ? 0 : -1} className={size === pct ? "on" : ""} onClick={() => setSize(pct)} onKeyDown={(e) => arrowTo(e, at, TEXT_SIZES.length, (n) => setSize(TEXT_SIZES[n]))}>
                <span className="ts-a" aria-hidden="true" style={{ fontSize: Math.round(9 + at * 2.5) + "px" }}>A</span>{pct} %
              </button>
            ))}
          </span>
        </div>
        <div className="st-r ts-r">
          <div className="st-l"><b><RowIcon m="text.font" />Font</b><span>Atkinson Hyperlegible tells I, l and 1 apart.</span></div>
          <span className="seg ts-seg" role="radiogroup" aria-label="Font">
            {UI_FONTS.map((f, at) => (
              <button key={f.id} type="button" role="radio" aria-checked={font.id === f.id} tabIndex={font.id === f.id ? 0 : -1} className={font.id === f.id ? "on" : ""} style={{ fontFamily: f.family }} onClick={() => setFont(f.id)} onKeyDown={(e) => arrowTo(e, at, UI_FONTS.length, (n) => setFont(UI_FONTS[n].id))}>
                <span className="ts-ag" aria-hidden="true">Ag</span>{f.label}
              </button>
            ))}
          </span>
        </div>
      </section>
    );
  }
  function AppearancePage({ app }) {
    const { s } = app;
    // System until the person picks a theme; the choice is remembered.
    const pick = s.themeChoice || "system";
    const choose = (id) => app.set({ themeChoice: id, theme: id === "system" ? (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : id });
    return (
      <div className="st">
        <section className="st-g"><h2>Theme</h2><div className="th-row" role="radiogroup" aria-label="Theme">{THEMES.map(({ value, label }) => <ThemeCard key={value} id={value} label={label} on={pick === value} onPick={choose} />)}</div></section>
        <TextGroup app={app} />
        {/* Animations (onboarding.jsx › motionOf): Reduced is a gentle variant, never none. */}
        <section className="st-g" id="appearance-motion" data-screen-label="Animations">
          <h2>Motion</h2>
          <div className="st-r"><div className="st-l"><b><RowIcon m="motion" />Animations</b><span>Follow system matches your computer’s Reduce motion setting. Reduced keeps short fades and a small sparkle.</span></div><Seg label="Animations" value={s.motion || "system"} options={[{ value: "system", label: "Follow system", icon: QL.ICON["motion.system"] }, { value: "full", label: "Full", icon: QL.ICON["motion.full"] }, { value: "reduced", label: "Reduced", icon: QL.ICON["motion.reduced"] }]} onChange={(motion) => app.set({ motion })} /></div>
        </section>
        {/* How a new agent session opens, beside the terminal's own look (moved from Agents, Max, 5 November 2026). */}
        <section className="st-g" id="appearance-sessions" data-screen-label="Agent sessions">
          <h2>Agent sessions</h2>
          <div className="st-r"><div className="st-l"><b><RowIcon m="view.default" />Show agent sessions as</b><span>For new sessions. Each session's switch changes only its own window.</span></div><Seg label="Show agent sessions as" value={app.s.agentView || "conversation"} options={[{ value: "conversation", label: "Conversation", icon: QL.ICON["view.conversation"] }, { value: "terminal", label: "Terminal", icon: QL.ICON["view.terminal"] }]} onChange={(agentView) => app.set({ agentView })} /></div>
        </section>
        <section className="st-g">
          <h2>Sidebar</h2>
          <div className="st-r"><div className="st-l"><b><RowIcon m="rows" />Task rows</b><span>Detailed adds the branch, the pull request and the agent.</span></div><Seg label="Task rows" value={s.rows} options={[{ value: "detail", label: "Detailed", icon: QL.ICON["rows.detail"] }, { value: "two", label: "Two lines", icon: QL.ICON["rows.two"] }, { value: "one", label: "One line", icon: QL.ICON["rows.one"] }]} onChange={(rows) => app.set({ rows })} /></div>
        </section>
        <TerminalLook app={app} />
      </div>
    );
  }

  /** Settings in the sidebar's place: Back to where you were, a search, and the sections with their icons. */
  function SettingsNav({ app, sheet, navRef }) {
    const tab = sectionOf(app.s.route.tab);
    const [q, setQ] = useState("");
    const hits = findSettings(q);
    const go = (id) => app.go({ view: "settings", tab: id });
    const pickRow = (id, row) => { askReveal(id, row); go(id); };
    // Escape clears the search; Enter opens the first hit's first row, else its section; the down arrow moves into the list.
    const onFind = (e) => {
      const first = hits[0];
      if (e.key === "Escape" && q !== "") { e.preventDefault(); e.stopPropagation(); setQ(""); }
      else if (e.key === "ArrowDown") { e.preventDefault(); e.currentTarget.closest(".nav-in").querySelector(".set-nav-list button")?.focus(); }
      else if (e.key === "Enter" && first && !e.nativeEvent.isComposing) { if (first.rows[0]) pickRow(first.id, first.rows[0]); else go(first.id); }
    };
    const back = () => app.go(QL.lastRoute && QL.lastRoute.view !== "settings" ? QL.lastRoute : { view: "home" });
    const held = licenceOf(app).withheld, version = licenceOf(app).version || QL.settingsModelVersion;
    // A prerelease build says Beta, as the App's nav foot does (SettingsNav.tsx).
    const beta = app.s.config.channel === "beta" || version.includes("-");
    return (
      <aside ref={navRef} className={"nav set-nav" + (sheet ? " sheet" : "")} aria-label="Settings" style={sheet ? undefined : { width: app.navWidth }}>
        <div className="nav-in">
          <div className="set-nav-top"><button type="button" className="set-back" onClick={back}><Icon name="chevron-left" size={15} />Back</button></div>
          <label className="sx-find"><Icon name="search" size={13} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onFind} placeholder="Find a setting" aria-label="Find a setting" autoComplete="off" /></label>
          <nav className="nav-scroll set-nav-list" aria-label="Settings sections">
            {hits.map(({ id, label, icon, rows }) => <React.Fragment key={id}>
              <button type="button" className={"sx-item" + (tab === id ? " on" : "")} aria-current={tab === id ? "page" : undefined} onClick={() => go(id)}><Icon name={icon} size={15} /><span>{label}</span></button>
              {rows.map((row) => <button key={row} type="button" className="sx-item sx-hit" onClick={() => pickRow(id, row)}><Icon name="corner-down-right" size={13} /><span>{row}</span></button>)}
              {q.trim() === "" && RUN_ENDS.includes(id) ? <hr className="sx-sep" /> : null}
            </React.Fragment>)}
            {hits.length === 0 ? <p className="sx-none">No setting matches “{q.trim()}”.</p> : null}
          </nav>
          {tab !== "about" ? <div className="nav-foot"><button type="button" className="set-nav-ver" title={"QualityLayer " + version + (beta ? " · Beta channel" : held ? " · " + held.version + " is out" : " · up to date")} onClick={() => app.go({ view: "settings", tab: "about" })}>{version + (held ? " · " + held.version + " is out" : beta ? " · Beta" : " · up to date")}</button></div> : null}
        </div>
        {sheet ? null : <QL.Resizer side="right" width={app.navWidth} min={200} max={app.navMax} onResize={(w) => app.set({ navWidth: w })} onReset={() => app.set({ navWidth: 232 })} onDragging={app.setResizing} label="Resize the sidebar" />}
      </aside>
    );
  }
  const settingsLabel = (tab) => (SECTIONS.find(([id]) => id === sectionOf(tab)) || [null, "Settings"])[1];
  // Each section's one lead line, word for word as sections.ts has it.
  const LEADS = { general: "New tasks, your agent and security data on this computer.", agents: "The coding agents QualityLayer starts on this computer.", models: "Choose which models plan, build and review changes.", sessions: "The agent sessions running on this computer.", machines: "Other computers you reach over ssh. Their agents keep working while this one sleeps.", memory: "Project lessons shared on your terms, and personal lessons that stay on this computer.", source: "Where files open, and the pull requests agents watch.", permissions: "What local components, commands and automations may run in each checkout.", sharing: "The links you made, and your ShipStatic key.", webhooks: "Send outbound task events to your own tools.", notifications: "How QualityLayer tells you a task needs you.", appearance: "How the App and the agent terminal look.", licence: "Your plan, your updates and your key.", usage: "Plan limits now, and what your agents used.", about: "This version, its updates, help and what changed." };
  // Usage's lead follows the billing: with no agent on a plan there are no plan limits to name.
  const settingsLead = (tab) => {
    const s = window.__qlApp && window.__qlApp.s;
    if (tab === "usage" && s && QL.Usage && !QL.Usage.usageFor(s).agents.some((a) => a.billing === "plan")) return "What your agents used, and its estimated cost.";
    return LEADS[sectionOf(tab)] || "";
  };

  /** System/browser notifications and sound on this computer; native attention stays in the task. */
  function NotificationsPage({ app }) {
    const c = app.s.config;
    const query=new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search),inApp=query.get("in")!=="browser";
    const [permission,setPermission]=useState(query.get("browser-permission") || "granted");
    const sound=c.notificationSound !== false;
    const setSound=value=>app.set({config:{...c,notificationSound:value}});
    const notify = c.notify ?? query.get("notifications")!=="off";
    const label=inApp ? "Tell me when a task needs me" : "Browser notifications";
    return <div className="st"><section className="st-g"><h2>On this computer</h2>
      <div className="st-r"><div className="st-l"><b><RowIcon m="notify.task" />{label}</b><span>A question, approval or stopped agent brings you to the task.{inApp ? " None arriving? Allow QualityLayer in system settings." : notify ? <>{permission === "default" ? <> <button type="button" className="lnk" onClick={()=>{setPermission("granted");app.toast("Browser permission allowed · model only");}}>Allow them in this browser</button></> : permission === "denied" ? " This browser blocks them; allow them in its site settings." : permission === "unsupported" ? " This browser does not support system notifications." : <span role="status"> Allowed in this browser.</span>}</> : null}</span></div><Switch on={notify} onChange={value => app.set({config:{...c,notify:value}})} label={inApp ? "Notifications" : "Browser notifications"}/></div>
      <div className={"st-r" + (notify ? "" : " off")}><div className="st-l"><b><RowIcon m="notify.sound" />Play a sound with it</b><span>{notify ? "Never while you type." : "Turn on the notification first."}</span></div><Switch on={notify && sound} disabled={!notify} onChange={setSound} label="Play a sound with it"/></div>
    </section></div>;
  }

  /**
   * Webhooks (v16, formerly Automations; Webhooks.tsx): outbound task events sent from this computer to a URL (signed JSON, retried) or to a command (the JSON on its
   * input). Each webhook: its target, its events, on or off, a test send and edit; the last deliveries in a fold; and
   * the same setup by command, for scripts and agents. Edit opens the same form on the webhook (titled Edit webhook,
   * with Remove, which asks once). States: ?auto=list (default: three, one failing), add (the form
   * open for a URL, all projects), command (the form open for a command, chosen projects), empty (none yet). Targets, times and results are illustrative; nothing is sent.
   */
  const AUTO_EVENTS = [
    ["task.created", "Task created"], ["task.step_changed", "Step changed"], ["question.asked", "Question asked"], ["question.answered", "Question answered"],
    ["approval.requested", "Approval requested"], ["approval.decided", "Approval decided"], ["task.verified", "Verified"], ["task.shipped", "Shipped"],
    ["task.merged", "Merged"], ["task.archived", "Archived"],
  ];
  const AUTO_ROWS = [
    { id: "au_7k2m", kind: "url", target: "https://hooks.acme.test/qualitylayer", events: 10, on: true, last: "Sent 2 min ago" },
    { id: "au_p41x", kind: "command", target: "./scripts/move-ticket.sh", events: 3, only: "shop", on: true, last: "Ran 2 min ago" },
    { id: "au_d9wq", kind: "url", target: "https://n8n.acme.test/webhook/ql-tasks", events: 2, on: true, failing: "Failing since 09:12 · 503 · next try in 4 min" },
  ];
  const AUTO_LOG = [
    ["09:41", "task.step_changed", "hooks.acme.test", "200", true],
    ["09:41", "task.step_changed", "move-ticket.sh", "exit 0", true],
    ["09:38", "approval.requested", "n8n.acme.test", "503 · try 3 of 6", false],
    ["09:38", "approval.requested", "hooks.acme.test", "200", true],
    ["09:12", "question.asked", "n8n.acme.test", "503 · try 6 of 6, given up", false],
  ];
  const AUTO_ADD = "qualitylayer automations add --url <url>";
  const AUTO_PROJECTS = ["qualitylayer", "shop", "billing-service", "docs-site"];
  function AutomationsPage({ app }) {
    const asked = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("auto") || "list";
    const [rows, setRows] = useState(asked === "empty" ? [] : AUTO_ROWS);
    const [adding, setAdding] = useState(asked === "add" || asked === "command");
    const [editing, setEditing] = useState(null);
    const [confirming, setConfirming] = useState(false);
    const [tested, setTested] = useState("");
    const [kind, setKind] = useState(asked === "command" ? "command" : "url");
    const [target, setTarget] = useState("");
    const [picked, setPicked] = useState(AUTO_EVENTS.map(([id]) => id));
    const [scope, setScope] = useState(asked === "command" ? "some" : "all");
    const [projects, setProjects] = useState(["shop"]);
    const all = picked.length === AUTO_EVENTS.length;
    const flip = (id) => setRows(rows.map((r) => (r.id === id ? Object.assign({}, r, { on: !r.on }) : r)));
    const copy = (text, what) => { navigator.clipboard && navigator.clipboard.writeText(text).catch(() => {}); app.toast(what + " copied"); };
    const close = () => { setAdding(false); setEditing(null); setConfirming(false); setTested(""); setTarget(""); };
    const edit = (r) => {
      setKind(r.kind); setTarget(r.target); setEditing(r.id); setConfirming(false); setTested("");
      setPicked(AUTO_EVENTS.slice(0, r.events).map(([id]) => id));
      setScope(r.only ? "some" : "all"); setProjects(r.only ? [r.only] : []);
      setAdding(true);
    };
    const save = () => {
      if (!target.trim()) return;
      const next = { id: editing || "au_new1", kind, target: target.trim(), events: picked.length, on: true, last: "Not sent yet", only: scope === "some" && projects.length === 1 ? projects[0] : undefined };
      setRows(editing ? rows.map((r) => (r.id === editing ? Object.assign({}, r, next, { on: r.on, last: r.last, failing: r.failing }) : r)) : rows.concat([next]));
      app.toast(editing ? "Webhook saved" : "Webhook added");
      close();
    };
    return (
      <div className="st">
        <section className="st-g" id="automations-list" data-screen-label="Outbound webhooks" data-testid="webhooks-list">
          <h2>Outbound webhooks{rows.length ? <span className="st-rec">{rows.length}{adding ? null : <Btn sm icon="plus" onClick={() => { close(); setAdding(true); }}>Add</Btn>}</span> : null}</h2>
          {rows.length === 0
            ? <Row icon="automation" label="No outbound webhook yet" hint="Send signed task events to a URL or local command. Never includes credentials or personal lessons."><Btn pri icon="plus" onClick={() => setAdding(true)}>Add webhook</Btn></Row>
            : rows.map((r) => (
              <div key={r.id} className={"st-r au-row" + (r.on ? "" : " off")} data-testid={"automation-" + r.id}>
                <div className="st-l">
                  <b><RowIcon m={r.kind === "url" ? "automation.url" : "run.terminal"} /><span className="au-target" title={r.target}>{r.target}</span></b>
                  {r.failing && r.on
                    ? <span className="au-fail" role="status"><Icon name={QL.ICON["status.warn"]} size={13} />{r.failing}</span>
                    : <span>{r.events === AUTO_EVENTS.length ? "All events" : r.events + " events"}{r.only ? " · " + r.only : ""} · {r.on ? r.last : "Off"}</span>}
                </div>
                <span className="au-acts">
                  <IconBtn icon={QL.ICON["automation.test"]} label="Send a test event" sm onClick={() => app.toast("Test event sent · " + (r.kind === "url" ? "200" : "exit 0"))} />
                  <IconBtn icon="pencil" label="Edit" sm onClick={() => edit(r)} />
                  <Switch on={r.on} onChange={() => flip(r.id)} label={"Send to " + r.target} />
                </span>
              </div>
            ))}
          {rows.length > 0
            ? <details className="st-more" id="automations-deliveries" data-screen-label="Recent deliveries" open={rows.some((r) => r.failing)}>
                <summary><Icon name="chevron-right" size={14} />Recent deliveries</summary>
                <ul className="au-log" aria-label="Recent deliveries">
                  {AUTO_LOG.map(([at, event, to, result, ok], n) => (
                    <li key={n} className={ok ? "" : "bad"}><time>{at}</time><code>{event}</code><span className="au-to">{to}</span><span className="au-res"><Icon name={QL.ICON[ok ? "status.ok" : "status.warn"]} size={13} />{result}</span></li>
                  ))}
                </ul>
              </details>
            : null}
        </section>
        {adding
          ? <section className="st-g au-form" id="automation-new" data-screen-label={editing ? "Edit webhook" : "New webhook"} data-testid="automation-new" role="group" aria-label={editing ? "Edit webhook" : "New webhook"}>
              <h2>{editing ? "Edit webhook" : "New webhook"}</h2>
              <Row icon="automation" label="Send to" hint={kind === "url" ? "Signed JSON over HTTP, retried while the receiver is down." : "Runs on this computer with the event as JSON on its input."}>
                <Seg value={kind} onChange={(v) => { setKind(v); setTested(""); }} label="Send to" options={[{ value: "url", label: "URL", icon: QL.ICON["automation.url"] }, { value: "command", label: "Command", icon: QL.ICON["run.terminal"] }]} />
              </Row>
              <div className="st-r"><div className="st-l"><b><RowIcon m={kind === "url" ? "automation.url" : "run.terminal"} /><label htmlFor="automation-target">{kind === "url" ? "URL" : "Command"}</label></b></div>
                <input id="automation-target" className="field au-field" autoFocus value={target} onChange={(e) => { setTarget(e.target.value); setTested(""); }} placeholder={kind === "url" ? "https://example.com/hook" : "./scripts/on-event.sh"} spellCheck={false} autoComplete="off" /></div>
              <label className="gp-all"><input type="checkbox" aria-label="All events" checked={all} ref={(box) => { if (box) box.indeterminate = picked.length > 0 && !all; }} onChange={() => setPicked(all ? [] : AUTO_EVENTS.map(([id]) => id))} /><span className="au-all"><RowIcon m="filter" />All events</span><span>{picked.length} of {AUTO_EVENTS.length}</span></label>
              <div className="au-events" role="group" aria-label="Events">
                {AUTO_EVENTS.map(([id, label]) => (
                  <label key={id}><input type="checkbox" checked={picked.includes(id)} onChange={() => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : picked.concat([id]))} /><span>{label}</span><code>{id}</code></label>
                ))}
              </div>
              <Row icon="scope.project" label="Projects" hint={scope === "all" ? "Tasks of every project on this computer." : "Only tasks of the projects you tick."}>
                <Seg value={scope} onChange={setScope} label="Projects" options={[{ value: "all", label: "All", icon: QL.ICON["scope.all"] }, { value: "some", label: "Chosen", icon: QL.ICON["scope.project"] }]} />
              </Row>
              {scope === "some"
                ? <div className="au-events" role="group" aria-label="Projects">
                    {AUTO_PROJECTS.map((name) => (
                      <label key={name}><input type="checkbox" checked={projects.includes(name)} onChange={() => setProjects(projects.includes(name) ? projects.filter((x) => x !== name) : projects.concat([name]))} /><span>{name}</span><code /></label>
                    ))}
                  </div>
                : null}
              {kind === "url"
                ? <Row icon="automation.secret" label="Signing secret" hint="Your receiver checks each event's signature with it."><span className="au-secret"><code className="st-code">whsec_••••••••a91f</code><IconBtn icon="copy" label="Copy the signing secret" sm onClick={() => copy("whsec_example", "Signing secret")} /></span></Row>
                : null}
              <div className="au-foot">
                {editing
                  ? (confirming
                    ? <span className="au-remove"><Btn danger onClick={() => { setRows(rows.filter((r) => r.id !== editing)); app.toast("Webhook removed"); close(); }}>Remove webhook</Btn><Btn quiet onClick={() => setConfirming(false)}>Keep it</Btn></span>
                    : <Btn quiet className="au-remove" onClick={() => setConfirming(true)}>Remove</Btn>)
                  : null}
                {tested ? <span className="au-tested" role="status">{tested}</span> : null}
                <Btn quiet onClick={close}>Cancel</Btn>
                <Btn icon={QL.ICON["automation.test"]} disabled={!target.trim()} onClick={() => setTested("Test sent · " + (kind === "url" ? "200" : "exit 0"))}>Send test</Btn>
                <Btn pri disabled={!target.trim() || picked.length === 0 || (scope === "some" && projects.length === 0)} onClick={save}>Save</Btn>
              </div>
            </section>
          : null}
        <section className="st-g" id="automations-command" data-screen-label="From your agent or a script">
          <h2>From your agent or a script</h2>
          <Row icon="run.terminal" label="Set up by command" hint="Everything on this page also works from the command line."><span className="au-secret"><code className="st-code au-cmd">{AUTO_ADD}</code><IconBtn icon="copy" label="Copy the command" sm onClick={() => copy(AUTO_ADD, "Command")} /></span></Row>
          <Row icon="docs" label="Events and payload" hint="The event list, the JSON and the commands that read and start tasks."><Btn icon={QL.ICON["link.external"]} onClick={() => app.toast("Opens qualitylayer.dev/docs/automations")}>Open docs</Btn></Row>
        </section>
        {/* Inbound schedules and triggers moved into each factory's Automations tab (Webhooks.tsx InboundAutomationsNote). */}
        <div className="st-moved" data-testid="webhooks-inbound-note"><Icon name="calendar-clock" size={15} /><span className="st-moved-text">Outbound events only. Inbound schedules and triggers live in <code>Factories › Automations</code>.</span><span className="st-moved-acts"><a className="btn" href="#/factories/ql/watcher" onClick={(e) => { e.preventDefault(); app.toast("Opens Factories › ql/watcher"); }}>Open watcher</a></span></div>
      </div>
    );
  }

  /* ── Permissions (v16, formerly Component trust; ComponentTrust.tsx): what local components, commands, views and automations
     may run in each checkout. A permission binds to the file's exact SHA-256 digest in factories.local.json and covers every
     factory in that checkout; revoking one stops queued runs that hold an older approval. No sidebar row: Settings search and a
     Factory's actions menu open it, and its Back returns to the opener (?from=factory previews a Factory opener).
     ?trust=empty shows a checkout with nothing granted. Paths, digests and times are illustrative. ── */
  function PermissionsBack({ app }) {
    const fromFactory = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("from") === "factory";
    return <a className="perm-back" href={fromFactory ? "#/factories/acme-delivery?project=platform" : "#/settings/general"} data-testid="permissions-back" onClick={(e) => { if (fromFactory) return; e.preventDefault(); app.go({ view: "settings", tab: "general" }); }}><Icon name="arrow-left" size={14} />Back to {fromFactory ? "acme-delivery" : "General"}</a>;
  }
  const TRUST_SCOPES = [
    { id: "web:main", label: "web · main", path: "/Users/sam/code/web" },
    { id: "platform:main", label: "platform · main", path: "/Users/sam/code/platform" },
  ];
  const TRUST_KIND = { "command-set": ["Check / review command", "square-terminal"], automation: ["Inbound automation", "calendar-clock"], "tool-map": ["Tool mapping", "wrench"], component: ["Component", "package"] };
  const TRUST_GRANTS = [
    { kind: "command-set", id: "local/repo-checks", summary: "bun run typecheck, bun run lint and focused tests", digest: "sha256:4f2a91c07be3d58e1a6f0c22d9b4e7a1306c5f8e9d2b7a4c1e0f3d6a9b8c7e51", caps: ["commands"], when: "2 days ago" },
    { kind: "component", id: "local/coverage-view", summary: "", digest: "sha256:9c1e7b3a20f4d6c8e5a7b9d1f3c5e7a9b1d3f5c7e9a1b3d5f7c9e1a3b5d7f9a2", caps: ["view"], when: "yesterday" },
    { kind: "automation", id: "acme/nightly-triage", summary: "Opens a task for each new failing check overnight", digest: "sha256:0d8f6b4c2a0e8f6d4b2a0c8e6f4d2b0a8c6e4f2d0b8a6c4e2f0d8b6a4c2e0f15", caps: ["prompt"], when: "today at 09:12" },
  ];
  const trustOrigin = (id) => (id.startsWith("ql/") ? "builtin" : id.startsWith("local/") || !id.includes("/") ? "local" : "import");
  const shortDigest = (digest) => { const clean = digest.replace(/^sha256:/, ""); return clean.length <= 16 ? digest : "sha256:" + clean.slice(0, 8) + "…" + clean.slice(-6); };
  const middlePath = (path, max = 48) => { if (path.length <= max) return path; const sep = path.lastIndexOf("/"); const tail = sep > 0 ? path.slice(sep) : path.slice(-20); const keep = tail.length <= max - 12 ? tail : path.slice(-(max - 12)); return path.slice(0, Math.max(8, max - keep.length - 1)) + "…" + keep; };
  function TrustPage({ app }) {
    const empty = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("trust") === "empty";
    const [scope, setScope] = useState(TRUST_SCOPES[0].id);
    const [grants, setGrants] = useState(empty ? [] : TRUST_GRANTS);
    const [epoch, setEpoch] = useState(7);
    const at = TRUST_SCOPES.find((x) => x.id === scope) || TRUST_SCOPES[0];
    const revoke = (g) => { setGrants(grants.filter((x) => x !== g)); setEpoch(epoch + 1); app.toast("Revoked permission for " + g.id); };
    const copy = (digest) => { navigator.clipboard && navigator.clipboard.writeText(digest).catch(() => {}); app.toast("Copied SHA-256 digest"); };
    return (
      <div className="st" data-testid="component-trust-settings">
        <section className="st-g" data-testid="trust-checkout-group" data-screen-label="Checkout">
          <h2>Checkout</h2>
          <div className="st-r" data-testid="trust-checkout"><div className="st-l"><b><Icon name="folder-git-2" size={15} className="st-ic" />Repository checkout</b><span>Every factory in this checkout shares these permissions.</span><code className="trust-path trust-where" title={at.path}>{middlePath(at.path)}</code></div>
            <Select label="Repository checkout" value={scope} options={TRUST_SCOPES.map((x) => ({ value: x.id, label: x.label, icon: "folder-git-2" }))} onChange={(id) => { setScope(id); setGrants(empty || id !== TRUST_SCOPES[0].id ? [] : TRUST_GRANTS); }} /></div>
        </section>
        <section className="st-g" data-testid="trust-grants-group" data-screen-label="Granted permissions">
          <h2>Granted permissions{grants.length ? <span className="st-rec">{grants.length} granted</span> : null}</h2>
          {grants.length === 0
            ? <div className="st-r"><div className="st-l"><b><Icon name="shield-check" size={15} className="st-ic" />No custom permissions granted for this checkout</b><span>Built-in components need no permission. Local commands, views and automations ask before running.</span></div></div>
            : grants.map((g) => {
              const [kindLabel, kindIcon] = TRUST_KIND[g.kind], origin = trustOrigin(g.id);
              return (
                <div className="st-r" key={g.kind + g.id} data-testid={"trust-grant-" + g.id}>
                  <div className="st-l"><b><Icon name={g.kind === "component" && g.caps.includes("view") ? "app-window" : kindIcon} size={15} className="st-ic" /><span className="trust-title"><code>{g.id}</code><span className="trust-origin" data-origin={origin}>{origin}</span></span></b>
                    <span className="trust-meta"><span>{g.summary || kindLabel}</span><span className="trust-facts"><code className="trust-path" title={at.path}>{middlePath(at.path, 38)}</code><button type="button" className="trust-sha" title={"Copy digest " + g.digest} onClick={() => copy(g.digest)}><code>{shortDigest(g.digest)}</code><Icon name="copy" size={12} /></button>{g.caps.map((cap) => <span key={cap} className="trust-cap">{cap}</span>)}<span>{g.when}</span></span></span></div>
                  <Btn sm icon="trash-2" onClick={() => revoke(g)}>Revoke</Btn>
                </div>
              );
            })}
          <details className="st-more"><summary><Icon name="chevron-right" size={14} />How permissions work</summary><p className="st-foot">Permissions are saved on this computer in <code>factories.local.json</code> and tied to each file’s SHA-256 digest. Any change asks again. Revoking stops queued runs with older approval (epoch {epoch}).</p></details>
        </section>
      </div>
    );
  }

  /** A row: its meaning's icon and name, the one-line why under it, the control at the right. */
  const Row = ({ icon, label, hint, children, testId, className, title }) => (
    <div className={"st-r" + (className ? " " + className : "")} data-testid={testId} title={title}>
      <div className="st-l"><b>{icon ? <RowIcon m={icon} /> : null}{label}</b>{hint ? <span>{hint}</span> : null}</div>
      {children}
    </div>
  );
  /* ── Licences (v16, 22 December 2026): one table for Settings › Licence, the sidebar's foot, the card in Home's place, the
     update bar, Setup and About, so a plan has one name everywhere (licence-words.ts). Version 15's rows, card and Setup step are
     the base. No price is written in the App. ?licence=<id> opens a state; ?key=open|failed|limit the key field. Illustrative. ── */
  const WEB = { plans: "https://qualitylayer.dev/pricing", billing: "https://qualitylayer.dev/billing", updates: "https://qualitylayer.dev/billing?add=updates", releases: "https://github.com/maxritter/qualitylayer/releases/tag/v16.4.0", catalogue: "https://github.com/maxritter/qualitylayer/tree/main/factory" };
  const MAIL = "sam@example.com", KEY = "QL-••••-••••-4F2A", COMPUTERS = 5, ACTIVATE = "qualitylayer licence activate <key>";
  const ENDED_ON = "Dec 22, 2027", OLD = "16.4.0", NEW = "16.5.0";
  const PLANS_ACT = { words: "Choose a plan", to: "plans" }, UPDATES_ACT = { words: "Add a year of updates", to: "updates" }, CHECK_ACT = { words: "Try again", check: true };
  const PAID = { plan: "Individual licence", email: MAIL, key: KEY };
  const LICENCES = {
    "trial-new": { pick: "Trial · first day", plan: "Trial · 14 days left", trial: true, choose: true },
    trial: { pick: "Trial · 9 days left", plan: "Trial · 9 days left", trial: true, choose: true },
    "trial-ending": { pick: "Trial · ending", plan: "Trial · 2 days left", trial: true, choose: true, foot: "2 days left" },
    "trial-ended": { pick: "Trial ended", plan: "Trial ended", trial: true, choose: true, foot: "Trial ended", blocked: { title: "Your trial has ended", act: PLANS_ACT } },
    bought: { ...PAID, pick: "Bought · updates run", updates: { words: "Updates until " + ENDED_ON, hint: "Every version up to then is included." } },
    "updates-ended": { ...PAID, pick: "Bought · updates ended", version: OLD, updates: { words: "Updates ended on " + ENDED_ON, hint: "This version keeps working." } },
    withheld: { ...PAID, pick: "Bought · newer version out", version: OLD, withheld: { version: NEW, until: ENDED_ON }, updates: { words: "Updates ended on " + ENDED_ON, hint: "This version keeps working." } },
    "not-covered": { ...PAID, pick: "Bought · version not covered", version: NEW, updates: { words: "Updates ended on " + ENDED_ON, hint: "This version came out later." },
      blocked: { title: "Your updates have ended", text: "This version came out after your updates ended on " + ENDED_ON + ".", act: UPDATES_ACT, other: { words: "Get version " + OLD, to: "releases" } } },
    individual: { ...PAID, pick: "Subscription · Individual", renews: "renews monthly on Jan 11" },
    business: { ...PAID, pick: "Subscription · Business", plan: "Business licence", renews: "renews yearly on Mar 3, 2027" },
    pilot: { ...PAID, pick: "Subscription · Pilot Shell", plan: "Pilot Shell licence", renews: "renews monthly on Jan 11" },
    inactive: { ...PAID, pick: "Not active here", plan: "Licence no longer active", blocked: { title: "This licence is no longer active here", text: "Enter its key to use it here again, or open your billing account.", act: { words: "Open billing account", to: "billing" } } },
    missing: { pick: "No licence", plan: "No licence", choose: true, blocked: { title: "A licence is required", text: "Enter your key, or choose a plan.", act: PLANS_ACT } },
    offline: { ...PAID, pick: "Offline · could not be checked", plan: "Licence not checked", waits: true, blocked: { title: "The licence could not be checked", text: "Go online, then try again.", act: CHECK_ACT } },
  };
  const asksFor = (name) => new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get(name);
  /** The licence this preview holds: the picked state, ?licence=, the page's own, a new trial on a first start, else a bought one. */
  const licenceOf = (app) => { const id = [app.s.licence, asksFor("licence"), window.QL_LICENCE].find((x) => x && LICENCES[x]) || (["setup", "first"].includes(app.s.onb) ? "trial-new" : "bought"); return Object.assign({ id }, LICENCES[id]); };
  const opens = (app, to) => ({ href: WEB[to], target: "_blank", rel: "noopener noreferrer", onClick: (e) => { e.preventDefault(); app.toast("Opens " + WEB[to].replace("https://", "")); } });
  /** A button that leaves the App for qualitylayer.dev, or checks the licence again here. */
  function LicenceAct({ app, act, pri, sm, className = "" }) {
    const cls = "btn" + (pri ? " pri" : "") + (sm ? " sm" : "") + " " + className;
    if (act.check) return <button type="button" className={cls} onClick={() => app.toast("Checking the licence · simulated")}>{act.words}</button>;
    return <a className={cls} {...opens(app, act.to)}>{act.words}</a>;
  }
  /** One key entry for Settings, Setup and the card. A key with "bad" is refused and one with "full" meets the limit. */
  function useLicenceKey(app) {
    const asked = asksFor("key"), preset = ["failed", "limit"].includes(asked) ? asked : null;
    const [open, setOpen] = useState(["open", "failed", "limit"].includes(asked));
    const [value, setValue] = useState(preset ? "QL-7F2K-9MDP-41XA" : ""), [problem, setProblem] = useState(preset);
    const close = () => { setOpen(false); setValue(""); setProblem(null); };
    const activate = () => {
      if (!value.trim()) return;
      const next = /bad/i.test(value) ? "failed" : /full/i.test(value) ? "limit" : null;
      if (next) { setProblem(next); return; }
      close(); app.set({ licence: "bought", onbLicence: "bought" }); app.toast("Licence activated · simulated");
    };
    const input = <input className="field" aria-label="Licence key" placeholder="Licence key" spellCheck={false} autoComplete="off" aria-invalid={problem ? true : undefined} aria-describedby={problem ? "licence-key-problem" : undefined} value={value} onChange={(e) => { setValue(e.target.value); setProblem(null); }} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) activate(); if (e.key === "Escape") close(); }} />;
    return { open, setOpen, close, activate, ready: !!value.trim(), problem, input };
  }
  /** Why a key was refused: the refusal's own words, in place. */
  const KeyProblem = ({ problem }) => problem ? <span className="lic-problem" role="alert" id="licence-key-problem">{problem === "limit" ? "All " + COMPUTERS + " computers of this licence are in use. Release one in your billing account, then activate again." : "This key was not accepted. Check it and try again."}</span> : null;
  /** Settings › Licence: version 15's rows, and until when a licence bought once gets new versions. */
  function LicencePage({ app }) {
    const L = licenceOf(app), k = useLicenceKey(app);
    return (
      <div className="st">
        <section className="st-g" id="settings-licence" data-testid="licence-card" data-screen-label="Settings · Licence">
          <h2>Your licence</h2>
          <Row icon="licence.plan" testId="licence-plan" label={L.plan} hint={<>{L.email ? L.email + " · " : ""}{L.renews ? L.renews + ". " : ""}{L.waits ? "QualityLayer checks it again once you are online." : L.choose ? <><a className="lnk" {...opens(app, "plans")}>Choose a plan</a> on qualitylayer.dev to keep going.</> : "Manage it in your billing account."}</>}><LicenceAct app={app} act={{ words: "Open billing account", to: "billing" }} /></Row>
          {L.updates ? <Row icon="licence.updates" testId="licence-updates" label={L.updates.words} hint={L.updates.hint}><LicenceAct app={app} act={UPDATES_ACT} /></Row> : null}
          <div className="st-r" data-testid="licence-key"><div className="st-l"><b><RowIcon m="licence.key" />Licence key</b>{L.key ? <span className="mono">{L.key}</span> : <span>Bought a licence? Enter its key from qualitylayer.dev/billing.</span>}<KeyProblem problem={k.problem} /></div>
            {k.open ? <span className="st-ctl">{k.input}<Btn pri disabled={!k.ready} onClick={k.activate}>Activate</Btn><Btn quiet onClick={k.close}>Cancel</Btn></span> : <Btn pri={!L.key} onClick={() => k.setOpen(true)}>{L.key ? "Change…" : "Enter key…"}</Btn>}
          </div>
          <Row icon="licence.computers" label="On another computer" hint={<>Install QualityLayer there, then run <code className="st-code">{ACTIVATE}</code> with your licence key. One licence covers up to {COMPUTERS} of your computers.</>}><Btn onClick={() => app.toast("Copied the activation command")}>Copy activation command</Btn></Row>
          <details className="st-more"><summary><Icon name="chevron-right" size={14} />What the billing account holds</summary><p className="st-foot">Subscription, invoices, payment method and seats. Sign in with your checkout email.</p></details>
        </section>
      </div>
    );
  }
  /** The sidebar's foot: the trial's last 3 days, and that it ended (on Home the card says that). A plan that runs shows nothing. */
  function LicenceLine({ app }) {
    const L = licenceOf(app);
    if (!L.foot || (L.blocked && app.s.route.view === "home")) return null;
    return <a className="upd upd-licence" data-testid="trial-line" {...opens(app, "plans")}><Icon name="hourglass" size={14} /><b>{L.foot}</b><span className="upd-buy">Choose a plan</span></a>;
  }
  /** Work that needs a licence: Home's place, where New task leads too. Reading tasks, artifacts, factories and Settings never comes here. */
  const licenceBlocks = (app) => !app.s.onb && !!licenceOf(app).blocked && (app.s.route.view === "home" || ["new", "new-chat", "new-review"].includes(app.s.pop));
  /** Version 15's card in Home's place: the title, what is kept, one sentence, the key, one main button. */
  function LicenceNeeded({ app }) {
    const L = licenceOf(app), b = L.blocked, k = useLicenceKey(app);
    return (
      <div className="lic-page" id="licence-needed" data-screen-label="Licence needed" data-testid="blocked">
        <section className="lic-card" aria-labelledby="lic-h">
          <h1 id="lic-h"><QL.Logo />{b.title}</h1>
          <p>Your plans and tasks are kept.</p>
          {b.text ? <p data-testid="blocked-why">{b.text}</p> : null}
          {k.open ? <div className="lic-key"><div className="lic-key-row">{k.input}<Btn disabled={!k.ready} onClick={k.activate}>Activate</Btn></div><KeyProblem problem={k.problem} /></div> : null}
          <div className="lic-acts"><button type="button" className="lnk" onClick={() => (k.open ? k.close() : k.setOpen(true))}>{k.open ? "Cancel" : "I have a licence key"}</button><LicenceAct app={app} act={b.act} pri /></div>
          {b.act.check ? null : <p className="lic-after">{b.other ? <><a className="lnk" {...opens(app, b.other.to)}>{b.other.words}</a> · </> : null}Already paid? <button type="button" className="lnk" onClick={() => app.toast("Checking the licence · simulated")}>Check again</button></p>}
        </section>
      </div>
    );
  }
  function SettingsPage({ app, tab }) {
    const page = tab === "agents" ? <AgentsPage app={app} />
      : tab === "models" ? <ModelsPage app={app} />
      : tab === "usage" ? (QL.UsagePage ? <QL.UsagePage app={app} /> : null)
      : tab === "sessions" ? <SessionsPage app={app} />
      : tab === "machines" ? (QL.MachinesPage ? <QL.MachinesPage app={app} /> : null)
      : tab === "notifications" ? <NotificationsPage app={app} />
      : tab === "sharing" ? <p className="dim">The App's own page stands in settings-sharing.html.</p>
      : tab === "webhooks" ? <AutomationsPage app={app} />
      : tab === "permissions" ? <TrustPage app={app} />
      : tab === "source" ? <SourcePage app={app} />
      : tab === "appearance" ? <AppearancePage app={app} />
      : tab === "licence" ? <LicencePage app={app} />
      : null;
    return <>{page}<Reveal tab={tab} /></>;
  }

  Object.assign(QL, { SettingsNav, settingsLabel, settingsLead, settingsSectionOf: sectionOf, SettingsPage, ServerGroup, PermissionsBack, LICENCES, licenceOf, licenceBlocks, LicenceAct, LicenceLine, LicenceNeeded, KeyProblem, useLicenceKey, LICENCE_WEB: WEB });
})();
