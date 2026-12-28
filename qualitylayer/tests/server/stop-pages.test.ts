// A stop's page through its life: seen by the commands, approved with the Plan, served with the proof
// rows filled in, older than the code once the code moves, and compared with what the person read.
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { ARTIFACT_FILE_MAX_BYTES } from "../../src/core/artifact/format.ts"
import { listArtifacts } from "../../src/core/artifact/store.ts"
import { dueArtifactChecks, pendingArtifactChecks } from "../../src/core/artifact-check.ts"
import { readerPackage } from "../../src/core/build-package.ts"
import { keepCodeHealth } from "../../src/core/code-health-record.ts"
import type { ScanResult } from "../../src/core/code-quality/scanners/scan.ts"
import { keepVerifyScans } from "../../src/core/code-quality/scanners/task-scans.ts"
import { readConfig, writeConfig } from "../../src/core/config.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { amendPlan } from "../../src/core/gate/amend.ts"
import { draftPlan } from "../../src/core/gate/draft.ts"
import { open, readGate, record } from "../../src/core/gate/gate.ts"
import { approvalCurrent, documentRevision } from "../../src/core/gate/revision.ts"
import { compass } from "../../src/core/next/compass.ts"
import { verifyVerbCmd } from "../../src/core/next.ts"
import { planReviewDigest } from "../../src/core/review/plan-input.ts"
import { retainEvidenceRows } from "../../src/core/review/screens-retention.ts"
import { recordEvidence } from "../../src/core/review/screens-store.ts"
import { screenSurfaces } from "../../src/core/review/screens-surfaces.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { carryStamp, stampStopPage } from "../../src/core/stop/record.ts"
import { finalStop } from "../../src/core/stop/stops.ts"
import { advance } from "../../src/core/task/machine.ts"
import { patchReadme, type Task } from "../../src/core/task/store.ts"
import { codeHealthLane } from "../../src/core/verify-code-health.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { taskArtifacts } from "../../src/server/artifacts-list.ts"
import { artifactPage } from "../../src/server/artifacts-locate.ts"
import { artifactRevisionPage } from "../../src/server/artifacts-workspace.ts"
import { PNG } from "../helpers/images.ts"
import {
  approve,
  cleanWorlds,
  draw,
  HTML,
  planned,
  unwrap,
  viewOf,
  type World,
  world,
} from "../helpers/stopWorld.ts"

afterEach(cleanWorlds)

const scan = (
  kind: ScanResult["kind"],
  scanner: ScanResult["scanner"],
  state: ScanResult["state"],
) =>
  ({
    ...{
      kind,
      scanner,
      state,
      name: scanner,
      version: "1",
      scanned: 0,
      findings: [],
      elapsedMs: 0,
    },
    notChecked: state === "not_checked" ? [{ reason: `${scanner} is not installed` }] : [],
  }) satisfies ScanResult

