import { Database } from "bun:sqlite"
import { afterEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkoutIdOf } from "../../src/core/factory-runtime/paths.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { stopsOfRun } from "../../src/core/stop/stops.ts"
import type { StopView } from "../../src/core/stop/types.ts"
import { resolveTaskLaunch } from "../../src/core/task/factory-start.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import type { TaskDetail } from "../../src/server/api-types.ts"
import { askedApprovals, placeFactory, recordedOutput } from "./factory-run.ts"
import { pageCosts, usageBetween } from "./page-cost.ts"
import {
  inspectPage,
  observeJudge,
  pageProblems,
  readPage,
  renderResult,
  reportLocation,
} from "./page-evidence.ts"
import { changeTarget, checkReturn, type ReturnTrip, sendComments } from "./page-feedback.ts"
import {
  makeReviewBranch,
  migrationFactory,
  prepareSmallProject,
  proposedShipping,
  reviewFoundBoundary,
} from "./page-fixtures.ts"
import { PageJourney } from "./page-journey.ts"
import { reviewerBegan, versionAtJudge } from "./page-judge.ts"
import { releaseTaskFixture } from "./task-fixture.ts"

const roots: string[] = []
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "ql-page-"))
  roots.push(root)
  const repo = join(root, "repo")
  mkdirSync(repo)
  const ctx = realCtx({
    cwd: repo,
    env: {
      HOME: root,
      QUALITYLAYER_HOME: join(root, "state"),
      QUALITYLAYER_NO_BROWSER: "1",
      PATH: process.env.PATH,
    },
  })
  const pin = async (factoryId: string) =>
    (await resolveTaskLaunch(ctx, { root: repo, id: `repo-${checkoutIdOf(repo)}` }, { factoryId }))
      .factoryRun
  return { root, repo, ctx, pin }
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

test("headings and one empty proof section come from HTML, never a format list or script", () => {
  const html =
    '<script>"<h2>Ignore</h2>"</script><h1>A &amp; B</h1><h3>Über <em>uns</em></h3><section id="proof" data-ql-proof>  </section>'
  expect(inspectPage(html)).toEqual({
    sections: ["A & B", "Über uns"],
    emptyProof: true,
    bytes: Buffer.byteLength(html),
  })
  for (const bad of ["", html + html, html.replace(">  </section>", "><b>Passed</b></section>")])
    expect(inspectPage(bad).emptyProof).toBe(false)
})
const clean = { ok: true, verification: "source and render", valid: true, findings: [] }
test("a successful source check without a render cannot prove a clean page", () => {
  expect(renderResult(0, JSON.stringify(clean), "").clean).toBe(true)
  for (const change of [
    { verification: "source" },
    { valid: false },
    { findings: [{ rule: "broken" }] },
    { ok: false },
  ])
    expect(renderResult(0, JSON.stringify({ ...clean, ...change }), "").clean).toBe(false)
  expect(renderResult(1, "", "unavailable").clean).toBe(false)
})

test("the observed binary records only actual verify judge invocations inside the stage", () => {
  const { root } = fixture()
  const env = { PATH: process.env.PATH ?? "" }
  const installed = join(root, "home/.qualitylayer/bin")
  mkdirSync(installed, { recursive: true })
  const side = join(installed, "qualitylayer")
  writeFileSync(side, "original")
  const judge = observeJudge(root, "/usr/bin/true", env)
  const call = (...args: string[]) =>
    Bun.spawnSync([join(root, "observed/qualitylayer"), ...args], { env })
  expect(call("status", "verify judge").exitCode).toBe(0)
  expect(judge(0)).toBeNull()
  expect(Bun.spawnSync([side, "verify", "judge", "--json"], { env }).exitCode).toBe(0)
  expect(judge(0)?.at).toBeGreaterThan(0)
  expect(call("verify", "judge", "--json").exitCode).toBe(0)
  expect(judge(0)?.at).toBeGreaterThan(0)
  expect(judge(Date.now() + 1)).toBeNull()
})

