// The demo's stories by clicking only: each decision moves the task, its session and its facts together, and what
// the agents do in between comes by itself. The last check of every step is what a visitor reads.

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { liveRow } from "../../src/core/interaction-shell/live-row.ts"
import { codeNamed } from "../../src/core/stop/code-marks.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { createDemoApi } from "../../src/ui/demo/api.ts"
import { demoAnswers } from "../../src/ui/demo/fetch.ts"
import { BUG_TASK } from "../../src/ui/demo/items.ts"
import { DEMO_PAGES } from "../../src/ui/demo/pages/index.ts"
import { smallDiff } from "../../src/ui/demo/small-changes.ts"
import { STORY_PACE } from "../../src/ui/demo/story-path.ts"
import { storyTerminal } from "../../src/ui/demo/story-terminal.ts"
import { DEMO_TASK_ID, type Moment } from "../../src/ui/demo/task/index.ts"
import { demoFileDiff } from "../../src/ui/demo/task/walkthrough.ts"

type World = ReturnType<typeof createDemoApi>

const PACE = STORY_PACE.ms
beforeEach(() => {
  STORY_PACE.ms = 12
})
let open: World[] = []
afterEach(() => {
  for (const world of open) world.reset()
  open = []
  STORY_PACE.ms = PACE
})

const worldAt = (moment: Moment, state?: "bug"): World => {
  const world = createDemoApi(() => {}, "plan", state ? { state } : {}, moment)
  open.push(world)
  return world
}

async function until(
  world: World,
  id: string,
  ready: (task: TaskDetail) => boolean,
): Promise<TaskDetail> {
  const end = Date.now() + 2_000
  for (;;) {
    const task = await world.api.task(id)
    if (ready(task)) return task
    if (Date.now() > end) throw new Error(`${id} stays at ${task.stage} ${task.verifyMode ?? ""}`)
    await Bun.sleep(4)
  }
}

const reviewed = (task: TaskDetail) =>
  task.stage === "verify" && task.gate?.decision === "pending" && task.verifyMode === "yours"

async function sessionOf(world: World, task: string): Promise<{ text: string; state?: string }> {
  const run = (await world.runs.list()).find((each) => each.task === task)
  if (!run) throw new Error("no session")
  const read = await world.runs.conversation?.(run)
  return { text: JSON.stringify(read?.events), state: read?.state }
}

const startBuild = (world: World, task: string, agent: "claude-code" | "codex" = "claude-code") =>
  world.runs.start({
    agent,
    purpose: { kind: "task", task },
    idempotencyKey: `build-${task}`,
    settings: { answers: "app" },
  } as Parameters<World["runs"]["start"]>[0])

const approvePlan = (world: World, task: TaskDetail, handover: "manual" | "continue" = "manual") =>
  world.api.gate(task.id, "approved", undefined, task.gate?.id, undefined, { handover })

