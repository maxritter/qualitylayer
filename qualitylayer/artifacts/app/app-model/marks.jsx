// Agent and file marks, the facts a task row shows, plan limits,
// sessions and usage. Loaded after parts.jsx and data.jsx, before shell.jsx; everything hangs on window.QL.
// Each agent's mark is that product's own logo, used only to name it.
// All numbers are illustrative.
(function () {
  const QL = (window.QL = window.QL || {});
  const { Icon, Popover } = QL;
  const { useState } = React;

  // Lucide icons (ISC) this layer adds to the model's set.
  Object.assign(QL.icons, {
    keyboard: [["path", { d: "M10 8h.01" }], ["path", { d: "M12 12h.01" }], ["path", { d: "M14 8h.01" }], ["path", { d: "M16 12h.01" }], ["path", { d: "M18 8h.01" }], ["path", { d: "M6 8h.01" }], ["path", { d: "M7 16h10" }], ["path", { d: "M8 12h.01" }], ["rect", { width: "20", height: "16", x: "2", y: "4", rx: "2" }]],
    brain: [["path", { d: "M12 18V5" }], ["path", { d: "M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4" }], ["path", { d: "M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5" }], ["path", { d: "M17.997 5.125a4 4 0 0 1 2.526 5.77" }], ["path", { d: "M18 18a4 4 0 0 0 2-7.464" }], ["path", { d: "M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517" }], ["path", { d: "M6 18a4 4 0 0 1-2-7.464" }], ["path", { d: "M6.003 5.125a4 4 0 0 0-2.526 5.77" }]],
    "lock-open": [["rect", { width: "18", height: "11", x: "3", y: "11", rx: "2", ry: "2" }], ["path", { d: "M7 11V7a5 5 0 0 1 9.9-1" }]],
    star: [["path", { d: "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" }]],
    "hard-drive": [["line", { x1: "22", x2: "2", y1: "12", y2: "12" }], ["path", { d: "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" }], ["line", { x1: "6", x2: "6.01", y1: "16", y2: "16" }], ["line", { x1: "10", x2: "10.01", y1: "16", y2: "16" }]],
    "chart-column": [["path", { d: "M3 3v16a2 2 0 0 0 2 2h16" }], ["path", { d: "M18 17V9" }], ["path", { d: "M13 17V5" }], ["path", { d: "M8 17v-3" }]],
  });

  const AGENTS = {
    claude: { name: "Claude Code", vb: "0 0 256 257", color: "#d97757", paths: [{ d: "m50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z" }] },
    codex: { name: "Codex", vb: "100 100 411 411", paths: [{ even: true, d: "M252.794 108.802C289.191 99.0484 326.265 110.305 351.148 135.135C385.113 126.072 422.85 134.862 449.492 161.505C476.136 188.149 484.925 225.888 475.862 259.85V259.854C500.696 284.735 511.95 321.81 502.198 358.207C492.447 394.602 464.161 421.084 430.215 430.217C421.083 464.162 394.603 492.448 358.206 502.199C321.812 511.951 284.734 500.693 259.852 475.864C225.887 484.927 188.15 476.137 161.507 449.495C134.864 422.851 126.073 385.111 135.136 351.149C110.304 326.266 99.0496 289.192 108.801 252.795C118.552 216.4 146.84 189.918 180.784 180.785C189.917 146.841 216.396 118.553 252.794 108.802ZM374.292 407.145C374.292 411.271 372.092 415.086 368.517 417.148L283.723 466.102C302.487 480.585 327.555 486.459 352.217 479.852C386.997 470.532 410.068 439.312 410.555 405.006V317.717C410.555 315.08 409.125 312.621 406.843 311.303L374.292 292.509V407.145ZM251.868 415.897C248.296 417.959 243.893 417.959 240.317 415.897L155.526 366.942C152.366 390.436 159.811 415.08 177.866 433.136H177.863C203.325 458.594 241.896 462.962 271.85 446.232L347.449 402.586C349.735 401.268 351.148 398.8 351.148 396.163V358.579L251.868 415.897ZM368.602 220.628C366.319 219.309 363.474 219.318 361.191 220.637L328.641 239.431L427.921 296.749C431.496 298.811 433.697 302.627 433.697 306.752V404.661C455.622 395.654 473.244 376.881 479.851 352.218C489.169 317.442 473.668 281.85 444.201 264.274L368.602 220.628ZM177.303 206.34C155.377 215.348 137.756 234.122 131.148 258.783C121.832 293.561 137.331 329.153 166.799 346.727L242.398 390.373C244.68 391.692 247.525 391.684 249.807 390.366L282.357 371.572L183.078 314.253C179.504 312.189 177.303 308.375 177.303 304.251V206.34ZM259.849 279.145V331.858L305.5 358.213L351.15 331.858V279.145L305.5 252.789L259.849 279.145ZM327.276 144.9C308.512 130.418 283.445 124.543 258.782 131.15C224.002 140.471 200.931 171.691 200.445 205.995V293.286C200.445 295.923 201.875 298.381 204.158 299.7L236.707 318.493V203.856C236.707 199.731 238.909 195.916 242.483 193.853L327.276 144.9ZM433.137 177.867C407.675 152.407 369.103 148.038 339.149 164.769L263.55 208.415C261.265 209.734 259.852 212.202 259.852 214.838V252.423L359.132 195.105C362.703 193.041 367.108 193.041 370.682 195.105L455.473 244.06C458.635 220.567 451.189 195.922 433.135 177.867H433.137Z" }] },
    pi: { name: "Pi", vb: "165.29 165.29 469.43 469.43", paths: [{ even: true, d: "M165.29 165.29H517.36V400H400V517.36H282.65V634.72H165.29ZM282.65 282.65V400H400V282.65Z" }, { d: "M517.36 400H634.72V634.72H517.36Z" }] },
    "oh-my-pi": { name: "Oh My Pi", vb: "0 0 24 24", paths: [{ d: "M2 3h20v4h-3v14h-4V7h-2v14H9V7H6v14H2V7Z" }] },
    opencode: { name: "OpenCode", vb: "0 0 32 40", paths: [{ d: "M24 32H8V16H24V32Z", soft: true }, { even: true, d: "M24 8H8V32H24V8ZM32 40H0V0H32V40Z" }] },
    cursor: { name: "Cursor", vb: "0 0 466.73 532.09", paths: [{ d: "M457.43,125.94L244.42,2.96c-6.84-3.95-15.28-3.95-22.12,0L9.3,125.94c-5.75,3.32-9.3,9.46-9.3,16.11v247.99c0,6.65,3.55,12.79,9.3,16.11l213.01,122.98c6.84,3.95,15.28,3.95,22.12,0l213.01-122.98c5.75-3.32,9.3-9.46,9.3-16.11v-247.99c0-6.65-3.55-12.79-9.3-16.11h-.01ZM444.05,151.99l-205.63,356.16c-1.39,2.4-5.06,1.42-5.06-1.36v-233.21c0-4.66-2.49-8.97-6.53-11.31L24.87,145.67c-2.4-1.39-1.42-5.06,1.36-5.06h411.26c5.84,0,9.49,6.33,6.57,11.39h-.01Z" }] },
    antigravity: { name: "Antigravity", vb: "0 0 128 128", image: "data:image/png;base64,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", paths: [] },
    grok: { name: "Grok", vb: "0 0 24 24", paths: [{ d: "M9.26905 15.284L17.2479 9.36086C17.6391 9.07047 18.1981 9.18374 18.3845 9.63478C19.3655 12.0135 18.9272 14.8721 16.9755 16.8349C15.0238 18.7976 12.3082 19.228 9.8261 18.2477L7.1146 19.5102C11.0037 22.1834 15.7263 21.5223 18.6774 18.5525C21.0182 16.1985 21.7432 12.9897 21.0653 10.0961L21.0714 10.1023C20.0884 5.85143 21.3131 4.15233 23.8218 0.677913C23.8812 0.595532 23.9406 0.513151 24 0.428711L20.6987 3.74866V3.73836L9.267 15.2861" }, { d: "M7.62249 16.7237C4.83113 14.0422 5.3124 9.89222 7.69417 7.49905C9.45541 5.72786 12.341 5.00497 14.86 6.06768L17.5653 4.81138C17.0779 4.45714 16.4533 4.07613 15.7365 3.80839C12.4966 2.46764 8.6178 3.13492 5.98413 5.78141C3.45081 8.32904 2.65415 12.2463 4.02219 15.5889C5.04412 18.0871 3.36889 19.8541 1.68137 21.6377C1.08337 22.2699 0.483318 22.9022 0 23.5716L7.62045 16.7257" }] },
    copilot: { name: "GitHub Copilot", vb: "0 0 24 24", paths: [{ d: "M23.922 16.992c-.861 1.495-5.859 5.023-11.922 5.023-6.063 0-11.061-3.528-11.922-5.023A.641.641 0 0 1 0 16.736v-2.869a.841.841 0 0 1 .053-.22c.372-.935 1.347-2.292 2.605-2.656.167-.429.414-1.055.644-1.517a10.195 10.195 0 0 1-.052-1.086c0-1.331.282-2.499 1.132-3.368.397-.406.89-.717 1.474-.952 1.399-1.136 3.392-2.093 6.122-2.093 2.731 0 4.767.957 6.166 2.093.584.235 1.077.546 1.474.952.85.869 1.132 2.037 1.132 3.368 0 .368-.014.733-.052 1.086.23.462.477 1.088.644 1.517 1.258.364 2.233 1.721 2.605 2.656a.832.832 0 0 1 .053.22v2.869a.641.641 0 0 1-.078.256ZM12.172 11h-.344a4.323 4.323 0 0 1-.355.508C10.703 12.455 9.555 13 7.965 13c-1.725 0-2.989-.359-3.782-1.259a2.005 2.005 0 0 1-.085-.104L4 11.741v6.585c1.435.779 4.514 2.179 8 2.179 3.486 0 6.565-1.4 8-2.179v-6.585l-.098-.104s-.033.045-.085.104c-.793.9-2.057 1.259-3.782 1.259-1.59 0-2.738-.545-3.508-1.492a4.323 4.323 0 0 1-.355-.508h-.016.016Zm.641-2.935c.136 1.057.403 1.913.878 2.497.442.544 1.134.938 2.344.938 1.573 0 2.292-.337 2.657-.751.384-.435.558-1.15.558-2.361 0-1.14-.243-1.847-.705-2.319-.477-.488-1.319-.862-2.824-1.025-1.487-.161-2.192.138-2.533.529-.269.307-.437.808-.438 1.578v.021c0 .265.021.562.063.893Zm-1.626 0c.042-.331.063-.628.063-.894v-.02c-.001-.77-.169-1.271-.438-1.578-.341-.391-1.046-.69-2.533-.529-1.505.163-2.347.537-2.824 1.025-.462.472-.705 1.179-.705 2.319 0 1.211.175 1.926.558 2.361.365.414 1.084.751 2.657.751 1.21 0 1.902-.394 2.344-.938.475-.584.742-1.44.878-2.497Z" }, { d: "M14.5 14.25a1 1 0 0 1 1 1v2a1 1 0 0 1-2 0v-2a1 1 0 0 1 1-1Zm-5 0a1 1 0 0 1 1 1v2a1 1 0 0 1-2 0v-2a1 1 0 0 1 1-1Z" }] },
  };
  /** "Claude Code", "claude", "claude-code" and the like to one key. */
  function agentKey(a) {
    const k = String(a || "").toLowerCase().replace(/[^a-z]/g, "");
    if (k.startsWith("claude")) return "claude";
    if (k.startsWith("codex") || k === "openai") return "codex";
    if (k.startsWith("opencode")) return "opencode";
    if (k.startsWith("cursor")) return "cursor";
    if (k.startsWith("grok")) return "grok";
    if (k.startsWith("antigravity") || k === "agy") return "antigravity";
    if (k.startsWith("githubcopilot") || k.startsWith("copilot")) return "copilot";
    if (k === "pi") return "pi";
    if (k.startsWith("ohmypi")) return "oh-my-pi";
    return null;
  }
  /** An agent's mark: Claude keeps its own colour, the others draw in the text colour. */
  function AgentMark({ agent, size = 14, className, title }) {
    const key = agentKey(agent);
    const a = AGENTS[key];
    if (!a) return <Icon name="bot" size={size} className={className} />;
    return (
      <svg className={"amk" + (className ? " " + className : "")} data-agent={key} viewBox={a.vb} width={size} height={size} style={{ color: a.color }} role={title ? "img" : undefined} aria-label={title || undefined} aria-hidden={title ? undefined : "true"}>
        {a.image ? <image href={a.image} width="128" height="128" /> : null}
        {a.paths.map((p, i) => <path key={i} d={p.d} fill="currentColor" fillRule={p.even ? "evenodd" : undefined} opacity={p.soft ? 0.32 : undefined} />)}
      </svg>
    );
  }
  const agentName = (a) => (AGENTS[agentKey(a)] || {}).name || String(a);

  /* ── file marks: a small badge per kind, the way the Files tree, chips and diffs show a file ── */
  const FILE_KIND = {
    ts: ["TS", "#3178c6"], tsx: ["TS", "#3178c6"], mts: ["TS", "#3178c6"], js: ["JS", "#d6b200"], jsx: ["JS", "#d6b200"], mjs: ["JS", "#d6b200"],
    go: ["GO", "#00a7d0"], rs: ["RS", "#c4532b"], rb: ["RB", "#c8232c"], java: ["JV", "#d47628"], kt: ["KT", "#7f52ff"], swift: ["SW", "#f05138"],
    css: ["#", "#8b5cf6"], scss: ["#", "#c6538c"], html: ["<>", "#e34c26"], sql: ["SQ", "#2f8f83"], sh: ["$", "#4d4d4d"], yml: ["Y", "#cb3a3a"], yaml: ["Y", "#cb3a3a"],
    json: ["{}", "#b7791f"], toml: ["T", "#9c4221"], lock: ["L", "#737373"],
  };
  function FileIcon({ path, size = 14, className }) {
    const name = String(path || "").split("/").pop();
    const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
    if (ext === "md" || ext === "mdx") return <span className={"fic md" + (className ? " " + className : "")} style={{ width: size, height: size }} aria-hidden="true"><svg viewBox="0 0 16 16" width={size - 2} height={size - 2}><path d="M2.5 11V5l2.5 3 2.5-3v6M11 5v6m0 0-2-2m2 2 2-2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></span>;
    if (ext === "py") return <span className={"fic py" + (className ? " " + className : "")} style={{ width: size, height: size }} aria-hidden="true" />;
    const kind = FILE_KIND[ext];
    if (!kind) return <Icon name="file" size={size} className={"fic-plain" + (className ? " " + className : "")} />;
    return <span className={"fic" + (className ? " " + className : "")} style={{ width: size, height: size, "--fic": kind[1] }} aria-hidden="true"><b>{kind[0]}</b></span>;
  }
  /** A file as an inline chip: its mark and name, the whole path on hover; clicking opens it. */
  function FileChip({ path, onClick, children }) {
    const name = String(path).split("/").pop();
    return <button type="button" className="fchip" title={path} onClick={onClick}><FileIcon path={path} size={13} /><span>{children || name}</span></button>;
  }
  function CommitChip({ sha, onClick }) {
    return <button type="button" className="fchip commit" title={"Commit " + sha} onClick={onClick}><Icon name="git-commit-horizontal" size={13} /><span>{sha}</span></button>;
  }

  /* ── what a task row shows beside its status: branch, pull request and its checks, the agent, the last change ── */
  const FACTS = {
    payments: { branch: null, pr: null, age: "4 min" },
    "api-keys": { branch: "rotate-api-keys", pr: { n: 88, checks: "run" }, age: "40 min", unread: true },
    webhooks: { branch: "webhook-retries", pr: null, age: "12 min" },
    queue: { branch: "queue-v2", pr: null, age: "40 min" },
    "csv-export": { branch: "csv-export", pr: { n: 81, checks: "merged" }, age: "1 d" },
    "invoice-email": { branch: "invoice-email", pr: null, age: "2 d" },
    "offline-receipts": { branch: "offline-receipts", pr: { n: 64, checks: "merged" }, age: "13 d" },
    "payment-alerts": { branch: "payment-alerts", pr: { n: 59, checks: "merged" }, age: "19 d" },
    "receipts-chat": { branch: null, pr: null, age: "4 min", unread: true },
    "usage-review": { branch: "feat/usage-export", pr: null, age: "1 min", unread: true },
  };
  function factsOf(t) {
    // A Chat opened from New chat is new; the page's own Chat keeps its facts as another row.
    const fresh = QL.sesFresh?.();
    if (t.id === "payments" && fresh) return { age: fresh.resumed ? fresh.resumed.when : "now" };
    if (/^ses-new-/.test(t.id)) return { age: "now" };
    const f = Object.assign({}, FACTS[t.id === "ses-first" ? "payments" : t.id] || {});
    if (t.id === "payments" && QL.data.task.branch) f.branch = QL.data.task.branch;
    return f;
  }
  const CHECK_WORD = { pass: "checks passed", run: "checks running", fail: "a check failed", merged: "merged" };
  /** The third line of a task row: branch, pull request with its checks, and the agent's mark at the end. */
  function TaskMeta({ t }) {
    const f = factsOf(t);
    return (
      <span className="tmeta">
        {f.branch ? <span className="tm-br" title={"Branch " + f.branch} role="img" aria-label={"Branch " + f.branch}><Icon name="git-branch" size={12} /><span aria-hidden="true">{f.branch}</span></span> : null}
        {f.pr ? <span className={"tm-pr " + f.pr.checks} title={"Pull request #" + f.pr.n + " · " + CHECK_WORD[f.pr.checks]}><Icon name="git-pull-request" size={12} />#{f.pr.n}{f.pr.checks === "pass" ? <Icon name="circle-check" size={11} /> : f.pr.checks === "fail" ? <Icon name="circle-x" size={11} /> : f.pr.checks === "run" ? <i className="tm-dot" aria-hidden="true" /> : null}</span> : null}
        <span className="sp" />
        {t.agent ? <AgentMark agent={t.agent} size={12} title={agentName(t.agent)} /> : null}
      </span>
    );
  }

  /* ── plan limits: each subscription window as the agent reports it; the marker is where an even pace would leave you now ── */
  const LIMITS = {
    checked: "1 min ago",
    agents: [
      { agent: "claude", plan: "Max", windows: [{ label: "5 hours", left: 64, even: 38, reset: "1 h 54 min" }, { label: "This week", left: 42, even: 51, reset: "3 d 13 h" }, { label: "This week · Fable", left: 91, even: 51, reset: "3 d 13 h" }] },
      { agent: "codex", plan: "Pro", windows: [{ label: "5 hours", left: 97, even: 70, reset: "3 h 30 min" }, { label: "This week", left: 18, even: 41, reset: "2 d 21 h" }] },
      { agent: "copilot", plan: null, windows: [{ label: "This month", left: 62, even: 43, reset: "17 d" }] },
    ],
  };
  const LOW = 25;
  const tightest = (a) => a.windows.reduce((m, w) => (w.left < m.left ? w : m), a.windows[0]);
  /* ── paid credits: when an agent's week is used up and its account holds credits, work goes on and is billed to them ──
     Only the "credits" limits state shows it (the sidebar, the popover, the Start cards); the balance is illustrative. */
  const CREDITS = { codex: "12,999.67" };
  const onCredits = (agent, state) => (state === "credits" ? CREDITS[agent] || null : null);
  /** The agent's windows as they stand while it runs on credits: its week is used up. */
  const usedUp = (a, state) => (onCredits(a.agent || a.key, state) ? { ...a, windows: a.windows.map((w) => (w.label === "This week" ? { ...w, left: 0 } : w)) } : a);
  /** The one line that says it, everywhere: the limits row, the popover, the Start cards. */
  const creditsLine = (agent, state) => (onCredits(agent, state) ? "Weekly limit used · running on credits (balance " + onCredits(agent, state) + ")" : null);
  function LimitBar({ w, tag }) {
    const low = w.left < LOW;
    const ahead = w.left > 0 && w.left < w.even;
    return (
      <div className={"lim-w" + (low ? " low" : "")}>
        <span className="lim-l" title={w.label}>{w.label}</span>
        <span className="lim-track" role="img" aria-label={(100-w.left) + " % used, resets in " + w.reset + (ahead ? ", ahead of an even pace" : "")}><i style={{ width: (100-w.left) + "%" }} /><b style={{ left: (100-w.even) + "%" }} title="Where an even pace would be now" /></span>
        <span className="lim-n">{100-w.left} %</span>
        <span className="lim-r" title={"Resets in " + w.reset}>{w.reset}</span>
        {tag && ahead ? <span className="lim-ahead"><Icon name={QL.ICON["limits.ahead"]} size={12} />ahead of pace</span> : null}
      </div>
    );
  }
  /** The agents that report no plan limits: one quiet row of their marks wherever limits are listed, never a sentence. */
  const NO_LIMITS = ["pi", "opencode", "cursor", "grok", "antigravity"];
  const NO_LIMITS_WORDS = "These agents don't report plan limits";
  /* Up to five silent agents stand in the row; more fold into "Not reporting · N", which opens to their marks (LimitsPanel.tsx SILENT_INLINE). */
  const SILENT_INLINE = 5;
  function QuietLimits() {
    const marks = NO_LIMITS.map((a) => <span key={a} className="lim-silent" role="img" aria-label={agentName(a) + " reports no plan limits"} title={agentName(a) + " reports no plan limits"}><AgentMark agent={a} size={13} /></span>);
    if (NO_LIMITS.length > SILENT_INLINE)
      return (
        <details className="lim-quiet lim-fold" title={NO_LIMITS_WORDS}>
          <summary aria-label={NO_LIMITS_WORDS + ": " + NO_LIMITS.map(agentName).join(", ")}><Icon name="chevron-right" size={14} />Not reporting · {NO_LIMITS.length}</summary>
          <div className="lim-silent-row">{marks}</div>
        </details>
      );
    return (
      <div className="lim-quiet" title={NO_LIMITS_WORDS}>
        <span className="lim-silent-row">{marks}</span>
        <span className="lim-silent-words">report no limits</span>
      </div>
    );
  }
  /** What stands where Claude Code's bars would when its /usage read failed: it can be tried again.
      An agent billed by use (an API key, a gateway) is not listed here; usage.jsx shows its estimated cost instead. */
  function LimitState({ onRetry }) {
    return (
      <span className="lim-st" title="Claude Code didn't answer its /usage command">Couldn't read limits
        <button type="button" className="lim-retry" aria-label="Retry reading limits" title="Read again" onClick={onRetry}><Icon name={QL.ICON["limits.retry"]} size={12} /></button>
      </span>
    );
  }
  /** `claude` is the state Claude Code shows in: "ok" reports its windows, "failed" shows a row without a bar.
      `agents` names the agents on a plan (usage.jsx leaves out those billed by use); every agent with limits when absent.
      While one agent could not be read, the time is not said once for all: each agent that was read says its own. */
  function LimitsPanel({ claude = "ok", onRetry, agents, credits = null }) {
    return (
      <div className="lim-panel">
        <div className="lim-w lim-cols" aria-hidden="true"><span /><span /><span className="lim-n">Used</span><span className="lim-r">Resets in</span></div>
        {LIMITS.agents.filter((a) => !agents || agents.includes(a.agent)).map((plain) => { const a = usedUp(plain, credits); return (
          <section key={a.agent} className="lim-agent">
            <div className="lim-h"><AgentMark agent={a.agent} size={14} /><b>{agentName(a.agent)}</b>{a.agent === "claude" && claude !== "ok" ? <LimitState onRetry={onRetry} /> : <><span className="dim">{a.plan}</span>{claude === "failed" ? <span className="lim-st">checked {LIMITS.checked}</span> : null}</>}</div>
            {a.agent === "claude" && claude !== "ok" ? null : a.windows.map((w) => <LimitBar key={w.label} w={w} tag />)}
            {creditsLine(a.agent, credits) ? <div className="lim-credit" role="note"><Icon name="wallet" size={12} />{creditsLine(a.agent, credits)}</div> : null}
          </section>
        ); })}
      </div>
    );
  }
  // The sidebar foot's line and its popover are usage.jsx's UsageFoot: plan limits and, for agents billed by use, estimated cost.

  /* ── Files tab: the task's branch and its changes, and where to open the checkout (in the Files tab) ── */
  const CHANGED = [["services/payments/src/charge.ts", 142, 31], ["services/payments/src/ask-bank.ts", 88, 12], ["services/payments/src/bank-message.ts", 46, 9], ["services/checkout/src/pay.ts", 61, 4], ["tests/payments/charge.test.ts", 75, 0]];
  const EDITORS = [
    ["vscode", "VS Code", <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="#2f80ed" d="M23.15 2.587 18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z" /></svg>],
    ["cursor", "Cursor", <AgentMark agent="cursor" size={14} />],
    ["zed", "Zed", <Icon name="file-code" size={14} />],
    ["finder", "Finder", <Icon name="folder-open" size={14} />],
    ["terminal", "Terminal", <Icon name="square-terminal" size={14} />],
  ];
  function GitCard({ app }) {
    const s = app.s;
    const t = QL.data.task;
    const [showAll, setShowAll] = useState(false);
    const open = s.pop === "open-in";
    const editor = EDITORS.find((e) => e[0] === (s.editor || "vscode"));
    // From the review on, the pull request has a line of its own that opens the page reading it (Workflow model: verify.html#read-pull-request).
    const reviewing = app.v.stage === "shipped" || QL.STEP3[app.v.stage] === "verify";
    const add = CHANGED.reduce((n, c) => n + c[1], 0), del = CHANGED.reduce((n, c) => n + c[2], 0);
    return (
      <section className="git-card" aria-label="Branch and changes">
        <div className="git-row"><Icon name="git-branch" size={13} /><span className="git-br" title={"Branch " + (t.branch || "dev")}>{t.branch || "dev"}</span>{reviewing ? null : <span className="dim">· no pull request yet</span>}
          <span className="sp" />
          {QL.data.pr.files===0 ? null : <button type="button" className="git-view" aria-label="View changes" title="View the changes in the code viewer" onClick={() => (QL.openWorkspace ? QL.openWorkspace(app) : app.toast("Opens the Review workspace."))}><Icon name="file-diff" size={14} /><span className="git-view-label">View changes</span></button>}
          <span className="git-open" style={{ position: "relative" }}>
            <button type="button" className="git-open-main" onClick={() => app.toast("Opens the checkout in " + editor[1])}>{editor[2]}<span>Open</span></button>
            <button type="button" className="git-open-more" aria-label="Open in…" aria-haspopup="menu" aria-expanded={open} data-pop-anchor onClick={() => app.togglePop("open-in")}><Icon name="chevron-down" size={12} /></button>
            <Popover open={open} onClose={() => app.set({ pop: null })} label="Open in">
              <div className="menu" role="menu">{EDITORS.map((e) => <button type="button" role="menuitem" key={e[0]} className="mi" onClick={() => { app.set({ pop: null, editor: e[0] }); app.toast("Opens the checkout in " + e[1]); }}>{e[2]}<span>{e[1]}</span><span className="n">{e[0] === editor[0] ? <Icon name="check" size={13} /> : null}</span></button>)}</div>
            </Popover>
          </span>
        </div>
        {reviewing ? <button type="button" className="git-changes git-request" onClick={() => app.toast("Opens the pull request as a page.")}><Icon name="git-pull-request" size={13} /><span>Pull request</span><span className="sp" /><span className="git-n">not sent yet</span></button> : null}
        {QL.data.pr.files===0 ? <p className="git-changes dim">No changes yet</p> : <button type="button" className="git-changes" onClick={() => (QL.openWorkspace ? QL.openWorkspace(app) : app.toast("Opens the Review workspace."))}>
          <span>View {QL.data.pr.files} changed files</span><span className="git-add">+{add}</span><span className="git-del">−{del}</span><span className="sp" />
        </button>}
        {QL.data.pr.files===0 ? null : <ul className="git-files">{(showAll ? CHANGED : CHANGED.slice(0, 3)).map(([p, a, d]) => <li key={p}><button type="button" title={p} onClick={() => app.toast("Opens the diff of " + p)}><FileIcon path={p} size={13} /><span className="git-path"><span className="git-dir">{p.split("/").slice(0, -1).join("/")}/</span>{p.split("/").pop()}</span><span className="git-add">+{a}</span><span className="git-del">{d ? "−" + d : ""}</span></button></li>)}</ul>}
        {CHANGED.length > 3 && !(QL.data.pr.files===0) ? <button type="button" className="lnk git-more" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : "Show all " + CHANGED.length + " files"}</button> : null}
      </section>
    );
  }

  /* Each agent's models, one list for every picker: display names, with the provider-qualified ids the agent is started with. */
  // As the App's catalog (src/core/agents/agents.json) names them; Claude Code's in the order Opus, Sonnet, Fable, Haiku.
  const viaCodex = (prefix) => [{ value: prefix + "gpt-6.1-sol", label: "GPT-6.1 Sol" }, { value: prefix + "gpt-6-astra", label: "GPT-6 Astra" }, { value: prefix + "gpt-6.1-terra", label: "GPT-6.1 Terra" }, { value: prefix + "gpt-6-luna", label: "GPT-6 Luna" }];
  const MODELS = {
    claude: [{ value: "claude-opus-5-6", label: "Opus 5.6" }, { value: "claude-sonnet-5-6", label: "Sonnet 5.6" }, { value: "claude-fable-5-2", label: "Fable 5.2" }, { value: "claude-haiku-5-5", label: "Haiku 5.5" }],
    codex: [{ value: "gpt-6.2-sol", label: "GPT-6.2 Sol" }, { value: "gpt-6.3-astra", label: "GPT-6.3 Astra" }, ...viaCodex("")],
    pi: [{ value: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol" }, { value: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra" }, ...viaCodex("openai-codex/")],
    "oh-my-pi": [{ value: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol" }, { value: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra" }, ...viaCodex("openai-codex/")],
    opencode: [{ value: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol" }, { value: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra" }, ...viaCodex("openai/")],
    cursor: [{ value: "auto", label: "Auto" }, { value: "composer-2.5", label: "Composer 2.5" }, { value: "claude-opus-5-5-high", label: "Opus 5.5 (High)" }, { value: "gpt-5.6-sol-high", label: "GPT-5.6 Sol (High)" }],
    grok: [{ value: "grok-4.7", label: "Grok 4.7" }],
    copilot: [{ value: "claude-opus-5.5", label: "Claude Opus 5.5" }, { value: "claude-sonnet-5.5", label: "Claude Sonnet 5.5" }, { value: "gpt-6.1-sol", label: "GPT-6.1 Sol" }, { value: "auto", label: "Auto" }, { value: "claude-haiku-5.5", label: "Claude Haiku 5.5" }, { value: "gpt-5.4-mini", label: "GPT-5.4 mini" }],
    antigravity: [
      { value: "gemini-4-neon-high", label: "Gemini 4 Neon (High)", icon: "sparkles" },
      { value: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)", icon: "sparkles" },
      { value: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
      { value: "claude-sonnet-5-5-medium", label: "Claude Sonnet 5.5 (Medium)" },
      { value: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)", icon: "sparkles" },
    ],
  };
  /* What an agent itself reports it can use now, after the catalog's: the output of its list command (OpenCode: opencode models; Pi: pi --list-models). */
  const asId = (id) => ({ value: id, label: id });
  const REPORTED = {
    antigravity: [
      ...["Gemini 4 Neon", "Gemini 4 Hydrogen", "Gemini 4 Carbon", "Claude Opus 5.5", "Claude Sonnet 5.5"].flatMap(label =>
        ["Low", "Medium", "High", ...(/Neon|Hydrogen/.test(label) ? ["XHigh"] : [])].map(level => ({
          value: (label + "-" + level).toLowerCase().replace(/[ .]/g, "-"), label: label + " (" + level + ")",
          icon: label.startsWith("Gemini") ? "sparkles" : undefined,
        }))).filter(item => !MODELS.antigravity.some(model => model.value === item.value)),
      { value: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)", icon: "sparkles" },
    ],
    opencode: ["alibaba-token-plan/deepseek-v4.1-flash-1017", "alibaba-token-plan/qwen3.8-coder-plus"].map(asId),
    pi: ["anthropic/claude-sonnet-5-5", "google/gemini-3.8-pro"].map(asId),
  };
  /* Which agents take a model id the catalog does not name, and how each writes one (checked against each CLI's own docs and --help):
     Claude Code: --model takes any id its endpoint serves (ANTHROPIC_BASE_URL gateways). Codex: -m with a provider set in config.toml.
     Pi and OpenCode: provider/model. Grok: a [model.<id>] block of ~/.grok/config.toml. Copilot: any id it accepts, or auto. Cursor picks from the account's own list only. */
  const SLASH = "Use provider/model, with no spaces or shell characters.", PLAIN = "Use the model id only, with no spaces or shell characters.";
  const TAKES = {
    antigravity: { ph: "model-id", hint: "The configured Antigravity model ID used with agy --model.", re: /^[a-z0-9][a-z0-9._-]*$/i, bad: PLAIN },
    claude: { ph: "model-id", hint: "An id your gateway or provider serves.", re: /^[A-Za-z0-9][A-Za-z0-9._:\/@-]*(\[1m\])?$/, bad: PLAIN },
    codex: { ph: "model-id", hint: "An id the provider in your config.toml serves.", re: /^[A-Za-z0-9][A-Za-z0-9._-]*$/, bad: PLAIN },
    pi: { ph: "provider/model", hint: "As “pi --list-models” prints it, or as models.json names it.", re: /^[A-Za-z0-9][A-Za-z0-9._:@#-]*\/[A-Za-z0-9._:\/@#-]+$/, bad: SLASH },
    "oh-my-pi": { ph: "provider/model", hint: "As “omp --list-models” prints it, or as models.json names it.", re: /^[A-Za-z0-9][A-Za-z0-9._:@#-]*\/[A-Za-z0-9._:\/@#-]+$/, bad: SLASH },
    opencode: { ph: "provider/model", hint: "As “opencode models” prints it.", re: /^[A-Za-z0-9][A-Za-z0-9._:@#-]*\/[A-Za-z0-9._:\/@#-]+$/, bad: SLASH },
    grok: { ph: "model-id", hint: "The name of a [model.<id>] block in ~/.grok/config.toml.", re: /^[A-Za-z0-9][A-Za-z0-9._-]*$/, bad: PLAIN },
    copilot: { ph: "model-id", hint: "A model id Copilot accepts, such as claude-opus-5.5 or auto.", re: /^[A-Za-z0-9][A-Za-z0-9._-]*$/, bad: PLAIN },
  };
  const takesAdded = (agent) => !!TAKES[agentKey(agent)];
  const addProblem = (agent, id) => { const t = TAKES[agentKey(agent)]; return !id || (t && t.re.test(id) && !id.includes("..")) ? "" : (t ? t.bad : SLASH); };
  /* One store for what the person added and chose as default; every picker and Settings › Agents › Models read it. */
  const STORE = { added: { opencode: ["my-gateway/custom-model-1"], pi: ["local-ollama/llama-4:70b"] }, dflt: {}, watchers: new Set() };
  const emit = () => STORE.watchers.forEach((fn) => fn());
  const addedOf = (agent) => STORE.added[agentKey(agent)] || [];
  const addModel = (agent, id) => { const k = agentKey(agent); if (!(STORE.added[k] || []).includes(id) && !listedIds(k).includes(id)) STORE.added[k] = (STORE.added[k] || []).concat(id); emit(); };
  const removeModel = (agent, id) => { const k = agentKey(agent); STORE.added[k] = (STORE.added[k] || []).filter((x) => x !== id); if (STORE.dflt[k] === id) delete STORE.dflt[k]; emit(); };
  const setDefault = (agent, id) => { STORE.dflt[agentKey(agent)] = id; emit(); };
  const listedIds = (k) => [...(MODELS[k] || []).map((m) => m.value), ...(REPORTED[k] || []).map((m) => m.value)];
  /* The kind of each model in an agent's list: built in (the catalog's), reported by the agent, or added by the person. */
  const kindOf = (agent, id) => { const k = agentKey(agent); return (MODELS[k] || []).some((m) => m.value === id) ? "catalog" : (REPORTED[k] || []).some((m) => m.value === id) ? "reported" : "added"; };
  // The model an agent starts with when nobody chose one: the person's choice, else for OpenCode the `model` of its own config (a provider OpenAI is not connected for), else the first.
  const OWN_MODEL = { opencode: "alibaba-token-plan/deepseek-v4.1-flash-1017" };
  const defaultModel = (agent) => STORE.dflt[agentKey(agent)] || OWN_MODEL[agentKey(agent)] || (MODELS[agentKey(agent)] || [])[0]?.value;
  const ADD_MODEL = "Add a model…";
  /* One list per agent for every picker: the catalog's models, what the agent reports, what was added, then the Add a model row where the agent takes one. */
  // Reported and added models carry their mark in every menu, as in Settings: a server for what the agent reports, a pencil for what was added.
  const marked = (icon) => (m) => ({ ...m, icon: m.icon || icon });
  const modelsOf = (agent) => { const k = agentKey(agent); return (MODELS[k] || []).concat((REPORTED[k] || []).map(marked(QL.ICON["model.reported"])), addedOf(k).map(asId).map(marked(QL.ICON["model.added"])), takesAdded(k) ? [{ value: ADD_MODEL, label: ADD_MODEL, icon: "plus", add: k }] : []); };
  const modelName = (id) => { for (const list of Object.values(MODELS)) { const m = list.find((x) => x.value === id); if (m) return m.label; } return id; };
  // Every menu selects an existing native entry, by ID in Settings and by label on launch cards.
  QL.antigravityPicks = (options, value) => {
    const suffix = / \((Low|Medium|High|XHigh)\)$/;
    const base = item => item.label.replace(suffix, "");
    const level = item => item?.label.match(suffix)?.[1];
    const current = options.find(item => item.value === value);
    const groups = new Map();
    for (const item of options) {
      if (!groups.has(base(item))) groups.set(base(item), []);
      groups.get(base(item)).push(item);
    }
    const models = Array.from(groups, ([label, group]) => ({
      ...(group.find(item => level(item) === level(current)) || group.find(item => level(item) === "High") || group[0]), label,
    }));
    const group = current ? groups.get(base(current)) : [];
    const efforts = ["Low", "Medium", "High", "XHigh"].flatMap(name => {
      const match = group.find(item => level(item) === name);
      return match ? [{value:match.value, label:name === "XHigh" ? "Extra high" : name, icon:QL.ICON["effort." + name.toLowerCase()]}] : [];
    });
    return {models, efforts};
  };
  QL.AgentFacts = { AGENTS, agentKey, agentName, factsOf, LIMITS, tightest, LOW, onCredits, usedUp, creditsLine, NO_LIMITS, MODELS, REPORTED, STORE, TAKES, ADD_MODEL, modelsOf, modelName, defaultModel, takesAdded, addProblem, addedOf, addModel, removeModel, setDefault, kindOf };
  Object.assign(QL, { AgentMark, FileIcon, FileChip, CommitChip, TaskMeta, LimitBar, LimitsPanel, QuietLimits, GitCard });

  /* The task's three steps (Max, 11 November 2026): Plan, Implement, Verify. The model's moments keep finer stages
     (questions and research belong to Plan, the cards to Implement, the review to Verify); STEP3 folds each into its
     step, as the header's track does (shell.jsx OF_STEP). */
  const STEP3 = { discuss: "plan", research: "plan", plan: "plan", outline: "implement", implement: "implement", verify: "verify", review: "verify", shipped: "verify" };
  const STEP3_LABEL = { plan: "Plan", implement: "Implement", verify: "Verify" };
  const STEP3_ICON = { plan: "network", implement: "code-xml", verify: "shield-check" };
  // A row's tone to the mark's four states: done, yours, an agent at work (quiet is alive), stopped; waiting is plain.
  const WHO = { you: "you", work: "work", quiet: "work", stop: "stop", err: "stop", done: "done" };
  const STEP3_AT = { plan: 0, implement: 1, verify: 2 };
  /** A step's ring (StepMark.tsx StepRing; Max, 11 November 2026, D · Progress ring), as Linear draws an issue's status:
      dashed and empty before it is reached, a wedge of `fill` in the step's colour while it runs, a grey check once done. */
  function StepRing({ fill, size = 14 }) {
    const r = 3, round = 2 * Math.PI * r;
    return (
      <svg className="ring3" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false">
        {fill >= 1 ? <><circle className="ring3-done" cx="8" cy="8" r="7" /><path className="ring3-check" d="M5.1 8.3l2 2 3.8-4.1" /></> : <circle className="ring3-edge" cx="8" cy="8" r="6.2" />}
        {fill > 0 && fill < 1 ? <circle className="ring3-fill" cx="8" cy="8" r={r} strokeWidth={2 * r} strokeDasharray={fill * round + " " + round} transform="rotate(-90 8 8)" /> : null}
      </svg>
    );
  }
  /** A task's step on Home and in the sidebar (StepMark.tsx): one ring for the whole task, a quarter more per step, full
      and checked once Verify is done, in the colour of the step it is in. It turns while an agent works; who has the move
      is the row's dot and chip. `named` puts the step's name beside it (the sidebar row). */
  function StepMark({ step, tone, title, named }) {
    const id = STEP3[step] || step;
    const who = WHO[tone] || "open";
    const fill = who === "done" && id === "verify" ? 1 : (STEP3_AT[id] + 1) / 4;
    return <span className={"mk3 " + who} data-step={id} role={title ? "img" : undefined} aria-label={title} title={title} aria-hidden={title ? undefined : "true"}><StepRing fill={fill} />{named ? <span className="mk3-name" aria-hidden="true">{STEP3_LABEL[id]}</span> : null}</span>;
  }
  Object.assign(QL, { STEP3, STEP3_LABEL, STEP3_ICON, StepMark, StepRing });
})();
