// Machines: other computers reached over ssh. A switcher in the sidebar's head (absent while no machine is added),
// Settings › Machines, and the Add / Remove dialogs. Each page draws the switcher in its own sidebar: this computer's
// page from its list, a machine's page from the list this computer's page hands it. Names, hosts, versions and counts
// are illustrative; nothing connects.
//
// Native SSH destination preservation is specified in ssh-target-contract.md.
// Pairing (approved 11 November 2026): pair once, then it just works. Add takes plain user@host or a running dev
// container; QualityLayer makes and copies its own key (one password, in a small sheet), writes the ssh config entry,
// installs and connects in one progress view. The machine's Setup page installs and signs in its agents.
(function () {
  const QL = (window.QL = window.QL || {});
  const { useState } = React;
  const { Icon, Btn, IconBtn, Seg } = QL;
  Object.assign(QL.ICON, { "machine.this": "laptop", "machine.remote": "server", "machine.licence": "key-round", "machine.container": "container" });
  // Lucide icons the model's icon file lacks (ISC).
  Object.assign(QL.icons, {
    container: [["path", { d: "M22 7.7c0-.6-.4-1.2-.8-1.5l-6.3-3.9a1.72 1.72 0 0 0-1.7 0l-10.3 6c-.5.2-.9.8-.9 1.4v6.6c0 .5.4 1.2.8 1.5l6.3 3.9a1.72 1.72 0 0 0 1.7 0l10.3-6c.5-.3.9-1 .9-1.5Z" }], ["path", { d: "M10 21.9V14L2.1 9.1" }], ["path", { d: "m10 14 11.9-6.9" }], ["path", { d: "M14 19.8v-8.1" }], ["path", { d: "M18 17.5V9.4" }]],
    wifi: [["path", { d: "M12 20h.01" }], ["path", { d: "M2 8.82a15 15 0 0 1 20 0" }], ["path", { d: "M5 12.859a10 10 0 0 1 14 0" }], ["path", { d: "M8.5 16.429a5 5 0 0 1 7 0" }]],
    "wifi-off": [["path", { d: "M12 20h.01" }], ["path", { d: "M8.5 16.429a5 5 0 0 1 7 0" }], ["path", { d: "M5 12.859a10 10 0 0 1 5.17-2.69" }], ["path", { d: "M19 12.859a10 10 0 0 0-2.007-1.523" }], ["path", { d: "M2 8.82a15 15 0 0 1 4.177-2.643" }], ["path", { d: "M22 8.82a15 15 0 0 0-11.288-3.764" }], ["path", { d: "m2 2 20 20" }]],
    "log-in": [["path", { d: "m10 17 5-5-5-5" }], ["path", { d: "M15 12H3" }], ["path", { d: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" }]],
  });
  const VERSION = "14.2.0";
  const SEATS = 5;
  /** What waits on this computer, as Home's Needs you counts it in the sample data. */
  const LOCAL_WAITING = 3;
  /** The machines added on this computer. `state`: on (connected), off (no answer), closed (ssh port closed), need (key refused), unknown (host key changed). */
  const MACHINES = [
    { id: "gpu-box", name: "gpu-box", target: "max@gpu-box", os: "Linux", version: VERSION, state: "on", waiting: 2 },
    { id: "build-vm", name: "build-vm", target: "ci@10.0.0.7", os: "Linux", version: VERSION, state: "off", since: "10:02" },
    { id: "mac-mini", name: "mac-mini", target: "max@mac-mini.local", os: "macOS", version: "13.0.2", state: "need" },
  ];
  /** Two more states the App has, drawn with ?machines=more: a host key that changed, a machine still connecting, a dev container. */
  const MORE = [
    { id: "orb", name: "orb", target: "orb", os: "Linux", version: VERSION, state: "unknown" },
    { id: "staging", name: "staging", target: "deploy@staging.acme.test", os: "Linux", version: VERSION, state: "connecting" },
    { id: "api", name: "api", target: "vscode@127.0.0.1:2223", os: "Dev container", version: VERSION, state: "on", kind: "container" },
  ];
  /** After this draft's pairing: the Mac Mini is connected and the dev container is in the list. */
  const PAIRED = [
    MACHINES[0],
    { id: "mac-mini", name: "mac-mini", target: "max@mac-mini.local", os: "macOS", version: VERSION, state: "on", waiting: 0 },
    MACHINES[1],
  ];
  const ALL = [...MACHINES, ...MORE];
  /** Hosts of the ssh config that are not added yet: the names alone, as the server reads them. */
  const HOSTS = ["staging", "orb"];
  /** Computers on this network that offer ssh (Bonjour `_ssh._tcp`; a Mac with Remote Login on announces itself). */
  const NEARBY = [["mac-mini.local", "max"], ["studio.local", "max"]];
  /** Running dev containers, read with `docker ps` (Docker Desktop, OrbStack, Colima and Podman answer it alike). */
  const CONTAINERS = [
    { id: "api", folder: "~/code/api", ssh: true },
    { id: "web", folder: "~/code/web", ssh: false },
  ];
  const ENGINE = "OrbStack";
  /** Computers on the licence once the new machine is paired: this computer, gpu-box, build-vm and the new one. */
  const IN_USE = 4;
  const NEW_KEY = "~/.ssh/qualitylayer_ed25519";
  const query = () => new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
  const listOf = (s) => (s.machines === "none" || !s.machines ? [] : s.machines === "more" ? ALL : s.machines === "paired" ? PAIRED : MACHINES);
  /** A machine that waits for the person: its key was refused, or its host key changed. */
  const waits = (m) => m.state === "need" || m.state === "unknown";
  const stateWords = (m) => m.state === "on" ? "Connected" + (m.waiting ? " · " + m.waiting + " waiting" : "") : m.state === "need" ? "Key refused" : m.state === "unknown" ? "Host key changed" : m.state === "connecting" ? "Connecting…" : "No answer since " + m.since;
  const StateIcon = ({ m, size = 13 }) => waits(m) ? <Icon name={QL.ICON["status.warn"]} size={size} /> : m.state === "connecting" ? <Icon name="loader-circle" size={size} className="mt-spin" /> : m.state === "off" ? <Icon name="wifi-off" size={size} /> : null;
  const kindIcon = (m) => QL.ICON[m.kind === "container" ? "machine.container" : "machine.remote"];

  /* ── The switcher: in the sidebar's head, where the product name stands while no machine is added. ── */
  const nameOf = (s) => (ALL.find((m) => m.id === s.machine) || { name: "This computer" }).name;
  const elsewhere = (s) => listOf(s).filter((m) => m.id !== s.machine).reduce((n, m) => n + (m.state === "on" ? m.waiting || 0 : 0), 0) + ((s.machine || "this") === "this" ? 0 : LOCAL_WAITING);
  const needsPerson = (s) => listOf(s).some((m) => waits(m) && m.id !== s.machine);

  function MachineSwitch({ app }) {
    const { s } = app;
    const now = s.machine || "this";
    const open = !!s.machineMenu;
    const pick = (id) => app.set({ machine: id, machineMenu: false });
    const others = elsewhere(s);
    return (
      <div className="ms" id="machine-switch" data-screen-label="Machine switcher">
        <button type="button" className="ms-btn" aria-haspopup="menu" aria-expanded={open} title={nameOf(s)} onClick={() => app.set({ machineMenu: !open })}>
          <span className="ms-name">{nameOf(s)}</span><Icon name="chevrons-up-down" size={13} className="ms-chev" />
          {others || needsPerson(s) ? <span className="ms-end">
            {others ? <span className="mt-n" aria-label={others + " waiting on other machines"}>{others}</span> : <span className="ms-warn" aria-label="A machine needs you"><Icon name={QL.ICON["status.warn"]} size={13} /></span>}
          </span> : null}
        </button>
        {open ? <div className="ms-menu" role="menu" aria-label="Machines">
          <button type="button" role="menuitemradio" aria-checked={now === "this"} onClick={() => pick("this")}><Icon name={QL.ICON["machine.this"]} size={14} /><span className="ms-what"><b>This computer</b></span><span className="mt-n" aria-label={LOCAL_WAITING + " waiting"}>{LOCAL_WAITING}</span>{now === "this" ? <Icon name="check" size={14} /> : <span className="ms-sp" />}</button>
          {listOf(s).map((m) => <button type="button" role="menuitemradio" key={m.id} aria-checked={now === m.id} className={m.state === "off" || m.state === "connecting" ? "off" : ""} onClick={() => pick(m.id)}>
            <Icon name={kindIcon(m)} size={14} /><span className="ms-what"><b title={m.name}>{m.name}</b>{m.state !== "on" ? <small className={waits(m) ? "warn" : ""}>{m.state === "need" ? "Key refused" : m.state === "unknown" ? "Host key changed" : m.state === "connecting" ? "Connecting…" : "Offline"}</small> : null}</span>
            {m.state === "on" && m.waiting ? <span className="mt-n" aria-label={m.waiting + " waiting"}>{m.waiting}</span> : m.state !== "on" ? <span className={"ms-state" + (waits(m) ? " warn" : "")}><StateIcon m={m} /></span> : null}
            {now === m.id ? <Icon name="check" size={14} /> : <span className="ms-sp" />}
          </button>)}
          <hr />
          <button type="button" role="menuitem" onClick={() => app.set({ machineMenu: false, machineSheet: "add", machineStep: "pick", machineStepTouched: true })}><Icon name="plus" size={14} /><span className="ms-what"><b>Add machine</b></span></button>
          <button type="button" role="menuitem" onClick={() => { app.set({ machineMenu: false }); app.go({ view: "settings", tab: "machines" }); }}><Icon name="settings" size={14} /><span className="ms-what"><b>Machines</b></span></button>
        </div> : null}
      </div>
    );
  }

  /* ── The place of a machine that cannot be shown: why, in one line, and the one move that fixes it. ── */
  const DOWN = {
    off: { icon: "wifi-off", title: (m) => m.name + " is offline", why: "No answer since 10:02 · asleep or off the network", act: "retry" },
    closed: { icon: "wifi-off", title: (m) => m.name + " refuses ssh", why: "Remote Login is off there", act: "retry" },
    need: { icon: "key-round", title: (m) => m.name + " refused its key", why: "Its authorized_keys lost QualityLayer's key", act: "pair" },
    unknown: { icon: "shield-check", title: (m) => m.name + "’s host key changed", why: "Reinstalled? Trust the new key. Otherwise, stop here.", act: "trust" },
    connecting: { icon: "loader-circle", title: (m) => "Connecting to " + m.name + "…", why: null, act: null },
  };
  function MachineDown({ app, m }) {
    const [trying, setTrying] = useState(false);
    const again = () => { setTrying(true); setTimeout(() => setTrying(false), 1400); };
    const d = DOWN[m.state] || DOWN.off;
    const spin = trying || m.state === "connecting";
    return (
      <section className="md" id="machine-down" data-screen-label={waits(m) ? "Machine needs you" : m.state === "connecting" ? "Machine connecting" : "Machine offline"} style={{ position: "absolute", inset: 0, zIndex: 30 }} aria-live="polite">
        <div className="md-head"><MachineSwitch app={app} /></div>
        <div className="md-in">
          <span className="md-ic"><Icon name={spin ? "loader-circle" : d.icon} size={20} className={spin ? "mt-spin" : undefined} /></span>
          <h2>{d.title(m)}</h2>
          {d.why ? <p>{d.why}</p> : null}
          {m.state === "off" || m.state === "closed" ? <p className="md-next"><Icon name="rotate-cw" size={12} />Next try in 0:24 · agents there keep working</p> : null}
          {m.state === "unknown" ? <code className="mc-code md-fp">ED25519 SHA256:Zt9w…k2Qe</code> : null}
          {d.act ? <div className="md-acts">
            {d.act === "retry" ? <Btn pri icon="rotate-cw" disabled={trying} onClick={again}>{trying ? "Trying…" : "Try now"}</Btn> : null}
            {d.act === "pair" ? <Btn pri icon="key-round" onClick={() => app.set({ machineSheet: "add", machineStep: "password", machineStepTouched: true, machineFail: null })}>Pair again</Btn> : null}
            {d.act === "trust" ? <Btn pri icon="shield-check" onClick={() => app.toast("Trusted the new host key of " + m.name)}>Trust new key</Btn> : null}
            <Btn onClick={() => app.go({ view: "settings", tab: "machines" })}>Machines</Btn>
          </div> : null}
        </div>
      </section>
    );
  }

  /* ── Settings › Machines ── */
  function MachinesPage({ app }) {
    const { s } = app;
    const machines = listOf(s);
    const [menu, setMenu] = useState(null);
    const used = 1 + machines.length;
    const act = (text) => { setMenu(null); app.toast(text); };
    const add = () => app.set({ machineSheet: "add", machineStep: "pick", machineStepTouched: true });
    return (
      <div className="st">
        <section className="st-g" id="machines-list" data-screen-label="Machines" style={{ overflow: "visible" }}>
          <h2>Machines<span className="st-rec">{query().get("ssh") === "missing"
            ? <span className="mc-state mc-warn"><Icon name={QL.ICON["status.warn"]} size={14} />ssh was not found on this computer</span>
            : <Btn sm icon="plus" onClick={add}>Add machine</Btn>}</span></h2>
          <div className="mc-row" style={{ borderTop: 0 }}>
            <Icon name={QL.ICON["machine.this"]} size={16} />
            <span className="mc-what"><b>This computer</b><span>QualityLayer {VERSION}</span></span>
            <span className="mc-state"><Icon name={QL.ICON["status.ok"]} size={14} />Connected</span><span />
          </div>
          {machines.map((m) => (
            <div className="mc-row" key={m.id} data-machine={m.id}>
              <Icon name={kindIcon(m)} size={16} />
              <span className="mc-what"><b>{m.name}</b><span title={m.target + " · " + m.os + " · QualityLayer " + m.version}>{m.target} · {m.os} · {m.version}</span></span>
              <span className={"mc-state" + (waits(m) ? " mc-warn" : "")}>{m.state === "on" ? <Icon name={QL.ICON["status.ok"]} size={14} /> : <StateIcon m={m} size={14} />}{stateWords(m)}</span>
              <span className="mc-acts">
                {m.state === "off" ? <Btn sm icon="rotate-cw" onClick={() => app.toast("Trying " + m.name + " now")}>Try now</Btn> : null}
                {m.state === "need" ? <Btn sm icon="key-round" onClick={() => app.set({ machineSheet: "add", machineStep: "password", machineStepTouched: true, machineFail: null })}>Pair again</Btn> : null}
                {m.state === "unknown" ? <Btn sm icon="shield-check" onClick={() => app.set({ machine: m.id })}>Check key</Btn> : null}
                <IconBtn icon="ellipsis" label={"More for " + m.name} sm aria-haspopup="menu" aria-expanded={menu === m.id} onClick={() => setMenu(menu === m.id ? null : m.id)} />
                {menu === m.id ? <div className="mc-menu" role="menu" aria-label={"More for " + m.name}>
                  {m.state === "on" ? <button type="button" role="menuitem" onClick={() => { setMenu(null); app.set({ machine: m.id }); app.go({ view: "home" }); }}><Icon name="monitor" size={14} />Open</button> : null}
                  <button type="button" role="menuitem" onClick={() => act("Rename " + m.name + " in place")}><Icon name="pencil" size={14} />Rename</button>
                  <button type="button" role="menuitem" onClick={() => { setMenu(null); app.set({ machineSheet: "add", machineStep: "progress", machineStepTouched: true, machineFail: null }); }}><Icon name="refresh-cw" size={14} />Pair again</button>
                  <hr />
                  <button type="button" role="menuitem" className="danger" onClick={() => { setMenu(null); app.set({ machineSheet: "remove", machineTarget: m.id }); }}><Icon name="trash-2" size={14} />Remove…</button>
                </div> : null}
              </span>
            </div>
          ))}
          {/* ?pairing=on: a pairing hidden from its dialog stays here, at the step it is at, until it is done. */}
          {query().get("pairing") === "on" ? <div className="mc-row" data-pairing="studio">
            <Icon name={QL.ICON["machine.remote"]} size={16} />
            <span className="mc-what"><b>studio</b><span>max@studio.local</span></span>
            <span className="mc-state mc-warn"><Icon name={QL.ICON["status.warn"]} size={14} />Waits for the password</span>
            <span className="mc-acts"><Btn sm onClick={() => app.set({ machineSheet: "add", machineStep: "password", machineStepTouched: true })}>Show</Btn></span>
          </div> : null}
          {machines.length === 0 ? <p className="mc-empty">No other machines yet.</p> : null}
        </section>
        <section className="st-g">
          <h2>Licence</h2>
          <div className="st-r"><div className="st-l"><b><Icon name={QL.ICON["machine.licence"]} size={15} className="st-ic" />Computers on your licence</b><span>Each machine uses one of {SEATS}.</span></div><span className="mc-acts"><span className="st-v">{Math.min(used, SEATS)} of {SEATS} in use</span><Btn onClick={() => app.go({ view: "settings", tab: "licence" })}>Open Licence</Btn></span></div>
        </section>
      </div>
    );
  }

  /* ── Add a machine: one field or one container, then one progress view ── */
  const STEPS = [
    ["pick", "Add"], ["container", "Add · dev container"], ["container-snippet", "Dev container · no ssh"], ["container-none", "Dev container · no Docker"], ["container-empty", "Dev container · none running"],
    ["key", "Missing key"], ["password", "Password sheet"], ["password-wrong", "Password · not accepted"], ["password-off", "Password · keys only"],
    ["progress", "Progress"], ["progress-container", "Progress · container"], ["done", "Paired"],
    ["fail-closed", "Fail · Remote Login off"], ["fail-asleep", "Fail · no answer"], ["fail-disk", "Fail · disk full"], ["fail-windows", "Fail · Windows"], ["full", "Licence full · trial"],
  ];
  function StepSwitch({ value, onChange }) {
    const [target, setTarget] = useState(null);
    React.useEffect(() => { setTarget(document.querySelector(".pstrip-bar")); }, []);
    return target ? ReactDOM.createPortal(<label className="pstrip-k">Dialog state <select aria-label="Dialog state" value={value} onChange={(e) => onChange(e.target.value)}>{STEPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>, target) : null;
  }

  const SNIPPET = `"features": {
  "ghcr.io/devcontainers/features/sshd:1": {}
},
"appPort": ["127.0.0.1:2224:2222"],
"mounts": [
  "source=web-home,target=/home/vscode,type=volume"
]`;

  /** One row of the progress view. `fail`: { cause, fix, act } shown under it. */
  function ProgRow({ icon, label, detail, state, fail, warn, children }) {
    const shown = state === "now" ? "loader-circle" : state === "fail" || warn ? QL.ICON["status.warn"] : state === "done" ? "check" : icon;
    return (
      <li className={"mp-row " + (state || "") + (warn ? " warn" : "")} aria-current={state === "now" ? "step" : undefined}>
        <Icon name={shown} size={14} className={state === "now" ? "mt-spin" : undefined} />
        <b>{label}</b>
        <span className="mp-d" title={typeof detail === "string" ? detail : undefined}>{detail}</span>
        {fail ? <div className="mp-fix" role="alert"><span className="mp-cause">{fail.cause}</span><span className="mp-how">{fail.fix}</span>{children}</div> : null}
      </li>
    );
  }

  function AddMachine({ app }) {
    const { s } = app;
    const asked = query().get("state");
    const step = STEPS.some(([v]) => v === asked) && !s.machineStepTouched ? asked : s.machineStep || "pick";
    const [typed, setTyped] = useState(query().get("typed") === "empty" ? "" : "max@mac-mini.local");
    const [pw, setPw] = useState(step.startsWith("password") ? "••••••••••" : "");
    const [seePw, setSeePw] = useState(false);
    const [snip, setSnip] = useState(step === "container-snippet");
    const go = (next) => app.set({ machineStep: next, machineStepTouched: true });
    const close = () => app.set({ machineSheet: null, machineStep: null, machineStepTouched: false });
    const container = step.startsWith("container") || step === "progress-container";
    const windows = step === "fail-windows";
    const tab = container ? "container" : "computer";
    const name = container ? "api" : windows ? "win-pc" : "mac-mini";
    const target = container ? "vscode@127.0.0.1:2223" : windows ? "max@win-pc.local" : "max@mac-mini.local";
    // Add checks the machine; with no key that works there, QualityLayer makes its own and the password sheet opens by itself.
    const check = () => { go("key"); setTimeout(() => { if (window.__qlApp?.s?.machineStep === "key") app.set({ machineStep: "password", machineStepTouched: true }); }, 1100); };
    const pair = () => { go("progress"); setTimeout(() => app.set({ machineStep: "done", machineStepTouched: true }), 2600); };
    const openMachine = () => { app.set({ machineSheet: null, machineStep: null, machineStepTouched: false, machines: "paired", machine: "mac-mini", machineSetup: "agents", agentClaude: "missing", agentCodex: "signedout", machineTerm: null, machineProject: "" }); };
    const header = (title, icon) => <header className="ma-h"><Icon name={icon || QL.ICON["machine.remote"]} size={16} /><h3>{title}</h3><span className="sp" /><IconBtn icon="x" label="Close" sm onClick={close} /></header>;
    let body, acts, title = "Add machine", titleIcon;

    if (step === "pick" || container && !step.startsWith("progress")) {
      const tabs = <Seg label="What to add" value={tab} onChange={(v) => go(v === "container" ? "container" : "pick")} options={[{ value: "computer", label: "Computer", icon: "laptop" }, { value: "container", label: "Dev container", icon: "container" }]} />;
      if (tab === "computer") {
        body = <>
          {tabs}
          <div className="ma-type"><input id="ma-target" className="field mono" aria-label="user@host" placeholder="user@host" value={typed} spellCheck={false} autoComplete="off" onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && typed.trim()) check(); }} /><Btn pri disabled={!typed.trim()} onClick={check}>Add</Btn></div>
          <span className="ma-k"><Icon name="wifi" size={12} />Nearby</span>
          <div className="ma-list">{NEARBY.map(([n, u]) => <div className="ma-host" key={n}><Icon name={QL.ICON["machine.remote"]} size={15} /><span className="ma-who" title={u + "@" + n}>{n}</span><Btn sm aria-label={"Add " + n} onClick={() => { setTyped(u + "@" + n); check(); }}>Add</Btn></div>)}</div>
          <span className="ma-k"><Icon name="file-text" size={12} />ssh config</span>
          <div className="ma-list">{HOSTS.map((n) => <div className="ma-host" key={n}><Icon name={QL.ICON["machine.remote"]} size={15} /><span className="ma-who" title={n}>{n}</span><Btn sm aria-label={"Add " + n} onClick={() => { app.set({ machineOwnKey: true }); go("progress"); }}>Add</Btn></div>)}</div>
        </>;
      } else if (step === "container-none") {
        body = <>{tabs}<div className="ma-empty"><Icon name="container" size={18} /><b>No Docker found</b><span>Start Docker or OrbStack</span><Btn sm icon="rotate-cw" onClick={() => go("container")}>Look again</Btn></div></>;
      } else if (step === "container-empty") {
        body = <>{tabs}<div className="ma-empty"><Icon name="container" size={18} /><b>No dev container is running</b><span>Open one in VS Code · {ENGINE}</span><Btn sm icon="rotate-cw" onClick={() => go("container")}>Look again</Btn></div></>;
      } else {
        body = <>
          {tabs}
          <span className="ma-k"><Icon name="container" size={12} />Running · {ENGINE}</span>
          <div className="ma-list">{CONTAINERS.map((c) => <React.Fragment key={c.id}>
            <div className="ma-host ma-ctr">
              <Icon name="container" size={15} />
              <span className="ma-who"><span>{c.id}</span><small className="mono">{c.folder}</small></span>
              {c.ssh ? <Btn sm aria-label={"Add " + c.id} onClick={() => go("progress-container")}>Add</Btn>
                : <Btn sm icon={snip ? "chevron-down" : "chevron-right"} aria-expanded={snip} onClick={() => setSnip(!snip)}>Needs ssh</Btn>}
            </div>
            {!c.ssh && snip ? <div className="ma-snip">
              <div className="ma-snip-h"><Icon name="file-text" size={12} /><span className="mono">.devcontainer/devcontainer.json</span><span className="sp" /><Btn sm icon="copy" onClick={() => app.toast("Copied · rebuild web, it shows up here")}>Copy</Btn></div>
              <pre className="mc-code mc-lines">{SNIPPET}</pre>
              <span className="ma-k"><Icon name="rotate-cw" size={12} />Rebuild · then Add</span>
            </div> : null}
          </React.Fragment>)}</div>
        </>;
      }
      acts = null;
    } else if (step === "key" || step.startsWith("password") || step.startsWith("progress") || step === "done" || step.startsWith("fail") || step === "full") {
      const done = step === "done" || step === "full";
      const fail = step.startsWith("fail") ? step.slice(5) : null;
      const keying = step === "key" || step.startsWith("password");
      // The order work happens in. A failed step stops the rest; Try again resumes at that step (each step can be repeated).
      // Windows shows in ssh's own greeting (OpenSSH_for_Windows), so it stops at Reachable, before any key or config is written.
      const keyDetail = keying ? (step === "key" ? "Making qualitylayer_ed25519" : "Waiting for the password") : s.machineOwnKey ? "your key works" : "qualitylayer_ed25519 copied";
      const order = container
        ? [["find", "container", "Container", "api · " + ENGINE], ["key", "key-round", "Key", "put in with docker exec"], ["config", "file-text", "ssh config", "Host api · port 2223"], ["system", "cpu", "System", "Ubuntu 24.04 · arm64"], ["install", "download", "QualityLayer", VERSION], ["licence", QL.ICON["machine.licence"], "Licence", IN_USE + " of " + SEATS], ["connect", "link", "Connect", ""]]
        : [["reach", "wifi", "Reachable", windows ? "OpenSSH for Windows" : "OpenSSH 9.8 · port 22"], ["key", "key-round", "Key", keyDetail], ["config", "file-text", "ssh config", "Host " + name], ["system", "cpu", "System", "macOS 15.6 · arm64"], ["install", "download", "QualityLayer", VERSION], ["licence", QL.ICON["machine.licence"], "Licence", step === "full" ? SEATS + " of " + SEATS + " in use · own 7-day trial" : IN_USE + " of " + SEATS], ["connect", "link", "Connect", ""]];
      const failAt = { closed: "reach", asleep: "reach", disk: "install", windows: "reach" }[fail];
      const FAILS = {
        closed: { cause: "Port 22 is closed", fix: "On the Mac: System Settings › Sharing › Remote Login" },
        asleep: { cause: "No answer from mac-mini.local", fix: "Wake it, or join the same network" },
        disk: { cause: "No space left on mac-mini", fix: "Free 400 MB there" },
        windows: { cause: "Windows isn’t supported yet", fix: "Add a Mac or Linux machine, or WSL on it" },
      };
      const nowAt = done ? order.length : failAt ? order.findIndex((r) => r[0] === failAt) : keying ? 1 : 4;
      title = done ? name + " is paired" : name;
      titleIcon = done ? QL.ICON["status.ok"] : container ? QL.ICON["machine.container"] : undefined;
      body = <>
        <p className="ma-target mono">{target}</p>
        <ul className="mp" aria-label={"Pairing " + name}>
          {order.map(([k, icon, label, detail], at) => {
            const state = at < nowAt ? "done" : at === nowAt ? (failAt ? "fail" : "now") : "wait";
            return <ProgRow key={k} icon={icon} label={label} detail={state === "now" ? (k === "install" ? "Installing " + VERSION + "…" : detail) : state === "wait" ? "" : detail} state={state} warn={k === "licence" && step === "full"} fail={state === "fail" ? FAILS[fail] : null}>
              {state === "fail" && fail !== "windows" ? <Btn sm icon="rotate-cw" onClick={() => go("progress")}>Try again</Btn> : null}
              {state === "fail" && fail === "disk" ? <details className="st-more mp-said"><summary><Icon name="chevron-right" size={14} />What the machine said</summary><code className="mc-code mc-lines">{"Downloading QualityLayer " + VERSION + "\ntar: Error is not recoverable: exiting now\nNo space left on device"}</code></details> : null}
            </ProgRow>;
          })}
        </ul>
      </>;
      acts = keying ? (step === "key" ? <Btn onClick={() => go("pick")}>Cancel</Btn> : null)
        : done ? <><Btn onClick={close}>Close</Btn><Btn pri icon="arrow-right" onClick={openMachine}>Open {name}</Btn></>
        : fail ? <><Btn onClick={() => go("pick")}>Back</Btn></>
        : <><Btn onClick={() => { close(); app.toast("Pairing " + name + " goes on · Settings › Machines shows it"); }}>Hide</Btn></>;
    }

    // The password sheet sits on the dialog: the password goes to ssh once, as its answer, and is never written anywhere.
    const sheet = step.startsWith("password") ? (
      <div className="ma-sheet-scrim">
        <section className="dialog ma-sheet" id="pair-password" data-screen-label="Password sheet" role="dialog" aria-modal="true" aria-label={"Password for " + target} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); go("pick"); } }}>
          <header className="ma-h"><Icon name="lock" size={15} /><h3 className="mono">{target}</h3></header>
          {step === "password-off" ? <>
            <p className="ma-bad" role="alert"><Icon name={QL.ICON["status.warn"]} size={14} /><span><b>mac-mini takes keys only</b><br />Copy the key in a terminal once:</span></p>
            <div className="ma-cmd"><code className="mc-code">ssh-copy-id -i ~/.ssh/qualitylayer_ed25519 {target}</code><IconBtn icon="copy" sm label="Copy the command" onClick={() => app.toast("Copied")} /></div>
            <div className="acts"><Btn onClick={() => go("pick")}>Cancel</Btn><Btn pri icon="rotate-cw" onClick={pair}>Done · try again</Btn></div>
          </> : <>
            <label className="ma-pw"><span>Password</span>
              <span className="ma-pw-f"><input className="field" type={seePw ? "text" : "password"} autoFocus autoComplete="off" aria-invalid={step === "password-wrong" || undefined} value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && pw) pair(); }} /><IconBtn icon={seePw ? "eye-off" : "eye"} sm label={seePw ? "Hide password" : "Show password"} onClick={() => setSeePw(!seePw)} /></span>
            </label>
            {step === "password-wrong" ? <p className="ma-bad" role="alert"><Icon name={QL.ICON["status.warn"]} size={14} /><span>Not accepted · try again</span></p> : null}
            <p className="ma-fact"><Icon name="shield-check" size={13} /><span className="mono" title="The host key this machine showed; pairing trusts it">ED25519 SHA256:q3Lk…9fA2</span></p>
            <p className="ma-fact"><Icon name="key-round" size={13} /><span className="mono" title="QualityLayer's own key for this machine, made here; the password copies it once">{NEW_KEY}</span></p>
            <p className="ma-fact"><Icon name="lock" size={13} /><span>Once, straight to ssh · never stored</span></p>
            <div className="acts"><Btn onClick={() => go("pick")}>Cancel</Btn><Btn pri icon="key-round" disabled={!pw} onClick={pair}>Pair</Btn></div>
          </>}
        </section>
      </div>
    ) : null;
    return (
      <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget && !sheet) close(); }}>
        <StepSwitch value={step} onChange={go} />
        <section className={"dialog ma" + (sheet ? " under" : "")} id="add-machine" data-screen-label="Add machine" role="dialog" aria-modal={!sheet} aria-label="Add machine" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
          {header(title, titleIcon)}
          {body}
          {acts ? <div className="acts">{acts}</div> : null}
        </section>
        {sheet}
      </div>
    );
  }

  /* ── The machine's Setup page: agents installed and signed in there, and the first project ── */
  const AGENT_ROWS = [
    { id: "claude", name: "Claude Code", key: "agentClaude", plan: "Claude Max", login: "claude" },
    { id: "codex", name: "Codex", key: "agentCodex", plan: "ChatGPT Pro", login: "codex login --device-auth" },
  ];
  const REPOS = ["~/code/api", "~/code/web", "~/code/infra"];
  function Terminal({ app, which }) {
    const row = AGENT_ROWS.find((r) => r.id === which) || AGENT_ROWS[1];
    const terminal = React.useRef(null);
    React.useEffect(() => {
      if (!window.matchMedia("(max-width:1100px)").matches) return;
      const frame = requestAnimationFrame(() => { terminal.current?.scrollIntoView({ block: "nearest", behavior: "instant" }); terminal.current?.focus({ preventScroll: true }); });
      return () => cancelAnimationFrame(frame);
    }, [which]);
    return (
      <aside ref={terminal} tabIndex={-1} className="msu-term" id="machine-terminal" data-screen-label="Machine terminal" aria-label={"Terminal on mac-mini: " + row.login}>
        <header><Icon name="square-terminal" size={14} /><b>mac-mini</b><span className="mono">{app.s[row.key] === "installing" ? "Official installer" : row.login}</span><span className="sp" /><IconBtn icon="x" sm label="Close the terminal" onClick={() => app.set({ machineTerm: null })} /></header>
        <div className="claude-example msu-xt" tabIndex={0} aria-label="Terminal output">
          {app.s[row.key] === "installing" ? <>
            <p>Official {row.name} installer on mac-mini</p>
            <p>Downloading the macOS installer…</p>
            <p>Installing {row.name} for this user…</p>
          </> : which === "claude" ? <>
            <p><span className="cc-green">max@mac-mini</span> ~ % claude</p>
            <p><b>Welcome to Claude Code</b></p>
            <p> Select login method:</p>
            <p><span className="cc-blue">❯ 1. Claude account with subscription</span> <span className="cc-muted">· Pro, Max, Team, or Enterprise</span><br />  2. Anthropic Console account <span className="cc-muted">· API usage billing</span></p>
            <p className="cc-muted"> Browser didn't open? Use the url below to sign in:</p>
            <p className="cc-blue">The agent's sign-in link appears here.</p>
            <p> Paste code here if prompted &gt; <span className="msu-caret" /></p>
          </> : <>
            <p><span className="cc-green">max@mac-mini</span> ~ % codex login --device-auth</p>
            <p>Follow these steps to sign in with ChatGPT:</p>
            <p>1. Open this link on any device<br />   <span className="cc-blue msu-url">https://auth.openai.com/codex/device</span></p>
            <p>2. Enter the code shown by the agent<br />   <b className="msu-code">DEMO-ONLY</b></p>
            <p className="cc-muted">⠋ Waiting for sign-in…</p>
          </>}
        </div>
        {app.s[row.key] === "installing" ? null : <footer><Btn sm onClick={() => app.set({ [row.key]: "signedout", machineTerm: null })}>Cancel sign-in</Btn></footer>}
        <div className="msu-demo-controls">
          {app.s[row.key] === "installing" ? <><Btn sm onClick={() => app.set({ [row.key]: "signedout", machineTerm: null })}>Show installed example</Btn><Btn sm onClick={() => app.set({ [row.key]: "failed", machineTerm: null })}>Show failed example</Btn></> : <><Btn sm onClick={() => app.set({ [row.key]: "ready", machineTerm: null })}>Show signed-in example</Btn><Btn sm onClick={() => app.set({ [row.key]: "signedout", machineTerm: null })}>Cancel sign-in example</Btn></>}
        </div>
      </aside>
    );
  }
  function MachineSetup({ app }) {
    const { s } = app;
    const m = (listOf(s).find((x) => x.id === s.machine) || PAIRED[1]);
    const state = (r) => s[r.key] || "ready";
    // One signed-in agent is enough: the step shows its check as soon as one is ready.
    const ready = AGENT_ROWS.some((r) => state(r) === "ready");
    const project = s.machineProject || "";
    // Illustrative check: the repositories found on the machine exist; any other typed path does not.
    const badPath = project.trim() !== "" && !REPOS.includes(project.trim().replace(/\/$/, ""));
    const projectOk = project.trim() !== "" && !badPath;
    // Example controls advance the prototype; no timer invents an installed or signed-in state.
    const install = (r) => app.set({ [r.key]: "installing", machineTerm: r.id });
    const signIn = (r) => app.set({ [r.key]: "signing", machineTerm: r.id });
    // The first task opens on this machine with the project just chosen; the machine's Home is new and empty.
    const start = () => {
      const agent = AGENT_ROWS.find((r) => state(r) === "ready").id;
      const folder = project.split(/[\\/]/).filter(Boolean).at(-1) || "project";
      app.set({ machineSetup: null, machineTerm: null, previewNoProjects: true, added: [{ id: "machine-project", folder, path: project, tasks: 0 }], newProject: "machine-project", newTaskDraft: { agent, project: "machine-project", checkout: project, text: "" }, remoteFolders: true, pop: "new" });
    };
    return (
      <section className={"onb msu" + (s.machineTerm ? " with-term" : "")} id="machine-setup" data-screen-label={s.machineSetup === "done" ? "Machine setup done" : "Machine setup"} aria-labelledby="msu-h">
        <div className="md-head"><MachineSwitch app={app} /></div>
        <div className="msu-grid">
          <div className="onb-card msu-card">
            <h2 id="msu-h"><Icon name={kindIcon(m)} size={20} />{m.name}</h2>
            <div className="onb-steps">
              <div className="onb-done"><span><Icon name="check" size={13} /><b>Licence</b> Solo · you@example.test</span></div>
              {/* Each row leads with a mark, as on Setup: a check when done, an amber ring when it needs the person. */}
              <div className="onb-st">
                <span className={"n " + (ready ? "ok" : "you")}>{ready ? <Icon name="check" size={13} /> : null}<span className="sr">{ready ? "Done" : "Needs you"}</span></span>
                <span className="t">Agents</span><span className="r"><button type="button" className="lnk" onClick={() => app.toast("Agents checked")}>Check again</button></span>
                <div className="d msu-agents">
                  {AGENT_ROWS.map((r) => {
                    const st = state(r);
                    return <div className="msu-ag" key={r.id} data-agent={r.id}>
                      <QL.AgentMark agent={r.id} size={16} /><b>{r.name}</b>
                      <span className={"msu-st" + (st === "missing" || st === "signedout" ? " you" : "")}>
                        {st === "failed" ? "Install failed" : st === "missing" ? "Not installed" : st === "installing" ? <><Icon name="loader-circle" size={12} className="mt-spin" />Installing…</> : st === "signedout" ? "Not signed in" : st === "signing" ? <><Icon name="square-terminal" size={12} />In the terminal</> : <>{r.plan}</>}
                      </span>
                      <span className="msu-act">
                        {st === "missing" || st === "failed" ? <Btn sm icon="download" onClick={() => install(r)}>{st === "failed" ? "Retry install" : "Install"}</Btn> : st === "signedout" ? <Btn sm icon="log-in" onClick={() => signIn(r)}>Sign in</Btn> : st === "installing" || st === "signing" ? <Btn sm icon="square-terminal" onClick={() => app.set({ machineTerm: r.id })}>Terminal</Btn> : null}
                      </span>
                    </div>;
                  })}
                  <details className="msu-more"><summary><Icon name="chevron-right" size={12} />6 more agents</summary><p>Pi · OpenCode · Cursor · Grok · Antigravity · GitHub Copilot</p></details>
                </div>
              </div>
              <div className="onb-st">
                <span className={"n " + (projectOk ? "ok" : "you")}>{projectOk ? <Icon name="check" size={13} /> : null}<span className="sr">{projectOk ? "Done" : "Needs you"}</span></span>
                <span className="t">Project</span><span className="r" />
                <div className="d">
                  {/* The path is checked on the machine as it is typed; found repositories sit under it. A framed remote page offers no host folder picker. */}
                  <div className="onb-path"><Icon name="folder-git-2" size={14} /><input aria-label={"Project folder on " + m.name} aria-invalid={badPath || undefined} aria-describedby={badPath ? "msu-path-err" : undefined} placeholder="~/code/your-repository" value={project} spellCheck={false} onChange={(e) => app.set({ machineProject: e.target.value })} /></div>
                  {badPath ? <p className="onb-err" id="msu-path-err" role="alert"><Icon name="circle-alert" size={13} />No folder at this path on {m.name}.</p> : null}
                  <div className="msu-repos">{REPOS.map((p) => <button type="button" key={p} className={"msu-repo" + (project === p ? " on" : "")} aria-pressed={project === p} onClick={() => app.set({ machineProject: p })}><Icon name="folder-git-2" size={12} /><span className="mono">{p}</span></button>)}</div>
                </div>
              </div>
            </div>
            {/* The footer always offers a move: Open the machine's App at once; Start a task once an agent is ready and a project chosen, with one line saying what it waits for. */}
            <div className="onb-ft">
              {!ready ? <span className="onb-ft-note">{AGENT_ROWS.every((r) => state(r) === "missing" || state(r) === "failed") ? "Install an agent to start a task." : "Sign in to an agent to start a task."}</span> : !projectOk ? <span className="onb-ft-note">Choose a project to start a task.</span> : null}
              <span className="sp" />
              <Btn onClick={() => app.set({ machineSetup: null, machineTerm: null })}>Open QualityLayer</Btn>
              <Btn pri disabled={!ready || !projectOk} onClick={start}>Start a task</Btn>
            </div>
          </div>
          {s.machineTerm ? <Terminal app={app} which={s.machineTerm} /> : null}
        </div>
      </section>
    );
  }

  function RemoveMachine({ app }) {
    const { s } = app;
    const m = ALL.find((x) => x.id === (s.machineTarget || query().get("machine"))) || MACHINES[0];
    const reachable = m.state === "on";
    const [release, setRelease] = useState(query().get("release") === "on");
    const running = m.waiting ? 2 : 0;
    const close = () => app.set({ machineSheet: null });
    return (
      <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <section className="dialog ma" id="remove-machine" data-screen-label="Remove a machine" role="alertdialog" aria-modal="true" aria-label={"Remove " + m.name + "?"} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
          <header className="ma-h"><h3>Remove {m.name}?</h3></header>
          <p className="ma-lead">Its tasks keep running there. Add it again any time.</p>
          <label className="ma-check"><input type="checkbox" checked={reachable && release} disabled={!reachable} onChange={(e) => setRelease(e.target.checked)} /><span>Also release its licence<small>{reachable ? "Frees one of " + SEATS + " computers" : m.name + " is offline · release it later under Licence"}</small></span></label>
          <label className="ma-check"><input type="checkbox" defaultChecked /><span>Remove QualityLayer’s key from it<small>And its ssh config entry here</small></span></label>
          {reachable && release ? <p className="ma-bad" role="alert"><Icon name={QL.ICON["status.warn"]} size={14} /><span>{running ? running + " tasks running there stop at their next step" : "Tasks there stop at their next step"}</span></p> : null}
          <div className="acts"><Btn onClick={close}>Cancel</Btn><Btn danger onClick={() => { close(); app.toast(m.name + " removed" + (reachable && release ? "; its activation is released" : "")); }}>{reachable && release ? "Remove and release" : "Remove"}</Btn></div>
        </section>
      </div>
    );
  }

  /** What machines add to the App's frame besides the switcher: the place of a machine that is down, its Setup page, and the dialogs. */
  function MachineLayer({ app }) {
    const { s } = app;
    const shown = listOf(s).length > 0;
    const down = shown ? listOf(s).find((m) => m.id === s.machine && m.state !== "on") : null;
    return (<>
      {shown && s.machineFallback && !down ? <div className="mf" id="machine-switch-bar" data-screen-label="Switcher drawn by this computer"><MachineSwitch app={app} /></div> : null}
      {down ? <MachineDown app={app} m={down} key={down.id} /> : null}
      {!down && s.machineSetup ? <MachineSetup app={app} /> : null}
      {s.machineSheet === "add" ? <AddMachine app={app} /> : s.machineSheet === "remove" ? <RemoveMachine app={app} key={s.machineTarget} /> : null}
    </>);
  }

  Object.assign(MachineSwitch, { nameOf, elsewhere });
  Object.assign(QL, {
    MachineLayer, MachinesPage, MachineSwitch,
    machineSwitchShown: (s) => listOf(s).length > 0 && !s.machineFallback,
  });
})();
