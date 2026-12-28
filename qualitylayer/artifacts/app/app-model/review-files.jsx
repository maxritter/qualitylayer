(function () {
  const QL = window.QL;
  const { useState, useEffect, useRef } = React;
  const { Icon, Btn, Seg, ReviewFileView } = QL;
  const fixture=window.QL_CHAT_REVIEW_FIXTURE;
  const commitPreview = window.QL_COMMIT_TIMING === true;
  const METER = fixture?.main || "services/gateway/src/meter.ts";
  const APP = fixture?.changed || "services/gateway/src/app.ts";
  const TEST = fixture?.test || "tests/gateway/request-idempotency.test.ts";
  const DOC = fixture?.doc || "docs/usage-metering.md";
  const text = fixture?.text || {
    [METER]: `// One event per billable request, after its response has left.
export function meter(events, plans) {
  return async (req, res, next) => {
    await next()
    if (!isBillable(req, res)) return
    const plan = await plans.cached(req.accountId)
    events.emit({ requestId: req.id, accountId: req.accountId,
      meter: plan.meterFor(req.route), at: Date.now() })
  }
}

const isBillable = (req, res) => res.statusCode < 500 && req.route.metered
`,
    [APP]: `import express from 'express'
import { auth } from './auth'
import { routes } from './routes'
import { errors } from './errors'
import { meter } from './meter'

export function createApp(deps) {
  const app = express()
  app.use(auth(deps.keys))
  app.use(meter(deps.events, deps.plans))
  app.use(routes(deps))
  app.use(errors())
  return app
}
`,
    [TEST]: `import { expect, test } from 'bun:test'
import { meter } from '../../services/gateway/src/meter'

test('a billable response emits its request identity', async () => {
  const received = []
  const events = { emit: (event) => received.push(event) }
  const plans = { cached: async () => ({ meterFor: () => 'requests' }) }
  const req = { id: 'request-1', accountId: 'account-1', route: { metered: true } }
  const res = { statusCode: 200 }
  await meter(events, plans)(req, res, async () => {})
  expect(received).toHaveLength(1)
  expect(received[0].requestId).toBe('request-1')
})
`,
    [DOC]: `# Usage metering

Each billable request produces one usage event after its response completes.
Retries keep the same request identity. The ledger writes that identity once.

## Configuration

Keep the meter between authentication and the routes:

\`\`\`ts
app.use(auth(deps.keys))
app.use(meter(deps.events, deps.plans))
app.use(routes(deps))
\`\`\`

## What to check

- A billable response emits the account and request identity.
- A retried event does not add another ledger entry.
- Failed requests follow the agreed billing policy.

## Scope

The meter does not contain credentials. Account keys remain on the server.
`,
  };
  const lines = (path) => text[path].trimEnd().split("\n");
  const added = (path) => [["hunk", "@@ -0,0 +1," + lines(path).length + " @@", null, null], ...lines(path).map((line, at) => ["add", line, null, at + 1])];
  const appDiff = [
    ["hunk", "@@ -1,5 +1,6 @@", null, null],
    ["ctx", "import express from 'express'", 1, 1],
    ["ctx", "import { auth } from './auth'", 2, 2],
    ["ctx", "import { routes } from './routes'", 3, 3],
    ["ctx", "import { errors } from './errors'", 4, 4],
    ["add", "import { meter } from './meter'", null, 5],
    ["ctx", "", 5, 6],
    ["hunk", "@@ -7,6 +8,7 @@ export function createApp(deps) {", null, null],
    ["ctx", "  const app = express()", 7, 8],
    ["ctx", "  app.use(auth(deps.keys))", 8, 9],
    ["add", "  app.use(meter(deps.events, deps.plans))", null, 10],
    ["ctx", "  app.use(routes(deps))", 9, 11],
    ["ctx", "  app.use(errors())", 10, 12],
    ["ctx", "  return app", 11, 13],
    ["ctx", "}", 12, 14],
  ];
  const rows = fixture?.rows || [
    [METER, commitPreview ? "new" : "changed", commitPreview ? lines(METER).length : 13, commitPreview ? 0 : 1, "T1"],
    [APP, "changed", 2, 0, "T1"],
    [TEST, "new", lines(TEST).length, 0, "T1"],
    [DOC, "new", lines(DOC).length, 0, "T2"],
  ];
  const groups = fixture?.groups || [
    { title: "Slice 1 · Record billable usage", files: rows.slice(0, 3) },
    { title: "Slice 2 · Explain the metering contract", files: rows.slice(3) },
  ];
  const diff = (path) => fixture?.diffs?.[path] || (path === APP ? appDiff : added(path));
  const source = (path) => lines(path).map((line, at) => ["ctx", line, null, at + 1]);
  const meterA1 = lines(METER).filter((line) => !line.includes("isBillable"));
  const meterA2 = lines(METER);
  const meterWorking = meterA2.map((line) => line.replace("requestId: req.id,", "requestId: req.idempotencyKey || req.id,"));
  const meterParts = fixture?.parts || [
    { id: "A1", label: "Commit A1", meta: ["new", meterA1.length, 0, "T1"], full: meterA1, diff: [["hunk", "@@ -0,0 +1," + meterA1.length + " @@", null, null], ...meterA1.map((line, at) => ["add", line, null, at + 1])] },
    { id: "A2", label: "Commit A2", meta: ["changed", 2, 0, "T1"], full: meterA2, diff: [["hunk", "@@ -1," + meterA1.length + " +1," + meterA2.length + " @@", null, null], ...meterA2.map((line, at) => [line.includes("isBillable") ? "add" : "ctx", line, at + 1, at + 1])] },
    { id: "working", label: "Latest edit", meta: ["changed", 1, 1, "T1"], full: meterWorking, diff: [["hunk", "@@ -1," + meterA2.length + " +1," + meterWorking.length + " @@", null, null], ...meterWorking.flatMap((line, at) => line.includes("idempotencyKey") ? [["del", meterA2[at], at + 1, null], ["add", line, null, at + 1]] : [["ctx", line, at + 1, at + 1]])] },
  ];

  function RenderedMarkdown({ onSource }) {
    return <div className="rf-rendered">
      <div className="rf-rendered-note"><span>Line comments remain attached to the source.</span><button type="button" className="lnk" onClick={onSource}>View source</button></div>
      <article className="rf-prose" aria-label="Rendered Markdown">
        <h1>Usage metering</h1>
        <p>Each billable request produces one usage event after its response completes. Retries keep the same request identity. The ledger writes that identity once.</p>
        <h2>Configuration</h2><p>Keep the meter between authentication and the routes:</p>
        <pre><code>{"app.use(auth(deps.keys))\napp.use(meter(deps.events, deps.plans))\napp.use(routes(deps))"}</code></pre>
        <h2>What to check</h2><ul><li>A billable response emits the account and request identity.</li><li>A retried event does not add another ledger entry.</li><li>Failed requests follow the agreed billing policy.</li></ul>
        <h2>Scope</h2><p>The meter does not contain credentials. Account keys remain on the server.</p>
      </article>
    </div>;
  }

  function ReviewFilesWorkspace({ app }) {
    const state = fixture ? "diff" : new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("state") || window.QL_REVIEW_FILES_STATE || "diff";
    const requested = app.s.workspace?.file ?? window.QL_WORKSPACE_MISSING;
    const [current, setCurrent] = useState(requested ? rows.some((row) => row[0] === requested) ? requested : null : state === "markdown" || state === "source" ? DOC : state === "file" || state === "changed" ? APP : METER);
    const [scope, setScope] = useState(requested ? "one" : state === "diff" || state === "finish" ? "all" : "one");
    const [mode, setMode] = useState(["markdown", "source", "file", "unavailable", "changed"].includes(state) ? "file" : "diff");
    const [version, setVersion] = useState("working");
    const [format, setFormat] = useState(state === "markdown" ? "rendered" : "source");
    const [split, setSplit] = useState(true);
    const phone = commitPreview && app.width <= 760;
    const showSplit = split && !phone;
    const [mobileTree, setMobileTree] = useState(false);
    const [filter, setFilter] = useState("");
    const [viewed, setViewed] = useState(() => new Set(window.__rwFilesViewed || (state === "changed" ? [METER, TEST, DOC] : commitPreview ? [] : [TEST])));
    const [comments, setComments] = useState(() => window.__rwFilesComments || []);
    const [findings, setFindings] = useState(() => (fixture?.readOnly || commitPreview) ? [] : QL.ReviewFindingsFixture.map((finding) => ({ ...finding })));
    const [unavailable, setUnavailable] = useState(state === "unavailable");
    const [showNotes, setShowNotes] = useState(false);
    const scenario = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("state")?.replace(/^commit-/, "");
    const [commitState, setCommitState] = useState(["stale", "overlap", "empty", "absent", "manual-different"].includes(scenario) ? scenario : "ready");
    const changed = scenario === "stale" || scenario === "manual-different";
    const currentRows = commitState === "empty" ? [] : rows;
    const [feedback, setFeedback] = useState("");
    const [editOpen, setEditOpen] = useState(false);
    const recheck = () => {
      setCommitState("checking");
      setTimeout(() => { mark(rows.map(row => row[0]), false); setCommitState("ready"); }, 500);
    };
    const [clearHistory, setClearHistory] = useState(false);
    const [askingTeam, setAskingTeam] = useState(false);
    const [asked, setAsked] = useState(null);
    const [sending, setSending] = useState(false);
    const actor = fixture?.readOnly ? "read-only" : new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("as") || "owner";
    const tree = useRef(null);
    const main = useRef(null);
    const userScroll = useRef(false);
    const currentIndex = currentRows.findIndex((row) => row[0] === current);
    const markdown = current?.endsWith(".md");
    const missing = current === null ? requested : null;
    const read = currentRows.filter((row) => viewed.has(row[0])).length;
    const matches = (path) => path.toLowerCase().includes(filter.trim().toLowerCase());
    const filtered = currentRows.filter((row) => matches(row[0]));
    const listed = scope === "one" || mode === "file" ? currentRows.filter((row) => row[0] === current) : currentRows;
    const close = () => app.set({ workspace: null, navOpen: app.s.wsPrev?.navOpen ?? true, railOpen: app.s.wsPrev?.railOpen ?? true });
    const mark = (paths, on = true) => {
      const next = new Set(viewed);
      for (const path of paths) on ? next.add(path) : next.delete(path);
      window.__rwFilesViewed = [...next];
      window.__rwFilesSummary = { read: rows.filter((row) => next.has(row[0])).length, total: rows.length };
      setViewed(next);
    };
    const go = (path) => {
      userScroll.current = false;
      setCurrent(path);
      setUnavailable(false);
      if (scope === "all" && mode === "diff") requestAnimationFrame(() => document.getElementById("rw-" + path.replace(/[^a-z0-9]/gi, "-"))?.scrollIntoView({ block: "start" }));
    };
    useEffect(() => { window.__rwFilesComments = comments; }, [comments]);
    useEffect(() => { window.__rwFilesViewed = [...viewed]; }, [viewed]);
    useEffect(() => {
      if (scope !== "all" || mode !== "diff") return;
      const host = main.current;
      let frame = 0;
      const manual = () => { userScroll.current = true; };
      const update = () => {
        if (!userScroll.current) return;
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => {
          const top = host.getBoundingClientRect().top;
          const first = [...host.querySelectorAll(".rw-file")].find((file) => file.getBoundingClientRect().bottom > top + 24);
          const path = first?.getAttribute("aria-label");
          if (rows.some((row) => row[0] === path)) setCurrent(path);
        });
      };
      host.addEventListener("scroll", update, { passive: true });
      host.addEventListener("wheel", manual, { passive: true });
      host.addEventListener("touchstart", manual, { passive: true });
      host.addEventListener("pointerdown", manual, { passive: true });
      return () => { host.removeEventListener("scroll", update); host.removeEventListener("wheel", manual); host.removeEventListener("touchstart", manual); host.removeEventListener("pointerdown", manual); cancelAnimationFrame(frame); };
    }, [scope, mode]);
    useEffect(() => {
      const key = (event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.target.closest?.("input,textarea,select,[contenteditable=true]")) return;
        event.preventDefault(); event.stopPropagation(); close();
      };
      window.addEventListener("keydown", key);
      return () => window.removeEventListener("keydown", key);
    });
    const treeKey = (event) => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || !event.target.matches(".rf-file-go")) return;
      const buttons = [...tree.current.querySelectorAll(".rf-file-go")];
      const at = buttons.indexOf(event.target);
      const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : Math.max(0, Math.min(buttons.length - 1, at + (event.key === "ArrowDown" ? 1 : -1)));
      event.preventDefault(); buttons[next]?.click(); buttons[next]?.focus();
    };
    const changeMode = (next) => { userScroll.current = false; setMode(next); if (next === "file") setScope("one"); };
    return <div className={"rw rw-review-files" + (commitPreview ? " q-commit-preview" : "")} id={commitPreview ? "commit-review" : "review-files"} data-screen-label={commitPreview ? "Review before committing" : "Code review files"} role="region" aria-label="Review workspace" data-mobile-tree={mobileTree ? "open" : "closed"} style={{ "--rw-tree": "316px" }}>
      {commitPreview ? <>
        <header className="rw-top">
          <span className="rw-crumb"><span className="dim">{QL.data.task.title}</span>{commitPreview ? <b>Worktree diff</b> : <Seg label="Result or code" value="code" options={[{ value: "page", label: "Result", icon: "file-text" }, { value: "code", label: "Code · " + currentRows.length + (currentRows.length === 1 ? " file" : " files"), icon: "file-code" }]} onChange={close}/>}</span><span className="sp"/>
          <span className="rw-prog" role="status">{read} of {currentRows.length} viewed<i aria-hidden="true"><b style={{ width: Math.round(read / Math.max(currentRows.length, 1) * 100) + "%" }}/></i></span>
          {actor === "owner" && !commitPreview ? asked ? <span className="dim rf-asked rf-ask-desktop" role="status">Asked {asked.join(" and ")}</span> : <Btn sm className="rf-ask-desktop" onClick={() => setAskingTeam(true)}>Ask for review</Btn> : null}
          {commitPreview ? <Btn sm icon="x" onClick={close}>Close diff</Btn> : actor === "teammate" ? <><Btn sm pri onClick={() => setSending(true)}>Send your review</Btn><Btn sm icon="x" onClick={close}>Exit</Btn></> : <Btn sm pri icon="x" onClick={close}>Exit</Btn>}
        </header>
        <div className="rf-toolbar" aria-label="File reading controls">
          {phone && currentRows.length > 0 && <Btn sm icon="list-tree" aria-expanded={mobileTree} aria-controls="commit-file-tree" onClick={() => setMobileTree(!mobileTree)}>Files ({currentRows.length})</Btn>}
          <div className="rf-navigation"><Btn sm quiet icon="chevron-up" disabled={currentIndex <= 0} onClick={() => go(rows[currentIndex - 1][0])}>Previous</Btn><span className="rf-position">{currentIndex < 0 ? "Choose a file" : "File " + (currentIndex + 1) + " of " + rows.length}</span><Btn sm quiet icon="chevron-down" disabled={currentIndex < 0 || currentIndex === rows.length - 1} onClick={() => go(rows[currentIndex + 1][0])}>Next</Btn></div>
          <div className="rf-control" title="Files shown: one at a time or all of them"><Seg label="Files shown" value={scope} options={[{ value: "one", label: "One file", icon: "file" }, { value: "all", label: "All files", icon: "list-tree", disabled: mode === "file" }]} onChange={setScope}/></div>
          <div className="rf-control" title="View: the diff or the full file"><Seg label="File view" value={mode} options={[{ value: "diff", label: "Diff", icon: "list-filter" }, { value: "file", label: "Full file", icon: "file-text" }]} onChange={changeMode}/></div>
          {mode === "diff" && !phone && (scope === "all" || current === APP) ? <Seg label="Diff layout" value={showSplit ? "split" : "unified"} options={[{ value: "unified", label: "Unified", icon: "rows-2" }, { value: "split", label: "Split", icon: "columns-2" }]} onChange={(value) => setSplit(value === "split")}/> : mode === "file" && markdown ? <Seg label="Markdown view" value={format} options={[{ value: "source", label: "Source", icon: "code-xml" }, { value: "rendered", label: "Rendered", icon: "book-open" }]} onChange={setFormat}/> : null}
        </div>
      </> : <QL.CodeRows title={QL.data.task.title} under={QL.codeUnderOf(app)} chat={!!QL.CHAT_TASK} files={currentRows.length} viewed={read} total={currentRows.length} onStep={close}
        decision={actor === "teammate" ? <Btn sm pri onClick={() => setSending(true)}>Send your review</Btn> : actor === "owner" ? <><Btn sm icon="message-square">Request changes</Btn><Btn sm pri icon="check">Approve result</Btn></> : null}
        onPrevious={() => currentIndex > 0 && go(rows[currentIndex - 1][0])} onNext={() => currentIndex >= 0 && currentIndex < rows.length - 1 && go(rows[currentIndex + 1][0])}
        views={[
          [{ label: "All files", icon: "list-tree", on: scope === "all", pick: () => { if (mode !== "file") setScope("all"); } }, { label: "One file", icon: "file", on: scope === "one", pick: () => setScope("one") }],
          [{ label: "Diff", icon: "list-filter", on: mode === "diff", pick: () => changeMode("diff") }, { label: "Full file", icon: "file-text", on: mode === "file", pick: () => changeMode("file") }],
          mode === "file" && markdown ? [{ label: "Source", icon: "code-xml", on: format === "source", pick: () => setFormat("source") }, { label: "Rendered", icon: "book-open", on: format === "rendered", pick: () => setFormat("rendered") }]
            : [{ label: "Split", icon: "columns-2", on: showSplit, pick: () => setSplit(true) }, { label: "Unified", icon: "rows-2", on: !showSplit, pick: () => setSplit(false) }],
        ]} />}
      <aside id={commitPreview ? "commit-file-tree" : undefined} ref={tree} className="rw-tree" aria-label="Changed files" onKeyDown={treeKey}>
        <label className="rw-filter"><Icon name="search" size={13}/><input aria-label="Filter files" placeholder="Filter files" value={filter} onChange={(event) => setFilter(event.target.value)}/></label>
        <div className="rf-bulk"><div className="rf-bulk-actions" role="group" aria-label={filter.trim() ? "Filtered file progress" : "All file progress"}><button type="button" className="lnk" title={filter.trim() ? "Mark filtered files viewed" : "Mark all files viewed"} aria-label={filter.trim() ? "Mark filtered files viewed" : "Mark all files viewed"} disabled={!filtered.length || filtered.every((row) => viewed.has(row[0]))} onClick={() => mark(filtered.map((row) => row[0]))}><Icon name="check-check" size={13}/>All viewed</button><button type="button" className="lnk" title={filter.trim() ? "Mark filtered files unviewed" : "Mark all files unviewed"} aria-label={filter.trim() ? "Mark filtered files unviewed" : "Mark all files unviewed"} disabled={!filtered.some((row) => viewed.has(row[0]))} onClick={() => mark(filtered.map((row) => row[0]), false)}><Icon name="rotate-ccw" size={13}/>Clear</button></div></div>
        <div className="rw-groups">{findings.some((finding) => finding.state === "kept") ? <section className="rw-g"><div className="rw-gh look"><Icon name="triangle-alert" size={12}/><span>Look first</span><span className="n">1</span></div><button type="button" className="rf-look-row" onClick={() => go(METER)}><QL.FileIcon path={METER} size={13}/><span>meter.ts</span><span>1 finding needs you</span></button></section> : null}{groups.map((group) => {
          const shown = group.files.filter((row) => currentRows.includes(row) && matches(row[0]));
          if (!shown.length) return null;
          const all = shown.every((row) => viewed.has(row[0])), some = shown.some((row) => viewed.has(row[0]));
          return <section key={group.title} className="rw-g"><div className="rw-gh"><label className="rf-group-mark" title={filter ? "Marks the filtered files in this slice" : "Marks every file in this slice"}><input type="checkbox" checked={all} ref={(node) => { if (node) node.indeterminate = !all && some; }} aria-label={"Mark " + group.title + " viewed"} onChange={(event) => mark(shown.map((row) => row[0]), event.target.checked)}/></label><span>{group.title}</span><span className="n">{shown.filter((row) => viewed.has(row[0])).length}/{shown.length}</span></div>{shown.map((row) => {
            const path = row[0], name = path.split("/").pop();
            return <div key={path} className={"rw-row rf-tree-row" + (current === path ? " on" : "") + (viewed.has(path) ? " viewed" : "")}><label className="rf-file-mark"><input type="checkbox" checked={viewed.has(path)} aria-label={"Mark " + path + " viewed"} onChange={(event) => mark([path], event.target.checked)}/></label><button type="button" className="rf-file-go" data-file={path} aria-current={current === path ? "true" : undefined} title={path} onClick={() => go(path)}><span className="rw-nm"><QL.FileIcon path={path} size={13}/><span className="rw-dir">{path.split("/").slice(-2, -1)[0]}/</span><span className="rf-base">{name}</span></span><span className="rw-ct"><span className="plus">+{row[2]}</span></span></button></div>;
          })}</section>;
        })}{!filtered.length ? <p className="rw-none">{commitState === "empty" ? "No task files in the diff." : <>No changed file matches “{filter}”.</>}</p> : null}</div>
        <details className="rf-scope-details"><summary>Details</summary><p>Viewed covers every captured version of each file. Saved change history stays on this computer.</p><details><summary>Privacy and storage</summary><p>Up to 64 MiB per task and 256 MiB overall, including metadata. Open reviews keep their history; closed tasks expire after 7 days. Ignored files and known secret paths are excluded. Clearing removes saved contents and keeps an unavailable marker.</p></details><button type="button" className="lnk" onClick={() => setClearHistory(true)}>Clear saved change history…</button>{clearHistory ? <section role="alertdialog" aria-label="Clear saved change history"><p>Code, Git commits and comments remain. Saved local versions for this task will no longer be available.</p><Btn sm onClick={() => setClearHistory(false)}>Cancel</Btn><Btn sm onClick={() => { setClearHistory(false); app.toast("Prototype: saved history cleared; no source files or Git data were deleted."); }}>Clear history</Btn></section> : null}</details>
      </aside>
      <main ref={main} className="rw-main" aria-label={mode === "diff" ? "Diff" : "Full file"}>
        {changed && <p className="rf-changed" role="status">Updated file: <code>meter.ts</code>. Read the new request identity line.</p>}
        {missing ? <p className="rf-changed" role="status">{missing} is not part of this change.</p> : null}
        {state === "changed" && current === APP && !viewed.has(APP) ? <p className="rf-changed" role="status">This file changed. You're viewing an earlier version.</p> : null}
        {mode === "file" && current === METER && !commitPreview ? <label className="rf-version">Version <select aria-label="File version" value={version} onChange={(event) => setVersion(event.target.value)}>{meterParts.map((part) => <option key={part.id} value={part.id}>{part.label}</option>)}</select></label> : null}
        {unavailable ? <div className="rf-unavailable" role="alert"><h2>This file version could not be read</h2><p>Your Viewed marks and comments are kept.</p><Btn sm onClick={() => setUnavailable(false)}>Try again</Btn><button type="button" className="lnk" onClick={() => { setUnavailable(false); setMode("diff"); }}>Read the diff</button></div> : listed.flatMap((row) => (row[0] === METER && !commitPreview ? mode === "diff" ? meterParts : meterParts.filter((part) => part.id === version) : [null]).map((part, index) => <ReviewFileView readOnly={fixture?.readOnly} key={row[0] + (part?.id || "")} app={app} path={row[0]} meta={part?.meta || row.slice(1)} stamp={part?.id} versionId={index ? row[0] + ":" + part.id : undefined} showViewed={mode === "file" || index === 0} onVersion={part ? () => { setCurrent(row[0]); setVersion(part.id); setMode("file"); setScope("one"); } : undefined} whyText={part?.label || fixture?.notes?.[row[0]] || (row[0] === DOC ? "Explain the metering contract" : undefined)} split={showSplit} viewed={viewed.has(row[0])} onViewed={(on) => mark([row[0]], on)} comments={comments} setComments={setComments} focus={null} findings={findings} setFindings={setFindings} reveal={scope === "one" || mode === "file"} diffRows={part?.diff || (changed && row[0] === METER ? diff(row[0]).map(line => line[0] === "add" && line[1].includes("requestId: req.id") ? [line[0], line[1].replace("requestId: req.id", "requestId: req.idempotencyKey ?? req.id"), line[2], line[3]] : line) : diff(row[0]))} fullRows={mode === "file" && !(markdown && format === "rendered") ? part ? part.full.map((line, at) => ["ctx", line, null, at + 1]) : source(row[0]) : undefined} renderedContent={mode === "file" && markdown && format === "rendered" ? fixture?.rendered || <RenderedMarkdown onSource={() => setFormat("source")}/> : null}/>))}
      </main>
      {commitPreview ? <footer className="q-commit-footer">
        <div aria-live="polite">
          <b>{({ ready: "Project checks passed", stale: "meter.ts changed since checks passed", overlap: "Task edits overlap with other work", empty: "There are no task changes to commit", absent: "Waiting for your commit decision", "manual-different": "Commit differs from this diff", checking: "Checking the updated diff…", editing: "Changes requested", manual: "Waiting for your commit", "manual-ready": "Task commit found", committed: "Committed · Verify can start" })[commitState]}</b>
          <p>{({ ready: "4 task files · base a42d09e. Codex will commit in its terminal. Other edits stay uncommitted.", stale: "Earlier approval no longer applies. Run project checks and review the updated diff.", overlap: "Separate the unrelated edits in meter.ts before committing.", empty: "Return to Implement to confirm what the task still needs.", absent: "Your changes stay uncommitted. You can review them when you return.", "manual-different": "The commit’s contents differ from these four task files at base a42d09e.", checking: "Commit is paused until the checks finish.", editing: "The agent will update the diff and run checks again.", manual: "Commit the four files in this diff at base a42d09e, then check for that commit.", "manual-ready": "Verify will check the task changes in commit b61f4c8.", committed: "Verify checks this commit. Push is a separate decision." })[commitState]}</p>
        </div>
        <div className="q-commit-actions">
          {commitState === "ready" && <><Btn sm onClick={() => setEditOpen(!editOpen)}>Request edits</Btn><Btn sm onClick={() => { setEditOpen(false); setCommitState("manual"); }}>Commit manually</Btn><Btn sm pri onClick={() => { setEditOpen(false); setCommitState("committed"); }}>Commit &amp; start Verify</Btn></>}
          {(commitState === "stale" || commitState === "editing") && <Btn sm pri onClick={recheck}>Run checks again</Btn>}
          {commitState === "overlap" && <Btn sm pri onClick={() => setCommitState("stale")}>Check the resolved diff</Btn>}
          {commitState === "empty" && <Btn sm pri onClick={close}>Return to Implement</Btn>}
          {commitState === "absent" && <Btn sm pri onClick={() => setCommitState("ready")}>Review diff</Btn>}
          {commitState === "manual-different" && <Btn sm pri onClick={() => setCommitState("stale")}>Review updated diff</Btn>}
          {commitState === "checking" && <Btn sm pri disabled>Checking…</Btn>}
          {commitState === "manual" && <><Btn sm onClick={() => setCommitState("ready")}>Let Codex commit instead</Btn><Btn sm pri onClick={() => setCommitState("manual-ready")}>Check for commit</Btn></>}
          {commitState === "manual-ready" && <><Btn sm onClick={() => setCommitState("manual")}>Keep manual control</Btn><Btn sm pri onClick={() => setCommitState("committed")}>Start Verify</Btn></>}
          {commitState === "committed" && <Btn sm onClick={() => setCommitState("ready")}>Back to diff</Btn>}
        </div>
        {editOpen && <form className="q-commit-edit" onSubmit={event => { event.preventDefault(); setEditOpen(false); setCommitState("editing"); }}>
          <label htmlFor="q-commit-feedback">What should change?</label>
          <textarea className="field" id="q-commit-feedback" rows={2} value={feedback} onChange={event => setFeedback(event.target.value)} autoFocus />
          <Btn sm pri disabled={!feedback.trim()} onClick={() => { setEditOpen(false); setCommitState("editing"); }}>Send request</Btn>
        </form>}
      </footer> : <footer className="rw-foot"><span className="rw-keys"><span>In the file tree: <kbd>↑</kbd><kbd>↓</kbd> files</span><span><kbd>Esc</kbd> exit</span></span>{actor === "owner" && !commitPreview ? asked ? <span className="dim rf-ask-mobile" role="status">Asked {asked.join(" and ")}</span> : <Btn sm className="rf-ask-mobile" onClick={() => setAskingTeam(true)}>Ask for review</Btn> : null}<span className="sp"/><button type="button" className="lnk" onClick={() => setShowNotes(!showNotes)}>About this preview</button></footer>}
      {showNotes ? <section className="rf-preview-note" aria-label="What this shows"><b>Code review proposal · illustrative files</b>{fixture?.readOnly ? <p>Five files from this Chat illustrate Diff, full source and rendered Markdown. Reading progress stays with each file revision. Send feedback through the Chat conversation; this view has no approval or team-review action.</p> : <><p>The canonical App Model file header, line comments and diff rows are reused. Four complete local fixture files make the reading modes explicit. Actions only change this preview; no approval is recorded or message sent.</p><p>Production Viewed marks stay bound to the same file revision; bulk actions take one captured file set. Source and rendered Markdown share that revision. Comments on removed lines remain in Diff, with source anchors preserved. Rendered Markdown must use the App's safe renderer, with scripts and embedded active content disabled.</p><p>ENERGY 1 · RHYTHM 2 · MOTION 1. The existing App typography, controls and Review decision stay. Explicit Previous/Next replace character shortcuts; arrow keys apply only inside the file tree.</p></>}<button type="button" className="lnk" onClick={() => setShowNotes(false)}>Close</button></section> : null}
      {askingTeam ? <QL.ReviewAskTeamPop onClose={() => setAskingTeam(false)} onAsk={(people) => { setAsked(people); app.toast("Prototype: team review selected; nothing was sent or pushed."); }}/> : null}
      {sending ? <QL.ReviewSendPop app={app} comments={comments} onClose={() => setSending(false)}/> : null}
    </div>;
  }
  function ReviewFilesArtifactUpdates({ app, outside = false }) {
    const preview = new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("state") || "outside";
    const [status, setStatus] = useState(preview === "artifact-reconciling" ? "reconciling" : preview === "artifact-current" ? "current" : preview === "artifact-conflict" ? "conflict" : "updated");
    const [intent, setIntent] = useState("");
    const [feedback, setFeedback] = useState(false);
    const [note, setNote] = useState("");
    const [requestChange, setRequestChange] = useState(false);
    const [notice, setNotice] = useState("");
    const [decided, setDecided] = useState(false);
    const [changesRequested, setChangesRequested] = useState(false);
    const [refreshed, setRefreshed] = useState(false);
    const owner = !["teammate", "public"].includes(new URLSearchParams(window.QL_PREVIEW_QUERY ?? location.search).get("as"));
    const busy = status === "reconciling";
    const ready = status === "current" || status === "updated";
    const agent = QL.agentNameOf(app.s.externalAgent || "codex");
    const approve = (pullRequest = false) => {
      if (preview === "stale-review" && !refreshed) {
        setRefreshed(true);
        setNotice("");
        return;
      }
      setDecided(true);
      setFeedback(false);
      setNotice(pullRequest ? "Prototype: approval and pull-request assistance explicitly selected. Nothing is pushed or actually recorded." : "Prototype: approval selected for the current Review. The agent stays where it is; nothing is pushed or actually recorded.");
    };
    const word = busy ? "Reconciling newer changes" : status === "current" ? "Already current" : status === "conflict" ? "Needs your intent" : "Updated by the agent";
    return <section className="rf-review-actions" id="review-artifact-actions" data-screen-label="Review actions and artifact updates">
      {owner ? <>
        <fieldset className="ir-plan-approval rf-owner-approval" aria-label="Review actions"><div className="rf-approval-copy"><b>{decided ? changesRequested ? "Changes requested" : "Approval selected" : busy ? "The agent is finishing the artifact update" : status === "conflict" ? "One design choice needs your answer" : refreshed ? "Review changed · read before approving" : "Ready for your approval"}</b><p>{decided ? changesRequested ? "The agent has your requested changes. This Review is not approved." : "Your approval choice is selected in this preview. The agent stays where it is." : outside ? agent + " continues outside the App. You can approve or give feedback here without moving it." : "Your approval applies to the current Review and the work disclosed below."}</p></div><div className="ir-plan-approve-group rf-approval-buttons"><Btn pri disabled={!ready || decided} onClick={() => approve()}>{refreshed ? "Approve current Review" : "Approve"}</Btn><Btn disabled={decided} onClick={() => setFeedback(!feedback)}>Give feedback</Btn><details className="rf-approval-more" onKeyDown={(event) => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); event.stopPropagation(); } }}><summary aria-label="More approval options"><Icon name="chevron-down" size={14}/></summary><div className="rf-more-menu"><button type="button" disabled={!ready || decided} onClick={(event) => { approve(true); event.currentTarget.closest("details").open = false; }}>Approve and open a pull request</button></div></details>{status === "conflict" ? <a className="lnk rf-intent-jump" href="#review-layout-choice" onClick={(event) => { event.preventDefault(); const question = document.getElementById("review-layout-choice"); question?.scrollIntoView({ block: "center" }); question?.focus({ preventScroll: true }); }}>Answer the design choice</a> : null}</div></fieldset>
        {refreshed && !decided ? <p className="rf-review-refresh" role="alert">The launch check now includes WSL. Your Viewed marks and feedback are kept. Read the highlighted disclosure below, then approve the current Review. Nothing is approved yet.</p> : null}
        <details className="rf-unverified" open><summary><b>3 items remain unverified</b><span>Approval accepts the uncertainty disclosed here</span></summary><ul><li><b>Offline retry</b><span>Not checked · the staging service was unavailable.</span></li><li className={refreshed ? "rf-updated-disclosure" : undefined}><b>{refreshed ? "Windows and WSL launch timing" : "Windows launch timing"}</b><span>{refreshed ? "Updated since you opened Review · neither runner was available. This check is still unverified." : "Not run · this machine had no Windows runner."}</span></li><li><b>Terminal diagram readability</b><span>Not verified by a person. It stays unverified if you approve.</span></li></ul></details>
        {feedback ? <form className="rf-approval-feedback" onSubmit={(event) => { event.preventDefault(); if (requestChange) { setDecided(true); setChangesRequested(true); } setNotice(requestChange ? "Prototype: changes requested from the agent; no approval is recorded." : "Prototype: feedback queued for the agent; approval remains a separate choice."); setFeedback(false); }}><label htmlFor="rf-review-feedback">Feedback for the agent</label><textarea id="rf-review-feedback" rows={3} value={note} onChange={(event) => setNote(event.target.value)} autoFocus/><label className="rf-feedback-change"><input type="checkbox" checked={requestChange} onChange={(event) => setRequestChange(event.target.checked)}/>Request changes before approval</label><div><Btn sm type="button" onClick={() => setFeedback(false)}>Cancel</Btn><Btn sm type="submit" pri disabled={!note.trim()}>{requestChange ? "Request changes" : "Send feedback"}</Btn></div></form> : null}
        {notice ? <p role="status" className="rf-approval-notice">{notice}</p> : null}
      </> : <p className="rf-nonowner" role="status">Workflow approval belongs to the task owner. Your teammate review and public-link feedback do not approve this task.</p>}
      <details className="rf-artifact-updates" open>
        <summary><Icon name="chevron-right" size={13}/><b>Artifact updates</b><span>{owner ? "Prepared by your agent · part of this Review" : "Prepared by the task’s agent · part of this Review"}</span></summary>
        <div className="rf-artifact-list">
          <article className="rf-artifact-row" aria-label="App Model update"><header><Icon name={busy ? "clock" : status === "conflict" ? "message-square" : "check"} size={15}/><div><b>App Model</b><span>Review workspace and its shared controls</span></div><strong className={busy || status === "conflict" ? "rf-sync-wait" : ""} role="status">{word}</strong></header>
            <p>{busy ? "The draft is older than the current artifact. The agent is preserving the newer fixes while applying this task’s changes. You can continue reading." : status === "current" ? "The current artifact already contains this task’s changes. The agent verified the match and has nothing to replace." : status === "conflict" ? "The supplied instructions ask for two different review layouts. This is a design decision for you; routine file merging stays with the agent." : "The agent started from the current artifact and applied this task’s changes. Newer Review recovery and comment fixes are retained."}</p>
            <details className="rf-artifact-compare"><summary>Compare {status === "current" ? "current versions" : busy ? "current source and draft" : "the artifact update"}</summary>{status === "current" ? <p>Current artifact and task result match at the reviewed revision. No page replacement is needed.</p> : <><div className="rf-artifact-comparison"><section><h3>Current artifact</h3><p>Includes the newer Review recovery fix.</p><pre><code>{"Review changed while it was open.\nRead the current Review, then approve again."}</code></pre></section><section><h3>{busy ? "Older draft" : "Agent’s reconciled update"}</h3><p>{busy ? "Missing the newer recovery wording." : "Keeps the fix and adds this task’s view controls."}</p><pre><code>{busy ? "Your changes are ready.\nApprove the change." : "Diff · Full file\nSource · Rendered\nRead the current Review, then approve again."}</code></pre></section></div><p className="rf-compare-note">Illustrative excerpts. The production comparison uses the exact current and candidate revisions, including their shared files.</p></>}</details>
            {status === "conflict" ? <fieldset className="rf-intent" id="review-layout-choice" tabIndex={-1}><legend>Which review layout should this task keep?</legend><p>One instruction keeps the code review full-window; another keeps the Agent sidebar visible.</p>{["Keep the full-window code review", "Keep the Agent sidebar visible"].map((option) => <label key={option}><input type="radio" name="review-intent" checked={intent === option} onChange={() => setIntent(option)}/><span>{option}</span></label>)}<Btn sm disabled={!intent} onClick={() => { setStatus("reconciling"); app.toast("Prototype: your choice goes to the agent as a visible amendment; no approval is recorded."); }}>Send this choice to the agent</Btn></fieldset> : null}
          </article>
          <article className="rf-artifact-row" aria-label="Workflow Model update"><header><Icon name="check" size={15}/><div><b>Workflow Model</b><span>Review instructions and approval boundaries</span></div><strong>Already current</strong></header><p>The model matches the built workflow. {owner ? "This update needs no action from you." : "This update needs no action from the task owner."}</p></article>
        </div>
        <p className="rf-artifact-help">The agent updates and verifies artifacts before the final Review. Compare them here; {owner ? "your final approval" : "the task owner’s final approval"} covers the complete change.</p>
      </details>
      <p className="rf-proposal-caption">App Model proposal · synchronization and choices are illustrative; nothing is sent or approved.</p>
    </section>;
  }
  QL.ReviewFilesWorkspace=ReviewFilesWorkspace;
  QL.reviewFilesSummary = () => rows.filter((row) => (window.__rwFilesViewed || [TEST]).includes(row[0])).length + " of " + rows.length;
  QL.ReviewFilesArtifactUpdates = ReviewFilesArtifactUpdates;
  QL.ReviewFilesReview = function ({ app }) {
    const { Page, Gist, SFold } = QL.StepPageParts;
    return <Page step="review"><Gist app={app} title="Review the change" meta={QL.data.task.title + " · 3 items unverified"} summary="The code and artifact updates are part of the same final Review."/><div className="rw-entry rv rf-code-summary"><div><b>The code · {QL.reviewFilesSummary()} files viewed</b><span>Viewed is your reading progress; final approval is a separate decision.</span></div><Btn sm icon="file-code" onClick={() => QL.openWorkspace(app)}>Review the code</Btn></div><ReviewFilesArtifactUpdates app={app} outside={app.s.taskWhere === "terminal"}/><div className="sp-folds"><SFold id="review-files-evidence" title="Changed files in this preview" n="4 complete fixtures" line="Diff, full source, comments and rendered Markdown"><ul className="rf-evidence-files">{rows.map((row) => <li key={row[0]}><button type="button" className="lnk" onClick={() => QL.openWorkspace(app, row[0])}><code>{row[0]}</code></button></li>)}</ul><p className="dim">This is the focused App Model proposal. The production Review retains its actual walkthrough, checks and evidence; these four files are illustrative, not a verification result.</p></SFold></div></Page>;
  };
  if (window.QL_REVIEW_FILES_PROPOSAL) QL.ReviewWorkspace = ReviewFilesWorkspace;
})();