test("the first judge saw a real page even if the agent later redrew it", async () => {
  const { root, repo, ctx } = fixture()
  const dir = join(repo, "docs/plans/test/artifacts")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "page-verify.html")
  const original = "<main>First version</main>"
  writeFileSync(file, original)
  const judge = observeJudge(root, "/usr/bin/true", { PATH: process.env.PATH ?? "" }, repo)
  await Bun.sleep(10)
  const call = () =>
    Bun.spawnSync([join(root, "observed/qualitylayer"), "verify", "judge"], { cwd: repo }).exitCode
  expect(call()).toBe(0)
  writeFileSync(file, "<main>Redrawn</main>")
  expect(call()).toBe(0)
  const first = judge(0, "test", "verify")
  if (!first?.page) throw new Error("Missing first page")
  const task = { slug: "test", runtimeDir: join(root, "runtime") } as Task
  expect(await versionAtJudge(ctx, task, "verify", first, 0)).toBeNull()
  mkdirSync(join(task.runtimeDir, "stop-pages"), { recursive: true })
  writeFileSync(
    join(task.runtimeDir, "stop-pages", `page-verify.shown-${first.page.digest}.html`),
    original,
  )
  expect(await versionAtJudge(ctx, task, "verify", first, 0)).toBe(original)
  expect(await versionAtJudge(ctx, task, "verify", first, first.at)).toBeNull()
  expect(judge(0, "other", "verify")?.page).toBeUndefined()
})

test("asking for the brief starts no reviewer: the page has to stand by its first report", async () => {
  const { root, repo, ctx } = fixture()
  const env = { PATH: process.env.PATH ?? "" }
  // The program answers with exit 0 whatever it found, as the real one does.
  const program = join(root, "program")
  const answers = (reply: string) =>
    writeFileSync(program, `#!/bin/sh\ncat <<'END'\n${reply}\nEND\n`, { mode: 0o755 })
  const judge = observeJudge(root, program, env)
  const call = (...args: string[]) => {
    const ran = Bun.spawnSync([join(root, "observed/qualitylayer"), ...args], { env })
    expect(ran.exitCode).toBe(0)
    return ran.stdout.toString()
  }
  const stood = () => judge(0, "test", "verify")?.checks?.length
  const pages = join(repo, "docs/plans/test/artifacts")
  mkdirSync(pages, { recursive: true })
  for (const page of ["page-verify.html", "page-plan.html"])
    writeFileSync(join(pages, page), "<main>Stub</main>")
  answers(JSON.stringify({ ok: true, valid: false, pages: [{ valid: true }], findings: [{}] }))
  call("verify", "judge")
  // A page the check has findings on does not stand yet.
  expect(call("artifact", "check", "page-verify", "--json")).toContain('"valid":false')
  expect(stood()).toBe(0)
  answers(JSON.stringify({ ok: true, valid: true, findings: [] }))
  call("artifact", "check", "page-plan", "--json")
  expect(stood()).toBe(0)
  call("artifact", "check", "page-verify", "--json")
  expect(stood()).toBe(1)
  answers("page: page-verify.html\nvalid: true")
  call("artifact", "check", "page-verify")
  const read = judge(0, "test", "verify")
  if (!read) throw new Error("Missing judge")
  expect(read.checks).toHaveLength(2)
  expect(judge(0, "another-task", "verify")?.checks).toEqual([])
  const refused = fixture()
  const other = observeJudge(refused.root, "/usr/bin/false", env)
  for (const args of [
    ["verify", "judge"],
    ["artifact", "check", "page-verify"],
  ])
    expect(Bun.spawnSync([join(refused.root, "observed/qualitylayer"), ...args]).exitCode).toBe(1)
  expect(other(0, "test", "verify")?.checks).toEqual([])
  const task = { runtimeDir: join(root, "runtime") }
  mkdirSync(task.runtimeDir, { recursive: true })
  expect(await reviewerBegan(ctx, task, read.at)).toBeNull()
  const sets = [
    { role: "judge", stage: "verify", started: read.at - 5000, ended: read.at - 4000 },
    { role: "security", stage: "verify", started: read.at + 1000, ended: read.at + 2000 },
    { role: "judge", stage: "verify", started: read.at + 3000, ended: read.at + 4000 },
  ]
  writeFileSync(join(task.runtimeDir, "helper-sets.json"), JSON.stringify(sets))
  expect(await reviewerBegan(ctx, task, read.at)).toBe(read.at + 3000)
})