describe("the Plan's page", () => {
  test("a missing page holds nothing: the draft and the gate name the file once more", async () => {
    const w = await world()
    const { task } = await planned(w)
    const drafted = unwrap(await draftPlan(w.ctx, task))
    const warning = drafted.warnings.find(({ rule }) => rule === "page-missing")
    expect(warning?.fix_hint).toContain("artifacts/page-plan.html")
    const opened = unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    expect(opened.page?.do).toContain("draw `artifacts/page-plan.html`")
    const view = await viewOf(w.ctx, await w.load(task.slug), "plan")
    expect(view).toMatchObject({ state: "open", gate: "plan", page: null, facts: null })
    expect(view.ask).toStartWith("Review what will be built")
    expect(view.proof.map((row) => [row.point, row.state, row.label])).toEqual([
      [1, "planned", "Check"],
      [2, "planned", "Check"],
    ])
    expect(unwrap(await compass(w.ctx)).page?.file).toBe("artifacts/page-plan.html")

    // Drawn after an approval that had none, it changes nothing about what was approved.
    const approved = await approve(w, task.slug)
    const before = await documentRevision(w.ctx, approved, "01-plan.md")
    await draw(approved, "plan", HTML("Late"))
    expect(await documentRevision(w.ctx, approved, "01-plan.md")).toBe(before)
    expect(await approvalCurrent(w.ctx, approved, "01-plan.md")).toBe(true)
    expect((await viewOf(w.ctx, approved, "plan")).page?.changedSinceApproval).toBe(true)
  })

  test("one approval covers it, only the person changes it, and another computer without it is no change", async () => {
    const w = await world()
    const { task, plan, id } = await planned(w)
    const without = await documentRevision(w.ctx, task, "01-plan.md")
    const file = await draw(task, "plan", HTML("One version"))
    expect(await documentRevision(w.ctx, task, "01-plan.md")).not.toBe(without)
    const drafted = unwrap(await draftPlan(w.ctx, task))
    expect(drafted.warnings.map(({ rule }) => rule)).not.toContain("page-missing")
    const approved = await approve(w, task.slug)
    expect(approved.stage).toBe("implement")
    expect(await approvalCurrent(w.ctx, approved, "01-plan.md")).toBe(true)
    const fields = parseDoc(await w.ctx.fs.readFile(plan)).frontmatter
    expect(String(fields?.review_page)).toStartWith("artifacts/page-plan.html@")
    expect((await viewOf(w.ctx, approved, "plan")).page).toMatchObject({
      changedSinceApproval: false,
      compare: false,
      older: null,
    })

    // Another stop's page changes nothing here.
    await draw(approved, "verify", HTML("Result"))
    expect(await approvalCurrent(w.ctx, approved, "01-plan.md")).toBe(true)

    await draw(approved, "plan", HTML("Another version"))
    expect(await approvalCurrent(w.ctx, approved, "01-plan.md")).toBe(false)
    expect((await viewOf(w.ctx, approved, "plan")).page).toMatchObject({
      changedSinceApproval: true,
      compare: true,
    })
    const refused = await amendPlan(w.ctx, approved, { by: "agent", note: "nicer page" })
    if (refused.ok) throw new Error("An agent rebound the page")
    expect(refused.error.message).toContain("the page they approved (artifacts/page-plan.html)")
    // The refusal names the approved files, so the agent can put them back.
    const copy = /The page as approved is in (\S+):/.exec(refused.error.message)?.[1]
    expect(await w.ctx.fs.readFile(join(String(copy), "page-plan.html"))).toBe(HTML("One version"))
    const kept = unwrap(
      await artifactRevisionPage(w.ctx, "task", id, "artifacts/page-plan.html", "approved"),
    )
    expect(kept.html).toContain("One version")
    expect(kept.html).toContain("How we prove it")

    unwrap(await amendPlan(w.ctx, approved, { by: "user", note: "the new page" }))
    expect(await approvalCurrent(w.ctx, approved, "01-plan.md")).toBe(true)
    expect((await viewOf(w.ctx, approved, "plan")).page?.changedSinceApproval).toBe(false)

    await rm(file)
    expect(await approvalCurrent(w.ctx, approved, "01-plan.md")).toBe(true)
  })

  test("an approved page that can no longer be shown changed since; only one that is absent did not", async () => {
    const w = await world()
    const { task } = await planned(w)
    const file = await draw(task, "plan", HTML("As agreed"))
    const approved = await approve(w, task.slug)
    const current = () => approvalCurrent(w.ctx, approved, "01-plan.md")
    const scaffold = HTML("").replace("<h1></h1>", "")
    const tooLarge = `${HTML("Large")}${" ".repeat(ARTIFACT_FILE_MAX_BYTES)}`
    for (const unshown of [scaffold, "", tooLarge]) {
      await draw(approved, "plan", unshown)
      expect((await viewOf(w.ctx, approved, "plan")).page).toBeNull()
      expect(await current()).toBe(false)
      const refused = await amendPlan(w.ctx, approved, { by: "agent", note: "steps" })
      if (refused.ok) throw new Error("An agent took the approved page away")
      expect(refused.error.message).toContain("the page they approved (artifacts/page-plan.html)")
      expect(refused.error.message).toContain("The page as approved is in ")
    }
    await rm(file)
    expect(await current()).toBe(true)
    // The person may let it go: the Plan then stands without a page.
    await draw(approved, "plan", scaffold)
    unwrap(await amendPlan(w.ctx, approved, { by: "user", note: "no page" }))
    expect(await current()).toBe(true)
    unwrap(await amendPlan(w.ctx, approved, { by: "agent", note: "steps" }))
  })

  test("sent back, the version the person read is kept to compare with", async () => {
    const w = await world()
    const { task, id } = await planned(w)
    await draw(task, "plan", HTML("First"))
    unwrap(await open(w.ctx, task, "01-plan.md"))
    unwrap(
      await record(w.ctx, await w.load(task.slug), "changes", { by: "cockpit", remark: "Shorter" }),
    )
    expect((await readGate(w.ctx, task))?.page?.file).toBe("artifacts/page-plan.html")
    await draw(task, "plan", HTML("Second"))
    expect((await viewOf(w.ctx, task, "plan")).page?.compare).toBe(true)
    const page = "artifacts/page-plan.html"
    const seen = unwrap(await artifactRevisionPage(w.ctx, "task", id, page, "seen"))
    expect(seen.html).toContain("First")
    expect((await artifactRevisionPage(w.ctx, "task", id, page, "approved")).ok).toBe(false)
  })

  test("the frame gets no rows, its file stays as it is, and it is no design of the task", async () => {
    const w = await world()
    const { task, plan, id } = await planned(w)
    const file = await draw(task, "plan", HTML("Version flag"))
    await draw(task, "layout", HTML("A design that only looks like one"))
    const served = unwrap(await artifactPage(w.ctx, "task", id, "artifacts/page-plan.html"))
    // The App draws the rows under the frame, out of reach of the page's own scripts.
    expect(served.html).not.toContain("<h2>How we prove it")
    expect(served.html).not.toContain("The binary prints its version")
    expect(await w.ctx.fs.readFile(file)).toBe(HTML("Version flag"))
    const listed = unwrap(await taskArtifacts(w.ctx, id)).task.map(({ name }) => name)
    expect(listed).toEqual(["page-layout"])

    expect(await screenSurfaces(w.ctx, { ...task, ui: true })).toEqual([])
    expect(plan).toEndWith("01-plan.md")
  })

  test("Design review reads the page the person approves the Plan on, and only that one", async () => {
    const w = await world()
    const { task, plan } = await planned(w)
    await draw(task, "plan", HTML("Version flag"))
    await draw(task, "verify", HTML("What was built"))
    const text = await w.ctx.fs.readFile(plan)
    const checked = async (designReview: "off" | "always", ui = true) => {
      await writeConfig(w.ctx, { ...(await readConfig(w.ctx)), designReview })
      const { helpers, handles, off } = await dueArtifactChecks(w.ctx, { ...task, ui }, text)
      expect(helpers).toHaveLength(handles.length)
      return { pages: handles.map(({ artifact }) => artifact), off }
    }
    expect(await checked("always")).toEqual({ pages: ["page-plan"], off: undefined })
    expect(await checked("always", false)).toEqual({ pages: [], off: undefined })
    // Off, nobody is told about a review they switched off.
    expect(await checked("off")).toEqual({ pages: [], off: undefined })
    expect(await pendingArtifactChecks(w.ctx, { ...task, ui: true })).toEqual([])
  })

  test("a folder page is one page, and each file beside it counts", async () => {
    const w = await world()
    const { task, id } = await planned(w)
    const dir = join(task.dir, "artifacts/page-plan")
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, "page.css"), "h1{color:rebeccapurple}")
    await writeFile(
      join(dir, "index.html"),
      HTML("Folder").replace("</head>", '<link rel="stylesheet" href="page.css"></head>'),
    )
    const first = await documentRevision(w.ctx, task, "01-plan.md")
    const served = unwrap(await artifactPage(w.ctx, "task", id, "artifacts/page-plan/index.html"))
    expect(served.html).toContain("rebeccapurple")
    await writeFile(join(dir, "page.css"), "h1{color:teal}")
    expect(await documentRevision(w.ctx, task, "01-plan.md")).not.toBe(first)
  })

  test("reviewers read it, without the fonts and pictures inside it", async () => {
    const w = await world()
    const { task } = await planned(w)
    const bare = await planReviewDigest(w.ctx, task)
    const font = `data:font/woff2;base64,${"A".repeat(5000)}`
    await draw(
      task,
      "plan",
      HTML("Claims").replace("</head>", `<style>a{src:url(${font})}</style></head>`),
    )
    expect(await planReviewDigest(w.ctx, task)).not.toBe(bare)
    const { read } = await readerPackage(w.ctx, "secondPlan", task)
    const page = read.find((path) => path.endsWith(".html"))
    const text = await w.ctx.fs.readFile(String(page))
    expect(text).toContain("Claims")
    expect(text).not.toContain("AAAA")
    // The build reads it too; Implement's cards still come from the Plan's text.
    expect((await readerPackage(w.ctx, "coordinator", task)).read.join()).toContain("page-plan")
  })
})

