import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { factsWords } from "../../src/core/stop/facts-words.ts"
import type { ProofRow, StopFacts, StopView } from "../../src/core/stop/types.ts"
import { setArchived } from "../../src/core/task/archive.ts"
import { readmePath, registerProject, saveStage, touchSession } from "../../src/core/task/store.ts"
import type { Project, TaskDetail, TaskSummary } from "../../src/server/api.ts"
import { type HerdrView, herdrRoute, herdrView } from "../../src/server/herdr-view.ts"
import {
  plain,
  planGist,
  projectForFolder,
  taskForFolder,
} from "../../src/server/herdr-view-model.ts"
import {
  type HerdrStage,
  stagesOf,
  stepOfStage,
  viewRevision,
} from "../../src/server/herdr-view-steps.ts"
import { type Repo, type World, world } from "../helpers/lastingWorld.ts"

const PLAN = [
  "# Usage-based billing",
  "",
  "## Summary",
  "",
  "- The gateway counts each **billable** request once, even when it is retried.",
  "- Five-minute usage windows reach invoices through the [outbox](x.md).",
  "- Customers see their use against limits.",
  "- A fourth point.",
].join("\n")

describe("the Plan's words for the panel", () => {
  test("the Summary's bullets, plain, three at most", () => {
    expect(planGist(PLAN)).toEqual([
      "The gateway counts each billable request once, even when it is retried.",
      "Five-minute usage windows reach invoices through the outbox.",
      "Customers see their use against limits.",
    ])
  })

  test("a Summary paragraph gives its sentences", () => {
    expect(planGist("## Summary\n\nOne thing. Another thing! A third? A fourth.")).toEqual([
      "One thing.",
      "Another thing!",
      "A third?",
    ])
    expect(
      planGist("## Summary\n\nTwo commands.\n\n**Size:** 1 slice\n\n```console\n$ list\n```\n"),
    ).toEqual(["Two commands."])
  })

  test("a line loses its marks and keeps its names", () => {
    expect(plain("Count `usage_events` **once**, as [agreed](x.md)")).toBe(
      "Count usage_events once, as agreed",
    )
  })
})

const row = (point: number, state: ProofRow["state"], words: string): ProofRow => ({
  point,
  title: `Result **${point}**`,
  how: "",
  label: "Test",
  state,
  words,
  evidence: [],
})

const facts = (over: Partial<StopFacts>): StopFacts => {
  const all = { points: null, checks: null, notRun: [], red: [], moved: false, ...over }
  return { ...all, words: factsWords(all) }
}

const stop = (over: Partial<StopView>): StopView => ({
  stop: "plan",
  gate: null,
  ask: null,
  state: "open",
  page: null,
  facts: null,
  proof: [],
  ...over,
})

const drawnPage = {
  name: "page-plan",
  file: "artifacts/page-plan.html",
  revision: "r1",
  drawnAt: 1,
  older: null,
  changedSinceApproval: false,
  compare: false,
}

const detail = (over: Record<string, unknown>): TaskDetail =>
  ({
    id: "p~t",
    type: "feature",
    title: "T",
    stage: "plan",
    progress: null,
    archived: false,
    docs: [],
    files: [],
    events: [],
    helpers: [],
    slices: [],
    verification: [],
    pages: [
      { step: "plan", body: "## Summary\n\nOrders export as CSV.\n\n## Done means\n\n### 1. A\n" },
    ],
    gate: null,
    ...over,
  }) as unknown as TaskDetail

const NOW = 1_800_000_000_000
const read = (task: TaskDetail, needsYou = false, leads = new Map<string, string>()) =>
  stagesOf(task, { now: NOW, needsYou, leads })
const at = (stages: HerdrStage[], id: string) => {
  const found = stages.find((stage) => stage.id === id)
  if (!found) throw new Error(`no stage ${id}`)
  return found
}