test("page timing isolates the observed creation and check and leaves unpriced usage unknown", async () => {
  const { root, ctx } = fixture()
  const env = { PATH: process.env.PATH ?? "" }
  observeJudge(root, "/usr/bin/true", env)
  const start = Date.now() - 1
  for (const action of ["new", "check"]) {
    const cmd = Bun.spawnSync(
      [join(root, "observed/qualitylayer"), "artifact", action, "page-plan"],
      { env },
    )
    expect(cmd.exitCode).toBe(0)
  }
  const end = Date.now() + 1
  const sample = {
    name: "page-plan",
    stageStartedAt: start,
    drawnAt: end,
    observedAt: end,
    folder: "01",
  }
  const [first, second] = await pageCosts(ctx, root, "codex", [
    sample,
    { ...sample, stageStartedAt: end + 1000 },
  ] as Parameters<typeof pageCosts>[3])
  expect(first?.newToCheck).toEqual({ minutes: expect.any(Number), calls: null, usd: null })
  expect(second?.newToCheck).toBeNull()
  expect(second?.stageToFile).toBeNull()
  const tokens = { input: 100, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 }
  const calls = [0, 1, 59999, 60002].map((at) => ({ at, model: "unpriced", tokens }))
  expect(usageBetween(calls, 1, 60001)).toEqual({ minutes: 1, calls: 2, usd: null })
})

test("only the exact Markdown kept by a factory stage counts as its output", () => {
  const { repo } = fixture()
  const file = join(repo, "reproduce.md")
  const run = {
    attempts: [{ surface: "stage", output: "red output" }],
  } as unknown as ResolvedFactoryRun
  writeFileSync(file, "red output\n")
  expect(recordedOutput(run, file)).toBe(true)
  expect(recordedOutput(null, file)).toBe(false)
  writeFileSync(file, "red output and other notes")
  expect(recordedOutput(run, file)).toBe(false)
})

test("the four factory graphs select their actual final edge, including the review's own gate", async () => {
  const { pin, root, repo } = fixture()
  const migration = migrationFactory(root)
  placeFactory(repo, migration)
  for (const [id, target, stops] of [
    ["ql/standard", "verify", ["plan", "verify"]],
    ["ql/bugfix", "fix", ["reproduce", "root-cause", "verify"]],
    [migration.id, "implement", ["plan", "verify"]],
    ["ql/pr-review-triage", "findings", ["findings"]],
  ] as const) {
    const run = await pin(id)
    const list = stopsOfRun(run)
    expect(list.map((s) => s.id)).toEqual([...stops])
    expect(changeTarget(run, list.at(-1)?.id ?? "", "final")).toBe(target)
    if (id === migration.id)
      expect(run.pinnedSpec.suites.migration?.steps[0]).toMatchObject({
        with: { up: "bun migrations/up.ts", down: "bun migrations/down.ts" },
      })
    if (target === "findings") expect(askedApprovals(run, ["01-plan.md", "final"])).toEqual([])
  }
})
test("a redraw requires a later visit through the requested stage and a different digest", () => {
  const trip = { attempt: "v1", stop: "verify", expectedStage: "fix", digest: "one" } as ReturnTrip
  const attempts = [
    {
      attemptId: "v1",
      stageId: "verify",
      transitionTaken: { fact: "gate.changes-requested", to: "fix" },
    },
    { attemptId: "f1", stageId: "fix" },
    { attemptId: "v2", stageId: "verify" },
  ]
  const run = { attempts, executingAttemptId: "v2" } as unknown as ResolvedFactoryRun
  expect(checkReturn(run, trip, "two").stage).toBe("fix")
  for (const digest of [null, "one"])
    expect(() => checkReturn(run, trip, digest)).toThrow("redrawn")
  expect(() => checkReturn({ ...run, executingAttemptId: "v1" }, trip, "two")).toThrow()
  attempts.splice(1, 1)
  expect(() => checkReturn(run, trip, "two")).toThrow("fix")
})