describe("the result's page", () => {
  async function built(w: World, plan?: string) {
    const { task } = await planned(w)
    if (plan !== undefined) await draw(task, "plan", HTML(plan))
    const approved = await approve(w, task.slug)
    const verify = unwrap(await advance(w.ctx, approved, "tasks_complete"))
    await patchReadme(w.ctx, verify, { base: await w.git("rev-parse", "HEAD") })
    await writeFile(join(w.cwd, "app.ts"), "export const one = 2\n")
    return verify
  }
  const older = async (w: World, task: Task) =>
    (await viewOf(w.ctx, task, "verify")).page?.older ?? null
  const later = () => Date.now() + 5000

  test("a later edit of the code makes it old; a commit, a test and a redraw do not", async () => {
    const w = await world()
    const task = await built(w)
    const stop = await finalStop(w.ctx, task)
    if (stop === null) throw new Error("No final stop")
    await draw(task, "verify", HTML("Result"), later())
    expect(await older(w, task)).toBeNull()
    await stampStopPage(w.ctx, task, stop)
    expect(await older(w, task)).toBeNull()
    await w.git("add", "app.ts")
    await w.git("commit", "-qm", "the change")
    expect(await older(w, task)).toBeNull()
    await mkdir(join(w.cwd, "tests"))
    await writeFile(join(w.cwd, "tests/app.test.ts"), "// the reviewer's own\n")
    expect(await older(w, task)).toBeNull()

    await writeFile(join(w.cwd, "app.ts"), "export const one = 3\n")
    expect(await older(w, task)).toEqual(["app.ts"])
    await draw(task, "verify", HTML("Result, redrawn"), later())
    expect(await older(w, task)).toBeNull()

    // One drawn before the last edit is old from the first look at it.
    await draw(task, "verify", HTML("Drawn too early"), Date.now() - 60_000)
    expect(await older(w, task)).toEqual(["app.ts"])
    await stampStopPage(w.ctx, task, stop)
    expect(await older(w, task)).toEqual(["app.ts"])
  })

  test("words changed by hand carry the code stamp of their own version only", async () => {
    const w = await world()
    const task = await built(w)
    const stop = await finalStop(w.ctx, task)
    if (stop === null) throw new Error("No final stop")
    await draw(task, "verify", HTML("Result"), later())
    await stampStopPage(w.ctx, task, stop)
    // Drawn before the last edit, seen by no command, then its words are changed by hand.
    const unseen = async (words: string) => {
      await draw(task, "verify", HTML(words), Date.now() - 60_000)
      const page = await readStopPage(w.ctx, task, "verify")
      if (page === null) throw new Error("No page")
      return page
    }
    const before = await unseen("Drawn too early")
    await draw(task, "verify", HTML("Drawn too early, reworded"), Date.now() - 50_000)
    await carryStamp(w.ctx, task, stop, before)
    expect(await older(w, task)).toEqual(["app.ts"])
  })

  test("shows a recorded picture and no other, and a picture on it is never pruned", async () => {
    const w = await world()
    const task = await built(w)
    const source = { mode: "scripted" as const, kind: "picture" as const, buildRevision: "r" }
    const row = await recordEvidence(w.ctx, task, { run: "first", ...source }, PNG)
    const unknown = "evidence/screen-0123456789abcdef01234567.png"
    const image = (file: string | null) => `<img data-ql-evidence="${file}" alt="">`
    await draw(
      task,
      "verify",
      HTML("Built").replace("</h1>", `</h1>${image(row.file)}${image(unknown)}`),
    )
    const id = `${w.repo.id}~${task.slug}`
    const { html } = unwrap(await artifactPage(w.ctx, "task", id, "artifacts/page-verify.html"))
    expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(1)
    expect(html).toContain("No recorded screenshot")
    const newer = Array.from({ length: 30 }, (_, at) => ({
      ...row,
      run: `run-${at}`,
      file: unknown,
    }))
    const kept = await retainEvidenceRows(w.ctx, task, [row, ...newer] as never, null)
    expect(kept.some((each) => each.file === row.file)).toBe(true)
  })

  test("Verify's reply names the page before the reviewer, who gets both pages", async () => {
    const w = await world()
    const task = await built(w, "Plan")
    const first = unwrap(await verifyVerbCmd(w.ctx, "judge"))
    expect(first).toMatchObject({
      command: "qualitylayer verify --json",
      page: { file: "artifacts/page-verify.html" },
      then_do: "qualitylayer verify judge",
    })
    await draw(task, "verify", HTML("Result"), later())
    expect(unwrap(await verifyVerbCmd(w.ctx, "judge")).page).toBeUndefined()
    const { read } = await readerPackage(w.ctx, "judge", task)
    expect(read.filter((path) => path.endsWith(".html"))).toEqual([
      join(task.dir, "artifacts/page-plan.html"),
      join(task.dir, "artifacts/page-verify.html"),
    ])
  })

  test("the App reads the stops of the task with the facts of its records", async () => {
    const w = await world()
    const task = await built(w)
    await draw(task, "verify", HTML("Result"))
    const detail = unwrap(await taskDetail(w.ctx, `${w.repo.id}~${task.slug}`))
    expect(Object.keys(detail.stops ?? {})).toEqual(["plan", "verify"])
    expect(detail.stops?.verify).toMatchObject({ state: "working", stop: "verify" })
    expect(detail.stops?.verify?.facts?.words).toStartWith("0 of 2 proven")
    expect(detail.stops?.verify?.proof.map(({ state }) => state)).toEqual(["checking", "checking"])

    // What was due and did not run is named, what a setting or the change made needless is not.
    await keepCodeHealth(w.ctx, task, codeHealthLane("not_checked", "Qlty is not installed"))
    await keepVerifyScans(w.ctx, task, [
      scan("secrets", "betterleaks", "not_checked"),
      scan("workflows", "zizmor", "not_needed"),
    ])
    const facts = (await viewOf(w.ctx, task, "verify")).facts
    expect(facts?.notRun).toContainEqual({ name: "Code health", why: "not installed" })
    expect(facts?.notRun).toContainEqual({ name: "Secrets", why: "not installed" })
    expect(facts?.notRun.map(({ name }) => name)).not.toContain("Workflows")
    expect(facts?.words).toContain("not run")
    await keepCodeHealth(w.ctx, task, codeHealthLane("off"))
    const later = (await viewOf(w.ctx, task, "verify")).facts?.notRun.map(({ name }) => name)
    expect(later).not.toContain("Code health")
  })
})

describe("the pages of a task's stops", () => {
  test("artifact list leaves the pages of the task's own stops out", async () => {
    const w = await world()
    const { task } = await planned(w)
    await draw(task, "plan", HTML("Plan"))
    const home = { scope: "task" as const, dir: task.dir, runtimeDir: task.runtimeDir }
    expect(await listArtifacts(w.ctx, home, { comments: [] })).toEqual([])
  })
})