describe("the stages of a task", () => {
  test("an open Plan shows what the page says first, how each result is proven, and its page", () => {
    const task = detail({
      stops: {
        plan: stop({
          page: drawnPage,
          proof: [row(1, "planned", "Planned"), row(2, "planned", "Planned")],
        }),
      },
    })
    const plan = at(read(task, true, new Map([["plan", "One button."]])), "plan")
    expect(plan).toMatchObject({
      kind: "stop",
      mark: "you",
      current: true,
      lead: ["One button."],
      facts: null,
      drawn: true,
      route: "task/p~t",
    })
    expect(plan.rows).toEqual({
      title: "How we prove it",
      count: "",
      rows: [
        { key: "point-1", title: "Result 1", words: "Test", mark: "next", parts: [] },
        { key: "point-2", title: "Result 2", words: "Test", mark: "next", parts: [] },
      ],
    })
  })

  test("without a page the Plan's own summary leads", () => {
    const plan = at(read(detail({ stops: { plan: stop({}) } }), true), "plan")
    expect(plan.lead).toEqual(["Orders export as CSV."])
    expect(plan.drawn).toBe(false)
  })

  test("the result carries the facts line and the rows as they ended", () => {
    const verify = (over: Partial<StopFacts>) =>
      at(
        read(
          detail({
            stage: "verify",
            action: "final",
            verifyMode: "yours",
            stops: {
              verify: stop({
                stop: "verify",
                facts: facts({ points: { proven: 1, total: 3, failed: 1, yours: 1 }, ...over }),
                proof: [
                  row(1, "proven", "2 tests passed"),
                  row(2, "failed", "Failed"),
                  row(3, "yours", "yours to confirm"),
                ],
              }),
            },
          }),
          true,
        ),
        "verify",
      )
    const shown = verify({})
    expect(shown.facts).toEqual({
      words: "1 of 3 proven, 1 failed, 1 yours to confirm",
      mark: "stopped",
    })
    expect(shown.rows?.title).toBe("How it was proven")
    expect(shown.rows?.rows.map((each) => each.mark)).toEqual(["done", "stopped", "you"])
    const whole = { proven: 3, total: 3, failed: 0, yours: 0 }
    expect(verify({ points: whole }).facts?.mark).toBe("done")
    expect(verify({ points: whole, notRun: [{ name: "Semgrep" }] }).facts).toEqual({
      words: "3 of 3 proven, 1 check not run",
      mark: "you",
    })
  })

  test("the build is the App's own list: its steps, closed, with the tasks they open to", () => {
    const card = (id: string, checked: boolean) => ({
      id,
      title: `Card ${id}`,
      checked,
      files: [],
      dod: [],
    })
    const task = detail({
      stage: "implement",
      live: {
        progress: {
          activity: [2, 3].map((slice) => ({
            slice,
            task: `T${slice}`,
            line: "",
            at: NOW,
            started: NOW - 5 * 60_000,
          })),
        },
        needs: [],
      },
      timeline: {
        slices: [
          { n: 1, title: "Count `requests`", tasks: [card("T1", true)] },
          { n: 2, title: "Write the ledger", tasks: [card("T2", false)] },
          { n: 3, title: "Draw the page", tasks: [card("T3", false)] },
        ],
      },
      session: { agent: "codex", state: "busy", at: NOW, phase: null },
    })
    const build = at(read(task), "implement")
    expect(build.kind).toBe("list")
    expect(build.rows).toMatchObject({ title: "Steps", count: "1 of 3" })
    expect(build.rows?.rows.map((each) => each.title)).toEqual([
      "Count requests",
      "Write the ledger",
      "Draw the page",
    ])
    expect(build.rows?.rows[0]?.parts).toEqual([
      { key: "T1", title: "Card T1", words: "", mark: "done" },
    ])
    // Two steps run side by side, each with its own time.
    expect(build.rows?.rows.map(({ words }) => words)).toEqual([
      "",
      "working · 5 min",
      "working · 5 min",
    ])
    expect(at(read(task), "plan").route).toBe("step/p~t/plan")
  })

  test("a Chat has no stages; every stage before Implement reads as Plan in a row", () => {
    expect(read(detail({ type: "chat", stage: "chat" }))).toEqual([])
    expect(stepOfStage("research")).toBe("plan")
    expect(stepOfStage("verify")).toBe("verify")
  })

  test("the revision follows the payload", () => {
    expect(viewRevision({ a: 1 })).toBe(viewRevision({ a: 1 }))
    expect(viewRevision({ a: 1 })).not.toBe(viewRevision({ a: 2 }))
  })
})

const task = (over: Partial<TaskSummary>): TaskSummary =>
  ({
    id: "p~t",
    stage: "plan",
    archived: false,
    checkout: "/repo",
    waitingSince: null,
    created: 1,
    ...over,
  }) as TaskSummary

describe("the task of the focused folder", () => {
  test("a folder inside the checkout finds its open task; the waiting one first", () => {
    const tasks = [
      task({ id: "a", created: 3 }),
      task({ id: "b", created: 1, waitingSince: 10 }),
      task({ id: "c", stage: "shipped", created: 9 }),
    ]
    expect(taskForFolder(tasks, "/repo/src")?.id).toBe("b")
    expect(taskForFolder(tasks.slice(0, 1), "/repo")?.id).toBe("a")
  })

  test("Home's Needs you decides when given: a newer task with an open question wins", () => {
    const tasks = [
      task({ id: "gate", created: 1, waitingSince: 10 }),
      task({ id: "asks", created: 5 }),
    ]
    expect(taskForFolder(tasks, "/repo", new Set(["gate", "asks"]))?.id).toBe("asks")
    expect(taskForFolder(tasks, "/repo", new Set())?.id).toBe("asks")
    expect(taskForFolder(tasks, "/repo", new Set(["gate"]))?.id).toBe("gate")
  })

  test("another folder, a prefix lookalike or an archived task find nothing", () => {
    expect(taskForFolder([task({})], "/other")).toBeNull()
    expect(taskForFolder([task({})], "/repository")).toBeNull()
    expect(taskForFolder([task({ archived: true })], "/repo")).toBeNull()
  })
})