test("the two drafts bind the page spot and the actual added line, preserving existing drafts", async () => {
  const file = "src/shipping.ts",
    stamp = "1234567890abcdef"
  const calls: string[] = []
  const result = await sendComments(
    async (path, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"))
      if (path.endsWith("/walkthrough"))
        return Response.json({
          walkthrough: {
            slices: [],
            decided: [],
            fixes: [],
            untraced: [{ path: file, stamp: "inventory", parts: [{ stamp }] }],
          },
        })
      if (path.includes("/changes/file?")) {
        expect(path).toContain("revision=inventory")
        return Response.json({
          revision: "inventory",
          diff: 'diff --git "a/src/shipping.ts" "b/src/shipping.ts"\n--- "a/src/shipping.ts"\n+++ "b/src/shipping.ts"\n@@ -3,1 +3,2 @@\n same\n+  return subtotal > FREE_FROM\n',
        })
      }
      calls.push(String(init?.method))
      if (path.includes("/artifacts/"))
        return Response.json({
          comment: { id: "page", doc: "artifacts/page-findings.html", ...body },
        })
      expect(body.comments).toHaveLength(2)
      return Response.json({ comments: [{ ...body.comments[1], id: "line", doc: "final" }] })
    },
    "p~t",
    [{ id: "previous", doc: "final", quote: "", remark: "previous", created: 1 }],
    "artifacts/page-findings.html",
    { x: 1, y: 2 },
    "Add an example",
  )
  expect(calls).toEqual(["POST", "PUT"])
  expect(result.codeComment.anchor).toEqual({ file, line: 4, side: "new", stamp })
  expect(result.pageComment.spot).toEqual({ x: 1, y: 2 })
})

test("a review holds its line at Findings on the reviewed range and uses the new hunk coordinates", async () => {
  const file = "src/shipping.ts"
  const result = await sendComments(
    async (path, init) => {
      const body = JSON.parse(String(init?.body ?? "{}"))
      if (path.endsWith("/walkthrough"))
        return Response.json({
          walkthrough: {
            changeScope: { range: "branch" },
            slices: [],
            decided: [{ path: file, stamp: "current" }],
            fixes: [],
          },
        })
      if (path.includes("/changes/file?")) {
        expect(path).toContain("checked=branch")
        expect(path).toContain("revision=current")
        return Response.json({
          revision: "current",
          diff: "diff --git a/src/shipping.ts b/src/shipping.ts\n--- a/src/shipping.ts\n+++ b/src/shipping.ts\n@@ -1 +1 @@\n-old\n+const threshold=5000\n@@ -20 +21 @@\n-old\n+return cents>threshold\n",
        })
      }
      if (path.includes("/artifacts/"))
        return Response.json({
          comment: { id: "page", doc: "artifacts/page-findings.html", ...body },
        })
      expect(path).toEndWith("/comments/build")
      expect(body).toMatchObject({
        hold: true,
        id: file,
        line: 21,
        quote: "return cents>threshold",
      })
      return Response.json({
        comment: { id: "line", stop: "findings", build: body, remark: body.remark },
      })
    },
    "p~t",
    [],
    "artifacts/page-findings.html",
    { x: 1, y: 2 },
    "Summarize",
    "findings",
  )
  expect(result.codeComment.id).toBe("line")
})