describe("the usage-billing story", () => {
  test("Approve & start moves stage, header, session and list together, and keeps the approved Plan", async () => {
    const world = worldAt("plan-approve")
    const plan = await world.api.task(DEMO_TASK_ID)
    await approvePlan(world, plan)
    expect((await world.api.task(DEMO_TASK_ID)).stage).toBe("implement")
    await startBuild(world, DEMO_TASK_ID, "codex")
    const building = await world.api.task(DEMO_TASK_ID)
    expect(building).toMatchObject({ stage: "implement", gate: null, branch: plan.branch })
    expect(building.stops?.plan).toMatchObject({ state: "decided" })
    expect(building.stops?.plan?.page?.revision).toBe(plan.stops?.plan?.page?.revision as string)
    expect(building.session).toMatchObject({ agent: "codex", state: "busy" })
    expect(building.progress).toMatchObject({ checked: 2, total: 29 })
    expect(building.live?.progress?.words.place).toBe("step 1 of 4 · task 3 of 9 (T3)")
    expect((await world.api.changes(DEMO_TASK_ID)).files.length).toBeLessThan(27)
    expect((await sessionOf(world, DEMO_TASK_ID)).text).toContain("Now keeping each total")
  })

  test("from the approval to the merged pull request nothing but clicks", async () => {
    const world = worldAt("plan-approve")
    await approvePlan(world, await world.api.task(DEMO_TASK_ID), "continue")
    const ready = await until(world, DEMO_TASK_ID, reviewed)
    expect(ready.stops?.verify?.facts?.words).toStartWith("6 of 6 proven")
    await world.api.gate(DEMO_TASK_ID, "approved", undefined, ready.gate?.id, "only")
    const approved = await world.api.task(DEMO_TASK_ID)
    expect(approved).toMatchObject({ stage: "shipped", landing: { state: "landing" } })
    expect(approved.live).toBeUndefined()
    const facts = await world.api.publishFacts?.(DEMO_TASK_ID)
    expect(facts?.files).toHaveLength(61)
    for (const step of ["commit", "push", "create"] as const)
      await world.api.publishStep?.(DEMO_TASK_ID, step, {} as never)
    expect((await world.api.task(DEMO_TASK_ID)).pullRequest?.state).toBe("open")
    const merged = await until(world, DEMO_TASK_ID, (t) => t.pullRequest?.state === "merged")
    expect(merged.pullRequest?.checks.every((check) => check.result === "passed")).toBe(true)
  })

  test("a Plan approved without the cap is built without it", async () => {
    const world = worldAt("plan-approve")
    await approvePlan(world, await world.api.task(DEMO_TASK_ID), "continue")
    const task = await until(world, DEMO_TASK_ID, reviewed)
    expect(task.stops?.verify?.page?.revision).toBe("usage-billing/verify-serving")
    const shown = [
      JSON.stringify(task.stops),
      await world.api.artifact(DEMO_TASK_ID, "artifacts/page-verify.html"),
      JSON.stringify(await world.api.changes(DEMO_TASK_ID)),
      (await world.api.doc(DEMO_TASK_ID, "01-plan.md")).markdown,
    ].join(" ")
    expect(shown).toContain("Past the limit the API keeps answering")
    expect(shown).not.toMatch(/225,000|request-cap/)
  })

  test("the questions lead to the page: each round follows the answers", async () => {
    const world = worldAt("plan-q")
    for (let n = 0; n < 8; n++) {
      const { question } = await until(world, DEMO_TASK_ID, (task) => task.question != null)
      expect(question?.number).toBe(n + 1)
      await world.api.answerQuestion(DEMO_TASK_ID, { id: question?.id ?? "", choice: 0 })
    }
    const task = await until(world, DEMO_TASK_ID, (t) => t.gate?.decision === "pending")
    expect(task.stops?.plan).toMatchObject({
      state: "open",
      page: { revision: "usage-billing/plan" },
    })
    expect(task.answeredQuestions).toHaveLength(8)
  })

  test("Request changes sends the page's and the code's comments, and the change is checked again", async () => {
    const world = worldAt("verify")
    const before = await world.api.task(DEMO_TASK_ID)
    const page = before.stops?.verify?.page?.file ?? ""
    await world.api.artifactComment({ scope: "task", id: DEMO_TASK_ID }, page, "Say who switched.")
    const line = { quote: "", remark: "Name this better.", doc: "final" }
    await world.api.putComments(DEMO_TASK_ID, "final", [line] as never)
    await world.api.gate(DEMO_TASK_ID, "changes", undefined, before.gate?.id)
    const sent = await world.api.task(DEMO_TASK_ID)
    expect(sent.verifyMode).toBe("rechecking")
    expect(sent.comments.filter((c) => c.remark && c.delivered !== true)).toEqual([])
    expect(sent.changesRequested?.notes.map((note) => note.what)).toEqual([
      "Say who switched.",
      "Name this better.",
    ])
    const again = await until(world, DEMO_TASK_ID, reviewed)
    expect(again.gate?.id).not.toBe(before.gate?.id)
    expect(again.stops?.verify?.page?.older).toBeNull()
  })

  test("feedback on the Plan that is no cap comes back answered, and the Plan waits again", async () => {
    const world = worldAt("plan-approve")
    const { gate } = await world.api.task(DEMO_TASK_ID)
    await world.api.gate(DEMO_TASK_ID, "changes", "Use blue.", gate?.id)
    expect((await world.api.task(DEMO_TASK_ID)).stops?.plan?.state).toBe("working")
    const task = await until(world, DEMO_TASK_ID, (t) => t.gate?.decision === "pending")
    expect(task.stops?.plan).toMatchObject({
      state: "open",
      page: { revision: "usage-billing/plan" },
    })
  })

  test("the small change is built, checked and approved as its own four files", async () => {
    const world = worldAt("plan-light")
    await approvePlan(world, await world.api.task(DEMO_TASK_ID))
    await startBuild(world, DEMO_TASK_ID)
    const building = await world.api.task(DEMO_TASK_ID)
    expect(building.timeline?.slices).toHaveLength(1)
    expect(building.progress).toMatchObject({ checked: 2, total: 4 })
    const ready = await until(world, DEMO_TASK_ID, reviewed)
    expect(ready.stops?.verify?.facts?.words).toStartWith("3 of 3 proven")
    await world.api.gate(DEMO_TASK_ID, "approved", undefined, ready.gate?.id, "only")
    expect((await world.api.publishFacts?.(DEMO_TASK_ID))?.files).toHaveLength(4)
  })
})