const project = (id: string, name: string, paths: string[]): Project => ({
  id,
  name,
  paths,
  lastSeen: 1,
})

describe("projectForFolder", () => {
  test("matches exact paths, subfolders, and trailing slashes while rejecting prefix lookalikes", () => {
    const projects = [
      project("root", "Workspace", ["/work/"]),
      project("app", "App", ["/work/app"]),
      project("lib", "Lib", ["/work/app-lib"]),
    ]
    expect(projectForFolder(projects, "/work/app")?.id).toBe("app")
    expect(projectForFolder(projects, "/work/app/")?.id).toBe("app")
    expect(projectForFolder(projects, "/work/app/src/server")?.id).toBe("app")
    expect(projectForFolder(projects, "/work/app/src/../README.md")?.id).toBe("app")
    expect(projectForFolder(projects, "/work/app-lib/index.ts")?.id).toBe("lib")
    expect(projectForFolder(projects, "/work/other")?.id).toBe("root")
    expect(projectForFolder(projects, "/workspace")?.id).toBeUndefined()
    expect(projectForFolder(projects, null)).toBeNull()
    expect(projectForFolder(projects, "")).toBeNull()
  })
})

describe("herdrView board and task payloads", () => {
  let w: World
  let app: Repo
  let other: Repo

  beforeAll(async () => {
    w = await world()
    app = await w.repo("app")
    other = await w.repo("other")
    await registerProject(app.ctx, app.ref)
    await registerProject(other.ctx, other.ref)

    // Five shipped tasks (newest first) + one archived shipped task in `other`
    for (let i = 1; i <= 5; i++) {
      const shipped = await other.task(`Shipped feature ${i}`)
      await saveStage(other.ctx, shipped, "shipped")
      await touchSession(other.ctx, shipped, "claude-code", "busy", { bind: false })
      const idFile = readmePath(shipped)
      const current = await readFile(idFile, "utf8")
      await writeFile(
        idFile,
        current.replace("\n---\n", `\nshipped: "2026-12-0${i}T10:00:00.000Z"\n---\n`),
      )
    }
    const archived = await other.task("Archived shipped feature")
    await saveStage(other.ctx, archived, "shipped")
    await setArchived(other.ctx, archived, true)

    // One active task in `app`
    const open = await app.task("Active build task")
    await touchSession(app.ctx, open, "codex", "busy", { bind: false })
  })

  afterAll(async () => {
    await w.cleanup()
  })

  test("board view names the folder's project and task, and drops recently shipped", async () => {
    const res = await herdrView(other.ctx, join(other.dir, "src"))
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data.kind).toBe("board")
    if (res.data.kind !== "board") return
    expect(res.data.project).toEqual({ id: other.ref.id, name: "other" })
    expect("recent" in res.data).toBe(false)
    expect(res.data.here).toBeNull()
    expect(res.data.counts.running + res.data.counts.needs).toBeGreaterThanOrEqual(1)
  })

  test("list=1 shows the board even where the folder has a task, and marks that task", async () => {
    const res = await herdrView(app.ctx, app.dir, null, true)
    expect(res.ok).toBe(true)
    if (!res.ok || res.data.kind !== "board") return
    expect(res.data.here).toContain("active-build-task")
    const rows = [...res.data.needs, ...res.data.running]
    expect(rows.every((r) => ["plan", "implement", "verify", "shipped"].includes(r.stage))).toBe(
      true,
    )
  })

  test("task view includes task's project and live board counts over HTTP route", async () => {
    const url = new URL(
      `http://127.0.0.1:41999/api/herdr/view?folder=${encodeURIComponent(app.dir)}`,
    )
    const response = await herdrRoute(app.ctx, { port: 41999, token: "key" }, new Request(url), url)
    expect(response).not.toBeNull()
    expect(response?.status).toBe(200)
    const payload = (await response?.json()) as { ok: true } & HerdrView
    expect(payload.ok).toBe(true)
    expect(payload.kind).toBe("task")
    if (payload.kind !== "task") return
    expect(payload.project).toEqual({ id: app.ref.id, name: "app" })
    expect(payload.task.title).toBe("Active build task")
    expect(payload.stages.map((stage) => stage.label)).toEqual(["Plan", "Implement", "Verify"])
    expect(payload.stages.find((stage) => stage.current)?.id).toBe("plan")
    expect(payload.files).toBe(0)
    expect(typeof payload.rev).toBe("string")
    expect(typeof payload.counts.needs).toBe("number")
    expect(typeof payload.counts.running).toBe("number")
    expect(payload.counts.needs + payload.counts.running).toBeGreaterThanOrEqual(1)
  })
})