test("fixtures start with seeded contacts, a paid total and a branch that gets the threshold wrong", async () => {
  const { repo } = fixture()
  prepareSmallProject(repo, "migration")
  const db = new Database(join(repo, "contacts.sqlite"), { readonly: true })
  try {
    expect(db.query("SELECT count(*) FROM contacts").values()).toEqual([[5]])
  } finally {
    db.close()
  }
  const backend = fixture().repo
  prepareSmallProject(backend, "backend")
  const { invoices } = await import(join(backend, "src/api.ts"))
  expect(
    invoices.filter((r: { paid: boolean }) => r.paid).map((r: { cents: number }) => r.cents),
  ).toEqual([500, 250])
  const review = fixture().repo
  prepareSmallProject(review, "review")
  expect(readFileSync(join(review, "src/shipping.ts"), "utf8")).toContain(">= 5000")
  const commands: string[][] = []
  await makeReviewBranch(review, async (args) => {
    commands.push(args)
  })
  expect(commands.map((a) => a[0])).toEqual(["switch", "commit", "switch"])
  expect(reviewFoundBoundary("src/shipping.ts:4 5000 cents must ship for free")).toBe(true)
  expect(reviewFoundBoundary("src/shipping.ts:3 5000 cents must ship for free")).toBe(false)
  expect(proposedShipping.split("\n")[3]).toContain("> FREE_FROM")
  expect(releaseTaskFixture({ kind: "feature", fixture: "bug" }).bugfixOracle).toBe(true)
  expect(releaseTaskFixture({ kind: "feature", fixture: "ui" }).fixture).toBe("reference-ui")
})

