// Proposed Conversation view of the Agent sidebar: the same native session the terminal shows, read from the
// agent's own session record and drawn as messages, thinking, tool calls, task files, usage and context. The
// terminal stays the engine; the switch in the tab row only changes how this window is drawn. All output is
// illustrative and nothing is sent.
// The source log keeps the virtualizer's item-key callback stable while its blocks are unchanged.
// Scrolling changes the visible range without invalidating every turn's cached measurement;
// append/prepend data still updates keys by block identity and retains the existing anchor/resize behavior.
// Loading earlier messages preserves the reader's place until they choose a turn or Jump to latest;
// explicit navigation takes over immediately, including while the prepended turns are being measured.
// The current turn mark follows the turn placed below the log's top inset, not the preceding turn's tail.
(function () {
  const QL = window.QL;
  const { Icon, Mark, Btn, IconBtn, Popover, Select } = QL;
  const { useState, useEffect, useRef, useLayoutEffect } = React;
  /* Marks the tool rows use (lucide): an MCP call and a task just added. */
  QL.icons["plug"] = QL.icons["plug"] || [["path", { d: "M12 22v-5" }], ["path", { d: "M15 8V2" }], ["path", { d: "M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z" }], ["path", { d: "M9 8V2" }]];
  QL.icons["list-plus"] = QL.icons["list-plus"] || [["path", { d: "M16 5H3" }], ["path", { d: "M11 12H3" }], ["path", { d: "M16 19H3" }], ["path", { d: "M18 9v6" }], ["path", { d: "M21 12h-6" }]];
  const TerminalPanel = QL.AgentPanel;
  const SessionMenu = QL.AgentMenu;
  const AgentDialog = QL.AgentDialog;

  const AGENTS = {
    claude: { name: "Claude Code", model: "Opus 5.6", window: 1000000, used: 180000, cost: "$0.84", record: "Claude Code’s session record", tokens: ["1.24M", "48.2K", "3.41M", "212K"], asks: true },
    codex: { name: "Codex", model: "GPT-6.1 Sol", window: 400000, used: 331000, cost: null, record: "Codex’s session file", tokens: ["2.08M", "61.7K", "5.92M", "—"], asks: true },
    pi: { name: "Pi", model: "GPT-6.1 Sol", window: 400000, used: 61000, cost: "$0.31", record: "Pi’s session file", tokens: ["402K", "19.9K", "1.10M", "88K"], asks: false },
    opencode: { name: "OpenCode", model: "GPT-6.1 Sol", window: 400000, used: 94000, cost: "$0.42", record: "OpenCode’s session store", tokens: ["611K", "24.3K", "1.52M", "96K"], asks: true },
    cursor: { name: "Cursor", model: "Auto", window: 200000, used: 64000, cost: null, record: "Cursor’s chat store", tokens: ["508K", "21.1K", "1.31M", "—"], asks: true },
    antigravity: { name: "Antigravity", model: "Gemini 4 Neon", window: 1000000, used: 120000, cost: null, record: "Antigravity’s conversation store", tokens: ["902K", "33.0K", "2.40M", "—"], asks: true },
    grok: { name: "Grok", model: "Grok 4.7", window: 256000, used: 90000, cost: null, record: "Grok’s session file", tokens: ["744K", "30.2K", "2.02M", "—"], asks: true },
    copilot: { name: "GitHub Copilot", model: "Auto", window: 200000, used: 76000, cost: null, record: "GitHub Copilot’s events.jsonl", tokens: ["438K", "17.6K", "1.15M", "—"], asks: false },
  };
  /* Each agent's real permission modes, mapped to the flags QualityLayer starts it with.
     The first is the agent's own settings; the chip names the mode those settings give. */
  const PERMS = {
    claude: [["own", "Agent settings", "From Claude Code’s settings"], ["auto", "Auto", "Claude Code decides what needs you"], ["ask", "Ask first", "Asks before edits and commands"], ["edits", "Accept edits", "Edits go ahead; commands still ask"], ["bypass", "Bypass", "No permission checks · asks you to confirm"]],
    grok: [["own", "Auto", "From Grok’s settings"], ["ask", "Ask first", "Asks before edits and commands"], ["edits", "Accept edits", "Edits go ahead; commands still ask"], ["bypass", "Bypass", "No permission checks · asks you to confirm"]],
    codex: [["own", "Agent settings", "From Codex’s settings"], ["on-request", "On request", "Workspace access; asks when needed"], ["ask", "Ask first", "Read-only until you allow"], ["auto", "Auto review", "A reviewer approves routine actions"], ["bypass", "Full access", "No sandbox or approvals · asks you to confirm"]],
    cursor: [["own", "Ask first", "From Cursor’s settings"], ["auto", "Auto-review", "Cursor runs safe calls and asks for the rest"], ["bypass", "Run everything", "Allows every command · asks you to confirm"]],
    antigravity: [["own", "Ask first", "From Antigravity’s settings"], ["edits", "Accept edits", "Edits go ahead; commands still ask"], ["auto", "Auto", "Antigravity decides what needs you"], ["bypass", "Bypass", "Skips every permission prompt · asks you to confirm"]],
    copilot: [["own", "Agent settings", "From Copilot’s native settings"], ["ask", "Manual Approval", "Asks before tools that have not been allowed"], ["allow-tools", "Assisted Permissions", "Native safety judge reviews requests; interactive changes use Terminal /permissions"], ["bypass", "Allow All", "Native all-permissions mode"]],
    opencode: [["own", "Agent settings", "From OpenCode’s permission settings"], ["auto", "Auto-approve", "Approves requests without asking"], ["bypass", "Bypass", "Native auto-approval preserves explicitly denied permissions"]],
  };
  // One icon per kind of mode, the same in the list and on the footer chip.
  // The permission modes' icons come from the one meaning map (parts.jsx QL.ICON).
  // The agent's own setting is the sliders, as in the App's session sheet (SessionSheet.tsx PERMISSION_ICONS).
  const PERM_ICON = Object.assign(Object.fromEntries(["own", "ask", "edits", "auto", "bypass"].map((k) => [k, QL.ICON["perm." + k]])), { own: "sliders-horizontal" });
  // The effort levels' rising signal, as the App's session sheet and footer draw them (SessionSheet.tsx EFFORT_ICONS).
  const EFFORT_ICON = { low: "signal-low", medium: "signal-medium", high: "signal-high", xhigh: "signal", max: "signal" };
  // The same model list as every other picker (marks.jsx), by display name.
  // The same model list as every other picker, by display name: the catalog's, what the agent reports, what was added.
  const modelNames = (agent) => QL.AgentFacts.modelsOf(agent).filter((m) => !m.add).map((m) => m.label);
  QL.AgentPerms = PERMS;
  const STATES = {
    ready: "Ready",
    working: "Working",
    approval: "Needs approval",
    question: "Agent asks",
    events: "Compacted · error · unknown",
    tooLong: "Too long · start fresh",
    formatting: "Formatted reply",
    formattingTable: "Table arriving",
    formattingCode: "Code arriving",
    watching: "Watching",
    stopped: "Stopped",
    loading: "Loading",
  };
  const query = new URLSearchParams(location.search);
  for (const [key,value] of new URLSearchParams(window.QL_PREVIEW_QUERY || "")) if (!query.has(key)) query.set(key,value);
  const FOOTER = !!window.QL_CONVERSATION_FOOTER;
  const COMMANDS = !!window.QL_CONVERSATION_COMMANDS;
  const workerCount = window.QL_CONVERSATION_PREVIEW?.state === "formatting" || window.QL_CONTINUATION_PREVIEW ? 0 : query.get("workers") === "none" ? 0 : query.get("workers") === "many" ? 5 : 1;
  // A Chat task: the conversation is the task's page (chat.jsx). The agent's own picker becomes the question
  // panel above the message box for the agents whose picker the App can answer; others keep "Answer in the terminal".
  const CHAT = !!window.QL_CHAT_PREVIEW;
  const PICKER_AGENTS = ["claude", "codex"];
  const TASKS_SHOWN = CHAT || !!window.QL_CONVERSATION_TASKS || query.get("tasks") === "1" || query.get("tasks") === "open";
  const PRESET = Object.assign({}, window.QL_CONVERSATION_PREVIEW, STATES[query.get("state")] ? { state: query.get("state") } : null, AGENTS[query.get("agent")] ? { agent: query.get("agent") } : null);
  const DRAFTS = new Map();
  const NATIVE_ANSWERS = new Map();
  const thinkingPreference = app => {
    let saved = "collapsed";
    try { saved = localStorage.getItem("qualitylayer-conversation-thinking") || saved; } catch {}
    const value = app.s.cvThinking || query.get("thinking") || saved;
    return ["hidden","collapsed","expanded"].includes(value) ? value : "collapsed";
  };
  // Reuse the existing Appearance dialog and its shell; add the current Conversation preference.
  QL.AgentDialog = function ConversationAppearance({app}) {
    const dialog = AgentDialog({app});
    if (app.s.agentDialog !== "appearance" || !dialog) return dialog;
    return React.cloneElement(dialog, {title:"Appearance"}, <><h4>Conversation</h4><div className="st-r"><label>Thinking</label><Select label="Thinking" value={thinkingPreference(app)} options={[{value:"hidden",label:"Hidden"},{value:"collapsed",label:"Collapsed"},{value:"expanded",label:"Expanded"}]} onChange={value=>{try{localStorage.setItem("qualitylayer-conversation-thinking",value);}catch{}app.set({cvThinking:value});}}/></div><p className="dim">Only thinking content exposed by the agent is shown.</p>{dialog.props.children}</>);
  };
  const PERM_WORD = { own: "Agent settings", fewer: "Fewer prompts", bypass: "Bypass" };
  const short = (n) => n >= 1000000 ? (n / 1000000).toFixed(n % 1000000 ? 1 : 0) + "M" : Math.round(n / 1000) + "K";

  const READ_A = [
    ["services/gateway/src/request-id.ts", "48 lines"],
    ["services/gateway/src/retry.ts", "77 lines"],
    ["services/events/src/producer.ts", "96 lines"],
    ["services/invoicing/src/outbox.ts", "140 lines"],
    ["services/invoicing/src/seat-lines.ts", "62 lines"],
    ["services/invoicing/src/proration.ts", "92 lines"],
  ];
  const READ_B = [
    ["services/metering/emitter.ts", "126 lines"],
    ["services/ledger/write-once.ts", "84 lines"],
    ["reviews/plan-second-opinion.md", "41 lines"],
  ];
  const DIFF = [
    ["hunk", "@@ How a request is counted @@", null],
    ["", "The meter middleware emits one event per billable request.", 41],
    ["del", "A timeout retries the request upstream.", 42],
    ["add", "A retry keeps its request id, so the ledger counts it once.", 42],
    ["add", "During an outage the gateway buffers; the replay writes through the same key.", 43],
    ["", "", 44],
    ["add", "```mermaid", 45],
    ["add", "sequenceDiagram", 46],
  ];

  /* A Chat's session: the person asks, the agent explains, then fixes on request and keeps a plan in the task's folder. */
  const CHAT_QUESTIONS = [
    { header: "Archived accounts", question: "Which archived accounts belong in the export?", options: [
      { label: "Archived during the period", description: "Their usage up to the day they were archived" },
      { label: "Every archived account", description: "Rows with zero usage too" },
      { label: "Only accounts with usage", description: "Skip archived accounts that used nothing" },
    ] },
    { header: "Columns", question: "Which columns should the CSV add?", multiSelect: true, options: [
      { label: "Archived on", description: "The date the account was archived" },
      { label: "Account status", description: "Active, suspended or archived" },
      { label: "Plan name", description: "The plan at the end of the period" },
    ] },
  ];
  function chatSessionOf(agentId, state) {
    // A Chat opened from New chat draws its own first message.
    const fresh = QL.sesFreshTurns && QL.sesFreshTurns(AGENTS[agentId].name, state);
    if (fresh) return fresh;
    const turnA = { id: "chat-a", you: "Why does the usage export skip archived accounts?", at: "10:12", took: "48 s · 22K tokens", items: [
      { kind: "think", secs: 6, text: "Find where the export selects accounts, then check whether archived accounts can still have usage inside the period." },
      { kind: "group", icon: "file-text", verb: "Read", what: "3 files", rows: [
        { icon: "file-text", verb: "Read", target: "services/reports/usage-export.ts", result: "118 lines" },
        { icon: "file-text", verb: "Read", target: "services/reports/usage-export.test.ts", result: "86 lines" },
        { icon: "file-text", verb: "Read", target: "services/accounts/archive.ts", result: "54 lines" },
      ] },
      { kind: "say", paras: ["The export selects accounts with `archived_at IS NULL` in `services/reports/usage-export.ts`. An account archived on the 20th still used the product for 19 days, so the CSV undercounts the month.", "The tests never create an archived account, which is why nothing caught it."] },
    ] };
    const plan = { kind: "ql", target: "chat plan save", result: "Saved", file: "chat-plan.md" };
    const turnB = { id: "chat-b", you: "Fix it, and keep a plan of what you change.", at: "10:15", took: "3 min 41 s · 64K tokens", changes: { files: ["services/reports/usage-export.ts", "services/reports/usage-export.test.ts"], add: 46, del: 7 }, items: [
      { kind: "think", secs: 9, text: "Two choices change the result: which archived accounts count, and which columns the CSV gains. Ask before writing the test." },
      plan,
      { kind: "edit", target: "services/reports/usage-export.test.ts", add: 31, del: 0 },
      { kind: "edit", target: "services/reports/usage-export.ts", add: 15, del: 7 },
      { kind: "tool", icon: "terminal", verb: "Ran", target: "pnpm test reports", result: "24 passed" },
      { kind: "say", paras: ["Accounts archived during the period are in the export now, with an Archived on column. The plan is in `chat-plan.md`."], after: "Say “build the rest in slices” to split the remaining reports, or Convert to task for a planned change." },
    ] };
    if (state === "question") return [turnA, { ...turnB, took: null, changes: null, items: [turnB.items[0], plan, { kind: "question", questions: CHAT_QUESTIONS }] }];
    if (state === "working") return [turnA, { ...turnB, took: null, changes: null, items: [turnB.items[0], plan, { kind: "note", text: "You answered · Archived accounts: Archived during the period · Columns: Archived on" }, turnB.items[2], { ...turnB.items[3], running: true }] }];
    if (state === "approval") return [turnA, { ...turnB, took: null, changes: null, items: [turnB.items[0], plan, turnB.items[2], turnB.items[3], { kind: "ask", what: "command", command: "pnpm test reports", where: "~/code/platform · workspace write" }] }];
    if (state === "stopped") return [turnA, { ...turnB, took: null, items: [turnB.items[0], plan, { kind: "note", text: "You stopped " + AGENTS[agentId].name + "." }] }];
    return [turnA, turnB];
  }
  /* The agent's own task list (Claude Code's TodoWrite and task tools, Codex's plan updates), read from its record. */
  function tasksFor(agentId, state, context) {
    if (!TASKS_SHOWN || ["loading", "watching"].includes(state)) return null;
    if (CHAT || context === "chat") {
      if (QL.sesFresh?.()) return null;
      const all = [["Read the export query and its tests", "38 s"], ["Write a failing test for archived accounts", "1 min 4 s"], ["Include accounts archived during the period", "52 s"], ["Add the Archived on column", "41 s"], ["Run the report tests", "12 s"]];
      const running = state === "working" || state === "question" ? 2 : state === "approval" ? 4 : -1;
      const done = state === "ready" ? all.length : state === "stopped" ? 1 : running;
      return all.map(([step, took], at) => ({ step, status: at < done ? "completed" : at === running ? "inProgress" : "pending", took: at < done ? took : null }));
    }
    const plan = adoptedTask(context) && adoptedBuilding() ? [["Read the approved Plan and " + adoptedTask(context).file, "40 s"], ["Write slices 1 and 2", "1 min 18 s"], ["Write slices 3 and 4", null], ["Start the build", null]] : adoptedTask(context) ? [["Read " + adoptedTask(context).file + " and the code it names", "1 min 4 s"], ["Map its acceptance points to Done means", "52 s"], ["Write the Plan with a source line for each point", null], ["Validate the Plan", null]] : [["Read the gateway and the ledger write path", "1 min 2 s"], ["Follow one request through retry and replay", "48 s"], ["Draw the request in the Plan’s diagram", null], ["Validate the Plan", null]];
    const running = state === "working" || state === "approval" ? 2 : -1;
    const done = state === "ready" ? plan.length : running === -1 ? 1 : running;
    return plan.map(([step, took], at) => ({ step, status: at < done ? "completed" : at === running ? "inProgress" : "pending", took: at < done ? took || "35 s" : null }));
  }
  const questionsOf = (item) => item.questions || [{ header: "Question", question: item.text, options: item.options.map((label) => ({ label })) }];

  /* A task started from an existing plan (existing-plan.jsx sets QL.data.task.adopted): the planner maps the person's plan,
     or the build session writes the Outline from it. Read at render time; every other task keeps its own fixture. */
  const adoptedTask = (context) => context === "task" && QL.data && QL.data.task && QL.data.task.adopted ? QL.data.task.adopted : null;
  const adoptedBuilding = () => { const app = window.__qlApp || {}; return !!((app.s && app.s.run && app.s.run.phase === "building") || ["outline", "implement", "verify", "review"].includes(app.v && app.v.stage)); };
  function adoptedSessionOf(agentId, state, adopted) {
    const app = window.__qlApp || {};
    const building = adoptedBuilding();
    if (building) {
      const turn = { id: "adopted-build", you: "Implement the approved task " + QL.data.task.slug + ".", at: "14:31", took: null, items: [
        { kind: "think", secs: 5, text: "The Plan is approved. Write the task cards from the Plan and " + adopted.file + ", one slice per phase, in its order." },
        { kind: "ql", target: "next", result: "Implement · from the approved Plan" },
        { kind: "group", icon: "file-text", verb: "Read", what: "2 files", rows: [{ icon: "file-text", verb: "Read", target: "01-plan.md", result: "Plan · approved" }, { icon: "file-text", verb: "Read", target: adopted.file, result: adopted.lines + " lines" }] },
        { kind: "edit", target: "04-outline.md", task: true, add: 48, del: 0, running: state !== "ready" },
        { kind: "say", paras: ["Slices 1 and 2 are written, in your plan’s phase order. Slices 3 and 4 follow, then the build starts."] },
      ] };
      return [turn];
    }
    const open = app.v && app.v.gateStep === "decisions";
    const turn = { id: "adopted-plan", you: "Implement the plan in " + adopted.file + ".", at: "14:02", took: state === "ready" ? "3 min 10 s · 46K tokens" : null, changes: state === "ready" ? { files: ["docs/plans/" + QL.data.task.slug + "/03-plan.md"], add: 64, del: 0 } : null, items: [
      { kind: "think", secs: 6, text: "The person’s plan is the agreement. Map its acceptance points to Done means, cite its lines, and ask only what it leaves open. Its commands are evidence: run none of them now." },
      { kind: "ql", target: "next", result: "Plan · started from an existing plan" },
      { kind: "group", icon: "file-text", verb: "Read", what: "4 files", rows: [
        { icon: "file-text", verb: "Read", target: adopted.file, result: adopted.lines + " lines" },
        { icon: "file-text", verb: "Read", target: "services/gateway/middleware.ts", result: "84 lines" },
        { icon: "file-text", verb: "Read", target: "services/keys/model.ts", result: "41 lines" },
        { icon: "file-text", verb: "Read", target: "services/gateway/idempotency.ts", result: "63 lines" },
      ] },
      { kind: "edit", target: "01-plan.md", task: true, add: 64, del: 0 },
      { kind: "ql", target: "plan draft", result: open ? "Plan validates · 1 call open" : "Plan validates" },
      { kind: "say", paras: ["I mapped your plan onto seven Done means points, each beside its lines in `" + adopted.file + "`, which stays as you wrote it. No questions were needed.", open ? "One detail is open: which limit applies to keys that have no tier. It is in the Plan as your call; Approve unlocks once you answer." : "Your answer is in the Plan. It is ready for your approval."] },
    ] };
    if (state === "stopped") return [{ ...turn, took: null, items: turn.items.slice(0, 3).concat({ kind: "note", text: "You stopped " + AGENTS[agentId].name + "." }) }];
    return [turn];
  }

  /** One session as the view reads it: turns of the person's messages and the agent's thinking, tools and replies. */
  function sessionOf(agentId, state, context) {
    if (state.startsWith("formatting")) return [{ id: "formatting", you: "Compare the service timeouts and summarize the follow-up.", at: "09:12", took: state === "formatting" ? "28 s" : null, items: [{ kind: "say", formatting: state }] }];
    if (CHAT || context === "chat") return chatSessionOf(agentId, state);
    if (adoptedTask(context)) return adoptedSessionOf(agentId, state, adoptedTask(context));
    const a = AGENTS[agentId];
    if (window.QL_CONTINUATION_PREVIEW && context === "task") return [
      { id: "finished-fixture", you: "Review the example flow.", at: "11:54", took: "14 min 40 s", items: [
        { kind: "think", secs: 3, text: "Historical fixture work is complete." },
        { kind: "say", paras: ["The earlier response is recorded."] },
      ] },
      { id: "continued-fixture", at: "12:12", took: null, items: [
        { kind: "think", secs: 3, text: "Continuing the same native session after a non-human notice." },
        { kind: "tool", icon: "terminal", verb: "Running", target: "fixture operation", result: "working…", running: true },
      ] },
    ];
    if(FOOTER && context === "artifact") return [{id:"artifact-edit",you:"Simplify the account settings and show its empty and error states.",at:"14:21",took:null,items:[
      {kind:"think",secs:8,text:"Read the artifact components and their existing states before changing the layout."},
      {kind:"group",icon:"file-text",verb:"Read",what:"2 artifact files",rows:[{icon:"file-text",verb:"Read",target:"pages.jsx",result:"Read"},{icon:"file-text",verb:"Read",target:"model.css",result:"Read"}]},
      {kind:"say",paras:["I’m checking the account form before changing the layout. Explore is inspecting its empty and error states; I’ll use those findings for the next artifact revision."]}
    ]}];
    const turnA = {
      id: "a", you: "Plan the billing change with me.", at: "14:02", took: "1 min 52 s · 38K tokens",
      items: [
        { kind: "think", secs: 9, text: "**Evaluating memory search relevance**\n\nThe request touches the gateway, the event stream and invoicing. Read the `request-id` path first, then the ledger’s write path. Ask about rollout and ownership before writing the Plan." },
        { kind: "group", icon: "file-text", verb: "Read", what: "6 files", rows: READ_A.map(([path, result]) => ({ icon: "file-text", verb: "Read", target: path, result })) },
        { kind: "tool", icon: "search", verb: "Searched", target: "requestId in services/", result: "14 matches in 6 files", body: { label: "Matches", pre: "services/gateway/src/request-id.ts:12   const requestId = header ?? newId()\nservices/gateway/src/retry.ts:31        retry(request, { requestId })\nservices/events/src/producer.ts:44      send({ requestId, accountId, meter })\n… 11 more" } },
        { kind: "tool", icon: "list-plus", verb: "Added task", words: true, target: "Count each billable request once", result: "" },
        { kind: "tool", icon: "circle-play", verb: "Started task", words: true, target: "Count each billable request once", result: "" },
        { kind: "tool", icon: "terminal", verb: "Ran", target: "git log --oneline -5 -- services/gateway", result: "" },
        { kind: "sub", name: "codebase-locator", task: "Find where access logs are written and how long they are kept", result: "Done · 11 steps · 38 s", rows: [
          { icon: "search", verb: "Searched", target: "lifecycle in infra/", result: "3 matches" },
          { icon: "file-text", verb: "Read", target: "infra/logs/lifecycle.tf", result: "40 lines" },
        ], reply: "Access logs are kept for ninety days, then deleted (infra/logs/lifecycle.tf)." },
        { kind: "say", paras: ["I read the gateway, the event producer and invoicing. The request id in `services/gateway/src/request-id.ts` survives retries, so the meter can count each request once.", "Two choices need you before the Plan: how to roll out, and who owns late events."] },
        { kind: "ql", target: "question ask", result: "2 questions in the Plan", go: "discuss" },
      ],
    };
    const thinkB = { kind: "think", secs: 14, text: "The second opinion asked how a retried request and a replayed one avoid a double charge. Follow one request through a retry, an outage and the replay, then put the answer into the Plan’s diagram." };
    // The rows a session's own calls make with no result in words: a QualityLayer command, a tool of an MCP server, a task finished.
    const callsB = [
      { kind: "ql", target: "status" },
      { kind: "tool", icon: "plug", verb: "Called", name: "acme-docs · search", target: "idempotency keys", result: "" },
      { kind: "tool", icon: "circle-check", verb: "Finished task", words: true, target: "Count each billable request once", result: "" },
    ];
    const readB = { kind: "group", icon: "file-text", verb: "Read", what: "3 files", rows: READ_B.map(([path, result]) => ({ icon: "file-text", verb: "Read", target: path, result })) };
    const edit = { kind: "edit", target: "01-plan.md", task: true, add: 18, del: 4 };
    const validate = { kind: "ql", target: "plan draft", result: "Plan validates" };
    const reply = { kind: "say", paras: ["The diagram in `01-plan.md` now follows one request through retries, an outage and a replay."], list: ["Request IDs survive retries.", "The gateway never waits for Kafka.", "Live and replay use one ledger key in `services/ledger/write-once.ts`."], after: "Both findings are in the Plan, committed as `9ece81d`. It is ready for your approval." };
    const turnB = { id: "b", you: "Explain how retries and replay stay safe.", at: "14:21", took: "2 min 4 s · 41K tokens", changes: { files: ["docs/plans/usage-based-billing/01-plan.md"], add: 18, del: 4 }, items: [thinkB, readB, ...callsB, edit, validate, reply] };
    if (state === "working") return [turnA, { ...turnB, took: null, items: [thinkB, readB, ...callsB, { ...edit, running: true }] }];
    if (state === "approval") return [turnA, { ...turnB, took: null, items: [thinkB, readB, ...callsB, { kind: "ask", what: "command", command: "npm test -- ledger --runInBand" }] }];
    if (state === "question") return [turnA, { ...turnB, took: null, items: [thinkB, readB, ...callsB, { kind: "question", text: "Should the replay run before or after the meter ships?", options: ["Before: rebuild the ninety days first (Recommended)", "After: ship the meter, then rebuild", "Explain the difference"] }] }];
    if (state === "events") return [turnA,
      { kind: "divider", text: "Conversation compacted · 182K → 31K tokens" },
      { ...turnB, took: null, items: [thinkB, readB, ...callsB, edit, { kind: "error", text: "The model request failed: rate limit reached.", next: a.name + " tries again in 30 s." }, { kind: "unknown", text: "1 event this view doesn’t show yet" }] }];
    // A turn that timed out on a long conversation: a button for each command the App runs for this agent
    // (Compact types the agent's own /compact, which Cursor lacks; Start fresh for Claude Code, Codex and Pi), words for the rest.
    if (state === "tooLong") {
      const actions = [agentId !== "cursor" && query.get("native") !== "unverified" ? "compact" : null, ["claude", "codex", "pi"].includes(agentId) ? "fresh" : null].filter(Boolean);
      const fresh = agentId === "claude" ? "/clear" : "/new";
      const next = actions.length === 2 ? "Shorten this conversation or start fresh on the same task." : actions[0] === "fresh" ? "Type /compact to shorten this conversation, or start fresh on the same task." : actions[0] === "compact" ? "Shorten this conversation, or type " + fresh + " to start fresh on the same task." : "Type /compact to shorten this conversation, or " + fresh + " to start fresh on the same task.";
      return [turnA, { ...turnB, took: null, items: [thinkB, readB, ...callsB, { kind: "error", text: "Request timed out after 3 retries.", next, actions }] }];
    }
    if (state === "stopped") return [turnA, { ...turnB, took: null, items: [thinkB, readB, ...callsB, { kind: "note", text: "You stopped " + a.name + "." }] }];
    return [turnA, turnB];
  }

  /** The build continued in the App after running outside it: the same native conversation, resumed here, with one line where it moved. */
  function buildBackTurns(back) {
    const a = AGENTS[back.agent] || AGENTS.codex;
    const before = { id: "outside", you: "Using QualityLayer, implement the approved task " + QL.data.task.slug + ".", at: QL.fmt.at(44), took: "41 min · 2.1M tokens", changes: { files: ["services/invoicing/src/seat-lines.ts", "services/invoicing/test/seat-lines.test.ts"], add: 212, del: 38 }, items: [
      { kind: "ql", target: "next --task", result: "Task cards written · 11 slices" },
      { kind: "group", icon: "file-text", verb: "Edited", what: "6 files", rows: [{ icon: "file-text", verb: "Edited", target: "services/invoicing/src/seat-lines.ts", result: "+96 −12" }, { icon: "file-text", verb: "Edited", target: "services/invoicing/test/seat-lines.test.ts", result: "+71" }] },
      { kind: "say", paras: ["Slice 5, seat accounts, is committed. Slice 6, the Plan and limits page, is next."] },
    ] };
    const here = { id: "here", from: "QualityLayer", you: "Continue building where it stopped, at slice 6.", at: QL.fmt.at(1), took: null, items: [
      { kind: "ql", target: "next", result: "Slice 6 of 11" },
      { kind: "tool", icon: "file-text", verb: "Read", target: "apps/web/src/plan-limits/page.tsx", result: "188 lines", running: true },
    ] };
    return [before, { kind: "divider", icon: QL.ICON["run.app"], text: "Continued in the App · the same " + a.name + " conversation from " + (back.from || "your own agent") }, here];
  }

  function Disclosure({ open, onToggle, className, children, label, id }) {
    return <button type="button" className={className} aria-expanded={open} aria-controls={id} onClick={onToggle} aria-label={label}>{children}<Icon name="chevron-right" size={13} className={"cv-chev" + (open ? " open" : "")} /></button>;
  }

  function ToolRow({ row, nested }) {
    const [open, setOpen] = useState(false);
    const id = useRef("cv-t-" + Math.random().toString(36).slice(2)).current;
    const lead = row.running ? <Mark state="work" sm /> : row.failed ? <Mark state="stop" sm /> : <Icon name={row.icon} size={14} />;
    /* What the call was about, as the terminal shows it: a command or file in code; a task in its own words;
       a tool of the agent or of an MCP server by its name, then its main argument. */
    const target = row.words ? <span className="cv-what" title={row.target}>{row.target}</span>
      : row.name ? <span className="cv-what" title={row.name}><span className="cv-tn">{row.name}</span>{row.target ? <> <code>{row.target}</code></> : null}</span>
      : /\.[a-z0-9]{1,5}$/i.test(row.target) && !/\s/.test(row.target) && !row.ql ? <code title={row.target} className="cv-file"><QL.FileIcon path={row.target} size={12} />{row.target}</code> : <code title={row.command || row.target}>{row.target}</code>;
    const cls = "cv-tool" + (nested ? " nested" : "") + (row.ql ? " cv-ql" : "");
    if (!row.body) return <div className={cls}><span className="cv-ic">{lead}</span><b>{row.verb}</b>{target}<span className="cv-res">{row.result}</span><span className="cv-chev-space" /></div>;
    return <div className="cv-tool-wrap">
      <Disclosure open={open} onToggle={() => setOpen(!open)} className={cls} id={id}><span className="cv-ic">{lead}</span><b>{row.verb}</b>{target}<span className="cv-res">{row.result}</span></Disclosure>
      {open ? <div className="cv-body" id={id}><span className="cv-label">{row.body.label}</span><pre tabIndex={0}>{row.body.pre}</pre></div> : null}
    </div>;
  }

  function thinkingInline(text) {
    return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/).map((part, key) => {
      if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) return <code key={key}>{part.slice(1, -1)}</code>;
      if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) return <strong key={key}>{part.slice(2, -2)}</strong>;
      return part;
    });
  }
  /** File paths and commits in backticks become chips that open the file or the commit. */
  function rich(text, app) {
    return String(text).split(/(`[^`\n]+`)/).map((part, key) => {
      if (!(part.length > 2 && part.startsWith("`") && part.endsWith("`"))) return part;
      const t = part.slice(1, -1);
      if (/^[0-9a-f]{7,10}$/.test(t)) return <QL.CommitChip key={key} sha={t} onClick={() => app.toast("Opens commit " + t + " in Files › Changes")} />;
      if (/\.[a-z0-9]{1,5}$/i.test(t)) return <QL.FileChip key={key} path={t} onClick={() => t.endsWith(".md") ? app.openFile(t.split("/").pop()) : app.toast("Opens " + t + " in the file viewer")} />;
      return <code key={key}>{t}</code>;
    });
  }
  function FormattedAnswer({ app, mode }) {
    if (mode === "formattingCode") return <div className="cv-say cv-formatting" id="conversation-formatting" data-screen-label="Code arriving"><h3>Timeout regression</h3><p>I’m adding the boundary case.</p><pre className="cv-code" tabIndex={0}>{"const timeoutMs = 5_000\nawait send({ timeoutMs,"}</pre></div>;
    return <div className="cv-say cv-formatting" id="conversation-formatting" data-screen-label="Formatted conversation reply">
      <h3>Service timeouts</h3>
      <p>The shortest timeout is <strong>5 seconds</strong>.</p>
      <div className="cv-table-scroll" role="region" aria-label="Service timeouts table" tabIndex={0}>
        <table><thead><tr><th scope="col">Service</th><th scope="col">Timeout</th><th scope="col">Source</th></tr></thead><tbody>
          <tr><td>Gateway</td><td>5 s</td><td>{rich("`services/gateway/src/retry.ts`", app)}</td></tr>
          <tr><td>Worker</td><td>{mode === "formattingTable" ? "3" : "30 s"}</td><td>{mode === "formattingTable" ? null : rich("`services/events/src/producer.ts`", app)}</td></tr>
          {mode === "formattingTable" ? null : <tr><td>SDK</td><td>60 s</td><td>{rich("`services/invoicing/src/outbox.ts`", app)}</td></tr>}
        </tbody></table>
      </div>
      {mode === "formattingTable" ? null : <>
      <blockquote><p>Changing the retry budget also changes the time a person waits.</p></blockquote>
      <h4>Follow-up</h4>
      <ol start="3"><li>Keep the gateway limit.<ul><li>Add a regression for <em>slow responses</em>.</li></ul></li><li>Replace the <del>unbounded retry</del> with a bounded one.</li></ol>
      <ul className="cv-task-list"><li className="cv-task-item"><input type="checkbox" checked disabled aria-label="Read the current limits"/><div><p>Read the current limits</p></div></li><li className="cv-task-item"><input type="checkbox" disabled aria-label="Run the timeout regression"/><div><p>Run the timeout regression</p><p>Keep the slow-response boundary in the same check.</p></div></li></ul>
      <p><a href="https://example.com/reference" target="_blank" rel="noopener noreferrer">API reference</a> · <a href="https://example.com/diagram.png" target="_blank" rel="noopener noreferrer">Image: Architecture diagram</a></p>
      <pre className="cv-code" tabIndex={0}>{"const timeoutMs = 5_000\nawait send({ timeoutMs })"}</pre>
      <hr/>
      <p>{rich("The `timeoutMs` limit was added in `9ece81d`.", app)}</p>
      <p>{"<button onclick=\"run()\">Run</button>"}</p>
      </>}
    </div>;
  }
  function Item({ item, app, agent, setView }) {
    const a = AGENTS[agent];
    const thinking = thinkingPreference(app);
    const [open, setOpen] = useState(item.kind === "think" && thinking === "expanded");
    useEffect(()=>{if(item.kind === "think")setOpen(thinking === "expanded");},[thinking,item.kind]);
    const [deny, setDeny] = useState(null);
    const [answered, setAnswered] = useState(null);
    const [handed, setHanded] = useState(false);
    const asked = query.get("ask"), failing = query.get("handoff") === "failed", unasked = query.get("unasked");
    const id = useRef("cv-i-" + Math.random().toString(36).slice(2)).current;
    if (item.kind === "think" && (thinking === "hidden" || !String(item.text || "").trim())) return null;
    if (item.kind === "think") return <div className="cv-think">
      <Disclosure open={open} onToggle={() => setOpen(!open)} className="cv-think-h" id={id}><Icon name="brain" size={14}/>Thinking{item.secs !== undefined ? " · " + item.secs + " s" : ""}</Disclosure>
      {open ? <p id={id}>{thinkingInline(item.text)}</p> : null}
    </div>;
    if (item.kind === "group") return <div className="cv-group">
      <Disclosure open={open} onToggle={() => setOpen(!open)} className="cv-tool" id={id}><span className="cv-ic"><Icon name={item.icon} size={14} /></span><b>{item.verb}</b><span className="cv-what" title={typeof item.what === "string" ? item.what : undefined}>{item.what}</span><span className="cv-res">{item.rows.length} done</span></Disclosure>
      {open ? <div className="cv-nest" id={id}>{item.rows.map((row) => <ToolRow row={row} nested key={row.target} />)}</div> : null}
    </div>;
    if (item.kind === "tool") return <ToolRow row={item} />;
    if (item.kind === "sub") return <div className="cv-group" id={FOOTER && item.name === "Explore" ? "conversation-subagent" : undefined}>
      <Disclosure open={open} onToggle={() => setOpen(!open)} className="cv-tool" id={id}><span className="cv-ic"><Icon name="bot" size={14} /></span><b>Subagent</b><span className="cv-what" title={item.name + " · " + item.task}><code>{item.name}</code> · {item.task}</span><span className="cv-res">{item.result}</span></Disclosure>
      {open ? <div className="cv-nest" id={id}>{item.rows.map((row) => <ToolRow row={row} nested key={row.target} />)}<p className="cv-subsay">{item.reply}</p></div> : null}
    </div>;
    if (item.kind === "edit") return <div className="cv-group">
      <Disclosure open={open} onToggle={() => setOpen(!open)} className="cv-tool" id={id}><span className="cv-ic">{item.running ? <Mark state="work" sm /> : <Icon name="pencil-line" size={14} />}</span><b>{item.running ? "Editing" : "Edited"}</b><code title={item.target} className="cv-file"><QL.FileIcon path={item.target} size={12} />{item.target}</code><span className="cv-res">{item.running ? "writing…" : <><span className="cv-add">+{item.add}</span> <span className="cv-del">−{item.del}</span></>}</span></Disclosure>
      {item.task && !item.running ? <div className="cv-filenote"><Icon name="file-text" size={13} /><span>Task file · the Plan</span>·<button type="button" className="lnk" onClick={() => app.openFile(item.target)}>Open in Reader</button></div> : null}
      {open && !item.running ? <div className="cv-nest cv-diffwrap" id={id}>
        <div className="pw-diff cv-diff" role="group" aria-label={"Diff of " + item.target} tabIndex={0}>{DIFF.map(([kind, text, n], index) => <div className={"pw-ln " + kind} key={index}><span className="pw-no">{n == null ? "" : n}</span><span className="pw-tx">{kind === "add" ? "+ " : kind === "del" ? "− " : kind === "hunk" ? "" : "  "}{text}</span><span /></div>)}</div>
      </div> : null}
    </div>;
    // A QualityLayer step reads as its result in words; the command is the row's tooltip and its details.
    // With only a status to report (no words, a line count, "exit 0") it names its subcommand instead, as the
    // terminal does, and says nothing of an exit 0.
    if (item.kind === "ql" && (!item.result || /^(\d+ lines?|exit -?\d+|running in background)$/.test(item.result))) return <ToolRow row={{ql:true,icon:"list-checks",verb:"QualityLayer",target:item.target,command:"qualitylayer " + item.target,result:item.result === "exit 0" ? "" : item.result || "",body:{label:"Command",pre:"qualitylayer " + item.target}}}/>;
    if (item.kind === "ql") return <div className="cv-tool cv-ql" title={"qualitylayer " + item.target}><span className="cv-ic"><Icon name="list-checks" size={14} /></span><span className="cv-what cv-said">{item.target === "question ask" ? "Asked " : ""}{item.result}</span><span className="cv-res">{item.file ? <><QL.FileChip path={item.file} onClick={() => app.toast("Opens " + item.file + " in the Reader")} /></> : null}{item.go ? <><button type="button" className="lnk" onClick={() => app.go({ view: "task", step: item.go })}>Open the Plan</button></> : null}</span></div>;
    if (item.kind === "say" && item.formatting) return <FormattedAnswer app={app} mode={item.formatting}/>;
    if (item.kind === "say") return <div className="cv-say">{item.paras.map((p) => <p key={p}>{rich(p, app)}</p>)}{item.list ? <ul>{item.list.map((li) => <li key={li}>{rich(li, app)}</li>)}</ul> : null}{item.after ? <p>{rich(item.after, app)}</p> : null}</div>;
    if (item.kind === "note") return <p className="cv-note">{item.text}</p>;
    if (item.kind === "error") return <div className="cv-error" role="status"><Mark state="stop" sm /><div><b>{item.text}</b><span>{item.next}</span>{item.actions?.length ? <div className="cv-error-acts">{item.actions.includes("compact") ? <Btn sm onClick={()=>setState("ready")}>Compact</Btn> : null}{item.actions.includes("fresh") ? <Btn sm pri onClick={()=>setState("ready")}>Start fresh</Btn> : null}</div> : null}</div></div>;
    if (item.kind === "unknown") return <div className="cv-tool cv-unknown"><span className="cv-ic"><Icon name="braces" size={14} /></span><span className="cv-what">{item.text}</span><span className="cv-res"><button type="button" className="lnk" onClick={() => setView("terminal")}>Show in terminal</button></span></div>;
    if (item.kind === "question") {
      if (answered) return <p className="cv-note">Answered in the terminal · {answered}</p>;
      // Claude Code and Codex: the question waits in the panel above the message box; the log keeps one line where it was asked.
      if (PICKER_AGENTS.includes(agent)) { const n = questionsOf(item).length; return <p className="cv-note cv-asked"><Mark state="you" sm />{a.name} asks {n === 1 ? "a question" : n + " questions"} · answer it at the message box</p>; }
      return <section className="cv-ask" id="conversation-question" data-native-question-id={nativeQuestionId} data-screen-label="Agent asks" aria-label={a.name + " asks"}>
        <div className="cv-ask-tag"><Mark state="you" sm />{a.name} asks</div>
        <p className="cv-ask-q">{questionsOf(item)[0].question}</p>
        <ol className="cv-ask-options">{questionsOf(item)[0].options.map((option) => <li key={option.label}>{option.label}</li>)}</ol>
        <div className="cv-ask-actions"><Btn pri sm icon="square-terminal" onClick={() => setView("terminal")}>Answer in the terminal</Btn><span>{a.name} shows this choice in its own window.</span></div>
      </section>;
    }
    if (item.kind === "ask") {
      if (answered) return <p className="cv-note">{answered}</p>;
      // ?ask=edit names a file change, ?ask=cut a request too long to show; &handoff=failed keeps it when Open terminal fails.
      // &unasked=1: the agent would not ask in the terminal; &unasked=reviewer: Codex's Auto review decides without an answer.
      const prefix = item.command.split(" ").slice(0, 2).join(" ");
      const remembers = { claude: [asked === "edit" ? "Edit(services/**)" : prefix + ":*", "for this session"], opencode: [asked === "edit" ? "edit(services/**)" : prefix + " *", "always in this project"] }[agent];
      return <section className="cv-ask" id="conversation-approval" data-screen-label="Approval" aria-label={a.name + " needs approval"}>
        <div className="cv-ask-tag"><Mark state="you" sm />{a.name} wants to {asked === "edit" ? "edit a file" : "run a command"}</div>
        {asked === "cut" ? <p className="cv-ask-cut">This command is too long to show here. {unasked === "reviewer" ? "Deny it, or this session’s automatic reviewer decides." : unasked ? "This session would not ask you in the terminal, so you can only deny it." : "Read it in the terminal."}</p> : <pre className="cv-ask-cmd" tabIndex={0}>{asked === "edit" ? "services/ledger/src/write-once.ts" : item.command}</pre>}
        <span className="cv-ask-note">In <code>/Users/you/code/platform</code></span>
        {asked === "edit" ? <span>The change itself is not shown here.{unasked ? "" : " Read it in the terminal."}</span> : null}
        {deny !== null ? <form className="cv-deny" onSubmit={(event) => { event.preventDefault(); setAnswered("Denied by you" + (deny.trim() ? " · “" + deny.trim() + "”" : "")); window.__qlApp?.set({cvState:"working"}); }}>
          <label htmlFor="cv-deny-why">Tell {a.name} why <span>(optional)</span></label>
          <textarea id="cv-deny-why" rows={2} value={deny} onChange={(event) => setDeny(event.target.value)} autoFocus />
          <div className="cv-ask-actions"><Btn sm danger type="submit">Deny</Btn><Btn sm quiet onClick={() => setDeny(null)}>Back</Btn></div>
        </form> : <div className="cv-ask-actions">
          {asked === "cut" ? null : <Btn pri sm onClick={() => {setAnswered("Allowed by you · once");window.__qlApp?.set({cvState:"working"});}}>Allow</Btn>}
          {/* The rule the agent would remember, whole on its button; Codex names none, so it has no such button. */}
          {asked === "cut" || !remembers ? null : <Btn sm onClick={() => {setAnswered("Allowed by you · " + remembers[1]);window.__qlApp?.set({cvState:"working"});}}><span className="cv-ask-rule">Allow <code>{remembers[0]}</code> {remembers[1]}</span></Btn>}
          {!unasked && (asked === "cut" || asked === "edit") ? <Btn pri={asked === "cut"} sm icon="square-terminal" onClick={() => failing ? setHanded(true) : setView("terminal")}>Open terminal</Btn> : null}
          <Btn sm quiet onClick={() => setDeny("")}>Deny…</Btn>
          {handed ? <><span className="cv-ask-problem" role="alert">The terminal did not get this request. It didn’t go through.</span><Btn sm onClick={() => setHanded(true)}>Try again</Btn></> : null}
        </div>}
      </section>;
    }
    return null;
  }

  /* A finished turn folds its thinking and tool calls into one "Worked for" line; the answer, workflow
     events and anything that needs you stay open. A turn that changed files ends with what it changed. */
  const KEEP_OPEN = ["say", "ql", "error", "ask", "question", "note", "unknown"];
  function Turn({ turn, app, agent, setView, displayName, userName = "You" }) {
    const a = AGENTS[agent];
    const [workOpen, setWorkOpen] = useState(false);
    if (turn.kind === "divider") return <div className={"cv-divider" + (turn.icon ? " moved" : "")} role="separator"><Icon name={turn.icon || QL.ICON.compacted} size={13} /><span>{turn.text}</span></div>;
    const finished = !!turn.took;
    const work = finished ? turn.items.filter((item) => !KEEP_OPEN.includes(item.kind)) : [];
    const shown = finished ? turn.items.filter((item) => KEEP_OPEN.includes(item.kind)) : turn.items;
    return <section className="cv-turn" aria-label={"Turn at " + turn.at} data-turn={turn.id}>
      {turn.you ? <><div className="cv-meta">{turn.from || userName} · {turn.at}</div>{turn.ask && QL.SentContext ? <QL.SentContext ask={turn.ask} app={app} /> : <div className="cv-you">{turn.you}</div>}</> : null}
      {turn.items?.length ? <div className="cv-meta cv-agent">{displayName ? null : <QL.AgentMark agent={agent} size={12} />}{displayName || a.name}</div> : null}
      {finished && work.length ? <button type="button" className="cv-fold" aria-expanded={workOpen} onClick={() => setWorkOpen(!workOpen)}><span>Worked for {turn.took}</span><Icon name="chevron-right" size={13} className={"cv-chev" + (workOpen ? " open" : "")} /></button> : null}
      {finished && workOpen ? <div className="cv-fold-body">{work.map((item, index) => <Item item={item} app={app} agent={agent} setView={setView} key={"w" + index} />)}</div> : null}
      {shown.map((item, index) => <Item item={item} app={app} agent={agent} setView={setView} key={index} />)}
      {finished && turn.changes ? <div className="cv-changes"><Icon name="git-commit-horizontal" size={13} /><span>Changed {turn.changes.files.length === 1 ? "1 file" : turn.changes.files.length + " files"}</span><span className="cv-add">+{turn.changes.add}</span><span className="cv-del">−{turn.changes.del}</span>{turn.changes.files.slice(0, 2).map((f) => <QL.FileChip key={f} path={f} onClick={() => app.openFile(f.split("/").pop())} />)}<span className="sp" /><button type="button" className="lnk" onClick={() => app.toast("Opens this turn's changes in Files › Changes")}>View changes</button></div> : null}
    </section>;
  }

  /* What the footer's usage chip says for this session: on a plan the agent's tightest window, billed by use
     (an API key, a gateway) this session's estimated cost. The prototype's Usage control picks the billing; an agent
     outside it is on a plan when it reports limits, otherwise billed by use. Cursor and Antigravity report neither. */
  const SHORT_WINDOW = { "5 hours": "5 h", "This week": "Week", "This week · Fable": "Fable week" };
  function sessionUse(agent) {
    const s = (window.__qlApp && window.__qlApp.s) || {};
    const limits = QL.AgentFacts.LIMITS.agents.find((x) => x.agent === agent);
    const listed = QL.Usage ? QL.Usage.usageFor(s).agents.find((x) => x.key === agent) : null;
    const billing = s.cvBilling || (listed ? (listed.billing === "plan" ? "plan" : "key") : limits ? "plan" : "key");
    if (billing === "plan" && limits) { const w = QL.AgentFacts.tightest(limits); return { kind: "plan", w, ahead: w.left < w.even, word: (SHORT_WINDOW[w.label] || w.label) + " · " + (100-w.left) + " % used" }; }
    const cost = AGENTS[agent].cost;
    return cost ? { kind: "key", cost, word: cost } : null;
  }
  // The files this session's agent edited, as the record's edit and write calls name them; none until it edits one.
  const SESSION_CHANGES = { files: 5, add: 120, del: 30 };
  const sessionChanges = () => (((window.__qlApp && window.__qlApp.s) || {}).cvChanges === false || QL.sesFresh?.() ? null : adoptedTask("task") ? { files: 1, add: 64, del: 0 } : SESSION_CHANGES);

  function Usage({ agent, open, onClose, model, effort, section = "context" }) {
    const a = QL.sesFresh?.()?.agent === agent ? { ...AGENTS[agent], used: 18000 } : AGENTS[agent];
    const use = sessionUse(agent);
    const pct = Math.round((a.used / a.window) * 100);
    useEffect(()=>{if(!open)return;const frame=requestAnimationFrame(()=>{const target=document.querySelector('#conversation-usage [data-usage-section="'+section+'"]');target?.scrollIntoView({block:"nearest"});target?.focus({preventScroll:true});});return()=>cancelAnimationFrame(frame);},[open,section]);
    return <Popover open={open} onClose={onClose} className="cv-usage" align="right" style={{top:"auto",bottom:"calc(100% + 8px)"}}>
      <section id="conversation-usage" data-screen-label="Usage and context" aria-label="Usage and context">
        <h3 tabIndex={-1} data-usage-section="context" data-target={section === "context" ? "" : undefined}>Context window</h3>
        <div className={"cv-meter big" + (pct >= 80 ? " near" : "")} aria-hidden="true"><i style={{ width: pct + "%" }} /></div>
        <p className="cv-usage-line"><b>{pct} %</b> · {short(a.used)} of {short(a.window)} tokens{pct >= 80 ? <span className="cv-near"> · near the limit</span> : null}</p>
        <h3 tabIndex={-1} data-usage-section={use && use.kind === "plan" ? undefined : "usage"}>This session{use && use.kind === "plan" ? null : <QL.InfoHint text={"Read from " + a.record + ". It updates when the agent saves a message."} label="Where this comes from" />}</h3>
        <dl className="cv-usage-grid">
          <dt>Input</dt><dd>{a.tokens[0]}</dd>
          <dt>Output</dt><dd>{a.tokens[1]}</dd>
          <dt>Cache read</dt><dd>{a.tokens[2]}</dd>
          <dt>Cache write</dt><dd>{a.tokens[3]}</dd>
          <dt>Turns</dt><dd>14</dd>
          <dt>Time</dt><dd>38 min</dd>
        </dl>
        {/* Billed by use: this session's estimated cost. On a plan: its limits, and no dollar amount. */}
        {use && use.kind === "key" ? <div className="cv-usage-cost"><span>Cost</span><b>{use.word}</b>{QL.Usage ? <QL.Usage.Estimate /> : null}</div> : null}
        {!use ? <div className="cv-usage-cost"><span>Cost</span><small>Not priced · {a.name} reports tokens only</small></div> : null}
        {use && use.kind === "plan" ? <><h3 tabIndex={-1} data-usage-section="usage" data-target={section === "usage" ? "" : undefined}>Plan pacing · {a.name}<QL.InfoHint text={"Read from " + a.record + ". It updates when the agent saves a message."} label="Where this comes from" /></h3><div className="cv-usage-lim">{QL.AgentFacts.LIMITS.agents.find((x) => x.agent === agent).windows.map((w) => <QL.LimitBar key={w.label} w={w} tag />)}</div></> : null}
      </section>
    </Popover>;
  }

  const permissionKey = (app,agent) => QL.sesFresh?.()?.id || app?.s.run?.id || agent;
  QL.sessionPermissionOf = (app,agent) => {
    const modes=PERMS[agent] || [];
    const initial=modes.some(mode=>mode[0]===query.get("permission")) ? query.get("permission") : modes.some(mode=>mode[0]==="bypass") ? "bypass" : "own";
    const value=app?.s.sessionPermissions?.[permissionKey(app,agent)] || initial;
    return {value,label:(modes.find(mode=>mode[0]===value) || [value,"Agent settings"])[1]};
  };
  function Strip({ agent, state, usage, setUsage }) {
    // A Chat opened from New chat runs the model its card chose.
    const fresh = QL.sesFresh?.();
    const a = fresh && fresh.agent === agent ? { ...AGENTS[agent], model: fresh.model || AGENTS[agent].model, used: 18000 } : AGENTS[agent];
    const [unknownFields, setUnknownFields] = useState(query.get("unknown-fields") === "1");
    const [settingsOpen, setSettingsOpen] = useState(query.get("settings") === "open");
    const [settingsSection,setSettingsSection] = useState(query.get("settings-section") || "model");
    const [usageSection,setUsageSection] = useState(query.get("usage-section") || "context");
    const openSettings = section => {setUsage(false);setSettingsSection(section);setSettingsOpen(true);};
    const openUsage = section => {setSettingsOpen(false);setUsageSection(section);setUsage(true);};
    useEffect(()=>{if(!settingsOpen)return;const frame=requestAnimationFrame(()=>{const target=document.querySelector('#conversation-settings [data-settings-section="'+settingsSection+'"]');target?.scrollIntoView({block:"start"});target?.focus({preventScroll:true});});return()=>cancelAnimationFrame(frame);},[settingsOpen,settingsSection]);
    // Native observations drive both the label and draft; launch choices are fallback only.
    const launchModel = agent === "claude" && query.get("launch-model") === "sonnet" ? "Sonnet 5.6" : a.model;
    const observedModel = agent === "claude" && query.get("native-model") === "opus" ? "Opus 5.6" : a.model;
    const observedEffort = query.get("native-effort") || "high";
    const modelUnavailable = query.get("native-model") === "unknown";
    const effortUnavailable = query.get("native-effort") === "unknown";
    const initialModel = modelUnavailable ? "" : observedModel || launchModel;
    const initialEffort = effortUnavailable ? "" : observedEffort;
    const [applied, setApplied] = useState({ model: initialModel, effort: initialEffort });
    const [model, setModel] = useState(initialModel);
    const [effort, setEffort] = useState(initialEffort);
    const app=window.__qlApp;
    const initialPermission = QL.sessionPermissionOf(app,agent).value;
    const [permission,setPermission] = useState(initialPermission);
    const appliedPermission=QL.sessionPermissionOf(app,agent).value;
    const setAppliedPermission=value=>app?.set({sessionPermissions:{...app.s.sessionPermissions,[permissionKey(app,agent)]:value}});
    // A change asked while the session cannot restart yet (a turn is running, or subagents would end with the restart) is kept
    // as a request. The chips name its values with a clock; a request that failed keeps the running values and names the reason.
    const seeded = query.get("pending");
    const WAIT_WORDS = { turn: "after this turn", subagents: "after the subagents finish", record: "once the conversation has loaded" };
    const [queued,setQueued] = useState(seeded ? { model: initialModel, effort: "medium", permission: initialPermission, wait: seeded === "subagents" ? "subagents" : "turn", error: seeded === "failed" ? "The session stopped before this change; apply again when you want to resume" : "" } : null);
    const [bypassConfirm,setBypassConfirm] = useState(COMMANDS && query.get("permission") === "bypass");
    const variants = agent === "antigravity" ? QL.AgentFacts.modelsOf(agent).filter(item => !item.add) : null;
    const baseName = item => item.label.replace(/ \((Low|Medium|High|XHigh)\)$/, "");
    const levelsOf = name => ["low", "medium", "high", "xhigh"].filter(level =>
      variants?.some(item => baseName(item) === name && item.value.endsWith("-" + level)));
    const models = variants ? [...new Set(variants.map(baseName))] : modelNames(agent).length ? modelNames(agent) : [a.model];
    // An agent that takes ids of its own ends the list in an Add a model row; an id added joins the list for every picker.
    const takesAdded = QL.AgentFacts.takesAdded(agent);
    const [adding, setAdding] = useState(takesAdded && query.get("add") === "open");
    const perms = PERMS[agent] || [];
    const permOf = (id) => perms.find((p) => p[0] === id) || perms[0] || ["own", "Agent settings", ""];
    const hasEffort = variants ? levelsOf(model).length > 0 : agent !== "cursor";
    const use = sessionUse(agent);
    const changes = sessionChanges();
    const changed = model !== applied.model || effort !== applied.effort || permission !== appliedPermission;
    const canConfigure = state !== "watching" && state !== "loading";
    const nativePermissionChange = agent === "copilot" && permission !== appliedPermission && ["ask","allow-tools"].includes(permission);
    // Apply always saves the choice. A session at a turn boundary with no subagents restarts at once; any other waits and says for what.
    const helpers = FOOTER ? workerCount : 0;
    const restartsNow = state === "stopped" || (state === "ready" && !helpers);
    const canApply = changed && !nativePermissionChange && canConfigure;
    const mark = (section) => { const key = section === "perm" ? "permission" : section; return !queued || queued[key] === (key === "permission" ? appliedPermission : applied[key]) ? null : queued.error ? "failed" : "pending"; };
    const noteOf = (kind) => kind === "failed" ? queued.error : kind === "pending" ? "Applies " + WAIT_WORDS[queued.wait] : "";
    const shown = queued && !queued.error ? queued : { model: applied.model, effort: applied.effort, permission: appliedPermission };
    const readOnlyNote = "This window can only watch the session";
    /* One chip: a button that opens the sheet, or plain text where the settings cannot be changed here. A queued value shows a clock (or the alert of a failure) in place of the chevron. */
    const pick = ({ field, section, text, icon, className = "", title, expanded }) => {
      const kind = mark(section), note = noteOf(kind);
      if (!canConfigure) return <span className={"cv-pick cv-pick-static " + className} title={readOnlyNote}><span className="sr-only">{field} </span>{icon}<span>{text}</span></span>;
      return <button type="button" className={"cv-pick " + className} data-mark={kind || undefined} title={note || title} aria-label={field + " " + text + (note ? " · " + note.charAt(0).toLowerCase() + note.slice(1) : "") + " · change"} aria-expanded={expanded} aria-haspopup="dialog" onClick={() => openSettings(section)}>{icon}<span>{text}</span><Icon name={kind === "failed" ? "circle-alert" : kind ? "clock" : "chevron-down"} size={12} /></button>;
    };
    const pct = Math.round((a.used / a.window) * 100);
    const word = FOOTER && query.get("workers") === "incomplete" && !["loading","stopped"].includes(state) ? ["work","Working · 2:04"] : FOOTER && ["ready","working"].includes(state) && workerCount ? ["work",workerCount+" subagent"+(workerCount === 1 ? "" : "s")+" · 2:04"] : { ready: ["open", "Ready"], working: ["work", "Working · 48 s"], approval: ["you", "Needs your approval"], question: ["you", "Asks you"], events: ["work", "Retrying"], watching: ["work", "Working · watching"], stopped: ["stop", "Stopped"], loading: ["wait", "Connecting"] }[state];
    const whoRef = useRef(null);
    const [roomAbove, setRoomAbove] = useState(undefined);
    useEffect(() => {
      if (!settingsOpen) return;
      // The room between the window's top and the sheet's bottom edge (8px above the pickers), less a 12px margin.
      const measure = () => { const r = whoRef.current && whoRef.current.getBoundingClientRect(); if (r) setRoomAbove(Math.max(220, Math.round(r.top - 20))); };
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(document.body);
      if (whoRef.current && whoRef.current.closest(".cv")) observer.observe(whoRef.current.closest(".cv"));
      window.addEventListener("resize", measure);
      return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
    }, [settingsOpen]);
    /* The chips fold to the footer's measured width, never by a fixed breakpoint, so the pickers and the ring keep one
       line: 0 everything · 1 without the +/− counts · 2 files as icon and number · 3 usage as its icon · 4 no files chip ·
       5 no usage chip (the ring's popover still holds it). Only past 5 does the model name truncate, as before. */
    const clusterRef = useRef(null), measureRef = useRef(null);
    const [fold, setFold] = useState(0);
    useLayoutEffect(() => {
      const foot = whoRef.current && whoRef.current.closest(".cv-footer-meta");
      if (!foot) return;
      const run = () => {
        const m = measureRef.current, picks = whoRef.current && whoRef.current.querySelector(".cv-picks");
        if (!m || !picks) return;
        const width = (el) => (el ? el.getBoundingClientRect().width : 0);
        const chip = (k) => width(m.querySelector('[data-m="' + k + '"]'));
        const label = picks.querySelector(".cv-pick-model span");
        // The pickers' own width with their margins and gaps, plus whatever the model name is clipping; less the row's -7px start.
        const outer = (el) => { const s = getComputedStyle(el); return width(el) + parseFloat(s.marginLeft) + parseFloat(s.marginRight); };
        const kids = [...picks.children];
        const picksW = kids.reduce((n, el) => n + outer(el), 0) + parseFloat(getComputedStyle(picks).columnGap || 0) * Math.max(0, kids.length - 1) + (label ? label.scrollWidth - label.clientWidth : 0) - 7;
        const ring = width(foot.querySelector(".cv-ctx")), stateW = width(foot.querySelector(".cv-state"));
        const cs = getComputedStyle(foot);
        const room = foot.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        const gaps = parseFloat(cs.columnGap || 4) * (stateW ? 2 : 1);
        const forms = [["files-0", "use-0"], ["files-1", "use-0"], ["files-2", "use-0"], ["files-2", "use-1"], [null, "use-1"], [null, null]];
        // A chip adds its width and the cluster's 2px gap; 8px stays free so the row never touches.
        let at = forms.findIndex(([f, u]) => picksW + stateW + ring + gaps + (f ? chip(f) + 2 : 0) + (u ? chip(u) + 2 : 0) + 8 <= room);
        if (at < 0) at = forms.length - 1;
        setFold((v) => (v === at ? v : at));
      };
      run();
      const observer = new ResizeObserver(run);
      observer.observe(foot);
      // The ring drops its word below some widths; its new width re-runs the fold.
      const ringEl = foot.querySelector(".cv-ctx");
      if (ringEl) observer.observe(ringEl);
      return () => observer.disconnect();
    }, [agent, state, applied.model, applied.effort, appliedPermission, queued && queued.effort, queued && queued.error, !!changes, use && use.word]);
    return <div className="cv-strip">
      <span className="cv-who" data-pop-anchor ref={whoRef}>
        {/* Three pickers with their icons, each opening the session settings below. */}
        <span className="cv-picks" role="group" aria-label="Session settings">
          {pick({ field: "Model", section: "model", className: "cv-pick-model", expanded: settingsOpen && canConfigure, icon: <QL.AgentMark agent={agent} size={13} />, text: shown.model || "Model unavailable" })}
          {(variants ? levelsOf(shown.model).length > 0 : hasEffort) ? <span className="cv-pick-group"><span className="cv-pick-sep" aria-hidden="true" />
          {pick({ field: "Effort", section: "effort", icon: <Icon name={EFFORT_ICON[shown.effort] || "signal"} size={13} />, text: shown.effort ? (shown.effort === "xhigh" ? "Extra high" : shown.effort[0].toUpperCase() + shown.effort.slice(1)) : "Effort unavailable" })}</span> : null}
          {perms.length ? <span className="cv-pick-group"><span className="cv-pick-sep" aria-hidden="true" />{pick({ field: "Permissions", section: "perm", className: shown.permission === "bypass" ? "bypass" : "", title: permOf(shown.permission)[2], icon: <Icon name={PERM_ICON[shown.permission] || "sliders-horizontal"} size={13} />, text: permOf(shown.permission)[1] })}</span> : null}
        </span>
        {/* The sheet grows up from the footer: its height is the room above the anchor, the body scrolls and Apply stays in view. */}
        <Popover open={settingsOpen && canConfigure} onClose={() => setSettingsOpen(false)} className="cv-session-settings" align="left" label="Session settings" style={{top:"auto",bottom:"calc(100% + 8px)",maxHeight:roomAbove}}>
          <section id="conversation-settings" data-observed-model={observedModel} data-launch-model={launchModel} data-screen-label="Conversation session settings" aria-label="Session settings">
            <h3><QL.AgentMark agent={agent} size={14} />Session settings · {a.name}</h3>
            {queued ? <p role={queued.error ? "alert" : "status"} className="cv-set-note">{queued.error || "Changes saved · applies " + WAIT_WORDS[queued.wait]}</p> : null}
            <div className="cv-set-h" tabIndex={-1} data-settings-section="model">Model</div>
            <div className="cv-model-list" role="radiogroup" aria-label="Session model">{models.map((value) => <button type="button" role="radio" aria-checked={model === value} key={value} className="cv-model-row" onClick={() => { setModel(value); if (variants && !levelsOf(value).includes(effort)) setEffort(levelsOf(value).includes("high") ? "high" : levelsOf(value)[0] || ""); setAdding(false); }}><span className="cv-model-name">{value}</span>{model === value ? <Icon name="check" size={14} /> : <span />}</button>)}{takesAdded ? <button type="button" className="cv-model-row cv-model-add" aria-expanded={adding} onClick={() => setAdding(!adding)}><span className="cv-model-name"><span className="cv-model-ic"><Icon name="plus" size={13} /></span>{QL.AgentFacts.ADD_MODEL}</span><span /></button> : null}</div>
            {adding ? <QL.AddModelField agent={agent} onCancel={() => setAdding(false)} onUse={(id) => { QL.AgentFacts.addModel(agent, id); setModel(id); setAdding(false); }} /> : null}
            {hasEffort ? <><div className="cv-set-h" tabIndex={-1} data-settings-section="effort">Effort · {effort === "xhigh" ? "Extra high" : effort ? effort[0].toUpperCase() + effort.slice(1) : "Default"}</div>
            <span className="seg" role="radiogroup" aria-label="Session effort">{(variants ? levelsOf(model) : ["low", "medium", "high", "xhigh"].concat(agent === "claude" ? ["max"] : [])).map(value => { const word = value === "xhigh" ? "Extra high" : value[0].toUpperCase() + value.slice(1); return <button key={value} type="button" role="radio" aria-checked={effort === value} aria-label={word} title={word} className={effort === value ? "on" : ""} onClick={() => setEffort(value)}><Icon name={EFFORT_ICON[value]} size={13} className="seg-ic" /></button>; })}</span></> : <p className="cv-set-note">Cursor sets the effort through the model you choose.</p>}
            <div className="cv-set-h" tabIndex={-1} data-settings-section="perm">Permissions</div>
            {nativePermissionChange ? <p className="cv-set-note">Change this existing Copilot session with <code>/permissions</code> in Terminal first. This model does not simulate the native menu; the source-backed Conversation preview covers its response.</p> : null}
            {!perms.length ? <p>Pi has no built-in permission mode. Extension controls stay in Terminal.</p> : <div className="cv-perm-list" role="radiogroup" aria-label="Session permissions">{perms.map(([value, label, hint]) => <button type="button" role="radio" aria-checked={permission === value} key={value} title={hint} className={"cv-perm-row" + (value === "bypass" ? " bypass" : "")} onClick={() => value === "bypass" ? setBypassConfirm(true) : setPermission(value)}><Icon name={PERM_ICON[value]} size={15} className="cv-perm-ic" /><span><b>{label}</b>{value === "bypass" ? <small>Asks you to confirm</small> : null}</span>{permission === value ? <Icon name="check" size={14} /> : <span />}</button>)}</div>}
            {bypassConfirm && perms.some((p) => p[0] === "bypass") ? <div className="cv-permission-confirm" ref={(node)=>{if(node)requestAnimationFrame(()=>node.scrollIntoView({block:"nearest",behavior:"smooth"}));}}><b>Bypass agent permission checks?</b><p>The agent can read, edit and run commands without its approval prompts. QualityLayer’s Plan and Review approvals still apply.</p><Btn sm onClick={()=>setBypassConfirm(false)}>Cancel</Btn><Btn sm onClick={()=>{setPermission("bypass");setBypassConfirm(false);}}>Use Bypass for this session</Btn></div> : null}
            {unknownFields ? <section className="cv-native-confirm"><b>Confirm the session choices</b><p>The latest native model and effort could not be verified. Confirm these displayed choices before restarting; the previous session stays running until then.</p><Btn sm pri onClick={()=>{setUnknownFields(false);setSettingsOpen(false);}}>Use {model} · {effort}</Btn></section> : null}
            <div className="cv-set-apply"><Btn sm pri data-apply-fields={[model !== applied.model ? "model" : null,effort !== applied.effort ? "effort" : null,permission !== appliedPermission ? "perm" : null].filter(Boolean).join(",")} disabled={!canApply} onClick={() => { if (restartsNow) { setApplied({ model, effort }); setAppliedPermission(permission); setQueued(null); } else setQueued({ model, effort, permission, wait: helpers && state === "ready" ? "subagents" : "turn", error: "" }); setSettingsOpen(false); }}>Apply and continue</Btn>{(() => { const wait = helpers && state !== "stopped" ? "Applies after the active subagents finish; restarting would end them." : state !== "ready" && state !== "stopped" ? "Applies when the agent finishes this turn." : null; return <span className="cv-set-when" title={wait || "Restarts " + a.name + " and resumes this conversation."}>{wait ? (helpers ? "After the subagents" : "After this turn") : "Restarts and resumes"}</span>; })()}</div>
          </section>
        </Popover>
      </span>
      {["watching", "loading", "events"].includes(state) ? <span className={"cv-state " + word[0]}><Mark state={word[0]} sm />{word[1]}</span> : null}
      {state !== "loading" ? <span className="cv-ctx-anchor" data-pop-anchor ref={clusterRef} onClickCapture={event=>{if(event.target.closest?.(".cv-use"))setUsageSection("usage");}}>
        {changes && fold < 4 ? <button type="button" className="cv-chip cv-files" title={"Changed in this session: " + changes.files + " files, +" + changes.add + " −" + changes.del + " · open the changes"} aria-label={changes.files + " files changed in this session, " + changes.add + " lines added, " + changes.del + " removed · open the changes"} onClick={() => (QL.openWorkspace && window.__qlApp ? QL.openWorkspace(window.__qlApp) : null)}><Icon name={QL.ICON["usage.files"]} size={14} /><span>{fold < 2 ? changes.files + " files" : changes.files}</span>{fold === 0 ? <><span className="cv-add">+{changes.add}</span><span className="cv-del">−{changes.del}</span></> : null}</button> : null}
        {use && fold < 5 ? <button type="button" className={"cv-chip cv-use" + (use.ahead ? " ahead" : "")} aria-expanded={usage} aria-haspopup="dialog" title={use.kind === "plan" ? "Plan limit: " + use.w.label.toLowerCase() + " · " + (100-use.w.left) + " % used · resets in " + use.w.reset + (use.ahead ? " · ahead of an even pace" : "") : "This session, " + use.cost + " · estimated at list prices"} aria-label={(use.kind === "plan" ? use.w.label + ", " + (100-use.w.left) + " percent used" + (use.ahead ? ", ahead of pace" : "") : "This session " + use.cost + ", estimate") + " · usage details"} onClick={() => { setSettingsOpen(false); setUsage(!usage); }}><Icon name={use.kind === "plan" ? QL.ICON["billing.plan"] : QL.ICON["usage.cost"]} size={14} />{fold < 3 ? <span>{use.word}</span> : null}</button> : null}
        <button type="button" className="cv-ctx" aria-expanded={usage} aria-haspopup="dialog" onClick={() => openUsage("context")} aria-label={"Context " + pct + " percent used · usage details"}>
          <svg className={"cv-ring" + (pct >= 80 ? " near" : "")} viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" /><circle cx="8" cy="8" r="6" className="cv-ring-on" strokeDasharray={(37.7 * pct / 100).toFixed(1) + " 37.7"} transform="rotate(-90 8 8)" /></svg>
          <span className="cv-ctx-n">{pct} %<span className="cv-wide"> context</span><span className="cv-ctx-tokens"> · {short(a.used)}</span></span>
        </button>
        <Usage agent={agent} open={usage} onClose={() => setUsage(false)} model={applied.model} effort={applied.effort} section={usageSection} />
      </span> : null}
      {/* Every form the two chips can take, drawn out of sight so the fold can be chosen from their real widths. */}
      <span className="cv-chip-measure" aria-hidden="true" ref={measureRef}>
        {changes ? <><span className="cv-chip" data-m="files-0"><Icon name="file-diff" size={14} /><span>{changes.files} files</span><span className="cv-add">+{changes.add}</span><span className="cv-del">−{changes.del}</span></span><span className="cv-chip" data-m="files-1"><Icon name="file-diff" size={14} /><span>{changes.files} files</span></span><span className="cv-chip" data-m="files-2"><Icon name="file-diff" size={14} /><span>{changes.files}</span></span></> : null}
        {use ? <><span className="cv-chip" data-m="use-0"><Icon name="gauge" size={14} /><span>{use.word}</span></span><span className="cv-chip" data-m="use-1"><Icon name="gauge" size={14} /></span></> : null}
      </span>
    </div>;
  }

  /** The integrated model's Agent sidebar follows the moment: a helper row and Interrupt only while the moment's agent is working, so the planner at Plan ready, or a finished build at Review, has its last line and an idle composer. Pages that name their own state (?state=, ?workers=) keep it. */
  function momentIdle() {
    if (PRESET.state || query.has("workers")) return false;
    const app = window.__qlApp, moment = app && QL.data.moments.find((m) => m.id === app.s.moment);
    return !!moment && !!moment.agent && moment.agent.state !== "working";
  }
  function workersFor(context) {
    if (momentIdle()) return [];
    if (window.QL_CONVERSATION_PREVIEW?.state?.startsWith("formatting")) return [];
    if(query.get("workers") === "none" || CHAT || context === "chat" || adoptedTask(context))return [];
    const task = context === "artifact" ? "Inspect the account form’s empty and error states" : "Trace request IDs through retries and replay into the ledger";
    const activity = context === "artifact" ? "Reading account form states" : "Checking replay deduplication";
    const count = query.get("workers") === "many" ? 5 : 1;
    // Several helpers of one role differ only by their task.
    const tasks = context === "artifact" ? [task, "Compare the account form with Settings › Team", "Check the empty states in dark mode", "List the copy that still says ‘workspace’", "Find every page that links to Account"] : [task, "Find where webhook retries are scheduled", "Check how the ledger rejects duplicate events", "List the tests that cover replay", "Read the incident notes on double charges"];
    const activities = [activity, "Reading services/webhooks/retry.ts", "Running the ledger tests", "Searching tests for replay", "Reading docs/incidents"];
    return Array.from({length:count},(_,index)=>({id:"worker-"+index,callId:"explore-call-"+index,name:"Explore",task:tasks[index],activity:activities[index],elapsed:index ? "38 s" : "1 min 12 s",tokens:index ? "12K tokens" : "140K tokens",model:"Opus 5.6"}));
  }

  function ActiveWorkers({state,context,onOpen}) {
    const [all,setAll]=useState(false);
    const workers=workersFor(context);
    if(!FOOTER || !workers.length || ["loading","stopped"].includes(state))return null;
    return <section className="cv-workers" aria-label="Active subagents">
      {(all ? workers : workers.slice(0,3)).map(worker=><button type="button" className="cv-worker-row" key={worker.id} aria-label={"Open "+worker.name+" conversation: "+(worker.task || worker.activity)} title={[worker.task,worker.activity,worker.elapsed,worker.tokens].filter(Boolean).join(" · ")} onClick={()=>onOpen(worker)}><Mark state="work" sm/>{/* The task tells helpers of one role apart; the role and live step sit beneath it. */}<span className="cv-worker-text"><b>{worker.task || worker.name}</b><span className="cv-worker-activity">{worker.task ? worker.name+" · " : ""}{worker.activity}</span></span><span className="cv-worker-tokens">{worker.tokens}</span><span className="cv-worker-time">{worker.elapsed}</span><Icon name="chevron-right" size={13}/></button>)}
      {workers.length>3 ? <button type="button" className="lnk cv-workers-more" onClick={()=>setAll(!all)}>{all ? "Show fewer" : "Show all "+workers.length+" subagents"}</button> : null}
      {query.get("workers") === "incomplete" ? <p className="cv-note">Some worker activity is unavailable. Open Terminal for the full session.</p> : null}
    </section>;
  }

  const commandSkills = [
    ["impeccable", "Shape, review and polish a product interface"],
    ["ql-workflow", "Plan, implement, verify or continue a QualityLayer task"],
    ["ql-artifact", "Create, edit and review diagrams, pages and other artifacts"],
    ["release-notes", "Draft release notes from the changes in this repository"],
  ];
  const skillToken = (agent,name)=>agent === "codex" ? "$"+name : agent === "pi" ? "/skill:"+name : agent === "opencode" ? "@"+name : "/"+name;
  // As Conversation.tsx offers them: Compact and a fresh conversation are native commands, so a session whose commands are not verified shows both
  // off with the App's reason (the demo's sessions); ?native=verified draws a session that supports them. A running turn blocks both.
  const NATIVE_OFF = "Use Terminal for this session’s native commands.";
  const nativeOff = (entry, busy) => ["compact","new"].includes(entry.action) && (busy || query.get("native") !== "verified");
  const nativeWhy = (entry, busy) => busy ? "Available after the active turn and subagents finish" : NATIVE_OFF;
  function commandEntries(agent) {
    return [
      {id:"compact",token:"/compact",name:"Compact conversation",description:"Summarize older messages; keep this session",action:"compact"},
      {id:"new",token:agent === "claude" ? "/clear" : "/new",name:"Start a fresh conversation",description:"Keep this task and the previous conversation",action:"new"},
      {id:"context",token:"/context",name:"Context and usage",description:"See this conversation’s available usage details",action:"usage"},
      ...commandSkills.map(([name,description])=>({id:"skill-"+name,token:skillToken(agent,name),name,description,action:"skill"})),
      {id:"terminal",token:"Terminal",name:"More agent commands",description:"Login, settings, session trees and other native controls",action:"terminal"},
    ];
  }
  function CommandMenu({agent,text,selected,pick,busy}) {
    const [partial,setPartial]=useState(query.get("commands") === "partial");
    const dollar = text.startsWith("$");
    const needle=text.replace(/^[/@$]/,"").replace(/^skill:/,"").toLowerCase();
    const entries=commandEntries(agent).filter(entry=>(!dollar || entry.action === "skill") && (!needle || [entry.name,entry.token,entry.description].join(" ").toLowerCase().includes(needle)));
    return <div className="cv-command-menu" id="conversation-commands" role="listbox" aria-label="Commands and skills">
      <div className="cv-command-heading">{dollar ? "Skills" : "Commands and skills"}<span>{AGENTS[agent].name}</span></div>
      <div className="cv-command-list">{entries.length ? entries.map((entry,index)=>{
        const unavailable=nativeOff(entry,busy);
        return <button type="button" id={"cv-command-"+index} role="option" aria-selected={selected===index} aria-disabled={unavailable} key={entry.id} onMouseDown={event=>event.preventDefault()} onClick={()=>!unavailable && pick(entry)}>
          <code title={entry.token}>{entry.token}</code><span><b>{entry.name}</b><small>{unavailable ? nativeWhy(entry,busy) : entry.description}</small></span>{entry.action === "terminal" ? <Icon name="arrow-up-right" size={13}/> : null}
        </button>;
      }) : <p className="cv-command-empty">No matching commands or skills.</p>}</div>
      {partial ? <p className="cv-command-partial">Some plugin skills could not be read. <button type="button" className="lnk" onClick={()=>setPartial(false)}>Refresh</button> or <button type="button" className="lnk" onClick={()=>pick({action:"terminal"})}>open Terminal</button>.</p> : null}
      <div className="cv-command-hint">↑ ↓ choose · Enter insert or open · Esc close</div>
    </div>;
  }

  /* The agent's own question (Claude Code's AskUserQuestion, Codex's request_user_input) above the message box,
     one question at a time. A choice is a click or its number key; typing in the message box answers the current
     question in your own words. Claude batches the final answers; Codex submits each native question.
     Answer in the terminal stays available, and the agent's own window shows the same question. */
  function QuestionPanel({ agent, questions, nativeQuestionId, questionKey, api, onSend, onReady, onShowTerminal }) {
    const a = AGENTS[agent];
    const [at, setAt] = useState(NATIVE_ANSWERS.get(questionKey)?.at ?? Math.min(Number(query.get("question")) || 0, questions.length - 1));
    const [picks, setPicks] = useState(() => NATIVE_ANSWERS.get(questionKey)?.picks || (query.get("question") ? { 0: ["Archived during the period"] } : {}));
    const [folded, setFolded] = useState(false);
    const [submitted, setSubmitted] = useState(NATIVE_ANSWERS.get(questionKey)?.submitted || []);
    const [phase,setPhase] = useState(NATIVE_ANSWERS.get(questionKey)?.phase || query.get("question-state") || "ready");
    useEffect(()=>{NATIVE_ANSWERS.set(questionKey,{at,picks,phase,submitted});},[questionKey,at,picks,phase,submitted]);
    const advance = useRef(null);
    const q = questions[at], multi = !!q.multiSelect, last = at === questions.length - 1;
    const answerIn = (all, i) => { const p = all[i]; return !p ? null : p.own ? "“" + p.own + "”" : p.choices?.length ? p.choices.join(", ") : p.files?.length ? p.files.map(file=>file.name).join(", ") : p.length ? p.join(", ") : null; };
    const answerOf = (i) => answerIn(picks, i);
    const choose = (label) => {
      if (phase !== "ready") return;
      clearTimeout(advance.current);
      if (multi) { const current=picks[at];const cur=Array.isArray(current) ? current : current?.choices || [];const choices=cur.includes(label) ? cur.filter(x=>x!==label) : cur.concat(label);setPicks({...picks,[at]:current && !Array.isArray(current) ? {...current,choices} : choices});return; }
      setPicks({ ...picks, [at]: picks[at] && !Array.isArray(picks[at]) ? {...picks[at],choices:[label]} : [label] });
      if (!last && agent !== "codex") setAt(at + 1);
    };
    // Submit in the message box: typed words answer the current question; blank uses the selected choice. The last Submit sends every answer.
    api.current = { submit: (draft) => {
      if (phase !== "ready" || draft.nativeQuestionId !== nativeQuestionId) return false;
      const current=picks[at];
      const answer={own:draft.text,files:draft.files,choices:Array.isArray(current) ? current : current?.choices || []};
      const all={...picks,[at]:answer};
      if (!answerIn(all,at)) return false;
      const submission={nativeQuestionId,answers:questions.flatMap((item,i)=>all[i] ? [{index:i,header:item.header,text:all[i].own || "",choices:Array.isArray(all[i]) ? all[i] : all[i].choices || [],files:all[i].files || []}] : [])};
      if (!onSend(submission,{complete:last,words:questions.map((item,i)=>item.header+": "+(answerIn(all,i) || "")).join(" · ")})) return false;
      setPicks(all);
      if (agent === "codex") setSubmitted(submitted.concat(at));
      if (!last) setAt(at+1);
      else if (agent === "codex") setPhase("submitted");
      return true;
    } };
    useEffect(() => { onReady(phase === "ready" && !!answerOf(at)); }, [at, picks, phase]);
    useEffect(() => {
      const key = (event) => {
        const t = event.target;
        if (folded || event.ctrlKey || event.metaKey || event.altKey || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) return;
        const n = Number.parseInt(event.key, 10);
        if (!n || n > q.options.length) return;
        event.preventDefault(); choose(q.options[n - 1].label);
      };
      document.addEventListener("keydown", key);
      return () => document.removeEventListener("keydown", key);
    }, [at, picks, folded]);
    useEffect(() => () => clearTimeout(advance.current), []);
    const picked = (label) => (Array.isArray(picks[at]) ? picks[at] : picks[at]?.choices || []).includes(label);
    // Attached to the top of the message box, as T3 Code draws it: the header word, the question, plain rows with their number.
    return <section className="cv-qp" id="conversation-question" data-native-question-id={nativeQuestionId} data-screen-label="Agent asks" aria-label={a.name + " asks"}>
      <header className="cv-qp-h">
        <span className="cv-qp-tag"><Mark state="you" sm />{q.header}</span>
        {agent !== "codex" && phase === "ready" && at > 0 ? <IconBtn icon="chevron-left" sm label="Back to the previous question" onClick={() => setAt(at - 1)} /> : null}
        {questions.length > 1 ? <span className="cv-qp-count">{at + 1} of {questions.length}</span> : null}
        {agent !== "codex" && phase === "ready" && !last && answerOf(at) ? <IconBtn icon="chevron-right" sm label="On to the next question" onClick={() => setAt(at + 1)} /> : null}
        {folded ? <span className="cv-qp-peek">{q.question}</span> : null}
        <span className="sp" />
        <IconBtn icon={QL.ICON["run.terminal"]} sm label={phase === "readonly" ? "Open Terminal" : "Answer in the terminal"} onClick={onShowTerminal} />
        <IconBtn icon={folded ? "chevron-up" : "chevron-down"} sm label={folded ? "Show the question" : "Hide the question"} onClick={() => setFolded(!folded)} />
      </header>
      {folded ? null : <>
        {submitted.length || phase === "submitted" ? <p role="status">Submitted to Codex · waiting for its confirmation.</p> : null}
        {phase === "confirmed" ? <p role="status">Answer confirmed.</p> : null}
        {phase === "sending" ? <p role="status">Sending your answer…</p> : null}
        {phase === "readonly" ? <p role="status">Read-only here. Take control to answer.</p> : null}
        {phase === "catching-up" ? <p role="status">Catching up with the conversation. Your choices are kept.</p> : null}
        {phase === "unsupported" ? <p role="status">This native question cannot be answered here. Use Terminal.</p> : null}
        {phase === "expired" ? <p role="status">This question expired. Your answer and files are kept. Open Terminal to inspect the current question.</p> : null}
        <p className="cv-qp-q" id={"cv-qp-q-" + at}>{q.question}</p>
        <div className="cv-qp-opts" role={multi ? "group" : "radiogroup"} aria-labelledby={"cv-qp-q-" + at}>
          {q.options.map((option, i) => <button type="button" key={option.label} role={multi ? "checkbox" : "radio"} aria-label={[option.label,option.description].filter(Boolean).join(" ")} disabled={phase !== "ready"} aria-checked={picked(option.label)} className={"cv-qp-opt" + (multi ? " multi" : "") + (picked(option.label) ? " on" : "")} onClick={() => choose(option.label)}>
            <span className="cv-qp-tick" aria-hidden="true">{picked(option.label) ? <Icon name="check" size={12} /> : null}</span>
            <span className="cv-qp-copy"><span className="cv-qp-label">{option.label.replace(/\(Recommended\)$/i, "").trimEnd()}</span>{/\(Recommended\)$/i.test(option.label) ? <span className="cv-qp-desc">Recommended</span> : null}{option.description ? <span className="cv-qp-desc">{option.description}</span> : null}</span>
            <span className="cv-qp-n" aria-hidden="true">{i + 1}</span>
          </button>)}
        </div>
        {at > 0 ? <ul className="cv-qp-answers" aria-label="Your answers so far">{questions.slice(0, at).map((item, i) => <li key={item.header}><button type="button" className="cv-qp-answer" onClick={() => setAt(i)}><span>{item.header}</span>{answerOf(i)}</button></li>)}</ul> : null}
        <p className="cv-qp-hint">{phase === "readonly" ? "This window can only watch the question." : multi ? "Pick one or more, then Submit." : "Click a choice or press its number."}{agent === "codex" ? " Codex closes an untouched question after about two minutes and asks again in the conversation." : ""}</p>
      </>}
    </section>;
  }

  /* The agent's task list, from its own record: one line above the message box with the current step and a count;
     open, every step with its state. Only what the agent reported is shown; nothing is inferred or approved here. */
  function TaskBar({ tasks }) {
    const [open, setOpen] = useState(query.get("tasks") === "open");
    const done = tasks.filter((t) => t.status === "completed").length;
    const current = tasks.find((t) => t.status === "inProgress") || tasks.find((t) => t.status === "pending");
    const WORD = { completed: "Done", inProgress: "Running", pending: "Pending" };
    return <section className={"cv-tasks" + (open ? " open" : "")} id="conversation-tasks" data-screen-label="Agent tasks" aria-label="The agent’s task list">
      <button type="button" className="cv-tasks-bar" aria-expanded={open} aria-controls="cv-tasks-list" onClick={() => setOpen(!open)}>
        <Icon name="list-checks" size={14} /><b>Tasks</b>
        <span className="cv-tasks-now">{current ? current.step : "All done"}</span>
        <span className="cv-tasks-count">{done} of {tasks.length}</span>
        <Icon name={open ? "chevron-down" : "chevron-up"} size={13} />
      </button>
      {open ? <ol className="cv-tasks-list" id="cv-tasks-list">{tasks.map((t) => <li key={t.step} className={t.status}>
        {t.status === "completed" ? <Icon name="check" size={13} className="cv-tasks-ic" /> : t.status === "inProgress" ? <Mark state="work" sm /> : <span className="cv-tasks-dot" aria-hidden="true" />}
        <span className="cv-tasks-step">{t.step}</span>
        <span className="cv-tasks-time">{WORD[t.status]}</span>
      </li>)}</ol> : null}
    </section>;
  }

  function Composer({ agent, state, setState, tools, context, onOpenWorker, onShowTerminal, onShowUsage, questions, tasks, nativeQuestionId, setup = false }) {
    // ?menu: the person opened /model in Terminal; every message waits for it (terminal-menu.ts).
    const menuOpen = new URLSearchParams(window.QL_PREVIEW_QUERY || location.search).has("menu");
    const a = AGENTS[agent];
    const nativePrompt=["question","approval"].includes(state);
    const appState=window.__qlApp?.s;
    const draftKey=JSON.stringify([location.origin,QL.data.task.project,context === "artifact" ? "artifact" : "task",context === "artifact" ? appState?.route.artifactName || appState?.route.artifactId : QL.data.task.slug]);
    const [text, setText] = useState(DRAFTS.get(draftKey)?.text || (COMMANDS && query.get("commands") ? agent === "codex" && query.get("commands") === "skills" ? "$" : "/" : ""));
    const [files, setFiles] = useState(DRAFTS.get(draftKey)?.files || (query.get("files") === "1" ? [{ name: "console.log", size: 24123 }, { name: "review-notes.pdf", size: 88640 }] : []));
    const [problem, setProblem] = useState("");
    const contextual = window.__qlApp?.s.contextualDraft;
    const [attached, setAttached] = useState(DRAFTS.get(draftKey)?.context || null);
    const [held, setHeld] = useState(DRAFTS.get(draftKey)?.held || null);
    const [answerDraft,setAnswerDraft] = useState(DRAFTS.get(draftKey)?.question || {nativeQuestionId,text:query.get("answer-files")==="1" ? "Keep archived accounts that were active during the period." : "",files:query.get("answer-files")==="1" ? [new File(["Archived account evidence for this native answer."],"answer-notes.txt",{type:"text/plain"})] : []});
    const answerText=answerDraft.nativeQuestionId===nativeQuestionId ? answerDraft.text : "";
    const answerFiles=answerDraft.nativeQuestionId===nativeQuestionId ? answerDraft.files : [];
    const setAnswerText=text=>setAnswerDraft(before=>({nativeQuestionId,text,files:before.nativeQuestionId===nativeQuestionId ? before.files : []}));
    const setAnswerFiles=files=>setAnswerDraft(before=>({nativeQuestionId,text:before.nativeQuestionId===nativeQuestionId ? before.text : "",files}));
    const [kept, setKept] = useState(DRAFTS.get(draftKey)?.kept || []);
    const messageInput=useRef(null);
    useEffect(() => {
      if (!contextual) return;
      if (text.trim() || files.length || attached) setKept(before=>before.concat({text,files,context:attached}));
      if (held) setKept(before=>before.concat(held));
      setText(""); setFiles([]); setAttached(null); setProblem("");
      if (["question","approval"].includes(state)) setHeld(contextual);
      else {setText(contextual.text || "");setFiles(contextual.files || []);setAttached(contextual.context);requestAnimationFrame(()=>messageInput.current?.focus());}
      window.__qlApp?.set({contextualDraft:null});
    }, [contextual?.id]);
    useEffect(()=>{if(held && !["question","approval"].includes(state)){setText(held.text || "");setFiles(held.files || []);setAttached(held.context);setHeld(null);requestAnimationFrame(()=>messageInput.current?.focus());}},[state,held?.id]);
    useEffect(()=>{if(nativeQuestionId && answerDraft.nativeQuestionId===nativeQuestionId)DRAFTS.set(draftKey,{...DRAFTS.get(draftKey),question:answerDraft});},[draftKey,nativeQuestionId,answerDraft]);
    const input = useRef(null);
    useEffect(() => { DRAFTS.set(draftKey, { ...DRAFTS.get(draftKey), text, files, context:attached, held, kept }); }, [draftKey, text, files, attached, held, kept]);
    const [commandClosed,setCommandClosed] = useState(false);
    const [commandSelected,setCommandSelected] = useState(0);
    const [commandConfirm,setCommandConfirm] = useState(COMMANDS ? query.get("confirm") : null);
    const [commandNotice,setCommandNotice] = useState("");
    const commandsOpen = state !== "question" && COMMANDS && !commandConfirm && !commandClosed && (/^\/[^\s]*$/.test(text) || (agent === "codex" && /^\$[^\s]*$/.test(text)) || (agent === "opencode" && /^@[^\s]*$/.test(text)));
    const chooseCommand=entry=>{
      if(entry.action === "skill"){setText(entry.token+" ");setCommandClosed(false);}
      else if(entry.action === "usage"){setCommandClosed(true);onShowUsage?.();}
      else if(entry.action === "terminal"){setCommandClosed(true);onShowTerminal?.();}
      else {setCommandConfirm(entry.action);setCommandClosed(true);}
    };
    const [queued, setQueued] = useState(DRAFTS.get(draftKey)?.queued || []);
    const delivery = window.__qlApp?.s.messageDelivery || query.get("delivery") || "steer";
    // A message already typed into the agent's window keeps its row across a switch to Terminal and back, like a queued one.
    const [sent, setSent] = useState(DRAFTS.get(draftKey)?.sent || []);
    const [unconfirmed, setUnconfirmed] = useState(query.get("delivery-state") === "unconfirmed" ? "Please check the last two rows in the export before updating the totals." : "");
    useEffect(() => { DRAFTS.set(draftKey, { ...DRAFTS.get(draftKey), text, files, context:attached, held, queued, sent, kept }); }, [draftKey, text, files, attached, held, queued, sent, kept]);
    const panel = useRef(null);
    const [answeredQ, setAnsweredQ] = useState(null);
    const [qReady, setQReady] = useState(false);
    useEffect(() => { if (state !== "question") setAnsweredQ(null); }, [state]);
    // While a question or a review waits on the person, what they type answers it: it goes to the agent at once (?answering=1), never into the queue behind a turn that only ends when the answer arrives.
    const answering = FOOTER && query.get("answering") === "1";
    const busy = ["working", "approval", "question", "events"].includes(state) || (FOOTER && workersFor(context).length>0);
    if (state === "stopped" && COMMANDS && query.get("fresh") === "failed") return <div className="cv-ended">
      <b>The fresh conversation is not ready</b><p>The previous agent stopped safely. Its conversation, your draft and attachments are kept.</p>
      <details><summary>Kept draft</summary><p>{text || "Check the account boundary before continuing."}</p>{files.length ? <p>{files.map(file=>file.name).join(" · ")}</p> : null}</details>
      <p>Choose one way to continue. Nothing restarts automatically.</p><div className="cv-command-recovery"><Btn sm onClick={()=>setState("ready")}>Continue previous</Btn><Btn sm pri onClick={()=>setState("ready")}>Retry fresh</Btn></div>
    </div>;
    if (state === "stopped") return <div className="cv-ended"><p>{a.name} stopped. Your draft and attachments are kept.</p><QL.ContextAttachment request={attached} onRemove={()=>{setAttached(null);requestAnimationFrame(()=>messageInput.current?.focus());}}/><label htmlFor="stopped-draft">Message {a.name}</label><textarea ref={messageInput} id="stopped-draft" className="field" rows={3} value={text} onChange={event => setText(event.target.value)}/>{files.length ? <p>{files.map(file => file.name).join(" · ")}</p> : null}<Btn pri sm onClick={() => setState("ready")}>{context === "chat" ? "Continue chatting" : "Continue this task"}</Btn></div>;
    // The question panel answers Claude Code's and Codex's pickers; while it waits, the message box types an own answer.
    const asking = !!questions && state === "question" && !answeredQ;
    const locked = setup || state === "watching" || state === "loading" || (state === "question" && (!asking || ["readonly", "catching-up", "unsupported"].includes(query.get("question-state")))) || state === "approval";
    const addFiles = picked => {
      const next = (state === "question" ? answerFiles : files).concat(Array.from(picked || []));
      const error = next.length > 6 ? "Attach at most 6 files." : next.some(file => file.size > 10 * 1024 * 1024) ? "Each file must be 10 MB or smaller." : "";
      setProblem(error);if (!error) (state === "question" ? setAnswerFiles : setFiles)(next);
    };
    const send = () => {
      if (asking) {
        if (panel.current?.submit({nativeQuestionId,text:answerText.trim(),files:answerFiles})) setAnswerDraft({nativeQuestionId,text:"",files:[]});
        return;
      }
      if (locked || (!text.trim() && !files.length && !attached)) return;
      if (window.__qlApp?.s.contextSendFailure) { setProblem("The message did not reach the agent. Your draft and attachments are kept. Try again."); window.__qlApp.set({contextSendFailure:false}); return; }
      const draft = {text,files,context:attached};
      const payload = QL.contextMessage(draft);
      window.__qlApp?.set({lastExplicitContextPayload:payload});
      setProblem("");
      const words = text.trim() || (attached ? "Context attached" : "Please review the attached files.");
      if (busy && !answering && (delivery === "queue" || !["claude", "claude-code", "codex", "copilot", "pi", "opencode", "cursor"].includes(agent))) setQueued(current=>current.concat(draft)); else setSent(current=>current.concat(words));
      setText("");setFiles([]);setAttached(null);
    };
    return <div className="cv-compose" id={FOOTER ? "conversation-composer" : undefined} data-screen-label={FOOTER ? "Conversation composer" : undefined}>
      {held ? <div className="lf-held-context" role="status"><Icon name={QL.ICON.agent} size={13}/><span>Context held</span><span className="dim">for your next message</span><IconBtn icon="x" sm label="Remove held context" onClick={()=>setHeld(null)}/></div> : null}
      {!nativePrompt && kept.length ? <details className="cv-note"><summary>{kept.length} previous {kept.length === 1 ? "draft" : "drafts"} kept</summary>{kept.map((draft,index) => <p key={index}><button type="button" className="lnk" onClick={() => { setKept(before => before.map((item,at) => at === index ? {text,files,context:attached} : item)); setText(draft.text || ""); setFiles(draft.files || []);setAttached(draft.context || null); }}>Switch to draft {index + 1}</button></p>)}</details> : null}
      {FOOTER ? <ActiveWorkers state={state} context={context} onOpen={onOpenWorker}/> : null}
      {unconfirmed && <section className="cv-delivery-notice" aria-label="Message delivery">
        <div className="cv-delivery-heading"><strong role="status">Delivery unconfirmed</strong><button type="button" className="ib sm" aria-label="Dismiss delivery notice" onClick={()=>setUnconfirmed("")}><Icon name="x" size={14}/></button></div>
        <p>{unconfirmed}</p><div className="cv-delivery-actions"><button type="button" className="lnk" onClick={onShowTerminal}>Open Terminal</button><button type="button" className="lnk" onClick={()=>navigator.clipboard.writeText(unconfirmed)}>Copy text</button></div>
      </section>}
      {sent.length ? <div className="cv-sent" role="status">{sent.map(words=><p key={words}>Sent · {words}</p>)}</div> : null}
      {!nativePrompt && queued.length ? <ul className="cv-queue" aria-label="Queued messages">{queued.map((entry,index)=>{const draft=typeof entry === "string" ? {text:entry,files:[]} : entry;return <li key={index}><span className="cv-queue-tag">Queued</span><span className="cv-queue-text">{draft.text || "Context attached"}</span>{menuOpen ? <span className="cv-queue-after">Sent when the menu closes</span> : <button type="button" className="lnk" onClick={()=>{setQueued(current=>current.filter((_,i)=>i!==index));setSent(current=>current.concat(draft.text || "Context attached"));window.__qlApp?.set({lastExplicitContextPayload:QL.contextMessage(draft)});setState("ready");}}>Interrupt and send</button>}<IconBtn icon="x" sm label="Remove from queue" onClick={()=>{setQueued(queued.filter((_,i)=>i!==index));if(text.trim() || files.length || attached)setKept(before=>before.concat({text,files,context:attached}));setText(draft.text || "");setFiles(draft.files || []);setAttached(draft.context || null);}}/></li>;})}</ul> : null}
      {commandNotice ? <p className="cv-note" role="status">{commandNotice}</p> : null}
      {COMMANDS && query.get("draft-limit") === "1" ? <p className="cv-problem" role="status">The draft limit is full. Your latest edit wasn’t added; existing text and files are kept. Send or remove another draft, then try again.</p> : null}
      {COMMANDS && query.get("kept-draft") === "1" ? <p className="cv-note">1 previous draft also kept. <button type="button" className="lnk" onClick={()=>setText("Check the account boundary before continuing.")}>Switch drafts</button></p> : null}
      {commandConfirm ? <section className="cv-command-confirm" aria-label={commandConfirm === "new" ? "Start fresh conversation" : "Compact conversation"}>
        <b>{commandConfirm === "new" ? "Start a fresh conversation?" : "Compact this conversation?"}</b>
        <p>{commandConfirm === "new" ? "A new agent conversation continues this task from its current step. The previous conversation stays available. Your draft and attachments move only after the new session is verified; if it fails, they stay here." : "The agent summarizes older messages. Its saved history stays available; compaction can use agent tokens."}</p>
        <div><Btn sm onClick={()=>setCommandConfirm(null)}>Cancel</Btn><Btn sm pri disabled={busy || locked} onClick={()=>{setCommandNotice(commandConfirm === "new" ? "Fresh conversation started · previous conversation kept" : "Compaction requested · waiting for the agent’s confirmation");if (commandConfirm !== "new" && /^\/\S*$/.test(text)) setText("");setCommandConfirm(null);setCommandClosed(true);}}> {commandConfirm === "new" ? "Start fresh" : "Compact"}</Btn></div>
      </section> : null}
      {tasks && (asking || state !== "question") ? <TaskBar tasks={tasks} /> : null}
      {asking ? <QuestionPanel key={nativeQuestionId} questionKey={draftKey+":"+nativeQuestionId} nativeQuestionId={nativeQuestionId} agent={agent} questions={questions} api={panel} onReady={setQReady} onShowTerminal={onShowTerminal} onSend={(submission,{complete,words}) => {
        if (submission.nativeQuestionId !== nativeQuestionId) return false;
        if (window.__qlApp?.s.nativeAnswerFailure) {setProblem("The answer was not accepted. Your answer and files are kept. Try Submit again.");window.__qlApp.set({nativeAnswerFailure:false});return false;}
        window.__qlApp?.set({lastNativeAnswerSubmission:submission});setProblem("");
        if (complete && agent !== "codex") {setAnsweredQ(words);setSent(current=>current.concat("your answers · "+words));setState("working");}
        return true;
      }} /> : null}
      {problem ? <p className="cv-problem" role="alert">{problem}</p> : null}
      <form className="cv-input" onDragOver={event=>{if(!locked)event.preventDefault();}} onDrop={event=>{if(!locked){event.preventDefault();addFiles(event.dataTransfer.files);}}} onSubmit={event=>{event.preventDefault();send();}}>
        {commandsOpen && !locked ? <CommandMenu agent={agent} text={text} selected={commandSelected} pick={chooseCommand} busy={busy}/> : null}
        {!asking ? <QL.ContextAttachment request={attached} onRemove={()=>{setAttached(null);requestAnimationFrame(()=>messageInput.current?.focus());}}/> : null}
        {(asking ? answerFiles : files).length ? <ul className="cv-files" aria-label="Attached files">{(asking ? answerFiles : files).map((file,index)=><li key={file.name+index}><Icon name="file-text" size={13}/><span>{file.name}</span><IconBtn icon="x" sm label={"Remove "+file.name} onClick={()=>(asking ? setAnswerFiles : setFiles)((asking ? answerFiles : files).filter((_,i)=>i!==index))}/></li>)}</ul> : null}
        <label className="cv-sr" htmlFor="cv-message">Message {a.name}</label>
        <textarea ref={messageInput} id="cv-message" rows={1} disabled={locked} value={asking ? answerText : text} placeholder={query.get("question-state") === "readonly" ? "Read-only in this window" : asking ? (qReady ? "Type your own answer, or leave this blank to use the selected option" : "Type your own answer, or pick a choice above") : FOOTER ? "Message "+a.name : state === "watching" ? "Read-only in this window" : state === "loading" ? "Connecting to "+a.name+"…" : locked ? "Answer the agent’s question first" : busy ? "Add a message · it goes in after this step" : "Message "+a.name} aria-expanded={commandsOpen && !locked} aria-controls={commandsOpen && !locked ? "conversation-commands" : undefined} onChange={event=>{(asking ? setAnswerText : setText)(event.target.value);setCommandClosed(false);setCommandSelected(0);}} onKeyDown={event=>{
          if(event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey)return;
          if(commandsOpen && !locked){
            const needle=text.replace(/^[/@$]/,"").replace(/^skill:/,"").toLowerCase();
            const entries=commandEntries(agent).filter(entry=>(!text.startsWith("$") || entry.action === "skill") && (!needle || [entry.name,entry.token,entry.description].join(" ").toLowerCase().includes(needle)));
            if(event.key === "Escape"){event.preventDefault();setCommandClosed(true);return;}
            if(event.key === "ArrowDown" || event.key === "ArrowUp"){event.preventDefault();setCommandSelected((commandSelected+(event.key === "ArrowDown"?1:-1)+entries.length)%Math.max(1,entries.length));return;}
            if((event.key === "Enter" || event.key === "Tab") && !event.shiftKey && entries[commandSelected]){event.preventDefault();const entry=entries[commandSelected];if(!nativeOff(entry,busy))chooseCommand(entry);return;}
          }
          if(event.key === "Enter" && !event.shiftKey){event.preventDefault();send();}
        }}/>

        <div className="cv-input-actions">
          <input className="cv-sr" ref={input} type="file" multiple aria-label="Attach files to your message" disabled={locked} accept="image/png,image/jpeg,image/gif,image/webp,.pdf,.txt,.log,.json,.csv,.md" onChange={event=>{addFiles(event.target.files);event.target.value="";}}/>
          <button type="button" className="cv-attach" aria-label="Attach files" title="Attach files" disabled={locked} onClick={()=>input.current?.click()}><Icon name="paperclip" size={14}/></button>
          {setup ? <span className="cv-activity" role="status">Waiting in terminal</span> : menuOpen ? <span className="cv-activity" role="status"><Mark state="you" sm/><span>Menu open in Terminal</span></span> : state === "working" || (FOOTER && workersFor(context).length > 0) ? <span className="cv-activity" role="status"><Mark state="work" sm/><span>Working</span></span> : <span className="cv-activity-gap"/>}
          {state === "watching" ? <Btn sm onClick={()=>setState("ready")}>Take control</Btn> : null}
          <span className="cv-send-actions">{busy && !menuOpen ? <Btn sm quiet icon="pause" kbd="Esc" onClick={()=>setState("ready")}>Interrupt</Btn> : null}
          <Btn sm pri icon="arrow-up" type="submit" disabled={asking ? !answerText.trim() && !answerFiles.length && !qReady : locked || (!text.trim() && !files.length && !attached)}>{asking ? "Submit" : busy && !answering && delivery === "queue" ? "Queue" : "Send"}</Btn></span>
        </div>
      </form>
      {FOOTER && busy && !answering && text.trim() && (delivery === "queue" || !["claude", "claude-code", "codex", "copilot", "pi", "opencode", "cursor"].includes(agent)) ? <p className="cv-queue-hint">{delivery === "queue" ? "Sent after the current turn." : "This agent receives messages after its current turn."}</p> : null}
      <div className="cv-footer-meta">{tools}</div>
    </div>;
  }

  /** Fixture events follow the native ConversationEvent contract; no child input channel is implied. */
  function childSnapshotOf(worker,context) {
    const paths=context === "artifact" ? ["pages.jsx","model.css"] : ["services/gateway/src/request-id.ts","services/invoicing/src/ledger.ts"];
    return {agent:"claude-code",source:"transcript",state:"working",cursor:"illustrative-child",truncated:false,events:[
      {id:"child-request",kind:"user",parent:worker.callId,text:worker.task,at:"2026-10-20T14:22:00Z"},
      {id:"child-thinking",kind:"thinking",parent:worker.callId,text:context === "artifact" ? "Check the existing form states and reusable controls before suggesting a change." : "Trace the request ID from retry through ledger insertion and replay.",seconds:6},
      {id:"child-read",kind:"tool",parent:worker.callId,callId:"read-child-1",name:"Read",tool:"read",target:paths[0]},
      {id:"child-read-result",kind:"tool-result",parent:worker.callId,callId:"read-child-1",ok:true,summary:"Read",output:context === "artifact" ? "The form has separate empty and failed-request states." : "The gateway preserves the same request ID for retries."},
      {id:"child-update",kind:"assistant",parent:worker.callId,text:context === "artifact" ? "The account form already has empty and error states. I’m checking how its validation message fits on a narrow screen." : "The request ID survives retries. I’m checking the ledger’s duplicate guard and the replay path next."},
      {id:"child-search",kind:"tool",parent:worker.callId,callId:"search-child-2",name:"Grep",tool:"search",target:context === "artifact" ? "validation and empty state in "+paths[1] : "requestId and replay in "+paths[1]},
    ]};
  }
  function childTurnsOf(snapshot) {
    const user=snapshot.events.find(event=>event.kind === "user");
    const items=snapshot.events.flatMap(event=>{
      if(event.kind === "thinking")return [{kind:"think",secs:event.seconds,text:event.text}];
      if(event.kind === "assistant")return [{kind:"say",paras:[event.text]}];
      if(event.kind === "tool"){
        const result=snapshot.events.find(item=>item.kind === "tool-result" && item.callId === event.callId);
        return [{kind:"tool",icon:event.tool === "read" ? "file-text" : "search",verb:event.tool === "read" ? "Read" : "Searched",target:event.target,running:!result,result:result?.summary || "Reading…",body:result?.output ? {label:"Output",pre:result.output}:undefined}];
      }
      return [];
    });
    return [{id:"child-turn",you:user?.text || "Explore the requested change",at:"14:22",items}];
  }
  /** A strip of turn marks along the log's left edge; each jumps to its turn. */
  function JumpStrip({turns,logRef}) {
    const list=turns.filter(turn=>turn.you);
    if(list.length<2)return null;
    const jump=id=>{const node=logRef.current?.querySelector('[data-turn="'+id+'"]');if(node)logRef.current.scrollTo({top:node.offsetTop-8});};
    return <nav className="cv-jump" aria-label="Turns">{list.map((turn,index)=><button type="button" key={turn.id} className={index===list.length-1?"on":""} title={turn.at+" · "+turn.you} aria-label={"Jump to "+turn.at+": "+turn.you} onClick={()=>jump(turn.id)}/>)}</nav>;
  }
  function Transcript({turns,app,agent,setView,logRef,displayName,userName,earlier,setEarlier}) {
    return <div className="cv-log-wrap"><JumpStrip turns={turns} logRef={logRef}/><div className="cv-log" ref={logRef} role="log" aria-label={(displayName || AGENTS[agent].name)+" conversation"} tabIndex={0}>
      {setEarlier && !QL.sesFresh?.() ? earlier ? <p className="cv-note">The session started at 13:48 with the task request and three file reads.</p> : <button type="button" className="cv-earlier" onClick={()=>setEarlier(true)}>Show 9 earlier messages</button> : null}
      {turns.map((turn,index)=><Turn turn={turn} app={app} agent={agent} setView={setView} displayName={displayName} userName={userName} key={turn.id || "d"+index}/>)}</div></div>;
  }
  function ChildConversation({worker,context,app,agent,state,mainWorking,setView,onBack}) {
    const [full,setFull]=useState(query.get("fullscreen") === "1");
    const [portal,setPortal]=useState(null);
    useEffect(()=>setPortal(document.querySelector(".ql")),[]);
    const log=useRef(null), scroll=useRef(0), host=useRef(null);
    const attention=query.get("main") === "waiting" || state === "waiting";
    const mainStopped=state === "stopped";
    const toggleFull=()=>{scroll.current=log.current?.scrollTop || 0;setFull(value=>!value);};
    useEffect(()=>{const frame=requestAnimationFrame(()=>{if(log.current)log.current.scrollTop=scroll.current;host.current?.querySelector("button")?.focus({preventScroll:true});});return()=>cancelAnimationFrame(frame);},[full]);
    useEffect(()=>{const key=event=>{if(event.key === "Escape"){event.preventDefault();event.stopPropagation();if(full)toggleFull();else onBack(false);}else if(full && event.key === "Tab"){const controls=[...host.current.querySelectorAll("button,summary,[tabindex='0']")].filter(node=>node.getClientRects().length),first=controls[0],last=controls.at(-1);if(event.shiftKey && document.activeElement === first){event.preventDefault();last?.focus();}else if(!event.shiftKey && document.activeElement === last){event.preventDefault();first?.focus();}}};document.addEventListener("keydown",key,true);return()=>document.removeEventListener("keydown",key,true);},[full,onBack]);
    const content=<section className="cv-child-panel" ref={host} aria-label={worker.name+" subagent conversation"}>
      <header className="cv-child-nav"><button type="button" className="lnk cv-child-back" onClick={()=>onBack(false)}><Icon name="chevron-left" size={14}/>Back to main</button><span className={"cv-main-attention"+(attention?" waiting":"")}><Mark state={mainStopped?"stop":attention?"you":mainWorking?"work":"todo"} sm/>{mainStopped?"Main stopped":attention?"Main needs you":mainWorking?"Main working":"Main ready"}</span><button type="button" className="cv-child-expand" aria-label={full?"Return to sidebar":"Expand subagent conversation"} title={full?"Return to sidebar · Esc":"Expand conversation"} onClick={toggleFull}><Icon name={full?"minimize-2":"maximize-2"} size={15}/></button></header>
      <div className="cv-child-task"><b>{worker.name}</b><p>{worker.task}</p></div>
      <Transcript turns={childTurnsOf(childSnapshotOf(worker,context))} app={app} agent={agent} setView={setView} logRef={log} displayName={worker.name} userName="Task"/>
      <footer className="cv-child-footer"><div className="cv-child-state"><span><Mark state="work" sm/>Working · {worker.elapsed}</span><details><summary>{worker.model} · {worker.tokens}<Icon name="chevron-down" size={12}/></summary><dl><dt>Model</dt><dd>{worker.model}</dd><dt>Elapsed</dt><dd>{worker.elapsed}</dd><dt>Work tokens</dt><dd>{worker.tokens}</dd><dt>Context</dt><dd>Not reported</dd></dl></details></div><p>Read-only · managed by main agent</p><button type="button" className="lnk" onClick={()=>onBack(true)}>Message main instead</button></footer>
    </section>;
    return full && portal ? ReactDOM.createPortal(<div className="cv-child-modal" role="dialog" aria-modal="true" aria-label={worker.name+" conversation, full screen"}>{content}</div>,portal) : content;
  }

  function Conversation({ app, agent, state, setState, setView, context = "task" }) {
    const a=AGENTS[agent];
    const [usage,setUsage]=useState(!!PRESET.usage || (FOOTER && query.get("usage") === "open"));
    const [earlier,setEarlier]=useState(false);
    const [child,setChild]=useState(()=>FOOTER && query.get("worker") === "open" ? workersFor(context)[0] : null);
    const log=useRef(null), mainScroll=useRef(0), root=useRef(null);
    // The log opens at the latest message, and moves there again whenever the state changes (a gate opens, an approval is asked, your turn starts), unless the person scrolled it in the last five seconds (userScrolled).
    const userScrolled=useRef(0),placedLog=useRef(false);
    useEffect(()=>{const node=log.current;if(!node)return;const mark=()=>{userScrolled.current=Date.now();};const events=["wheel","touchmove","keydown","pointerdown"];events.forEach(name=>node.addEventListener(name,mark,{passive:true}));return()=>events.forEach(name=>node.removeEventListener(name,mark));},[state]);
    useEffect(()=>{const node=log.current;if(!node)return;if(placedLog.current&&Date.now()-userScrolled.current<5000)return;placedLog.current=true;const turns=node.querySelectorAll(".cv-turn"),last=turns[turns.length-1],moved=node.querySelector(".cv-divider.moved");node.scrollTop=moved?moved.offsetTop-8:last?last.offsetTop-8:node.scrollHeight;},[agent,state]);
    const openChild=worker=>{mainScroll.current=log.current?.scrollTop || 0;setChild(worker);};
    const backToMain=message=>{setChild(null);requestAnimationFrame(()=>{if(log.current)log.current.scrollTop=mainScroll.current;if(message)root.current?.querySelector("textarea")?.focus({preventScroll:true});else root.current?.querySelector(".cv-worker-row")?.focus({preventScroll:true});});};
    if(state === "loading")return <div className={FOOTER?"cv cv-footer":"cv"}><div className="cv-loading" role="status"><span className="agent-loading-mark" aria-hidden="true"/><div><b>Reading {a.name}’s conversation</b><p>Messages appear as {a.name} saves them.</p></div></div><Composer key={JSON.stringify([location.origin,QL.data.task.project,context === "artifact" ? "artifact" : "task",context === "artifact" ? app.s.route.artifactName || app.s.route.artifactId : QL.data.task.slug])} agent={agent} state={state} setState={setState} tools={<Strip key={agent} agent={agent} state={state} usage={usage} setUsage={setUsage}/>} context={context} onOpenWorker={openChild} onShowTerminal={()=>setView("terminal")} onShowUsage={()=>setUsage(true)}/></div>;
    const workers=workersFor(context), transcript=context === "task" && app.s.buildBack ? buildBackTurns(app.s.buildBack) : sessionOf(agent,state,context);
    // Draft ask-agent-inline: a remark sent from the Plan, an artifact spot or code lines is an ordinary turn of this session.
    const remarks=context === "task" ? (app.s.askSent || []).map(ask=>{
      // The agent reads the attached files first (saved to the task's attachments folder), then answers.
      const reads=[ask.page].concat((ask.files||[]).map(file=>QL.askAttachPath(file)));
      const items=ask.queued ? [] : ask.answer ? [{kind:"group",icon:"file-text",verb:"Read",what:reads.length+(reads.length===1?" file":" files"),rows:reads.map(target=>({icon:"file-text",verb:"Read",target,result:"Read"}))},{kind:"say",paras:[ask.answer]}] : [{kind:"tool",icon:"file-text",verb:"Reading",target:ask.page,result:"working…",running:true}];
      return {id:ask.id,you:ask.text,ask,at:ask.at,took:ask.answer && !ask.queued ? "18 s · 6K tokens" : null,items};
    }) : [];
    const turns=(FOOTER && workers.length && state !== "stopped" ? transcript.map((turn,index)=>index === transcript.length-1 ? {...turn,items:turn.items.map(item=>item.kind === "say" && item.after?.includes("ready for your approval") ? {...item,after:context === "artifact" ? "Explore is checking the account states before the next revision." : "Explore is checking replay deduplication before I finish this section."}:item).concat([{kind:"sub",name:"Explore",task:workers[0].task,result:"Working · 1 min 12 s",rows:[{icon:"file-text",verb:"Read",target:context === "artifact"?"pages.jsx":"services/invoicing/src/ledger.ts",result:"Reading"}],reply:workers[0].activity+" · "+workers[0].tokens}])}:turn) : transcript).concat(remarks);
    const lastTurn=turns[turns.length-1];
    const asked=state === "question" && PICKER_AGENTS.includes(agent) && lastTurn && lastTurn.items ? lastTurn.items.find(item=>item.kind === "question") : null;
    const questions=asked?questionsOf(asked):null, tasks=tasksFor(agent,state,context);
    return <div className={(FOOTER?"cv cv-footer":"cv")+(context === "chat"?" cv-chat":"")} ref={root} role={context === "chat"?"region":"tabpanel"} aria-label={context === "chat"?"Chat with "+a.name:"Agent · conversation"} id="conversation-view" data-screen-label="Conversation">
      {context === "task" && app.s.run?.state === "starting" && !app.s.run.recovering && QL.StartupPromptCard ? <QL.StartupPromptCard app={app} agent={a.name} kind={app.s.run.startup || "trust"} onOpen={() => setView("terminal")} /> : null}
      <div className={"cv-main"+(child?" cv-main-covered":"")} aria-hidden={child?true:undefined} inert={child?true:undefined}>
        <Transcript turns={turns} app={app} agent={agent} setView={setView} logRef={log} earlier={earlier} setEarlier={setEarlier}/>
        <Composer key={JSON.stringify([location.origin,QL.data.task.project,context === "artifact" ? "artifact" : "task",context === "artifact" ? app.s.route.artifactName || app.s.route.artifactId : QL.data.task.slug])} agent={agent} state={state} setState={setState} tools={<Strip key={agent} agent={agent} state={state} usage={usage} setUsage={setUsage}/>} context={context} onOpenWorker={openChild} onShowTerminal={()=>setView("terminal")} onShowUsage={()=>setUsage(true)} questions={questions} tasks={tasks} setup={app.s.run?.agent === "antigravity" && ["setup", "trust"].includes(app.s.run.startup)} nativeQuestionId={asked ? asked.id || agent+":"+(lastTurn.id || "illustrative-turn")+":question" : undefined}/>
      </div>
      {child?<ChildConversation worker={child} context={context} app={app} agent={agent} state={state} mainWorking={workers.length>0 || state === "work" || query.get("workers") === "incomplete"} setView={setView} onBack={backToMain}/>:null}
    </div>;
  }

  /** The two ways to draw the agent's window, beside the session menu in the tab row. The names show while
      the tab list has room beyond what its tabs need; with less than 12px to spare the switch folds to its
      icons, and it unfolds once the spare room fits the width the names needed (ViewSwitch.tsx). */
  function ViewSwitch({ value, onChange, disabled }) {
    const options=[["conversation","Conversation",QL.ICON["view.conversation"]],["terminal","Terminal",QL.ICON["view.terminal"]]];
    const refs=useRef([]);
    return <span className="seg cv-switch" role="radiogroup" aria-label="Show the agent as">{options.map(([id,label,icon],index)=><button key={id} ref={node=>{refs.current[index]=node;}} type="button" role="radio" aria-label={label} aria-checked={value===id} tabIndex={value===id?0:-1} className={value===id?"on":""} disabled={disabled&&id==="conversation"} onClick={()=>onChange(id)} onKeyDown={event=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key))return;event.preventDefault();const next=event.key==="Home"?0:event.key==="End"?1:(index+1)%2;onChange(options[next][0]);requestAnimationFrame(()=>refs.current[next]?.focus());}}><Icon name={icon} size={13}/><span>{label}</span></button>)}</span>;
  }

  // The switch's choice for this window, then Settings › Agents › How agent sessions show, then the person's level.
  const viewOf = (app) => app.s.agentView || app.s.run?.agentView || PRESET.view || "conversation";
  const agentOf = (app) => (AGENTS[QL.sesFresh?.()?.agent] ? QL.sesFresh().agent : (COMMANDS || PRESET.state === "approval") && AGENTS[query.get("agent")] ? query.get("agent") : AGENTS[app.s.run?.agent] ? app.s.run.agent : PRESET.agent || "claude");
  const stateOf = (app) => app.s.cvState || PRESET.state || "ready";

  function AgentMenuWithSwitch({ app }) {
    const { s } = app;
    // A plain terminal is not the agent: its tab row has no Conversation / Terminal switch.
    const live = s.route.view === "task" && s.railTab === "agent" && s.run && !["failed"].includes(s.run.state) && s.workspaceMode !== "shell";
    return <>
      {live ? <ViewSwitch value={viewOf(app)} onChange={(agentView) => app.set({ agentView })} disabled={s.run.agent === "other"} /> : null}
      <SessionMenu app={app} />
    </>;
  }

  function Prototype({ app }) {
    // Closed, the conversation states are one button in the prototype bar, so nothing floats over the footer; open, the panel shows above it.
    const [open, setOpen] = useState(query.get("controls") === "open");
    const [about, setAbout] = useState(false);
    const [bar, setBar] = useState(null);
    useEffect(() => { setBar(document.querySelector(".pstrip-bar")); }, []);
    const host = document.querySelector(".ql");
    if (!host || query.get("controls") === "hidden") return null;
    const agent = agentOf(app), state = stateOf(app);
    if (!open) return bar ? ReactDOM.createPortal(<button type="button" aria-expanded="false" onClick={() => setOpen(true)}>Conversation states<Icon name="chevron-up" size={12} /></button>, bar) : null;
    return ReactDOM.createPortal(<aside className={"cvp" + (open ? " open" : "")} aria-label="Conversation states">
      <button type="button" className="cvp-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>Conversation states<Icon name={open ? "chevron-down" : "chevron-up"} size={13} /></button>
      {open ? <div className="cvp-body">
        <div className="cvp-row" role="group" aria-label="Agent">{Object.entries(AGENTS).map(([id, a]) => <button type="button" key={id} aria-pressed={agent === id} onClick={() => app.set({ run: { ...app.s.run, agent: id, model: a.model }, cvState: !a.asks && state === "approval" ? "ready" : state })}>{a.name}</button>)}</div>
        <div className="cvp-row" role="group" aria-label="Session state">{Object.entries(STATES).map(([id, label]) => <button type="button" key={id} aria-pressed={state === id} disabled={id === "approval" && !AGENTS[agent].asks} title={id === "approval" && !AGENTS[agent].asks ? "Pi asks no permission questions" : undefined} onClick={() => app.set({ cvState: id, agentView: "conversation" })}>{label}</button>)}</div>
        <button type="button" className="lnk" aria-expanded={about} onClick={() => setAbout(!about)}>What this shows</button>
        {about ? <div className="cvp-about">
          {state.startsWith("formatting") ? <p>Proposed repair for feedback 42. All timeout values and source paths are illustrative. Tables and structured text retain their shape; wide tables and code scroll inside the message. Images stay explicit links, raw HTML is text, and file/commit chips keep their existing actions. Table arriving and Code arriving show incomplete streamed content. No message is sent or command run.</p> : null}
          {FOOTER ? <p>Workflow and artifact agents share this Conversation. The familiar message box keeps Attach files and Send inside; model, effort, state, elapsed and context sit below it. Active subagents open a read-only conversation, with Back to main and full screen. All messages go to the main coordinator. Work tokens are not context percentage; unavailable context is not invented. All data in this model is illustrative.</p> : null}
          <p>The Agent window can be drawn two ways. The switch beside the session menu changes only the drawing; the agent keeps running in its terminal underneath.</p>
          <p>Conversation is read from the agent’s own session record: your messages, its replies, thinking, tool calls with results, task files it edits, its state, token use and context window. Messages go into the same session; Interrupt and Stop work as in the terminal.</p>
          <p>The choice is remembered; a new session starts with Terminal until it is changed. Another agent has only the terminal.</p>
          <p>Click the model and effort to change this session’s settings. Apply becomes available at a safe turn boundary. The agent owns its faster-mode preference. Messages can include images, logs and PDFs. Text and selected files stay when switching to Terminal and back.</p>
          <p>Approvals are answered here for every agent that asks; Pi asks none. Anything this view can’t answer offers the terminal. All output is illustrative and nothing is sent.</p>
        </div> : null}
      </div> : null}
    </aside>, host);
  }

  // The planning conversation once the build runs outside the App: the finished planner's own record, read-only. Its
  // last turn is QualityLayer telling it the build is owned elsewhere and its closing line. No composer and no footer:
  // nothing here speaks for the session in the top bar, and the bar says whose conversation this is.
  function PlanningHistory({ app }) {
    const o = Object.assign({ agent: "codex" }, app.s.buildOutside || {});
    const planned = QL.whereOf(app, "plan"), planner = AGENTS[planned.agent] ? planned.agent : "claude", p = AGENTS[planner];
    const outside = planned.place !== "app";
    const builder = (AGENTS[o.agent] || AGENTS.codex).name;
    const log = useRef(null);
    useEffect(() => { const node = log.current; if (node) node.scrollTop = node.scrollHeight; }, []);
    const closing = outside ? { id: "closing", you: "Go on.", at: QL.fmt.at(44), took: "6 s", items: [{ kind: "ql", target: "next", result: "Planning is complete. " + builder + " builds this task." }, { kind: "say", paras: [builder + " has the build now. Planning is done."] }] } : { id: "closing", from: "QualityLayer", at: QL.fmt.at(44), you: "QualityLayer: " + builder + " took over the build of this task outside the App. Your planning is finished: say so in one line and end your turn.", took: "4 s", items: [{ kind: "say", paras: [builder + " builds this task now from the approved Plan. Your decisions stay in the task. Planning is done."] }] };
    const back = () => app.set(app.s.buildOutside ? { buildOutside: Object.assign({}, o, { history: false }), planningView: false } : { planningView: false });
    return <div className="agent-tab agent-history" role="tabpanel" aria-label="Planning conversation" data-screen-label="Planning conversation">
      <div className="shell-bar history-bar"><Icon name={QL.ICON.history} size={14} /><b>Planning conversation</b><Btn sm quiet className="shell-back" icon={QL.ICON["agent.back"]} onClick={back}>Back to the build</Btn></div>
      <p className="history-who"><QL.AgentMark agent={planner} size={12} /><span>{planned.label} · finished {QL.fmt.at(44)}</span></p>
      <div className="cv cv-footer cv-history"><div className="cv-main">
        <Transcript turns={sessionOf(planner, "ready", "task").concat([closing])} app={app} agent={planner} setView={() => {}} logRef={log} />
        <p className="cv-history-end"><Icon name="lock" size={13} /><span>{outside ? "Read-only, from " + p.name + "’s own record. It planned in your own agent." : "Read-only. Planning closed when " + builder + " picked up the build."}</span></p>
      </div></div>
    </div>;
  }
  QL.PlanningHistory = PlanningHistory;

  QL.PriorConversationTranscript = function PriorConversationTranscript({ app, agent }) {
    const log = useRef(null);
    return <div className="cv cv-footer cv-history"><div className="cv-main">
      <Transcript turns={sessionOf(agent, "ready", "task")} app={app} agent={agent} setView={() => {}} logRef={log} />
    </div></div>;
  };

  // A start response is not consumption: keep this same editor through unbound startup and failure.
  // Only the matching generation's native first-prompt observation consumes its submitted snapshot;
  // later edits and other targets remain unsent, and the initial launch is never sent twice.
  // Lost responses retain that bounded launch identity across remount for an explicit unchanged retry.
  function PendingContextDraft({ app, artifact }) {
    const draft = app.s.contextualDraft;
    const editor=useRef(null);
    useEffect(()=>{requestAnimationFrame(()=>editor.current?.focus());},[draft?.id]);
    if (!draft) return null;
    const owner = artifact ? app.s.artifactAgents?.[artifact.id] : app.s.run;
    const unsupported = owner?.agent === "other" || owner?.where === "terminal" || (!artifact && app.s.externalAgent === "other");
    const failed = owner?.state === "failed" || owner?.status === "failed";
    return <section className="cv-ended" id="ask-agent-kept-draft" data-screen-label="Ask agent kept draft">
      <h3>{unsupported ? "Continue in your agent’s terminal" : failed ? "The agent could not start" : "Your request is ready"}</h3>
      <p>{unsupported ? "This agent does not accept messages from Conversation. Copy the request and paste it into its terminal." : "Your draft and attachments stay here while you start or reconnect an agent below."}</p>
      <label htmlFor="pending-context-draft">Your message</label>
      <QL.ContextAttachment request={draft.context} onRemove={()=>{app.set({contextualDraft:{...draft,context:null}});requestAnimationFrame(()=>editor.current?.focus());}}/>
      <textarea ref={editor} id="pending-context-draft" className="field" rows={3} value={draft.text} onChange={event => app.set({contextualDraft:{...draft,text:event.target.value}})}/>
      {draft.files.length ? <p>{draft.files.map(file => file.name).join(" · ")}</p> : null}
      {app.s.contextKeptDrafts?.length ? <details><summary>{app.s.contextKeptDrafts.length} previous draft kept</summary>{app.s.contextKeptDrafts.map((kept,index) => <p key={kept.id}><button type="button" className="lnk" onClick={() => app.set({contextualDraft:kept,contextKeptDrafts:app.s.contextKeptDrafts.map((item,at) => at === index ? draft : item)})}>Switch to draft {index + 1}</button></p>)}</details> : null}
      <div className="row"><Btn sm icon="copy" disabled={!draft.text?.trim() && !draft.context && !draft.files.length} onClick={() => app.copy("context-draft", QL.contextMessage(draft))}>Copy request</Btn><Btn sm onClick={() => app.set({agentView:"terminal"})}>Open Terminal</Btn></div>
    </section>;
  }
  function AgentPanelWithConversation({ app }) {
    const run = app.s.run;
    const view = viewOf(app);
    const agent = agentOf(app);
    const state = stateOf(app);
    const known = run && run.agent !== "other" && !["failed"].includes(run.state) && app.s.workspaceMode !== "shell";
    const setView = (agentView) => app.set({ agentView });
    const setState = (cvState) => app.set({ cvState });
    if (app.s.planningView || app.s.buildOutside?.history) return <><PlanningHistory app={app} /><Prototype app={app} /></>;
    // The App draws this strip above the Agent tab when a session has ended (Dock.tsx, q-run-recovery): the work is kept, and Continue previous session appears when the agent's own conversation can be reopened.
    const recovering = window.QL_RECOVERY_PREVIEW && (!run || run.recovering);
    return <>
      {recovering ? <div className="q-run-recovery">
        <p>Session ended · work kept</p>
        {app.s.recoveryError ? <p role="alert">{app.s.recoveryError}</p> : null}
        {run?.nativeSession ? <Btn sm pri onClick={() => app.set({ run: { ...run, state: "running", recovering: false }, cvState: "ready" })}>Continue previous session</Btn> : null}
      </div> : null}
      {!known && app.s.contextualDraft ? <PendingContextDraft app={app}/> : null}
      {known && view === "conversation" ? <Conversation app={app} agent={agent} state={state} setState={setState} setView={setView} /> : <TerminalPanel app={app} />}
      <Prototype app={app} />
    </>;
  }

  /* A Chat's page: the same conversation, as the task's main column. The terminal view is one switch away. */
  function ChatConversation({ app }) {
    const agent = agentOf(app), state = stateOf(app), view = viewOf(app);
    const setView = (agentView) => app.set({ agentView });
    const setState = (cvState) => app.set({ cvState });
    // Each Chat draws its own conversation: switching Chats in the sidebar starts the view afresh.
    return <React.Fragment key={QL.sesFresh?.()?.id || "chat"}>{view === "terminal" ? <TerminalPanel app={app} /> : <Conversation app={app} agent={agent} state={state} setState={setState} setView={setView} context="chat" />}<Prototype app={app} /></React.Fragment>;
  }
  QL.ChatConversation = ChatConversation;
  QL.ViewSwitch = ViewSwitch;
  QL.chatViewOf = viewOf;
  QL.ConversationAgents = AGENTS;

  if (window.QL_CONVERSATION_PREVIEW) {
    QL.AgentPanel = AgentPanelWithConversation;
    QL.AgentMenu = SessionMenu;
  }
  if(FOOTER){
    const ArtifactMenu=QL.ArtifactAgentMenu, ArtifactPanel=QL.ArtifactAgentPanel;
    QL.FlatArtifactMenu=ArtifactMenu;
    // The Conversation draws a live artifact agent; with none (or a plain terminal open) the tab shows the launch card or the shell.
    const shellOpen=(app,artifact)=>{const agent=app.s.artifactAgents?.[artifact?.id];return agent?.workspaceMode==="shell" || !["running","paused","starting","waiting"].includes(agent?.status);};
    QL.ArtifactAgentPanel = function ArtifactConversationPanel({app,artifact}) {
      if (shellOpen(app,artifact) || viewOf(app) === "terminal") return <ArtifactPanel app={app} artifact={artifact}/>;
      const native = app.s.artifactAgents?.[artifact.id];
      const agent = AGENTS[native?.agent] ? native.agent : agentOf(app);
      const state = app.s.cvState || (native?.status === "paused" ? "stopped" : native?.status === "starting" ? "loading" : "ready");
      const setState = cvState => app.set(before => ({cvState, artifactAgents:{...before.artifactAgents,[artifact.id]:{...before.artifactAgents?.[artifact.id],status:cvState === "stopped" ? "paused" : "running"}}}));
      return <><Conversation context="artifact" app={app} agent={agent} state={state} setState={setState} setView={agentView=>app.set({agentView})}/><Prototype app={app}/></>;
    };
    // The Conversation / Terminal switch belongs to the agent in the Agent tab only, as in a task's sidebar; a plain terminal has none.
    QL.ArtifactAgentMenu=({app,artifact})=>{const agentTab=app.s.route.view==="lasting"?app.s.route.dtab==="agent":app.s.railTab==="agent";return <>{agentTab&&!shellOpen(app,artifact)?<ViewSwitch value={viewOf(app)} onChange={agentView=>app.set({agentView})} compact/>:null}<ArtifactMenu app={app} artifact={artifact}/></>;};
  }
  function SidebarViewTabs({app,artifact}) {
    const lasting=!!artifact&&app.s.route.view==="lasting", tool=lasting?app.s.route.dtab:app.s.railTab;
    const selected=tool==="agent"?viewOf(app):tool==="activity"?"files":tool;
    const prefix=artifact?"artifact":"workflow";
    const SessionControls=app.s.switchHistory && QL.SwitchHistoryMenu ? QL.SwitchHistoryMenu : SessionMenu;
    // A plain terminal has no Conversation / Terminal view: both tabs stay in place and are off while the shell shows.
    const shellShown=tool==="agent"&&(artifact?app.s.artifactAgents?.[artifact.id]?.workspaceMode==="shell":app.s.workspaceMode==="shell");
    const allItems=[["conversation","Conversation",QL.ICON["view.conversation"]],["terminal","Terminal",QL.ICON["view.terminal"]],["files","Files",QL.ICON["tab.files"]]];
    const items=QL.CHAT_TASK&&!artifact?allItems.slice(2):allItems;
    const choose=id=>{const mode=id==="conversation"||id==="terminal";if(mode&&shellShown)return;app.set({...mode?{agentView:id}:{},...lasting?{route:{...app.s.route,dtab:mode?"agent":id==="files"?"activity":"comments"}}:{railTab:mode?"agent":id}});};
    return <><div className="rs-tabs flat-view-tabs" role="tablist" aria-label={artifact?"Artifact views":"Task views"} onKeyDown={e=>{if(!["ArrowLeft","ArrowRight","Home","End"].includes(e.key)||e.target.getAttribute("role")!=="tab")return;e.preventDefault();const host=e.currentTarget,at=items.findIndex(([id])=>id===selected),n=e.key==="Home"?0:e.key==="End"?items.length-1:(at+(e.key==="ArrowRight"?1:items.length-1))%items.length;choose(items[n][0]);requestAnimationFrame(()=>host.querySelectorAll('[role="tab"]')[n]?.focus());}}>{items.map(([id,label,icon])=><button type="button" key={id} id={prefix+"-tab-"+id} role="tab" aria-controls={prefix+"-sidebar-panel"} aria-selected={selected===id} aria-disabled={shellShown&&(id==="conversation"||id==="terminal")?"true":undefined} tabIndex={selected===id?0:-1} className={selected===id?"on":""} aria-label={label} data-tip={shellShown&&(id==="conversation"||id==="terminal")?"A plain terminal has no Conversation or Terminal view":label} data-tip-side="bottom" onClick={()=>choose(id)}><Icon name={icon} size={13}/><span>{label}</span>{id==="comments"&&app.v.openComments?<b>{app.v.openComments}</b>:null}</button>)}</div>{/* The ⋯ slot is kept on every tab (an empty spacer where the agent's menu is not shown), so the tabs never move. */}{tool==="agent"?(artifact?<QL.FlatArtifactMenu app={app} artifact={artifact}/>:<SessionControls app={app}/>):<span className="rs-menu-slot" aria-hidden="true"/>}</>;
  }
  QL.SidebarViewTabs=SidebarViewTabs;
  QL.AgentConversation = Conversation;
  QL.ConversationTurn = Turn;
})();
