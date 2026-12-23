// The Review workspace: the change read like a pull request's Files changed, in the whole window. Opened from the
// Review step (Your turn's code row, Look here, any file in Built slice by slice) and from a pull request thread's
// Open the line; Esc or Exit (the filled button after the viewed count; Finish code review is the exit while a decision waits, and
// beside Send your review a teammate's Exit is the plain one) returns to the step page. Comments are drafts until Finish code review; a question
// goes at once to the session waiting at Review, or to a fresh helper. Illustrative data from QL.data.pr; nothing is
// sent or stored.
// File reads keep at most four requests in flight and put the selected file next. Changing selection or
// unrelated page data keeps same-revision reads alive; closing the workspace or replacing a file revision
// cancels obsolete reads. Viewed stays manual reading progress, separate from the final approval.
// An explicitly selected file stays revealed while earlier file versions finish loading; real manual
// scrolling ends that initial reanchoring. A later explicit file choice starts it again.
// Change Stack controls (22 Nov): slice headers in the left tree scope the workspace to one slice;
// a compact Slice Context Banner at the top of main shows summary, Depends on, Done means, decisions
// and Mark slice viewed; FileHeader appends the slice tree's file note; ReadingControls offers Focus
// (collapse left tree), conditional Round delta filter (when >=2 round commits exist), and conditional
// Diagrams toggle (inline Slice flow architecture graph + task Mermaid diagrams).
(function () {
  const QL = window.QL;
  const { Icon, Btn, fmt } = QL;
  const { useState, useEffect, useMemo } = React;

  // A changed file beside the new meter, so split view has two sides to show.
  const APP_DIFF = [
    ["hunk", "@@ -18,9 +18,11 @@ export function createApp(deps) {", null, null],
    ["ctx", "  const app = express()", 18, 18],
    ["ctx", "  app.use(auth(deps.keys))", 19, 19],
    ["del", "  app.use(routes(deps))", 20, null],
    ["add", "  app.use(meter(deps.events, deps.plans))", null, 20],
    ["add", "  app.use(routes(deps))", null, 21],
    ["ctx", "  app.use(errors())", 21, 22],
    ["ctx", "  return app", 22, 23],
  ];

  function rowsOf(path) {
    const P = QL.data.pr;
    if (path === "services/gateway/src/app.ts") return APP_DIFF;
    const hunk = P.diff[path];
    if (!hunk) return null;
    return hunk.map(([kind, text, n]) => [kind, text, null, n]);
  }

  /** The tree: what needs you first, then the slices in build order; generated files and the task's documents fold. */
  function groupsOf(slices) {
    const P = QL.data.pr;
    const first = P.sliceFiles[1] || [];
    return [
      { key: "look", label: "Look first", look: true, rows: [first[0], ["services/ledger/src/write-once.ts", "new", 88, 0, "T9"]].filter(Boolean) },
      { key: "s1", label: "Slice 1 · " + slices[0].title, rows: first },
      // As the App's tree: every slice is a group, open, with its files and a "viewed of total" count. Only slice 1's files are
      // real diffs here; the other slices' files are illustrative rows.
      ...slices.slice(1).map((sl) => {
        const count = P.fileCount[sl.n] || 0;
        const slug = sl.title.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").slice(0, 2).join("-");
        return { key: "s" + sl.n, label: "Slice " + sl.n + " · " + sl.title, rows: Array.from({ length: count }, (_, k) => k === count - 1 ? ["tests/" + slug + ".test.ts", "new", 40 + sl.n * 9 + k, 0, "T" + sl.n] : ["services/" + slug + "/src/" + slug + (k ? "-" + (k + 1) : "") + ".ts", k ? "changed" : "new", 30 + ((sl.n * 7 + k * 13) % 70), k % 2 ? 3 + k : 0, "T" + sl.n]) };
      }),
    ];
  }

  function Line({ r, split, sel, onAdd, onSelect, path }) {
    const [kind, text, oldN, newN] = r;
    if (kind === "hunk") return <div className="rw-hunk">{/^@@ -0,0 /.test(text) ? <span /> : <button type="button" className="rw-expand" aria-label={"Show the lines above in " + path}><Icon name="chevron-up" size={12} />17</button>}<span>{text}</span></div>;
    const add = kind === "add", del = kind === "del";
    const plus = (n,content) => n == null || !onAdd ? null : <button type="button" className="rw-ask-agent" aria-label={"Ask agent about line " + n + " of " + path} onClick={event=>{event.stopPropagation();const row=event.currentTarget.closest(".rw-r"),selection=window.getSelection();const selected=selection?.rangeCount && row.contains(selection.anchorNode) && row.contains(selection.focusNode) ? selection.toString() : "";onAdd(n,selected || content || "");}}><Icon name={QL.ICON.agent} size={13}/><span>Ask agent</span></button>;
    if (!split)
      return (
        <div className={"rw-r uni" + (sel ? " sel" : "")} data-code-line={newN ?? oldN} tabIndex={0} aria-label={"Code line "+(newN ?? oldN)+" of "+path} onFocus={()=>onSelect?.(newN ?? oldN)} onKeyDown={event=>{if(event.target===event.currentTarget && ["Enter"," ","ContextMenu"].includes(event.key)){event.preventDefault();event.currentTarget.querySelector(".rw-ask-agent")?.focus();}}} onMouseUp={()=>onSelect?.(newN ?? oldN)}>
          <span className={"rw-n" + (del ? " de" : add ? " ad" : "")}>{oldN ?? ""}</span>
          <span className={"rw-n" + (del ? " de" : add ? " ad" : "")}>{newN ?? ""}{plus(newN ?? oldN,text)}</span>
          <span className={"rw-c" + (del ? " de" : add ? " ad" : "")} data-s={add ? "+" : del ? "−" : " "}>{text || " "}</span>
        </div>
      );
    // Split: a removed line and the line that replaced it stand on one row, as on GitHub ("pair" rows).
    const left = kind === "pair" ? r[1] : add ? null : r;
    const right = kind === "pair" ? r[2] : del ? null : r;
    const cls = (row) => row == null ? " em" : row[0] === "del" ? " de" : row[0] === "add" ? " ad" : "";
    return (
      <div className={"rw-r spl" + (sel ? " sel" : "")} data-code-line={right?.[3] ?? left?.[2]} tabIndex={0} aria-label={"Code line "+(right?.[3] ?? left?.[2])+" of "+path} onFocus={()=>onSelect?.(right?.[3] ?? left?.[2])} onKeyDown={event=>{if(event.target===event.currentTarget && ["Enter"," ","ContextMenu"].includes(event.key)){event.preventDefault();event.currentTarget.querySelector(".rw-ask-agent")?.focus();}}} onMouseUp={()=>onSelect?.(right?.[3] ?? left?.[2])}>
        <span className={"rw-n" + cls(left)}>{left ? left[2] : ""}</span>
        <span className={"rw-c l" + cls(left)} data-s={left ? (left[0] === "del" ? "−" : " ") : ""}>{left ? left[1] || " " : ""}</span>
        <span className={"rw-n" + cls(right)}>{right ? right[3] : ""}{plus(right ? right[3] : null,right?.[1])}</span>
        <span className={"rw-c" + cls(right)} data-s={right ? (right[0] === "add" ? "+" : " ") : ""}>{right ? right[1] || " " : ""}</span>
      </div>
    );
  }

  /** Split rows: each run of removed lines pairs with the run of added lines that follows it. */
  function paired(rows) {
    const out = [];
    for (let i = 0; i < rows.length; ) {
      if (rows[i][0] !== "del") { out.push(rows[i++]); continue; }
      const dels = [], adds = [];
      while (i < rows.length && rows[i][0] === "del") dels.push(rows[i++]);
      while (i < rows.length && rows[i][0] === "add") adds.push(rows[i++]);
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push(dels[k] && adds[k] ? ["pair", dels[k], adds[k]] : dels[k] || adds[k]);
    }
    return out;
  }

  // What Verify's reviewers found, on the lines they are about: one the build session settled, one the
  // build kept against its reviewer (a disagreement: it needs the person).
  const FINDINGS = [
    { id: "f1", by: "Second opinion · Claude Code", av: "2O", file: "services/gateway/src/meter.ts", line: 4, state: "fixed", commit: "3f2a1c9", text: "A response that fails after next() is still metered; no test covers a failed request.", fix: "test “a failed request is not metered” added" },
    { id: "f2", by: "Security review", av: "SR", file: "services/gateway/src/meter.ts", line: 6, state: "kept", text: "The plan is cached per account only; a plan changed mid-hour is billed at the old rate.", reason: "Plans change only at the period boundary, see T3." },
  ];

  /** A reviewer's finding on its line, with how it was settled and what the person can do. */
  function FindingThread({ f, n, onChange, onAdopt }) {
    const [why, setWhy] = useState(null);
    const settled = ["fixed","dismissed","adopted","kept"].includes(f.state);
    const tag = f.state === "fixed" ? "fixed in " + f.commit : f.state === "dismissed" ? "not a problem" : f.state === "adopted" ? "recorded change request" : f.state === "kept" ? "kept with reason" : "being checked";
    const foot = f.state === "fixed" ? <><button type="button" className="lnk" onClick={() => { onAdopt(f); }}>Ask agent</button><span className="sp" /><span className="dim">settled by the build session · checked again</span></>
      : f.state === "kept" ? <><span className="dim">Recorded with its reason</span><button type="button" className="lnk" onClick={()=>onAdopt(f)}>Ask agent</button></>
      : f.state === "dismissed" ? <><span className="dim">saved as a project lesson: {f.lesson}</span></>
      : f.state === "adopted" ? <><span className="dim">goes with your decision as a change request</span></>
      : why !== null ? <><input className="field rw-why-in" autoFocus value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why it is not a problem; the next reviewers learn it" aria-label="Why it is not a problem" /><Btn sm disabled={!why.trim()} onClick={() => onChange({ state: "dismissed", lesson: why.trim() })}>Save</Btn><Btn sm quiet onClick={() => setWhy(null)}>Cancel</Btn></>
      : <><button type="button" className="lnk" onClick={() => { onAdopt(f); }}>Ask agent</button>{f.state === "kept" ? <button type="button" className="lnk" onClick={() => onChange({ state: "dismissed", lesson: f.reason })}>Agree with the build</button> : <button type="button" className="lnk" onClick={() => setWhy("")}>Not a problem…</button>}<span className="sp" /><span className="dim">in Look first</span></>;
    return (
      <Thread foot={foot}>
        <div className="rw-who"><span className="av ag">{f.av}</span><b>{f.by}</b><span className="dim">· line {n}</span><span className={"rw-tag" + (settled ? "" : " you")}>{tag}</span></div>
        <p>{f.text}</p>
        {f.state === "fixed" ? <p className="dim">The fix · {f.fix}</p> : null}
        {f.state === "kept" ? <p className="dim">Kept by the build: {f.reason} The reviewer still disagrees, so this one is yours.</p> : null}
      </Thread>
    );
  }

  /** Ask for review binds the previewed task branch, full commit and configured push destination. A stale preview refuses before any push; the captured SHA is pushed to that exact branch. No automatic retry, branch switch or remote change. The list shows at most 20 locally tracked commits, never an exhaustive remote count. */
  function AskTeamPop({ onClose, onAsk }) {
    const P = QL.data.pr;
    const people = QL.data.team.members.filter((m) => !m.you);
    const [picked, setPicked] = useState(() => new Set(people.map((m) => m.name)));
    const unpushed = [["7d2c1e0", "Meter only billable responses"], ["a41f9b3", "Test the retry with one request id"], ["0e6d2c8", "Name the meter's skipped events"]];
    return (
      <div className="rw-pop rw-team-pop" role="dialog" aria-label="Ask for review">
        <div className="rw-pop-h"><b>Ask for review</b><button type="button" className="ib" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button></div>
        <div className="rw-pop-c">
          <p className="rw-push">Pushes <code>{P.branch}</code> to <b>origin</b> <span className="dim">github.com/{P.repo}</span>, showing {unpushed.length} commits listed locally:</p>
          <ul className="rw-pop-l">{unpushed.map(([sha, msg]) => <li key={sha}><code>{sha}</code><span className="t">{msg}</span></li>)}</ul>
          <fieldset className="rw-people"><legend>Ask</legend>{people.map((m) => <label key={m.name}><input type="checkbox" checked={picked.has(m.name)} onChange={() => setPicked((p) => { const n = new Set(p); n.has(m.name) ? n.delete(m.name) : n.add(m.name); return n; })} /><span className="av">{m.initials}</span>{m.name}</label>)}</fieldset>
          <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>Teammates who can read {P.repo} open the code from their own checkout of it; the others see the walkthrough with file names. Their comments sit on the lines, and you decide what changes. Local tracking information can differ from origin.</p>
          <div className="row" style={{ justifyContent: "flex-end" }}><Btn sm pri disabled={picked.size === 0} onClick={() => { onAsk([...picked]); onClose(); }}>Push and ask</Btn></div>
        </div>
      </div>
    );
  }

  /** A teammate's own review: approve, or leave their comments as a request; the owner decides. */
  function SendReviewPop({ app, comments, onClose }) {
    const owner = QL.data.me.name.split(" ")[0];
    const send = (verdict) => { onClose(); app.toast(verdict + " sent to " + owner + ", with " + comments.length + (comments.length === 1 ? " comment." : " comments.")); };
    return (
      <div className="rw-pop" role="dialog" aria-label="Send your review">
        <div className="rw-pop-h"><b>Send your review</b><button type="button" className="ib" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button></div>
        <div className="rw-pop-c">
          <p className="dim" style={{ margin: 0, fontSize: 12.5 }}>{owner} sees your comments on the lines and decides what the agent changes. Questions are answered by the agent as you ask them.</p>
          <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}><Btn sm onClick={() => send("Changes requested")}>Request changes</Btn><Btn sm pri onClick={() => send("Approval")}>Approve</Btn></div>
        </div>
      </div>
    );
  }

  function Thread({ children, foot }) {
    return <div className="rw-ins"><div className="rw-thread">{children}{foot ? <div className="rw-tf">{foot}</div> : null}</div></div>;
  }

  function Composer({ line, onCancel, onSave }) {
    const [change, setChange] = useState(false);
    const [agentSelected,setAgentSelected] = useState(true);
    const people = QL.data.team.members.filter((m) => !m.you);
    return (
      <div className="rw-ins"><div className="rw-thread rw-code-feedback">
        <QL.FeedbackComposer storageKey={"code-line-" + line} quote={"Line " + line} attachments={false} recipients={[{value:"agent",label:"The agent",kind:"agent"},...people.map((m)=>({value:m.name,label:m.name,kind:"person",canSee:true}))]} onRecipientChange={(to)=>setAgentSelected(to.kind === "agent")} send={(to,text)=>onSave({kind:to.kind === "agent" ? change ? "change" : "question" : "person",text,line,to:to.label})} reachLine={(to)=>to.kind === "agent" ? change ? "The change goes with your review decision." : "The agent answers here without changing code." : to.label + " gets a notification and can reply with their own agent."} onCancel={onCancel}/>
        {agentSelected ? <label className="row" style={{gap:8}}><input type="checkbox" checked={change} onChange={(e)=>setChange(e.target.checked)}/>Request a change from the agent</label> : null}
      </div></div>
    );
  }

  function FileView({ app, path, meta, split: splitView, viewed, onViewed, comments, setComments, focus, findings, setFindings, fullRows, diffRows, renderedContent, reveal = false, whyText, stamp, versionId, showViewed = true, onVersion, readOnly = false }) {
    const P = QL.data.pr;
    const rows = fullRows || diffRows || rowsOf(path);
    const preview = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
    const previewLine = Number(preview.get("line"));
    const [composing, setComposing] = useState(preview.get("file") === path && Number.isInteger(previewLine) && previewLine > 0 ? previewLine : null);
    const agent = app.v.agent.name;
    const team = [];
    const mine = [];
    const found = stamp ? [] : findings.filter((f) => f.file === path);
    const at = (n) => [...found.filter((f) => f.line === n).map((f) => ({ finding: f })), ...team.filter((t) => t.line === n).map((t) => ({ team: t })), ...mine.filter((c) => c.line === n).map((c) => ({ mine: c }))];
    const changeFinding = (id, patch) => setFindings((all) => all.map((f) => (f.id === id ? { ...f, ...patch } : f)));
    const adopt = finding => askLine(finding.line,finding.text);
    const [kind, a, d, tasks] = meta;
    const [lineAsked, setLineAsked] = useState("");
    const askLine = (line,quote) => {app.set({workspace:null,navOpen:app.s.wsPrev?.navOpen ?? false,route:{...app.s.route,view:"task",step:"review"}});app.askAgent({page:path,section:"line-"+line,revision:stamp || app.s.reviewRevision || "7d2c1e0",quote:quote || rows?.find(row=>row[3]===line || row[2]===line)?.[1] || ""});};
    const openLine = () => {const n=Number(lineAsked);if(Number.isInteger(n)&&n>0){setComposing(n);setLineAsked("");requestAnimationFrame(()=>document.querySelector('.rw-file[aria-label="'+CSS.escape(path)+'"] [data-code-line="'+n+'"] .rw-ask-agent')?.focus());}};
    // A question goes to the session waiting at Review; when none waits or it takes the question and
    // goes quiet on it for a minute, a fresh helper does. In this model the first question is answered by the session and the
    // second by nobody, so every ending can be seen; Ask again then goes to a fresh helper.
    const ask = (id, again) => {
      const by = again ? "helper" : "session";
      setComments((all) => all.map((c) => (c.id === id ? { ...c, state: "asking", by } : c)));
      const fails = !again && (window.__rwAsked = (window.__rwAsked || 0) + 1) === 2;
      setTimeout(() => setComments((all) => all.map((c) => (c.id === id ? { ...c, state: fails ? "failed" : "answered" } : c))), 2600);
    };
    // A new or deleted file has one side only: it reads unified even in split view, as on GitHub.
    const split = !fullRows && splitView && kind !== "new" && kind !== "deleted";
    const collapsed = viewed && !reveal;
    return (
      <article className={"rw-file" + (collapsed ? " collapsed" : "") + (fullRows ? " rf-full-source" : "")} id={"rw-" + (versionId || path).replace(/[^a-z0-9]/gi, "-")} aria-label={path}>
        <header className="rw-fh">
          <span className="rw-path"><QL.FileIcon path={path} size={14} /><span className="dim">{path.slice(0, path.lastIndexOf("/") + 1)}</span>{path.slice(path.lastIndexOf("/") + 1)}</span>
          <span className="rw-stat"><span className="plus">+{a}</span>{d ? <span className="minus">−{d}</span> : null}</span>
          {kind === "new" ? <span className="rw-tag">new</span> : null}
          <span className="sp" />
          {onVersion ? <button type="button" className="ib" aria-label={"Read this version of " + path} onClick={onVersion}><Icon name="file-text" size={14}/></button> : null}
          <button type="button" className="rw-open-ed" title={"Open " + path + " in VS Code"} aria-label={"Open " + path + " in VS Code"} onClick={() => app.toast("Opens " + path + " in VS Code")}><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="#2f80ed" d="M23.15 2.587 18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .326 8.74L3.899 12 .326 15.26a1 1 0 0 0 .001 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z" /></svg></button>
          {/* The keyboard's way to a comment: the + beside a line shows on hover only. */}
          {!readOnly && !renderedContent ? <span className="rw-line-open">
            <input type="number" min="1" inputMode="numeric" placeholder="Line" aria-label={"Select code line of " + path} value={lineAsked} onChange={(e) => setLineAsked(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); openLine(); } }} />
            <button type="button" className="btn sm quiet" disabled={!lineAsked} onClick={openLine}>Select line</button>
          </span> : null}
          {showViewed ? <label className="rw-viewed"><input type="checkbox" checked={viewed} onChange={(e) => onViewed(e.target.checked)} />Viewed</label> : null}
        </header>
        {collapsed ? null : (
          <>
            <div className="rw-why"><b>Why it changed</b><span>{String(tasks || "").split(", ").filter(Boolean).map((t) => <code key={t}>{t}</code>)} {whyText || QL.data.task.slices.find((s) => s.tasks.some((x) => x.startsWith(String(tasks).split(", ")[0] + " ")))?.tasks.find((x) => x.startsWith(String(tasks).split(", ")[0] + " "))?.slice(3) || "The slice's task card"}</span></div>
            {renderedContent || (rows ? (
              <div className={"rw-diff" + (split ? " rw-split" : "")}>
                {(split ? paired(rows) : rows).map((r, i) => {
                  const n = r[0] === "pair" ? r[2][3] : r[3] ?? r[2];
                  const here = r[0] === "hunk" ? [] : at(n);
                  return (
                    <React.Fragment key={i}>
                      <Line r={r} split={split} path={path} sel={composing === n} onSelect={line=>setComposing(line)} onAdd={(line,quote)=>askLine(line,quote)} />
                      {here.map((h, k) => h.finding ? (
                        <FindingThread key={"f" + h.finding.id} f={h.finding} n={n} onChange={(patch) => changeFinding(h.finding.id, patch)} onAdopt={adopt} />
                      ) : h.team ? (
                        <Thread key={"t" + k} foot={<><button type="button" className="lnk" onClick={() => setComments((c) => [...c, { id: "adopt" + Date.now(), file: path, stamp, line: n, kind: "change", text: h.team.text, from: h.team.by }])}>Make it my change request</button><button type="button" className="lnk">Reply</button><button type="button" className="lnk">Resolve</button><span className="sp" /><span className="dim">visible to the team</span></>}>
                          <div className="rw-who"><span className="av">{h.team.av}</span><b>{h.team.by}</b><span className="dim">· line {n} · from the team</span><span className="rw-tag">question</span></div>
                          <p>{h.team.text}</p>
                          <div className="rw-who agent"><span className="av ag"><Icon name="bot" size={11} /></span><b>{agent}</b><span className="dim">· answered in 40 s</span></div>
                          <p>No. A retry keeps its request id, so it is the same event; a client that sends a new id makes a new request, and that one is billed. Covered by “counts a retried request once”.</p>
                        </Thread>
                      ) : (
                        <Thread key={"m" + k} foot={<>{h.mine.kind === "person" || (h.mine.kind === "question" && h.mine.state !== "asking") || h.mine.fix ? null : <button type="button" className="lnk" onClick={() => setComments((c) => c.filter((x) => x.id !== h.mine.id))}>Delete</button>}{h.mine.state === "failed" ? <button type="button" className="lnk" onClick={() => ask(h.mine.id, true)}>Ask again</button> : null}<span className="sp" /><span className={"dim" + (h.mine.state === "asking" || h.mine.fix === "picked" || h.mine.fix === "done" ? " rw-asking" : "")}>{h.mine.kind === "person" ? "saved in the review" : h.mine.kind !== "question" ? FIX_WORDS[h.mine.fix || "draft"].replace("{commit}", h.mine.commit || "") : h.mine.state === "asking" ? (h.mine.by === "helper" ? "Asking · a fresh helper is reading " + path.slice(path.lastIndexOf("/") + 1) : "Asking · " + agent + " is answering at Review") : h.mine.state === "failed" ? "No answer: " + agent + " did not answer and the helper ran out of time" : "answered"}</span></>}>
                          <div className="rw-who"><span className="av me">YO</span><b>You</b><span className="dim">· line {n}{h.mine.from ? " · from " + h.mine.from : ""}</span><span className="rw-tag">{h.mine.kind === "person" ? "asked " + h.mine.to : h.mine.kind === "question" ? "question" : h.mine.kind === "suggest" ? "suggested change" : "change request"}</span></div>
                          <p>{h.mine.text}</p>
                          {h.mine.state === "answered" ? <><div className="rw-who agent"><span className="av ag"><Icon name="bot" size={11} /></span><b>{h.mine.by === "helper" ? "Fresh helper" : agent}</b><span className="dim">· {h.mine.by === "helper" ? "read-only · answered in 52 s" : "your session at Review · answered in 18 s"}</span></div><p>The limit is the gateway's own, set in <code>meter.ts</code> line 12; the broker's default only applies when the gateway sends none, which it always does.</p></> : null}
                        </Thread>
                      ))}
                    </React.Fragment>
                  );
                })}
              </div>
            ) : <p className="rw-load dim">The diff loads when you reach this file.</p>)}
          </>
        )}
      </article>
    );
  }

  // Where a change request stands, from the notes the fix keeps (sent, picked, done, checked).
  const FIX_WORDS = {
    draft: "goes with your decision",
    sent: "sent · waiting for the agent",
    picked: "the agent is fixing it, test first",
    done: "fixed in {commit} · being checked",
    checked: "fixed in {commit} and checked",
  };

  function FinishPop({ app, comments, onClose, onRequest, remaining = 0, onMarkRemaining }) {
    const changes = comments.filter((c) => c.kind !== "question" && !c.fix);
    const popup = React.useRef(null);
    React.useEffect(() => {
      if (!onMarkRemaining) return;
      const before = document.activeElement;
      popup.current?.focus();
      return () => { if (before?.isConnected) before.focus(); };
    }, []);
    return (
      <div ref={popup} tabIndex={onMarkRemaining ? -1 : undefined} className="rw-pop" role="dialog" aria-label="Finish code review" onKeyDown={(event) => { if (!onMarkRemaining || event.key !== "Tab") return; const buttons = [...popup.current.querySelectorAll("button:not(:disabled),input:not(:disabled)")]; const first = buttons[0], last = buttons.at(-1); if (event.shiftKey && (document.activeElement === first || document.activeElement === popup.current)) { event.preventDefault(); last?.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); } }}>
        <div className="rw-pop-h"><b>Finish code review</b><button type="button" className="ib" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button></div>
        {changes.length ? <ul className="rw-pop-l">{changes.map((c) => <li key={c.id}><code>{c.file.split("/").pop()}</code><span className="dim">line {c.line}</span><span className="t">{c.text}</span></li>)}</ul> : <p className="rw-pop-e dim">No change requests yet. Questions were sent as you asked them.</p>}
        {remaining > 0 && onMarkRemaining ? <div className="rf-finish-progress"><b>{remaining} {remaining === 1 ? "file is" : "files are"} not marked viewed</b><p>Viewed records your reading progress. After finishing, you decide whether to approve on Review.</p></div> : null}
        <div className="rw-pop-c">
          {remaining > 0 && onMarkRemaining ? <button type="button" className={"rw-ch" + (changes.length ? "" : " rec")} onClick={() => { onMarkRemaining(); app.set({ workspace: null, navOpen: app.s.wsPrev?.navOpen ?? true, railOpen: app.s.wsPrev?.railOpen ?? true }); }}><span className="n"><Icon name="check" size={13}/></span><span><b>Mark remaining viewed &amp; finish</b><small>Marks the {remaining} remaining files in this review and returns to the final decision.</small></span></button> : null}
          <button type="button" className={"rw-ch" + (changes.length ? " rec" : "")} onClick={() => { if (changes.length) { onRequest(); onClose(); app.toast(fmt.plural(changes.length, "change request") + " went to " + app.v.agent.name + "; each thread shows how its fix goes."); } else app.set({ workspace: null, navOpen: app.s.wsPrev?.navOpen ?? true, railOpen: app.s.wsPrev?.railOpen ?? true }); }}><span className="n">1</span><span><b>{changes.length ? "Request changes" : "Back to the decision"}</b><small>{changes.length ? "Your " + fmt.plural(changes.length, "comment") + " are saved for the agent; each thread shows its next response." : onMarkRemaining ? "Return to Review to make your final decision." : "Return to Review to make your final decision."}</small></span></button>
          {changes.length ? <button type="button" className="rw-ch" onClick={() => { app.set({ workspace: null, navOpen: app.s.wsPrev?.navOpen ?? true, railOpen: app.s.wsPrev?.railOpen ?? true }); }}><span className="n">2</span><span><b>Back to the decisions</b><small>Keeps your comments with this review. Approval does not send them to the agent.</small></span></button> : null}
          <button type="button" className="rw-ch" onClick={onClose}><span className="n">{changes.length ? 3 : 2}</span><span><b>Keep reading</b><small>Nothing is sent; the comments stay as drafts.</small></span></button>
        </div>
      </div>
    );
  }

  function ReviewWorkspace({ app }) {
    const { s } = app;
    const deciding = (s.route.step || app.v.stage) === "review";
    const t = QL.data.task;
    const P = QL.data.pr;
    const groups = useMemo(() => window.QL_HEADER_ACTIONS_PROPOSAL && P.files===0 ? [] : groupsOf(t.slices), [t.slices]);
    const files = groups.flatMap((g) => g.rows || []).filter((r, i, all) => all.findIndex((x) => x[0] === r[0]) === i);
    // The file tree is at least 288 px wide and grows with its longest file name, up to 420 px, so names stay whole
    // (the folder part ellipsizes first). Below 1100 px, file-choice recovery keeps the list available.
    const treeWidth = useMemo(() => {
      const ctx = document.createElement("canvas").getContext("2d");
      if (ctx) ctx.font = '12px "Geist Mono", ui-monospace, monospace';
      const widest = Math.max(0, ...files.map((r) => { const name = r[0].split("/").pop(); return ctx ? ctx.measureText(name).width : name.length * 7.2; }));
      // Row chrome: border, padding, checkbox, icon, gaps and the comment count.
      return Math.min(420, Math.max(288, Math.ceil(widest + 112)));
    }, [files]);
    const [split, setSplit] = useState(true);
    const [focusMode, setFocusMode] = useState(false);
    const [scopedSlice, setScopedSlice] = useState(null);
    const [sinceR1, setSinceR1] = useState(false);
    const [showSliceFlow, setShowSliceFlow] = useState(false);
    const [viewed, setViewed] = useState(() => new Set(window.QL_REVIEW_SIMPLIFIED ? s.reviewViewedFiles || [] : ["tests/gateway/meter.test.ts"]));
    useEffect(() => { if (window.QL_REVIEW_SIMPLIFIED) app.set({ reviewViewedFiles: [...viewed] }); }, [viewed]);
    // Comments outlive the workspace: closed and opened again, their threads show how the fix went.
    const [comments, setComments] = useState(() => window.__rwComments || []);
    useEffect(() => { window.__rwComments = comments; }, [comments]);
    const [finish, setFinish] = useState(false);
    // Verify's findings, and those of reviewers asked here; kept across openings like the comments.
    const [findings, setFindings] = useState(() => window.__rwFindings || FINDINGS);
    useEffect(() => { window.__rwFindings = findings; }, [findings]);
    // ?as=teammate draws the workspace in a teammate's App, read from their own checkout. Without a
    // checkout the shared task's code row says so and the workspace does not open.
    const query = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search);
    const teammate = false;
    const [askingTeam, setAskingTeam] = useState(false);
    const [asked, setAsked] = useState(null);
    const [sending, setSending] = useState(false);
    // Request changes: each change request is sent, picked up, fixed in a commit and checked.
    const requestChanges = () => {
      const step = (from, to, extra) => setComments((all) => all.map((c) => (c.fix === from ? { ...c, fix: to, ...extra } : c)));
      setComments((all) => all.map((c) => (c.kind !== "question" && c.kind !== "person" && !c.fix ? { ...c, fix: "sent" } : c)));
      setTimeout(() => step("sent", "picked"), 1500);
      setTimeout(() => step("picked", "done", { commit: "4e1c2a9" }), 4000);
      setTimeout(() => step("done", "checked"), 7000);
    };
    const missingFile = window.QL_WORKSPACE_MISSING || null;
    const [current, setCurrent] = useState(missingFile ? null : s.workspace?.file || files[0]?.[0] || null);
    const missing = missingFile && current === null ? missingFile : null;
    const close = () => app.set({ workspace: null, navOpen: s.wsPrev?.navOpen ?? true, railOpen: s.wsPrev?.railOpen ?? true });
    const go = (path) => { setCurrent(path); const el = document.getElementById("rw-" + path.replace(/[^a-z0-9]/gi, "-")); if (el) el.scrollIntoView({ block: "start" }); };
    useEffect(() => {
      const onKey = (e) => {
        if (e.target.closest && e.target.closest("textarea,input")) return;
        const i = files.findIndex((f) => f[0] === current);
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish ? setFinish(false) : close(); }
        else if (e.key === "j" && i < files.length - 1) go(files[i + 1][0]);
        else if (e.key === "k" && i > 0) go(files[i - 1][0]);
        else if (e.key === "v") setViewed((v) => { const n = new Set(v); n.has(current) ? n.delete(current) : n.add(current); return n; });
      };
      window.addEventListener("keydown", onKey, true);
      return () => window.removeEventListener("keydown", onKey, true);
    });
    useEffect(() => { if (!missingFile && s.workspace?.file) go(s.workspace.file); }, []);
    const read = P.files===0 ? 0 : window.QL_REVIEW_SIMPLIFIED ? viewed.size : 18 + viewed.size - 1;
    const pending = 0;
    const activeSlice = scopedSlice !== null ? t.slices.find((sl) => sl.n === scopedSlice) : null;
    const visibleGroups = groups
      .filter((g) => !(teammate && g.look))
      .filter((g) => !sinceR1 || g.key === "s1" || g.key === "s2")
      .filter((g) => scopedSlice === null || g.key === "s" + scopedSlice);
    const visibleFiles = scopedSlice !== null
      ? visibleGroups.flatMap((g) => g.rows || [])
      : sinceR1
        ? files.slice(0, 2)
        : files;
    const activeSliceFiles = scopedSlice !== null ? visibleFiles : [];
    const markSliceViewed = () => setViewed((v) => { const n = new Set(v); activeSliceFiles.forEach((r) => n.add(r[0])); return n; });
    return (
      <div className={"rw" + (missingFile ? " rw-file-choice" : "") + (focusMode ? " rw-focus" : "")} role="region" aria-label="Review workspace" style={{ "--rw-tree": focusMode ? "0px" : treeWidth + "px" }}>
        <div className="rw-top">
          <span className="rw-crumb"><span className="dim">{t.title}</span><QL.Seg value="code" options={[{ value: "page", label: "Result" }, { value: "code", label: "Code · " + P.files + " files" }]} onChange={close} /><span className="dim rw-facts"> <span className="plus">+{P.add.toLocaleString("en-US")}</span> <span className="minus">−{P.del}</span></span></span>
          <span className="sp" />
          <span className="rw-prog" aria-label={read + " of " + P.files + " files viewed"}><span>{read} of {P.files} viewed</span><i><b style={{ width: (P.files>0?Math.round(read / P.files * 100):0) + "%" }} /></i></span>
          <Btn sm quiet onClick={() => setFocusMode((f) => !f)} aria-pressed={focusMode}>{focusMode ? "Show tree" : "Focus"}</Btn>
          <QL.Seg value={split ? "split" : "unified"} options={[{ value: "unified", label: "Unified" }, { value: "split", label: "Split" }]} onChange={(v) => setSplit(v === "split")} />
          <QL.Seg value={sinceR1 ? "since" : "all"} options={[{ value: "all", label: "Round 2" }, { value: "since", label: "Since R1 (2)" }]} onChange={(v) => setSinceR1(v === "since")} />
          <Btn sm quiet onClick={() => setShowSliceFlow((f) => !f)} aria-pressed={showSliceFlow}>{showSliceFlow ? "Back to diff" : "Change flow"}</Btn>
          {!deciding ? <Btn sm pri icon="x" onClick={close}>Exit</Btn> : teammate ? <>
            <span className="dim rw-from" title={"Read from your checkout of " + P.repo + ": " + P.branch + " at 7d2c1e0, fetched from its origin"}>{QL.data.me.name.split(" ")[0]}'s change · {P.branch} at 7d2c1e0</span>
            <Btn sm pri onClick={() => setSending(true)}>Send your review{comments.length ? " · " + comments.length : ""}</Btn>
            <Btn sm icon="x" onClick={close}>Exit</Btn>
          </> : <>
            <Btn sm pri onClick={close}>Finish code review{pending ? " · " + pending : ""}</Btn>
          </>}
        </div>
        {focusMode ? null : <aside className="rw-tree" aria-label="Changed files">
          <label className="rw-filter"><Icon name="search" size={13} /><input placeholder="Filter files" aria-label="Filter files" /></label>
          {scopedSlice !== null ? <div className="rw-scope-bar" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "6px 10px", margin: "0 8px 6px", border: "1px solid var(--ql-accent)", borderRadius: 7, fontSize: 12 }}><span>Scoped to Slice {scopedSlice}</span><button type="button" className="lnk" onClick={() => setScopedSlice(null)}>All slices</button></div> : null}
          <div className="rw-groups">
            {visibleGroups.map((g) => {
              const sliceNum = /^s(\d+)$/.test(g.key) ? Number(g.key.slice(1)) : null;
              return (
              <div key={g.key} className="rw-g">
                {sliceNum !== null ? <button type="button" className="rw-gh" style={{ width: "100%", border: 0, background: "transparent", cursor: "pointer", textAlign: "left" }} aria-pressed={scopedSlice === sliceNum} onClick={() => setScopedSlice((cur) => cur === sliceNum ? null : sliceNum)}><span>{g.label}</span><span className="n">{(g.rows || []).filter((r) => viewed.has(r[0])).length + " of " + (g.rows || []).length}</span></button> : <div className={"rw-gh" + (g.look ? " look" : "")}>{g.look ? <Icon name="triangle-alert" size={12} /> : null}<span>{g.label}</span><span className="n">{g.look ? g.rows.length : (g.rows || []).filter((r) => viewed.has(r[0])).length + " of " + (g.rows || []).length}</span></div>}
                {(g.rows || []).map((r) => (
                  <button key={g.key + r[0]} type="button" className={"rw-row" + (r[0] === current ? " on" : "") + (viewed.has(r[0]) ? " viewed" : "")} aria-current={r[0] === current ? "true" : undefined} onClick={() => go(r[0])}>
                    <span className={"rw-vb" + (viewed.has(r[0]) ? " on" : "")} aria-hidden="true">{viewed.has(r[0]) ? <Icon name="check" size={10} /> : null}</span>
                    <span className="rw-nm" title={r[0]}><QL.FileIcon path={r[0]} size={13} /><span className="dim rw-dir">{r[0].split("/").slice(-2, -1)[0]}/</span><span className="rw-base">{r[0].split("/").pop()}</span></span>
                    <span className="rw-ct">{P.threads.some((th) => th.file === r[0] && th.via === "team") || comments.some((c) => c.file === r[0]) ? <span className="rw-cdot">{comments.filter((c) => c.file === r[0]).length + P.threads.filter((th) => th.file === r[0] && th.via === "team").length}</span> : null}<span className="plus">+{r[2]}</span>{r[3] ? <span className="minus">−{r[3]}</span> : null}</span>
                  </button>
                ))}
              </div>
              );
            })}
          </div>
          {P.files>0?<div className="rw-tf2"><span>22 generated files folded · <button type="button" className="lnk">Show</button></span><span>The task's documents are not shown · <button type="button" className="lnk">Show</button></span></div>:null}
        </aside>}
        <main className="rw-main" aria-label="Diff">
          {showSliceFlow ? (
            <section style={{ padding: 16, display: "grid", gap: 12 }} aria-label="Slice flow">
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <b>Slice flow · {t.slices.length} slices</b>
                <Btn sm onClick={() => setShowSliceFlow(false)}>Back to diff</Btn>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
                {t.slices.slice(0, 6).map((sl) => (
                  <button key={sl.n} type="button" onClick={() => { setScopedSlice(sl.n); setShowSliceFlow(false); }} style={{ textAlign: "left", padding: "10px 12px", border: "1px solid var(--ql-border)", borderRadius: 8, background: "var(--ql-surface)", color: "inherit", cursor: "pointer", display: "grid", gap: 4 }}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>Slice {sl.n} · {sl.title}</span>
                    <span className="dim" style={{ fontSize: 12 }}>{P.fileCount[sl.n] || 0} files{sl.n > 1 ? " · Depends on S" + (sl.n - 1) : ""}</span>
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <>
              {activeSlice ? (
                <section className="rw-slice-banner" style={{ padding: "12px 16px", margin: "0 0 12px", border: "1px solid var(--ql-border)", borderRadius: 10, background: "var(--ql-surface)", display: "grid", gap: 6 }} aria-label={"Slice " + activeSlice.n}>
                  <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                    <b>Slice {activeSlice.n} · {activeSlice.title}</b>
                    {activeSlice.n > 1 ? <span className="rw-tag">Depends on S{activeSlice.n - 1}</span> : null}
                    <span className="rw-tag">DM {activeSlice.n}</span>
                    <span className="sp" />
                    <button type="button" className="lnk" onClick={() => setScopedSlice(null)}>All slices</button>
                    <Btn sm onClick={markSliceViewed}>Mark slice viewed</Btn>
                  </div>
                  <p className="dim" style={{ margin: 0, fontSize: 13 }}>{activeSlice.summary || "Ordered slice context with decisions made while building."}</p>
                </section>
              ) : null}
              {visibleFiles.length===0?<p className="rw-note" role="status">No changes against the base yet.</p>:missing ? <p className="rw-load dim" role="status" data-testid="review-missing">{missing} is not part of this change.</p> : (missingFile ? visibleFiles.filter((r) => r[0] === current) : visibleFiles.slice(0, 3)).map((r) => <FileView key={r[0]} app={app} path={r[0]} meta={r.slice(1)} split={split} viewed={viewed.has(r[0])} onViewed={(on) => setViewed((v) => { const n = new Set(v); on ? n.add(r[0]) : n.delete(r[0]); return n; })} comments={comments} setComments={setComments} focus={s.workspace} findings={teammate ? [] : findings} setFindings={setFindings} />)}
            </>
          )}
        </main>
        <div className="rw-foot">
          <span className="rw-keys"><span><kbd>j</kbd><kbd>k</kbd> next and previous file</span><span><kbd>v</kbd> viewed</span><span><kbd>Esc</kbd> exit</span></span>
          <span className="sp" />
          {deciding && pending ? <span className="rw-pend"><b>{pending}</b> {pending === 1 ? "change request goes" : "change requests go"} with your decision</span> : null}
        </div>
        {finish ? <FinishPop app={app} comments={comments} onClose={() => setFinish(false)} onRequest={requestChanges} /> : null}
        {askingTeam ? <AskTeamPop onClose={() => setAskingTeam(false)} onAsk={(names) => { setAsked(names); app.toast("Pushed " + P.branch + " and asked " + names.map((n) => n.split(" ")[0]).join(" and ") + "; they get the App's notice and Slack."); }} /> : null}
        {sending ? <SendReviewPop app={app} comments={comments} onClose={() => setSending(false)} /> : null}
      </div>
    );
  }

  /** Opens the workspace at a file, keeping how the sidebars were so leaving restores them. */
  const openWorkspace = (app, file) => app.set((p) => ({ workspace: { file: file || null }, wsPrev: { navOpen: p.navOpen, railOpen: p.railOpen }, navOpen: false, railOpen: false }));

  Object.assign(QL, { ReviewWorkspace, ReviewWorkspaceFileGroups: groupsOf, openWorkspace, ReviewFileView: FileView, ReviewFinishPop: FinishPop, ReviewFindingsFixture: FINDINGS, ReviewAskTeamPop: AskTeamPop, ReviewSendPop: SendReviewPop });
})();