test("headless stop capture keeps both themes, packed folder page, and document fallback", async () => {
  const { repo, ctx, root, pin } = fixture()
  const folder = join(repo, "artifacts/page-findings")
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, "index.html"),
    "<html><body><h1>Shipping</h1><section data-ql-proof></section></body></html>",
  )
  const raw = await readStopPage(ctx, { dir: repo }, "findings")
  if (!raw) throw new Error("Missing test page")
  const task = { slug: "t", dir: repo, runtimeDir: join(root, "runtime") } as Task
  const stop = {
    id: "findings",
    gate: "final",
    surface: "stage",
    planned: false,
    built: false,
    ask: null,
  } as const
  const view: StopView = {
    state: "open",
    stop: "findings",
    gate: "final",
    ask: null,
    facts: {
      words: "1 of 1 proven",
      points: { total: 1, proven: 1, failed: 0, yours: 0 },
      checks: null,
      red: [],
      notRun: [],
      moved: false,
    },
    proof: [
      {
        title: "Shipping",
        point: 1,
        state: "proven",
        words: "Proven",
        label: "Test",
        how: "Test the threshold",
        evidence: [],
      },
    ],
    page: {
      ...raw,
      revision: raw.digest,
      older: null,
      changedSinceApproval: false,
      compare: false,
    },
  }
  let proof = "<section data-ql-proof hidden></section>"
  let fallback = false
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      if (new URL(req.url).pathname === "/api/pair") return Response.json({ code: "test" })
      return new Response(
        `<body><main class="stage-frame" data-stage="findings">${fallback ? '<article data-testid="stop-document">Plain</article>' : `<div data-testid="stop-page"><div class="stop-frame"><iframe title="Test, findings" srcdoc="<h1>Shipping</h1>${proof}"></iframe></div></div>`}
   <button data-testid="code-tab">Code 1</button>
   <span data-testid="task-facts"><span class="tb-ruler"><button data-fact="stop-points"><b>1 of 1</b><span>proven</span></button></span></span>
   <ol data-testid="proof-rows"><li><button class="stop-proof-row" data-state="proven"><span class="stop-proof-end">Proven</span></button></li></ol>
   </main><script>const media=matchMedia("(prefers-color-scheme: dark)");function apply(){document.documentElement.classList.toggle("dark",media.matches);const f=document.querySelector("iframe");if(f)f.dataset.theme=media.matches?"dark":"light"}apply();media.onchange=apply</script></body>`,
        { headers: { "Content-Type": "text/html" } },
      )
    },
  })
  try {
    const location = reportLocation(join(root, "report"))
    const rec = {
      ctx,
      location,
      app: { base: server.url.origin, token: "fixture" },
      check: async () => ({ code: 0, out: JSON.stringify(clean), err: "" }),
      judge: () => null,
    }
    const attempt = { startedAt: raw.drawnAt - 60000, visit: 1, attemptId: "first" }
    const { report, spot } = await readPage(rec, task, "p~t", view, stop, attempt, 1)
    expect(report.problems).toEqual([])
    expect(report.minutesToPage).toBe(1)
    expect(spot?.target?.text).toBe("Shipping")
    expect(report.copy).toBe("page-findings.html")
    expect(readFileSync(join(location.dir, report.folder, report.copy ?? ""), "utf8")).toContain(
      "Shipping",
    )
    for (const name of ["light.png", "dark.png"])
      expect(readFileSync(join(location.dir, report.folder, name)).readUInt32BE(16)).toBe(1440)
    expect(pageProblems({ ...report, decision: "approved", approvalDigest: raw.digest })).toEqual(
      [],
    )
    expect(pageProblems({ ...report, decision: "approved", approvalDigest: "other" })).toHaveLength(
      1,
    )
    if (!view.facts) throw new Error("Missing test facts")
    expect(
      pageProblems({
        ...report,
        decision: "approved",
        approvalDigest: raw.digest,
        facts: {
          ...view.facts,
          moved: true,
          points: { total: 7, proven: 4, failed: 0, yours: 0 },
        },
      }),
    ).toEqual([
      "page-findings: code changed since the recorded pass",
      "page-findings: 4 of 7 points proven",
    ])
    const run = await pin("ql/pr-review-triage")
    const first = {
      ...attempt,
      stageId: "findings",
      gates: [{ gateId: "final", state: "approved", decidedBy: "app" }],
    }
    const decided = { ...run, attempts: [first] } as unknown as ResolvedFactoryRun
    mkdirSync(task.runtimeDir)
    writeFileSync(
      join(task.runtimeDir, "stop-pages.json"),
      JSON.stringify({ findings: { approved: { digest: raw.digest } } }),
    )
    const journey = new PageJourney(
      rec,
      async () => Response.error(),
      async () => ({ owned: task, task: { factoryRun: decided } as TaskDetail }),
    )
    journey.pages.push(report)
    await journey.after("p~t", "approved")
    expect(journey.pages[0]?.approvalDigest).toBe(raw.digest)
    expect(journey.problems(decided)).toEqual([])
    for (proof of [
      "<h2>How we prove it</h2>",
      "<section data-ql-proof><table><tr data-ql-proof=1><td>Shipping</td></tr></table></section>",
    ]) {
      const bad = await readPage(
        rec,
        task,
        "p~t",
        view,
        stop,
        attempt,
        proof.startsWith("<h") ? 3 : 4,
      )
      expect(bad.report.problems).toEqual(["Proof inside light frame", "Proof inside dark frame"])
    }
    fallback = true
    rmSync(folder, { recursive: true })
    const missing = await readPage(rec, task, "p~t", { ...view, page: null }, stop, attempt, 2)
    expect(missing.report.fallbackReason).toBe("missing artifact")
    expect(missing.report.screenshots).toHaveLength(2)
    expect(pageProblems(missing.report).length).toBeGreaterThan(0)
  } finally {
    server.stop(true)
  }
})

test("Antigravity accepts the standalone send-back flag with an isolated home and cleans up a failed setup", () => {
  const { root } = fixture()
  const scratch = join(root, "scratch")
  mkdirSync(scratch)
  const missing = join(root, "missing-candidate")
  const result = Bun.spawnSync(
    [
      process.execPath,
      join(import.meta.dir, "run-agent.ts"),
      "--agent",
      "antigravity",
      "--factory",
      "standard",
      "--fixture",
      "backend",
      "--send-back",
      "--report",
      join(root, "evidence"),
      "--binary",
      missing,
    ],
    {
      env: {
        PATH: "",
        HOME: root,
        TMPDIR: scratch,
        QUALITYLAYER_HOME: join(root, "state"),
        QUALITYLAYER_NO_BROWSER: "1",
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  expect(result.exitCode).not.toBe(0)
  expect(result.stderr.toString()).toContain("missing-candidate")
  expect([
    ...new Bun.Glob("qualitylayer-gate-*").scanSync({ cwd: scratch, onlyFiles: false }),
  ]).toEqual([])
})