describe("the smaller stories", () => {
  test("the bug goes from its reproduction to the approved fix", async () => {
    const world = worldAt("plan-approve", "bug")
    const sent = {} as Parameters<NonNullable<World["api"]["factoryGate"]>>[1]
    await world.api.factoryGate?.(BUG_TASK, { ...sent, decision: "approved" })
    const cause = await world.api.task(BUG_TASK)
    expect(cause.stops?.["root-cause"]?.state).toBe("open")
    await approvePlan(world, cause)
    expect((await world.api.task(BUG_TASK)).stage).toBe("implement")
    const ready = await until(world, BUG_TASK, reviewed)
    await world.api.gate(BUG_TASK, "changes", "Try a million orders.", ready.gate?.id)
    expect((await world.api.task(BUG_TASK)).stage).toBe("implement")
    const again = await until(world, BUG_TASK, reviewed)
    await world.api.gate(BUG_TASK, "approved", undefined, again.gate?.id, "only")
    expect((await world.api.publishFacts?.(BUG_TASK))?.files).toHaveLength(3)
  })

  test("a review started in the demo runs before it is ready", async () => {
    const world = worldAt("plan-q")
    const run = await world.runs.start({
      agent: "claude-code",
      allocateTask: true,
      purpose: {
        kind: "new-task",
        type: "review",
        request: "https://github.com/acme/platform/pull/431",
      },
      cwd: "/demo/acme/platform",
      idempotencyKey: "review-431",
    } as Parameters<World["runs"]["start"]>[0])
    const id = run.task ?? ""
    expect((await world.api.task(id)).reviewOnly).toMatchObject({ record: null })
    const task = await until(world, id, (t) => t.reviewOnly?.record != null)
    expect(task.stops?.review?.facts?.words).toStartWith("5 of 6 hold")
    // The reviewer's turn is over: the sidebar must not say that somebody still reads the code.
    expect(liveRow(task)?.state).toBe("turn")
    expect((await world.api.changes(id)).files).toHaveLength(6)
  })
})

describe("what a visitor meets on the way", () => {
  test("a session's terminal tells the same part of the story as its task", async () => {
    const world = createDemoApi(() => {}, "plan", {}, "verify-checking", "plan-ready")
    open.push(world)
    const [run] = await world.runs.list()
    const shown = run && storyTerminal(run)
    expect(shown?.meta.step).toBe("Verify")
    expect(shown?.text).toContain("Three of the six results are proven")
    expect(shown?.text).not.toContain("waits for your approval")
    for (const line of shown?.text.split("\n") ?? []) expect(line.length).toBeLessThan(60)
  })

  test("the planner's session is the one that builds after the approval", async () => {
    const world = createDemoApi(() => {}, "plan", {}, "plan-approve", "plan-ready")
    open.push(world)
    const phase = async () => {
      const [run] = await world.runs.list()
      return run?.purpose.kind === "task" ? run.purpose.phase : undefined
    }
    expect(await phase()).toBe("planning")
    await approvePlan(world, await world.api.task(DEMO_TASK_ID), "continue")
    expect(await phase()).toBeUndefined()
  })

  test("New task reads the library's pages and takes one as a file", async () => {
    const { api } = worldAt("plan-approve")
    const answer = demoAnswers("", undefined, { base: "http://demo.test/", pages: api })
    const read = async (path: string) => (await answer(`http://demo.test${path}`))?.json()
    const { ok, projects } = await read("/api/artifacts?thumbnails=0")
    expect(ok).toBe(true)
    const [page] = projects.find((p: { id: string }) => p.id === "web").lasting
    const file = encodeURIComponent(page.file ?? page.pages[0].file)
    const { html } = await read(`/api/projects/web/artifacts/${file}/original-plan`)
    expect(html).toContain("<body")
  })

  test("each built screen stands beside the section of the Plan it was approved in", async () => {
    const { api } = worldAt("verify")
    const plan = await DEMO_PAGES["usage-billing/plan-capped"]()
    for (const { key, built } of (await api.walkthrough?.(DEMO_TASK_ID))?.screens ?? []) {
      expect(plan).toContain(`id="${key.split("#")[1]}"`)
      expect(built).toStartWith("data:image/webp")
    }
  })

  test("a screen on a result page leads to a file its change holds", async () => {
    const named = Object.fromEntries(
      await Promise.all(
        Object.entries(DEMO_PAGES).map(async ([page, load]) => [page, codeNamed(await load())]),
      ),
    ) as Record<string, string[]>
    for (const page of ["usage-billing/verify", "invoice-dates/verify", "export-timeout/verify"])
      expect(named[page]?.length).toBeGreaterThan(0)
    for (const path of Object.values(named).flat())
      expect(smallDiff(path) ?? demoFileDiff(path)).toContain("@@")
  })
})
